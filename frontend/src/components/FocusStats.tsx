/* 📊 Focus hours on Uğurlar dəftəri: evidence, not judgement.
 * Rules: show what was done, never what was missing. No red, no "missed" days.
 * A day under its goal looks exactly like any other day with time on it. */
import { useEffect, useState } from "react";
import { api, FocusStats as Stats, parseIso, todayIso } from "../api";
import { AZ_DAYS_SHORT, azDate, azShortDate, fmtAz, fmtLengths } from "../az";
import { LABEL_COLORS } from "./CardFace";

const RANGES = [7, 30] as const;

export function FocusStats() {
  const [range, setRange] = useState<(typeof RANGES)[number]>(7);
  const [s, setS] = useState<Stats | null>(null);
  useEffect(() => {
    api.focusStats(todayIso(), range).then(setS).catch(() => undefined);
  }, [range]);
  if (!s) return null;

  if (!s.wins.sessions)
    return (
      <section className="panel focus-stats" data-testid="focus-stats">
        <h2>Fokus saatların ⏱</h2>
        <p className="hint">Hələ fokus sessiyası yoxdur. Card-da ▶ bas — ilk saatın burada görünəcək. 🍅</p>
      </section>
    );

  return (
    <section className="panel focus-stats" data-testid="focus-stats">
      <div className="fs-head">
        <h2>Fokus saatların ⏱</h2>
        <div className="seg" role="group" aria-label="Müddət">
          {RANGES.map((r) => (
            <button key={r} className={range === r ? "on" : ""} aria-pressed={range === r} onClick={() => setRange(r)}>
              Son {r} gün
            </button>
          ))}
        </div>
      </div>

      <div className="fs-tiles">
        <Tile label="Bu həftə" seconds={s.totals.week} testId="total-week" />
        <Tile label="Bu ay" seconds={s.totals.month} testId="total-month" />
        <Tile label="Ümumi" seconds={s.totals.all_time} testId="total-all" />
      </div>

      <DayBars days={s.days} />

      <div className="fs-bottom">
        {s.labels.length > 0 && <LabelBars labels={s.labels} range={range} />}
        <SmallWins w={s.wins} />
      </div>
    </section>
  );
}

function Tile({ label, seconds, testId }: { label: string; seconds: number; testId: string }) {
  return (
    <div className="fs-tile" data-testid={testId}>
      <span className="fs-tile-label">{label}</span>
      <span className="fs-tile-value">{fmtAz(seconds)}</span>
    </div>
  );
}

// ---------- hours per day ----------

function niceStep(maxHours: number) {
  return [0.5, 1, 2, 3, 4, 6, 8].find((st) => maxHours / st <= 4) ?? 12;
}

function DayBars({ days }: { days: Stats["days"] }) {
  const maxSec = Math.max(...days.map((d) => Math.max(d.seconds, (d.goal_minutes ?? 0) * 60)), 3600);
  const step = niceStep(maxSec / 3600);
  // axis top in seconds, with headroom so the value label above the tallest bar fits
  const top = Math.ceil((maxSec * 1.15) / 3600 / step) * step * 3600;
  const ticks = Array.from({ length: Math.round(top / 3600 / step) }, (_, i) => (i + 1) * step);
  const best = days.reduce((b, d) => (d.seconds > b.seconds ? d : b), days[0]);
  const dense = days.length > 14;

  return (
    <figure className="day-bars" data-testid="day-bars">
      <figcaption className="sr-only">Hər gün üçün fokus saatları</figcaption>
      <div className="db-plot">
        {ticks.map((h) => (
          <div key={h} className="db-grid" style={{ bottom: `${((h * 3600) / top) * 100}%` }}>
            <span>{h} s</span>
          </div>
        ))}
        <div className={`db-cols ${dense ? "dense" : ""}`}>
          {days.map((d) => {
            const pct = (d.seconds / top) * 100;
            const tip = `${azDate(d.day)}: ${d.seconds ? `${fmtAz(d.seconds)} · ${d.sessions} sessiya` : "fokus yoxdur"}${
              d.lengths.length ? ` (${fmtLengths(d.lengths)})` : ""
            }${
              d.goal_minutes ? ` · hədəf ${fmtAz(d.goal_minutes * 60)}` : ""
            }`;
            return (
              <div key={d.day} className="db-col" tabIndex={0} aria-label={tip} data-testid={`bar-${d.day}`}>
                {d.goal_minutes ? <span className="db-goal" style={{ bottom: `${((d.goal_minutes * 60) / top) * 100}%` }} /> : null}
                {d.seconds > 0 && (
                  <span className="db-bar" style={{ height: `${Math.max(pct, 1.5)}%` }}>
                    {d === best && !dense && <span className="db-value">{fmtAz(d.seconds)}</span>}
                  </span>
                )}
                <span className="db-tip" role="tooltip">
                  <strong>{azShortDate(d.day)}</strong>
                  {d.seconds ? `${fmtAz(d.seconds)} · ${d.sessions} sessiya` : "—"}
                  {d.lengths.length > 0 && <span className="db-lengths">{fmtLengths(d.lengths)}</span>}
                  {d.goal_minutes ? <em>hədəf {fmtAz(d.goal_minutes * 60)}</em> : null}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <div className={`db-x ${dense ? "dense" : ""}`} aria-hidden>
        {days.map((d, i) => {
          const date = parseIso(d.day);
          const show = !dense || i % 5 === 0 || i === days.length - 1;
          return <span key={d.day}>{show ? (dense ? date.getDate() : AZ_DAYS_SHORT[date.getDay()]) : ""}</span>;
        })}
      </div>
      {/* the same numbers as a table, for screen readers */}
      <table className="sr-only">
        <thead>
          <tr>
            <th>Gün</th>
            <th>Fokus</th>
            <th>Sessiya</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.day}>
              <td>{azDate(d.day)}</td>
              <td>{fmtAz(d.seconds)}</td>
              <td>
                {d.sessions}
                {d.lengths.length ? ` (${fmtLengths(d.lengths)})` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

// ---------- by label ----------

function LabelBars({ labels, range }: { labels: Stats["labels"]; range: number }) {
  const max = Math.max(...labels.map((l) => l.seconds), 1);
  return (
    <div className="label-bars" data-testid="label-bars">
      <h3>Label-lərə görə · son {range} gün</h3>
      {labels.map((l) => (
        <div key={l.label_id ?? "none"} className="lb-row">
          <span className="lb-name">{l.name}</span>
          <span className="lb-track">
            <span
              className="lb-fill"
              style={{ width: `${(l.seconds / max) * 100}%`, background: l.color ? LABEL_COLORS[l.color] : "var(--meta)" }}
            />
          </span>
          <span className="lb-value">{fmtAz(l.seconds)}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- small wins ----------

function SmallWins({ w }: { w: Stats["wins"] }) {
  const items: string[] = [];
  if (w.record?.best_ever) items.push(`✨ ${azShortDate(w.record.day)}: indiyə qədər ən çox fokus etdiyin gün — ${fmtAz(w.record.seconds)}`);
  else if (w.record?.since) items.push(`✨ ${azShortDate(w.record.day)}: ${azShortDate(w.record.since)}-dən bəri ən çox fokus — ${fmtAz(w.record.seconds)}`);
  if (w.best_day) items.push(`🏆 Ən yaxşı gün: ${azShortDate(w.best_day.day)} — ${fmtAz(w.best_day.seconds)}`);
  if (w.longest_session)
    items.push(`⏳ Ən uzun sessiya: ${fmtAz(w.longest_session.seconds)}${w.longest_session.card_title ? ` (${w.longest_session.card_title})` : ""}`);
  if (w.first_day) items.push(`📅 ${w.days_focused} gün, ${w.sessions} sessiya — ${azShortDate(w.first_day)}-dən bəri`);
  return (
    <ul className="small-wins" data-testid="small-wins">
      {items.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  );
}
