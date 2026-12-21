import { useEffect, useMemo, useState } from "react";
import { HandCoins, Plus, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useT, type TKey } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import {
  addCustomerAdvance,
  addPayment,
  addSupplierAdvance,
  applyCustomerAdvance,
  applySupplierAdvance,
  deletePayment,
  deleteSupplierPayment,
  removeCustomerAllocation,
  removeSupplierAllocation,
} from "@/lib/db";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { confirmDialog } from "@/lib/confirm";
import { isSold } from "@/lib/finance";
import { owingOrders } from "@/lib/money-bot";
import { customerAdvances, spreadOverAdvances, supplierAdvances } from "@/lib/prepayments";
import { receiptHtml } from "@/lib/print-docs";
import { supplierVoucherHtml } from "@/lib/print-vouchers";
import { ViewDocButton } from "@/components/DocViewer";
import { AccountSelect } from "@/components/AccountSelect";
import { PaymentFilesButton, ProofPicker, attachProof } from "@/components/AttachmentsPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * Advance payments (0072): money a customer paid before there is a job, or
 * money we paid a supplier before his invoice. Recorded on the party, applied
 * later to a job / invoice in full or in part.
 */

export type AdvanceParty = "customer" | "supplier";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Record a new advance: amount, day, account, note. */
export function AdvanceDialog({ party, partyId, open, onClose }: { party: AdvanceParty; partyId: string; open: boolean; onClose: () => void }) {
  const t = useT();
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(todayISO());
  const [account, setAccount] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [proof, setProof] = useState<File[]>([]);
  // A customer with a job or quotation that still has a balance: the money
  // goes straight on it (oldest, jobs first), not as an advance (0074).
  const s = useStore((x) => x);
  const job = party === "customer" ? owingOrders(s, partyId)[0] : undefined;
  const jobLeft = job ? r2(job.total - job.paid) : 0;

  useEffect(() => {
    if (!open) return;
    setAmount(0);
    setDate(todayISO());
    setNote("");
    setProof([]);
  }, [open]);

  const save = async () => {
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error(t("amountPositive"));
      return;
    }
    if (!account) {
      toast.error(t(party === "customer" ? "receivedIn" : "paidFrom"));
      return;
    }
    try {
      const p = { amount: r2(amount), date, note: note.trim(), accountId: account };
      if (party === "customer" && job && p.amount <= jobLeft + 0.005) {
        const id = await addPayment({ orderId: job.id, ...p });
        await attachProof({ paymentId: id }, proof, t);
      } else if (party === "customer") {
        // More than the job's balance: the database applies what fits and keeps the rest.
        const id = await addCustomerAdvance({ customerId: partyId, ...p });
        await attachProof({ paymentId: id }, proof, t);
      } else {
        const id = await addSupplierAdvance({ supplierId: partyId, ...p });
        await attachProof({ supplierPaymentId: id }, proof, t);
      }
      toast.success(t("prepaySaved"));
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md" data-advance-dialog>
        <DialogHeader>
          <DialogTitle>{t(party === "customer" ? "advanceFromCustomer" : "advanceToSupplier")}</DialogTitle>
          <DialogDescription>
            {job
              ? t("advanceGoesOnJob").replace("{n}", job.number).replace("{left}", fmtMoney(jobLeft))
              : t(party === "customer" ? "advanceHint" : "supplierAdvanceHint")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label>{t("amount")}</Label>
            <Input type="number" min="0" step="0.01" value={amount || ""} onChange={(e) => setAmount(Number(e.target.value))} />
          </div>
          <div>
            <Label>{t("date")}</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <AccountSelect label={t(party === "customer" ? "receivedIn" : "paidFrom")} value={account} onChange={setAccount} />
          </div>
          <div className="sm:col-span-2">
            <Label>{t("notes")}</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("notePlaceholder")} />
          </div>
          <div className="sm:col-span-2">
            <ProofPicker files={proof} onChange={setProof} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t("back")}</Button>
          <Button onClick={save}>
            <Plus className="h-4 w-4 me-1" /> {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What an advance can be applied to: the party's jobs / invoices that still have a balance. */
function useTargets(party: AdvanceParty, partyId: string) {
  const orders = useStore((x) => x.orders);
  const purchases = useStore((x) => x.purchases);
  return useMemo(() => {
    if (party === "customer") {
      return orders
        .filter((o) => o.customerId === partyId && (isSold(o) || o.status === "quotation"))
        .map((o) => ({ id: o.id, label: `${o.number} · ${fmtDate(o.date)}`, left: r2(o.total - o.paid) }))
        .filter((x) => x.left > 0.005);
    }
    return purchases
      .filter((p) => p.supplierId === partyId)
      .map((p) => ({
        id: p.id,
        label: [p.invoiceNo ? `#${p.invoiceNo}` : "", fmtDate(p.date), fmtMoney(p.total)].filter(Boolean).join(" · "),
        left: r2(p.total - p.paid),
      }))
      .filter((x) => x.left > 0.005);
  }, [party, partyId, orders, purchases]);
}

/** Apply what is left of the party's advances (oldest first) to one job / invoice. */
export function ApplyAdvanceDialog({
  party,
  partyId,
  targetId,
  open,
  onClose,
}: {
  party: AdvanceParty;
  partyId: string;
  /** Preselected job / invoice. */
  targetId?: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const s = useStore((x) => x);
  const targets = useTargets(party, partyId);
  const advances = useMemo(
    () => (party === "customer" ? customerAdvances(s, partyId) : supplierAdvances(s, partyId)).filter((a) => a.left > 0.005),
    [s, party, partyId],
  );
  const available = r2(advances.reduce((n, a) => n + a.left, 0));
  const [target, setTarget] = useState("");
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(todayISO());

  useEffect(() => {
    if (!open) return;
    const first = targetId && targets.some((x) => x.id === targetId) ? targetId : targets[0]?.id ?? "";
    setTarget(first);
    const left = targets.find((x) => x.id === first)?.left ?? 0;
    setAmount(r2(Math.min(left, available)));
    setDate(todayISO());
    // Only when it opens: a refresh must not wipe what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pick = (id: string) => {
    setTarget(id);
    const left = targets.find((x) => x.id === id)?.left ?? 0;
    setAmount(r2(Math.min(left, available)));
  };

  const save = async () => {
    if (!target) return;
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error(t("amountPositive"));
      return;
    }
    if (amount > available + 0.005) {
      toast.error(t("advanceNotEnough"));
      return;
    }
    const parts = spreadOverAdvances(advances, amount);
    try {
      if (party === "customer") await applyCustomerAdvance({ orderId: target, date, parts });
      else await applySupplierAdvance({ purchaseId: target, date, parts });
      toast.success(t("advanceApplied"));
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const targetLeft = targets.find((x) => x.id === target)?.left ?? 0;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md" data-apply-advance-dialog>
        <DialogHeader>
          <DialogTitle>{t("applyAdvance")}</DialogTitle>
          <DialogDescription>
            {t("advanceLeft")}: {fmtMoney(available)}
          </DialogDescription>
        </DialogHeader>
        {targets.length === 0 ? (
          <p className="rounded-lg border border-dashed p-3 text-center text-sm text-muted-foreground">
            {t(party === "customer" ? "noJobToApply" : "noBillToApply")}
          </p>
        ) : (
          <div className="grid gap-3">
            <div>
              <Label>{t("applyTo")}</Label>
              <Select value={target} onValueChange={pick}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {targets.map((x) => (
                    <SelectItem key={x.id} value={x.id}>
                      {x.label} · {t("remaining")} {fmtMoney(x.left)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>{t("applyAmount")}</Label>
                <Input type="number" min="0" step="0.01" value={amount || ""} onChange={(e) => setAmount(Number(e.target.value))} />
                {amount > targetLeft + 0.005 && <p className="mt-1 text-xs text-orange-600">{t("remaining")}: {fmtMoney(targetLeft)}</p>}
              </div>
              <div>
                <Label>{t("date")}</Label>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t("back")}</Button>
          {targets.length > 0 && <Button onClick={save}>{t("applyAdvance")}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The party's advances: what was paid, what is left, where it was applied.
 * Partners and accountants only (sales can't see advances).
 */
export function AdvancesCard({ party, partyId }: { party: AdvanceParty; partyId: string }) {
  const t = useT();
  const s = useStore((x) => x);
  const lang = useStore((x) => x.language);
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const [adding, setAdding] = useState(false);
  const [applying, setApplying] = useState(false);
  const rows = useMemo(
    () =>
      party === "customer"
        ? customerAdvances(s, partyId).map((a) => ({
            id: a.payment.id, date: a.payment.date, amount: a.payment.amount, note: a.payment.note, left: a.left, used: a.used,
            doc: a.payment.receiptNo ? `${t("receiptNo")} ${a.payment.receiptNo}` : "",
            html: () => receiptHtml(s, a.payment, (k) => t(k as TKey), lang),
            allocations: a.allocations.map((x) => ({ id: x.id, date: x.date, amount: x.amount, label: s.orders.find((o) => o.id === x.orderId)?.number ?? "—" })),
          }))
        : supplierAdvances(s, partyId).map((a) => ({
            id: a.payment.id, date: a.payment.date, amount: a.payment.amount, note: a.payment.note, left: a.left, used: a.used,
            doc: a.payment.voucherNo ? `${t("payment")} ${a.payment.voucherNo}` : "",
            html: () => (a.payment.voucherNo ? supplierVoucherHtml(s, a.payment.voucherNo, lang) : null),
            allocations: a.allocations.map((x) => {
              const pu = s.purchases.find((p) => p.id === x.purchaseId);
              return { id: x.id, date: x.date, amount: x.amount, label: pu ? [pu.invoiceNo ? `#${pu.invoiceNo}` : "", fmtDate(pu.date)].filter(Boolean).join(" · ") : "—" };
            }),
          })),
    [s, party, partyId, t, lang],
  );
  const left = r2(rows.reduce((n, r) => n + r.left, 0));

  const undo = async (id: string) => {
    if (!(await confirmDialog(t("removeAllocationConfirm")))) return;
    try {
      if (party === "customer") await removeCustomerAllocation(id);
      else await removeSupplierAllocation(id);
      toast.success(t("allocationRemoved"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("deleteAdvanceConfirm")))) return;
    try {
      if (party === "customer") await deletePayment(id);
      else await deleteSupplierPayment(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="rounded-lg border p-3" data-advances-card>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-semibold">
          <HandCoins className="h-4 w-4" /> {t("advancePayments")}
          {left > 0.005 && <span className="text-sm font-normal text-muted-foreground">· {t("advanceLeft")} {fmtMoney(left)}</span>}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {left > 0.005 && (
            <Button size="sm" variant="outline" onClick={() => setApplying(true)} data-apply-advance>
              {t("applyAdvance")}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => setAdding(true)} data-add-advance>
            <Plus className="h-4 w-4 me-1" /> {t("advancePayment")}
          </Button>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t(party === "customer" ? "advanceHint" : "supplierAdvanceHint")}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.id} className="rounded-lg border p-2.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium">
                    {fmtMoney(r.amount)}
                    <span className={`ms-2 text-xs ${r.left > 0.005 ? "text-orange-600" : "text-muted-foreground"}`}>
                      {t("advanceLeft")} {fmtMoney(r.left)}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {fmtDate(r.date)}
                    {r.note ? ` · ${r.note}` : ""}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <PaymentFilesButton target={party === "customer" ? { paymentId: r.id } : { supplierPaymentId: r.id }} />
                  {r.doc && (
                    <ViewDocButton title={r.doc} html={r.html} />
                  )}
                  {isPartner && r.allocations.length === 0 && (
                    <Button size="icon" variant="ghost" onClick={() => remove(r.id)} aria-label={t("delete")}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  )}
                </div>
              </div>
              {r.allocations.length > 0 && (
                <ul className="mt-2 space-y-1 border-t pt-2 text-xs">
                  {r.allocations.map((x) => (
                    <li key={x.id} className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        {t("advanceUsed")} {fmtMoney(x.amount)} · {x.label} · {fmtDate(x.date)}
                      </span>
                      <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={() => undo(x.id)}>
                        <Undo2 className="h-3.5 w-3.5 me-1" /> {t("cancel")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      <AdvanceDialog party={party} partyId={partyId} open={adding} onClose={() => setAdding(false)} />
      <ApplyAdvanceDialog party={party} partyId={partyId} open={applying} onClose={() => setApplying(false)} />
    </section>
  );
}
