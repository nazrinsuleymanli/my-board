import { useEffect, useState } from "react";
import { api, DayFocus, parseIso, todayIso } from "../api";
import { useTimer } from "../timer";
import { FocusProgress } from "./FocusTimer";

export const fmtMinutes = (m: number) => {
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h && r ? `${h}h ${r}m` : h ? `${h}h` : `${r}m`;
};

const isEmpty = (f: { goal: string; goal_minutes: number | null; avoid: string[] }) => !f.goal && !f.goal_minutes && !f.avoid.length;

/** The intention for the day, above the board: main goal + "not today" reminders. */
export function DayFocusStrip({ day }: { day: string }) {
  const [focus, setFocus] = useState<DayFocus | null>(null);
  const [editing, setEditing] = useState(false);
  const isToday = day === todayIso();
  const timer = useTimer();
  const startBtn = isToday && !timer.state?.active && (
    <button className="ghost small" onClick={() => timer.start({})} data-testid="focus-start">
      ▶ Focus
    </button>
  );

  useEffect(() => {
    setEditing(false);
    api.focus(day).then(setFocus).catch(() => undefined);
  }, [day]);

  if (!focus) return null;
  const prev = focus.previous;

  if (editing)
    return (
      <FocusEditor
        focus={focus}
        onCancel={() => setEditing(false)}
        onSaved={(f) => (setFocus({ ...f, previous: prev }), setEditing(false))}
      />
    );

  if (isEmpty(focus))
    return (
      <div className="focus-strip empty" data-testid="focus-strip">
        <button className="ghost small" onClick={() => setEditing(true)}>
          🎯 Set the focus of the day
        </button>
        {prev && !isEmpty(prev) && (
          <button
            className="ghost small"
            onClick={async () => setFocus({ ...(await api.copyFocus(day)), previous: prev })}
            title={`Copy from ${parseIso(prev.day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" })}`}
          >
            ↻ Same as before{prev.goal ? `: ${prev.goal}` : ""}
            {prev.goal_minutes ? ` · ${fmtMinutes(prev.goal_minutes)}` : ""}
          </button>
        )}
        {isToday && <FocusProgress goalMinutes={null} />}
        {startBtn}
      </div>
    );

  return (
    <div className="focus-strip" data-testid="focus-strip">
      {(focus.goal || focus.goal_minutes) && (
        <span className="focus-goal" data-testid="focus-goal">
          🎯 {focus.goal || "Focus"}
          {focus.goal_minutes ? <em> · goal {fmtMinutes(focus.goal_minutes)}</em> : null}
        </span>
      )}
      {focus.avoid.length > 0 && (
        <span className="focus-avoid" data-testid="focus-avoid">
          🚫 Not today:
          {focus.avoid.map((a) => (
            <span key={a} className="avoid-chip">
              {a}
            </span>
          ))}
        </span>
      )}
      {isToday && <FocusProgress goalMinutes={focus.goal_minutes} />}
      {startBtn}
      <button className="icon-btn" aria-label="Edit focus" onClick={() => setEditing(true)}>
        ✎
      </button>
    </div>
  );
}

function FocusEditor({
  focus,
  onCancel,
  onSaved,
}: {
  focus: DayFocus;
  onCancel: () => void;
  onSaved: (f: DayFocus) => void;
}) {
  const [goal, setGoal] = useState(focus.goal);
  const [hours, setHours] = useState(focus.goal_minutes ? String(focus.goal_minutes / 60) : "");
  const [avoid, setAvoid] = useState<string[]>(focus.avoid);
  const [newAvoid, setNewAvoid] = useState("");
  const [error, setError] = useState("");

  const addAvoid = () => {
    const v = newAvoid.trim();
    if (v && !avoid.some((a) => a.toLowerCase() === v.toLowerCase())) setAvoid([...avoid, v]);
    setNewAvoid("");
  };

  const save = async () => {
    const h = parseFloat(hours.replace(",", "."));
    const pending = newAvoid.trim() && !avoid.some((a) => a.toLowerCase() === newAvoid.trim().toLowerCase());
    try {
      const f = await api.putFocus(focus.day, {
        goal,
        goal_minutes: h > 0 ? Math.round(h * 60) : null,
        avoid: pending ? [...avoid, newAvoid.trim()] : avoid,
      });
      onSaved({ ...f, previous: null });
    } catch (e) {
      setError(String((e as Error).message));
    }
  };

  return (
    <form
      className="focus-strip editing"
      data-testid="focus-editor"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label>
        <span>Main goal</span>
        <input value={goal} maxLength={200} placeholder="e.g. Study" onChange={(e) => setGoal(e.target.value)} aria-label="Main goal" />
      </label>
      <label className="hours">
        <span>Hours</span>
        <input
          inputMode="decimal"
          value={hours}
          placeholder="4"
          onChange={(e) => setHours(e.target.value)}
          aria-label="Goal hours"
        />
      </label>
      <div className="avoid-edit">
        <span>Not today</span>
        <div className="avoid-row">
          {avoid.map((a) => (
            <span key={a} className="avoid-chip">
              {a}
              <button type="button" aria-label={`Remove ${a}`} onClick={() => setAvoid(avoid.filter((x) => x !== a))}>
                ✕
              </button>
            </span>
          ))}
          <input
            value={newAvoid}
            maxLength={40}
            placeholder="e.g. YouTube ↵"
            aria-label="Add not today"
            onChange={(e) => setNewAvoid(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addAvoid();
              }
            }}
          />
        </div>
      </div>
      <div className="row">
        <button className="primary" type="submit">
          Save
        </button>
        <button className="ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}
