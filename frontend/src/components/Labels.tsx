import { useCallback, useEffect, useRef, useState } from "react";
import { api, Label } from "../api";
import { LABEL_COLORS } from "./CardFace";

export function useLabels() {
  const [labels, setLabels] = useState<Label[]>([]);
  const reload = useCallback(() => {
    api.labels().then(setLabels).catch(() => undefined);
  }, []);
  useEffect(reload, [reload]);
  return { labels, reload };
}

/** Small colored pill with the label name. */
export function LabelChip({ name, color }: { name: string; color: string }) {
  return (
    <span className="label-chip" style={{ ["--c" as string]: LABEL_COLORS[color] }}>
      {name}
    </span>
  );
}

/** Pick one label (click again to clear). */
export function LabelPicker({
  labels,
  value,
  onChange,
}: {
  labels: Label[];
  value: number | null;
  onChange: (id: number | null) => void;
}) {
  return (
    <div className="label-picker" role="group" aria-label="Labels">
      {labels.map((l) => (
        <button
          key={l.id}
          type="button"
          className={`label-chip pick ${value === l.id ? "on" : ""}`}
          style={{ ["--c" as string]: LABEL_COLORS[l.color] }}
          aria-pressed={value === l.id}
          onClick={() => onChange(value === l.id ? null : l.id)}
        >
          {l.name}
        </button>
      ))}
    </div>
  );
}

function ColorSwatches({ value, onChange, name }: { value: string; onChange: (c: string) => void; name: string }) {
  return (
    <div className="swatches">
      {Object.entries(LABEL_COLORS).map(([k, v]) => (
        <button
          key={k}
          type="button"
          aria-label={`${name} color ${k}`}
          className={`swatch ${value === k ? "on" : ""}`}
          style={{ background: v }}
          onClick={() => onChange(k)}
        />
      ))}
    </div>
  );
}

/** Settings panel: create, rename, recolor, delete labels. */
export function LabelsPanel() {
  const { labels, reload } = useLabels();
  const [name, setName] = useState("");
  const [color, setColor] = useState("teal");
  const [error, setError] = useState("");
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (location.hash === "#labels") ref.current?.scrollIntoView({ behavior: "smooth" }); // from "edit labels" on a card
  }, []);

  const run = async (fn: () => Promise<unknown>) => {
    setError("");
    let ok = true;
    try {
      await fn();
    } catch (e) {
      ok = false;
      setError(String((e as Error).message));
    }
    reload();
    return ok;
  };

  return (
    <section ref={ref} className="panel" id="labels" data-testid="labels-panel">
      <h2>Labels 🏷</h2>
      <p className="hint">Name your labels, e.g. Study, Work, Home. Later the focus timer counts your hours per label.</p>
      <ul className="label-list">
        {labels.map((l) => (
          <li key={l.id}>
            <input
              defaultValue={l.name}
              key={`${l.id}-${l.name}`}
              aria-label={`Label name ${l.name}`}
              maxLength={30}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== l.name) run(() => api.patchLabel(l.id, { name: v }));
                else e.target.value = l.name;
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
            <ColorSwatches name={l.name} value={l.color} onChange={(c) => run(() => api.patchLabel(l.id, { color: c }))} />
            <button
              className="icon-btn"
              aria-label={`Delete label ${l.name}`}
              onClick={() => confirm(`Delete “${l.name}”? Cards keep existing, they just lose this label.`) && run(() => api.deleteLabel(l.id))}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
      <form
        className="label-add"
        onSubmit={(e) => {
          e.preventDefault();
          const v = name.trim();
          if (!v) return;
          run(() => api.addLabel(v, color)).then((ok) => ok && setName(""));
        }}
      >
        <input placeholder="New label, e.g. Study" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} aria-label="New label name" />
        <ColorSwatches name="New label" value={color} onChange={setColor} />
        <button className="primary" type="submit">
          Add
        </button>
      </form>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
