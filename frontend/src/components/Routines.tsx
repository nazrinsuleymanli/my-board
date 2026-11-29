import { useCallback, useEffect, useState } from "react";
import { api, Routine, RoutineIn } from "../api";
import { isHttpLink, joinText, REMIND_CHOICES } from "../meeting";
import { fmtMinutes } from "./DayFocus";
import { LabelChip, LabelPicker, useLabels } from "./Labels";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]; // 0 = Monday, like the API
const WEEKDAYS = [0, 1, 2, 3, 4];

const empty: RoutineIn = {
  title: "",
  time: null,
  duration_minutes: null,
  label_id: null,
  weekdays: WEEKDAYS,
  end_date: null,
  link: null,
  location: null,
  remind_minutes: null,
  add_to_board: true,
};

function daysText(days: number[]) {
  if (days.length === 7) return "Every day";
  if (days.join() === WEEKDAYS.join()) return "Mon–Fri";
  if (days.join() === "5,6") return "Weekends";
  return days.map((d) => DAYS[d]).join(", ");
}

/** Settings panel: repeating events that land on the day board as normal cards. */
export function RoutinesPanel() {
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [error, setError] = useState("");
  const { labels } = useLabels();
  const reload = useCallback(() => {
    api.routines().then(setRoutines).catch(() => undefined);
  }, []);
  useEffect(reload, [reload]);

  const save = async (r: RoutineIn, id?: number) => {
    setError("");
    try {
      if (id) await api.patchRoutine(id, { ...r, time: r.time ?? "", duration_minutes: r.duration_minutes ?? 0, link: r.link ?? "", location: r.location ?? "" });
      else await api.addRoutine(r);
      setEditing(null);
      reload();
    } catch (e) {
      setError(String((e as Error).message));
    }
  };

  return (
    <section className="panel" data-testid="routines-panel">
      <h2>Routines 🔁</h2>
      <p className="hint">
        Repeating events, e.g. a daily meeting at 07:30 on weekdays. Each matching day gets a card you can move to Done, and its length counts as
        work. Changes only affect future days.
      </p>
      <ul className="routine-list">
        {routines.map((r) =>
          editing === r.id ? (
            <li key={r.id}>
              <RoutineForm initial={r} onSave={(v) => save(v, r.id)} onCancel={() => setEditing(null)} />
            </li>
          ) : (
            <li key={r.id} className="routine-row" data-testid={`routine-${r.title}`}>
              <span className="rr-time">{r.time ?? "—"}</span>
              <span className="rr-main">
                <strong>{r.title}</strong>
                <span className="rr-sub">
                  {daysText(r.weekdays)}
                  {r.duration_minutes ? ` · ${fmtMinutes(r.duration_minutes)}` : ""}
                  {r.end_date ? ` · until ${r.end_date}` : ""}
                  {r.link ? ` · ${joinText(r.link).replace("Join ", "")}` : ""}
                  {r.location ? ` · 📍 ${r.location}` : ""}
                  {r.add_to_board ? "" : " · calendar only"}
                </span>
              </span>
              {(() => {
                const l = labels.find((x) => x.id === r.label_id);
                return l ? <LabelChip name={l.name} color={l.color} /> : null;
              })()}
              <button className="icon-btn" aria-label={`Edit ${r.title}`} onClick={() => setEditing(r.id)}>
                ✎
              </button>
              <button
                className="icon-btn"
                aria-label={`Delete ${r.title}`}
                onClick={async () => {
                  if (!confirm(`Delete “${r.title}”? Today's and past cards stay; future ones are removed.`)) return;
                  await api.deleteRoutine(r.id);
                  reload();
                }}
              >
                ✕
              </button>
            </li>
          ),
        )}
      </ul>
      {editing === "new" ? (
        <RoutineForm initial={empty} onSave={(v) => save(v)} onCancel={() => setEditing(null)} />
      ) : (
        <button className="ghost small" onClick={() => setEditing("new")}>
          + Add routine
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function RoutineForm({ initial, onSave, onCancel }: { initial: RoutineIn; onSave: (r: RoutineIn) => void; onCancel: () => void }) {
  const [r, setR] = useState<RoutineIn>(initial);
  const badLink = !!r.link && !isHttpLink(r.link);
  const { labels } = useLabels();
  const set = (patch: Partial<RoutineIn>) => setR((x) => ({ ...x, ...patch }));
  const toggleDay = (d: number) =>
    set({ weekdays: r.weekdays.includes(d) ? r.weekdays.filter((x) => x !== d) : [...r.weekdays, d].sort() });
  return (
    <form
      className="routine-form"
      data-testid="routine-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (r.title.trim() && r.weekdays.length && !badLink) onSave({ ...r, title: r.title.trim(), link: r.link?.trim() || null });
      }}
    >
      <div className="rf-row">
        <label className="rf-title">
          <span>Title</span>
          <input value={r.title} maxLength={200} placeholder="e.g. Daily meeting" onChange={(e) => set({ title: e.target.value })} aria-label="Routine title" />
        </label>
        <label>
          <span>Time</span>
          <input type="time" value={r.time ?? ""} onChange={(e) => set({ time: e.target.value || null })} aria-label="Routine time" />
        </label>
        <label>
          <span>Length (min)</span>
          <input
            type="number"
            min={1}
            max={1440}
            value={r.duration_minutes ?? ""}
            placeholder="30"
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              set({ duration_minutes: v >= 1 ? Math.min(v, 1440) : null });
            }}
            aria-label="Routine length"
          />
        </label>
      </div>
      <div className="rf-days" role="group" aria-label="Weekdays">
        {DAYS.map((name, d) => (
          <button key={d} type="button" className={`day-chip ${r.weekdays.includes(d) ? "on" : ""}`} aria-pressed={r.weekdays.includes(d)} onClick={() => toggleDay(d)}>
            {name}
          </button>
        ))}
      </div>
      <div className="rf-row">
        <div>
          <span className="field-label">Label</span>
          <LabelPicker labels={labels} value={r.label_id} onChange={(id) => set({ label_id: id })} />
        </div>
        <label>
          <span>Ends (optional)</span>
          <input type="date" value={r.end_date ?? ""} onChange={(e) => set({ end_date: e.target.value || null })} aria-label="Routine end date" />
        </label>
      </div>
      <div className="rf-row">
        <label className="rf-title">
          <span>Meeting link</span>
          <input type="url" value={r.link ?? ""} placeholder="https://teams.microsoft.com/…" onChange={(e) => set({ link: e.target.value || null })} aria-label="Routine link" />
        </label>
        <label className="rf-title">
          <span>Location</span>
          <input value={r.location ?? ""} maxLength={300} placeholder="Office, 3rd floor" onChange={(e) => set({ location: e.target.value || null })} aria-label="Routine location" />
        </label>
        <label>
          <span>Reminder</span>
          <select
            aria-label="Routine reminder"
            value={r.remind_minutes ?? "default"}
            onChange={(e) => set({ remind_minutes: e.target.value === "default" ? null : Number(e.target.value) })}
          >
            <option value="default">Default</option>
            {REMIND_CHOICES.map((m) => (
              <option key={m} value={m}>
                {m ? `${m} min before` : "Off"}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="toggle on-board">
        <input type="checkbox" checked={r.add_to_board} onChange={(e) => set({ add_to_board: e.target.checked })} aria-label="Add to my board as a task" />
        <span>
          Add to my board as a task
          <small> — on each matching day; its length counts as work when done. It always shows in the calendar.</small>
        </span>
      </label>
      {badLink && <p className="error">The link must start with http:// or https://</p>}
      <div className="row">
        <button className="primary" type="submit" disabled={!r.title.trim() || !r.weekdays.length || badLink}>
          Save
        </button>
        <button className="ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
