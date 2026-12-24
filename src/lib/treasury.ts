import type { AppState } from "./types";
import { cairoDay } from "./format";
import { payrollNet } from "./advances";

/**
 * Treasury maths (Phase 1).
 *
 * Everything here is PURE: give it the app state, get back balances and a
 * single unified ledger of every money movement in the business. No queries,
 * no side effects — so the same numbers can be reused by reports later.
 */

export type LedgerKind =
  | "payment" // customer paid us
  | "supplier_payment" // we paid a supplier
  | "expense"
  | "salary"
  | "transfer_in"
  | "transfer_out"
  | "transfer_fee"
  | "capital_in" // partner put money in
  | "drawing" // partner took money out
  | "count_adjustment" // a cash count found more or less than recorded
  | "advance" // advance handed to an employee
  | "advance_repayment" // employee paid an advance back in cash
  | "asset_purchase" // a machine / vehicle bought (or its down payment)
  | "asset_sale" // an asset sold
  | "other_income"; // scrap sold, or other money in that is not a sale (0056)

export interface LedgerEntry {
  id: string;
  date: string;
  kind: LedgerKind;
  direction: "in" | "out";
  amount: number;
  /** Null means the movement was never tagged with an account. */
  accountId: string | null;
  label: string;
  note: string;
}

export interface AccountBalance {
  accountId: string;
  opening: number;
  in: number;
  out: number;
  balance: number;
}

const byId = <T extends { id: string }>(list: T[]) =>
  new Map(list.map((x) => [x.id, x]));

/** Every money movement in the business, newest first. */
export function buildLedger(s: AppState): LedgerEntry[] {
  const customers = byId(s.customers);
  const suppliers = byId(s.suppliers);
  const orders = byId(s.orders);
  const purchases = byId(s.purchases);
  const employees = byId(s.employees);
  const entries: LedgerEntry[] = [];

  for (const p of s.payments) {
    const order = p.orderId ? orders.get(p.orderId) : undefined;
    const customer = customers.get(order?.customerId ?? p.customerId ?? "");
    entries.push({
      id: `pay-${p.id}`,
      date: p.date,
      kind: "payment",
      direction: "in",
      amount: p.amount,
      accountId: p.accountId ?? null,
      label: `${customer?.name ?? "—"}${order ? ` · ${order.number}` : !p.orderId ? " · مقدم" : ""}`,
      note: p.note,
    });
  }

  for (const sp of s.supplierPayments) {
    const purchase = sp.purchaseId ? purchases.get(sp.purchaseId) : undefined;
    const supplier = suppliers.get(purchase?.supplierId ?? sp.supplierId ?? "");
    entries.push({
      id: `spay-${sp.id}`,
      date: sp.date,
      kind: "supplier_payment",
      direction: "out",
      amount: sp.amount,
      accountId: sp.accountId ?? null,
      label: `${supplier?.name ?? "—"}${!sp.purchaseId ? " · مقدم" : ""}`,
      note: sp.note,
    });
  }

  for (const e of s.expenses) {
    entries.push({
      id: `exp-${e.id}`,
      date: e.date,
      kind: "expense",
      direction: "out",
      amount: e.amount,
      accountId: e.accountId ?? null,
      label: e.category,
      note: e.description,
    });
  }

  // Other income (0056): scrap sold by the ton, windows made for others (0078), or other.
  for (const x of s.otherIncome ?? []) {
    entries.push({
      id: `oinc-${x.id}`,
      date: x.date,
      kind: "other_income",
      direction: "in",
      amount: x.amount,
      accountId: x.accountId,
      label: x.tons ? `${x.tons} t` : x.area ? `${x.area} m²` : "—",
      note: x.note,
    });
  }

  // Salaries only move money once they are actually paid.
  for (const r of s.payroll) {
    if (!r.paidAt) continue;
    // The advance installment stays with us — only the rest is handed over.
    const net = payrollNet(r);
    if (net <= 0) continue;
    entries.push({
      id: `sal-${r.id}`,
      date: cairoDay(r.paidAt),
      kind: "salary",
      direction: "out",
      amount: net,
      accountId: r.accountId ?? null,
      label: employees.get(r.employeeId)?.name ?? "—",
      note: r.month,
    });
  }

  for (const tr of s.transfers) {
    entries.push({
      id: `trf-out-${tr.id}`,
      date: tr.date,
      kind: "transfer_out",
      direction: "out",
      amount: tr.amount,
      accountId: tr.fromAccountId,
      label: accountName(s, tr.toAccountId),
      note: tr.note,
    });
    entries.push({
      id: `trf-in-${tr.id}`,
      date: tr.date,
      kind: "transfer_in",
      direction: "in",
      amount: tr.amount,
      accountId: tr.toAccountId,
      label: accountName(s, tr.fromAccountId),
      note: tr.note,
    });
    if (tr.fee > 0) {
      entries.push({
        id: `trf-fee-${tr.id}`,
        date: tr.date,
        kind: "transfer_fee",
        direction: "out",
        amount: tr.fee,
        accountId: tr.fromAccountId,
        label: accountName(s, tr.toAccountId),
        note: tr.note,
      });
    }
  }

  for (const c of s.capitalMovements) {
    entries.push({
      id: `cap-${c.id}`,
      date: c.date,
      kind: c.direction === "in" ? "capital_in" : "drawing",
      direction: c.direction,
      amount: c.amount,
      accountId: c.accountId,
      label: c.partnerName || "—",
      note: c.note,
    });
  }

  // Advances: money out to the employee (an opening balance moved nothing).
  const advanceNo = new Map(s.advances.map((a) => [a.id, a]));
  for (const a of s.advances) {
    if (a.isOpening || !a.accountId) continue;
    entries.push({
      id: `adv-${a.id}`,
      date: a.date,
      kind: "advance",
      direction: "out",
      amount: a.amount,
      accountId: a.accountId,
      label: `${employees.get(a.employeeId)?.name ?? "—"} · #${a.advanceNo}`,
      note: a.reason,
    });
  }
  for (const r of s.advanceRepayments) {
    const a = advanceNo.get(r.advanceId);
    entries.push({
      id: `advp-${r.id}`,
      date: r.date,
      kind: "advance_repayment",
      direction: "in",
      amount: r.amount,
      accountId: r.accountId,
      label: `${a ? (employees.get(a.employeeId)?.name ?? "—") : "—"}${a ? ` · #${a.advanceNo}` : ""}`,
      note: r.note,
    });
  }

  // Fixed assets (0050): paid in full, or the down payment; a sale brings money in.
  for (const a of s.fixedAssets ?? []) {
    const out = a.funding === "account" ? a.cost : a.funding === "installment" ? a.downPayment : 0;
    if (out > 0) {
      entries.push({
        id: `asset-${a.id}`,
        date: a.purchaseDate,
        kind: "asset_purchase",
        direction: "out",
        amount: out,
        accountId: a.accountId,
        label: a.name,
        note: a.notes,
      });
    }
    if (a.disposedAt && (a.disposalAmount ?? 0) > 0) {
      entries.push({
        id: `asset-sale-${a.id}`,
        date: a.disposedAt,
        kind: "asset_sale",
        direction: "in",
        amount: a.disposalAmount ?? 0,
        accountId: a.disposalAccountId,
        label: a.name,
        note: a.notes,
      });
    }
  }

  // A count makes the account agree with what was physically there: the
  // difference becomes a movement of its own (shortage = out, surplus = in).
  for (const c of s.cashCounts) {
    const diff = c.counted - c.systemBalance;
    if (Math.abs(diff) < 0.005) continue;
    entries.push({
      id: `cnt-${c.id}`,
      date: c.date,
      kind: "count_adjustment",
      direction: diff > 0 ? "in" : "out",
      amount: Math.abs(diff),
      accountId: c.accountId,
      label: "",
      note: c.note,
    });
  }

  return entries.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export function accountName(s: AppState, id: string | null): string {
  if (!id) return "";
  return s.accounts.find((a) => a.id === id)?.name ?? "—";
}

/** Opening balance + everything in − everything out, per account. */
export function accountBalances(
  s: AppState,
  ledger = buildLedger(s),
): Map<string, AccountBalance> {
  const result = new Map<string, AccountBalance>();
  for (const a of s.accounts) {
    result.set(a.id, {
      accountId: a.id,
      opening: a.openingBalance,
      in: 0,
      out: 0,
      balance: a.openingBalance,
    });
  }
  for (const e of ledger) {
    if (!e.accountId) continue;
    const row = result.get(e.accountId);
    if (!row) continue;
    if (e.direction === "in") {
      row.in += e.amount;
      row.balance += e.amount;
    } else {
      row.out += e.amount;
      row.balance -= e.amount;
    }
  }
  return result;
}

/** Total money the business is holding right now, across all active accounts. */
export function totalPosition(
  s: AppState,
  balances = accountBalances(s),
): number {
  let total = 0;
  for (const a of s.accounts) {
    if (!a.active) continue;
    total += balances.get(a.id)?.balance ?? 0;
  }
  return total;
}

export interface StatementLine extends LedgerEntry {
  /** Balance right after this movement. */
  running: number;
}

export interface AccountStatement {
  opening: number;
  lines: StatementLine[];
  totalIn: number;
  totalOut: number;
  closing: number;
}

/**
 * Bank-style statement for one account between two days (inclusive,
 * yyyy-mm-dd). Opening = the account's starting balance plus everything that
 * moved before `fromISO`; lines run oldest-first with a running balance.
 */
export function accountStatement(
  s: AppState,
  accountId: string,
  fromISO: string,
  toISO: string,
  ledger = buildLedger(s),
): AccountStatement {
  const acc = s.accounts.find((a) => a.id === accountId);
  let opening = acc?.openingBalance ?? 0;
  const inRange: LedgerEntry[] = [];
  for (const e of ledger) {
    if (e.accountId !== accountId) continue;
    const d = e.date.slice(0, 10);
    if (d < fromISO) opening += e.direction === "in" ? e.amount : -e.amount;
    else if (d <= toISO) inRange.push(e);
  }
  // Oldest first; same-day movements keep a stable order (money in before out).
  inRange.sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.direction === b.direction ? 0 : a.direction === "in" ? -1 : 1,
  );
  let running = opening;
  let totalIn = 0;
  let totalOut = 0;
  const lines = inRange.map((e) => {
    if (e.direction === "in") {
      running += e.amount;
      totalIn += e.amount;
    } else {
      running -= e.amount;
      totalOut += e.amount;
    }
    return { ...e, running };
  });
  return { opening, lines, totalIn, totalOut, closing: running };
}

/** Movements that were never tagged with an account — the honesty check. */
export function unassigned(ledger: LedgerEntry[]): LedgerEntry[] {
  return ledger.filter((e) => e.accountId === null);
}

/** Money in / money out over a date window (inclusive, ISO yyyy-mm-dd). */
export function flow(
  ledger: LedgerEntry[],
  fromISO: string,
): { in: number; out: number } {
  let inSum = 0;
  let outSum = 0;
  for (const e of ledger) {
    if (e.date < fromISO) continue;
    // Transfers move money between our own pots, and count adjustments are
    // corrections, not business — neither is real money in or out.
    if (e.kind === "transfer_in" || e.kind === "transfer_out" || e.kind === "count_adjustment") continue;
    if (e.direction === "in") inSum += e.amount;
    else outSum += e.amount;
  }
  return { in: inSum, out: outSum };
}
