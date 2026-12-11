import type { PayrollEntry } from "./types";
import { payrollNet } from "./advances";

/**
 * A payroll row split into what it is made of (0039). The fingerprint sheet
 * nets overtime against lateness before saving bonus/deduction; the split puts
 * them back apart, and whatever is left of bonus/deduction is the other
 * additions/deductions. Always adds up to the row's net:
 *   base + overtime + otherAdd − late − otherDeduction − advance = net.
 * Rows saved before 0039 have no overtime/lateness: all of it is "other".
 */
export interface PayrollSplit {
  base: number;
  overtime: number;
  otherAdd: number;
  late: number;
  otherDeduction: number;
  advance: number;
  net: number;
  otMin: number;
  lateMin: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function payrollSplit(r: PayrollEntry): PayrollSplit {
  const base = {
    base: r.salary,
    advance: r.advanceDeduction ?? 0,
    net: payrollNet(r),
  };
  if (!r.fromAttendance) {
    return { ...base, overtime: 0, otherAdd: r.bonus, late: 0, otherDeduction: r.deduction, otMin: 0, lateMin: 0 };
  }
  const ot = r.otAmount ?? 0;
  const late = r.lateAmount ?? 0;
  const od = r.otherDeduction ?? 0;
  // Whatever bonus/deduction holds beyond the sheet's own numbers (an edit
  // made after saving the sheet) — kept so the parts always add up.
  const rest = r2(r.bonus - r.deduction - (ot - late) + od);
  return {
    ...base,
    overtime: ot,
    otherAdd: Math.max(0, rest),
    late,
    otherDeduction: r2(od + Math.max(0, -rest)),
    otMin: r.otMin ?? 0,
    lateMin: r.lateMin ?? 0,
  };
}

/** "3 س 20 د" / "3h 20m". */
export function hoursText(min: number, lang: "ar" | "en"): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (lang === "ar") return [h ? `${h} س` : "", m || !h ? `${m} د` : ""].filter(Boolean).join(" ");
  return [h ? `${h}h` : "", m || !h ? `${m}m` : ""].filter(Boolean).join(" ");
}
