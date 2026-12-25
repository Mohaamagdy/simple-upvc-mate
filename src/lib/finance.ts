import type { AppState, Expense, Order, Purchase, Stocktake } from "./types";
import { accountBalances, buildLedger, totalPosition } from "./treasury";
import { outstandingAdvances, payrollNet } from "./advances";
import { assetObligationIds, assetsInPeriod, assetsPosition } from "./fixed-assets";
import { expectedCost } from "./bom";

/**
 * Honest numbers (Phase 2).
 *
 * Two rules this file exists to enforce:
 *
 *  1. A quotation is NOT revenue. An order only becomes a sale once the
 *     customer approves it. Quotations are shown separately, as pipeline.
 *  2. Profit must carry the cost of the materials the job actually consumed
 *     (`order_materials`), not the cost of everything bought this month.
 *
 * Everything is pure. Every screen must quote these functions rather than
 * re-implement "profit" in its own way.
 */

/** Statuses that count as a real sale. */
export const SOLD_STATUSES = [
  "approved",
  "in_production",
  "ready_for_installation",
  "installing",
  "completed",
] as const;

export const isSold = (o: Order) =>
  (SOLD_STATUSES as readonly string[]).includes(o.status);

/**
 * Revenue is earned when the job is closed «completed» (installed and handed
 * over), not when the contract is signed. Its costs wait as work in progress
 * and become cost of sales the same day, so a month shows a job's revenue and
 * its cost together.
 */
export const isEarned = (o: Order) => o.status === "completed";
/** When it was earned: the moment it was closed (stamped by the database), else its date. */
export const earnedAt = (o: Order) => o.installedAt || o.date;
/** A job that will never be delivered: whatever it cost is a loss when spent. */
const isDead = (o: Order | undefined) => !o || o.status === "cancelled" || o.status === "rejected";

/** Still being negotiated: not revenue, not a receivable. */
export const isPipeline = (o: Order) => o.status === "quotation";

/** Work that is agreed but not finished — where the cash forecast lives. */
export const isOpen = (o: Order) =>
  isSold(o) && o.status !== "completed";

export interface Period {
  start: Date;
  end: Date;
}

export const inPeriod = (iso: string, p: Period) => {
  const d = new Date(iso);
  return d >= p.start && d <= p.end;
};

// ---------- direct job costs (0023) ----------

/** A purchase line bought for a specific job (never entered stock). */
export interface JobPurchaseLine {
  purchaseId: string;
  supplierId: string;
  date: string;
  description: string;
  quantity: number;
  price: number;
  cost: number;
}

/**
 * What one printed line price really cost on this invoice: the discount and
 * VAT (0047) spread over the lines in proportion. 1 when there are neither.
 */
export function purchaseCostFactor(p: Pick<Purchase, "items" | "discount" | "vat">): number {
  const disc = p.discount ?? 0;
  const vat = p.vat ?? 0;
  if (!disc && !vat) return 1;
  const sub = p.items.reduce((a, it) => a + it.quantity * it.price, 0);
  return sub > 0 ? (sub - disc + vat) / sub : 1;
}

/** Every purchase line charged straight to a job, with its invoice date. */
export function jobPurchaseLines(s: AppState, orderId?: string): (JobPurchaseLine & { orderId: string })[] {
  const out: (JobPurchaseLine & { orderId: string })[] = [];
  for (const p of s.purchases) {
    const f = purchaseCostFactor(p);
    for (const it of p.items) {
      if (!it.orderId || (orderId && it.orderId !== orderId)) continue;
      out.push({
        orderId: it.orderId,
        purchaseId: p.id,
        supplierId: p.supplierId,
        date: p.date,
        description: it.description ?? "",
        quantity: it.quantity,
        price: it.price,
        cost: it.quantity * it.price * f,
      });
    }
  }
  return out;
}

/**
 * Bill lines for a job that is not in the system yet (0046): free text such as
 * "احمد — الشروق". They are already job cost; linking moves them onto the order.
 */
export interface PendingJobLine {
  lineId: string;
  purchaseId: string;
  supplierId: string;
  date: string;
  jobNote: string;
  description: string;
  cost: number;
}

export function pendingJobLines(s: Pick<AppState, "purchases">): PendingJobLine[] {
  const out: PendingJobLine[] = [];
  for (const p of s.purchases) {
    const f = purchaseCostFactor(p);
    for (const it of p.items) {
      if (it.orderId || it.itemId || !(it.jobNote ?? "").trim()) continue;
      out.push({
        lineId: it.id ?? "",
        purchaseId: p.id,
        supplierId: p.supplierId,
        date: p.date,
        jobNote: (it.jobNote ?? "").trim(),
        description: it.description ?? "",
        cost: it.quantity * it.price * f,
      });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** Normalise Arabic text for loose matching (alef/yaa/taa marbuta, spaces). */
const norm = (x: string) =>
  x
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[\u064B-\u0652]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Waiting lines whose text mentions this customer's name (first name is enough). */
export function pendingLinesFor(s: Pick<AppState, "purchases">, customerName: string): PendingJobLine[] {
  const words = norm(customerName).split(" ").filter((w) => w.length >= 2);
  if (!words.length) return [];
  return pendingJobLines(s).filter((l) => {
    const text = ` ${norm(l.jobNote)} `.replace(/[^\p{L}\p{N} ]/gu, " ");
    return text.includes(` ${words[0]} `) || (words.length > 1 && text.includes(` ${words.join(" ")} `));
  });
}

/**
 * Bill lines charged to overhead (0046), e.g. a transport trip for the shop,
 * shaped as expenses so reports treat them like any other expense item.
 */
export function overheadLines(s: Pick<AppState, "purchases" | "suppliers">): Expense[] {
  const out: Expense[] = [];
  for (const p of s.purchases) {
    const sup = s.suppliers.find((x) => x.id === p.supplierId)?.name ?? "";
    const f = purchaseCostFactor(p);
    p.items.forEach((it, i) => {
      const cat = (it.expenseCategory ?? "").trim();
      if (!cat || it.orderId || it.itemId) return;
      out.push({
        id: `pl:${it.id ?? `${p.id}:${i}`}`,
        date: p.date,
        category: cat,
        amount: it.quantity * it.price * f,
        description: [sup, it.description].filter(Boolean).join(" — "),
        orderId: null,
      });
    });
  }
  return out;
}

/** Every cost put on a job (stock issued, bought for it, expenses on it), dated when spent. */
export function jobCostLines(s: AppState): { orderId: string; date: string; amount: number }[] {
  return [
    ...s.orderMaterials.map((m) => ({ orderId: m.orderId, date: m.date, amount: m.quantity * m.unitCost })),
    ...jobPurchaseLines(s).map((l) => ({ orderId: l.orderId, date: l.date, amount: l.cost })),
    ...s.expenses.filter((e) => e.orderId).map((e) => ({ orderId: e.orderId as string, date: e.date, amount: e.amount })),
    // An existing job: what was spent on it before the system (0057), dated its contract.
    ...s.orders.filter((o) => (o.openingCost ?? 0) > 0).map((o) => ({ orderId: o.id, date: o.date, amount: o.openingCost as number })),
  ];
}

/** Cost already spent on jobs not delivered yet: an asset until the job is closed. */
export function workInProgress(s: AppState): number {
  const byId = new Map(s.orders.map((o) => [o.id, o]));
  return jobCostLines(s).reduce((a, l) => {
    const o = byId.get(l.orderId);
    return o && !isEarned(o) && !isDead(o) ? a + l.amount : a;
  }, 0);
}

// ---------- profit & loss ----------

export interface ProfitAndLoss {
  /** Jobs closed «completed» in the period. */
  revenue: number;
  /** Jobs signed (approved) in the period: a sales figure, not revenue. */
  contracted: number;
  pipeline: number;
  cogs: number;
  grossProfit: number;
  grossMargin: number; // 0–1
  expenses: number;
  payroll: number;
  /** Stock that went missing, priced. Positive = a loss (Phase 3). */
  stockLoss: number;
  /** Cash counts: money missing from accounts. Positive = a shortage (0025). */
  cashShortage: number;
  /** Fees paid on transfers between accounts (bank / wallet charges). */
  transferFees: number;
  /** Fixed assets losing value this period (0050). */
  depreciation: number;
  /** Interest part of installments paid on assets. */
  financeCost: number;
  /** Assets sold or scrapped: price − book value (negative = a loss). */
  assetDisposalGain: number;
  /** Scrap sold and other money in that is not a sale (0056): below the operating profit. */
  otherIncome: number;
  netProfit: number;
  /** Money bought in this period — cash-flow context, NOT a cost of sales. */
  purchases: number;
  collected: number;
}

export function profitAndLoss(s: AppState, p: Period): ProfitAndLoss {
  const orders = s.orders.filter((o) => inPeriod(o.date, p));

  const revenue = s.orders.filter((o) => isEarned(o) && inPeriod(earnedAt(o), p)).reduce((a, o) => a + o.total, 0);
  const contracted = orders.filter(isSold).reduce((a, o) => a + o.total, 0);
  const pipeline = orders.filter(isPipeline).reduce((a, o) => a + o.total, 0);

  // Cost of sales, matched to the revenue: everything that went into a job
  // (stock issued, bought for it, expenses on it) counts the day the job is
  // closed, whenever it was spent. A job that will never be delivered costs
  // when the money is spent.
  const byId = new Map(s.orders.map((o) => [o.id, o]));
  const jobCosts = jobCostLines(s).reduce((a, l) => {
    const o = byId.get(l.orderId);
    if (o && isEarned(o)) return inPeriod(earnedAt(o), p) ? a + l.amount : a;
    return isDead(o) && inPeriod(l.date, p) ? a + l.amount : a;
  }, 0);
  // Bills for a job not registered yet: no order to wait for, so cost when spent.
  const pendingJobs = pendingJobLines(s)
    .filter((l) => inPeriod(l.date, p))
    .reduce((a, l) => a + l.cost, 0);
  const cogs = jobCosts + pendingJobs;

  // Overhead only: an expense charged to a job is already in cogs above.
  // Supplier bill lines charged to an expense item count here too.
  // Installments paying for an asset repay a loan: they are not an expense.
  const assetObl = assetObligationIds(s);
  const expenses =
    s.expenses
      .filter((e) => !e.orderId && !(e.obligationId && assetObl.has(e.obligationId)) && inPeriod(e.date, p))
      .reduce((a, e) => a + e.amount, 0) +
    overheadLines(s).filter((e) => inPeriod(e.date, p)).reduce((a, e) => a + e.amount, 0);

  // Salaries are a cost of the month they belong to, paid or not. A payroll
  // month counts when its first day falls inside the period — so a "today"
  // report doesn't suddenly carry a whole month of wages.
  const payroll = s.payroll
    .filter((r) => {
      const monthStart = new Date(`${r.month}-01T00:00:00`);
      return monthStart >= p.start && monthStart <= p.end;
    })
    .reduce((a, r) => a + r.salary + r.bonus - r.deduction, 0);

  const purchases = s.purchases
    .filter((x) => !x.isOpening && inPeriod(x.date, p))
    .reduce((a, x) => a + x.total, 0);

  const collected = s.payments
    .filter((x) => inPeriod(x.date, p))
    .reduce((a, x) => a + x.amount, 0);

  const grossProfit = revenue - cogs;
  const loss = stockLoss(s, p);
  const cashShortage = s.cashCounts
    .filter((c) => inPeriod(c.date, p))
    .reduce((a, c) => a + (c.systemBalance - c.counted), 0);
  const transferFees = s.transfers
    .filter((tr) => tr.fee > 0 && inPeriod(tr.date, p))
    .reduce((a, tr) => a + tr.fee, 0);
  const fa = assetsInPeriod(s, p);
  const otherIncome = (s.otherIncome ?? []).filter((x) => inPeriod(x.date, p)).reduce((a, x) => a + x.amount, 0);

  return {
    revenue,
    contracted,
    pipeline,
    cogs,
    grossProfit,
    grossMargin: revenue > 0 ? grossProfit / revenue : 0,
    expenses,
    payroll,
    stockLoss: loss,
    cashShortage,
    transferFees,
    depreciation: fa.depreciation,
    financeCost: fa.financeCost,
    assetDisposalGain: fa.disposalGain,
    otherIncome,
    netProfit:
      grossProfit - expenses - payroll - loss - cashShortage - transferFees -
      fa.depreciation - fa.financeCost + fa.disposalGain + otherIncome,
    purchases,
    collected,
  };
}

// ---------- stock variance (Phase 3) ----------

/** Counted minus believed, in quantity and in money. Negative value = a loss. */
export function stocktakeVariance(st: Stocktake) {
  let quantityDiff = 0;
  let valueDiff = 0;
  let itemsWrong = 0;
  for (const l of st.lines) {
    // An item's first count is its opening stock, not stock gained or lost.
    if (l.firstCount) continue;
    const diff = l.countedQty - l.systemQty;
    if (diff !== 0) itemsWrong += 1;
    quantityDiff += diff;
    valueDiff += diff * l.unitCost;
  }
  return {
    quantityDiff,
    valueDiff,
    itemsWrong,
    itemsCounted: st.lines.length,
  };
}

/**
 * The cost of stock that went missing in a period (positive = a LOSS).
 * Without this, correcting the shelves downward would quietly delete value from
 * the business and nobody would ever see where it went.
 */
export function stockLoss(s: AppState, p: Period): number {
  return s.stocktakes
    .filter((st) => inPeriod(st.date, p))
    .reduce((total, st) => total - stocktakeVariance(st).valueDiff, 0);
}

// ---------- what we owe suppliers ----------

/** Each supplier's bills together, less what was paid on them: below zero = he was paid more than all of them. */
export function supplierNet(s: Pick<AppState, "purchases">): Map<string, number> {
  const net = new Map<string, number>();
  for (const p of s.purchases) net.set(p.supplierId, (net.get(p.supplierId) ?? 0) + p.total - p.paid);
  // Halves of a piaster left by adding decimals are not a debt.
  for (const [id, x] of net) net.set(id, Math.round(x * 100) / 100);
  return net;
}

/**
 * What we owe suppliers. What one of them was overpaid on a bill comes off his
 * other bills, and never off what another supplier is owed.
 */
export const suppliersOwed = (s: Pick<AppState, "purchases">) => [...supplierNet(s).values()].reduce((a, x) => a + Math.max(0, x), 0);

/** Paid to suppliers over all of their bills: ours, with them. */
export const suppliersOverpaid = (s: Pick<AppState, "purchases">) => [...supplierNet(s).values()].reduce((a, x) => a + Math.max(0, -x), 0);

/** What one supplier is still owed. */
export const supplierOwed = (s: Pick<AppState, "purchases">, supplierId: string) => Math.max(0, supplierNet(s).get(supplierId) ?? 0);

// ---------- what the business is worth right now ----------

export interface Equity {
  cash: number;
  inventoryValue: number;
  receivables: number; // customers owe us on jobs delivered
  /** Cost spent on jobs not delivered yet (an asset until they are closed). */
  workInProgress: number;
  /** Money customers paid on jobs not delivered yet: owed to them in work. */
  customerAdvances: number;
  /** Contract value of jobs signed and not delivered yet (information, not on the balance). */
  backlog: number;
  employeeAdvances: number; // advances employees still owe (0033)
  /** Paid to suppliers before their invoice and not applied yet (0072), or over all of their bills: owed to us in goods. */
  supplierAdvances: number;
  /** Machines, vehicles, tools at book value (0050). */
  fixedAssets: number;
  assets: number;
  payables: number; // we owe suppliers
  unpaidSalaries: number;
  /** Still owed on assets bought on installments. */
  assetLoans: number;
  liabilities: number;
  equity: number;
  capitalIn: number;
  drawings: number;
}

export function equitySnapshot(s: AppState): Equity {
  const cash = totalPosition(s, accountBalances(s));

  const inventoryValue = s.inventory.reduce(
    (a, i) => a + i.quantity * i.purchasePrice,
    0,
  );

  // A customer owes us once the job is delivered. Before that, what they paid
  // is an advance we still owe them in work.
  const receivables = s.orders
    .filter(isEarned)
    .reduce((a, o) => a + Math.max(0, o.total - o.paid), 0);
  // Plus money paid with no job yet (0072): still owed to them in work.
  const unappliedIn = s.payments
    .filter((p) => !p.orderId)
    .reduce((a, p) => a + p.amount, 0) - (s.paymentAllocations ?? []).reduce((a, x) => a + x.amount, 0);
  const customerAdvances = s.orders.reduce(
    (a, o) => a + (isEarned(o) ? Math.max(0, o.paid - o.total) : Math.max(0, o.paid)),
    0,
  ) + Math.max(0, unappliedIn);
  const supplierAdvances = suppliersOverpaid(s) + Math.max(
    0,
    s.supplierPayments.filter((p) => !p.purchaseId).reduce((a, p) => a + p.amount, 0) -
      (s.supplierPaymentAllocations ?? []).reduce((a, x) => a + x.amount, 0),
  );
  const wip = workInProgress(s);
  const backlog = s.orders.filter(isOpen).reduce((a, o) => a + o.total, 0);

  const payables = suppliersOwed(s);

  // Net of the advance installment: that part is settled, not owed.
  const unpaidSalaries = s.payroll
    .filter((r) => !r.paidAt)
    .reduce((a, r) => a + Math.max(0, payrollNet(r)), 0);

  // Advances still to be repaid by employees: money owed to the business.
  const employeeAdvances = outstandingAdvances(s);

  const capitalIn = s.capitalMovements
    .filter((c) => c.direction === "in")
    .reduce((a, c) => a + c.amount, 0);
  const drawings = s.capitalMovements
    .filter((c) => c.direction === "out")
    .reduce((a, c) => a + c.amount, 0);

  const fixed = assetsPosition(s);
  const assets = cash + inventoryValue + wip + receivables + employeeAdvances + supplierAdvances + fixed.value;
  const liabilities = payables + unpaidSalaries + customerAdvances + fixed.loans;

  return {
    cash,
    inventoryValue,
    receivables,
    workInProgress: wip,
    customerAdvances,
    backlog,
    employeeAdvances,
    supplierAdvances,
    fixedAssets: fixed.value,
    assets,
    payables,
    unpaidSalaries,
    assetLoans: fixed.loans,
    liabilities,
    equity: assets - liabilities,
    capitalIn,
    drawings,
  };
}

// ---------- do the books balance? ----------

/**
 * Equity check (مطابقة حقوق الملكية). The system keeps no double entry, so
 * this proves the books hang together: what the business is worth today must
 * equal what it started with, plus capital, minus drawings, plus every profit
 * ever made. Each line below is a known way the worth moves without going
 * through profit; whatever is still left over is unexplained and worth a look.
 */
export interface EquityReconciliation {
  /** Money in the accounts on the day they were opened in the system. */
  openingCash: number;
  /** What we owed suppliers on day one (opening bills). */
  openingPayables: number;
  /** What customers paid before the system: already inside the opening cash. */
  openingCustomerPaid: number;
  /** Advances employees owed on day one. */
  openingAdvances: number;
  /** Machines and vehicles owned before the system (no money moved). */
  openingAssets: number;
  /** Spent on existing jobs before the system: a job cost no money in the system paid (0057). */
  openingJobCost: number;
  capitalIn: number;
  drawings: number;
  /** Net profit from the first record to today. */
  profitToDate: number;
  /** Stock put in or changed by hand (opening stock, edits, imports): stock value no bill explains. */
  stockByHand: number;
  /** Supplier bills with no lines: owed, but never counted as stock or cost. */
  billsWithoutLines: number;
  /** Bills whose total differs from their lines (after discount and VAT). */
  billLineGap: number;
  /** Money recorded with no account: it moved nothing in the treasury. */
  noAccountNet: number;
  /** Balances left in accounts that were switched off (not counted as cash). */
  inactiveAccounts: number;
  expected: number;
  actual: number;
  /** actual − expected: zero when the books hang together. */
  difference: number;
}

export function equityReconciliation(s: AppState): EquityReconciliation {
  const eq = equitySnapshot(s);
  const r2 = (x: number) => Math.round(x * 100) / 100;

  const openingCash = s.accounts.reduce((a, x) => a + (x.openingBalance ?? 0), 0);
  const openingPayables = s.purchases.filter((p) => p.isOpening).reduce((a, p) => a + p.total, 0);
  const openingCustomerPaid = s.orders.reduce((a, o) => a + (o.openingPaid ?? 0), 0);
  const openingAdvances = s.advances.filter((a) => a.isOpening).reduce((t, a) => t + a.amount, 0);
  const openingAssets = (s.fixedAssets ?? []).filter((a) => a.funding === "opening").reduce((t, a) => t + a.cost, 0);
  const openingJobCost = s.orders.reduce((a, o) => a + (o.openingCost ?? 0), 0);

  const all = { start: new Date(0), end: new Date(8.64e15) };
  // Depreciation only up to today: the months still to come are not lost yet.
  const futureDepreciation =
    assetsInPeriod(s, all).depreciation - assetsInPeriod(s, { start: all.start, end: new Date() }).depreciation;
  const profitToDate = profitAndLoss(s, all).netProfit + futureDepreciation;

  // Stock that bills explain: bought (after discount, with VAT), less issued to jobs, less stocktake losses.
  let bought = 0;
  let billsWithoutLines = 0;
  let billLineGap = 0;
  // A fixed asset's bill (0052/0053) has no lines on purpose: what it bought is the asset, not stock or cost.
  const assetBills = new Set((s.fixedAssets ?? []).map((a) => a.purchaseId).filter(Boolean));
  for (const p of s.purchases) {
    if (p.isOpening || assetBills.has(p.id)) continue;
    if (p.items.length === 0) {
      billsWithoutLines += p.total;
      continue;
    }
    const f = purchaseCostFactor(p);
    let lines = 0;
    for (const it of p.items) {
      const cost = it.quantity * it.price * f;
      lines += cost;
      if (it.itemId) bought += cost;
    }
    billLineGap += p.total - lines;
  }
  const issued = s.orderMaterials.reduce((a, m) => a + m.quantity * m.unitCost, 0);
  const stockByHand = eq.inventoryValue - (bought - issued - stockLoss(s, all));

  // Recorded without an account: counted in profit or balances, never in cash.
  const accountIds = new Set(s.accounts.map((a) => a.id));
  let noAccountNet = 0;
  for (const e of buildLedger(s)) {
    if (e.accountId && accountIds.has(e.accountId)) continue;
    noAccountNet += e.direction === "in" ? e.amount : -e.amount;
  }
  // An advance with no account moved no cash but is owed by the employee.
  noAccountNet -= s.advances.filter((a) => !a.isOpening && !a.accountId).reduce((t, a) => t + a.amount, 0);

  const balances = accountBalances(s);
  const inactiveAccounts = s.accounts.filter((a) => !a.active).reduce((t, a) => t + (balances.get(a.id)?.balance ?? 0), 0);

  const expected =
    openingCash - openingPayables - openingCustomerPaid + openingAdvances + openingAssets + openingJobCost +
    eq.capitalIn - eq.drawings + profitToDate +
    stockByHand - billsWithoutLines - billLineGap - noAccountNet - inactiveAccounts;

  return {
    openingCash: r2(openingCash),
    openingPayables: r2(openingPayables),
    openingCustomerPaid: r2(openingCustomerPaid),
    openingAdvances: r2(openingAdvances),
    openingAssets: r2(openingAssets),
    openingJobCost: r2(openingJobCost),
    capitalIn: r2(eq.capitalIn),
    drawings: r2(eq.drawings),
    profitToDate: r2(profitToDate),
    stockByHand: r2(stockByHand),
    billsWithoutLines: r2(billsWithoutLines),
    billLineGap: r2(billLineGap),
    noAccountNet: r2(noAccountNet),
    inactiveAccounts: r2(inactiveAccounts),
    expected: r2(expected),
    actual: r2(eq.equity),
    difference: r2(eq.equity - expected),
  };
}

// ---------- cash forecast from the order book ----------

export interface ForecastRow {
  order: Order;
  /** Cash still to collect on this job. */
  toCollect: number;
  /** Material cost already issued to it. */
  materialSpent: number;
  /** Material cost still expected: budget − already issued (never negative). */
  materialToSpend: number;
  /** What this job should still put in the bank, net of its remaining materials. */
  netExpected: number;
  /** No expected material cost was entered, so `materialToSpend` is a guess of 0. */
  unbudgeted: boolean;
}

export interface Forecast {
  rows: ForecastRow[];
  toCollect: number;
  materialToSpend: number;
  netExpected: number;
  /** Jobs with no expected material cost — the forecast is optimistic by that much. */
  unbudgetedCount: number;
  /** For context: what the workshop currently holds. */
  cashNow: number;
  /** Unpaid supplier bills: cash that still has to go out. */
  suppliersDue: number;
  /** Payroll months not paid yet (net of advance installments). */
  salariesDue: number;
  projectedCash: number;
}

/**
 * "If every open job finishes and pays, and we buy the materials still needed,
 *  where does the cash land?"
 *
 * This is only as good as the data: jobs with no expected material cost are
 * counted at zero remaining cost and flagged, rather than quietly guessed.
 */
export function cashForecast(s: AppState): Forecast {
  // Material spent per job = stock issued + bought directly for it.
  const spentByOrder = new Map<string, number>();
  for (const m of s.orderMaterials) {
    spentByOrder.set(
      m.orderId,
      (spentByOrder.get(m.orderId) ?? 0) + m.quantity * m.unitCost,
    );
  }
  const serviceSuppliers = new Set(s.suppliers.filter((x) => x.kind === "service").map((x) => x.id));
  for (const l of jobPurchaseLines(s)) {
    if (serviceSuppliers.has(l.supplierId)) continue;
    spentByOrder.set(l.orderId, (spentByOrder.get(l.orderId) ?? 0) + l.cost);
  }

  const rows: ForecastRow[] = s.orders.filter(isOpen).map((order) => {
    const materialSpent = spentByOrder.get(order.id) ?? 0;
    const budget = expectedCost(s, order).total;
    const materialToSpend = Math.max(0, budget - materialSpent);
    const toCollect = Math.max(0, order.total - order.paid);
    return {
      order,
      toCollect,
      materialSpent,
      materialToSpend,
      netExpected: toCollect - materialToSpend,
      unbudgeted: budget <= 0,
    };
  });

  const toCollect = rows.reduce((a, r) => a + r.toCollect, 0);
  const materialToSpend = rows.reduce((a, r) => a + r.materialToSpend, 0);
  const cashNow = totalPosition(s, accountBalances(s));
  // Money already owed out: bills not paid yet and salaries not paid yet.
  // A bill bought for a job already lowered that job's materialToSpend, and the
  // cash has not left yet, so taking it here is not counting it twice.
  const suppliersDue = suppliersOwed(s);
  const salariesDue = s.payroll.filter((r) => !r.paidAt).reduce((a, r) => a + Math.max(0, payrollNet(r)), 0);
  const netExpected = toCollect - materialToSpend - suppliersDue - salariesDue;

  return {
    rows: rows.sort((a, b) => b.netExpected - a.netExpected),
    toCollect,
    materialToSpend,
    netExpected,
    unbudgetedCount: rows.filter((r) => r.unbudgeted).length,
    cashNow,
    suppliersDue,
    salariesDue,
    projectedCash: cashNow + netExpected,
  };
}

/**
 * Everything one job cost, and what it made:
 *   stock issued + direct purchases (glass, fittings…) + expenses charged to it.
 * The material budget is compared with stock + direct purchases (both are
 * materials); expenses are not materials.
 */
export function orderCost(s: AppState, orderId: string) {
  const materials = s.orderMaterials.filter((m) => m.orderId === orderId);
  const materialsCost = materials.reduce((a, m) => a + m.quantity * m.unitCost, 0);
  const directPurchases = jobPurchaseLines(s, orderId);
  const directPurchasesCost = directPurchases.reduce((a, l) => a + l.cost, 0);
  const expenses = s.expenses.filter((e) => e.orderId === orderId);
  const expensesCost = expenses.reduce((a, e) => a + e.amount, 0);

  // Service bills (transport, installers…) are job cost but not materials.
  const service = new Set(s.suppliers.filter((x) => x.kind === "service").map((x) => x.id));
  const serviceCost = directPurchases.filter((l) => service.has(l.supplierId)).reduce((a, l) => a + l.cost, 0);

  const order = s.orders.find((o) => o.id === orderId);
  // Spent before the system (an existing job): counted with its materials.
  const openingCost = order?.openingCost ?? 0;
  const spent = materialsCost + directPurchasesCost + expensesCost + openingCost;
  const materialSpent = materialsCost + directPurchasesCost - serviceCost + openingCost;
  const total = order?.total ?? 0;
  // Read from the job's materials file when it has one, else the budget typed by hand (0065).
  const expected = order ? expectedCost(s, order) : null;
  const budget = expected?.total ?? 0;
  return {
    expected,
    materials,
    materialsCost,
    directPurchases,
    directPurchasesCost,
    /** Part of directPurchasesCost from service suppliers (not materials). */
    serviceCost,
    expenses,
    expensesCost,
    /** Spent before the system went live (existing jobs). */
    openingCost,
    /** Total cost of the job. */
    spent,
    budget,
    overBudget: budget > 0 && materialSpent > budget,
    grossProfit: total - spent,
    grossMargin: total > 0 ? (total - spent) / total : 0,
  };
}

/** Every sold job with its full cost and margin, worst margin first. */
export function orderProfitability(s: AppState, p?: Period) {
  return s.orders
    .filter((o) => isSold(o) && (!p || inPeriod(o.date, p)))
    .map((o) => ({ order: o, ...orderCost(s, o.id) }))
    .sort((a, b) => a.grossMargin - b.grossMargin);
}

// ---------- sales by salesperson ----------

export interface SalespersonRow {
  /** Null = customers nobody owns. */
  owner: string | null;
  newCustomers: number;
  won: number;
  lost: number;
  /** won / (won + lost) in the period, or null when nothing was decided. */
  conversion: number | null;
  /** Orders sold (approved onwards) dated in the period. */
  soldValue: number;
  /** Confirmed payments dated in the period, on this owner's customers. */
  collected: number;
  /** Quotations still open right now (not period-bound). */
  openQuotesValue: number;
}

/**
 * Per-salesperson results for a period. Everything is attributed to the
 * person CURRENTLY assigned to the customer — there is no history of who
 * owned a customer before a reassignment.
 */
export function salesBySalesperson(s: AppState, p: Period): SalespersonRow[] {
  const ownerOf = new Map(s.customers.map((c) => [c.id, c.assignedTo ?? null]));
  const orderOwner = new Map(s.orders.map((o) => [o.id, ownerOf.get(o.customerId) ?? null]));
  const rows = new Map<string, SalespersonRow>();
  const row = (owner: string | null) => {
    const k = owner ?? "";
    let r = rows.get(k);
    if (!r) {
      r = { owner, newCustomers: 0, won: 0, lost: 0, conversion: null, soldValue: 0, collected: 0, openQuotesValue: 0 };
      rows.set(k, r);
    }
    return r;
  };
  // Every salesperson gets a row, even on a quiet month.
  for (const u of s.users) if (u.role === "sales") row(u.id);

  for (const c of s.customers) {
    const r = row(c.assignedTo ?? null);
    if (inPeriod(c.createdAt, p)) r.newCustomers++;
    if (c.stageChangedAt && inPeriod(c.stageChangedAt, p)) {
      if (c.stage === "won") r.won++;
      if (c.stage === "lost") r.lost++;
    }
  }
  for (const o of s.orders) {
    const r = row(ownerOf.get(o.customerId) ?? null);
    if (isSold(o) && inPeriod(o.date, p)) r.soldValue += o.total;
    if (o.status === "quotation") r.openQuotesValue += o.total;
  }
  for (const pay of s.payments) {
    if (!inPeriod(pay.date, p)) continue;
    // An advance (0072) counts for whoever owns the customer.
    row((pay.orderId ? orderOwner.get(pay.orderId) : ownerOf.get(pay.customerId ?? "")) ?? null).collected += pay.amount;
  }
  for (const r of rows.values()) {
    const decided = r.won + r.lost;
    r.conversion = decided > 0 ? r.won / decided : null;
  }
  // Drop the "nobody" row when it has nothing in it.
  const empty = (r: SalespersonRow) =>
    !r.newCustomers && !r.won && !r.lost && !r.soldValue && !r.collected && !r.openQuotesValue;
  return [...rows.values()]
    .filter((r) => r.owner !== null || !empty(r))
    .sort((a, b) => b.soldValue - a.soldValue || b.collected - a.collected);
}
