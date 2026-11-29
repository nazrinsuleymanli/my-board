/* 🗓 Week planner: 7 columns (Mon–Sun), hours from top to bottom, like a paper week planner.
 * Each timed card is a block at its time, as tall as its length. Drag a block to move it,
 * drag its bottom edge to change the length, click an empty slot to add, click a block to open it.
 * Phone: one day at a time (swipe or ‹ ›); press and hold a block to drag it. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { addDays, api, Card, parseIso, PlannerItem, todayIso } from "../api";
import { CardModal } from "../components/CardModal";
import { LABEL_COLORS } from "../components/CardFace";
import { fmtMinutes } from "../components/DayFocus";
import { LabelPicker, useLabels } from "../components/Labels";
import { Modal } from "../components/Modal";
import { joinText } from "../meeting";

const HOUR_PX = 48;
const SNAP = 15; // minutes
const DEFAULT_LEN = 30; // a block without a length is drawn 30 min tall
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOLD_MS = 300; // phone: press and hold before a drag starts (so normal swipes still scroll)

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
const toTime = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const snap = (min: number) => Math.round(min / SNAP) * SNAP;
const mondayOf = (day: string) => addDays(day, -((parseIso(day).getDay() + 6) % 7));
const lenOf = (it: PlannerItem) => it.duration_minutes ?? DEFAULT_LEN;

function useNarrow() {
  const q = "(max-width: 760px)";
  const [narrow, setNarrow] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}

/** Side-by-side lanes for blocks that overlap in time. */
function layoutLanes(items: PlannerItem[]) {
  const timed = items.filter((it) => it.time).sort((a, b) => toMin(a.time!) - toMin(b.time!));
  const out = new Map<PlannerItem, { lane: number; lanes: number }>();
  let cluster: PlannerItem[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    cluster.forEach((it) => (out.get(it)!.lanes = laneEnds.length));
    cluster = [];
    laneEnds = [];
  };
  for (const it of timed) {
    const s = toMin(it.time!);
    const e = s + lenOf(it);
    if (s >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= s);
    if (lane === -1) lane = laneEnds.push(e) - 1;
    else laneEnds[lane] = e;
    out.set(it, { lane, lanes: 1 });
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, e);
  }
  flush();
  return out;
}

type Drag = {
  item: PlannerItem;
  day: string;
  mode: "move" | "resize";
  x: number;
  y: number;
  colWidth: number;
  dDays: number;
  dMin: number;
  active: boolean; // false until moved (mouse) or held (touch)
};

export function WeekPage() {
  const params = useParams();
  const nav = useNavigate();
  const today = todayIso();
  const narrow = useNarrow();
  const anchor = params.day ?? today;
  const start = mondayOf(anchor);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const pick = () => (params.day && days.includes(params.day) ? params.day : days.includes(today) ? today : start);
  const [focusDay, setFocusDay] = useState(pick); // phone: the one day shown
  const [items, setItems] = useState<Record<string, PlannerItem[]>>({});
  const [adding, setAdding] = useState<{ day: string; time: string } | null>(null);
  const [openCard, setOpenCard] = useState<Card | null>(null);
  const [hint, setHint] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const holdTimer = useRef<number>();
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(new Date());

  const load = useCallback(() => {
    api.planner(start, addDays(start, 6)).then((p) => setItems(p.days)).catch(() => undefined);
  }, [start]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!days.includes(focusDay)) setFocusDay(pick());
  }, [start]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  const shown = narrow ? [focusDay] : days;
  const all = shown.flatMap((d) => items[d] ?? []);
  const startHour = Math.min(6, ...all.filter((i) => i.time).map((i) => Math.floor(toMin(i.time!) / 60)));
  const endHour = Math.max(23, ...all.filter((i) => i.time).map((i) => Math.min(24, Math.ceil((toMin(i.time!) + lenOf(i)) / 60))));
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const yOf = (min: number) => ((min - startHour * 60) / 60) * HOUR_PX;

  // start the view around 07:00 (or an hour before now)
  useEffect(() => {
    const h = Math.max(startHour, Math.min(7, new Date().getHours() - 1));
    if (scroller.current) scroller.current.scrollTop = (h - startHour) * HOUR_PX;
  }, [startHour, narrow]);

  // ---------- navigation ----------
  const goWeek = (n: number) => nav(`/week/${addDays(start, 7 * n)}`);
  const goDay = (n: number) => {
    const d = addDays(focusDay, n);
    if (days.includes(d)) setFocusDay(d);
    else {
      setFocusDay(d);
      nav(`/week/${d}`);
    }
  };
  const swipe = useRef<{ x: number; y: number } | null>(null);

  // ---------- open / drag ----------
  const openItem = useCallback(async (it: PlannerItem, day: string) => {
    if (it.type === "routine") {
      setHint(`“${it.title}” is planned from a routine. Change it in Settings → Routines.`);
      return;
    }
    const board = await api.dailyBoard(day, false);
    const card = board.lists.flatMap((l) => l.cards).find((c) => c.id === it.id);
    if (card) setOpenCard(card);
  }, []);

  const finish = useCallback(
    async (d: Drag) => {
      const it = d.item;
      if (!d.active) return openItem(it, d.day); // a plain click
      if (it.type !== "card" || it.id == null || !it.time) return;
      try {
        if (d.mode === "resize") {
          const len = Math.max(SNAP, snap(lenOf(it) + d.dMin));
          if (len !== it.duration_minutes) await api.patchCard(it.id, { duration_minutes: len });
        } else {
          const visible = narrow ? [focusDay] : days;
          const idx = Math.min(visible.length - 1, Math.max(0, visible.indexOf(d.day) + d.dDays));
          const newDay = visible[idx];
          const newMin = Math.min(24 * 60 - SNAP, Math.max(0, snap(toMin(it.time!) + d.dMin)));
          if (newDay !== d.day) await api.moveCardToDay(it.id, newDay);
          if (toTime(newMin) !== it.time) await api.patchCard(it.id, { time: toTime(newMin) });
        }
      } finally {
        load();
      }
    },
    [days, focusDay, load, narrow, openItem],
  );

  // layout effect: listeners must be in place before a quick click's pointerup arrives
  useLayoutEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.active) {
        if (Math.hypot(dx, dy) < 6) return;
        if (e.pointerType === "touch") {
          // moved before the hold finished: it's a scroll, not a drag
          clearTimeout(holdTimer.current);
          dragRef.current = null;
          setDrag(null);
          return;
        }
        d.active = true;
      }
      const next = { ...d, dDays: d.mode === "move" ? Math.round(dx / d.colWidth) : 0, dMin: snap((dy / HOUR_PX) * 60) };
      dragRef.current = next;
      setDrag(next);
    };
    const up = () => {
      clearTimeout(holdTimer.current);
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (d) finish(d);
    };
    // while a touch drag is active, stop the page from scrolling
    const noScroll = (e: TouchEvent) => dragRef.current?.active && e.preventDefault();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    document.addEventListener("touchmove", noScroll, { passive: false });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.removeEventListener("touchmove", noScroll);
    };
  }, [drag !== null, finish]); // eslint-disable-line react-hooks/exhaustive-deps

  const startDrag = (e: React.PointerEvent, item: PlannerItem, day: string, mode: Drag["mode"]) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const col = (e.currentTarget as HTMLElement).closest(".wk-col") as HTMLElement;
    const d: Drag = { item, day, mode, x: e.clientX, y: e.clientY, colWidth: col.offsetWidth, dDays: 0, dMin: 0, active: false };
    dragRef.current = d;
    setDrag(d);
    if (e.pointerType === "touch" && item.type === "card") {
      holdTimer.current = window.setTimeout(() => {
        if (dragRef.current) {
          dragRef.current = { ...dragRef.current, active: true };
          setDrag(dragRef.current);
          navigator.vibrate?.(15);
        }
      }, HOLD_MS);
    }
  };

  const clickSlot = (e: React.MouseEvent, day: string) => {
    if ((e.target as HTMLElement).closest(".wk-block")) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const min = Math.floor(((e.clientY - rect.top) / HOUR_PX) * 2) * 30 + startHour * 60; // 30-min slots
    setAdding({ day, time: toTime(Math.min(min, 23 * 60 + 30)) });
  };

  const weekLabel = `${parseIso(start).toLocaleDateString(undefined, { day: "numeric", month: "short" })} – ${parseIso(addDays(start, 6)).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`;
  const nowMin = now.getHours() * 60 + now.getMinutes();

  return (
    <div className="page week-page" data-testid="week-page">
      <header className="page-head week-head">
        {narrow ? (
          <>
            <button className="icon-btn" aria-label="Previous day" onClick={() => goDay(-1)}>
              ‹
            </button>
            <h1>{parseIso(focusDay).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</h1>
            <button className="icon-btn" aria-label="Next day" onClick={() => goDay(1)}>
              ›
            </button>
          </>
        ) : (
          <>
            <button className="icon-btn" aria-label="Previous week" onClick={() => goWeek(-1)}>
              ‹
            </button>
            <h1>{weekLabel}</h1>
            <button className="icon-btn" aria-label="Next week" onClick={() => goWeek(1)}>
              ›
            </button>
          </>
        )}
        {!days.includes(today) || (narrow && focusDay !== today) ? (
          <button className="pill-link" onClick={() => (setFocusDay(today), nav("/week"))}>
            {narrow ? "today" : "this week"}
          </button>
        ) : null}
        <ViewSwitch current="week" />
      </header>
      {hint && (
        <p className="hint wk-hint" onClick={() => setHint("")}>
          {hint} ✕
        </p>
      )}

      <div className="wk" style={{ ["--cols" as string]: shown.length }}>
        {/* day headers + totals + anytime items */}
        <div className="wk-top">
          <div className="wk-gutter" />
          {shown.map((d) => {
            const list = items[d] ?? [];
            const planned = list.reduce((n, it) => n + (it.duration_minutes ?? 0), 0);
            const done = list.filter((it) => it.done).reduce((n, it) => n + (it.duration_minutes ?? 0), 0);
            const anytime = list.filter((it) => !it.time);
            const date = parseIso(d);
            return (
              <div key={d} className={`wk-dayhead ${d === today ? "today" : ""}`} data-testid={`wk-head-${d}`}>
                <Link to={d === today ? "/" : `/day/${d}`} className="wk-dayname">
                  <span>{DAY_NAMES[(date.getDay() + 6) % 7]}</span> <b>{date.getDate()}</b>
                </Link>
                {(planned > 0 || done > 0) && (
                  <span className="wk-total" data-testid={`wk-total-${d}`}>
                    {fmtMinutes(planned)} planned{done ? ` · ${fmtMinutes(done)} done` : ""}
                  </span>
                )}
                {anytime.map((it, j) => (
                  <button
                    key={j}
                    className={`wk-anytime ${it.done ? "done" : ""}`}
                    style={{ ["--c" as string]: it.color ? LABEL_COLORS[it.color] : "var(--meta)" }}
                    onClick={() => openItem(it, d)}
                  >
                    {it.done ? "✓ " : ""}
                    {it.title}
                  </button>
                ))}
              </div>
            );
          })}
        </div>

        {/* the hour grid */}
        <div
          className="wk-scroll"
          ref={scroller}
          onTouchStart={(e) => narrow && (swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
          onTouchEnd={(e) => {
            const s = swipe.current;
            swipe.current = null;
            if (!s || !narrow || dragRef.current) return;
            const dx = e.changedTouches[0].clientX - s.x;
            const dy = e.changedTouches[0].clientY - s.y;
            if (Math.abs(dx) > 60 && Math.abs(dy) < 40) goDay(dx < 0 ? 1 : -1);
          }}
        >
          <div className="wk-grid" style={{ height: hours.length * HOUR_PX }}>
            <div className="wk-gutter">
              {hours.map((h) => (
                <span key={h} style={{ top: (h - startHour) * HOUR_PX }}>
                  {String(h).padStart(2, "0")}:00
                </span>
              ))}
            </div>
            {shown.map((d) => {
              const list = items[d] ?? [];
              const lanes = layoutLanes(list);
              return (
                <div key={d} className={`wk-col ${d === today ? "today" : ""}`} onClick={(e) => clickSlot(e, d)} data-testid={`wk-col-${d}`}>
                  {hours.map((h) => (
                    <div key={h} className="wk-hour" style={{ top: (h - startHour) * HOUR_PX }} />
                  ))}
                  {d === today && nowMin >= startHour * 60 && nowMin <= endHour * 60 && (
                    <div className="wk-now" style={{ top: yOf(nowMin) }} />
                  )}
                  {list
                    .filter((it) => it.time)
                    .map((it, j) => {
                      const pos = lanes.get(it)!;
                      const isDragged = drag?.active && drag.item === it;
                      const len = isDragged && drag.mode === "resize" ? Math.max(SNAP, snap(lenOf(it) + drag.dMin)) : lenOf(it);
                      const dy = isDragged && drag.mode === "move" ? (drag.dMin / 60) * HOUR_PX : 0;
                      const dx = isDragged && drag.mode === "move" ? drag.dDays * drag.colWidth : 0;
                      const startMin = toMin(it.time!) + (isDragged && drag.mode === "move" ? drag.dMin : 0);
                      return (
                        <div
                          key={`${it.type}-${it.id ?? it.routine_id}-${j}`}
                          className={`wk-block ${len < 50 ? "short" : ""} ${it.done ? "done" : ""} ${it.type === "routine" ? "planned" : ""} ${isDragged ? "dragging" : ""}`}
                          style={{
                            top: yOf(toMin(it.time!)),
                            height: Math.max(18, (len / 60) * HOUR_PX - 2),
                            left: `calc(${(pos.lane / pos.lanes) * 100}% + 2px)`,
                            width: `calc(${100 / pos.lanes}% - 4px)`,
                            transform: `translate(${dx}px, ${dy}px)`,
                            ["--c" as string]: it.color ? LABEL_COLORS[it.color] : "var(--meta)",
                          }}
                          onPointerDown={(e) => startDrag(e, it, d, "move")}
                          role="button"
                          tabIndex={0}
                          aria-label={`${it.time} ${it.title}${it.duration_minutes ? `, ${fmtMinutes(it.duration_minutes)}` : ""}`}
                          onKeyDown={(e) => e.key === "Enter" && openItem(it, d)}
                          data-testid={`wk-block-${it.title}`}
                        >
                          <span className="wb-time">
                            {toTime(Math.max(0, startMin))}
                            {it.duration_minutes || isDragged ? `–${toTime(Math.min(24 * 60, startMin + len))}` : ""}
                          </span>
                          <span className="wb-title">
                            {it.done ? "✓ " : ""}
                            {it.type === "routine" || it.routine_id ? "🔁 " : ""}
                            {it.title}
                          </span>
                          {it.link && len >= 50 && ( // short blocks: title first, Join is in the card
                            <a
                              className="wb-join"
                              href={it.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => e.stopPropagation()}
                            >
                              ▶ {joinText(it.link)}
                            </a>
                          )}
                          {it.type === "card" && (
                            <span className="wb-resize" aria-hidden onPointerDown={(e) => startDrag(e, it, d, "resize")} />
                          )}
                        </div>
                      );
                    })}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {adding && <AddSlot day={adding.day} time={adding.time} onClose={() => setAdding(null)} onAdded={() => (setAdding(null), load())} />}
      {openCard && <CardModal card={openCard} onClose={() => (setOpenCard(null), load())} onChanged={load} />}
    </div>
  );
}

export function ViewSwitch({ current }: { current: "month" | "week" }) {
  return (
    <div className="seg view-switch" role="group" aria-label="View">
      <Link to="/calendar" className={current === "month" ? "on" : ""} aria-current={current === "month" ? "page" : undefined}>
        Month
      </Link>
      <Link to="/week" className={current === "week" ? "on" : ""} aria-current={current === "week" ? "page" : undefined}>
        Week
      </Link>
    </div>
  );
}

function AddSlot({ day, time, onClose, onAdded }: { day: string; time: string; onClose: () => void; onAdded: () => void }) {
  const { labels } = useLabels();
  const [title, setTitle] = useState("");
  const [t, setT] = useState(time);
  const [len, setLen] = useState(60);
  const [labelId, setLabelId] = useState<number | null>(null);
  return (
    <Modal onClose={onClose} label="Add to week">
      <form
        className="slot-form"
        data-testid="slot-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim()) return;
          await api.addDayCard(day, { title: title.trim(), time: t, duration_minutes: len, label_id: labelId });
          onAdded();
        }}
      >
        <p className="eyebrow">{parseIso(day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</p>
        <input autoFocus className="title-input" placeholder="What?" value={title} maxLength={500} onChange={(e) => setTitle(e.target.value)} aria-label="Slot title" />
        <div className="row">
          <input type="time" value={t} onChange={(e) => setT(e.target.value)} aria-label="Slot time" />
          <select value={len} onChange={(e) => setLen(Number(e.target.value))} aria-label="Slot length">
            {[15, 30, 45, 60, 90, 120, 180, 240].map((m) => (
              <option key={m} value={m}>
                {fmtMinutes(m)}
              </option>
            ))}
          </select>
        </div>
        <LabelPicker labels={labels} value={labelId} onChange={setLabelId} />
        <div className="row">
          <button className="primary" type="submit" disabled={!title.trim()}>
            Add
          </button>
          <button className="ghost" type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}
