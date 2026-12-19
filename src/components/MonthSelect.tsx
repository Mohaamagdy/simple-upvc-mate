import { addMonths } from "@/lib/obligations";
import { monthISO } from "@/lib/format";

/**
 * A plain month picker: the last `count` months by name. Used instead of
 * <input type="month">, which Safari on iPhone can show a month off.
 */
export function MonthSelect({
  value,
  onChange,
  lang,
  count = 13,
  className = "",
}: {
  value: string;
  onChange: (month: string) => void;
  lang: "ar" | "en";
  count?: number;
  className?: string;
}) {
  const cur = monthISO();
  const months = Array.from({ length: count }, (_, i) => addMonths(cur, -i));
  if (!months.includes(value)) months.push(value);
  const label = (m: string) => {
    const [y, mo] = m.split("-").map(Number);
    return new Date(y, mo - 1, 15).toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { month: "long", year: "numeric" });
  };
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      data-month-select
      className={`h-9 rounded-md border border-input bg-field focus:bg-card px-2 text-sm ${className}`}
    >
      {months.map((m) => (
        <option key={m} value={m}>
          {label(m)}
        </option>
      ))}
    </select>
  );
}
