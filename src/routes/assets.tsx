import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Pencil, Plus, Tag, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { useT, type TKey } from "@/lib/i18n";
import { addFixedAsset, deleteFixedAsset, disposeFixedAsset, undoAssetDisposal, updateFixedAsset, type NewFixedAsset } from "@/lib/db";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import {
  ASSET_CATEGORIES,
  ASSET_MIN_COST,
  DEFAULT_LIFE_MONTHS,
  accumulatedDepreciation,
  assetLoan,
  assetsPosition,
  bookValue,
  disposalGain,
  monthlyDepreciation,
} from "@/lib/fixed-assets";
import { AccountSelect } from "@/components/AccountSelect";
import { EmptyState, PageHeader, StatCard } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { AssetCategory, AssetFunding, FixedAsset } from "@/lib/types";

/**
 * Fixed assets (0050): machines, vehicles, tools and furniture kept for
 * years. Each loses an equal part of its value every month (depreciation);
 * one bought on installments is linked to its fixed obligation, whose
 * payments repay it instead of counting as expenses.
 */
export const Route = createFileRoute("/assets")({
  component: Assets,
});

const FUNDINGS: AssetFunding[] = ["account", "installment", "supplier", "opening"];
const FUNDING_LABEL: Record<AssetFunding, TKey> = {
  account: "fundAccount",
  installment: "fundInstallment",
  opening: "fundOpening",
  supplier: "fundSupplier",
};
const catLabel = (c: AssetCategory) => `assetCat_${c}` as TKey;
const selCls = "h-10 w-full rounded-md border border-input bg-field focus:bg-card px-3 text-sm";

const emptyForm = (): NewFixedAsset => ({
  name: "",
  category: "machines",
  purchaseDate: todayISO(),
  cost: 0,
  salvage: 0,
  lifeMonths: DEFAULT_LIFE_MONTHS.machines,
  funding: "account",
  accountId: null,
  obligationId: null,
  downPayment: 0,
  supplierId: null,
  notes: "",
});

function Assets() {
  const t = useT();
  const s = useStore((x) => x);
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<NewFixedAsset>(emptyForm());
  const [lifeTouched, setLifeTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selling, setSelling] = useState<{ id: string; date: string; amount: number; accountId: string | null } | null>(null);

  const pos = useMemo(() => assetsPosition(s), [s]);
  /** What is still owed on an asset bought on credit. */
  const billLeft = (a: FixedAsset) => {
    const bill = s.purchases.find((p) => p.id === a.purchaseId);
    return bill ? Math.max(0, bill.total - bill.paid) : 0;
  };
  const owned = s.fixedAssets.filter((a) => !a.disposedAt);
  const monthlyNow = owned.reduce((t2, a) => t2 + (bookValue(a) > a.salvage + 0.005 ? monthlyDepreciation(a) : 0), 0);
  const list = [...s.fixedAssets].sort(
    (a, b) => Number(!!a.disposedAt) - Number(!!b.disposedAt) || (a.purchaseDate < b.purchaseDate ? 1 : -1),
  );

  // Installment plans: the obligations of kind «installment» not already paying for another asset.
  const plans = s.fixedObligations.filter(
    (o) => o.kind === "installment" && !s.fixedAssets.some((a) => a.obligationId === o.id && a.id !== editing),
  );
  const plan = s.fixedObligations.find((o) => o.id === form.obligationId);
  const preview = useMemo(
    () =>
      form.funding === "installment" && form.obligationId
        ? assetLoan(s, { ...form, id: editing ?? "new", purchaseId: null, disposedAt: null, disposalAmount: null, disposalAccountId: null })
        : null,
    [s, form, editing],
  );

  const edit = (a?: FixedAsset) => {
    setEditing(a?.id ?? null);
    setForm(a ? { ...a } : emptyForm());
    setLifeTouched(!!a);
    setOpen(true);
  };

  const problem = (): string | null => {
    if (!form.name.trim()) return t("assetName");
    if (form.cost < ASSET_MIN_COST) return t("assetBelowMin");
    if (!(form.lifeMonths >= 1)) return t("lifeMustBePositive");
    if (form.salvage < 0 || form.salvage >= form.cost) return t("salvageBelowCost");
    if (form.funding === "account" && !form.accountId) return t("chooseAccount");
    if (form.funding === "supplier" && !form.supplierId) return t("chooseAssetSupplier");
    if (form.funding === "installment") {
      if (!form.obligationId) return t("choosePlan");
      if (form.downPayment > form.cost) return t("downAboveCost");
      if (form.downPayment > 0 && !form.accountId) return t("chooseAccount");
    }
    return null;
  };

  const save = async () => {
    const p = problem();
    if (p) return toast.error(p);
    setSaving(true);
    try {
      if (editing) await updateFixedAsset(editing, form);
      else await addFixedAsset(form);
      setOpen(false);
      toast.success(t("done"));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (a: FixedAsset) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteFixedAsset(a.id);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const sell = async () => {
    if (!selling) return;
    if (selling.amount < 0) return;
    if (selling.amount > 0 && !selling.accountId) return toast.error(t("chooseAccount"));
    try {
      await disposeFixedAsset(selling.id, { date: selling.date, amount: selling.amount, accountId: selling.accountId });
      setSelling(null);
      toast.success(t("done"));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const undoSale = async (a: FixedAsset) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await undoAssetDisposal(a.id);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const sellingAsset = s.fixedAssets.find((a) => a.id === selling?.id);
  const sellGain = sellingAsset && selling
    ? disposalGain({ ...sellingAsset, disposedAt: selling.date, disposalAmount: selling.amount })
    : 0;
  const years = form.lifeMonths / 12;

  return (
    <div>
      <PageHeader
        title={t("fixedAssets")}
        action={
          <Button onClick={() => edit()} data-add-asset>
            <Plus className="h-4 w-4 me-1" /> {t("newAsset")}
          </Button>
        }
      />
      <p className="mb-4 text-sm text-muted-foreground">{t("fixedAssetsHint")}</p>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 mb-4" data-asset-totals>
        <StatCard label={t("assetsCost")} value={fmtMoney(pos.cost)} />
        <StatCard label={t("accumulatedDepreciation")} value={fmtMoney(pos.accumulated)} tone="info" />
        <StatCard label={t("bookValue")} value={fmtMoney(pos.value)} tone="primary" />
        <StatCard label={t("monthlyDepreciation")} value={fmtMoney(monthlyNow)} tone="info" />
        <StatCard label={t("assetLoans")} value={fmtMoney(pos.loans)} tone={pos.loans > 0 ? "warning" : undefined} />
      </div>

      {list.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("noAssets")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("assetName")}</th>
                <th className="p-3 text-start">{t("assetPurchaseDate")}</th>
                <th className="p-3 text-start">{t("assetCost")}</th>
                <th className="p-3 text-start">{t("monthlyDepreciation")}</th>
                <th className="p-3 text-start">{t("accumulatedDepreciation")}</th>
                <th className="p-3 text-start">{t("bookValue")}</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {list.map((a) => {
                const loan = assetLoan(s, a);
                const gain = disposalGain(a);
                return (
                  <tr key={a.id} data-asset={a.name} className={`border-t border-border align-top ${a.disposedAt ? "opacity-60" : ""}`}>
                    <td className="p-3">
                      <div className="font-medium">{a.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {t(catLabel(a.category))} · {t(FUNDING_LABEL[a.funding])} · {a.lifeMonths} {t("assetMonths")}
                      </div>
                      {a.funding === "supplier" && (
                        <div className="text-xs text-amber-700 dark:text-amber-400" data-asset-bill>
                          {s.suppliers.find((x) => x.id === a.supplierId)?.name ?? "—"} · {t("assetBillLeft")}: {fmtMoney(billLeft(a))}
                        </div>
                      )}
                      {loan && (
                        <div className="text-xs text-amber-700 dark:text-amber-400" data-asset-loan>
                          {t("assetLoanLeft")}: {fmtMoney(loan.remaining)}
                        </div>
                      )}
                      {a.disposedAt && (
                        <div className="text-xs" data-asset-disposed>
                          {(a.disposalAmount ?? 0) > 0 ? t("assetSold") : t("assetScrapped")} {fmtDate(a.disposedAt)}
                          {(a.disposalAmount ?? 0) > 0 ? ` · ${fmtMoney(a.disposalAmount ?? 0)}` : ""} ·{" "}
                          <span className={gain >= 0 ? "text-success" : "text-destructive"}>
                            {t("disposalGainLoss")} {fmtMoney(gain)}
                          </span>
                        </div>
                      )}
                      {a.notes && <div className="text-xs text-muted-foreground">{a.notes}</div>}
                    </td>
                    <td className="p-3 whitespace-nowrap">{fmtDate(a.purchaseDate)}</td>
                    <td className="p-3 whitespace-nowrap" dir="ltr">{fmtMoney(a.cost)}</td>
                    <td className="p-3 whitespace-nowrap" dir="ltr">{fmtMoney(monthlyDepreciation(a))}</td>
                    <td className="p-3 whitespace-nowrap" dir="ltr">{fmtMoney(a.disposedAt ? a.cost - (a.disposalAmount ?? 0) - gain : accumulatedDepreciation(a))}</td>
                    <td className="p-3 whitespace-nowrap font-semibold" dir="ltr" data-book-value>{fmtMoney(bookValue(a))}</td>
                    <td className="p-3">
                      <div className="flex justify-end gap-1">
                        {a.disposedAt ? (
                          <Button size="sm" variant="ghost" onClick={() => void undoSale(a)} data-undo-sale>
                            <Undo2 className="h-4 w-4 me-1" /> {t("undoDisposal")}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            data-sell
                            onClick={() => setSelling({ id: a.id, date: todayISO(), amount: 0, accountId: null })}
                          >
                            <Tag className="h-4 w-4 me-1" /> {t("disposeAsset")}
                          </Button>
                        )}
                        <Button size="icon" variant="ghost" aria-label={t("edit")} onClick={() => edit(a)} data-edit-asset>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        {isPartner && (
                          <Button size="icon" variant="ghost" aria-label={t("delete")} onClick={() => void remove(a)}>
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
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? t("editAsset") : t("newAsset")}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3" data-asset-form>
            <div className="col-span-2">
              <Label>{t("assetName")}</Label>
              <Input data-a="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <Label>{t("assetCategory")}</Label>
              <select
                data-a="category"
                className={selCls}
                value={form.category}
                onChange={(e) => {
                  const category = e.target.value as AssetCategory;
                  setForm({ ...form, category, lifeMonths: lifeTouched ? form.lifeMonths : DEFAULT_LIFE_MONTHS[category] });
                }}
              >
                {ASSET_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(catLabel(c))}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>{t("assetPurchaseDate")}</Label>
              <Input data-a="date" type="date" value={form.purchaseDate} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value || todayISO() })} />
            </div>
            <div>
              <Label>{t("assetCost")}</Label>
              <Input data-a="cost" type="number" min={0} value={form.cost || ""} onChange={(e) => setForm({ ...form, cost: Number(e.target.value) })} />
            </div>
            <div>
              <Label>{t("assetLifeMonths")}</Label>
              <Input
                data-a="life"
                type="number"
                min={1}
                value={form.lifeMonths || ""}
                onChange={(e) => {
                  setLifeTouched(true);
                  setForm({ ...form, lifeMonths: Math.round(Number(e.target.value)) });
                }}
              />
              {years > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">
                  = {Number.isInteger(years) ? years : years.toFixed(1)} {t("assetYears")}
                </p>
              )}
            </div>
            {form.cost > 0 && form.cost < ASSET_MIN_COST && (
              <p className="col-span-2 rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-400" data-below-min>
                {t("assetBelowMin")}
              </p>
            )}
            <div className="col-span-2">
              <Label>{t("assetSalvage")}</Label>
              <Input data-a="salvage" type="number" min={0} value={form.salvage || ""} onChange={(e) => setForm({ ...form, salvage: Number(e.target.value) })} />
              {form.cost > form.salvage && form.lifeMonths > 0 && (
                <p className="mt-1 text-xs text-muted-foreground" data-dep-preview>
                  {t("monthlyDepreciation")}: {fmtMoney((form.cost - form.salvage) / form.lifeMonths)}
                </p>
              )}
            </div>
            <div className="col-span-2">
              <Label>{t("assetFunding")}</Label>
              <select data-a="funding" className={selCls} value={form.funding} onChange={(e) => setForm({ ...form, funding: e.target.value as AssetFunding })}>
                {FUNDINGS.map((f) => (
                  <option key={f} value={f}>
                    {t(FUNDING_LABEL[f])}
                  </option>
                ))}
              </select>
            </div>
            {form.funding === "account" && (
              <div className="col-span-2">
                <AccountSelect value={form.accountId} onChange={(v) => setForm({ ...form, accountId: v })} label={t("assetPaidFrom")} />
              </div>
            )}
            {form.funding === "supplier" && (
              <div className="col-span-2">
                <Label>{t("supplier")}</Label>
                <select
                  data-a="supplier"
                  className={selCls}
                  value={form.supplierId ?? ""}
                  onChange={(e) => setForm({ ...form, supplierId: e.target.value || null })}
                >
                  <option value="">—</option>
                  {[...s.suppliers]
                    .sort((x, y) => x.name.localeCompare(y.name, "ar"))
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
                <p className="mt-1 text-xs text-muted-foreground">{t("assetSupplierHint")}</p>
              </div>
            )}
            {form.funding === "installment" && (
              <>
                <div className="col-span-2">
                  <Label>{t("installmentPlan")}</Label>
                  {plans.length === 0 ? (
                    <p className="rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-400" data-no-plans>
                      {t("noInstallmentPlans")}
                    </p>
                  ) : (
                    <select
                      data-a="plan"
                      className={selCls}
                      value={form.obligationId ?? ""}
                      onChange={(e) => setForm({ ...form, obligationId: e.target.value || null })}
                    >
                      <option value="">—</option>
                      {plans.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name} · {fmtMoney(o.amount)} · {o.startMonth} → {o.endMonth ?? "…"}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div>
                  <Label>{t("downPayment")}</Label>
                  <Input data-a="down" type="number" min={0} value={form.downPayment || ""} onChange={(e) => setForm({ ...form, downPayment: Number(e.target.value) })} />
                </div>
                <div>
                  {form.downPayment > 0 && (
                    <AccountSelect value={form.accountId} onChange={(v) => setForm({ ...form, accountId: v })} label={t("downPaymentFrom")} />
                  )}
                </div>
                {plan && preview && (
                  <div className="col-span-2 rounded-md bg-muted/50 p-2 text-xs" data-loan-preview>
                    <p className="mb-1 text-muted-foreground">{t("assetInstallmentNote")}</p>
                    {preview.totalInstallments != null && (
                      <p>
                        {fmtMoney(preview.totalInstallments)} − {fmtMoney(preview.financed)} = {t("totalInterest")}{" "}
                        <b dir="ltr">{fmtMoney(preview.totalInterest)}</b>
                      </p>
                    )}
                    <p>
                      {t("assetLoanLeft")}: <b dir="ltr">{fmtMoney(preview.remaining)}</b>
                    </p>
                  </div>
                )}
              </>
            )}
            <div className="col-span-2">
              <Label>{t("notes")}</Label>
              <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button data-a-save onClick={() => void save()} disabled={saving || (form.cost > 0 && form.cost < ASSET_MIN_COST)}>
              {t("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!selling} onOpenChange={(v) => !v && setSelling(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t("disposeAsset")} — {sellingAsset?.name}
            </DialogTitle>
          </DialogHeader>
          {selling && sellingAsset && (
            <div className="grid grid-cols-2 gap-3" data-sell-form>
              <div>
                <Label>{t("disposalDate")}</Label>
                <Input data-s="date" type="date" value={selling.date} onChange={(e) => setSelling({ ...selling, date: e.target.value || todayISO() })} />
              </div>
              <div>
                <Label>{t("disposalAmount")}</Label>
                <Input data-s="amount" type="number" min={0} value={selling.amount || ""} onChange={(e) => setSelling({ ...selling, amount: Number(e.target.value) })} />
              </div>
              {selling.amount > 0 && (
                <div className="col-span-2">
                  <AccountSelect value={selling.accountId} onChange={(v) => setSelling({ ...selling, accountId: v })} label={t("disposalAccount")} />
                </div>
              )}
              <p className="col-span-2 text-sm" data-sell-gain>
                {t("bookValue")}: <span dir="ltr">{fmtMoney(selling.amount - sellGain)}</span> ·{" "}
                <span className={sellGain >= 0 ? "text-success" : "text-destructive"}>
                  {t("disposalGainLoss")}: <span dir="ltr">{fmtMoney(sellGain)}</span>
                </span>
              </p>
            </div>
          )}
          <DialogFooter>
            <Button data-sell-confirm onClick={() => void sell()}>
              {t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
