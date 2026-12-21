import { useEffect, useMemo, useState } from "react";
import { History, MessageCircle, Printer } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { fetchPaymentLog, type PaymentLogRaw } from "@/lib/db";
import { buildPaymentLog } from "@/lib/payment-log";
import { fmtDate, fmtMoney } from "@/lib/format";
import { printReceipt } from "@/lib/print-docs";
import { printHtml, supplierVoucherHtml } from "@/lib/print-vouchers";
import { shareOf, waLink } from "@/lib/money-extras";
import { PaymentFilesPanel } from "@/components/AttachmentsPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  return `${fmtDate(d)} · ${time}`;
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
    target?.kind === "out" ? (s.supplierPayments.find((p) => p.id === target.id) ?? null) : null;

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
    const b = s.purchases.find((x) => x.id === id);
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
          const bill = s.purchases.find((b) => b.id === outPay?.purchaseId);
          const sid = bill?.supplierId ?? outPay?.supplierId;
          return s.suppliers.find((x) => x.id === sid)?.name ?? "—";
        })();

  const status = inPay
    ? inPay.status === "pending"
      ? t("paymentStatusPending")
      : inPay.status === "rejected"
        ? t("paymentStatusRejected")
        : t("pvConfirmedStatus")
    : null;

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

  const field = (label: string, value: string, wide = false) => (
    <div className={wide ? "col-span-2" : undefined}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Input readOnly tabIndex={-1} value={value} className="cursor-default focus-visible:ring-0" />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[94dvh] max-w-5xl overflow-y-auto" data-payment-view>
        <DialogHeader>
          <DialogTitle>
            {target.kind === "in" ? t("pvIn") : t("pvOut")}
            {docNo ? ` #${docNo}` : ""}
          </DialogTitle>
        </DialogHeader>
        {pay && (
          <div className="space-y-5">
            <div className="grid gap-5 md:grid-cols-2">
              {/* The form, read-only */}
              <div className="space-y-3" data-payment-form>
                <p className="text-xs text-muted-foreground">{t("pvReadOnly")}</p>
                <div className="grid grid-cols-2 gap-3">
                  {field(
                    target.kind === "in" ? t("pvReceiptNo") : t("pvVoucherNo"),
                    docNo ? String(docNo) : "—",
                  )}
                  {field(t("date"), fmtDate(pay.date))}
                  {field(target.kind === "in" ? t("customer") : t("supplier"), party)}
                  {field(
                    target.kind === "in" ? t("order") : t("pvBill"),
                    isAdvance
                      ? t("advancePayment")
                      : target.kind === "in"
                        ? orderRef(inPay?.orderId)
                        : billRef(outPay?.purchaseId),
                  )}
                  {field(t("amount"), fmtMoney(pay.amount))}
                  {field(
                    target.kind === "in" ? t("receivedIn") : t("paidFrom"),
                    accountName(pay.accountId),
                  )}
                  {status && field(t("status"), status)}
                  {inPay?.createdBy !== undefined &&
                    field(t("recordedBy"), userName(inPay?.createdBy ?? null))}
                  {field(t("notes"), pay.note || "—", true)}
                  {inPay?.status === "rejected" && inPay.rejectionReason
                    ? field(t("rejectionReasonPrompt"), inPay.rejectionReason, true)
                    : null}
                </div>
                {isAdvance && (
                  <div className="rounded-lg border p-3 text-sm" data-payment-applied>
                    <div className="mb-2 font-medium">{t("pvAppliedTo")}</div>
                    {allocs.length === 0 ? (
                      <div className="text-muted-foreground">—</div>
                    ) : (
                      <ul className="space-y-1">
                        {allocs.map((a) => (
                          <li key={a.id} className="flex justify-between gap-2">
                            <span>
                              {a.ref} ·{" "}
                              <span className="text-muted-foreground">{fmtDate(a.date)}</span>
                            </span>
                            <span className="font-medium">{fmtMoney(a.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-2 flex justify-between border-t pt-2 text-muted-foreground">
                      <span>{t("pvLeftOnAdvance")}</span>
                      <span>{fmtMoney(Math.max(0, leftOnAdvance))}</span>
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {canPrint && (
                    <Button variant="outline" size="sm" onClick={print}>
                      <Printer className="h-4 w-4 me-1" /> {t("print")}
                    </Button>
                  )}
                  {canPrint && (
                    <Button variant="outline" size="sm" onClick={wa}>
                      <MessageCircle className="h-4 w-4 me-1" /> WhatsApp
                    </Button>
                  )}
                </div>
              </div>

              {/* The log */}
              <div className="rounded-lg border bg-muted/20 p-3" data-payment-log>
                <div className="mb-3 flex items-center gap-2 font-medium">
                  <History className="h-4 w-4" /> {t("pvLog")}
                </div>
                {logError ? (
                  <p className="text-sm text-destructive">{t("pvLogFailed")}</p>
                ) : !raw ? (
                  <p className="text-sm text-muted-foreground">…</p>
                ) : events.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("pvLogEmpty")}</p>
                ) : (
                  <ol className="space-y-3 border-s ps-4">
                    {events.map((e) => (
                      <li key={e.key} className="relative text-sm">
                        <span className="absolute -start-[1.3rem] top-1.5 h-2 w-2 rounded-full bg-primary" />
                        <div>{e.text}</div>
                        <div className="text-xs text-muted-foreground">
                          {userName(e.by)}
                          {e.at ? ` · ${dateTime(e.at)}` : ""}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>

            {/* Files, under both */}
            <div data-payment-view-files>
              <div className="mb-2 font-medium">{t("paymentFiles")}</div>
              <PaymentFilesPanel
                target={
                  target.kind === "in" ? { paymentId: target.id } : { supplierPaymentId: target.id }
                }
              />
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
