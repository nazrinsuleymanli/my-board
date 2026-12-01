import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, Board as BoardT, BoardMode, BoardSummary, Card } from "../api";
import { Board } from "../components/Board";
import { BOARD_MODES } from "../components/CardFace";
import { CardModal } from "../components/CardModal";
import { LabelPicker, useLabels } from "../components/Labels";

/** Collection boards: turn on flashcards (a deck on the Learn page) and give the deck a label. */
function DeckSettings({ board, onChange }: { board: BoardT; onChange: (b: BoardT) => void }) {
  const { labels } = useLabels();
  return (
    <div className="deck-settings" data-testid="deck-settings">
      <label className="check-row">
        <input
          type="checkbox"
          checked={board.flashcards}
          onChange={(e) => api.patchBoard(board.id, { flashcards: e.target.checked }).then(onChange)}
        />
        🃏 Use for flashcards
      </label>
      {board.flashcards && (
        <>
          <LabelPicker labels={labels} value={board.label_id} onChange={(id) => api.patchBoard(board.id, { label_id: id }).then(onChange)} />
          <Link className="small-link" to={`/learn/${board.id}`}>
            Open in Learn →
          </Link>
        </>
      )}
    </div>
  );
}

/** Pick a board type: three chips with a one-line hint. */
export function ModePicker({ value, onChange }: { value: BoardMode; onChange: (m: BoardMode) => void }) {
  return (
    <div className="mode-picker" role="radiogroup" aria-label="Board type">
      {BOARD_MODES.map((m) => (
        <button
          key={m.mode}
          type="button"
          role="radio"
          aria-checked={value === m.mode}
          className={`mode-chip ${value === m.mode ? "on" : ""}`}
          title={m.hint}
          onClick={() => onChange(m.mode)}
        >
          {m.icon} {m.name}
        </button>
      ))}
    </div>
  );
}

/** Settings → Boards: make, rename, retype and delete your own boards (#46). Day boards live under Today & Month. */
export function BoardsPanel() {
  const nav = useNavigate();
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<BoardMode>("normal");
  const ref = useRef<HTMLElement>(null);
  const reload = useCallback(() => {
    api.boards().then(setBoards);
  }, []);
  useEffect(reload, [reload]);
  useEffect(() => {
    if (boards && location.hash === "#boards") ref.current?.scrollIntoView({ behavior: "smooth" }); // from a board's ‹ back link
  }, [boards]);

  return (
    <section ref={ref} className="panel" id="boards" data-testid="boards-panel">
      <h2>Boards ▤</h2>
      <p className="hint">Your own boards for bigger things: thesis, shopping, new words. Day boards live under Today & Month.</p>
      <ul className="board-list">
        {boards?.map((b) => (
          <li key={b.id} data-testid={`board-row-${b.title}`}>
            <input
              defaultValue={b.title}
              key={`${b.id}-${b.title}`}
              aria-label={`Board name ${b.title}`}
              maxLength={200}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== b.title) api.renameBoard(b.id, v).then(reload);
                else e.target.value = b.title;
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
            <ModePicker value={b.mode} onChange={(m) => api.setBoardMode(b.id, m).then(reload)} />
            <span className="hint">
              {b.card_count} {b.mode === "checklist" ? "items" : "cards"}
            </span>
            <Link className="ghost small-link" to={`/boards/${b.id}`}>
              Open →
            </Link>
            <button
              className="icon-btn"
              aria-label={`Delete board ${b.title}`}
              onClick={() =>
                confirm(`Delete “${b.title}” and its ${b.card_count} cards? This can't be undone.`) && api.deleteBoard(b.id).then(reload)
              }
            >
              ✕
            </button>
          </li>
        ))}
        {boards?.length === 0 && <li className="hint">No boards yet.</li>}
      </ul>
      <form
        className="board-add"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim()) return;
          const b = await api.createBoard(title.trim(), mode);
          nav(`/boards/${b.id}`);
        }}
      >
        <input placeholder="New board name" value={title} onChange={(e) => setTitle(e.target.value)} />
        <ModePicker value={mode} onChange={setMode} />
        <button className="primary" type="submit">
          Create
        </button>
        <span className="hint">{BOARD_MODES.find((m) => m.mode === mode)?.hint}</span>
      </form>
    </section>
  );
}

export function BoardPage() {
  const id = Number(useParams().id);
  const nav = useNavigate();
  const [board, setBoard] = useState<BoardT | null>(null);
  const [openCard, setOpenCard] = useState<Card | null>(null);
  const [confirm, setConfirm] = useState(false);
  const load = useCallback(() => {
    api.board(id).then(setBoard);
  }, [id]);
  useEffect(load, [load]);

  if (!board) return <div className="page" />;
  return (
    <div className="page">
      <header className="page-head">
        <Link to="/settings#boards" className="icon-btn" aria-label="All boards">
          ‹
        </Link>
        <input
          className="board-title-input"
          defaultValue={board.title}
          key={board.id}
          aria-label="Board title"
          onBlur={(e) => e.target.value.trim() && e.target.value !== board.title && api.renameBoard(id, e.target.value.trim()).then(setBoard)}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
        <span className="spacer" />
        <ModePicker value={board.mode} onChange={(m) => api.setBoardMode(id, m).then(setBoard)} />
        {confirm ? (
          <>
            <button className="danger" onClick={async () => (await api.deleteBoard(id), nav("/settings#boards"))}>
              Delete board
            </button>
            <button className="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button className="danger-text" onClick={() => setConfirm(true)}>
            Delete
          </button>
        )}
      </header>
      {board.mode !== "normal" && (
        <p className="hint lead">
          {BOARD_MODES.find((m) => m.mode === board.mode)?.hint}
          {board.hidden_checked > 0 && ` · ${board.hidden_checked} ticked off on earlier days`}
        </p>
      )}
      {board.mode === "collection" && <DeckSettings board={board} onChange={setBoard} />}
      <Board board={board} onBoardChange={setBoard} onOpenCard={setOpenCard} reload={load} />
      {openCard && (
        <CardModal
          card={board.lists.flatMap((l) => l.cards).find((c) => c.id === openCard.id) ?? openCard}
          onClose={() => setOpenCard(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}
