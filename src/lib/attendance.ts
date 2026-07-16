/**
 * Attendance → payroll maths.
 *
 * The fingerprint device exports one row per finger-press. This module turns
 * that raw log into a per-employee monthly draft: days present, late minutes,
 * overtime minutes and a net adjustment — the starting point the accountant
 * then edits by hand (bad/single-punch days are flagged, never trusted).
 *
 * The rules (agreed with the workshop):
 *   • Working week Sat–Wed 09:00→18:00, Thu 09:00→16:00, Fri off.
 *   • Late: grace until 09:20; past that, late minutes count from 09:00.
 *   • Overtime: a grace after the end time (fitting-room / late punch); past
 *     that, OT counts from the end time.
 *   • Daily net minutes = (overtime − late) × 2.
 *   • Money per minute = monthly salary ÷ 30 ÷ 9 ÷ 60.
 * Early-leave and absence are deliberately NOT computed here — they are the
 * accountant's call.
 */

export interface RawPunch {
  deviceId: string; // device AC-No, as text
  name: string;
  time: Date;
}

export interface AttendanceRules {
  startMin: number; // minutes from midnight, e.g. 9*60
  endSatWedMin: number; // 18*60
  endThuMin: number; // 16*60
  lateGraceMin: number; // 20
  otGraceMin: number; // 20
}

export const DEFAULT_RULES: AttendanceRules = {
  startMin: 9 * 60,
  endSatWedMin: 18 * 60,
  endThuMin: 16 * 60,
  lateGraceMin: 20,
  otGraceMin: 20,
};

export interface DaySummary {
  date: string; // YYYY-MM-DD
  inMin: number | null; // first punch, minutes from midnight
  outMin: number | null; // last punch
  lateMin: number;
  otMin: number;
  netMin: number; // (ot − late) × 2
  punches: number;
  review: boolean; // single punch / no span — must be checked by a human
}

export interface EmployeeAttendance {
  deviceId: string;
  name: string;
  days: DaySummary[];
  daysPresent: number;
  totalLateMin: number;
  totalOtMin: number;
  netMin: number;
  reviewCount: number;
}

const pad = (n: number) => String(n).padStart(2, "0");
const dateKey = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const minutesOf = (d: Date) => d.getHours() * 60 + d.getMinutes();

/** Money value of a single net minute for a given monthly salary. */
export function perMinuteValue(monthlySalary: number): number {
  return monthlySalary / 30 / 9 / 60;
}

/** Format minutes-from-midnight as "HH:mm" (or "—" when absent). */
export function fmtClock(min: number | null): string {
  if (min === null) return "—";
  return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
}

/**
 * Parse the device's time text, e.g. "6/9/2026 9:14 AM" (M/D/YYYY h:mm AM/PM),
 * into a local Date. Also accepts a value that is already a Date (some parsers
 * hand one back). Returns null when it can't be understood.
 */
export function parsePunchTime(value: unknown): Date | null {
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  if (typeof value !== "string") return null;
  const m = value
    .trim()
    .match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!m) {
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }
  const [, mo, day, yr, hh, mm, , ap] = m;
  let hour = parseInt(hh, 10);
  if (ap) {
    hour %= 12;
    if (/pm/i.test(ap)) hour += 12;
  }
  return new Date(
    parseInt(yr, 10),
    parseInt(mo, 10) - 1,
    parseInt(day, 10),
    hour,
    parseInt(mm, 10),
  );
}

function endMinForDay(d: Date, rules: AttendanceRules): number {
  // JS getDay(): Sun=0 … Thu=4, Fri=5, Sat=6. Thursday finishes early.
  return d.getDay() === 4 ? rules.endThuMin : rules.endSatWedMin;
}

function isFriday(d: Date): boolean {
  return d.getDay() === 5;
}

function summarizeDay(
  sample: Date,
  punchMinutes: number[],
  rules: AttendanceRules,
): DaySummary {
  const sorted = [...punchMinutes].sort((a, b) => a - b);
  const inMin = sorted[0];
  const outMin = sorted[sorted.length - 1];
  const end = endMinForDay(sample, rules);
  const lateMin = inMin <= rules.startMin + rules.lateGraceMin ? 0 : inMin - rules.startMin;
  const otMin = outMin <= end + rules.otGraceMin ? 0 : outMin - end;
  const netMin = (otMin - lateMin) * 2;
  return {
    date: dateKey(sample),
    inMin,
    outMin,
    lateMin,
    otMin,
    netMin,
    punches: punchMinutes.length,
    review: punchMinutes.length < 2 || outMin <= inMin,
  };
}

/**
 * Build a per-employee monthly draft from raw punches. If `month` (YYYY-MM) is
 * given, only that month's days are counted. Fridays are ignored.
 */
export function computeAttendance(
  punches: RawPunch[],
  rules: AttendanceRules = DEFAULT_RULES,
  month?: string,
): EmployeeAttendance[] {
  // group: deviceId -> dateKey -> { sample Date, punch minutes }
  const byEmp = new Map<
    string,
    { name: string; days: Map<string, { sample: Date; mins: number[] }> }
  >();

  for (const p of punches) {
    if (!p.time || isNaN(p.time.getTime())) continue;
    if (isFriday(p.time)) continue;
    const key = dateKey(p.time);
    if (month && !key.startsWith(month)) continue;
    let emp = byEmp.get(p.deviceId);
    if (!emp) {
      emp = { name: p.name, days: new Map() };
      byEmp.set(p.deviceId, emp);
    }
    if (p.name && !emp.name) emp.name = p.name;
    let day = emp.days.get(key);
    if (!day) {
      day = { sample: p.time, mins: [] };
      emp.days.set(key, day);
    }
    day.mins.push(minutesOf(p.time));
  }

  const result: EmployeeAttendance[] = [];
  for (const [deviceId, emp] of byEmp) {
    const days = [...emp.days.values()]
      .map((d) => summarizeDay(d.sample, d.mins, rules))
      .sort((a, b) => a.date.localeCompare(b.date));
    result.push({
      deviceId,
      name: emp.name,
      days,
      daysPresent: days.length,
      totalLateMin: days.reduce((s, d) => s + d.lateMin, 0),
      totalOtMin: days.reduce((s, d) => s + d.otMin, 0),
      netMin: days.reduce((s, d) => s + d.netMin, 0),
      reviewCount: days.filter((d) => d.review).length,
    });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}
