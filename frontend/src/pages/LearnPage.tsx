/* 📚 Learn (#44): flashcard decks made from Collection boards ("English words", "Technical terms").
 * Words are grouped by the week they were added. A card's title is the front, its description the back. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, BoardSummary, Deck, DeckCard, DeckSummary, parseIso } from "../api";
import { LabelChip } from "../components/Labels";

const weekName = (start: string) => {
  const d = parseIso(start);
  return `Week of ${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
};

export function LearnPage() {
  const [decks, setDecks] = useState<DeckSummary[] | null>(null);
  const [collections, setCollections] = useState<BoardSummary[]>([]);
  const load = useCallback(() => {
    api.decks().then(setDecks);
    api.boards().then((bs) => setCollections(bs.filter((b) => b.mode === "collection" && !b.flashcards)));
  }, []);
  useEffect(load, [load]);

  return (
    <div className="page learn">
      <header className="page-head">
        <h1>Learn</h1>
      </header>
      <p className="hint lead">Your decks: any Collection board with flashcards turned on. Front = the card's title, back = its notes.</p>
      <div className="board-grid">
        {decks?.map((d) => (
          <Link key={d.id} to={`/learn/${d.id}`} className="board-tile deck-tile" data-testid={`deck-${d.title}`}>
            <strong>{d.title}</strong>
            {d.label && <LabelChip name={d.label.name} color={d.label.color} />}
            <span>
              {d.this_week} new this week · {d.total} in total
            </span>
          </Link>
        ))}
      </div>
      {decks?.length === 0 && collections.length === 0 && (
        <p className="hint">
          No decks yet. Make a <strong>Collection</strong> board in <Link to="/settings#boards">Settings → Boards</Link>, then turn on
          flashcards for it.
        </p>
      )}
      {collections.length > 0 && (
        <section className="panel learn-add">
          <h2>Use a board as a deck</h2>
          <ul className="board-list">
            {collections.map((b) => (
              <li key={b.id}>
                <span>📚 {b.title}</span>
                <span className="hint">{b.card_count} cards</span>
                <button className="ghost" onClick={() => api.patchBoard(b.id, { flashcards: true }).then(load)}>
                  🃏 Use for flashcards
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function DeckPage() {
  const id = Number(useParams().id);
  const [deck, setDeck] = useState<Deck | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null); // week_start shown as a list
  const [study, setStudy] = useState<{ title: string; cards: DeckCard[] } | null>(null);
  useEffect(() => {
    api.deck(id).then(setDeck).catch((e) => setError(e.message));
  }, [id]);

  if (error) return <div className="page"><p className="hint">{error}</p></div>;
  if (!deck) return <div className="page" />;
  const all = deck.weeks.flatMap((w) => w.cards);
  return (
    <div className="page learn">
      <header className="page-head">
        <Link to="/learn" className="icon-btn" aria-label="All decks">
          ‹
        </Link>
        <h1>{deck.title}</h1>
        {deck.label && <LabelChip name={deck.label.name} color={deck.label.color} />}
        <span className="spacer" />
        <Link className="ghost small-link" to={`/boards/${deck.id}`}>
          Edit words
        </Link>
        <button className="primary" disabled={!all.length} onClick={() => setStudy({ title: deck.title, cards: all })}>
          🃏 Flashcards ({all.length})
        </button>
      </header>
      {!deck.weeks.length && <p className="hint">No words yet. Add cards to the board: the word as the title, the meaning as notes.</p>}
      <ul className="weeks">
        {deck.weeks.map((w) => (
          <li key={w.week_start} className="week" data-testid={`week-${w.week_start}`}>
            <div className="week-head">
              <button className="week-toggle" aria-expanded={open === w.week_start} onClick={() => setOpen(open === w.week_start ? null : w.week_start)}>
                <strong>{weekName(w.week_start)}</strong>
                <span className="week-count">
                  {w.count} {w.count === 1 ? "word" : "words"}
                </span>
              </button>
              <button className="ghost" onClick={() => setStudy({ title: weekName(w.week_start), cards: w.cards })}>
                🃏 Study
              </button>
            </div>
            {open === w.week_start && (
              <dl className="word-list">
                {w.cards.map((c) => (
                  <div key={c.id}>
                    <dt>{c.front}</dt>
                    <dd>{c.back || "—"}</dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ul>
      {study && <Flashcards title={study.title} cards={study.cards} onClose={() => setStudy(null)} />}
    </div>
  );
}

/** One card at a time: tap to flip, ← → or swipe for the next one. */
export function Flashcards({ title, cards, onClose }: { title: string; cards: DeckCard[]; onClose: () => void }) {
  const [order, setOrder] = useState(cards);
  const [i, setI] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const touchX = useRef<number | null>(null);
  const go = useCallback(
    (step: number) => {
      setFlipped(false);
      setI((x) => Math.min(order.length - 1, Math.max(0, x + step)));
    },
    [order.length],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose]);
  const c = order[i];

  return (
    <div className="flash-overlay" role="dialog" aria-modal="true" aria-label={`Flashcards: ${title}`}>
      <div className="flash-top">
        <span>
          {title} · {i + 1} / {order.length}
        </span>
        <button
          className="ghost"
          onClick={() => {
            setOrder([...order].sort(() => Math.random() - 0.5));
            setI(0);
            setFlipped(false);
          }}
        >
          🔀 Shuffle
        </button>
        <button className="icon-btn" aria-label="Close flashcards" onClick={onClose}>
          ✕
        </button>
      </div>
      <button
        className={`flashcard ${flipped ? "flipped" : ""}`}
        data-testid="flashcard"
        aria-label={flipped ? "Show the word" : "Show the meaning"}
        onClick={() => setFlipped((f) => !f)}
        onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
        onTouchEnd={(e) => {
          const dx = e.changedTouches[0].clientX - (touchX.current ?? e.changedTouches[0].clientX);
          if (Math.abs(dx) > 50) {
            e.preventDefault(); // a swipe, not a tap
            go(dx < 0 ? 1 : -1);
          }
        }}
      >
        <span className="flash-inner">
          <span className="flash-face front">{c.front}</span>
          <span className="flash-face back">{c.back || "(no notes yet)"}</span>
        </span>
      </button>
      <div className="flash-nav">
        <button className="ghost" onClick={() => go(-1)} disabled={i === 0}>
          ← Previous
        </button>
        <span className="hint">Tap the card to flip</span>
        <button className="primary" onClick={() => (i === order.length - 1 ? onClose() : go(1))}>
          {i === order.length - 1 ? "Done" : "Next →"}
        </button>
      </div>
    </div>
  );
}
