import { useState, type InputHTMLAttributes } from "react";

/** "1.452", "١٫٤٥٢", "1,452" → 1.452; anything else → 0. */
export function areaFromText(text: string): number {
  const t = text
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٫,]/g, ".")
    .trim();
  const n = Number(t);
  return t && Number.isFinite(n) && n > 0 ? n : 0;
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  /** The m² to show when not typing (0 = empty, the placeholder shows). */
  area: number;
  onArea: (m2: number) => void;
};

/**
 * m² typed by hand (sash in a sash, no price list). While typing, the text
 * stays as typed: the stored m² is per window and rounded, so showing it back
 * at every key turned "1." into "1" and "2" (of 3 windows) into "2.001",
 * which let only one digit in (Mego, Dec 22).
 */
export function AreaInput({ area, onArea, onFocus, onBlur, ...rest }: Props) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (area > 0 ? String(area) : "");
  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      dir="ltr"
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
        onArea(areaFromText(e.target.value));
      }}
    />
  );
}
