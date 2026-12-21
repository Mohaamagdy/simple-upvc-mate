import { useMemo } from "react";
import { useStore } from "@/lib/store";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { fmtDate, fmtMoney } from "@/lib/format";
import { receiptHtml } from "@/lib/print-docs";
import { supplierVoucherHtml } from "@/lib/print-vouchers";
import { ViewDocButton } from "@/components/DocViewer";

/**
 * Every receipt of a customer (on his jobs, deposits on quotations, advances)
 * or every payment voucher of a supplier, newest first, each opened read-only.
 * Shown whatever the job's or the month's state: closed ones too.
 */
export function PartyReceipts({ party, partyId }: { party: "customer" | "supplier"; partyId: string }) {
  const t = useT();
  const lang = useLang();
  const s = useStore((x) => x);
  const tt = (k: string) => t(k as TKey);

  const rows = useMemo(() => {
    if (party === "customer") {
      const jobs = new Map(s.orders.filter((o) => o.customerId === partyId).map((o) => [o.id, o]));
      return s.payments
        .filter((p) => p.receiptNo != null && (p.orderId ? jobs.has(p.orderId) : p.customerId === partyId))
        .map((p) => {
          const job = p.orderId ? jobs.get(p.orderId) : undefined;
          return {
            key: p.id,
            date: p.date,
            no: p.receiptNo!,
            title: `${t("receiptNo")} ${p.receiptNo}`,
            what: job ? (job.status === "quotation" ? `${t("quoteDeposit")} ${job.number}` : job.number) : t("advancePayment"),
            amount: p.amount,
            html: () => receiptHtml(s, p, tt, lang),
          };
        })
        .sort((a, b) => (a.date === b.date ? b.no - a.no : a.date < b.date ? 1 : -1));
    }
    const bills = new Set(s.purchases.filter((b) => b.supplierId === partyId).map((b) => b.id));
    const byVoucher = new Map<number, { date: string; amount: number }>();
    for (const p of s.supplierPayments) {
      if (p.voucherNo == null) continue;
      if (!(p.purchaseId ? bills.has(p.purchaseId) : p.supplierId === partyId)) continue;
      const v = byVoucher.get(p.voucherNo) ?? { date: p.date, amount: 0 };
      v.amount += p.amount;
      byVoucher.set(p.voucherNo, v);
    }
    return [...byVoucher.entries()]
      .map(([no, v]) => ({
        key: `v-${no}`,
        date: v.date,
        no,
        title: `${t("payment")} ${no}`,
        what: "",
        amount: Math.round(v.amount * 100) / 100,
        html: () => supplierVoucherHtml(s, no, lang),
      }))
      .sort((a, b) => (a.date === b.date ? b.no - a.no : a.date < b.date ? 1 : -1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, party, partyId, lang]);

  return (
    <section className="rounded-lg border p-3" data-party-receipts={party}>
      <h3 className="mb-2 font-semibold">{t(party === "customer" ? "receiptsTitle" : "supplierVouchersTitle")}</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("noReceiptsYet")}</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((r) => (
            <li key={r.key} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
              <div className="min-w-0">
                <div className="font-medium">{fmtMoney(r.amount)}</div>
                <div className="text-xs text-muted-foreground">
                  {fmtDate(r.date)} · {r.title}
                  {r.what ? ` · ${r.what}` : ""}
                </div>
              </div>
              <ViewDocButton title={r.title} html={r.html} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
