import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { addOtherIncome, deleteOtherIncome, updateOtherIncome } from "@/lib/db";
import { OI_KINDS, oiLabel, useLang, useT } from "@/lib/i18n";
import { forOthersProblem } from "@/lib/production";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, monthISO, todayISO } from "@/lib/format";
import type { OtherIncome, OtherIncomeKind } from "@/lib/types";
import { MonthSelect } from "@/components/MonthSelect";
import { AccountSelect } from "@/components/AccountSelect";
import { EmptyState, PageHeader, StatCard } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * Other income (0056): scrap sold by the ton, windows made for someone else with
 * no installation (0078: their m² and count go to the month's productivity), and
 * other money in that is not a window sale. It adds to the account and to the net profit (below the
 * operating profit), never to the sales. A tab of the expenses page.
 */
export const Route = createFileRoute("/other-income")({
  component: OtherIncomePage,
});

type Form = { date: string; kind: OtherIncomeKind; tons: string; pricePerTon: string; area: string; windows: string; madeOn: string; amount: string; accountId: string | null; note: string };

const blank = (accountId: string | null): Form => ({ date: todayISO(), kind: "scrap", tons: "", pricePerTon: "", area: "", windows: "", madeOn: todayISO(), amount: "", accountId, note: "" });
const r2 = (n: number) => Math.round(n * 100) / 100;
const fmtTons = (n: number) => String(Math.round(n * 1000) / 1000);

function OtherIncomePage() {
  const t = useT();
  const lang = useLang();
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const rows = useStore((s) => s.otherIncome);
  const accounts = useStore((s) => s.accounts);
  const [month, setMonth] = useState(monthISO());
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<OtherIncome | null>(null);
  const [form, setForm] = useState<Form>(() => blank(null));
  const [saving, setSaving] = useState(false);

  const shown = useMemo(() => rows.filter((x) => x.date.startsWith(month)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.voucherNo ?? 0) - (a.voucherNo ?? 0))), [rows, month]);
  const total = shown.reduce((a, x) => a + x.amount, 0);
  const tons = shown.reduce((a, x) => a + (x.kind === "scrap" ? (x.tons ?? 0) : 0), 0);
  // Scrap in tons; made for others in m² and windows, with the day they were finished.
  const qty = (x: OtherIncome) =>
    x.tons ? `${fmtTons(x.tons)} ${t("oiTonUnit")}` : x.area ? `${fmtTons(x.area)} ${t("m2Unit")} · ${x.windows ?? 0} ${t("oiWindowsUnit")}` : "—";
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? "—";

  const num = (v: string) => (v.trim() === "" ? 0 : Number(v));
  // Scrap: tons × price per ton fills the amount (it can still be typed).
  const autoAmount = form.kind === "scrap" && num(form.tons) > 0 && num(form.pricePerTon) > 0 ? r2(num(form.tons) * num(form.pricePerTon)) : null;
  const patch = (p: Partial<Form>) =>
    setForm((f) => {
      const next = { ...f, ...p };
      const both = next.kind === "scrap" && num(next.tons) > 0 && num(next.pricePerTon) > 0;
      if (both && ("tons" in p || "pricePerTon" in p)) next.amount = String(r2(num(next.tons) * num(next.pricePerTon)));
      return next;
    });

  const startNew = () => {
    setEditing(null);
    setForm(blank(form.accountId ?? accounts[0]?.id ?? null));
    setOpen(true);
  };
  const startEdit = (x: OtherIncome) => {
    setEditing(x);
    setForm({
      date: x.date,
      kind: x.kind,
      tons: x.tons ? String(x.tons) : "",
      pricePerTon: x.pricePerTon ? String(x.pricePerTon) : "",
      area: x.area ? String(x.area) : "",
      windows: x.windows ? String(x.windows) : "",
      madeOn: x.madeOn ?? todayISO(),
      amount: String(x.amount),
      accountId: x.accountId,
      note: x.note,
    });
    setOpen(true);
  };

  const save = async () => {
    const amount = num(form.amount);
    if (!(amount > 0)) return toast.error(t("amount"));
    if (!form.accountId) return toast.error(t("chooseAccount"));
    const scrap = form.kind === "scrap";
    const others = form.kind === "for_others";
    const area = others && num(form.area) > 0 ? num(form.area) : null;
    const windows = others && num(form.windows) > 0 ? Math.round(num(form.windows)) : null;
    const problem = forOthersProblem({ area, windows, madeOn: form.madeOn });
    if (problem) return toast.error(t(problem));
    const data = {
      date: form.date,
      kind: form.kind,
      amount: r2(amount),
      tons: scrap && num(form.tons) > 0 ? num(form.tons) : null,
      pricePerTon: scrap && num(form.pricePerTon) > 0 ? num(form.pricePerTon) : null,
      area,
      windows,
      madeOn: area ? form.madeOn : null,
      accountId: form.accountId,
      note: form.note,
    };
    setSaving(true);
    try {
      if (editing) await updateOtherIncome(editing.id, data);
      else await addOtherIncome(data);
      setOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteOtherIncome(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const mismatch = autoAmount !== null && Math.abs(num(form.amount) - autoAmount) > 0.004;

  return (
    <div>
      <PageHeader
        title={t("otherIncome")}
        subtitle={t("oiPageHint")}
        action={
          <Button onClick={startNew} data-oi-new>
            <Plus className="h-4 w-4 me-1" /> {t("otherIncomeNew")}
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <MonthSelect value={month} onChange={setMonth} lang={lang} />
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 md:max-w-xl">
        <div data-oi-total>
          <StatCard label={t("oiTotalPeriod")} value={fmtMoney(total)} tone="success" />
        </div>
        <div data-oi-tons>
          <StatCard label={t("oiTonsPeriod")} value={`${fmtTons(tons)} ${t("oiTonUnit")}`} />
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("oiReceiptNo")}</th>
                <th className="p-3 text-start">{t("date")}</th>
                <th className="p-3 text-start">{t("otherIncomeKind")}</th>
                <th className="p-3 text-start">{t("oiQty")}</th>
                <th className="p-3 text-start">{t("oiPricePerTon")}</th>
                <th className="p-3 text-start">{t("account")}</th>
                <th className="p-3 text-start">{t("notes")}</th>
                <th className="p-3 text-start">{t("amount")}</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {shown.map((x) => (
                <tr key={x.id} className="border-t border-border" data-oi-row={x.voucherNo ?? x.id}>
                  <td className="p-3 tabular-nums text-muted-foreground">{x.voucherNo ?? "—"}</td>
                  <td className="p-3 text-muted-foreground">{fmtDate(x.date)}</td>
                  <td className="p-3">{t(oiLabel(x.kind))}</td>
                  <td className="p-3 tabular-nums" data-oi-qty>
                    {qty(x)}
                    {x.madeOn && (
                      <div className="text-xs text-muted-foreground">
                        {t("oiMadeOn")}: {fmtDate(x.madeOn)}
                      </div>
                    )}
                  </td>
                  <td className="p-3 tabular-nums">{x.pricePerTon ? fmtMoney(x.pricePerTon) : "—"}</td>
                  <td className="p-3 text-muted-foreground">{accountName(x.accountId)}</td>
                  <td className="p-3">{x.note}</td>
                  <td className="p-3 font-medium tabular-nums">{fmtMoney(x.amount)}</td>
                  <td className="whitespace-nowrap p-3">
                    <Button variant="ghost" size="icon" onClick={() => startEdit(x)} aria-label={t("edit")} data-oi-edit={x.voucherNo ?? x.id}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    {isPartner && (
                      <Button variant="ghost" size="icon" onClick={() => remove(x.id)} aria-label={t("delete")} data-oi-delete={x.voucherNo ?? x.id}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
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
            <DialogTitle>{t(editing ? "otherIncomeEdit" : "otherIncomeNew")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3" data-oi-form>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{t("date")}</Label>
                <Input type="date" value={form.date} onChange={(e) => patch({ date: e.target.value })} />
              </div>
              <div>
                <Label>{t("otherIncomeKind")}</Label>
                <select
                  data-oi-kind
                  className="h-10 w-full rounded-md border border-input bg-field focus:bg-card px-3 text-sm"
                  value={form.kind}
                  onChange={(e) => patch({ kind: e.target.value as OtherIncomeKind })}
                >
                  {OI_KINDS.map((k) => (
                    <option key={k.kind} value={k.kind}>
                      {t(k.label)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {form.kind === "scrap" && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>{t("oiTons")}</Label>
                  <Input data-oi-tons-in type="number" inputMode="decimal" min={0} step="0.001" value={form.tons} onChange={(e) => patch({ tons: e.target.value })} />
                </div>
                <div>
                  <Label>{t("oiPricePerTon")}</Label>
                  <Input data-oi-ppt type="number" inputMode="decimal" min={0} value={form.pricePerTon} onChange={(e) => patch({ pricePerTon: e.target.value })} />
                </div>
              </div>
            )}
            {form.kind === "for_others" && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>{t("oiArea")}</Label>
                  <Input data-oi-area type="number" inputMode="decimal" min={0} step="0.001" value={form.area} onChange={(e) => patch({ area: e.target.value })} />
                </div>
                <div>
                  <Label>{t("oiWindows")}</Label>
                  <Input data-oi-windows type="number" inputMode="numeric" min={0} step="1" value={form.windows} onChange={(e) => patch({ windows: e.target.value })} />
                </div>
                <div className="col-span-2">
                  <Label>{t("oiMadeOn")}</Label>
                  <Input data-oi-made type="date" max={todayISO()} value={form.madeOn} onChange={(e) => patch({ madeOn: e.target.value })} />
                  <p className="mt-1 text-xs text-muted-foreground">{t("oiForOthersHint")}</p>
                </div>
              </div>
            )}
            <div>
              <Label>{t("amount")}</Label>
              <Input data-oi-amount type="number" inputMode="decimal" min={0} value={form.amount} onChange={(e) => patch({ amount: e.target.value })} />
              {mismatch && (
                <p className="mt-1 text-xs text-amber-700" data-oi-mismatch>
                  {t("oiAmountMismatch")} ({fmtMoney(autoAmount!)})
                </p>
              )}
            </div>
            <AccountSelect value={form.accountId} onChange={(id) => patch({ accountId: id })} label={t("receivedIn")} />
            <div>
              <Label>{t("notes")}</Label>
              <Input data-oi-note value={form.note} onChange={(e) => patch({ note: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={save} disabled={saving} data-oi-save>
              {t("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
