export function FieldNote({
  value,
  onChange,
}: {
  value?: string;
  onChange: (value: string) => void;
}) {
  if (value === undefined) return null;
  return (
    <label className="field-note">
      Field note · hidden from players
      <textarea
        dir="auto"
        maxLength={500}
        rows={2}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
    </label>
  );
}
