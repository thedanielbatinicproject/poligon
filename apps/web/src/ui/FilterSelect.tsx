/** A small <select> for a filter bar; options are [value, label]. */
export function FilterSelect<V extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: V;
  onChange: (value: V) => void;
  options: [V, string][];
}) {
  return (
    <select
      className="select select--inline"
      aria-label={label}
      title={label}
      value={value}
      onChange={(e) => onChange(e.target.value as V)}
    >
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}
