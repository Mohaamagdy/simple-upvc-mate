import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { HandCoins, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { useLang } from "@/lib/i18n";
import { MONEY_T, type MoneyTKey } from "@/lib/i18n-money";
import { addExpense, addObligation, deleteObligation, updateObligation } from "@/lib/db";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { dueRows, installmentsLeft, liquidity, obligationCategory, thisMonth } from "@/lib/obligations";
import { LiquidityCard } from "@/components/LiquidityCard";
import { AccountSelect } from "@/components/AccountSelect";
import { EmptyState, PageHeader } from "@/components/ui-bits";
import { RowMenu } from "@/components/RowMenu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { FixedObligation, ObligationKind } from "@/lib/types";

/**
 * Fixed monthly obligations (rent, the car's installment, subscriptions…):
 * the list, what is still due this month, and paying one (an expense that
 * names the obligation and the month). Salaries are not listed: the
 * liquidity check takes them from the employees.
 */
export const Route = createFileRoute("/obligations")({
  component: Obligations,
});

const KINDS: ObligationKind[] = ["rent", "installment", "subscription", "other"];
type Form = Omit<FixedObligation, "id">;
const emptyForm = (): Form => ({
  name: "",
  kind: "rent",
  amount: 0,
  dueDay: 1,
  startMonth: thisMonth(),
  endMonth: null,
  category: "",
  accountId: null,
  active: true,
  notes: "",
});
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));
const selCls = "h-10 w-full rounded-md border border-input bg-field focus:bg-card px-3 text-sm";

function Obligations() {
  const lang = useLang();
  const tm = (k: MoneyTKey) => MONEY_T[lang][k];
  const s = useStore((x) => x);
  const { profile } = useAuth();
  const month = thisMonth();
  const rows = useMemo(() => dueRows(s, month), [s, month]);
  const liq = useMemo(() => liquidity(s, month), [s, month]);
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>(emptyForm());
  const [paying, setPaying] = useState<{ id: string; amount: number; accountId: string | null; date: string } | null>(null);

  const edit = (o?: FixedObligation) => {
    setEditing(o?.id ?? null);
    setForm(o ? { ...o } : emptyForm());
    setOpen(true);
  };
  const save = async () => {
    if (!form.name.trim() || !(form.amount > 0)) return toast.error(tm("o_fill"));
    try {
      if (editing) await updateObligation(editing, form);
      else await addObligation(form);
      setOpen(false);
      toast.success(tm("done"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };
  const remove = async (id: string) => {
    if (!(await confirmDialog(tm("o_confirmDelete")))) return;
    try {
      await deleteObligation(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };
  const pay = async () => {
    if (!paying) return;
    const o = s.fixedObligations.find((x) => x.id === paying.id);
    if (!o || !(paying.amount > 0)) return;
    if (!paying.accountId && s.accounts.some((a) => a.active)) return toast.error(tm("p_account"));
    try {
      await addExpense({
        date: paying.date,
        category: obligationCategory(o, s.expenseCategories),
        amount: paying.amount,
        description: `${o.name} — ${month}`,
        accountId: paying.accountId,
        orderId: null,
        obligationId: o.id,
        obligationMonth: month,
      });
      setPaying(null);
      toast.success(tm("done"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const all = [...s.fixedObligations].sort((a, b) => Number(b.active) - Number(a.active) || a.dueDay - b.dueDay);
  const rowFor = (id: string) => rows.find((r) => r.obligation.id === id);

  return (
    <div>
      <PageHeader
        title={tm("o_title")}
        action={
          <Button onClick={() => edit()} data-add-obligation>
            <Plus className="h-4 w-4 me-1" /> {tm("o_add")}
          </Button>
        }
      />
      <p className="mb-4 text-sm text-muted-foreground">{tm("o_hint")}</p>

      <LiquidityCard liq={liq} tm={tm} />

      {all.length === 0 ? (
        <div className="card-surface mt-4">
          <EmptyState>{tm("o_empty")}</EmptyState>
        </div>
      ) : (
        <>
        {/* Phones: one card per commitment. */}
        <div className="mt-4 flex flex-col gap-2 md:hidden" data-obligation-cards>
          {all.map((o) => {
            const r = rowFor(o.id);
            const n = installmentsLeft(o);
            const left = n !== null && r && r.left <= 0.005 ? Math.max(0, n - 1) : n;
            return (
              <div key={o.id} data-obligation-card={o.name} className={`card-surface flex flex-col gap-2 p-3 ${o.active ? "" : "opacity-50"}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold">{o.name}</span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{tm(`ok_${o.kind}`)}</span>
                    </div>
                    {o.notes && <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{o.notes}</div>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-bold" dir="ltr">{fmtMoney(o.amount)}</span>
                    <RowMenu
                      items={[
                        { label: tm("o_edit"), icon: <Pencil className="me-2 h-4 w-4" />, onSelect: () => edit(o) },
                        ...(profile?.role === "partner"
                          ? [{ label: tm("o_delete"), icon: <Trash2 className="me-2 h-4 w-4" />, onSelect: () => remove(o.id), destructive: true }]
                          : []),
                      ]}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
                  <span>
                    {tm("o_dueDay")} {o.dueDay}
                  </span>
                  <span>{left === null ? "—" : fill(tm("o_nLeft"), { n: left, end: o.endMonth ?? "" })}</span>
                </div>
                {r && (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground">{fill(tm("o_thisMonth"), { month })}</span>
                    {r.left <= 0.005 ? (
                      <span className="text-emerald-600">{tm("o_paid")}</span>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="text-amber-700 dark:text-amber-400">
                          {fmtMoney(r.left)} · {fmtDate(r.dueDate)}
                        </span>
                        <Button size="sm" variant="outline" className="h-9" onClick={() => setPaying({ id: o.id, amount: r.left, accountId: o.accountId, date: todayISO() })}>
                          <HandCoins className="me-1 h-4 w-4" /> {tm("o_pay")}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="card-surface mt-4 hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{tm("o_name")}</th>
                <th className="p-3 text-start">{tm("o_kind")}</th>
                <th className="p-3 text-start">{tm("o_amount")}</th>
                <th className="p-3 text-start">{tm("o_dueDay")}</th>
                <th className="p-3 text-start">{tm("o_left")}</th>
                <th className="p-3 text-start">{fill(tm("o_thisMonth"), { month })}</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {all.map((o) => {
                const r = rowFor(o.id);
                // Installments still to pay: this month's counts only while unpaid.
                const n = installmentsLeft(o);
                const left = n !== null && r && r.left <= 0.005 ? Math.max(0, n - 1) : n;
                return (
                  <tr key={o.id} data-obligation={o.name} className={`border-t border-border ${o.active ? "" : "opacity-50"}`}>
                    <td className="p-3 font-medium">
                      {o.name}
                      {o.notes && <div className="text-xs text-muted-foreground">{o.notes}</div>}
                    </td>
                    <td className="p-3">{tm(`ok_${o.kind}`)}</td>
                    <td className="p-3" dir="ltr">
                      {fmtMoney(o.amount)}
                    </td>
                    <td className="p-3">{o.dueDay}</td>
                    <td className="p-3">{left === null ? "—" : fill(tm("o_nLeft"), { n: left, end: o.endMonth ?? "" })}</td>
                    <td className="p-3">
                      {!r ? (
                        <span className="text-muted-foreground">—</span>
                      ) : r.left <= 0.005 ? (
                        <span className="text-emerald-600">{tm("o_paid")}</span>
                      ) : (
                        <span className="text-amber-700 dark:text-amber-400">
                          {fmtMoney(r.left)} · {fmtDate(r.dueDate)}
                        </span>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="flex justify-end gap-1">
                        {r && r.left > 0.005 && (
                          <Button
                            size="sm"
                            variant="outline"
                            data-pay
                            onClick={() => setPaying({ id: o.id, amount: r.left, accountId: o.accountId, date: todayISO() })}
                          >
                            <HandCoins className="h-4 w-4 me-1" /> {tm("o_pay")}
                          </Button>
                        )}
                        <Button size="icon" variant="ghost" aria-label={tm("o_edit")} onClick={() => edit(o)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        {profile?.role === "partner" && (
                          <Button size="icon" variant="ghost" aria-label={tm("o_delete")} onClick={() => remove(o.id)}>
                            <Trash2 className="h-4 w-4" />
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

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? tm("o_edit") : tm("o_add")}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <Label>{tm("o_name")}</Label>
              <Input data-o="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={tm("o_namePh")} />
            </div>
            <div>
              <Label>{tm("o_kind")}</Label>
              <select data-o="kind" className={selCls} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as ObligationKind })}>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {tm(`ok_${k}`)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>{tm("o_amount")}</Label>
              <Input data-o="amount" type="number" min={0} value={form.amount || ""} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })} />
            </div>
            <div>
              <Label>{tm("o_dueDay")}</Label>
              <Input data-o="dueDay" type="number" min={1} max={31} value={form.dueDay} onChange={(e) => setForm({ ...form, dueDay: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} />
            </div>
            <div>
              <Label>{tm("category")}</Label>
              <select data-o="category" className={selCls} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                <option value="">{tm("o_autoCategory")}</option>
                {s.expenseCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>{tm("o_start")}</Label>
              <Input data-o="start" type="month" value={form.startMonth} onChange={(e) => setForm({ ...form, startMonth: e.target.value || thisMonth() })} />
            </div>
            <div>
              <Label>{tm("o_end")}</Label>
              <Input data-o="end" type="month" value={form.endMonth ?? ""} onChange={(e) => setForm({ ...form, endMonth: e.target.value || null })} />
            </div>
            <div className="col-span-2">
              <AccountSelect value={form.accountId} onChange={(v) => setForm({ ...form, accountId: v })} allowNone label={tm("o_account")} />
            </div>
            <div className="col-span-2">
              <Label>{tm("note")}</Label>
              <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
            {editing && (
              <label className="col-span-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
                {tm("o_active")}
              </label>
            )}
          </div>
          <DialogFooter>
            <Button data-o-save onClick={() => save()}>
              {tm("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!paying} onOpenChange={(v) => !v && setPaying(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {tm("o_pay")} — {s.fixedObligations.find((o) => o.id === paying?.id)?.name} ({month})
            </DialogTitle>
          </DialogHeader>
          {paying && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{tm("amount")}</Label>
                <Input type="number" value={paying.amount || ""} onChange={(e) => setPaying({ ...paying, amount: Number(e.target.value) })} />
              </div>
              <div>
                <Label>{tm("date")}</Label>
                <Input type="date" value={paying.date} onChange={(e) => setPaying({ ...paying, date: e.target.value })} />
              </div>
              <div className="col-span-2">
                <AccountSelect value={paying.accountId} onChange={(v) => setPaying({ ...paying, accountId: v })} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button data-pay-confirm onClick={() => pay()}>
              {tm("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
