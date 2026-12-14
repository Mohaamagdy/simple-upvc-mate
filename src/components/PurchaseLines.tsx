import { useMemo, useState } from "react";
import { Link2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { linkPurchaseLine } from "@/lib/db";
import { fmtDate, fmtMoney } from "@/lib/format";
import { pendingJobLines, pendingLinesFor, type PendingJobLine } from "@/lib/finance";
import type { Customer, Order, Purchase, PurchaseItem } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui-bits";

const BILL_GRID = "md:grid-cols-[2.75rem_minmax(12rem,1fr)_12rem_6rem_8rem_9rem]";

/** Jobs a cost can go on: everything not cancelled or rejected, newest first. */
export function jobChoices(orders: Order[], customers: Customer[]) {
  return orders
    .filter((o) => o.status !== "cancelled" && o.status !== "rejected")
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map((o) => ({
      id: o.id,
      label: `${o.number} — ${customers.find((c) => c.id === o.customerId)?.name ?? ""}`,
    }));
}

/** Where one bill line went, in words. */
export function useLineDestination() {
  const t = useT();
  const inventory = useStore((s) => s.inventory);
  const orders = useStore((s) => s.orders);
  const customers = useStore((s) => s.customers);
  return (it: PurchaseItem) => {
    if (it.itemId) return `${t("destStock")}: ${inventory.find((i) => i.id === it.itemId)?.name ?? "—"}`;
    if (it.orderId) {
      const o = orders.find((x) => x.id === it.orderId);
      return `${t("destJob")}: ${o?.number ?? "—"} — ${customers.find((c) => c.id === o?.customerId)?.name ?? ""}`;
    }
    if ((it.jobNote ?? "").trim()) return `${t("destPendingJob")}: ${it.jobNote}`;
    if ((it.expenseCategory ?? "").trim()) return `${t("destOverhead")}: ${it.expenseCategory}`;
    return "—";
  };
}

/** Pick an order and move a waiting cost line onto it. */
export function LinkLine({ lineId, orderId }: { lineId: string; orderId?: string }) {
  const t = useT();
  const orders = useStore((s) => s.orders);
  const customers = useStore((s) => s.customers);
  const choices = useMemo(() => jobChoices(orders, customers), [orders, customers]);
  const [target, setTarget] = useState(orderId ?? "");
  const [busy, setBusy] = useState(false);

  const link = async () => {
    if (!target || !lineId) return;
    setBusy(true);
    try {
      await linkPurchaseLine(lineId, target);
      toast.success(t("costLinked"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-1">
      {!orderId && (
        <select
          className="h-8 min-w-0 max-w-[12rem] rounded-md border border-input bg-background px-2 text-xs"
          value={target}
          data-link-order={lineId}
          onChange={(e) => setTarget(e.target.value)}
        >
          <option value="">{t("chooseJob")}</option>
          {choices.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      )}
      <Button size="sm" variant="outline" disabled={!target || busy} data-link-line={lineId} onClick={link}>
        <Link2 className="me-1 h-3.5 w-3.5" /> {orderId ? t("linkToThisJob") : t("link")}
      </Button>
    </div>
  );
}

/** The lines of one bill and where each went; a waiting line can be linked here. */
export function PurchaseLines({ purchase }: { purchase: Purchase }) {
  const t = useT();
  const dest = useLineDestination();
  const inventory = useStore((s) => s.inventory);
  const itemName = (id: string) => inventory.find((i) => i.id === id)?.name;
  if (purchase.items.length === 0) return null;
  const sub = purchase.items.reduce((a, it) => a + it.quantity * it.price, 0);
  const adjusted = (purchase.discount ?? 0) > 0 || (purchase.vat ?? 0) > 0;
  const cell = "md:border-s md:border-border md:px-3 md:py-3 md:first:border-s-0";
  return (
    <Section title={t("invoiceLines")} flush data-purchase-lines>
      <div className={`hidden border-b bg-muted text-xs font-semibold text-muted-foreground md:grid ${BILL_GRID}`}>
        {["#", t("itemCol"), t("chargeTo"), t("quantity"), t("price"), t("lineTotal")].map((h, i) => (
          <span key={i} className={`${cell} !py-2.5 ${i === 0 ? "text-center" : ""}`}>
            {h}
          </span>
        ))}
      </div>
      <ul className="divide-y max-md:space-y-2 max-md:divide-y-0 max-md:p-2">
        {purchase.items.map((it, i) => {
          const pending = !it.itemId && !it.orderId && !!(it.jobNote ?? "").trim();
          return (
            <li
              key={it.id ?? i}
              className={`text-sm max-md:rounded-lg max-md:border max-md:p-3 ${pending ? "bg-warning/5" : "md:even:bg-muted/25"}`}
              data-bill-line={it.id ?? i}
            >
              <div className={`grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 md:gap-0 ${BILL_GRID}`}>
                <span className={`${cell} hidden text-center font-semibold text-muted-foreground md:block`}>{i + 1}</span>
                <span className={`${cell} font-medium`}>{it.itemId ? (itemName(it.itemId) ?? "—") : it.description || dest(it)}</span>
                <span className={`${cell} text-xs max-md:col-start-1 max-md:row-start-2 md:text-sm ${pending ? "text-warning" : "text-muted-foreground"}`}>
                  {it.itemId ? t("destStock") : dest(it)}
                </span>
                <span className={`${cell} tabular-nums max-md:hidden`}>{it.quantity}</span>
                <span className={`${cell} tabular-nums max-md:hidden`}>{fmtMoney(it.price)}</span>
                <span className={`${cell} text-end font-semibold tabular-nums max-md:col-start-2 max-md:row-start-1 md:text-start`}>
                  {fmtMoney(it.quantity * it.price)}
                  {it.quantity !== 1 && (
                    <span className="block text-xs font-normal text-muted-foreground md:hidden">
                      {it.quantity} × {fmtMoney(it.price)}
                    </span>
                  )}
                </span>
              </div>
              {pending && it.id && (
                <div className="mt-2 md:mt-0 md:border-t md:border-dashed md:px-3 md:py-2 md:ps-14">
                  <LinkLine lineId={it.id} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {/* Like the foot of a printed invoice. */}
      <div className="flex justify-end rounded-b-lg border-t bg-muted/20 p-4">
        <div className="w-full max-w-sm divide-y text-sm [&>*]:py-2" data-bill-adjust={adjusted ? "" : undefined}>
          <div className="flex justify-between">
            <span>{t("subtotal")}</span>
            <span className="tabular-nums">{fmtMoney(sub)}</span>
          </div>
          {(purchase.discount ?? 0) > 0 && (
            <div className="flex justify-between">
              <span>{t("discount")}</span>
              <span className="tabular-nums">− {fmtMoney(purchase.discount ?? 0)}</span>
            </div>
          )}
          {(purchase.vat ?? 0) > 0 && (
            <div className="flex justify-between">
              <span>{t("taxInvoice")}</span>
              <span className="tabular-nums">+ {fmtMoney(purchase.vat ?? 0)}</span>
            </div>
          )}
          <div className="flex justify-between !border-t-2 !border-foreground/20 text-lg font-bold">
            <span>{t("total")}</span>
            <span className="tabular-nums" data-bill-lines-total>
              {fmtMoney(purchase.total)}
            </span>
          </div>
        </div>
      </div>
    </Section>
  );
}

/**
 * «تكاليف مستنية ربط»: bill lines for jobs not registered yet. They already
 * count as job cost in the profit; linking puts them on their order.
 */
export function PendingCosts({ lines: given }: { lines?: PendingJobLine[] }) {
  const t = useT();
  const purchases = useStore((s) => s.purchases);
  const suppliers = useStore((s) => s.suppliers);
  const lines = useMemo(() => given ?? pendingJobLines({ purchases }), [given, purchases]);
  if (lines.length === 0) return null;
  const total = lines.reduce((a, l) => a + l.cost, 0);
  return (
    <div className="card-surface mb-4 border-warning/40 p-4" data-pending-costs>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t("pendingCosts")}</h2>
        <span className="text-sm font-semibold" data-pending-total>
          {fmtMoney(total)}
        </span>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">{t("pendingCostsHint")}</p>
      <ul className="space-y-2">
        {lines.map((l) => (
          <li key={l.lineId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-sm" data-pending-line={l.jobNote}>
            <div className="min-w-0">
              <div className="font-medium">{l.jobNote}</div>
              <div className="text-xs text-muted-foreground">
                {fmtDate(l.date)} · {suppliers.find((x) => x.id === l.supplierId)?.name ?? "—"} · {l.description}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-semibold">{fmtMoney(l.cost)}</span>
              <LinkLine lineId={l.lineId} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** On an order: waiting costs whose text mentions its customer, one click to link each. */
export function PendingForOrder({ orderId, customerName }: { orderId: string; customerName: string }) {
  const t = useT();
  const purchases = useStore((s) => s.purchases);
  const suppliers = useStore((s) => s.suppliers);
  const lines = useMemo(() => pendingLinesFor({ purchases }, customerName), [purchases, customerName]);
  if (lines.length === 0) return null;
  return (
    <div className="mb-3 rounded-lg border border-warning/50 bg-warning/5 p-3 text-sm" data-pending-for-order>
      <div className="mb-2 font-medium">{t("pendingCostsForCustomer")}</div>
      <ul className="space-y-2">
        {lines.map((l) => (
          <li key={l.lineId} className="flex flex-wrap items-center justify-between gap-2" data-pending-line={l.jobNote}>
            <div className="min-w-0">
              <div>
                {l.jobNote} · <span className="font-semibold">{fmtMoney(l.cost)}</span>
              </div>
              <div className="text-xs text-muted-foreground">
                {fmtDate(l.date)} · {suppliers.find((x) => x.id === l.supplierId)?.name ?? "—"} · {l.description}
              </div>
            </div>
            <LinkLine lineId={l.lineId} orderId={orderId} />
          </li>
        ))}
      </ul>
    </div>
  );
}
