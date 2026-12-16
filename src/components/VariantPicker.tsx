import { useState } from "react";
import { Check, X } from "lucide-react";

/**
 * The tool or attachment, picked next to the exercise name: rope, straight
 * bar, V bar. A plain select, because the phone's own picker is the quickest
 * thing to hit between sets; "Add new…" turns it into a field for one word.
 */
export function VariantPicker({
  value,
  options,
  onChange,
  label,
}: {
  value?: string;
  options: string[];
  onChange: (v: string | undefined) => void;
  label: string;
}) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const list = value && !options.includes(value) ? [...options, value] : options;

  if (adding) {
    const done = () => {
      const v = text.trim();
      setAdding(false);
      setText("");
      if (v) onChange(v);
    };
    return (
      <span className="inline-flex items-center gap-1">
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") done();
            if (e.key === "Escape") setAdding(false);
          }}
          placeholder="Rope, V bar…"
          aria-label={`New variation for ${label}`}
          className="h-7 w-28 rounded-lg border border-border bg-surface-2 px-2 text-xs text-fg"
        />
        <button type="button" onClick={done} aria-label="Add variation" className="rounded-md p-1 text-accent">
          <Check className="size-4" />
        </button>
        <button type="button" onClick={() => setAdding(false)} aria-label="Cancel" className="rounded-md p-1 text-muted">
          <X className="size-4" />
        </button>
      </span>
    );
  }

  return (
    <select
      value={value ?? ""}
      aria-label={`Variation for ${label}`}
      onChange={(e) => {
        const v = e.target.value;
        if (v === "__add") setAdding(true);
        else onChange(v || undefined);
      }}
      className="h-7 max-w-[11rem] truncate rounded-lg border border-border bg-surface-2 px-2 text-xs font-semibold text-fg"
    >
      <option value="">{list.length ? "Variation…" : "+ Tool / attachment"}</option>
      {list.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
      <option value="__add">Add new…</option>
    </select>
  );
}
