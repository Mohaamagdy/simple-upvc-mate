/**
 * Month closing (قفلة الشهر): one report for a month — money in and out,
 * each account from the first of the month to the last, expenses by
 * category, the month's payroll and profit, and what is still open.
 * Printed or exported through report-export like the other reports.
 */
import type { AppState } from "./types";
import type { TKey } from "./i18n";
import type { ReportModel } from "./report-export";
import { buildLedger, type LedgerKind } from "./treasury";
import { equityReconciliation, equitySnapshot, overheadLines, profitAndLoss } from "./finance";
import { dueRows, salariesLeft } from "./obligations";
import { payrollTotals } from "./payroll-report";
import { hoursText } from "./payroll-split";

type Lang = "ar" | "en";
type T = (k: TKey) => string;

const KIND_LABEL: Record<LedgerKind, TKey> = {
  payment: "kPayment",
  supplier_payment: "kSupplierPayment",
  expense: "kExpense",
  salary: "kSalary",
  transfer_in: "kTransferIn",
  transfer_out: "kTransferOut",
  transfer_fee: "kTransferFee",
  capital_in: "kCapitalIn",
  drawing: "kDrawing",
  count_adjustment: "kCountAdjustment",
  advance: "kAdvance",
  advance_repayment: "kAdvanceRepayment",
  asset_purchase: "kAssetPurchase",
  asset_sale: "kAssetSale",
  other_income: "kOtherIncome",
};

export interface MonthClose {
  month: string;
  totalIn: number;
  totalOut: number;
  /** Money held at the end of the month, all active accounts. */
  closingCash: number;
  model: ReportModel;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function monthBounds(month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return {
    first: `${month}-01`,
    last: `${month}-${String(last).padStart(2, "0")}`,
    start: new Date(y, m - 1, 1),
    end: new Date(y, m - 1, last, 23, 59, 59, 999),
  };
}

/** One account in the check before closing: was it counted in the month, and did the count match? */
export interface PreCloseAccount {
  id: string;
  name: string;
  /** Balance the app expects at the end of the month. */
  balance: number;
  /** The month's last count, or null if none was made. */
  count: { date: string; diff: number } | null;
}

export interface PreCloseCheck {
  /** Equity reconciliation gap (0 = every pound is explained). */
  reconDiff: number;
  accounts: PreCloseAccount[];
  /** Accounts never counted in the month, or counted with a shortage or surplus. */
  issues: number;
  ok: boolean;
}

/**
 * What to look at before locking a month (it warns, it doesn't block).
 * An account is checked if it is active, was open by the month's end and
 * either moved in the month or held money at its end.
 */
export function preCloseChecks(s: AppState, month: string): PreCloseCheck {
  const { first, last } = monthBounds(month);
  const ledger = buildLedger(s);
  const accounts: PreCloseAccount[] = [];
  for (const a of s.accounts) {
    if (!a.active || (a.openingDate && a.openingDate > last)) continue;
    let balance = a.openingBalance;
    let moved = false;
    for (const e of ledger) {
      if (e.accountId !== a.id) continue;
      const d = e.date.slice(0, 10);
      if (d > last) continue;
      balance += e.direction === "in" ? e.amount : -e.amount;
      if (d >= first) moved = true;
    }
    if (!moved && Math.abs(balance) < 0.005) continue;
    const c = s.cashCounts
      .filter((x) => x.accountId === a.id && x.date.slice(0, 10) >= first && x.date.slice(0, 10) <= last)
      .sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0))[0];
    accounts.push({
      id: a.id,
      name: a.name,
      balance: r2(balance),
      count: c ? { date: c.date.slice(0, 10), diff: r2(c.counted - c.systemBalance) } : null,
    });
  }
  const reconDiff = r2(equityReconciliation(s).difference);
  const issues = accounts.filter((a) => !a.count || Math.abs(a.count.diff) >= 0.005).length;
  return { reconDiff, accounts, issues, ok: issues === 0 && Math.abs(reconDiff) < 1 };
}

export function monthClose(s: AppState, month: string, t: T, lang: Lang): MonthClose {
  const { first, last, start, end } = monthBounds(month);
  const ledger = buildLedger(s);
  const inMonth = ledger.filter((e) => e.date.slice(0, 10) >= first && e.date.slice(0, 10) <= last);

  // 1. Money in / out by kind. Transfers between our own accounts are not money in or out.
  const internal: LedgerKind[] = ["transfer_in", "transfer_out"];
  const byKind = new Map<string, number>();
  let totalIn = 0;
  let totalOut = 0;
  for (const e of inMonth) {
    if (internal.includes(e.kind)) continue;
    const k = `${e.direction}:${e.kind}`;
    byKind.set(k, (byKind.get(k) ?? 0) + e.amount);
    if (e.direction === "in") totalIn += e.amount;
    else totalOut += e.amount;
  }
  const kvIn = [...byKind.entries()].filter(([k]) => k.startsWith("in:")).map(([k, v]) => [t(KIND_LABEL[k.slice(3) as LedgerKind]), r2(v)] as [string, number]);
  const kvOut = [...byKind.entries()].filter(([k]) => k.startsWith("out:")).map(([k, v]) => [t(KIND_LABEL[k.slice(4) as LedgerKind]), r2(v)] as [string, number]);

  // 2. Each account: balance on the 1st, in, out, balance on the last day, last cash count.
  const accountRows: (string | number | null)[][] = [];
  let closingCash = 0;
  for (const a of s.accounts.filter((x) => x.active || ledger.some((e) => e.accountId === x.id && e.date.slice(0, 10) >= first))) {
    if (a.openingDate && a.openingDate > last) continue;
    let opening = a.openingBalance;
    let mIn = 0;
    let mOut = 0;
    for (const e of ledger) {
      if (e.accountId !== a.id) continue;
      const d = e.date.slice(0, 10);
      const signed = e.direction === "in" ? e.amount : -e.amount;
      if (d < first) opening += signed;
      else if (d <= last) {
        if (e.direction === "in") mIn += e.amount;
        else mOut += e.amount;
      }
    }
    const closing = opening + mIn - mOut;
    closingCash += a.active ? closing : 0;
    const count = s.cashCounts
      .filter((c) => c.accountId === a.id && c.date.slice(0, 10) >= first && c.date.slice(0, 10) <= last)
      .sort((x, y) => (x.date < y.date ? 1 : -1))[0];
    accountRows.push([a.name, r2(opening), r2(mIn), r2(mOut), r2(closing), count ? count.counted : "—", count ? r2(count.counted - count.systemBalance) : "—"]);
  }

  // 3. Expenses by category (job expenses and custody spending included).
  const cats = new Map<string, { n: number; amount: number }>();
  for (const e of [...s.expenses, ...overheadLines(s)]) {
    if (e.date < first || e.date > last) continue;
    const c = cats.get(e.category || "—") ?? { n: 0, amount: 0 };
    c.n++;
    c.amount += e.amount;
    cats.set(e.category || "—", c);
  }
  const catRows = [...cats.entries()].sort((a, b) => b[1].amount - a[1].amount).map(([c, v]) => [c, v.n, r2(v.amount)]);
  const catTotal = r2([...cats.values()].reduce((a, v) => a + v.amount, 0));

  // 4. The month's payroll, split.
  const payRows = s.payroll.filter((r) => r.month === month);
  const pay = payrollTotals(payRows);
  const paidCount = payRows.filter((r) => r.paidAt).length;

  // 5. Profit of the month.
  const pl = profitAndLoss(s, { start, end });

  // 6. Still open.
  const oblLeft = dueRows(s, month).filter((r) => r.left > 0.005);
  const eq = equitySnapshot(s);
  const payables = s.purchases.reduce((a, p) => a + Math.max(0, p.total - p.paid), 0);

  const hrs = (m: number) => hoursText(m, lang);
  const model: ReportModel = {
    title: `${t("monthClose")} — ${month}`,
    subtitle: `${first} → ${last}`,
    fileName: `month-close-${month}`,
    sections: [
      {
        title: t("monthSummary"),
        kv: [...kvIn, [t("totalIn"), r2(totalIn)], ...kvOut, [t("totalOut"), r2(totalOut)], [t("netMovement"), r2(totalIn - totalOut)]],
      },
      {
        title: t("accounts"),
        table: {
          headers: [t("account"), t("monthOpening"), t("moneyIn"), t("moneyOut"), t("monthClosing"), t("lastCount"), t("countDiff")],
          rows: accountRows,
          footer: [t("total"), "", r2(accountRows.reduce((a, r) => a + (r[2] as number), 0)), r2(accountRows.reduce((a, r) => a + (r[3] as number), 0)), r2(closingCash), "", ""],
        },
      },
      {
        title: t("expensesByCategory"),
        table: { headers: [t("category"), t("count"), t("amount")], rows: catRows, footer: [t("total"), "", catTotal], plain: [1] },
      },
      {
        title: t("payroll"),
        kv: [
          [t("payrollBase"), pay.base],
          [t("overtimePay"), pay.overtime],
          [t("overtimeHours"), hrs(pay.otMin)],
          [t("otherAdditions"), pay.otherAdd],
          [t("latenessDeduction"), pay.late],
          [t("otherDeductions"), pay.otherDeduction],
          [t("payrollCost"), pay.cost],
          [t("salariesPaidOf"), `${paidCount} / ${payRows.length}`],
        ],
      },
      {
        title: t("monthPnl"),
        kv: [
          [t("revenue"), pl.revenue],
          [t("cogs"), pl.cogs],
          [t("grossProfit"), pl.grossProfit],
          [t("totalExpenses"), pl.expenses],
          [t("payroll"), pl.payroll],
          [t("stockLoss"), pl.stockLoss],
          ...(pl.cashShortage !== 0 ? [[t("cashShortage"), pl.cashShortage] as [string, number]] : []),
          ...(pl.transferFees !== 0 ? [[t("transferFees"), pl.transferFees] as [string, number]] : []),
          ...(pl.depreciation !== 0 ? [[t("depreciation"), r2(pl.depreciation)] as [string, number]] : []),
          ...(pl.financeCost !== 0 ? [[t("financeCost"), r2(pl.financeCost)] as [string, number]] : []),
          ...(pl.assetDisposalGain !== 0 ? [[t("assetDisposalGain"), r2(pl.assetDisposalGain)] as [string, number]] : []),
          ...(pl.otherIncome !== 0 ? [[t("otherIncome"), r2(pl.otherIncome)] as [string, number]] : []),
          [t("netProfit"), pl.netProfit],
          [t("contracted"), pl.contracted],
        ],
        note: t("revenueRuleNote"),
      },
      {
        title: t("stillOpen"),
        kv: [
          ...oblLeft.map((r) => [`${t("obligationsUnpaid")}: ${r.obligation.name}`, r2(r.left)] as [string, number]),
          [t("salariesUnpaid"), r2(salariesLeft(s, month))],
          [t("receivablesDelivered"), r2(eq.receivables)],
          [t("customerAdvances"), r2(eq.customerAdvances)],
          [t("workInProgress"), r2(eq.workInProgress)],
          [t("payables"), r2(payables)],
        ],
        note: t("stillOpenNote"),
      },
    ],
  };
  return { month, totalIn: r2(totalIn), totalOut: r2(totalOut), closingCash: r2(closingCash), model };
}
