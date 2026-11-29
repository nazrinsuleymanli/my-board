import { useState } from "react";
import { Link } from "react-router-dom";
import { api, parseIso, PlannerItem, Special, todayIso } from "../api";
import { isHttpLink, joinText, mapsUrl } from "../meeting";
import { LABEL_COLORS } from "./CardFace";
import { fmtMinutes } from "./DayFocus";
import { LabelChip, LabelPicker, useLabels } from "./Labels";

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

/** Side panel for the selected day: its items in time order + add a timed item. */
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
        <p className="hint">Nothing planned yet.</p>
      ) : (
        <ul className="dp-items" data-testid="day-plan-items">
          {items.map((it, i) => (
            <li key={`${it.type}-${it.id ?? it.routine_id}-${i}`} className={`${it.done ? "done" : ""} ${it.type === "routine" ? "planned" : ""}`}>
              <span className="dp-time">{it.time ?? "anytime"}</span>
              <span className="dp-main">
                <span className="dp-title">
                  {it.done && "✓ "}
                  {it.title}
                </span>
                <span className="dp-meta">
                  {it.duration_minutes ? <span>⌛ {fmtMinutes(it.duration_minutes)}</span> : null}
                  {it.label_name && it.color ? <LabelChip name={it.label_name} color={it.color} /> : null}
                  {it.type === "routine" || it.routine_id ? <span title="Routine">🔁</span> : null}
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
      <AddPlanItem day={day} onAdded={onChanged} />
    </section>
  );
}

function AddPlanItem({ day, onAdded }: { day: string; onAdded: () => void }) {
  const { labels } = useLabels();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [time, setTime] = useState("");
  const [length, setLength] = useState("");
  const [labelId, setLabelId] = useState<number | null>(null);
  const [link, setLink] = useState("");
  const [location, setLocation] = useState("");
  const [error, setError] = useState("");

  if (!open)
    return (
      <button className="ghost small" onClick={() => setOpen(true)} data-testid="plan-add">
        + Add item
      </button>
    );

  const reset = () => {
    setTitle("");
    setTime("");
    setLength("");
    setLink("");
    setLocation("");
    setError("");
  };
  const minutes = parseInt(length, 10);
  return (
    <form
      className="plan-form"
      data-testid="plan-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim()) return;
        if (link.trim() && !isHttpLink(link)) return setError("The link must start with http:// or https://");
        try {
          await api.addDayCard(day, {
            title: title.trim(),
            time: time || null,
            duration_minutes: minutes >= 1 ? Math.min(minutes, 1440) : null,
            label_id: labelId,
            link: link.trim() || null,
            location: location.trim() || null,
          });
          reset();
          onAdded();
        } catch (err) {
          setError(String((err as Error).message));
        }
      }}
    >
      <input autoFocus placeholder="What? e.g. Interview with Acme" value={title} maxLength={500} onChange={(e) => setTitle(e.target.value)} aria-label="Item title" />
      <div className="row">
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Item time" />
        <input type="number" min={1} max={1440} placeholder="min" value={length} onChange={(e) => setLength(e.target.value)} aria-label="Item length" />
      </div>
      <LabelPicker labels={labels} value={labelId} onChange={setLabelId} />
      <input type="url" placeholder="Meeting link (optional)" value={link} onChange={(e) => setLink(e.target.value)} aria-label="Item link" />
      <input placeholder="Location (optional)" value={location} maxLength={300} onChange={(e) => setLocation(e.target.value)} aria-label="Item location" />
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="primary" type="submit" disabled={!title.trim()}>
          Add to {parseIso(day).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
        </button>
        <button className="ghost" type="button" onClick={() => (reset(), setOpen(false))}>
          Cancel
        </button>
      </div>
    </form>
  );
}
