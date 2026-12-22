import { useState, type InputHTMLAttributes } from "react";

/**
 * A window's width or height. Sizes are always stored in millimetres; with
 * "sizes in metres" on (price lists page) they are shown and typed in metres
 * (1.80, 1.205). A number above 10 is taken as millimetres even then, so 1800
 * still works.
 */
export function sizeToMm(text: string, metres: boolean): number {
  const t = text
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٫,]/g, ".")
    .trim();
  const n = Number(t);
  if (!t || !Number.isFinite(n) || n <= 0) return 0;
  if (metres && n <= 10) return Math.round(n * 1000);
  return Math.round(n);
}

/** Millimetres as shown: metres with 2 decimals (a third only when there is one), else whole mm. */
export function mmText(mm: number, metres: boolean): string {
  if (!(mm > 0)) return "";
  if (!metres) return String(mm);
  const m = mm / 1000;
  return Number.isInteger(Math.round(m * 1000) / 10) ? m.toFixed(2) : String(Math.round(m * 1000) / 1000);
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  mm: number;
  metres: boolean;
  onMm: (mm: number) => void;
};

export function SizeInput({ mm, metres, onMm, onFocus, onBlur, ...rest }: Props) {
  // While typing, keep the text as typed ("1." must not jump back to "1.00").
  const [text, setText] = useState<string | null>(null);
  if (!metres) {
    return (
      <input
        {...rest}
        type="number"
        inputMode="numeric"
        step={1}
        min={0}
        value={mm || ""}
        onFocus={onFocus}
        onBlur={onBlur}
        onChange={(e) => onMm(e.target.value === "" ? 0 : Math.round(Number(e.target.value)) || 0)}
      />
    );
  }
  const shown = text ?? mmText(mm, true);
  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      dir="ltr"
      data-size-metres
      value={shown}
      onFocus={(e) => {
        setText(shown);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setText(null);
        onBlur?.(e);
      }}
      onChange={(e) => {
        setText(e.target.value);
        onMm(sizeToMm(e.target.value, true));
      }}
    />
  );
}
