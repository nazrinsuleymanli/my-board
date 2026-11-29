import { useState } from "react";
import { api, Card, FocusSettings } from "../api";
import { fmtClock, useTimer } from "../timer";
import { fmtMinutes } from "./DayFocus";
import { Modal } from "./Modal";

const PRESETS = [25, 50, 90];

// ---------- choose a length, then start ----------

/** "Start 50 min" plus one-off lengths (25 / 90 / any number) for this session only. */
export function FocusChooser({ card, onStarted }: { card?: Card; onStarted?: () => void }) {
  const { state, start } = useTimer();
  const def = state?.settings.focus_minutes ?? 50;
  const [custom, setCustom] = useState("");
  const running = state?.active;
  const go = async (minutes: number) => {
    await start({ card_id: card?.id ?? null, minutes });
    onStarted?.();
  };
  const others = [...new Set(PRESETS)].filter((m) => m !== def);
  return (
    <div className="focus-chooser" data-testid="focus-chooser">
      <button className="primary big" onClick={() => go(def)}>
        ▶ Start {fmtMinutes(def)}
      </button>
      <div className="row">
        {others.map((m) => (
          <button key={m} className="ghost small" onClick={() => go(m)}>
            {fmtMinutes(m)}
          </button>
        ))}
        <form
          className="custom-len"
          onSubmit={(e) => {
            e.preventDefault();
            const m = parseInt(custom, 10);
            if (m >= 1 && m <= 240) go(m);
          }}
        >
          <input inputMode="numeric" placeholder="min" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Custom minutes" />
          <button className="ghost small" type="submit">
            Go
          </button>
        </form>
      </div>
      {running && running.card_id !== card?.id && (
        <p className="hint">This ends the running session{running.card_title ? ` (“${running.card_title}”)` : ""} and keeps its time.</p>
      )}
    </div>
  );
}

/** ▶ on a card. Opens the chooser; shows 🍅 while this card is the one in focus. */
export function CardFocusButton({ card }: { card: Card }) {
  const { state } = useTimer();
  const [open, setOpen] = useState(false);
  const isActive = state?.active?.card_id === card.id && state.active.kind === "focus";
  const stop = (e: React.SyntheticEvent) => e.stopPropagation(); // don't drag or open the card
  return (
    <>
      <button
        className={`card-focus ${isActive ? "on" : ""}`}
        aria-label={`Focus on ${card.title}`}
        title="Start a focus session"
        onPointerDown={stop}
        onKeyDown={stop}
        onClick={(e) => (stop(e), setOpen(true))}
      >
        {isActive ? "🍅" : "▶"}
      </button>
      {open && (
        // the modal is a portal, but React events still bubble to the card: stop them here
        <span onClick={stop} onPointerDown={stop} onKeyDown={stop} onMouseDown={stop}>
          <Modal onClose={() => setOpen(false)} label="Focus">
            <div className="focus-modal">
              <p className="eyebrow">Focus on</p>
              <h2>{card.title}</h2>
              <FocusChooser card={card} onStarted={() => setOpen(false)} />
            </div>
          </Modal>
        </span>
      )}
    </>
  );
}

// ---------- the floating pill ----------

export function TimerPill() {
  const { state, remaining, finished, dismissFinished, start, pause, resume, stop } = useTimer();
  const a = state?.active;

  if (a)
    return (
      <div className={`timer-pill ${a.kind} ${a.paused ? "paused" : ""}`} data-testid="timer-pill" role="timer">
        <span className="tp-icon">{a.kind === "break" ? "☕" : "🍅"}</span>
        <span className="tp-time" data-testid="timer-time">
          {fmtClock(remaining)}
        </span>
        <span className="tp-what">{a.kind === "break" ? "Break" : a.card_title || "Focus"}</span>
        {a.paused ? (
          <button className="icon-btn" aria-label="Resume" onClick={resume}>
            ▶
          </button>
        ) : (
          <button className="icon-btn" aria-label="Pause" onClick={pause}>
            ⏸
          </button>
        )}
        <button className="icon-btn" aria-label={a.kind === "break" ? "Skip break" : "Stop"} onClick={stop}>
          ■
        </button>
      </div>
    );

  if (finished)
    return (
      <div className="timer-pill done" data-testid="timer-pill">
        {finished.kind === "focus" ? (
          <>
            <span className="tp-what">✓ {fmtMinutes(Math.round(finished.planned_seconds / 60))} done</span>
            <button className="ghost small" onClick={() => start({ kind: "break" })}>
              ☕ Break
            </button>
            <button className="ghost small" onClick={() => start({ card_id: finished.card_id })}>
              ▶ Again
            </button>
          </>
        ) : (
          <>
            <span className="tp-what">Break is over</span>
            <button className="ghost small" onClick={() => start({})}>
              ▶ Focus
            </button>
          </>
        )}
        <button className="icon-btn" aria-label="Dismiss" onClick={dismissFinished}>
          ✕
        </button>
      </div>
    );

  return null;
}

// ---------- today's focus time, for the day focus strip ----------

export function FocusProgress({ goalMinutes }: { goalMinutes: number | null }) {
  const { state, remaining } = useTimer();
  if (!state) return null;
  const a = state.active;
  // include the running focus session, so the chip grows while you work
  const live = a && a.kind === "focus" ? a.planned_seconds - remaining : 0;
  const mins = Math.floor((state.today.focus_seconds + live) / 60);
  if (!mins && !goalMinutes) return null;
  const pct = goalMinutes ? Math.min(100, (mins / goalMinutes) * 100) : 0;
  return (
    <span className="focus-progress" data-testid="focus-progress">
      ⏱ {fmtMinutes(mins)}
      {goalMinutes ? ` / ${fmtMinutes(goalMinutes)}` : ""}
      {goalMinutes ? (
        <span className="bar">
          <span style={{ width: `${pct}%` }} />
        </span>
      ) : null}
    </span>
  );
}

// ---------- settings ----------

function NumberField({ label, value, max, onSave }: { label: string; value: number; max: number; onSave: (v: number) => void }) {
  return (
    <label>
      <span>{label}</span>
      <input
        type="number"
        min={1}
        max={max}
        defaultValue={value}
        key={value}
        aria-label={label}
        onBlur={(e) => {
          const v = parseInt(e.target.value, 10);
          if (v >= 1 && v <= max && v !== value) onSave(v);
          else e.target.value = String(value);
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
    </label>
  );
}

export function TimerSettingsPanel() {
  const { state, refresh } = useTimer();
  const s = state?.settings;
  if (!s) return null;
  const save = async (patch: Partial<FocusSettings>) => {
    await api.timerSettings(patch);
    await refresh();
  };
  return (
    <section className="panel" data-testid="timer-panel">
      <h2>Focus timer 🍅</h2>
      <p className="hint">Your usual session length. When you press ▶ on a card you can still pick another length just for that session.</p>
      <div className="field-label">Session length</div>
      <div className="row timer-presets">
        {PRESETS.map((m) => (
          <button key={m} className={`ghost small ${s.focus_minutes === m ? "on" : ""}`} aria-pressed={s.focus_minutes === m} onClick={() => save({ focus_minutes: m })}>
            {fmtMinutes(m)}
          </button>
        ))}
        <NumberField label="Session minutes" value={s.focus_minutes} max={240} onSave={(v) => save({ focus_minutes: v })} />
      </div>
      <div className="timer-fields">
        <NumberField label="Short break" value={s.short_break_minutes} max={120} onSave={(v) => save({ short_break_minutes: v })} />
        <NumberField label="Long break" value={s.long_break_minutes} max={120} onSave={(v) => save({ long_break_minutes: v })} />
        <NumberField label="Long break after (sessions)" value={s.long_break_every} max={12} onSave={(v) => save({ long_break_every: v })} />
      </div>
      <label className="toggle">
        <input type="checkbox" checked={s.sounds} onChange={(e) => save({ sounds: e.target.checked })} />
        Sounds (click on start, chime at the end)
      </label>
      <label className="toggle">
        <input type="checkbox" checked={s.notifications} onChange={(e) => save({ notifications: e.target.checked })} />
        Notification when a session or break ends
      </label>
      <p className="hint">Notifications arrive on every device where notifications are turned on (see “Morning &amp; evening messages” below), even when the app is closed.</p>
    </section>
  );
}
