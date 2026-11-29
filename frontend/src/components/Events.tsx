/* 📅 Calendar events (#39): one form for adding (month panel, week slot) and editing (modal). */
import { useEffect, useState } from "react";
import { api, CalendarEvent, EventIn, parseIso } from "../api";
import { isHttpLink, REMIND_CHOICES } from "../meeting";
import { fmtMinutes } from "./DayFocus";
import { LabelPicker, useLabels } from "./Labels";
import { Modal } from "./Modal";

const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240];

export const emptyEvent = (day: string, time: string | null = null): EventIn => ({
  day,
  title: "",
  time,
  duration_minutes: time ? 60 : null,
  label_id: null,
  link: null,
  location: null,
  remind_minutes: null,
  on_board: false,
});

export function EventForm({
  initial,
  submitText,
  onSubmit,
  onCancel,
  onDelete,
  showDay = false,
}: {
  initial: EventIn;
  submitText: string;
  onSubmit: (e: EventIn) => Promise<void>;
  onCancel?: () => void;
  onDelete?: () => Promise<void>;
  showDay?: boolean;
}) {
  const { labels } = useLabels();
  const [e, setE] = useState<EventIn>(initial);
  const [error, setError] = useState("");
  const set = (patch: Partial<EventIn>) => setE((x) => ({ ...x, ...patch }));
  useEffect(() => setE(initial), [initial]);
  const badLink = !!e.link && !isHttpLink(e.link);
  const lengths = e.duration_minutes && !LENGTHS.includes(e.duration_minutes) ? [...LENGTHS, e.duration_minutes].sort((a, b) => a - b) : LENGTHS;

  return (
    <form
      className="event-form"
      data-testid="event-form"
      onSubmit={async (ev) => {
        ev.preventDefault();
        if (!e.title.trim() || badLink) return;
        setError("");
        try {
          await onSubmit({ ...e, title: e.title.trim(), link: e.link?.trim() || null, location: e.location?.trim() || null });
        } catch (err) {
          setError(String((err as Error).message));
        }
      }}
    >
      <input autoFocus className="ef-title" placeholder="What? e.g. Interview with Acme" value={e.title} maxLength={500} onChange={(x) => set({ title: x.target.value })} aria-label="Event title" />
      <div className="row ef-when">
        {showDay && <input type="date" value={e.day} onChange={(x) => x.target.value && set({ day: x.target.value })} aria-label="Event day" />}
        <input type="time" value={e.time ?? ""} onChange={(x) => set({ time: x.target.value || null })} aria-label="Event time" />
        <select
          value={e.duration_minutes ?? ""}
          onChange={(x) => set({ duration_minutes: x.target.value ? Number(x.target.value) : null })}
          aria-label="Event length"
        >
          <option value="">no length</option>
          {lengths.map((m) => (
            <option key={m} value={m}>
              {fmtMinutes(m)}
            </option>
          ))}
        </select>
        {e.time && (
          <select
            value={e.remind_minutes ?? "default"}
            onChange={(x) => set({ remind_minutes: x.target.value === "default" ? null : Number(x.target.value) })}
            aria-label="Event reminder"
          >
            <option value="default">Reminder: default</option>
            {REMIND_CHOICES.map((m) => (
              <option key={m} value={m}>
                {m ? `Remind ${m} min before` : "No reminder"}
              </option>
            ))}
          </select>
        )}
      </div>
      <LabelPicker labels={labels} value={e.label_id} onChange={(id) => set({ label_id: id })} />
      <input type="url" placeholder="Meeting link (optional)" value={e.link ?? ""} onChange={(x) => set({ link: x.target.value || null })} aria-label="Event link" />
      <input placeholder="Location (optional)" value={e.location ?? ""} maxLength={300} onChange={(x) => set({ location: x.target.value || null })} aria-label="Event location" />
      <label className="toggle on-board">
        <input type="checkbox" checked={e.on_board} onChange={(x) => set({ on_board: x.target.checked })} aria-label="Also add to my board as a task" />
        <span>
          Also add to my board as a task
          <small> — it follows this event; its length counts as work when done</small>
        </span>
      </label>
      {badLink && <p className="error">The link must start with http:// or https://</p>}
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="primary" type="submit" disabled={!e.title.trim() || badLink}>
          {submitText}
        </button>
        {onCancel && (
          <button className="ghost" type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
        {onDelete && (
          <button className="danger-text ef-delete" type="button" onClick={onDelete}>
            Delete event
          </button>
        )}
      </div>
    </form>
  );
}

const toInput = (ev: CalendarEvent): EventIn => ({
  day: ev.day,
  title: ev.title,
  time: ev.time,
  duration_minutes: ev.duration_minutes,
  label_id: ev.label_id,
  link: ev.link,
  location: ev.location,
  remind_minutes: ev.remind_minutes_raw,
  on_board: ev.on_board,
});

/** Edit an existing event. Saving sends only what changed. */
export function EventModal({ eventId, onClose, onChanged }: { eventId: number; onClose: () => void; onChanged: () => void }) {
  const [ev, setEv] = useState<CalendarEvent | null>(null);
  useEffect(() => {
    api.event(eventId).then(setEv).catch(onClose);
  }, [eventId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ev) return null;
  const initial = toInput(ev);
  return (
    <Modal onClose={onClose} label="Event">
      <p className="eyebrow">
        {parseIso(ev.day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
        {ev.on_board && (ev.done ? " · ✓ done on the board" : " · on the board")}
      </p>
      <EventForm
        initial={initial}
        showDay
        submitText="Save"
        onCancel={onClose}
        onSubmit={async (next) => {
          const patch: Partial<EventIn> = {};
          (Object.keys(next) as (keyof EventIn)[]).forEach((k) => {
            if (next[k] !== initial[k]) (patch as Record<string, unknown>)[k] = next[k];
          });
          // the API clears fields with "" / 0
          if ("time" in patch && patch.time === null) (patch as Record<string, unknown>).time = "";
          if ("duration_minutes" in patch && patch.duration_minutes === null) patch.duration_minutes = 0;
          if ("link" in patch && patch.link === null) (patch as Record<string, unknown>).link = "";
          if ("location" in patch && patch.location === null) (patch as Record<string, unknown>).location = "";
          if (Object.keys(patch).length) await api.patchEvent(ev.id, patch);
          onChanged();
          onClose();
        }}
        onDelete={async () => {
          const msg = ev.on_board && !ev.done ? `Delete “${ev.title}”? Its task on the board is deleted too.` : `Delete “${ev.title}”?`;
          if (!confirm(msg)) return;
          await api.deleteEvent(ev.id);
          onChanged();
          onClose();
        }}
      />
    </Modal>
  );
}
