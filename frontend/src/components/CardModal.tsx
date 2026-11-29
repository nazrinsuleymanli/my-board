import { useEffect, useRef, useState } from "react";
import { addDays, api, Attachment, Card, todayIso } from "../api";
import { Link } from "react-router-dom";
import { isHttpLink, REMIND_CHOICES } from "../meeting";
import { FocusChooser } from "./FocusTimer";
import { LabelPicker, useLabels } from "./Labels";
import { Modal } from "./Modal";

const fmtSize = (n: number) =>
  n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n > 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;

export function CardModal({ card, onClose, onChanged }: { card: Card; onClose: () => void; onChanged: () => void }) {
  const [c, setC] = useState(card);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const { labels } = useLabels();

  useEffect(() => setC(card), [card]);

  const save = async (patch: Parameters<typeof api.patchCard>[1]) => {
    setC((x) => ({ ...x, ...patch }));
    try {
      const updated = await api.patchCard(card.id, patch);
      setC((x) => ({ ...x, ...updated })); // e.g. the reminder default changes when a link is added
      onChanged();
    } catch (e) {
      setError(String((e as Error).message));
    }
  };

  const upload = async (files: FileList | File[]) => {
    if (!files.length) return;
    setBusy(true);
    setError("");
    try {
      const added = await api.upload(card.id, files);
      setC((x) => ({ ...x, attachments: [...x.attachments, ...added] }));
      onChanged();
    } catch (e) {
      setError(String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (a: Attachment) => {
    await api.deleteAttachment(a.id);
    setC((x) => ({ ...x, attachments: x.attachments.filter((y) => y.id !== a.id) }));
    onChanged();
  };

  return (
    <Modal onClose={onClose} label="Card details">
      <div
        className={`card-modal ${dragOver ? "drop-active" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          upload(e.dataTransfer.files);
        }}
      >
        <input
          className="title-input"
          aria-label="Card title"
          defaultValue={c.title}
          key={c.id}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== card.title) save({ title: v });
          }}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />

        <div className="field-row">
          <label>
            <span>Time</span>
            <input type="time" value={c.time ?? ""} onChange={(e) => save({ time: e.target.value || null })} />
          </label>
          <label>
            <span>Length (min)</span>
            <input
              type="number"
              min={1}
              max={1440}
              placeholder="e.g. 30"
              aria-label="Length in minutes"
              defaultValue={c.duration_minutes ?? ""}
              key={`len${c.id}`}
              onBlur={(e) => {
                const v = parseInt(e.target.value, 10);
                const next = v >= 1 && v <= 1440 ? v : null;
                if (next !== card.duration_minutes) save({ duration_minutes: next ?? 0 });
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          </label>
          <div>
            <span className="field-label">
              Label{" "}
              <Link to="/settings#labels" className="manage-link" onClick={onClose}>
                edit labels
              </Link>
            </span>
            <LabelPicker
              labels={labels}
              value={c.label_id}
              onChange={(id) => {
                const l = labels.find((x) => x.id === id);
                setC((x) => ({ ...x, label: l?.color ?? null, label_name: l?.name ?? null }));
                save({ label_id: id });
              }}
            />
          </div>
        </div>

        <div className="block meeting-fields">
          <span>Meeting</span>
          <div className="field-row">
            <label className="grow">
              <span>Link</span>
              <input
                type="url"
                placeholder="Zoom, Teams, Meet or any https:// link"
                aria-label="Meeting link"
                defaultValue={c.link ?? ""}
                key={`link${c.id}`}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v === (c.link ?? "")) return;
                  if (v && !isHttpLink(v)) return setError("The link must start with http:// or https://");
                  setError("");
                  save({ link: v });
                }}
                onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              />
            </label>
            <label className="grow">
              <span>Location</span>
              <input
                placeholder="Address or room"
                aria-label="Location"
                maxLength={300}
                defaultValue={c.location ?? ""}
                key={`loc${c.id}`}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v !== (c.location ?? "")) save({ location: v });
                }}
                onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              />
            </label>
            {c.time && (
              <label>
                <span>Reminder</span>
                <select
                  aria-label="Reminder"
                  value={c.remind_minutes ?? 0}
                  onChange={(e) => save({ remind_minutes: Number(e.target.value) })}
                >
                  {REMIND_CHOICES.map((m) => (
                    <option key={m} value={m}>
                      {m ? `${m} min before` : "Off"}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {!c.time && (c.link || c.location) && <p className="hint">Add a time to get a reminder before it starts.</p>}
        </div>

        <div className="block">
          <span>Focus</span>
          <FocusChooser card={c} onStarted={onClose} />
        </div>

        <label className="block">
          <span>Notes</span>
          <textarea
            rows={4}
            placeholder="Add details, links, thoughts…"
            defaultValue={c.description}
            key={`d${c.id}`}
            onBlur={(e) => e.target.value !== card.description && save({ description: e.target.value })}
          />
        </label>

        <div className="block">
          <div className="att-head">
            <span>Attachments</span>
            <button className="ghost small" onClick={() => fileInput.current?.click()} disabled={busy}>
              {busy ? "Uploading…" : "+ Add files"}
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              data-testid="file-input"
              onChange={(e) => {
                if (e.target.files) upload(e.target.files);
                e.target.value = "";
              }}
            />
          </div>
          {c.attachments.length === 0 && <p className="hint">Any file type — photos, PDFs, voice notes, videos. Or drop files here.</p>}
          <div className="attachments">
            {c.attachments.map((a) => (
              <div className="att" key={a.id}>
                <AttachmentPreview a={a} />
                <div className="att-info">
                  <a href={a.url} target="_blank" rel="noreferrer" title={a.filename}>
                    {a.filename}
                  </a>
                  <span>{fmtSize(a.size)}</span>
                </div>
                <a className="icon-btn" href={`${a.url}?download=true`} aria-label="Download">
                  ⤓
                </a>
                <button className="icon-btn" aria-label={`Remove ${a.filename}`} onClick={() => remove(a)}>
                  ✕
                </button>
              </div>
            ))}
          </div>
        </div>

        {error && <p className="error">{error}</p>}

        <div className="modal-actions">
          <button
            className="ghost"
            onClick={async () => {
              await api.moveCardToDay(card.id, addDays(todayIso(), 1));
              onChanged();
              onClose();
            }}
          >
            → Move to tomorrow
          </button>
          <button
            className="danger-text"
            onClick={async () => {
              await api.deleteCard(card.id);
              onChanged();
              onClose();
            }}
          >
            Delete card
          </button>
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
}

function AttachmentPreview({ a }: { a: Attachment }) {
  const t = a.content_type;
  if (t.startsWith("image/")) return <img className="att-thumb" src={a.url} alt={a.filename} />;
  if (t.startsWith("video/"))
    return <video className="att-thumb video" src={a.url} poster={a.poster_url ?? undefined} controls preload="metadata" playsInline />;
  if (t.startsWith("audio/")) return <audio src={a.url} controls preload="none" className="att-audio" />;
  const ext = a.filename.split(".").pop()?.slice(0, 4).toUpperCase() || "FILE";
  return <div className="att-thumb file-icon">{ext}</div>;
}
