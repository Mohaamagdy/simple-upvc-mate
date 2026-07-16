import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { Banknote, ChevronDown, ChevronRight, Plus, Trash2, Upload } from "lucide-react";
import { useStore } from "@/lib/store";
import {
  addPayrollEntry,
  deletePayrollEntry,
  updatePayrollEntry,
} from "@/lib/db";
import { useT } from "@/lib/i18n";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, monthISO, todayISO } from "@/lib/format";
import { AccountSelect } from "@/components/AccountSelect";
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
  const allEmployees = useStore((s) => s.employees);
  const payroll = useStore((s) => s.payroll);
  const accounts = useStore((s) => s.accounts);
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
    accountId: string | null;
  }>({
    employeeId: employees[0]?.id ?? "",
    salary: employees[0]?.baseSalary ?? 0,
    bonus: 0,
    deduction: 0,
    accountId: null,
  });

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

  const totalNet = rows.reduce(
    (a, r) => a + r.salary + r.bonus - r.deduction,
    0,
  );

  return (
    <div>
      <PageHeader
        title={t("payroll")}
        action={
          <div className="flex flex-wrap gap-2">
            <ImportAttendanceDialog month={month} />
            <Button
              onClick={() => {
                const first = employees[0];
                if (first)
                  setForm({
                    employeeId: first.id,
                    salary: first.baseSalary,
                    bonus: 0,
                    deduction: 0,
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
                  <td className="p-3 text-success">{fmtMoney(r.bonus)}</td>
                  <td className="p-3 text-destructive">
                    {fmtMoney(r.deduction)}
                  </td>
                  <td className="p-3 font-semibold">
                    {fmtMoney(r.salary + r.bonus - r.deduction)}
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
                  <td className="p-3">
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
                onChange={(e) => setMonth(e.target.value)}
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
                {fmtMoney(form.salary + form.bonus - form.deduction)}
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
    </div>
  );
}

type DraftRow = {
  employeeId: string;
  name: string;
  baseSalary: number;
  daysPresent: number;
  reviewCount: number;
  lateMin: number;
  otMin: number;
  otherDeduction: number;
};

/**
 * Reads the month's fingerprint export, computes a per-employee draft
 * (overtime/late from attendance.ts), lets the accountant correct anything —
 * especially the flagged single-punch days — then writes it into the month's
 * payroll. Everything is a suggestion until Save.
 */
function ImportAttendanceDialog({ month }: { month: string }) {
  const t = useT();
  const employees = useStore((s) => s.employees);
  const payroll = useStore((s) => s.payroll);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<DraftRow[] | null>(null);
  const [unmatched, setUnmatched] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setRows(null);
    setUnmatched([]);
    if (fileRef.current) fileRef.current.value = "";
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
      const att = computeAttendance(punches, DEFAULT_RULES, month);
      const draft: DraftRow[] = [];
      const miss: string[] = [];
      for (const a of att) {
        const emp =
          employees.find((e) => e.attendanceId && e.attendanceId === a.deviceId) ??
          employees.find(
            (e) => e.name.trim().toLowerCase() === a.name.trim().toLowerCase(),
          );
        if (!emp) {
          miss.push(`${a.name} (#${a.deviceId})`);
          continue;
        }
        draft.push({
          employeeId: emp.id,
          name: emp.name,
          baseSalary: emp.baseSalary,
          daysPresent: a.daysPresent,
          reviewCount: a.reviewCount,
          lateMin: a.totalLateMin,
          otMin: a.totalOtMin,
          otherDeduction: 0,
        });
      }
      setRows(draft);
      setUnmatched(miss);
      if (draft.length === 0) toast.error(t("noMatchedEmployees"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const setRow = (i: number, patch: Partial<DraftRow>) =>
    setRows((rs) => (rs ? rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)) : rs));

  const adjustmentOf = (r: DraftRow) =>
    (r.otMin - r.lateMin) * 2 * perMinuteValue(r.baseSalary);
  const finalOf = (r: DraftRow) => r.baseSalary + adjustmentOf(r) - r.otherDeduction;

  const save = async () => {
    if (!rows || rows.length === 0) return;
    try {
      for (const r of rows) {
        const adj = adjustmentOf(r);
        const bonus = Math.max(0, adj);
        const deduction = Math.max(0, -adj) + r.otherDeduction;
        const existing = payroll.find(
          (p) => p.employeeId === r.employeeId && p.month === month,
        );
        if (existing) {
          await updatePayrollEntry(existing.id, { salary: r.baseSalary, bonus, deduction });
        } else {
          await addPayrollEntry({
            employeeId: r.employeeId,
            month,
            salary: r.baseSalary,
            bonus,
            deduction,
          });
        }
      }
      toast.success(t("save"));
      setOpen(false);
      reset();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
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
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("importAttendance")} · {month}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">{t("attendanceHint")}</p>

        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={(e) => void onFile(e.target.files?.[0])}
        />

        {!rows ? (
          <div className="py-8 text-center">
            <Button onClick={() => fileRef.current?.click()}>
              <Upload className="h-4 w-4 me-1" /> {t("importAttendance")}
            </Button>
          </div>
        ) : (
          <>
            {unmatched.length > 0 && (
              <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-xs">
                <div className="font-medium">{t("unmatchedWarn")}</div>
                <div className="mt-1 text-muted-foreground">{unmatched.join(" · ")}</div>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="p-2 text-start">{t("name")}</th>
                    <th className="p-2 text-start">{t("daysCol")}</th>
                    <th className="p-2 text-start">{t("lateMin")}</th>
                    <th className="p-2 text-start">{t("otMin")}</th>
                    <th className="p-2 text-start">{t("adjustment")}</th>
                    <th className="p-2 text-start">{t("otherDeduction")}</th>
                    <th className="p-2 text-start">{t("finalSalary")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.employeeId} className="border-t border-border">
                      <td className="p-2">
                        <div className="font-medium">{r.name}</div>
                        {r.reviewCount > 0 && (
                          <div className="text-xs text-destructive">
                            {r.reviewCount} {t("reviewDaysWarn")}
                          </div>
                        )}
                      </td>
                      <td className="p-2 text-muted-foreground">{r.daysPresent}</td>
                      <td className="p-2">
                        <Input type="number" className="h-8 w-20" value={r.lateMin}
                          onChange={(e) => setRow(i, { lateMin: Number(e.target.value) })} />
                      </td>
                      <td className="p-2">
                        <Input type="number" className="h-8 w-20" value={r.otMin}
                          onChange={(e) => setRow(i, { otMin: Number(e.target.value) })} />
                      </td>
                      <td className={`p-2 font-medium ${adjustmentOf(r) < 0 ? "text-destructive" : "text-green-600"}`}>
                        {fmtMoney(adjustmentOf(r))}
                      </td>
                      <td className="p-2">
                        <Input type="number" className="h-8 w-24" value={r.otherDeduction}
                          onChange={(e) => setRow(i, { otherDeduction: Number(e.target.value) })} />
                      </td>
                      <td className="p-2 font-bold">{fmtMoney(finalOf(r))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => { setOpen(false); reset(); }}>
            {t("cancel")}
          </Button>
          <Button onClick={save} disabled={!rows || rows.length === 0}>
            {t("saveToPayroll")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
