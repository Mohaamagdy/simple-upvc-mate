import type { AppState, Customer } from "./types";
import { cairoDay } from "./format";

export type CustomerSort = "move" | "balance" | "name";

/**
 * When something last happened on each customer: a quotation, a contract (and each
 * step of it), or a payment. By the day it happened, not the day it was typed in:
 * an old payment entered today does not lift its customer to the top. Within one
 * day, the last one recorded wins. A customer with nothing yet counts from the
 * day they were added, so a new one lands first.
 * The value is only for comparing: "day stamp", bigger is newer.
 */
export function lastMoves(s: Pick<AppState, "customers" | "orders" | "payments">): Map<string, string> {
  const last = new Map<string, string>();
  const put = (id: string | null | undefined, day: string, at: string) => {
    if (!id) return;
    const v = `${day} ${at}`;
    if (v > (last.get(id) ?? "")) last.set(id, v);
  };
  // The document's own day; a date typed in the future counts as the day it was recorded.
  const dayOf = (date: string, recorded?: string) => {
    const d = date.slice(0, 10);
    const r = recorded ? cairoDay(recorded) : "";
    return r && r < d ? r : d;
  };
  const owner = new Map<string, string>();
  for (const o of s.orders) {
    owner.set(o.id, o.customerId);
    put(o.customerId, dayOf(o.date, o.createdAt), o.createdAt);
    const made = Date.parse(o.createdAt);
    for (const h of o.statusHistory) {
      // The line written with the order itself is not a step of its own.
      if (Math.abs(Date.parse(h.at) - made) >= 60_000) put(o.customerId, cairoDay(h.at), h.at);
    }
  }
  for (const p of s.payments) {
    put(p.orderId ? owner.get(p.orderId) : p.customerId, dayOf(p.date, p.createdAt), p.createdAt ?? "");
  }
  for (const c of s.customers) if (!last.has(c.id)) put(c.id, cairoDay(c.createdAt), c.createdAt);
  return last;
}

const collator = new Intl.Collator("ar", { numeric: true, sensitivity: "base" });

/** The cards in the chosen order. Equal balances fall back to the last movement, equal movements to the newer customer. */
export function sortCustomers(
  list: Customer[],
  by: CustomerSort,
  moves: Map<string, string>,
  balanceOf: (id: string) => number,
): Customer[] {
  const byMove = (a: Customer, b: Customer) => {
    const ma = moves.get(a.id) ?? "";
    const mb = moves.get(b.id) ?? "";
    return ma !== mb ? (ma < mb ? 1 : -1) : (b.customerNo ?? 0) - (a.customerNo ?? 0);
  };
  return [...list].sort((a, b) => {
    if (by === "name") return collator.compare(a.name.trim(), b.name.trim()) || byMove(a, b);
    if (by === "balance") return balanceOf(b.id) - balanceOf(a.id) || byMove(a, b);
    return byMove(a, b);
  });
}
