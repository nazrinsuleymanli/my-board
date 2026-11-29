import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, parseIso, PlannerItem, Special, todayIso } from "../api";
import { joinText, mapsUrl } from "../meeting";
import { LABEL_COLORS } from "./CardFace";
import { fmtMinutes } from "./DayFocus";
import { emptyEvent, EventForm, EventModal } from "./Events";
import { LabelChip } from "./Labels";

/** One line in a month cell: "07:30 Daily meeting". */
export function PlanLine({ item }: { item: PlannerItem }) {
  return (
    <span className={`plan-line ${item.done ? "done" : ""} ${item.type === "routine" ? "planned" : ""}`}>
      <i style={{ background: item.color ? LABEL_COLORS[item.color] : "var(--meta)" }} />
      {item.time && <b>{item.time}</b>}
      <span className="pl-title">{item.title}</span>
    </span>
  );
}

/** Side panel for the selected day: its calendar events and routines in time order + add an event. */
export function DayPlanPanel({
  day,
  items,
  specials,
  onChanged,
}: {
  day: string;
  items: PlannerItem[];
  specials: Special[];
  onChanged: () => void;
}) {
  const d = parseIso(day);
  const isToday = day === todayIso();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [hint, setHint] = useState("");
  const blank = useMemo(() => emptyEvent(day), [day]);

  return (
    <section className="side-panel day-plan" data-testid="day-plan">
      <div className="dp-head">
        <h2>{d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</h2>
        <Link className="pill-link" to={isToday ? "/" : `/day/${day}`} data-testid="open-board">
          Open board →
        </Link>
      </div>
      {specials.map((s) => (
        <p key={s.id} className="dp-special">
          <i style={{ background: LABEL_COLORS[s.color] }} />
          {s.kind === "motivation" ? "🔥 " : ""}
          {s.title}
        </p>
      ))}
      {items.length === 0 ? (
        <p className="hint">Nothing in the calendar yet.</p>
      ) : (
        <ul className="dp-items" data-testid="day-plan-items">
          {items.map((it, i) => (
            <li
              key={`${it.type}-${it.id ?? it.routine_id}-${i}`}
              className={`${it.done ? "done" : ""} ${it.type === "routine" ? "planned" : ""}`}
              role="button"
              tabIndex={0}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("a")) return;
                if (it.type === "event" && it.id) setEditing(it.id);
                else setHint(`“${it.title}” comes from a routine. Change it in Settings → Routines.`);
              }}
              onKeyDown={(e) => e.key === "Enter" && it.type === "event" && it.id && setEditing(it.id)}
            >
              <span className="dp-time">{it.time ?? "anytime"}</span>
              <span className="dp-main">
                <span className="dp-title">
                  {it.done && "✓ "}
                  {it.title}
                </span>
                <span className="dp-meta">
                  {it.duration_minutes ? <span>⌛ {fmtMinutes(it.duration_minutes)}</span> : null}
                  {it.label_name && it.color ? <LabelChip name={it.label_name} color={it.color} /> : null}
                  {it.type === "routine" ? <span title="Routine">🔁</span> : null}
                  {it.on_board ? <span title="Also a task on the board">☑ on board</span> : null}
                  {it.link && (
                    <a className="join-btn" href={it.link} target="_blank" rel="noopener noreferrer">
                      ▶ {joinText(it.link)}
                    </a>
                  )}
                  {it.location && (
                    <a className="where-link" href={mapsUrl(it.location)} target="_blank" rel="noopener noreferrer">
                      📍 {it.location}
                    </a>
                  )}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {hint && (
        <p className="hint" onClick={() => setHint("")}>
          {hint} ✕
        </p>
      )}
      {adding ? (
        <EventForm
          initial={blank}
          submitText={`Add to ${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`}
          onCancel={() => setAdding(false)}
          onSubmit={async (e) => {
            await api.addEvent(e);
            setAdding(false);
            onChanged();
          }}
        />
      ) : (
        <button className="ghost small" onClick={() => setAdding(true)} data-testid="plan-add">
          + Add event
        </button>
      )}
      {editing && <EventModal eventId={editing} onClose={() => setEditing(null)} onChanged={onChanged} />}
    </section>
  );
}
