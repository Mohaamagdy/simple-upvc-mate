import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Banknote, FileText, Pencil, Plus, Printer, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import {
  addAdvance,
  addAdvanceRepayment,
  deleteAdvance,
  deleteAdvanceRepayment,
  updateAdvance,
  type NewAdvance,
} from "@/lib/db";
import { advanceStatuses, installmentFor, monthsFor, type AdvanceStatus } from "@/lib/advances";
import { printAdvanceForm } from "@/lib/print-docs";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, monthISO, todayISO } from "@/lib/format";
import { AccountSelect } from "@/components/AccountSelect";
import { EmptyState, MobileStats, PageHeader, StatCard } from "@/components/ui-bits";
import { RowMenu } from "@/components/RowMenu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AdvanceRepayMethod, EmployeeAdvance } from "@/lib/types";

export const Route = createFileRoute("/advances")({
  component: Advances,
});

const ALL = "__all__";

const nextMonth = () => {
  const d = new Date();
  return monthISO(new Date(d.getFullYear(), d.getMonth() + 1, 1));
};

interface FormState {
  date: string;
  employeeId: string;
  amount: number;
  reason: string;
  repayMethod: AdvanceRepayMethod;
  months: number;
  installment: number;
  startMonth: string;
  isOpening: boolean;
  accountId: string | null;
}

const emptyForm = (employeeId = ""): FormState => ({
  date: todayISO(),
  employeeId,
  amount: 0,
  reason: "",
  repayMethod: "salary",
  months: 1,
  installment: 0,
  startMonth: nextMonth(),
  isOpening: false,
  accountId: null,
});

function Advances() {
  const t = useT();
  const lang = useLang();
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const state = useStore((s) => s);
  const { employees, advances, advanceRepayments, payroll, accounts } = state;

  const statuses = useMemo(
    () => advanceStatuses({ advances, advanceRepayments, payroll }),
    [advances, advanceRepayments, payroll],
  );

  const [filter, setFilter] = useState<"open" | "settled" | "all">("open");
  const [empFilter, setEmpFilter] = useState(ALL);

  const list = useMemo(
    () =>
      [...statuses.values()]
        .filter((st) => (filter === "all" ? true : filter === "open" ? !st.settled : st.settled))
        .filter((st) => empFilter === ALL || st.advance.employeeId === empFilter)
        .sort((a, b) => b.advance.advanceNo - a.advance.advanceNo),
    [statuses, filter, empFilter],
  );

  const outstanding = useMemo(
    () => [...statuses.values()].reduce((a, st) => a + Math.max(0, st.remaining), 0),
    [statuses],
  );
  const openCount = useMemo(() => [...statuses.values()].filter((st) => !st.settled).length, [statuses]);

  const empName = (id: string) => employees.find((e) => e.id === id)?.name ?? "—";
  const accName = (id: string | null) => (id ? (accounts.find((a) => a.id === id)?.name ?? "—") : "");
  const activeEmployees = useMemo(() => employees.filter((e) => e.active), [employees]);

  // ---------- create / edit ----------
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<EmployeeAdvance | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [printId, setPrintId] = useState<string | null>(null);

  const openNew = () => {
    setEditing(null);
    setForm(emptyForm(activeEmployees[0]?.id ?? ""));
    setFormOpen(true);
  };

  const openEdit = (a: EmployeeAdvance) => {
    setEditing(a);
    setForm({
      date: a.date,
      employeeId: a.employeeId,
      amount: a.amount,
      reason: a.reason,
      repayMethod: a.repayMethod,
      installment: a.installment ?? 0,
      months: monthsFor(a.amount, a.installment ?? 0) || 1,
      startMonth: a.startMonth ?? nextMonth(),
      isOpening: a.isOpening,
      accountId: a.accountId,
    });
    setFormOpen(true);
  };

  const setAmount = (amount: number) =>
    setForm((f) => ({ ...f, amount, installment: installmentFor(amount, f.months) }));
  const setMonths = (months: number) =>
    setForm((f) => ({ ...f, months, installment: installmentFor(f.amount, months) }));
  const setInstallment = (installment: number) =>
    setForm((f) => ({ ...f, installment, months: monthsFor(f.amount, installment) }));

  const save = async () => {
    if (!form.employeeId) return toast.error(t("chooseEmployee"));
    if (!(form.amount > 0)) return toast.error(t("enterAmount"));
    if (form.repayMethod === "salary" && !(form.installment > 0)) return toast.error(t("enterInstallment"));
    if (!form.isOpening && !form.accountId) return toast.error(t("chooseAccount"));
    if (editing) {
      const st = statuses.get(editing.id);
      const repaid = (st?.cashRepaid ?? 0) + (st?.salaryRepaid ?? 0);
      if (form.amount < repaid) return toast.error(`${t("amountBelowRepaid")} ${fmtMoney(repaid)}`);
    }
    const payload: NewAdvance = {
      date: form.date,
      employeeId: form.employeeId,
      amount: form.amount,
      reason: form.reason.trim(),
      repayMethod: form.repayMethod,
      installment: form.repayMethod === "salary" ? form.installment : null,
      startMonth: form.repayMethod === "salary" ? form.startMonth : null,
      isOpening: form.isOpening,
      accountId: form.isOpening ? null : form.accountId,
    };
    setSaving(true);
    try {
      if (editing) {
        await updateAdvance(editing.id, payload);
        setFormOpen(false);
        toast.success(t("save"));
      } else {
        const id = await addAdvance(payload);
        setFormOpen(false);
        setPrintId(id); // offer the signed form straight away
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const print = (id: string) => {
    const a = advances.find((x) => x.id === id);
    if (!a) return;
    if (!printAdvanceForm(state, a, (k) => t(k as TKey), lang)) toast.error(t("popupBlocked"));
  };

  const remove = async (st: AdvanceStatus) => {
    if (st.cashRepaid > 0 || st.salaryRepaid > 0) return toast.error(t("advanceHasRepayments"));
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteAdvance(st.advance.id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error(msg === "ADVANCE_HAS_REPAYMENTS" ? t("advanceHasRepayments") : msg);
    }
  };

  // ---------- cash repayment ----------
  const [repayFor, setRepayFor] = useState<AdvanceStatus | null>(null);
  const [repay, setRepay] = useState({ date: todayISO(), amount: 0, accountId: null as string | null, note: "" });

  const openRepay = (st: AdvanceStatus) => {
    setRepayFor(st);
    setRepay({ date: todayISO(), amount: st.remaining, accountId: null, note: "" });
  };

  const saveRepay = async () => {
    if (!repayFor) return;
    if (!(repay.amount > 0)) return toast.error(t("enterAmount"));
    if (repay.amount > repayFor.remaining + 0.004)
      return toast.error(`${t("moreThanRemaining")} ${fmtMoney(repayFor.remaining)}`);
    if (!repay.accountId) return toast.error(t("chooseAccount"));
    setSaving(true);
    try {
      await addAdvanceRepayment({
        advanceId: repayFor.advance.id,
        date: repay.date,
        amount: repay.amount,
        accountId: repay.accountId,
        note: repay.note.trim(),
      });
      setRepayFor(null);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  // ---------- statement ----------
  const [detailId, setDetailId] = useState<string | null>(null);
  const detail = detailId ? statuses.get(detailId) ?? null : null;
  const detailLines = useMemo(() => {
    if (!detail) return [];
    const lines = [
      ...advanceRepayments
        .filter((r) => r.advanceId === detail.advance.id)
        .map((r) => ({
          key: r.id,
          date: r.date,
          text: `${t("repayCash")}${r.accountId ? ` · ${accName(r.accountId)}` : ""}${r.note ? ` · ${r.note}` : ""}`,
          amount: r.amount,
          repaymentId: r.id as string | null,
        })),
      ...detail.salaryLines.map((l) => ({
        key: l.payrollId,
        date: `${l.month}-01`,
        text: `${t("repaySalary")} · ${l.month}`,
        amount: l.amount,
        repaymentId: null as string | null,
      })),
    ];
    return lines.sort((a, b) => (a.date < b.date ? -1 : 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, advanceRepayments, accounts, lang]);

  const removeRepayment = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteAdvanceRepayment(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const methodText = (a: EmployeeAdvance) =>
    a.repayMethod === "salary"
      ? `${t("repaySalary")} · ${fmtMoney(a.installment ?? 0)} ${t("fromMonth")} ${a.startMonth ?? ""}`
      : t("repayCash");

  return (
    <div>
      <PageHeader
        title={t("advances")}
        action={
          <Button onClick={openNew} disabled={activeEmployees.length === 0}>
            <Plus className="h-4 w-4 me-1" /> {t("newAdvance")}
          </Button>
        }
      />

      <div className="mb-3">
        <MobileStats
          items={[
            { label: t("advancesOutstanding"), value: fmtMoney(outstanding), tone: "warning" },
            { label: t("openAdvances"), value: String(openCount) },
          ]}
        />
      </div>
      <div className="hidden md:grid md:grid-cols-4 gap-3 mb-4">
        <StatCard label={t("advancesOutstanding")} value={fmtMoney(outstanding)} tone="primary" />
        <StatCard label={t("openAdvances")} value={String(openCount)} />
      </div>

      <div className="mb-4 grid grid-cols-2 items-end gap-3 md:flex md:flex-wrap">
        <div className="min-w-0 md:w-40">
          <Label>{t("status")}</Label>
          <Select value={filter} onValueChange={(v) => setFilter(v as typeof filter)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="open">{t("advanceOpen")}</SelectItem>
              <SelectItem value="settled">{t("advanceSettled")}</SelectItem>
              <SelectItem value="all">{t("all")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 md:w-56">
          <Label>{t("employee")}</Label>
          <Select value={empFilter} onValueChange={setEmpFilter}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("all")}</SelectItem>
              {employees.map((e) => (
                <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {list.length === 0 ? (
        <div className="card-surface"><EmptyState>{t("empty")}</EmptyState></div>
      ) : (
        <>
        {/* Phones: one card per advance. */}
        <div className="flex flex-col gap-2 md:hidden" data-advance-cards>
          {list.map((st) => {
            const a = st.advance;
            return (
              <div key={a.id} className="card-surface flex flex-col gap-2 p-3" data-advance-card={a.advanceNo}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold">
                      {empName(a.employeeId)}
                      {a.isOpening && <span className="ms-2 text-xs font-normal text-muted-foreground">({t("openingBalanceTag")})</span>}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      #{a.advanceNo} · {fmtDate(a.date)} · {methodText(a)}
                    </div>
                    {a.reason && <div className="line-clamp-2 text-xs text-muted-foreground">{a.reason}</div>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-bold">{fmtMoney(a.amount)}</span>
                    <RowMenu
                      items={[
                        { label: t("print"), icon: <Printer className="me-2 h-4 w-4" />, onSelect: () => print(a.id) },
                        { label: t("advanceStatement"), icon: <FileText className="me-2 h-4 w-4" />, onSelect: () => setDetailId(a.id) },
                        ...(!st.settled ? [{ label: t("recordRepayment"), icon: <Banknote className="me-2 h-4 w-4" />, onSelect: () => openRepay(st) }] : []),
                        { label: t("edit"), icon: <Pencil className="me-2 h-4 w-4" />, onSelect: () => openEdit(a) },
                        ...(isPartner ? [{ label: t("delete"), icon: <Trash2 className="me-2 h-4 w-4" />, onSelect: () => remove(st), destructive: true }] : []),
                      ]}
                    />
                  </div>
                </div>
                <div className="flex justify-between gap-2 border-t border-border pt-2 text-xs text-muted-foreground">
                  <span>
                    {t("paid")} <span className="font-semibold text-success">{fmtMoney(st.cashRepaid + st.salaryRepaid)}</span>
                  </span>
                  <span>
                    {t("remaining")}{" "}
                    {st.settled ? (
                      <span className="font-semibold text-success">{t("advanceSettled")}</span>
                    ) : (
                      <span className="font-semibold text-destructive">{fmtMoney(st.remaining)}</span>
                    )}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="card-surface hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground bg-muted/50">
              <tr>
                <th className="text-start p-3">#</th>
                <th className="text-start p-3">{t("date")}</th>
                <th className="text-start p-3">{t("employee")}</th>
                <th className="text-start p-3">{t("amount")}</th>
                <th className="text-start p-3">{t("repayMethod")}</th>
                <th className="text-start p-3">{t("paid")}</th>
                <th className="text-start p-3">{t("remaining")}</th>
                <th className="text-start p-3"></th>
              </tr>
            </thead>
            <tbody>
              {list.map((st) => {
                const a = st.advance;
                return (
                  <tr key={a.id} className="border-t border-border">
                    <td className="p-3 tabular-nums">{a.advanceNo}</td>
                    <td className="p-3 whitespace-nowrap">{fmtDate(a.date)}</td>
                    <td className="p-3 font-medium">
                      {empName(a.employeeId)}
                      {a.isOpening && (
                        <span className="ms-2 text-xs text-muted-foreground">({t("openingBalanceTag")})</span>
                      )}
                      {a.reason && <span className="block text-xs text-muted-foreground">{a.reason}</span>}
                    </td>
                    <td className="p-3">{fmtMoney(a.amount)}</td>
                    <td className="p-3 text-xs">{methodText(a)}</td>
                    <td className="p-3 text-success">{fmtMoney(st.cashRepaid + st.salaryRepaid)}</td>
                    <td className="p-3 font-semibold">
                      {st.settled ? <span className="text-success">{t("advanceSettled")}</span> : fmtMoney(st.remaining)}
                    </td>
                    <td className="p-3">
                      <div className="flex gap-1 justify-end">
                        <Button variant="ghost" size="icon" title={t("print")} onClick={() => print(a.id)}>
                          <Printer className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" title={t("advanceStatement")} onClick={() => setDetailId(a.id)}>
                          <FileText className="h-4 w-4" />
                        </Button>
                        {!st.settled && (
                          <Button variant="ghost" size="icon" title={t("recordRepayment")} onClick={() => openRepay(st)}>
                            <Banknote className="h-4 w-4" />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" title={t("edit")} onClick={() => openEdit(a)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        {isPartner && (
                          <Button variant="ghost" size="icon" title={t("delete")} onClick={() => remove(st)}>
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}

      {/* ---------- new / edit advance ---------- */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? `${t("edit")} — ${t("advanceNo")} ${editing.advanceNo}` : t("newAdvance")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{t("date")}</Label>
                <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
              </div>
              <div>
                <Label>{t("amount")}</Label>
                <Input type="number" min={0} value={form.amount || ""} onChange={(e) => setAmount(Number(e.target.value))} />
              </div>
            </div>
            <div>
              <Label>{t("employee")}</Label>
              <Select value={form.employeeId} onValueChange={(v) => setForm({ ...form, employeeId: v })} disabled={!!editing}>
                <SelectTrigger><SelectValue placeholder={t("chooseEmployee")} /></SelectTrigger>
                <SelectContent>
                  {(editing ? employees : activeEmployees).map((e) => (
                    <SelectItem key={e.id} value={e.id}>{e.name}{e.role ? ` — ${e.role}` : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{t("advanceReason")}</Label>
              <Textarea rows={2} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
            </div>
            <div>
              <Label>{t("repayMethod")}</Label>
              <Select value={form.repayMethod} onValueChange={(v) => setForm({ ...form, repayMethod: v as AdvanceRepayMethod })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="salary">{t("repaySalary")}</SelectItem>
                  <SelectItem value="cash">{t("repayCash")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {form.repayMethod === "salary" && (
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <Label>{t("installmentsCount")}</Label>
                  <Input type="number" min={1} value={form.months || ""} onChange={(e) => setMonths(Number(e.target.value))} />
                </div>
                <div>
                  <Label>{t("installment")}</Label>
                  <Input type="number" min={0} value={form.installment || ""} onChange={(e) => setInstallment(Number(e.target.value))} />
                </div>
                <div>
                  <Label>{t("startMonth")}</Label>
                  <Input type="month" value={form.startMonth} onChange={(e) => setForm({ ...form, startMonth: e.target.value })} />
                </div>
              </div>
            )}
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={form.isOpening}
                onCheckedChange={(v) => setForm({ ...form, isOpening: v === true, accountId: v === true ? null : form.accountId })}
              />
              {t("advanceIsOpening")}
            </label>
            {form.isOpening ? (
              <p className="text-xs text-muted-foreground">{t("advanceIsOpeningHint")}</p>
            ) : (
              <AccountSelect label={t("paidFrom")} value={form.accountId} onChange={(accountId) => setForm({ ...form, accountId })} />
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)}>{t("cancel")}</Button>
            <Button onClick={save} disabled={saving}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---------- print right after saving (a click, so the popup isn't blocked) ---------- */}
      <Dialog open={printId !== null} onOpenChange={(v) => !v && setPrintId(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("advanceSaved")}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">{t("advancePrintHint")}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPrintId(null)}>{t("cancel")}</Button>
            <Button onClick={() => { if (printId) print(printId); setPrintId(null); }}>
              <Printer className="h-4 w-4 me-1" /> {t("print")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---------- cash repayment ---------- */}
      <Dialog open={repayFor !== null} onOpenChange={(v) => !v && setRepayFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t("recordRepayment")}{repayFor ? ` — ${empName(repayFor.advance.employeeId)} #${repayFor.advance.advanceNo}` : ""}
            </DialogTitle>
          </DialogHeader>
          {repayFor && (
            <div className="space-y-3">
              <p className="text-sm">{t("remaining")}: <b>{fmtMoney(repayFor.remaining)}</b></p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>{t("date")}</Label>
                  <Input type="date" value={repay.date} onChange={(e) => setRepay({ ...repay, date: e.target.value })} />
                </div>
                <div>
                  <Label>{t("amount")}</Label>
                  <Input type="number" min={0} value={repay.amount || ""} onChange={(e) => setRepay({ ...repay, amount: Number(e.target.value) })} />
                </div>
              </div>
              <AccountSelect label={t("receivedIntoAccount")} value={repay.accountId} onChange={(accountId) => setRepay({ ...repay, accountId })} />
              <div>
                <Label>{t("notes")}</Label>
                <Input value={repay.note} onChange={(e) => setRepay({ ...repay, note: e.target.value })} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRepayFor(null)}>{t("cancel")}</Button>
            <Button onClick={saveRepay} disabled={saving}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---------- statement ---------- */}
      <Dialog open={detail !== null} onOpenChange={(v) => !v && setDetailId(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {t("advanceStatement")}{detail ? ` — ${empName(detail.advance.employeeId)} #${detail.advance.advanceNo}` : ""}
            </DialogTitle>
          </DialogHeader>
          {detail && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-3 gap-2">
                <div className="card-surface p-2"><div className="text-xs text-muted-foreground">{t("amount")}</div><b>{fmtMoney(detail.advance.amount)}</b></div>
                <div className="card-surface p-2"><div className="text-xs text-muted-foreground">{t("paid")}</div><b className="text-success">{fmtMoney(detail.cashRepaid + detail.salaryRepaid)}</b></div>
                <div className="card-surface p-2"><div className="text-xs text-muted-foreground">{t("remaining")}</div><b>{fmtMoney(Math.max(0, detail.remaining))}</b></div>
              </div>
              <table className="w-full">
                <thead className="text-xs text-muted-foreground">
                  <tr><th className="text-start p-2">{t("date")}</th><th className="text-start p-2"></th><th className="text-start p-2">{t("amount")}</th><th></th></tr>
                </thead>
                <tbody>
                  <tr className="border-t border-border">
                    <td className="p-2 whitespace-nowrap">{fmtDate(detail.advance.date)}</td>
                    <td className="p-2">{t("advanceIssued")}{detail.advance.isOpening ? ` · ${t("openingBalanceTag")}` : detail.advance.accountId ? ` · ${accName(detail.advance.accountId)}` : ""}</td>
                    <td className="p-2 text-destructive">{fmtMoney(detail.advance.amount)}</td>
                    <td></td>
                  </tr>
                  {detailLines.map((l) => (
                    <tr key={l.key} className="border-t border-border">
                      <td className="p-2 whitespace-nowrap">{l.repaymentId ? fmtDate(l.date) : l.date.slice(0, 7)}</td>
                      <td className="p-2">{l.text}</td>
                      <td className="p-2 text-success">{fmtMoney(l.amount)}</td>
                      <td className="p-2">
                        {l.repaymentId && isPartner && (
                          <Button variant="ghost" size="icon" onClick={() => removeRepayment(l.repaymentId!)}>
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {detailLines.length === 0 && <p className="text-xs text-muted-foreground">{t("noRepaymentsYet")}</p>}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
