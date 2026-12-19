import { Link, createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Plus, Printer, Trash2 } from "lucide-react";
import { getState, useStore } from "@/lib/store";
import { expenseVoucherHtml, printHtml } from "@/lib/print-vouchers";
import { addExpense, deleteExpense } from "@/lib/db";
import { useLang, useT } from "@/lib/i18n";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, monthISO, todayISO } from "@/lib/format";
import { dueRows, isDueIn, isSalaryCategory, obligationCategory, obligationsForCategory, oldestUnpaidMonth, paidFor } from "@/lib/obligations";
import { MonthSelect } from "@/components/MonthSelect";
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

export const Route = createFileRoute("/expenses")({
  component: Expenses,
});

const NO_JOB = "__overhead__";
/** "Not an obligation" — chosen on purpose, unlike "" (not chosen yet). */
const NO_OBL = "__none__";

function Expenses() {
  const t = useT();
  const lang = useLang();
  const expenses = useStore((s) => s.expenses);
  const cats = useStore((s) => s.expenseCategories);
  const accounts = useStore((s) => s.accounts);
  const orders = useStore((s) => s.orders);
  const customers = useStore((s) => s.customers);
  const obligations = useStore((s) => s.fixedObligations);
  const st = useStore((s) => s);
  const [open, setOpen] = useState(false);
  // Jobs an expense can be charged to: everything not cancelled, newest first.
  const jobOptions = useMemo(
    () =>
      orders
        .filter((o) => o.status !== "cancelled" && o.status !== "rejected")
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .map((o) => ({
          id: o.id,
          label: `${o.number} — ${customers.find((c) => c.id === o.customerId)?.name ?? ""}`,
        })),
    [orders, customers],
  );
  const jobLabel = (id?: string | null) => (id ? jobOptions.find((j) => j.id === id)?.label ?? "—" : "");
  const [form, setForm] = useState<{
    date: string;
    category: string;
    amount: number;
    description: string;
    accountId: string | null;
    orderId: string | null;
    /** "" = not chosen yet, NO_OBL = not an obligation, else the obligation's id. */
    obl: string;
    oblMonth: string;
  }>({
    date: todayISO(),
    category: cats[0] ?? "",
    amount: 0,
    description: "",
    accountId: null,
    orderId: null,
    obl: "",
    oblMonth: monthISO(),
  });
  const activeObl = obligations.filter((o) => o.active);
  // A category some obligation is paid under (rent, installments…): say which one, or that it is not one.
  const catObl = useMemo(() => obligationsForCategory(st, form.category, cats), [st, form.category, cats]);
  const chosenObl = activeObl.find((o) => o.id === form.obl) ?? null;
  const oblPaid = chosenObl ? paidFor(st, chosenObl.id, form.oblMonth) : 0;
  const oblLeft = chosenObl ? Math.max(0, chosenObl.amount - oblPaid) : 0;
  const salaryCat = isSalaryCategory(form.category);
  const oblName = (id?: string | null) => (id ? obligations.find((o) => o.id === id)?.name ?? "" : "");
  const monthLabel = (m?: string | null) => {
    if (!m) return "";
    const [y, mo] = m.split("-").map(Number);
    return new Date(y, mo - 1, 15).toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { month: "long", year: "numeric" });
  };
  const leftFor = (id: string, month: string) => {
    const r = dueRows(st, month).find((x) => x.obligation.id === id);
    return r ? r.left : null;
  };

  const pickObl = (v: string) => {
    if (v === NO_OBL || v === "") {
      setForm({ ...form, obl: v });
      return;
    }
    const o = activeObl.find((x) => x.id === v);
    if (!o) return;
    const month = oldestUnpaidMonth(st, o, monthISO(new Date(form.date + "T00:00:00")));
    const left = Math.max(0, o.amount - paidFor(st, o.id, month));
    setForm({
      ...form,
      obl: v,
      oblMonth: month,
      category: obligationCategory(o, cats),
      amount: form.amount > 0 ? form.amount : left,
      accountId: form.accountId ?? o.accountId ?? null,
      orderId: null,
    });
  };

  const accountName = (id?: string | null) =>
    id ? (accounts.find((a) => a.id === id)?.name ?? "—") : t("noAccount");

  const total = useMemo(
    () => expenses.reduce((a, e) => a + e.amount, 0),
    [expenses],
  );

  const submit = async () => {
    if (!form.amount || !form.category) return;
    if (salaryCat) {
      toast.error(t("salaryNotExpense"));
      return;
    }
    if (catObl.length > 0 && form.obl === "") {
      toast.error(t("chooseObligation"));
      return;
    }
    if (!form.accountId && accounts.length > 0) {
      toast.error(t("chooseAccount"));
      return;
    }
    const o = chosenObl;
    try {
      await addExpense({
        date: form.date,
        category: form.category,
        amount: form.amount,
        description: form.description || (o ? `${o.name} — ${monthLabel(form.oblMonth)}` : ""),
        accountId: form.accountId,
        orderId: o ? null : form.orderId,
        obligationId: o?.id ?? null,
        obligationMonth: o ? form.oblMonth : null,
      });
      setOpen(false);
      setForm({
        date: todayISO(),
        category: cats[0] ?? "",
        amount: 0,
        description: "",
        accountId: form.accountId,
        orderId: null,
        obl: "",
        oblMonth: monthISO(),
      });
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteExpense(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      <PageHeader
        title={t("expenses")}
        action={
          <Button onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4 me-1" /> {t("addExpense")}
          </Button>
        }
      />

      <div className="card-surface p-4 mb-4">
        <div className="text-xs text-muted-foreground">{t("totalExpenses")}</div>
        <div className="text-2xl font-bold mt-1">{fmtMoney(total)}</div>
      </div>

      {expenses.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground bg-muted/50">
              <tr>
                <th className="text-start p-3">{t("date")}</th>
                <th className="text-start p-3">{t("category")}</th>
                <th className="text-start p-3">{t("description")}</th>
                <th className="text-start p-3">{t("chargedToJob")}</th>
                <th className="text-start p-3">{t("paidFrom")}</th>
                <th className="text-start p-3">{t("amount")}</th>
                <th className="text-start p-3"></th>
              </tr>
            </thead>
            <tbody>
              {[...expenses]
                .sort((a, b) => (a.date < b.date ? 1 : -1))
                .map((e) => (
                  <tr key={e.id} className="border-t border-border">
                    <td className="p-3 text-muted-foreground">{fmtDate(e.date)}</td>
                    <td className="p-3">
                      {e.category}
                      {e.obligationId && (
                        <div className="text-[11px] text-muted-foreground" data-obl-of={oblName(e.obligationId)}>
                          {oblName(e.obligationId)} · {monthLabel(e.obligationMonth)}
                        </div>
                      )}
                    </td>
                    <td className="p-3">{e.description}</td>
                    <td className="p-3 text-xs">{jobLabel(e.orderId) || <span className="text-muted-foreground">{t("overhead")}</span>}</td>
                    <td className="p-3 text-muted-foreground">
                      {accountName(e.accountId)}
                    </td>
                    <td className="p-3 font-medium">{fmtMoney(e.amount)}</td>
                    <td className="p-3 whitespace-nowrap">
                      {e.voucherNo ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          data-print-expense={e.voucherNo}
                          title={`${t("print")} ${e.voucherNo}`}
                          aria-label={t("print")}
                          onClick={() => printHtml(expenseVoucherHtml(getState(), e, lang))}
                        >
                          <Printer className="h-4 w-4" />
                        </Button>
                      ) : null}
                      <Button variant="ghost" size="icon" onClick={() => remove(e.id)}>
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
            <DialogTitle>{t("addExpense")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("date")}</Label>
              <Input
                type="date"
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("category")}</Label>
              <Select
                value={form.category}
                onValueChange={(v) =>
                  // A new category clears an obligation that is paid under another one.
                  setForm({ ...form, category: v, obl: chosenObl && obligationCategory(chosenObl, cats) !== v ? "" : form.obl })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(form.category && !cats.includes(form.category) ? [...cats, form.category] : cats).map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {salaryCat && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" data-salary-warn>
                {t("salaryNotExpense")}{" "}
                <Link to="/payroll" className="underline font-medium">{t("openPayroll")}</Link>
              </div>
            )}
            {!salaryCat && activeObl.length > 0 && (
              <div className={catObl.length > 0 && form.obl === "" ? "rounded-md border border-amber-300 p-2" : ""}>
                <Label>{t("forObligation")}</Label>
                <select
                  className="mt-1 w-full h-9 rounded-md border border-input bg-field focus:bg-card px-2 text-sm"
                  value={form.obl}
                  data-f="obligation"
                  onChange={(e) => pickObl(e.target.value)}
                >
                  <option value="">{catObl.length > 0 ? t("choose") : t("notObligation")}</option>
                  {catObl.length > 0 && <option value={NO_OBL}>{t("notObligation")}</option>}
                  {(catObl.length > 0 ? catObl : activeObl).map((o) => {
                    const m = monthISO(new Date(form.date + "T00:00:00"));
                    const left = isDueIn(o, m) ? leftFor(o.id, m) : null;
                    return (
                      <option key={o.id} value={o.id}>
                        {o.name}{left !== null ? ` — ${t("leftThisMonth")} ${fmtMoney(left)}` : ""}
                      </option>
                    );
                  })}
                  {catObl.length > 0 &&
                    activeObl
                      .filter((o) => !catObl.includes(o))
                      .map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
                {catObl.length > 0 && form.obl === "" && (
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-300" data-obl-hint>{t("obligationHint")}</p>
                )}
                {chosenObl && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs" data-obl-month>
                    <span className="text-muted-foreground">{t("forMonth")}</span>
                    <MonthSelect
                      value={form.oblMonth}
                      lang={lang}
                      onChange={(m) => setForm({ ...form, oblMonth: m })}
                    />
                    <span className="text-muted-foreground" data-obl-left>
                      {t("paid")} {fmtMoney(oblPaid)} / {fmtMoney(chosenObl.amount)} — {t("remaining")} {fmtMoney(oblLeft)}
                    </span>
                    {form.amount > oblLeft + 0.005 && (
                      <span className="text-amber-700 dark:text-amber-300" data-obl-over>{t("moreThanLeft")}</span>
                    )}
                  </div>
                )}
              </div>
            )}
            <div>
              <Label>{t("amount")}</Label>
              <Input
                type="number"
                value={form.amount}
                onChange={(e) =>
                  setForm({ ...form, amount: Number(e.target.value) })
                }
              />
            </div>
            <AccountSelect
              label={t("paidFrom")}
              value={form.accountId}
              onChange={(accountId) => setForm({ ...form, accountId })}
            />
            {!chosenObl && (
            <div>
              <Label>{t("chargedToJob")}</Label>
              <Select
                value={form.orderId ?? NO_JOB}
                onValueChange={(v) => setForm({ ...form, orderId: v === NO_JOB ? null : v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_JOB}>{t("overhead")}</SelectItem>
                  {jobOptions.map((j) => (
                    <SelectItem key={j.id} value={j.id}>{j.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-1 text-xs text-muted-foreground">{t("chargedToJobHint")}</p>
            </div>
            )}
            <div>
              <Label>{t("description")}</Label>
              <Input
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={submit} disabled={salaryCat}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
