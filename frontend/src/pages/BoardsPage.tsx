import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, Board as BoardT, BoardMode, BoardSummary, Card } from "../api";
import { Board } from "../components/Board";
import { BOARD_MODES } from "../components/CardFace";
import { CardModal } from "../components/CardModal";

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

export function BoardsPage() {
  const nav = useNavigate();
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<BoardMode>("normal");
  useEffect(() => {
    api.boards().then(setBoards);
  }, []);
  return (
    <div className="page">
      <header className="page-head">
        <h1>Boards</h1>
      </header>
      <p className="hint lead">Daily boards live under Today & Month. Make your own boards here for bigger things — thesis, job hunt, trips.</p>
      <div className="board-grid">
        {boards?.map((b) => (
          <Link key={b.id} to={`/boards/${b.id}`} className="board-tile">
            <strong>{b.title}</strong>
            <span>
              {BOARD_MODES.find((m) => m.mode === b.mode)?.icon} {b.card_count} {b.mode === "checklist" ? "items" : "cards"}
            </span>
          </Link>
        ))}
        <form
          className="board-tile new"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!title.trim()) return;
            const b = await api.createBoard(title.trim(), mode);
            nav(`/boards/${b.id}`);
          }}
        >
          <input placeholder="New board name" value={title} onChange={(e) => setTitle(e.target.value)} />
          <ModePicker value={mode} onChange={setMode} />
          <span className="hint">{BOARD_MODES.find((m) => m.mode === mode)?.hint}</span>
          <button className="primary" type="submit">
            Create
          </button>
        </form>
      </div>
    </div>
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
        <Link to="/boards" className="icon-btn" aria-label="All boards">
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
            <button className="danger" onClick={async () => (await api.deleteBoard(id), nav("/boards"))}>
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
