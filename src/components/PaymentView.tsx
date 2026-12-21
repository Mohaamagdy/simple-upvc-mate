import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, History, MessageCircle, Printer, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { useLang, useT, type TKey } from "@/lib/i18n";
import {
  approvePayment,
  approveSupplierPayment,
  fetchPaymentLog,
  unapprovePayment,
  unapproveSupplierPayment,
  type PaymentLogRaw,
} from "@/lib/db";
import { buildPaymentLog } from "@/lib/payment-log";
import { fmtDate, fmtMoney } from "@/lib/format";
import { printReceipt } from "@/lib/print-docs";
import { printHtml, supplierVoucherHtml } from "@/lib/print-vouchers";
import { shareOf, waLink } from "@/lib/money-extras";
import { PaymentFilesStrip } from "@/components/AttachmentsPanel";
import { runApproval } from "@/components/PendingApprovals";
import { confirmDialog } from "@/lib/confirm";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Which payment the view shows: a customer collection ("in") or a supplier payment ("out"). */
export type PaymentViewRef = { kind: "in" | "out"; id: string };

const fill = (s: string, v: Record<string, string>) =>
  s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");

const dateTime = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const time = d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Cairo",
  });
  return `${fmtDate(d)} ${time}`;
};

/**
 * One payment, read-only: the fields it was recorded with, its log and its
 * files. Opens whatever the state of the job or the month (closed or not);
 * nothing here writes except adding a file, with the same rights as the
 * paperclip. Money users see the log built from the rows they already read;
 * partners also see edits and removals from the full audit log.
 */
export function PaymentViewDialog({
  target,
  onClose,
}: {
  target: PaymentViewRef | null;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const s = useStore((x) => x);
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";

  const inPay =
    target?.kind === "in"
      ? (s.payments.find((p) => p.id === target.id) ??
        s.paymentRequests.find((p) => p.id === target.id) ??
        null)
      : null;
  const outPay =
    target?.kind === "out"
      ? (s.supplierPayments.find((p) => p.id === target.id) ??
        s.pendingSupplierPayments.find((p) => p.id === target.id) ??
        null)
      : null;
  const money = profile?.role === "partner" || profile?.role === "accountant";
  const [stageBusy, setStageBusy] = useState(false);

  const [raw, setRaw] = useState<PaymentLogRaw | null>(null);
  const [logError, setLogError] = useState(false);
  useEffect(() => {
    setRaw(null);
    setLogError(false);
    if (!target) return;
    let live = true;
    fetchPaymentLog(target.kind, target.id, isPartner)
      .then((r) => live && setRaw(r))
      .catch(() => live && setLogError(true));
    return () => {
      live = false;
    };
    // Reload when the payment's files or deductions change while it is open.
  }, [
    target?.kind,
    target?.id,
    isPartner,
    s.paymentAttachments,
    s.paymentAllocations,
    s.supplierPaymentAllocations,
  ]);

  const userName = (id: string | null) =>
    id ? (s.users.find((u) => u.id === id)?.name ?? "—") : t("pvSystem");
  const accountName = (id?: string | null) =>
    id ? (s.accounts.find((a) => a.id === id)?.name ?? "—") : t("noAccount");
  const orderRef = (id: string | null | undefined) => {
    const o = s.orders.find((x) => x.id === id);
    if (!o) return "—";
    return o.status === "quotation" ? `${o.number} (${t("quoteDeposit")})` : o.number;
  };
  const billRef = (id: string | null | undefined) => {
    const b = s.purchases.find((x) => x.id === id) ?? s.pendingPurchases.find((x) => x.id === id);
    if (!b) return "—";
    return b.invoiceNo
      ? `${t("pvBill")} #${b.invoiceNo}`
      : fill(t("pvBillOf"), { date: fmtDate(b.date), total: fmtMoney(b.total) });
  };
  const ref = (kind: "in" | "out", id: unknown) =>
    kind === "in" ? orderRef(id as string) : billRef(id as string);

  const events = useMemo(
    () =>
      raw && target
        ? buildPaymentLog(raw, target.kind, {
            t: (k) => t(k),
            amount: (target.kind === "in" ? inPay?.amount : outPay?.amount) ?? 0,
            ref: (id) => ref(target.kind, id),
            accountName,
          })
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [raw, target, lang, s.orders, s.purchases, s.accounts],
  );

  if (!target) return null;
  const pay = inPay ?? outPay;
  const open = !!pay;

  const allocs =
    target.kind === "in"
      ? s.paymentAllocations
          .filter((a) => a.paymentId === target.id)
          .map((a) => ({ id: a.id, ref: orderRef(a.orderId), amount: a.amount, date: a.date }))
      : s.supplierPaymentAllocations
          .filter((a) => a.paymentId === target.id)
          .map((a) => ({ id: a.id, ref: billRef(a.purchaseId), amount: a.amount, date: a.date }));
  const isAdvance =
    target.kind === "in" ? !!inPay && !inPay.orderId : !!outPay && !outPay.purchaseId;
  const leftOnAdvance = pay ? pay.amount - allocs.reduce((x, a) => x + a.amount, 0) : 0;

  const party =
    target.kind === "in"
      ? (() => {
          const order = s.orders.find((o) => o.id === inPay?.orderId);
          const cid = order?.customerId ?? inPay?.customerId;
          return s.customers.find((c) => c.id === cid)?.name ?? "—";
        })()
      : (() => {
          const bill =
            s.purchases.find((b) => b.id === outPay?.purchaseId) ??
            s.pendingPurchases.find((b) => b.id === outPay?.purchaseId);
          const sid = bill?.supplierId ?? outPay?.supplierId;
          return s.suppliers.find((x) => x.id === sid)?.name ?? "—";
        })();

  const isPendingPay = (inPay ?? outPay)?.status === "pending";
  const status = inPay
    ? inPay.status === "pending"
      ? t("apPendingTag")
      : inPay.status === "rejected"
        ? t("paymentStatusRejected")
        : t("pvConfirmedStatus")
    : outPay
      ? outPay.status === "pending"
        ? t("apPendingTag")
        : s.twoStage
          ? t("apApprovedTag")
          : null
      : null;
  // Approve here when the payment says where the money is; a sales one is approved from its row (account first).
  const canApprove = money && isPendingPay && (!!outPay || !!inPay?.accountId);
  const canUnapprove =
    isPartner && s.twoStage && !isPendingPay && (inPay?.status === "confirmed" || !!outPay);
  const stage = async (fn: () => Promise<void>, ok: string, ask?: string) => {
    if (ask && !(await confirmDialog(ask))) return;
    setStageBusy(true);
    await runApproval(fn, ok, t);
    setStageBusy(false);
  };
  const approve = () =>
    void stage(
      () =>
        inPay ? approvePayment(inPay.id, inPay.accountId!) : approveSupplierPayment(outPay!.id),
      t("apApproved"),
    );
  const unapprove = () =>
    void stage(
      () => (inPay ? unapprovePayment(inPay.id) : unapproveSupplierPayment(outPay!.id)),
      t("apUnapproved"),
      t("apUnapprovePayConfirm"),
    );

  const docNo = inPay ? inPay.receiptNo : outPay?.voucherNo;
  const canPrint = !!docNo && (!inPay || inPay.status === "confirmed");
  const print = () => {
    if (inPay) {
      if (!printReceipt(s, inPay, (k) => t(k as TKey), lang)) toast.error(t("popupBlocked"));
    } else if (outPay?.voucherNo) {
      printHtml(supplierVoucherHtml(s, outPay.voucherNo, lang));
    }
  };
  const wa = () => {
    const sh = shareOf(
      s,
      inPay ? { doc: "receipt", id: inPay.id } : { doc: "supplier", id: outPay!.id },
      lang,
    );
    if (sh) window.open(waLink(sh.phone, sh.text), "_blank", "noopener");
  };

  const row = (label: string, value: ReactNode) => (
    <div className="flex items-baseline justify-between gap-4 border-b border-border/60 py-2.5 text-sm last:border-b-0">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-end font-semibold break-words">{value}</dd>
    </div>
  );
  // Dates and numbers stay left-to-right inside Arabic text.
  const ltr = (v: string) => <bdi dir="ltr">{v}</bdi>;

  const title = target.kind === "in" ? t("pvReceiptIn") : t("pvVoucherOut");
  const jobRef = target.kind === "in" ? orderRef(inPay?.orderId) : billRef(outPay?.purchaseId);
  const typeLine = isAdvance ? t("advancePayment") : fill(t("pvOnJob"), { ref: jobRef });
  const statusTone = isPendingPay
    ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
    : inPay?.status === "rejected"
      ? "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-200"
      : "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200";
  const amountTone = target.kind === "in" ? "text-success" : "text-destructive";

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-h-[94dvh] max-w-4xl gap-0 overflow-y-auto p-0"
        data-payment-view
      >
        {pay && (
          <>
            {/* Header: what it is, its state, who and when; print / WhatsApp */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b px-6 pb-4 pt-5 pe-12">
              <DialogHeader className="space-y-1 text-start">
                <div className="flex flex-wrap items-center gap-2.5">
                  <DialogTitle className="text-xl font-bold">
                    {title}
                    {docNo ? <> #{ltr(String(docNo))}</> : null}
                  </DialogTitle>
                  {status && (
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${statusTone}`}>
                      {status}
                    </span>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  {party} · {ltr(fmtDate(pay.date))} · {typeLine}
                </p>
              </DialogHeader>
              {(canPrint || canApprove || canUnapprove) && (
                <div className="flex flex-wrap items-center gap-2">
                  {canApprove && (
                    <Button size="sm" disabled={stageBusy} onClick={approve} data-approve-payment>
                      <Check className="me-1 h-4 w-4" /> {t("apApprove")}
                    </Button>
                  )}
                  {canUnapprove && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={stageBusy}
                      onClick={unapprove}
                      data-unapprove-payment
                    >
                      <Undo2 className="me-1 h-4 w-4" /> {t("apUnapprove")}
                    </Button>
                  )}
                  {canPrint && (
                    <Button variant="outline" size="sm" onClick={wa}>
                      <MessageCircle className="me-1 h-4 w-4" /> WhatsApp
                    </Button>
                  )}
                  {canPrint && (
                    <Button variant="outline" size="sm" onClick={print}>
                      <Printer className="me-1 h-4 w-4" /> {t("print")}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* The amount */}
            <div className="flex items-baseline gap-2.5 border-b bg-muted/40 px-6 py-4">
              <span className="text-sm text-muted-foreground">{t("amount")}</span>
              <span className={`text-3xl font-extrabold ${amountTone}`}>
                {ltr(fmtMoney(pay.amount))}
              </span>
            </div>

            <div className="grid gap-8 px-6 pb-6 pt-5 md:grid-cols-2">
              {/* Details, like the printed receipt */}
              <div className="space-y-5" data-payment-form>
                <section>
                  <h3 className="mb-1 text-sm font-semibold text-muted-foreground">
                    {t("pvDetails")}
                  </h3>
                  <dl>
                    {docNo
                      ? row(
                          target.kind === "in" ? t("pvReceiptNo") : t("pvVoucherNo"),
                          ltr(String(docNo)),
                        )
                      : null}
                    {row(t("date"), ltr(fmtDate(pay.date)))}
                    {row(target.kind === "in" ? t("customer") : t("supplier"), party)}
                    {!isAdvance && row(target.kind === "in" ? t("order") : t("pvBill"), jobRef)}
                    {row(
                      target.kind === "in" ? t("receivedIn") : t("paidFrom"),
                      accountName(pay.accountId),
                    )}
                    {(inPay ?? outPay)?.createdBy
                      ? row(t("recordedBy"), userName((inPay ?? outPay)!.createdBy ?? null))
                      : null}
                    {pay.note ? row(t("notes"), pay.note) : null}
                    {inPay?.status === "rejected" && inPay.rejectionReason
                      ? row(t("rejectionReasonPrompt"), inPay.rejectionReason)
                      : null}
                  </dl>
                </section>
                {isAdvance && (
                  <section className="rounded-lg border p-3.5" data-payment-applied>
                    <h3 className="mb-2 text-sm font-semibold text-muted-foreground">
                      {t("pvAppliedTo")}
                    </h3>
                    {allocs.length === 0 ? (
                      <p className="text-sm text-muted-foreground">—</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {allocs.map((a) => (
                          <li
                            key={a.id}
                            className="flex items-baseline justify-between gap-3 text-sm"
                          >
                            <span>
                              <span className="font-bold">{a.ref}</span>
                              <span className="text-muted-foreground">
                                {" "}
                                · {ltr(fmtDate(a.date))}
                              </span>
                            </span>
                            <span className="font-bold">{ltr(fmtMoney(a.amount))}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-2.5 flex justify-between border-t pt-2 text-sm text-muted-foreground">
                      <span>{t("pvLeftOnAdvance")}</span>
                      <span>{ltr(fmtMoney(Math.max(0, leftOnAdvance)))}</span>
                    </div>
                  </section>
                )}
              </div>

              {/* Log, then files */}
              <div className="space-y-5">
                <section data-payment-log>
                  <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
                    <History className="h-4 w-4" /> {t("pvLog")}
                  </h3>
                  {logError ? (
                    <p className="text-sm text-destructive">{t("pvLogFailed")}</p>
                  ) : !raw ? (
                    <p className="text-sm text-muted-foreground">{t("loading")}</p>
                  ) : events.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("pvLogEmpty")}</p>
                  ) : (
                    <ol>
                      {events.map((e, i) => (
                        <li key={e.key} className="flex gap-3">
                          <div className="flex flex-col items-center pt-1.5">
                            <span className="h-2 w-2 shrink-0 rounded-full bg-primary" />
                            {i < events.length - 1 && (
                              <span className="mt-1 w-px flex-1 bg-border" />
                            )}
                          </div>
                          <div className={i < events.length - 1 ? "pb-4" : ""}>
                            <div className="text-sm font-semibold">{e.text}</div>
                            <div className="text-xs text-muted-foreground">
                              {e.by
                                ? userName(e.by)
                                : e.key === "created" || e.key === "reviewed"
                                  ? "—"
                                  : t("pvAuto")}
                              {e.at ? <> · {ltr(dateTime(e.at))}</> : null}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
                <section className="border-t pt-4">
                  <PaymentFilesStrip
                    target={
                      target.kind === "in"
                        ? { paymentId: target.id }
                        : { supplierPaymentId: target.id }
                    }
                  />
                </section>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
