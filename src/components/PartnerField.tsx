import { useId } from "react";
import { useStore } from "@/lib/store";
import { partnerNames, splitNames } from "@/lib/partners";

/**
 * Whose movement it is. Once the split is entered it is a choice from its
 * partners, so one partner never ends up under two spellings; before that, his
 * name as typed, with the names used so far to pick from.
 */
export function PartnerField({ value, onChange, disabled, choose, className }: { value: string; onChange: (name: string) => void; disabled?: boolean; choose: string; className: string }) {
  const s = useStore((x) => x);
  const id = useId();
  const split = splitNames(s);
  if (split.length)
    return (
      <select data-f="partner" className={className} value={split.includes(value) ? value : ""} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {!split.includes(value) && <option value="">{choose}</option>}
        {split.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    );
  return (
    <>
      <input data-f="partner" dir="auto" list={id} className={className} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      <datalist id={id}>
        {partnerNames(s).map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
    </>
  );
}
