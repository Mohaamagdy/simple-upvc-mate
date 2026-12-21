import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, Eye, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useT, type TKey } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { fmtDate, fmtMoney } from "@/lib/format";
import { confirmDialog } from "@/lib/confirm";
import {
  approvePurchase,
  approveSupplierPayment,
  deletePurchase,
  deleteSupplierPayment,
  updatePendingSupplierPayment,
} from "@/lib/db";
import type { SupplierPayment } from "@/lib/types";
import { AccountSelect } from "@/components/AccountSelect";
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

/** The database's refusals (0075) in words. */
export function approvalError(e: unknown, t: (k: TKey) => string): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes("BILL_NOT_APPROVED")) return t("apErrBillNotApproved");
  if (msg.includes("BILL_HAS_PAYMENTS")) return t("apErrBillHasPayments");
  if (msg.includes("PURCHASE_STOCK_USED"))
    return t("apErrStockUsed").replace(
      "{name}",
      msg.split("PURCHASE_STOCK_USED:")[1]?.trim() ?? "",
    );
  if (msg.includes("PERIOD_CLOSED") || msg.includes("BILL_ADVANCE_IN_CLOSED_MONTH"))
    return t("apErrClosed");
  if (msg.includes("ASSET_BILL_LINKED")) return t("apErrAsset");
  if (msg.includes("Not authorised")) return t("apErrNotAllowed");
  return msg;
}

/** Run one approval step, say how it went. */
export async function runApproval(
  fn: () => Promise<void>,
  ok: string,
  t: (k: TKey) => string,
): Promise<boolean> {
  try {
    await fn();
    toast.success(ok);
    return true;
  } catch (e) {
    toast.error(approvalError(e, t));
    return false;
  }
}

export function useIsMoney() {
  const { profile } = useAuth();
  return profile?.role === "partner" || profile?.role === "accountant";
}

/** Supplier invoices recorded but not approved: open, edit, approve or delete. */
export function PendingBills() {
  const t = useT();
  const money = useIsMoney();
  const pending = useStore((s) => s.pendingPurchases);
  const suppliers = useStore((s) => s.suppliers);
  const [busy, setBusy] = useState<string | null>(null);
  const rows = useMemo(() => [...pending].sort((a, b) => (a.date < b.date ? -1 : 1)), [pending]);
  if (rows.length === 0) return null;
  const nameOf = (id: string) => suppliers.find((s) => s.id === id)?.name ?? "—";

  const act = async (id: string, fn: () => Promise<void>, ok: string) => {
    setBusy(id);
    await runApproval(fn, ok, t);
    setBusy(null);
  };

  return (
    <section className="mb-5" data-pending-bills>
      <h2 className="mb-2 flex items-center gap-2 font-semibold">
        {t("apPendingBills")}
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
          {rows.length}
        </span>
      </h2>
      <ul className="space-y-2">
        {rows.map((p) => (
          <li
            key={p.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50/60 p-3 text-sm dark:bg-amber-950/20"
            data-pending-bill={p.id}
          >
            <div className="min-w-0">
              <div className="font-medium">
                {nameOf(p.supplierId)}
                {p.invoiceNo ? ` · #${p.invoiceNo}` : ""} ·{" "}
                <span className="font-semibold">{fmtMoney(p.total)}</span>
              </div>
              <div className="text-xs text-muted-foreground">
                <bdi dir="ltr">{fmtDate(p.date)}</bdi>
                {p.items.length ? ` · ${t("apLines").replace("{n}", String(p.items.length))}` : ""}
                {p.notes ? ` · ${p.notes.split("\n")[0]}` : ""}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="ghost" asChild>
                <Link to="/bills/$id" params={{ id: p.id }}>
                  <Eye className="me-1 h-4 w-4" /> {t("apOpen")}
                </Link>
              </Button>
              {money && (
                <Button size="sm" variant="outline" asChild>
                  <Link to="/bills/new" search={{ edit: p.id }}>
                    <Pencil className="me-1 h-4 w-4" /> {t("apEdit")}
                  </Link>
                </Button>
              )}
              {money && (
                <Button
                  size="sm"
                  disabled={busy === p.id}
                  onClick={() => void act(p.id, () => approvePurchase(p.id), t("apApproved"))}
                  data-approve-bill
                >
                  <Check className="me-1 h-4 w-4" /> {t("apApprove")}
                </Button>
              )}
              {money && (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("delete")}
                  disabled={busy === p.id}
                  onClick={async () => {
                    if (await confirmDialog(t("apDeleteConfirm")))
                      void act(p.id, () => deletePurchase(p.id), t("delete"));
                  }}
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Supplier payments recorded but not approved, one row per voucher (its parts together). */
export function PendingSupplierPayments({ onView }: { onView?: (id: string) => void }) {
  const t = useT();
  const money = useIsMoney();
  const pending = useStore((s) => s.pendingSupplierPayments);
  const purchases = useStore((s) => s.purchases);
  const pendingPurchases = useStore((s) => s.pendingPurchases);
  const suppliers = useStore((s) => s.suppliers);
  const accounts = useStore((s) => s.accounts);
  const users = useStore((s) => s.users);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<SupplierPayment | null>(null);

  const groups = useMemo(() => {
    const by = new Map<string, SupplierPayment[]>();
    for (const p of pending) {
      const k = p.batchId ?? p.id;
      by.set(k, [...(by.get(k) ?? []), p]);
    }
    return [...by.values()].sort((a, b) => (a[0].date < b[0].date ? -1 : 1));
  }, [pending]);
  if (groups.length === 0) return null;

  const billOf = (id: string | null) =>
    purchases.find((b) => b.id === id) ?? pendingPurchases.find((b) => b.id === id);
  const supplierOf = (p: SupplierPayment) => {
    const sid = billOf(p.purchaseId)?.supplierId ?? p.supplierId;
    return suppliers.find((s) => s.id === sid)?.name ?? "—";
  };
  const accountOf = (id?: string | null) =>
    id ? (accounts.find((a) => a.id === id)?.name ?? "—") : t("noAccount");

  const act = async (id: string, fn: () => Promise<void>, ok: string) => {
    setBusy(id);
    await runApproval(fn, ok, t);
    setBusy(null);
  };

  return (
    <section className="mb-5" data-pending-supplier-payments>
      <h2 className="mb-2 flex items-center gap-2 font-semibold">
        {t("apPendingSupplierPays")}
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
          {groups.length}
        </span>
      </h2>
      <ul className="space-y-2">
        {groups.map((parts) => {
          const first = parts[0];
          const amount = parts.reduce((a, p) => a + p.amount, 0);
          const by = users.find((u) => u.id === first.createdBy)?.name;
          const target = first.purchaseId
            ? parts.length > 1
              ? t("apLines").replace("{n}", String(parts.length))
              : (() => {
                  const b = billOf(first.purchaseId);
                  return b ? (b.invoiceNo ? `#${b.invoiceNo}` : fmtDate(b.date)) : "—";
                })()
            : t("advancePayment");
          return (
            <li
              key={first.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50/60 p-3 text-sm dark:bg-amber-950/20"
              data-pending-supplier-payment={first.id}
            >
              <div className="min-w-0">
                <div className="font-medium">
                  {supplierOf(first)} · {target} ·{" "}
                  <span className="font-semibold">{fmtMoney(amount)}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  <bdi dir="ltr">{fmtDate(first.date)}</bdi> · {accountOf(first.accountId)}
                  {by ? ` · ${t("recordedBy")}: ${by}` : ""}
                  {first.note ? ` · ${first.note}` : ""}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {onView && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("pvOpen")}
                    title={t("pvOpen")}
                    onClick={() => onView(first.id)}
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                )}
                {money && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      parts.length > 1 ? toast.info(t("apBatchNoEdit")) : setEditing(first)
                    }
                  >
                    <Pencil className="me-1 h-4 w-4" /> {t("apEdit")}
                  </Button>
                )}
                {money && (
                  <Button
                    size="sm"
                    disabled={busy === first.id}
                    onClick={() =>
                      void act(first.id, () => approveSupplierPayment(first.id), t("apApproved"))
                    }
                    data-approve-supplier-payment
                  >
                    <Check className="me-1 h-4 w-4" /> {t("apApprove")}
                  </Button>
                )}
                {money && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("delete")}
                    disabled={busy === first.id}
                    onClick={async () => {
                      if (!(await confirmDialog(t("apDeleteConfirm")))) return;
                      void act(
                        first.id,
                        async () => {
                          for (const p of parts) await deleteSupplierPayment(p.id);
                        },
                        t("delete"),
                      );
                    }}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <EditPendingPayment
        target={editing}
        onClose={() => setEditing(null)}
        save={(p) => updatePendingSupplierPayment(editing!.id, p)}
        accountLabel={t("paidFrom")}
      />
    </section>
  );
}

/** Amount, date, account and note of a payment that waits for approval. */
export function EditPendingPayment({
  target,
  onClose,
  save,
  accountLabel,
}: {
  target: { amount: number; date: string; note: string; accountId?: string | null } | null;
  onClose: () => void;
  save: (p: {
    amount: number;
    date: string;
    note: string;
    accountId: string | null;
  }) => Promise<void>;
  accountLabel: string;
}) {
  const t = useT();
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [accountId, setAccountId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState<typeof target>(null);
  if (target !== seen) {
    setSeen(target);
    if (target) {
      setAmount(target.amount);
      setDate(target.date);
      setNote(target.note);
      setAccountId(target.accountId ?? null);
    }
  }
  return (
    <Dialog open={!!target} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md" data-edit-pending-payment>
        <DialogHeader>
          <DialogTitle>{t("apEditPayment")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="ep-amount">{t("amount")}</Label>
              <Input
                id="ep-amount"
                type="number"
                min="0"
                step="0.01"
                value={amount || ""}
                onChange={(e) => setAmount(Number(e.target.value))}
              />
            </div>
            <div>
              <Label htmlFor="ep-date">{t("date")}</Label>
              <Input
                id="ep-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          </div>
          <AccountSelect label={accountLabel} value={accountId} onChange={setAccountId} />
          <div>
            <Label htmlFor="ep-note">{t("notes")}</Label>
            <Input id="ep-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            disabled={busy || amount <= 0 || !date}
            onClick={async () => {
              setBusy(true);
              const ok = await runApproval(
                () => save({ amount, date, note: note.trim(), accountId }),
                t("save"),
                t,
              );
              setBusy(false);
              if (ok) onClose();
            }}
          >
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
