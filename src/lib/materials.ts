import type { AppState, InventoryItem, MaterialReservation } from "./types";
import { fmtQty } from "./stock";

/**
 * Stock set aside per job (0037). "Free" stock is what is on the shelf minus
 * what other jobs hold, so two jobs never count the same pieces.
 */

export const heldBy = (s: Pick<AppState, "materialReservations">, itemId: string, exceptOrder?: string | null) =>
  s.materialReservations
    .filter((r) => r.itemId === itemId && r.orderId !== exceptOrder)
    .reduce((a, r) => a + r.reserved, 0);

export const freeStock = (s: Pick<AppState, "inventory" | "materialReservations">, itemId: string, exceptOrder?: string | null) => {
  const item = s.inventory.find((i) => i.id === itemId);
  return item ? item.quantity - heldBy(s, itemId, exceptOrder) : 0;
};

/** What one line of a job's list would reserve now. */
export function linePlan(s: AppState, orderId: string | null, itemId: string, qty: number) {
  const item = s.inventory.find((i) => i.id === itemId);
  const onHand = item?.quantity ?? 0;
  const heldOthers = heldBy(s, itemId, orderId);
  const free = Math.max(0, onHand - heldOthers);
  const reserve = Math.min(qty, free);
  return { onHand, heldOthers, free, reserve, short: Math.max(0, qty - reserve) };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** The supplier we last bought this item from (for the suggested order). */
export function lastSupplierOf(s: Pick<AppState, "purchases">, itemId: string): string | null {
  let best: { date: string; supplierId: string } | null = null;
  for (const p of s.purchases) {
    if (!p.items.some((it) => it.itemId === itemId)) continue;
    if (!best || p.date > best.date) best = { date: p.date, supplierId: p.supplierId };
  }
  return best?.supplierId ?? null;
}

export interface ShortRow {
  item: InventoryItem;
  /** Short on jobs' reservations (requested − reserved). */
  shortForJobs: number;
  /** Free on the shelf now (could go to a waiting job). */
  free: number;
  /** Below the minimum after the jobs are served. */
  belowMin: number;
  toBuy: number;
  waiting: { orderId: string; short: number }[];
  supplierId: string | null;
}

/** What to buy: shortages of jobs, plus topping up to the minimum stock. */
export function shortages(s: AppState): ShortRow[] {
  const rows: ShortRow[] = [];
  for (const item of s.inventory) {
    const waiting = s.materialReservations
      .filter((r) => r.itemId === item.id && r.requested - r.reserved > 0.0005)
      .map((r) => ({ orderId: r.orderId, short: round3(r.requested - r.reserved) }));
    const shortForJobs = round3(waiting.reduce((a, w) => a + w.short, 0));
    const free = Math.max(0, round3(freeStock(s, item.id)));
    const afterJobs = free - shortForJobs;
    const belowMin = item.minStock > 0 ? Math.max(0, round3(item.minStock - Math.max(0, afterJobs))) : 0;
    const toBuy = round3(Math.max(0, shortForJobs - free) + belowMin);
    if (toBuy <= 0 && !waiting.length) continue;
    rows.push({ item, shortForJobs, free, belowMin, toBuy, waiting, supplierId: lastSupplierOf(s, item.id) });
  }
  return rows.sort((a, b) => b.toBuy - a.toBuy);
}

/** Jobs waiting for an item that now has free stock: the user decides who gets it. */
export function waitingWithStock(s: AppState): { reservation: MaterialReservation; free: number }[] {
  return s.materialReservations
    .filter((r) => r.requested - r.reserved > 0.0005)
    .map((r) => ({ reservation: r, free: Math.max(0, round3(freeStock(s, r.itemId))) }))
    .filter((x) => x.free > 0.0005)
    .sort((a, b) => (a.reservation.createdAt < b.reservation.createdAt ? -1 : 1));
}

/** The order to send a supplier, ready to paste in WhatsApp. */
export function orderText(s: AppState, rows: ShortRow[], supplierName: string) {
  // With the unit (and metres for bars), so the supplier reads "20 عود (120 م)".
  const lines = rows.filter((r) => r.toBuy > 0).map((r) => `- ${r.item.name}: ${fmtQty(r.item, r.toBuy)}`);
  return [`طلبية${supplierName ? ` ${supplierName}` : ""}:`, ...lines, "", s.company.name].join("\n").trim();
}

/** Totals reserved/available per item, for the inventory page. */
export function reservedOf(s: Pick<AppState, "materialReservations">, itemId: string) {
  return heldBy(s, itemId, null);
}
