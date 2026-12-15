import { useState } from "react";

export function FieldNote({
  value,
  onChange,
}: {
  value?: string;
  onChange: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  if (!value && !editing) {
    return (
      <button type="button" className="small ghost" onClick={() => setEditing(true)}>
        Add field note
      </button>
    );
  }
  return (
    <label className="field-note">
      Field note · hidden from players
      <textarea
        dir="auto"
        maxLength={500}
        rows={2}
        autoFocus={editing}
        value={value ?? ""}
        onFocus={() => setEditing(true)}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
    </label>
  );
}
