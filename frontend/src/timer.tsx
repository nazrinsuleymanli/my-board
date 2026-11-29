/* 🍅 Shared focus-timer state for the whole app.
 * The server owns the timer; this keeps a copy, polls it (so phone and computer agree),
 * counts down locally every second, and plays the start click / end chime. */
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, FocusSession, TimerState } from "./api";

// ---------- sounds (generated with Web Audio: no files to load) ----------

let audio: AudioContext | null = null;
function ctx() {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  audio = audio ?? new AC();
  if (audio.state === "suspended") audio.resume().catch(() => undefined);
  return audio;
}

function tone(freq: number, start: number, length: number, volume: number, type: OscillatorType = "sine") {
  const a = ctx();
  if (!a) return;
  const t = a.currentTime + start;
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(a.destination);
  osc.start(t);
  osc.stop(t + length + 0.02);
}

/** Short mechanical click when a session starts. Called from a tap, which also unlocks audio on iPhone. */
export const playClick = () => {
  tone(1800, 0, 0.035, 0.25, "square");
  tone(900, 0.045, 0.04, 0.18, "square");
};
/** Soft three-note chime when a session ends. */
export const playChime = () => [523, 659, 784].forEach((f, i) => tone(f, i * 0.22, 0.9, 0.22));

// ---------- formatting ----------

export const fmtClock = (secs: number) => {
  const s = Math.max(0, Math.round(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
};

// ---------- context ----------

type Ctx = {
  state: TimerState | null;
  /** seconds left in the running session, counted locally */
  remaining: number;
  /** the session that just ran to its end (for the "done — take a break?" pill), until dismissed */
  finished: FocusSession | null;
  dismissFinished: () => void;
  start: (opts?: { kind?: "focus" | "break"; card_id?: number | null; minutes?: number | null }) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  stop: () => Promise<void>;
  refresh: () => Promise<void>;
};
const TimerCtx = createContext<Ctx>(null!);
export const useTimer = () => useContext(TimerCtx);

const POLL_MS = 10_000;

export function TimerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<TimerState | null>(null);
  const [offset, setOffset] = useState(0); // server clock minus this device's clock, in ms
  const [now, setNow] = useState(Date.now());
  const [finished, setFinished] = useState<FocusSession | null>(null);
  const chimed = useRef(new Set<number>());
  const last = useRef<FocusSession | null>(null);

  const apply = useCallback((s: TimerState) => {
    setOffset(Date.parse(s.server_now) - Date.now());
    const prev = last.current;
    // the session we were showing is gone and its time was up: it finished (maybe on another device)
    if (prev && prev.id !== s.active?.id && prev.ends_at && Date.parse(prev.ends_at) <= Date.parse(s.server_now) + 1000) {
      if (!chimed.current.has(prev.id) && s.settings.sounds) playChime();
      chimed.current.add(prev.id);
      setFinished({ ...prev, completed: true });
    }
    last.current = s.active;
    setState(s);
  }, []);

  const refresh = useCallback(async () => {
    try {
      apply(await api.timer());
    } catch {
      /* offline: keep the last state */
    }
  }, [apply]);

  // poll + refresh when the app comes back to the front
  useEffect(() => {
    refresh();
    const id = setInterval(() => document.visibilityState === "visible" && refresh(), POLL_MS);
    const onShow = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, [refresh]);

  // local countdown, once a second while something runs
  const active = state?.active ?? null;
  useEffect(() => {
    if (!active || active.paused) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);

  const remaining = !active
    ? 0
    : active.paused || !active.ends_at
      ? active.remaining_seconds
      : Math.max(0, (Date.parse(active.ends_at) - (now + offset)) / 1000);

  // time is up: chime right away, then let the server close it
  useEffect(() => {
    if (!active || active.paused || remaining > 0 || chimed.current.has(active.id)) return;
    chimed.current.add(active.id);
    if (state?.settings.sounds) playChime();
    setTimeout(refresh, 1500);
  }, [active, remaining, refresh, state?.settings.sounds]);

  // countdown in the browser tab title
  useEffect(() => {
    const base = "my board";
    document.title = active ? `${active.paused ? "⏸" : active.kind === "break" ? "☕" : "🍅"} ${fmtClock(remaining)} · ${base}` : base;
  }, [active, remaining]);

  const run = useCallback(
    async (call: Promise<TimerState>) => {
      try {
        apply(await call);
      } catch {
        refresh();
      }
    },
    [apply, refresh],
  );

  const value: Ctx = {
    state,
    remaining,
    finished,
    dismissFinished: () => setFinished(null),
    start: async (opts = {}) => {
      if (state?.settings.sounds ?? true) playClick();
      setFinished(null);
      last.current = null; // a session we replace on purpose is not "finished"
      await run(api.timerStart(opts));
    },
    pause: () => run(api.timerPause()),
    resume: async () => {
      if (state?.settings.sounds) playClick();
      await run(api.timerResume());
    },
    stop: async () => {
      last.current = null;
      await run(api.timerStop());
    },
    refresh,
  };

  return <TimerCtx.Provider value={value}>{children}</TimerCtx.Provider>;
}
