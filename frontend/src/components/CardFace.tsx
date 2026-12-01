import { BoardMode, Card, parseIso, todayIso } from "../api";
import { fmtMinutes } from "./DayFocus";
import { joinText, mapsUrl } from "../meeting";
import { LabelChip } from "./Labels";

export const LABEL_COLORS: Record<string, string> = {
  rose: "#D3968C",
  moss: "#839958",
  teal: "#2d8a8f",
  amber: "#E6A04B",
  lilac: "#a99be0",
  sky: "#6fa8dc",
};

const shortDate = (s: string) => parseIso(s).toLocaleDateString(undefined, { day: "numeric", month: "short" });

export const BOARD_MODES: { mode: BoardMode; icon: string; name: string; hint: string }[] = [
  { mode: "normal", icon: "▦", name: "Normal", hint: "To Do, In Progress, Done" },
  { mode: "checklist", icon: "☑", name: "Checklist", hint: "Tick items off. What's left stays for tomorrow" },
  { mode: "collection", icon: "📚", name: "Collection", hint: "Never closes. Keep adding, e.g. new words" },
];

export function CardFace({ card, done, mode = "normal" }: { card: Card; done: boolean; mode?: BoardMode }) {
  const media = card.attachments.find((a) => a.content_type.startsWith("image/") || a.poster_url);
  const isVideo = !!media && !media.content_type.startsWith("image/");
  const files = card.attachments.length;
  return (
    <>
      {media && (
        <div className="card-cover">
          <img src={isVideo ? media.poster_url! : media.url} alt="" draggable={false} loading="lazy" />
          {isVideo && <span className="play-badge">▶</span>}
        </div>
      )}
      {card.label && card.label_name && <LabelChip name={card.label_name} color={card.label} />}
      <div className="card-title">
        {done && mode !== "checklist" && <span className="check">✓</span>}
        {card.title}
      </div>
      {mode === "collection" && card.added_on && (
        <div className="card-meta">
          <span className="added" title="Added on">
            ＋ {shortDate(card.added_on)}
          </span>
        </div>
      )}
      {mode === "checklist" && !card.checked_on && card.added_on && card.added_on < todayIso() && (
        <div className="card-meta">
          <span className="carried" title="Still open since this day">
            ↻ since {shortDate(card.added_on)}
          </span>
        </div>
      )}
      {(card.time || card.duration_minutes || card.routine_id || files > 0 || card.description || card.carried_from) && (
        <div className="card-meta">
          {(card.time || card.duration_minutes) && (
            <span title="Time and length">
              {card.time ? `◷ ${card.time}` : "⌛"}
              {card.duration_minutes ? `${card.time ? " · " : " "}${fmtMinutes(card.duration_minutes)}` : ""}
            </span>
          )}
          {card.routine_id && <span title="From a routine">🔁</span>}
          {card.description && <span title="Has notes">≡</span>}
          {files > 0 && <span title="Attachments">📎 {files}</span>}
          {card.carried_from && (
            <span className="carried" title="Carried over from an earlier day">
              ↻ {shortDate(card.carried_from)}
            </span>
          )}
        </div>
      )}
      {(card.link || card.location) && (
        <div className="card-where">
          {card.link && (
            <a
              className="join-btn"
              href={card.link}
              target="_blank"
              rel="noopener noreferrer"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              ▶ {joinText(card.link)}
            </a>
          )}
          {card.location && (
            <a
              className="where-link"
              href={mapsUrl(card.location)}
              target="_blank"
              rel="noopener noreferrer"
              title="Open in Maps"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              📍 {card.location}
            </a>
          )}
        </div>
      )}
    </>
  );
}
