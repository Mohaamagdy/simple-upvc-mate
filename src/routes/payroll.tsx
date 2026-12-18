import { createFileRoute } from "@tanstack/react-router";
import { brandName } from "@/lib/brand";
import { useMemo, useRef, useState } from "react";
import { Banknote, ChevronDown, ChevronRight, FileDown, FolderOpen, Plus, Printer, Trash2, Upload } from "lucide-react";
import { useStore, getState } from "@/lib/store";
import {
  maxAdvanceDeduction,
  payrollNet,
  suggestedAdvanceDeduction,
} from "@/lib/advances";
import {
  addPayrollEntry,
  deletePayrollEntry,
  refreshAll,
  saveAttendanceDays,
  updatePayrollEntry,
} from "@/lib/db";
import { printHtml, salaryReceiptsHtml } from "@/lib/print-vouchers";
import { hoursText } from "@/lib/payroll-split";
import { useT, useLang } from "@/lib/i18n";
import { openAttendanceReport } from "@/lib/attendance-report";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, monthISO, todayISO } from "@/lib/format";
import { AccountSelect } from "@/components/AccountSelect";
import { EmployeesCard } from "@/components/EmployeesCard";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader, EmptyState } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import * as XLSX from "xlsx";
import {
  computeAttendance,
  parsePunchTime,
  perMinuteValue,
  DEFAULT_RULES,
  type RawPunch,
} from "@/lib/attendance";

export const Route = createFileRoute("/payroll")({
  component: Payroll,
});

function Payroll() {
  const t = useT();
  const lang = useLang();
  const company = useStore((s) => s.company);
  const allEmployees = useStore((s) => s.employees);
  const payroll = useStore((s) => s.payroll);
  const accounts = useStore((s) => s.accounts);
  const advances = useStore((s) => s.advances);
  const advanceRepayments = useStore((s) => s.advanceRepayments);
  const advState = useMemo(
    () => ({ advances, advanceRepayments, payroll }),
    [advances, advanceRepayments, payroll],
  );
  // Only current staff can be added to a month's payroll; people who have left
  // stay resolvable by name so their past salaries still read correctly.
  const employees = useMemo(
    () => allEmployees.filter((e) => e.active),
    [allEmployees],
  );
  const [month, setMonth] = useState(monthISO());
  const [open, setOpen] = useState(false);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [payAccount, setPayAccount] = useState<string | null>(null);
  const [form, setForm] = useState<{
    employeeId: string;
    salary: number;
    bonus: number;
    deduction: number;
    advanceDeduction: number;
    accountId: string | null;
  }>({
    employeeId: employees[0]?.id ?? "",
    salary: employees[0]?.baseSalary ?? 0,
    bonus: 0,
    deduction: 0,
    advanceDeduction: 0,
    accountId: null,
  });

  // Advance balance for the employee/month in the form (that month's own row excluded).
  const formAdvanceMax = form.employeeId
    ? maxAdvanceDeduction(advState, form.employeeId, month)
    : 0;
  const suggest = (employeeId: string, m: string) =>
    employeeId ? suggestedAdvanceDeduction(advState, employeeId, m) : 0;
  const formGross = form.salary + form.bonus - form.deduction;
  // Never more than what is owed, nor more than the salary itself.
  const clampAdvance = (v: number) =>
    Math.max(0, Math.min(v, formAdvanceMax, Math.max(0, formGross)));

  const accountName = (id?: string | null) =>
    id ? (accounts.find((a) => a.id === id)?.name ?? "—") : "—";

  const rows = useMemo(
    () => payroll.filter((p) => p.month === month),
    [payroll, month],
  );

  const empName = (id: string) =>
    allEmployees.find((e) => e.id === id)?.name ?? "-";

  const submit = async () => {
    if (!form.employeeId) return;
    try {
      // An account means the salary was actually handed over today; without one
      // the entry is recorded but still owed to the employee.
      await addPayrollEntry({
        employeeId: form.employeeId,
        month,
        salary: form.salary,
        bonus: form.bonus,
        deduction: form.deduction,
        advanceDeduction: clampAdvance(form.advanceDeduction),
        accountId: form.accountId,
        paidAt: form.accountId ? new Date().toISOString() : undefined,
      });
      setOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const markPaid = async () => {
    if (!payingId || !payAccount) return;
    try {
      await updatePayrollEntry(payingId, {
        accountId: payAccount,
        paidAt: new Date().toISOString(),
      });
      setPayingId(null);
      setPayAccount(null);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deletePayrollEntry(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const totalNet = rows.reduce((a, r) => a + payrollNet(r), 0);
  const paidRows = rows.filter((r) => r.voucherNo != null);
  const printSalaries = (list: typeof rows) => {
    if (!printHtml(salaryReceiptsHtml(getState(), list, lang))) toast.error(t("popupBlocked"));
  };

  /** Printable summary of the month's saved payroll → "Save as PDF". */
  const exportSavedPdf = () => {
    if (rows.length === 0) return;
    const ok = openAttendanceReport({
      company: brandName(lang),
      month,
      rtl: lang === "ar",
      grandTotal: fmtMoney(totalNet),
      labels: {
        title: t("attendanceReportTitle"),
        employee: t("employee"),
        daysWorked: t("daysWorked"),
        lateMin: t("lateMin"),
        otMin: t("otMin"),
        adjustment: t("bonus"),
        otherDeduction: t("deduction"),
        finalSalary: t("netSalary"),
        total: t("total"),
        day: t("day"),
        dayType: t("dayType"),
        inTime: t("inTime"),
        outTime: t("outTime"),
        dailyNet: t("dailyNet"),
        status: t("status"),
      },
      employees: rows.map((r) => ({
        name: empName(r.employeeId),
        adjustment: fmtMoney(r.bonus),
        // The advance installment is shown inside "deduction" on this sheet.
        otherDeduction: fmtMoney(r.deduction + (r.advanceDeduction ?? 0)),
        finalSalary: fmtMoney(payrollNet(r)),
        days: [],
      })),
    });
    if (!ok) toast.error(t("popupBlocked"));
  };

  return (
    <div>
      <PageHeader
        title={t("payroll")}
        action={
          <div className="flex flex-wrap gap-2">
            <ImportAttendanceDialog month={month} />
            <Button
              variant="outline"
              onClick={exportSavedPdf}
              disabled={rows.length === 0}
            >
              <FileDown className="h-4 w-4 me-1" /> {t("exportPdf")}
            </Button>
            <Button
              variant="outline"
              onClick={() => printSalaries(paidRows)}
              disabled={paidRows.length === 0}
              data-print-salaries
            >
              <Printer className="h-4 w-4 me-1" /> {lang === "ar" ? "إيصالات المرتبات" : "Salary receipts"}
            </Button>
            <Button
              onClick={() => {
                const first = employees[0];
                if (first)
                  setForm({
                    employeeId: first.id,
                    salary: first.baseSalary,
                    bonus: 0,
                    deduction: 0,
                    advanceDeduction: suggest(first.id, month),
                    accountId: null,
                  });
                setOpen(true);
              }}
              disabled={employees.length === 0}
            >
              <Plus className="h-4 w-4 me-1" /> {t("addPayroll")}
            </Button>
          </div>
        }
      />

      <Tabs defaultValue="month">
        <TabsList className="mb-4">
          <TabsTrigger value="month">{t("monthPayroll")}</TabsTrigger>
          <TabsTrigger value="employees">{t("employees")}</TabsTrigger>
        </TabsList>
        <TabsContent value="employees">
          <EmployeesCard />
        </TabsContent>
        <TabsContent value="month">
      <div className="flex flex-wrap gap-3 items-end mb-4">
        <div>
          <Label>{t("month")}</Label>
          <Input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
        </div>
        <div className="card-surface px-4 py-2">
          <div className="text-xs text-muted-foreground">
            {t("total")} {t("netSalary")}
          </div>
          <div className="font-bold">{fmtMoney(totalNet)}</div>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground bg-muted/50">
              <tr>
                <th className="text-start p-3">{t("employee")}</th>
                <th className="text-start p-3">{t("salary")}</th>
                <th className="text-start p-3">{t("bonus")}</th>
                <th className="text-start p-3">{t("deduction")}</th>
                <th className="text-start p-3">{t("advanceInstallment")}</th>
                <th className="text-start p-3">{t("netSalary")}</th>
                <th className="text-start p-3">{t("paidFrom")}</th>
                <th className="text-start p-3"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-border">
                  <td className="p-3 font-medium">{empName(r.employeeId)}</td>
                  <td className="p-3">{fmtMoney(r.salary)}</td>
                  <td className="p-3 text-success">
                    {fmtMoney(r.bonus)}
                    {r.fromAttendance && (r.otMin ?? 0) > 0 && (
                      <span className="block text-xs text-muted-foreground">
                        {lang === "ar" ? "أوفر تايم" : "Overtime"} {hoursText(r.otMin ?? 0, lang)}
                      </span>
                    )}
                  </td>
                  <td className="p-3 text-destructive">
                    {fmtMoney(r.deduction)}
                    {r.fromAttendance && (r.lateMin ?? 0) > 0 && (
                      <span className="block text-xs text-muted-foreground">
                        {lang === "ar" ? "تأخير" : "Late"} {hoursText(r.lateMin ?? 0, lang)}
                      </span>
                    )}
                  </td>
                  <td className="p-3 text-destructive">
                    {r.advanceDeduction > 0 ? fmtMoney(r.advanceDeduction) : "—"}
                  </td>
                  <td className="p-3 font-semibold">
                    {fmtMoney(payrollNet(r))}
                  </td>
                  <td className="p-3 text-muted-foreground">
                    {r.paidAt ? (
                      <>
                        {accountName(r.accountId)}
                        <span className="block text-xs">{fmtDate(r.paidAt)}</span>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setPayingId(r.id);
                          setPayAccount(null);
                        }}
                      >
                        <Banknote className="h-4 w-4 me-1" /> {t("notPaidYet")}
                      </Button>
                    )}
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    {r.voucherNo != null && (
                      <Button
                        variant="ghost"
                        size="icon"
                        title={`${lang === "ar" ? "إيصال مرتب" : "Salary receipt"} ${r.voucherNo}`}
                        data-print-salary={r.voucherNo}
                        onClick={() => printSalaries([r])}
                      >
                        <Printer className="h-4 w-4" />
                      </Button>
                    )}
                    <Button variant="ghost" size="icon" onClick={() => remove(r.id)}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("addPayroll")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("employee")}</Label>
              <Select
                value={form.employeeId}
                onValueChange={(v) => {
                  const e = employees.find((x) => x.id === v);
                  setForm({
                    ...form,
                    employeeId: v,
                    salary: e?.baseSalary ?? form.salary,
                    advanceDeduction: suggest(v, month),
                  });
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {employees.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{t("month")}</Label>
              <Input
                type="month"
                value={month}
                onChange={(e) => {
                  setMonth(e.target.value);
                  setForm({ ...form, advanceDeduction: suggest(form.employeeId, e.target.value) });
                }}
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>{t("salary")}</Label>
                <Input
                  type="number"
                  value={form.salary}
                  onChange={(e) =>
                    setForm({ ...form, salary: Number(e.target.value) })
                  }
                />
              </div>
              <div>
                <Label>{t("bonus")}</Label>
                <Input
                  type="number"
                  value={form.bonus}
                  onChange={(e) =>
                    setForm({ ...form, bonus: Number(e.target.value) })
                  }
                />
              </div>
              <div>
                <Label>{t("deduction")}</Label>
                <Input
                  type="number"
                  value={form.deduction}
                  onChange={(e) =>
                    setForm({ ...form, deduction: Number(e.target.value) })
                  }
                />
              </div>
            </div>
            {formAdvanceMax > 0 && (
              <div>
                <Label>{t("advanceInstallment")}</Label>
                <Input
                  type="number"
                  value={form.advanceDeduction}
                  onChange={(e) =>
                    setForm({ ...form, advanceDeduction: Number(e.target.value) })
                  }
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("advanceBalance")}: {fmtMoney(formAdvanceMax)}
                </p>
              </div>
            )}
            <AccountSelect
              label={t("paidFrom")}
              value={form.accountId}
              onChange={(accountId) => setForm({ ...form, accountId })}
              allowNone
              noneLabel={t("notPaidYet")}
            />
            <div className="card-surface p-3">
              <div className="text-xs text-muted-foreground">
                {t("netSalary")}
              </div>
              <div className="font-bold text-lg">
                {fmtMoney(formGross - clampAdvance(form.advanceDeduction))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={submit}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pay a salary that was recorded but not handed over yet */}
      <Dialog open={payingId !== null} onOpenChange={(v) => !v && setPayingId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("salary")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <AccountSelect
              label={t("paidFrom")}
              value={payAccount}
              onChange={setPayAccount}
            />
            <p className="text-xs text-muted-foreground">
              {todayISO()}
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayingId(null)}>
              {t("cancel")}
            </Button>
            <Button onClick={markPaid} disabled={!payAccount}>
              {t("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
        </TabsContent>
      </Tabs>
    </div>
  );
}

// --- Daily editor types & helpers ------------------------------------------

type DayType = "work" | "weekend" | "holiday";

interface DayRow {
  date: string; // YYYY-MM-DD
  weekday: number; // 0..6, Sun=0
  type: DayType;
  inMin: number | null;
  outMin: number | null;
}

interface EmpDraft {
  employeeId: string;
  name: string;
  baseSalary: number;
  days: DayRow[];
  otherDeduction: number;
  expanded: boolean;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const dateKey = (d: Date) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const clockToMin = (v: string): number | null => {
  if (!v) return null;
  const m = v.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  if (h < 0 || h > 23 || mm < 0 || mm > 59) return null;
  return h * 60 + mm;
};
const minToClock = (m: number | null): string =>
  m == null ? "" : `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;

/** Enumerate every day of month "YYYY-MM". */
function monthDays(month: string): { date: string; weekday: number }[] {
  const [y, m] = month.split("-").map((s) => parseInt(s, 10));
  if (!y || !m) return [];
  const out: { date: string; weekday: number }[] = [];
  const last = new Date(y, m, 0).getDate();
  for (let d = 1; d <= last; d++) {
    const dt = new Date(y, m - 1, d);
    out.push({ date: dateKey(dt), weekday: dt.getDay() });
  }
  return out;
}

interface DayCalc {
  lateMin: number;
  otMin: number;
  netMin: number;
  status: "ok" | "absent" | "needsInfo" | "off";
}

function calcDay(day: DayRow): DayCalc {
  const { type, inMin, outMin, weekday } = day;
  if (type === "weekend" || type === "holiday") {
    if (inMin != null && outMin != null && outMin > inMin) {
      const ot = outMin - inMin;
      return { lateMin: 0, otMin: ot, netMin: ot * 2, status: "ok" };
    }
    return { lateMin: 0, otMin: 0, netMin: 0, status: "off" };
  }
  // Workday
  if (inMin == null && outMin == null)
    return { lateMin: 0, otMin: 0, netMin: 0, status: "absent" };
  if (inMin == null || outMin == null || outMin <= inMin)
    return { lateMin: 0, otMin: 0, netMin: 0, status: "needsInfo" };
  const end =
    weekday === 4 ? DEFAULT_RULES.endThuMin : DEFAULT_RULES.endSatWedMin;
  const late =
    inMin <= DEFAULT_RULES.startMin + DEFAULT_RULES.lateGraceMin
      ? 0
      : inMin - DEFAULT_RULES.startMin;
  const ot = outMin <= end + DEFAULT_RULES.otGraceMin ? 0 : outMin - end;
  return { lateMin: late, otMin: ot, netMin: (ot - late) * 2, status: "ok" };
}

interface EmpTotals {
  daysWorked: number;
  totalLate: number;
  totalOt: number;
  totalNetMin: number;
  needsInfo: number;
  /** Overtime and lateness in money, each ×2 like the daily net (0039). */
  otAmount: number;
  lateAmount: number;
  adjustment: number;
  finalSalary: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function totalsFor(emp: EmpDraft): EmpTotals {
  let daysWorked = 0,
    totalLate = 0,
    totalOt = 0,
    totalNetMin = 0,
    needsInfo = 0;
  for (const d of emp.days) {
    const c = calcDay(d);
    if (c.status === "ok") daysWorked++;
    if (c.status === "needsInfo") needsInfo++;
    totalLate += c.lateMin;
    totalOt += c.otMin;
    totalNetMin += c.netMin;
  }
  // Net minutes are (overtime − late) × 2, so the two can be priced apart and
  // still add up to the same adjustment.
  const perMin = perMinuteValue(emp.baseSalary);
  const otAmount = round2(totalOt * 2 * perMin);
  const lateAmount = round2(totalLate * 2 * perMin);
  const adjustment = round2(otAmount - lateAmount);
  const finalSalary = emp.baseSalary + adjustment - emp.otherDeduction;
  return {
    daysWorked,
    totalLate,
    totalOt,
    totalNetMin,
    needsInfo,
    otAmount,
    lateAmount,
    adjustment,
    finalSalary,
  };
}

/**
 * Import fingerprint file → expandable per-employee daily editor. Every day of
 * the selected month is listed; the accountant fixes In/Out times and toggles
 * Workday/Weekend/Holiday. Monthly totals roll up live and are written into
 * the month's payroll on Save.
 */
function ImportAttendanceDialog({ month }: { month: string }) {
  const t = useT();
  const lang = useLang();
  const employees = useStore((s) => s.employees);
  const payroll = useStore((s) => s.payroll);
  const company = useStore((s) => s.company);
  const savedDays = useStore((s) => s.attendanceDays);
  const savedForMonth = useMemo(() => savedDays.filter((d) => d.month === month), [savedDays, month]);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<EmpDraft[] | null>(null);
  const [unmatched, setUnmatched] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setDrafts(null);
    setUnmatched([]);
    if (fileRef.current) fileRef.current.value = "";
  };

  const buildDraft = (
    emp: { id: string; name: string; baseSalary: number },
    punchesByDate: Map<string, number[]>,
  ): EmpDraft => {
    const days: DayRow[] = monthDays(month).map(({ date, weekday }) => {
      const punches = punchesByDate.get(date);
      const sorted = punches ? [...punches].sort((a, b) => a - b) : [];
      return {
        date,
        weekday,
        type: weekday === 5 ? "weekend" : "work",
        inMin: sorted.length ? sorted[0] : null,
        outMin: sorted.length > 1 ? sorted[sorted.length - 1] : null,
      };
    });
    return {
      employeeId: emp.id,
      name: emp.name,
      baseSalary: emp.baseSalary,
      days,
      otherDeduction: 0,
      expanded: false,
    };
  };

  /** The month as it was last saved (with the times added by hand), no device file needed. */
  const openSaved = () => {
    const byEmp = new Map<string, Map<string, (typeof savedForMonth)[number]>>();
    for (const d of savedForMonth) {
      const m = byEmp.get(d.employeeId) ?? new Map();
      m.set(d.date, d);
      byEmp.set(d.employeeId, m);
    }
    const draft: EmpDraft[] = [];
    for (const [employeeId, days] of byEmp) {
      const emp = employees.find((e) => e.id === employeeId);
      if (!emp) continue;
      const row = payroll.find((p) => p.employeeId === employeeId && p.month === month);
      draft.push({
        employeeId,
        name: emp.name,
        baseSalary: row?.salary ?? emp.baseSalary,
        otherDeduction: row?.otherDeduction ?? 0,
        expanded: false,
        days: monthDays(month).map(({ date, weekday }) => {
          const d = days.get(date);
          return {
            date,
            weekday,
            type: d?.dayType ?? (weekday === 5 ? "weekend" : "work"),
            inMin: d?.inMin ?? null,
            outMin: d?.outMin ?? null,
          };
        }),
      });
    }
    draft.sort((a, b) => a.name.localeCompare(b.name));
    setDrafts(draft);
    setUnmatched([]);
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];
      const punches: RawPunch[] = [];
      for (let i = 1; i < raw.length; i++) {
        const r = raw[i];
        if (!r || r[0] == null) continue;
        const time = parsePunchTime(r[2]);
        if (!time) continue;
        punches.push({
          deviceId: String(r[0]).trim(),
          name: String(r[1] ?? "").trim(),
          time,
        });
      }
      // Reuse computeAttendance to enumerate seen employees + validate the file,
      // but rebuild per-day punch minute lists for the editor (Fridays included
      // so the accountant can enter Friday OT).
      const att = computeAttendance(punches, DEFAULT_RULES, month);
      const punchesByEmp = new Map<string, Map<string, number[]>>();
      for (const p of punches) {
        if (!p.time || isNaN(p.time.getTime())) continue;
        const key = dateKey(p.time);
        if (!key.startsWith(month)) continue;
        let byDate = punchesByEmp.get(p.deviceId);
        if (!byDate) {
          byDate = new Map();
          punchesByEmp.set(p.deviceId, byDate);
        }
        const mins = p.time.getHours() * 60 + p.time.getMinutes();
        const list = byDate.get(key) ?? [];
        list.push(mins);
        byDate.set(key, list);
      }
      const draft: EmpDraft[] = [];
      const miss: string[] = [];
      for (const a of att) {
        const emp =
          employees.find(
            (e) => e.attendanceId && e.attendanceId === a.deviceId,
          ) ??
          employees.find(
            (e) =>
              e.name.trim().toLowerCase() === a.name.trim().toLowerCase(),
          );
        if (!emp) {
          miss.push(`${a.name} (#${a.deviceId})`);
          continue;
        }
        const byDate = punchesByEmp.get(a.deviceId) ?? new Map();
        draft.push(buildDraft(emp, byDate));
      }
      setDrafts(draft);
      setUnmatched(miss);
      if (draft.length === 0) toast.error(t("noMatchedEmployees"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const patchEmp = (i: number, patch: Partial<EmpDraft>) =>
    setDrafts((ds) =>
      ds ? ds.map((d, idx) => (idx === i ? { ...d, ...patch } : d)) : ds,
    );

  const patchDay = (empIdx: number, dayIdx: number, patch: Partial<DayRow>) =>
    setDrafts((ds) =>
      ds
        ? ds.map((d, i) =>
            i === empIdx
              ? {
                  ...d,
                  days: d.days.map((dd, j) =>
                    j === dayIdx ? { ...dd, ...patch } : dd,
                  ),
                }
              : d,
          )
        : ds,
    );

  const save = async () => {
    if (!drafts || drafts.length === 0) return;
    setSaving(true);
    try {
      for (const emp of drafts) {
        const tot = totalsFor(emp);
        const bonus = Math.max(0, tot.adjustment);
        const deduction = round2(Math.max(0, -tot.adjustment) + emp.otherDeduction);
        // The sheet itself, as edited (times sent over WhatsApp included), so the
        // month can be reopened and analysed later (0039).
        await saveAttendanceDays(
          emp.employeeId,
          month,
          emp.days.map((d) => {
            const c = calcDay(d);
            return { date: d.date, dayType: d.type, inMin: d.inMin, outMin: d.outMin, lateMin: c.lateMin, otMin: c.otMin, status: c.status };
          }),
        );
        const breakdown = {
          fromAttendance: true,
          daysPresent: tot.daysWorked,
          otMin: tot.totalOt,
          otAmount: tot.otAmount,
          lateMin: tot.totalLate,
          lateAmount: tot.lateAmount,
          otherDeduction: emp.otherDeduction,
        };
        const existing = payroll.find(
          (p) => p.employeeId === emp.employeeId && p.month === month,
        );
        // This month's advance installment, capped at what the salary can bear;
        // anything short stays on the balance for next month.
        const gross = emp.baseSalary + bonus - deduction;
        const advanceDeduction = Math.max(
          0,
          Math.min(suggestedAdvanceDeduction(getState(), emp.employeeId, month), gross),
        );
        if (existing) {
          await updatePayrollEntry(
            existing.id,
            { salary: emp.baseSalary, bonus, deduction, advanceDeduction, ...breakdown },
            { refresh: false },
          );
        } else {
          await addPayrollEntry(
            { employeeId: emp.employeeId, month, salary: emp.baseSalary, bonus, deduction, advanceDeduction, ...breakdown },
            { refresh: false },
          );
        }
      }
      await refreshAll();
      // The sheet stays open after saving so the accountant can still export
      // the PDF (the daily detail only lives in this draft).
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const grandTotal = useMemo(
    () =>
      (drafts ?? []).reduce((s, d) => s + totalsFor(d).finalSalary, 0),
    [drafts],
  );

  /** Printable per-employee summary + daily sheet → browser "Save as PDF". */
  const exportPdf = () => {
    if (!drafts || drafts.length === 0) return;
    const ok = openAttendanceReport({
      company: brandName(lang),
      month,
      rtl: lang === "ar",
      grandTotal: fmtMoney(grandTotal),
      labels: {
        title: t("attendanceReportTitle"),
        employee: t("employee"),
        daysWorked: t("daysWorked"),
        lateMin: t("lateMin"),
        otMin: t("otMin"),
        adjustment: t("adjustment"),
        otherDeduction: t("otherDeduction"),
        finalSalary: t("finalSalary"),
        total: t("total"),
        day: t("day"),
        dayType: t("dayType"),
        inTime: t("inTime"),
        outTime: t("outTime"),
        dailyNet: t("dailyNet"),
        status: t("status"),
      },
      employees: drafts.map((emp) => {
        const tot = totalsFor(emp);
        return {
          name: emp.name,
          daysWorked: tot.daysWorked,
          totalLate: tot.totalLate,
          totalOt: tot.totalOt,
          adjustment: fmtMoney(tot.adjustment),
          otherDeduction: fmtMoney(emp.otherDeduction),
          finalSalary: fmtMoney(tot.finalSalary),
          days: emp.days.map((d) => {
            const c = calcDay(d);
            return {
              date: d.date,
              weekday: new Date(d.date + "T00:00:00").toLocaleDateString(
                lang === "ar" ? "ar-EG-u-nu-latn" : "en-US",
                { weekday: "short" },
              ),
              type:
                d.type === "work"
                  ? t("workday")
                  : d.type === "weekend"
                    ? t("weekend")
                    : t("holiday"),
              inTime: minToClock(d.inMin) || "—",
              outTime: minToClock(d.outMin) || "—",
              late: c.status === "ok" ? String(c.lateMin) : "—",
              ot: c.otMin > 0 ? String(c.otMin) : "—",
              net:
                c.netMin === 0
                  ? "—"
                  : fmtMoney(c.netMin * perMinuteValue(emp.baseSalary)),
              status:
                c.status === "ok"
                  ? ""
                  : c.status === "absent"
                    ? t("absent")
                    : c.status === "needsInfo"
                      ? t("needsInfo")
                      : d.type === "holiday"
                        ? t("holiday")
                        : t("weekend"),
            };
          }),
        };
      }),
    });
    if (!ok) toast.error(t("popupBlocked"));
  };


  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Upload className="h-4 w-4 me-1" /> {t("importAttendance")}
      </Button>
      <DialogContent className="max-h-[92dvh] max-w-6xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t("importAttendance")} · {month}
          </DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">{t("attendanceHint")}</p>

        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={(e) => void onFile(e.target.files?.[0])}
        />

        {!drafts ? (
          <div className="flex flex-wrap justify-center gap-2 py-8 text-center">
            <Button onClick={() => fileRef.current?.click()}>
              <Upload className="h-4 w-4 me-1" /> {t("importAttendance")}
            </Button>
            {savedForMonth.length > 0 && (
              <Button variant="outline" onClick={openSaved} data-open-saved>
                <FolderOpen className="h-4 w-4 me-1" /> {lang === "ar" ? "افتح الشهر المحفوظ" : "Open the saved month"}
              </Button>
            )}
          </div>
        ) : (
          <>
            {unmatched.length > 0 && (
              <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-xs">
                <div className="font-medium">{t("unmatchedWarn")}</div>
                <div className="mt-1 text-muted-foreground">
                  {unmatched.join(" · ")}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between px-1 text-sm">
              <div className="text-muted-foreground">
                {t("total")} {t("netSalary")}
              </div>
              <div className="font-bold">{fmtMoney(grandTotal)}</div>
            </div>

            <div className="space-y-3">
              {drafts.map((emp, i) => {
                const tot = totalsFor(emp);
                return (
                  <div
                    key={emp.employeeId}
                    className="rounded-md border border-border"
                  >
                    <div className="flex flex-wrap items-center gap-3 p-3">
                      <button
                        type="button"
                        onClick={() => patchEmp(i, { expanded: !emp.expanded })}
                        className="flex items-center gap-1 font-medium hover:text-primary"
                        aria-label={emp.expanded ? t("collapse") : t("expand")}
                      >
                        {emp.expanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4 rtl:rotate-180" />
                        )}
                        {emp.name}
                      </button>
                      <div className="text-xs text-muted-foreground">
                        {tot.daysWorked} {t("daysWorked")} · {tot.totalLate}{" "}
                        {t("lateMin")} · {tot.totalOt} {t("otMin")}
                      </div>
                      {tot.needsInfo > 0 && (
                        <div className="text-xs text-destructive">
                          ⚠️ {tot.needsInfo} {t("needsInfoCount")}
                        </div>
                      )}
                      <div className="ms-auto flex flex-wrap items-center gap-3">
                        <div
                          className={`text-sm ${tot.adjustment < 0 ? "text-destructive" : "text-success"}`}
                        >
                          {t("adjustment")}: {fmtMoney(tot.adjustment)}
                        </div>
                        <div className="flex items-center gap-2">
                          <Label className="text-xs">
                            {t("otherDeduction")}
                          </Label>
                          <Input
                            type="number"
                            className="h-8 w-24"
                            value={emp.otherDeduction}
                            onChange={(e) =>
                              patchEmp(i, {
                                otherDeduction: Number(e.target.value) || 0,
                              })
                            }
                          />
                        </div>
                        <div className="text-sm font-bold">
                          {t("finalSalary")}: {fmtMoney(tot.finalSalary)}
                        </div>
                      </div>
                    </div>

                    {emp.expanded && (
                      <div className="overflow-x-auto border-t border-border">
                        <table className="w-full min-w-[720px] text-xs">
                          <thead className="bg-muted/50 text-muted-foreground">
                            <tr>
                              <th className="p-2 text-start">{t("day")}</th>
                              <th className="p-2 text-start">{t("dayType")}</th>
                              <th className="p-2 text-start">{t("inTime")}</th>
                              <th className="p-2 text-start">{t("outTime")}</th>
                              <th className="p-2 text-start">{t("lateMin")}</th>
                              <th className="p-2 text-start">{t("otMin")}</th>
                              <th className="p-2 text-start">
                                {t("dailyNet")}
                              </th>
                              <th className="p-2 text-start">{t("status")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {emp.days.map((d, j) => {
                              const c = calcDay(d);
                              const weekdayName = new Date(
                                d.date + "T00:00:00",
                              ).toLocaleDateString(undefined, {
                                weekday: "short",
                              });
                              const statusLabel =
                                c.status === "ok"
                                  ? ""
                                  : c.status === "absent"
                                    ? t("absent")
                                    : c.status === "needsInfo"
                                      ? `⚠️ ${t("needsInfo")}`
                                      : d.type === "holiday"
                                        ? t("holiday")
                                        : t("weekend");
                              const netMoney =
                                c.netMin * perMinuteValue(emp.baseSalary);
                              return (
                                <tr
                                  key={d.date}
                                  className="border-t border-border"
                                >
                                  <td className="p-2 whitespace-nowrap">
                                    <div className="font-medium">{d.date}</div>
                                    <div className="text-muted-foreground">
                                      {weekdayName}
                                    </div>
                                  </td>
                                  <td className="p-2">
                                    <Select
                                      value={d.type}
                                      onValueChange={(v) =>
                                        patchDay(i, j, {
                                          type: v as DayType,
                                        })
                                      }
                                    >
                                      <SelectTrigger className="h-8 w-32">
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="work">
                                          {t("workday")}
                                        </SelectItem>
                                        <SelectItem value="weekend">
                                          {t("weekend")}
                                        </SelectItem>
                                        <SelectItem value="holiday">
                                          {t("holiday")}
                                        </SelectItem>
                                      </SelectContent>
                                    </Select>
                                  </td>
                                  <td className="p-2">
                                    <Input
                                      type="time"
                                      className="h-8 w-28"
                                      value={minToClock(d.inMin)}
                                      onChange={(e) =>
                                        patchDay(i, j, {
                                          inMin: clockToMin(e.target.value),
                                        })
                                      }
                                    />
                                  </td>
                                  <td className="p-2">
                                    <Input
                                      type="time"
                                      className="h-8 w-28"
                                      value={minToClock(d.outMin)}
                                      onChange={(e) =>
                                        patchDay(i, j, {
                                          outMin: clockToMin(e.target.value),
                                        })
                                      }
                                    />
                                  </td>
                                  <td className="p-2">
                                    {c.status === "ok" ? c.lateMin : "—"}
                                  </td>
                                  <td className="p-2">
                                    {c.status === "ok" ||
                                    (c.otMin > 0 && d.type !== "work")
                                      ? c.otMin
                                      : "—"}
                                  </td>
                                  <td
                                    className={`p-2 font-medium ${netMoney < 0 ? "text-destructive" : netMoney > 0 ? "text-success" : "text-muted-foreground"}`}
                                  >
                                    {c.netMin === 0
                                      ? "—"
                                      : fmtMoney(netMoney)}
                                  </td>
                                  <td className="p-2 text-muted-foreground">
                                    {statusLabel}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              setOpen(false);
              reset();
            }}
          >
            {t("cancel")}
          </Button>
          <Button
            variant="outline"
            onClick={exportPdf}
            disabled={!drafts || drafts.length === 0}
          >
            <FileDown className="h-4 w-4 me-1" /> {t("exportPdf")}
          </Button>
          <Button
            onClick={save}
            disabled={!drafts || drafts.length === 0 || saving}
          >
            {t("saveToPayroll")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

