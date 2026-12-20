import type { AppState, Payment, PaymentAllocation, SupplierPayment, SupplierPaymentAllocation } from "./types";

/**
 * Advance payments (0072). A customer pays before there is a job, or we pay a
 * supplier before his invoice. The payment sits on the party with no job /
 * invoice; allocations apply all or part of it later. The cash moved once, on
 * the payment's date, so only the payment ever touches the treasury.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface CustomerAdvance {
  payment: Payment;
  allocations: PaymentAllocation[];
  used: number;
  left: number;
}

export interface SupplierAdvance {
  payment: SupplierPayment;
  allocations: SupplierPaymentAllocation[];
  used: number;
  left: number;
}

/** A customer's advances, oldest first, with what is left of each. */
export function customerAdvances(s: AppState, customerId: string): CustomerAdvance[] {
  const allocs = s.paymentAllocations ?? [];
  return s.payments
    .filter((p) => !p.orderId && p.customerId === customerId)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((payment) => {
      const allocations = allocs.filter((a) => a.paymentId === payment.id);
      const used = r2(allocations.reduce((n, a) => n + a.amount, 0));
      return { payment, allocations, used, left: r2(payment.amount - used) };
    });
}

export function customerAdvanceLeft(s: AppState, customerId: string): number {
  return r2(customerAdvances(s, customerId).reduce((n, a) => n + a.left, 0));
}

export function supplierAdvances(s: AppState, supplierId: string): SupplierAdvance[] {
  const allocs = s.supplierPaymentAllocations ?? [];
  return s.supplierPayments
    .filter((p) => !p.purchaseId && p.supplierId === supplierId)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((payment) => {
      const allocations = allocs.filter((a) => a.paymentId === payment.id);
      const used = r2(allocations.reduce((n, a) => n + a.amount, 0));
      return { payment, allocations, used, left: r2(payment.amount - used) };
    });
}

export function supplierAdvanceLeft(s: AppState, supplierId: string): number {
  return r2(supplierAdvances(s, supplierId).reduce((n, a) => n + a.left, 0));
}

/** Whose money a customer payment is: the advance's customer, or the job's. */
export function paymentCustomerId(s: AppState, p: Payment): string | null {
  if (p.customerId) return p.customerId;
  return s.orders.find((o) => o.id === p.orderId)?.customerId ?? null;
}

export function supplierPaymentSupplierId(s: AppState, p: SupplierPayment): string | null {
  if (p.supplierId) return p.supplierId;
  return s.purchases.find((x) => x.id === p.purchaseId)?.supplierId ?? null;
}

/**
 * Spread an amount over a party's advances, oldest first. Returns the parts
 * to save; their sum is min(amount, what is left of all advances).
 */
export function spreadOverAdvances<T extends { payment: { id: string }; left: number }>(
  advances: T[],
  amount: number,
): { paymentId: string; amount: number }[] {
  const parts: { paymentId: string; amount: number }[] = [];
  let rest = r2(amount);
  for (const a of advances) {
    if (rest <= 0) break;
    const take = r2(Math.min(a.left, rest));
    if (take <= 0) continue;
    parts.push({ paymentId: a.payment.id, amount: take });
    rest = r2(rest - take);
  }
  return parts;
}
