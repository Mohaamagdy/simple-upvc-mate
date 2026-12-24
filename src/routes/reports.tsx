import { createFileRoute, Link } from "@tanstack/react-router";
import { Fragment, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { exportReportXlsx, isoDay, periodLabel, printReport, type ReportModel } from "@/lib/report-export";
import { AlertTriangle, CheckCircle2, ChevronDown, FileSpreadsheet, Lock, LockOpen, Printer } from "lucide-react";
import { closeMonth, reopenMonth, updateCompany } from "@/lib/db";
import { jobOperatingCost, manualOperatingRate, operatingRate } from "@/lib/operating-cost";
import { AGING_BUCKETS, receivablesAging, type AgingBucket } from "@/lib/aging";
import { confirmDialog } from "@/lib/confirm";
import { expensesByCategory, payrollByEmployee } from "@/lib/expense-report";
import { toast } from "sonner";
import { fmtDate, fmtMoney, monthISO, startOfMonth, startOfWeek } from "@/lib/format";
import { payrollMonths, payrollRowsIn, payrollTotals, topHours } from "@/lib/payroll-report";
import { hoursText } from "@/lib/payroll-split";
import { monthClose, preCloseChecks, type PreCloseCheck } from "@/lib/month-close";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MonthSelect } from "@/components/MonthSelect";
import { addMonths } from "@/lib/obligations";
import {
  cashForecast,
  equitySnapshot,
  equityReconciliation,
  isSold,
  orderProfitability,
  profitAndLoss,
  salesBySalesperson,
} from "@/lib/finance";
import { PageHeader, StatCard } from "@/components/ui-bits";
import { reportTabOf, type ReportTab } from "@/lib/report-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Range = "today" | "week" | "month" | "custom";

export const Route = createFileRoute("/reports")({
  // The tab bar (AppShell) links ?tab=…; each tab shows its part of the reports.
  validateSearch: (s: Record<string, unknown>): { tab?: ReportTab } => (s.tab ? { tab: reportTabOf(s.tab) } : {}),
  component: Reports,
});

function Reports() {
  const t = useT();
  const lang = useLang();
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const tab = reportTabOf(Route.useSearch().tab);
  const s = useStore((x) => x);
  const [range, setRange] = useState<Range>("month");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // Month closing: the month just ended until mid-month, then this one.
  const [closeOf, setCloseOf] = useState(() => (new Date().getDate() <= 15 ? addMonths(monthISO(), -1) : monthISO()));
  const closeReport = (kind: "print" | "excel") => {
    const mc = monthClose(s, closeOf, t, lang);
    if (kind === "excel") exportReportXlsx(mc.model, lang);
    else if (!printReport(mc.model, lang)) toast.error(t("popupBlocked"));
  };
  // Locking the month: partners and accountants close a finished month, only partners reopen it.
  const closedRow = s.closedMonths.find((c) => c.month === closeOf);
  const canClose = isPartner || profile?.role === "accountant";
  const monthEnded = closeOf < monthISO();
  const [locking, setLocking] = useState(false);
  // Closing goes through a check first (reconciliation gap, cash counts): it warns, it doesn't block.
  const [check, setCheck] = useState<PreCloseCheck | null>(null);
  const toggleLock = async () => {
    if (!closedRow) {
      setCheck(preCloseChecks(s, closeOf));
      return;
    }
    if (!(await confirmDialog(t("reopenMonthConfirm")))) return;
    await lockAction(() => reopenMonth(closeOf), "monthReopenedToast");
  };
  const lockAction = async (run: () => Promise<unknown>, done: TKey) => {
    setLocking(true);
    try {
      await run();
      toast.success(t(done));
      setCheck(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLocking(false);
    }
  };

  const period = useMemo(() => {
    const now = new Date();
    if (range === "today") {
      const st = new Date(now);
      st.setHours(0, 0, 0, 0);
      return { start: st, end: new Date() };
    }
    if (range === "week") return { start: startOfWeek(), end: new Date() };
    if (range === "month") return { start: startOfMonth(), end: new Date() };
    return {
      start: from ? new Date(from) : new Date(0),
      end: to ? new Date(to + "T23:59:59") : new Date(),
    };
  }, [range, from, to]);

  const pl = useMemo(() => profitAndLoss(s, period), [s, period]);
  const eq = useMemo(() => equitySnapshot(s), [s]);
  const rec = useMemo(() => equityReconciliation(s), [s]);
  /** The reconciliation as signed lines: + adds to the worth, − takes from it. Zero lines are left out. */
  const recLines: [string, number][] = [
    [t("recOpeningCash"), rec.openingCash],
    [t("recOpeningPayables"), -rec.openingPayables],
    [t("recOpeningCustomerPaid"), -rec.openingCustomerPaid],
    [t("recOpeningAdvances"), rec.openingAdvances],
    [t("recOpeningAssets"), rec.openingAssets],
    [t("recOpeningJobCost"), rec.openingJobCost],
    [t("capitalIn"), rec.capitalIn],
    [t("drawing"), -rec.drawings],
    [t("recProfitToDate"), rec.profitToDate],
    [t("recStockByHand"), rec.stockByHand],
    [t("recBillsWithoutLines"), -rec.billsWithoutLines],
    [t("recBillLineGap"), -rec.billLineGap],
    [t("recNoAccount"), -rec.noAccountNet],
    [t("recInactiveAccounts"), -rec.inactiveAccounts],
  ].filter(([, v]) => Math.abs(v as number) >= 0.005) as [string, number][];
  const balanced = Math.abs(rec.difference) < 1;
  const fc = useMemo(() => cashForecast(s), [s]);
  const op = useMemo(() => operatingRate(s), [s]);
  // What customers owe and how late, by the jobs' payment parts.
  const aging = useMemo(() => receivablesAging(s), [s]);
  const [openAging, setOpenAging] = useState<string | null>(null);
  const BUCKET_LABEL: Record<AgingBucket, TKey> = { b0: "agingB0", b30: "agingB30", b60: "agingB60", b90: "agingB90" };
  // Each job with its share of the workshop's running cost (m² × rate per m²).
  const jobs = useMemo(
    () => orderProfitability(s, period).map((j) => ({ ...j, op: jobOperatingCost(s, j.order, op, j.grossProfit) })),
    [s, period, op],
  );
  const [manualRate, setManualRate] = useState(() => String(manualOperatingRate(s) || ""));
  const saveManualRate = async () => {
    try {
      await updateCompany({ quoteConfig: { ...(s.company.quoteConfig ?? {}), operatingRatePerM2: Number(manualRate) || 0 } as typeof s.company.quoteConfig });
      toast.success(t("done"));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  // Payroll split into base / overtime / lateness / other (0039).
  const payRows = useMemo(() => payrollRowsIn(s, period), [s, period]);
  const pay = useMemo(() => payrollTotals(payRows), [payRows]);
  const payTrend = useMemo(() => payrollMonths(s, monthISO(period.end)), [s, period]);
  const topOt = useMemo(() => topHours(s, payRows, "ot"), [s, payRows]);
  const topLate = useMemo(() => topHours(s, payRows, "late"), [s, payRows]);
  const hrs = (min: number) => hoursText(min, lang);
  const byCat = useMemo(() => expensesByCategory(s, period), [s, period]);
  const byEmp = useMemo(() => payrollByEmployee(s, payRows), [s, payRows]);
  const [openCat, setOpenCat] = useState<string | null>(null);
  const pctOf = (x: number) => `${Math.round(x * 100)}%`;

  const custName = (id: string) =>
    s.customers.find((c) => c.id === id)?.name ?? "—";

  // Only real sales are a receivable — a quotation nobody signed owes us nothing.
  const custBalances = s.customers
    .map((c) => {
      const os = s.orders.filter((o) => o.customerId === c.id && isSold(o));
      const total = os.reduce((a, o) => a + o.total, 0);
      const paid = os.reduce((a, o) => a + o.paid, 0);
      return { c, total, paid, rem: total - paid };
    })
    .filter((b) => b.total > 0);

  const supBalances = s.suppliers
    .map((c) => {
      const ps = s.purchases.filter((p) => p.supplierId === c.id);
      const total = ps.reduce((a, p) => a + p.total, 0);
      const paid = ps.reduce((a, p) => a + p.paid, 0);
      return { c, total, paid, rem: total - paid };
    })
    .filter((b) => b.total > 0);

  const sales = useMemo(() => (isPartner ? salesBySalesperson(s, period) : []), [s, period, isPartner]);
  const userName = (uid: string | null) =>
    uid ? (s.users.find((u) => u.id === uid)?.name ?? "—") : t("unassigned");
  const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);

  /** The same numbers as the screen, as one printable / exportable report. */
  const buildModel = (): ReportModel => {
    const m: ReportModel = {
      title: t("reports"),
      subtitle: periodLabel(period.start, period.end, lang),
      fileName: `report-${period.start.getTime() > 0 ? isoDay(period.start) : "all"}-${isoDay(period.end)}`,
      sections: [],
    };
    const pnl: [string, number][] = [
      [t("revenue"), pl.revenue],
      [t("cogs"), pl.cogs],
      [t("grossProfit"), pl.grossProfit],
      [t("totalExpenses"), pl.expenses],
      [t("payroll"), pl.payroll],
      [t("stockLoss"), pl.stockLoss],
    ];
    if (pl.cashShortage !== 0) pnl.push([t("cashShortage"), pl.cashShortage]);
    if (pl.transferFees !== 0) pnl.push([t("transferFees"), pl.transferFees]);
    if (pl.depreciation !== 0) pnl.push([t("depreciation"), pl.depreciation]);
    if (pl.financeCost !== 0) pnl.push([t("financeCost"), pl.financeCost]);
    if (pl.assetDisposalGain !== 0) pnl.push([t("assetDisposalGain"), pl.assetDisposalGain]);
    if (pl.otherIncome !== 0) pnl.push([t("otherIncome"), pl.otherIncome]);
    pnl.push([t("netProfit"), pl.netProfit], [t("totalCollections"), pl.collected], [t("contracted"), pl.contracted], [t("pipelineValue"), pl.pipeline]);
    m.sections.push({ title: t("netProfitReport"), kv: pnl, note: t("revenueRuleNote") });
    m.sections.push({
      title: t("expByCategory"),
      table: {
        headers: [t("category"), t("total"), t("timesCol"), t("shareCol"), t("onJobsCol")],
        rows: byCat.rows.map((r) => [r.category, r.total, r.count, pctOf(r.share), r.onJobs]),
        footer: [t("total"), byCat.total, byCat.count, "", byCat.onJobs],
        plain: [2],
      },
      note: t("expByCategoryNote"),
    });
    m.sections.push({
      title: t("payrollAnalysis"),
      kv: [
        [t("payrollBase"), pay.base],
        [t("overtimePay"), pay.overtime],
        [t("overtimeHours"), hrs(pay.otMin)],
        [t("otherAdditions"), pay.otherAdd],
        [t("latenessDeduction"), pay.late],
        [t("lateHours"), hrs(pay.lateMin)],
        [t("otherDeductions"), pay.otherDeduction],
        [t("payrollCost"), pay.cost],
      ],
      table: {
        headers: [t("month"), t("payrollCost"), t("overtimePay"), t("overtimeHours"), t("producedM2"), t("overtimePerM2")],
        rows: payTrend.map((r) => [r.month, r.cost, r.overtime, hrs(r.otMin), `${r.area}`, r.otPerM2]),
      },
      note: t("payrollAnalysisNote"),
    });
    m.sections.push({
      title: t("payByEmployee"),
      table: {
        headers: [t("employee"), t("monthsCol"), t("payrollBase"), t("overtimePay"), t("overtimeHours"), t("otherAdditions"), t("latenessDeduction"), t("otherDeductions"), t("payrollCost"), t("advanceRepaid"), t("netSalary")],
        rows: byEmp.map((e) => [e.name, e.months, e.base, e.overtime, hrs(e.otMin), e.otherAdd, e.late, e.otherDeduction, e.cost, e.advance, e.net]),
        footer: [
          t("total"), "",
          byEmp.reduce((a, e) => a + e.base, 0),
          byEmp.reduce((a, e) => a + e.overtime, 0),
          hrs(byEmp.reduce((a, e) => a + e.otMin, 0)),
          byEmp.reduce((a, e) => a + e.otherAdd, 0),
          byEmp.reduce((a, e) => a + e.late, 0),
          byEmp.reduce((a, e) => a + e.otherDeduction, 0),
          byEmp.reduce((a, e) => a + e.cost, 0),
          byEmp.reduce((a, e) => a + e.advance, 0),
          byEmp.reduce((a, e) => a + e.net, 0),
        ],
        plain: [1],
      },
      note: t("payByEmployeeNote"),
    });
    m.sections.push({
      title: t("equity"),
      kv: [
        [t("totalPosition"), eq.cash],
        [t("inventoryValue"), eq.inventoryValue],
        [t("workInProgress"), eq.workInProgress],
        [t("receivablesDelivered"), eq.receivables],
        [t("employeeAdvances"), eq.employeeAdvances],
        [t("supplierAdvancesAsset"), eq.supplierAdvances],
        [t("fixedAssetsBook"), eq.fixedAssets],
        [t("assets"), eq.assets],
        [t("payables"), eq.payables],
        [t("unpaidSalaries"), eq.unpaidSalaries],
        [t("customerAdvances"), eq.customerAdvances],
        [t("assetLoans"), eq.assetLoans],
        [t("liabilities"), eq.liabilities],
        [t("signedBacklog"), eq.backlog],
        [t("capitalIn"), eq.capitalIn],
        [t("drawing"), eq.drawings],
        [t("equity"), eq.equity],
      ],
    });
    m.sections.push({
      title: t("equityRecon"),
      kv: [...recLines, [t("recExpected"), rec.expected], [t("recActual"), rec.actual], [t("recDifference"), rec.difference]],
      note: balanced ? t("recBalanced") : t("recNotBalanced"),
    });
    m.sections.push({
      title: t("forecast"),
      kv: [
        [t("cashNow"), fc.cashNow],
        [t("toCollect"), fc.toCollect],
        [t("materialToSpend"), fc.materialToSpend],
        [t("payables"), fc.suppliersDue],
        [t("unpaidSalaries"), fc.salariesDue],
        [t("netExpected"), fc.netExpected],
        [t("projectedCash"), fc.projectedCash],
      ],
      table: {
        headers: [t("orderNumber"), t("customer"), t("status"), t("toCollect"), t("materialCost"), t("materialToSpend"), t("netExpected")],
        rows: fc.rows.map((r) => [
          r.order.number,
          custName(r.order.customerId),
          t(r.order.status),
          r.toCollect,
          r.materialSpent,
          r.unbudgeted ? "—" : r.materialToSpend,
          r.netExpected,
        ]),
      },
    });
    m.sections.push({
      title: t("receivablesAging"),
      table: {
        headers: [t("customer"), t("agingDue"), ...AGING_BUCKETS.map((b) => t(BUCKET_LABEL[b])), `${t("oldestLate")} (${t("daysUnit")})`, t("lastPaid")],
        rows: aging.rows.map((r) => [
          custName(r.customerId),
          r.total,
          ...AGING_BUCKETS.map((b) => r.buckets[b]),
          r.oldestDays,
          r.lastPaymentDate ?? t("neverPaid"),
        ]),
        footer: [t("total"), aging.total, ...AGING_BUCKETS.map((b) => aging.buckets[b]), "", ""],
      },
    });
    m.sections.push({
      title: t("jobProfitability"),
      table: {
        headers: [t("orderNumber"), t("customer"), t("total"), t("costFromStock"), t("costDirectPurchases"), t("costJobExpenses"), t("grossProfit"), t("margin"), t("jobOperating"), t("jobNetProfit"), t("netMarginCol")],
        rows: jobs.map((j) => [
          j.order.number,
          custName(j.order.customerId),
          j.order.total,
          j.materialsCost,
          j.directPurchasesCost,
          j.expensesCost,
          j.grossProfit,
          j.spent === 0 ? t("noCostsYet") : `${(j.grossMargin * 100).toFixed(0)}%`,
          j.op ? j.op.operating : "—",
          j.op ? j.op.netProfit : "—",
          j.op ? `${(j.op.netMargin * 100).toFixed(0)}%` : "—",
        ]),
        footer: [
          t("total"), "",
          jobs.reduce((a, j) => a + j.order.total, 0),
          jobs.reduce((a, j) => a + j.materialsCost, 0),
          jobs.reduce((a, j) => a + j.directPurchasesCost, 0),
          jobs.reduce((a, j) => a + j.expensesCost, 0),
          jobs.reduce((a, j) => a + j.grossProfit, 0),
          "",
          jobs.reduce((a, j) => a + (j.op?.operating ?? 0), 0),
          jobs.reduce((a, j) => a + (j.op?.netProfit ?? 0), 0),
          "",
        ],
      },
    });
    if (isPartner) {
      m.sections.push({
        title: t("salesBySalesperson"),
        table: {
          headers: [t("salesperson"), t("newCustomers"), t("wonDeals"), t("lostDeals"), t("conversion"), t("soldValue"), t("collectedValue"), t("openQuotesValue")],
          rows: sales.map((r) => [userName(r.owner), r.newCustomers, r.won, r.lost, pct(r.conversion), r.soldValue, r.collected, r.openQuotesValue]),
          footer: [
            t("total"),
            sales.reduce((a, r) => a + r.newCustomers, 0),
            sales.reduce((a, r) => a + r.won, 0),
            sales.reduce((a, r) => a + r.lost, 0),
            "",
            sales.reduce((a, r) => a + r.soldValue, 0),
            sales.reduce((a, r) => a + r.collected, 0),
            sales.reduce((a, r) => a + r.openQuotesValue, 0),
          ],
          plain: [1, 2, 3],
        },
        note: t("salesAttributionNote"),
      });
    }
    type BalRow = { c: { name: string; customerNo?: number }; total: number; paid: number; rem: number };
    const bal = (title: string, rows: BalRow[], numbered: boolean) => ({
      title,
      table: {
        headers: [t("name"), t("total"), t("paid"), t("remaining")],
        rows: rows.map((b) => [
          numbered && b.c.customerNo ? `${b.c.name} (${b.c.customerNo})` : b.c.name,
          b.total,
          b.paid,
          b.rem,
        ]),
        footer: [
          t("total"),
          rows.reduce((a, b) => a + b.total, 0),
          rows.reduce((a, b) => a + b.paid, 0),
          rows.reduce((a, b) => a + b.rem, 0),
        ],
      },
    });
    m.sections.push(bal(t("customerBalances"), custBalances, true));
    m.sections.push(bal(t("supplierBalances"), supBalances, false));
    return m;
  };

  const doPrint = () => {
    if (!printReport(buildModel(), lang)) toast.error(t("popupBlocked"));
  };
  const doExcel = () => {
    try {
      exportReportXlsx(buildModel(), lang);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      <PageHeader title={t("reports")} />

      <div className="card-surface p-3 mb-4 flex flex-wrap gap-2 items-end">
        {(["today", "week", "month", "custom"] as Range[]).map((r) => (
          <Button
            key={r}
            variant={range === r ? "default" : "outline"}
            size="sm"
            onClick={() => setRange(r)}
          >
            {t(
              r === "week"
                ? "thisWeek"
                : r === "month"
                  ? "thisMonth"
                  : r === "today"
                    ? "today"
                    : "custom",
            )}
          </Button>
        ))}
        {range === "custom" && (
          <>
            <div>
              <Label className="text-xs">{t("from")}</Label>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">{t("to")}</Label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
          </>
        )}
        <div className="ms-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={doPrint}>
            <Printer className="h-4 w-4 me-1" /> {t("print")}
          </Button>
          <Button variant="outline" size="sm" onClick={doExcel}>
            <FileSpreadsheet className="h-4 w-4 me-1" /> {t("exportExcel")}
          </Button>
        </div>
      </div>

      {tab === "profit" && (
        <>
      {/* ---- Month closing: one printable report for a whole month ---- */}
      <div className="card-surface p-3 mb-4 flex flex-wrap items-end gap-2" data-month-close>
        <div className="me-auto">
          <div className="font-semibold">{t("monthClose")}</div>
          <p className="text-xs text-muted-foreground">{t("monthCloseHint")}</p>
        </div>
        <MonthSelect value={closeOf} onChange={setCloseOf} lang={lang} />
        <Button size="sm" onClick={() => closeReport("print")} data-month-close-print>
          <Printer className="h-4 w-4 me-1" /> {t("print")}
        </Button>
        <Button variant="outline" size="sm" onClick={() => closeReport("excel")}>
          <FileSpreadsheet className="h-4 w-4 me-1" /> {t("exportExcel")}
        </Button>
        {canClose && !closedRow && monthEnded && (
          <Button size="sm" variant="secondary" onClick={() => toggleLock()} disabled={locking} data-close-month>
            <Lock className="h-4 w-4 me-1" /> {t("closeMonthBtn")}
          </Button>
        )}
        {isPartner && closedRow && (
          <Button size="sm" variant="outline" onClick={() => toggleLock()} disabled={locking} data-reopen-month>
            <LockOpen className="h-4 w-4 me-1" /> {t("reopenMonthBtn")}
          </Button>
        )}
        <Dialog open={!!check} onOpenChange={(v) => !v && setCheck(null)}>
          <DialogContent className="max-w-md" data-pre-close={check?.ok ? "ok" : "issues"}>
            <DialogHeader>
              <DialogTitle>
                {t("preCloseTitle")} — {closeOf}
              </DialogTitle>
            </DialogHeader>
            {check && (
              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between rounded-md border p-2" data-pre-close-recon={check.reconDiff}>
                  <span>{t("preCloseRecon")}</span>
                  {Math.abs(check.reconDiff) < 1 ? (
                    <span className="inline-flex items-center gap-1 text-success">
                      <CheckCircle2 className="h-4 w-4" /> {t("preCloseReconOk")}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-destructive">
                      <AlertTriangle className="h-4 w-4" /> {t("preCloseReconOff")}: {fmtMoney(check.reconDiff)}
                    </span>
                  )}
                </div>
                <div>
                  <div className="mb-1 font-medium">{t("preCloseCounts")}</div>
                  {check.accounts.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{t("preCloseNoAccounts")}</p>
                  ) : (
                    <ul className="divide-y rounded-md border">
                      {check.accounts.map((a) => {
                        const d = a.count?.diff ?? 0;
                        const good = !!a.count && Math.abs(d) < 0.005;
                        return (
                          <li key={a.id} className="flex items-center justify-between gap-2 p-2" data-pre-close-account={a.name} data-state={!a.count ? "none" : good ? "ok" : "diff"}>
                            <span className="truncate">{a.name}</span>
                            <span className={`inline-flex shrink-0 items-center gap-1 text-xs ${good ? "text-success" : !a.count ? "text-warning" : "text-destructive"}`}>
                              {good ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                              {!a.count
                                ? t("preCloseNoCount")
                                : good
                                  ? `${t("preCloseCountOk")} · ${a.count.date}`
                                  : `${t(d < 0 ? "preCloseShortage" : "preCloseSurplus")} ${fmtMoney(Math.abs(d))} · ${a.count.date}`}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {check.accounts.some((a) => !a.count) && (
                    <Link to="/treasury" className="mt-1 inline-block text-xs text-primary underline" data-pre-close-treasury>
                      {t("preCloseGoTreasury")}
                    </Link>
                  )}
                </div>
                <p className={`rounded-md p-2 text-xs ${check.ok ? "bg-success/10 text-success" : "bg-warning/10 text-warning"}`}>
                  {check.ok ? t("preCloseAllGood") : t("preCloseIssues")}
                </p>
                <p className="text-xs text-muted-foreground">{t("closeMonthConfirm")}</p>
              </div>
            )}
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setCheck(null)} data-pre-close-back>
                {t("preCloseBack")}
              </Button>
              <Button
                variant={check?.ok ? "default" : "destructive"}
                disabled={locking}
                onClick={() => lockAction(() => closeMonth(closeOf), "monthClosedToast")}
                data-pre-close-confirm
              >
                <Lock className="h-4 w-4 me-1" /> {t(check?.ok ? "closeMonthBtn" : "preCloseAnyway")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <div className="basis-full text-xs" data-month-lock={closedRow ? "closed" : "open"}>
          {closedRow ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-success/10 px-2 py-1 text-success">
              <Lock className="h-3.5 w-3.5" /> {t("monthIsClosed")} — {t("monthClosedOn")} {fmtDate(closedRow.closedAt)}
              {closedRow.closedBy && s.users.find((u) => u.id === closedRow.closedBy)
                ? ` · ${s.users.find((u) => u.id === closedRow.closedBy)!.name}`
                : ""}
            </span>
          ) : (
            <span className="text-muted-foreground">
              {t("monthIsOpen")}
              {canClose && !monthEnded ? ` — ${t("monthNotEnded")}` : ""}
            </span>
          )}
        </div>
      </div>

      {/* ---- Profit & loss: revenue starts at 'approved', cost is what was consumed ---- */}
      <h2 className="mb-1 font-semibold">{t("netProfitReport")}</h2>
      <p className="mb-3 text-xs text-muted-foreground" data-revenue-rule>{t("revenueRuleNote")}</p>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
        <StatCard label={t("revenue")} value={fmtMoney(pl.revenue)} tone="primary" />
        <StatCard
          label={t("cogs")}
          value={fmtMoney(pl.cogs)}
          tone="info"
          hint={t("materialCost")}
        />
        <StatCard
          label={t("grossProfit")}
          value={fmtMoney(pl.grossProfit)}
          hint={`${(pl.grossMargin * 100).toFixed(0)}% ${t("grossMargin")}`}
          tone={pl.grossProfit >= 0 ? "success" : "destructive"}
        />
        <StatCard label={t("totalExpenses")} value={fmtMoney(pl.expenses)} tone="warning" />
        <StatCard
          label={t("payroll")}
          value={fmtMoney(pl.payroll)}
          tone="warning"
          hint={pay.overtime > 0 ? `${t("overtimePay")} ${fmtMoney(pay.overtime)}` : undefined}
        />
        <StatCard
          label={t("stockLoss")}
          value={fmtMoney(pl.stockLoss)}
          tone={pl.stockLoss > 0 ? "destructive" : "default"}
          hint={t("stocktake")}
        />
        {pl.cashShortage !== 0 && (
          <StatCard
            label={t("cashShortage")}
            value={fmtMoney(pl.cashShortage)}
            tone={pl.cashShortage > 0 ? "destructive" : "success"}
            hint={t("cashCounts")}
          />
        )}
        {pl.transferFees !== 0 && <StatCard label={t("transferFees")} value={fmtMoney(pl.transferFees)} tone="warning" />}
        {pl.depreciation !== 0 && <StatCard label={t("depreciation")} value={fmtMoney(pl.depreciation)} tone="info" />}
        {pl.financeCost !== 0 && <StatCard label={t("financeCost")} value={fmtMoney(pl.financeCost)} tone="warning" />}
        {pl.assetDisposalGain !== 0 && (
          <StatCard
            label={t("assetDisposalGain")}
            value={fmtMoney(pl.assetDisposalGain)}
            tone={pl.assetDisposalGain > 0 ? "success" : "destructive"}
          />
        )}
        {pl.otherIncome !== 0 && (
          <div data-pl-other-income>
            <StatCard label={t("otherIncome")} value={fmtMoney(pl.otherIncome)} tone="success" hint={t("otherIncomeHint")} />
          </div>
        )}
        <StatCard
          label={t("netProfit")}
          value={fmtMoney(pl.netProfit)}
          tone={pl.netProfit >= 0 ? "success" : "destructive"}
        />
        <StatCard label={t("totalCollections")} value={fmtMoney(pl.collected)} tone="success" />
        <StatCard label={t("contracted")} value={fmtMoney(pl.contracted)} hint={t("contractedHint")} />
        <StatCard
          label={t("pipelineValue")}
          value={fmtMoney(pl.pipeline)}
          hint={t("quotation")}
        />
      </div>

      {/* ---- Where the money went, item by item ---- */}
      <h2 className="mt-8 mb-1 font-semibold" data-exp-by-cat>{t("expByCategory")}</h2>
      <p className="mb-3 text-xs text-muted-foreground">{t("expByCategoryNote")}</p>
      <div className="card-surface p-4 overflow-x-auto">
        {byCat.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noExpensesInPeriod")}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="text-start py-2">{t("category")}</th>
                <th className="text-start py-2">{t("total")}</th>
                <th className="text-start py-2">{t("timesCol")}</th>
                <th className="text-start py-2 min-w-28">{t("shareCol")}</th>
                <th className="text-start py-2">{t("onJobsCol")}</th>
              </tr>
            </thead>
            <tbody>
              {byCat.rows.map((r) => {
                const isOpen = openCat === r.category;
                return (
                  <Fragment key={r.category}>
                    <tr
                      className="border-t border-border cursor-pointer hover:bg-muted/40"
                      data-cat-row={r.category}
                      onClick={() => setOpenCat(isOpen ? null : r.category)}
                    >
                      <td className="py-2 font-medium">
                        <ChevronDown className={`inline h-4 w-4 me-1 transition-transform ${isOpen ? "" : "-rotate-90 rtl:rotate-90"}`} />
                        {r.category}
                      </td>
                      <td className="py-2 font-semibold">{fmtMoney(r.total)}</td>
                      <td className="py-2">{r.count}</td>
                      <td className="py-2">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-16 rounded bg-muted overflow-hidden">
                            <div className="h-full bg-primary" style={{ width: pctOf(r.share) }} />
                          </div>
                          <span className="text-xs text-muted-foreground">{pctOf(r.share)}</span>
                        </div>
                      </td>
                      <td className="py-2 text-muted-foreground">{r.onJobs ? fmtMoney(r.onJobs) : "—"}</td>
                    </tr>
                    {isOpen &&
                      r.items.map((e) => (
                        <tr key={e.id} className="bg-muted/30 text-xs" data-cat-item>
                          <td className="py-1.5 ps-7 text-muted-foreground">{fmtDate(e.date)}</td>
                          <td className="py-1.5">{fmtMoney(e.amount)}</td>
                          <td className="py-1.5" colSpan={2}>{e.description || "—"}</td>
                          <td className="py-1.5 text-muted-foreground">
                            {e.orderId ? (s.orders.find((o) => o.id === e.orderId)?.number ?? "—") : ""}
                          </td>
                        </tr>
                      ))}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-border font-semibold">
                <td className="py-2">{t("total")}</td>
                <td className="py-2" data-cat-total>{fmtMoney(byCat.total)}</td>
                <td className="py-2">{byCat.count}</td>
                <td />
                <td className="py-2">{byCat.onJobs ? fmtMoney(byCat.onJobs) : "—"}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>

        </>
      )}
      {tab === "staff" && (
        <>
      {/* ---- Payroll split: base, overtime, lateness (from the fingerprint sheet) ---- */}
      <h2 className="mt-8 mb-1 font-semibold" data-payroll-analysis>{t("payrollAnalysis")}</h2>
      <p className="mb-3 text-xs text-muted-foreground">{t("payrollAnalysisNote")}</p>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <StatCard label={t("payrollBase")} value={fmtMoney(pay.base)} />
        <StatCard label={t("overtimePay")} value={fmtMoney(pay.overtime)} tone="warning" hint={hrs(pay.otMin)} />
        <StatCard label={t("otherAdditions")} value={fmtMoney(pay.otherAdd)} />
        <StatCard label={t("latenessDeduction")} value={fmtMoney(pay.late)} tone="info" hint={hrs(pay.lateMin)} />
        <StatCard label={t("otherDeductions")} value={fmtMoney(pay.otherDeduction)} tone="info" />
        <StatCard label={t("payrollCost")} value={fmtMoney(pay.cost)} tone="primary" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3 mt-4">
        <div className="card-surface p-4 lg:col-span-2 overflow-x-auto">
          <div className="text-xs text-muted-foreground mb-2">{t("last6Months")}</div>
          <table className="w-full text-sm" data-payroll-trend>
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="text-start py-2">{t("month")}</th>
                <th className="text-start py-2">{t("payrollCost")}</th>
                <th className="text-start py-2">{t("overtimePay")}</th>
                <th className="text-start py-2">{t("vsPrevMonth")}</th>
                <th className="text-start py-2">{t("producedM2")}</th>
                <th className="text-start py-2">{t("overtimePerM2")}</th>
              </tr>
            </thead>
            <tbody>
              {payTrend.map((r, i) => {
                const prev = i > 0 ? payTrend[i - 1] : null;
                const diff = prev ? r.overtime - prev.overtime : null;
                return (
                  <tr key={r.month} className="border-t border-border">
                    <td className="py-2" dir="ltr">{r.month}</td>
                    <td className="py-2">{r.rows ? fmtMoney(r.cost) : "—"}</td>
                    <td className="py-2">
                      {r.rows ? fmtMoney(r.overtime) : "—"}
                      {r.otMin > 0 && <div className="text-[11px] text-muted-foreground">{hrs(r.otMin)}</div>}
                    </td>
                    <td className={`py-2 ${diff && diff > 0 ? "text-destructive" : diff && diff < 0 ? "text-emerald-600" : "text-muted-foreground"}`}>
                      {diff === null || !r.rows || !prev?.rows ? "—" : `${diff > 0 ? "+" : diff < 0 ? "−" : ""}${fmtMoney(Math.abs(diff))}`}
                    </td>
                    <td className="py-2" dir="ltr">{r.area ? `${r.area} m²` : "—"}</td>
                    <td className="py-2">{r.otPerM2 ? fmtMoney(r.otPerM2) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="card-surface p-4 space-y-4">
          {pay.fromAttendance === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noAttendanceYet")}</p>
          ) : (
            ([["topOvertime", topOt], ["topLate", topLate]] as const).map(([k, list]) => (
              <div key={k} data-top={k}>
                <div className="text-xs text-muted-foreground mb-1">{t(k)}</div>
                {list.length === 0 ? (
                  <div className="text-sm text-muted-foreground">—</div>
                ) : (
                  list.map((e) => (
                    <div key={e.employeeId} className="flex items-center justify-between py-1 text-sm">
                      <span>{e.name}</span>
                      <span className="text-muted-foreground">
                        {hrs(e.minutes)} · <span className="font-medium text-foreground">{fmtMoney(e.amount)}</span>
                      </span>
                    </div>
                  ))
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* ---- Payroll per employee over the period ---- */}
      <h3 className="mt-6 mb-1 font-semibold" data-pay-by-emp>{t("payByEmployee")}</h3>
      <p className="mb-3 text-xs text-muted-foreground">{t("payByEmployeeNote")}</p>
      <div className="card-surface p-4 overflow-x-auto">
        {byEmp.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noPayrollInPeriod")}</p>
        ) : (
          <table className="w-full text-sm whitespace-nowrap">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="text-start py-2 pe-3">{t("employee")}</th>
                <th className="text-start py-2 pe-3">{t("monthsCol")}</th>
                <th className="text-start py-2 pe-3">{t("payrollBase")}</th>
                <th className="text-start py-2 pe-3">{t("overtimePay")}</th>
                <th className="text-start py-2 pe-3">{t("otherAdditions")}</th>
                <th className="text-start py-2 pe-3">{t("latenessDeduction")}</th>
                <th className="text-start py-2 pe-3">{t("otherDeductions")}</th>
                <th className="text-start py-2 pe-3">{t("payrollCost")}</th>
                <th className="text-start py-2 pe-3">{t("advanceRepaid")}</th>
                <th className="text-start py-2">{t("netSalary")}</th>
              </tr>
            </thead>
            <tbody>
              {byEmp.map((e) => (
                <tr key={e.employeeId} className="border-t border-border" data-emp-row={e.name}>
                  <td className="py-2 pe-3 font-medium">
                    {e.name}
                    {e.unpaid > 0 && (
                      <span className="ms-2 text-[11px] text-destructive">{t("unpaidMonths")}: {e.unpaid}</span>
                    )}
                  </td>
                  <td className="py-2 pe-3">{e.months}</td>
                  <td className="py-2 pe-3">{fmtMoney(e.base)}</td>
                  <td className="py-2 pe-3">
                    {e.overtime ? fmtMoney(e.overtime) : "—"}
                    {e.otMin > 0 && <div className="text-[11px] text-muted-foreground">{hrs(e.otMin)}</div>}
                  </td>
                  <td className="py-2 pe-3">{e.otherAdd ? fmtMoney(e.otherAdd) : "—"}</td>
                  <td className="py-2 pe-3">
                    {e.late ? fmtMoney(e.late) : "—"}
                    {e.lateMin > 0 && <div className="text-[11px] text-muted-foreground">{hrs(e.lateMin)}</div>}
                  </td>
                  <td className="py-2 pe-3">{e.otherDeduction ? fmtMoney(e.otherDeduction) : "—"}</td>
                  <td className="py-2 pe-3 font-semibold">{fmtMoney(e.cost)}</td>
                  <td className="py-2 pe-3">{e.advance ? fmtMoney(e.advance) : "—"}</td>
                  <td className="py-2">{fmtMoney(e.net)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-border font-semibold">
                <td className="py-2 pe-3">{t("total")}</td>
                <td />
                <td className="py-2 pe-3">{fmtMoney(byEmp.reduce((a, e) => a + e.base, 0))}</td>
                <td className="py-2 pe-3">{fmtMoney(byEmp.reduce((a, e) => a + e.overtime, 0))}</td>
                <td className="py-2 pe-3">{fmtMoney(byEmp.reduce((a, e) => a + e.otherAdd, 0))}</td>
                <td className="py-2 pe-3">{fmtMoney(byEmp.reduce((a, e) => a + e.late, 0))}</td>
                <td className="py-2 pe-3">{fmtMoney(byEmp.reduce((a, e) => a + e.otherDeduction, 0))}</td>
                <td className="py-2 pe-3" data-emp-total>{fmtMoney(byEmp.reduce((a, e) => a + e.cost, 0))}</td>
                <td className="py-2 pe-3">{fmtMoney(byEmp.reduce((a, e) => a + e.advance, 0))}</td>
                <td className="py-2">{fmtMoney(byEmp.reduce((a, e) => a + e.net, 0))}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>

        </>
      )}
      {tab === "partners" && (
        <>
      {/* ---- What the business is actually worth to the three partners ---- */}
      <h2 className="mt-8 mb-3 font-semibold">{t("equity")}</h2>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card-surface p-4">
          <div className="text-xs text-muted-foreground mb-2">{t("assets")}</div>
          <Line label={t("totalPosition")} value={eq.cash} />
          <Line label={t("inventoryValue")} value={eq.inventoryValue} />
          <Line label={t("workInProgress")} value={eq.workInProgress} />
          <Line label={t("receivablesDelivered")} value={eq.receivables} />
          {eq.employeeAdvances > 0 && <Line label={t("employeeAdvances")} value={eq.employeeAdvances} />}
          {eq.supplierAdvances > 0 && <Line label={t("supplierAdvancesAsset")} value={eq.supplierAdvances} />}
          {eq.fixedAssets > 0 && <Line label={t("fixedAssetsBook")} value={eq.fixedAssets} />}
          <Total label={t("assets")} value={eq.assets} />
        </div>
        <div className="card-surface p-4">
          <div className="text-xs text-muted-foreground mb-2">{t("liabilities")}</div>
          <Line label={t("payables")} value={eq.payables} />
          <Line label={t("unpaidSalaries")} value={eq.unpaidSalaries} />
          <Line label={t("customerAdvances")} value={eq.customerAdvances} />
          {eq.assetLoans > 0 && <Line label={t("assetLoans")} value={eq.assetLoans} />}
          <Total label={t("liabilities")} value={eq.liabilities} />
          <div className="mt-3 border-t pt-2 text-xs text-muted-foreground" data-backlog>
            <Line label={t("signedBacklog")} value={eq.backlog} />
          </div>
        </div>
        <div className="card-surface p-4">
          <div className="text-xs text-muted-foreground mb-2">{t("equity")}</div>
          <div
            className={`text-3xl font-bold tracking-tight ${
              eq.equity >= 0 ? "text-success" : "text-destructive"
            }`}
          >
            {fmtMoney(eq.equity)}
          </div>
          <div className="mt-3 space-y-1">
            <Line label={t("capitalIn")} value={eq.capitalIn} />
            <Line label={t("drawing")} value={eq.drawings} />
          </div>
        </div>
      </div>

      {/* ---- Do the books hang together? ---- */}
      <h2 className="mt-8 mb-1 font-semibold">{t("equityRecon")}</h2>
      <p className="mb-3 text-xs text-muted-foreground">{t("equityReconNote")}</p>
      <div className="card-surface p-4" data-equity-recon>
        <div className="grid gap-x-8 md:grid-cols-2">
          <div>
            {recLines.map(([label, v]) => (
              <div key={label} className="flex items-center justify-between border-b border-dashed py-1.5 text-sm last:border-0">
                <span className="text-muted-foreground">{label}</span>
                <span className={`font-medium tabular-nums ${v < 0 ? "text-destructive" : ""}`}>
                  {v < 0 ? "− " : "+ "}
                  {fmtMoney(Math.abs(v))}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-4 space-y-1 md:mt-0">
            <Line label={t("recExpected")} value={rec.expected} />
            <Line label={t("recActual")} value={rec.actual} />
            <div
              className={`mt-2 flex items-center justify-between rounded-md p-3 text-sm font-bold ${balanced ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}
              data-recon-diff={balanced ? "0" : String(rec.difference)}
            >
              <span>{t("recDifference")}</span>
              <span className="tabular-nums">{fmtMoney(rec.difference)}</span>
            </div>
            <p className={`text-xs ${balanced ? "text-success" : "text-destructive"}`}>{balanced ? t("recBalanced") : t("recNotBalanced")}</p>
            {rec.stockByHand !== 0 && <p className="text-xs text-muted-foreground">{t("recStockByHandHint")}</p>}
            {rec.billsWithoutLines > 0 && <p className="text-xs text-warning">{t("recBillsWithoutLinesHint")}</p>}
          </div>
        </div>
      </div>

        </>
      )}
      {tab === "collect" && (
        <>
      {/* ---- Cash forecast from the order book ---- */}
      <h2 className="mt-8 mb-3 font-semibold">{t("forecast")}</h2>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
        <StatCard label={t("cashNow")} value={fmtMoney(fc.cashNow)} />
        <StatCard label={t("toCollect")} value={fmtMoney(fc.toCollect)} tone="success" />
        <StatCard
          label={t("materialToSpend")}
          value={fmtMoney(fc.materialToSpend)}
          tone="warning"
        />
        <StatCard label={t("payables")} value={fmtMoney(fc.suppliersDue)} tone="warning" />
        <StatCard label={t("unpaidSalaries")} value={fmtMoney(fc.salariesDue)} tone="warning" />
        <StatCard
          label={t("netExpected")}
          value={fmtMoney(fc.netExpected)}
          tone={fc.netExpected >= 0 ? "success" : "destructive"}
        />
        <StatCard
          label={t("projectedCash")}
          value={fmtMoney(fc.projectedCash)}
          tone="primary"
        />
      </div>

      {fc.unbudgetedCount > 0 && (
        <div className="card-surface border-warning/40 p-4 mt-3 text-sm">
          <div className="font-semibold">
            {t("unbudgetedJobs")}: {fc.unbudgetedCount}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t("unbudgetedHint")}</p>
        </div>
      )}

      {fc.rows.length > 0 && (
        <div className="card-surface overflow-x-auto mt-3">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("orderNumber")}</th>
                <th className="p-3 text-start">{t("customer")}</th>
                <th className="p-3 text-start">{t("status")}</th>
                <th className="p-3 text-start">{t("toCollect")}</th>
                <th className="p-3 text-start">{t("materialCost")}</th>
                <th className="p-3 text-start">{t("materialToSpend")}</th>
                <th className="p-3 text-start">{t("netExpected")}</th>
              </tr>
            </thead>
            <tbody>
              {fc.rows.map((r) => (
                <tr key={r.order.id} className="border-t border-border">
                  <td className="p-3 font-medium">{r.order.number}</td>
                  <td className="p-3">{custName(r.order.customerId)}</td>
                  <td className="p-3 text-muted-foreground">{t(r.order.status)}</td>
                  <td className="p-3 text-success">{fmtMoney(r.toCollect)}</td>
                  <td className="p-3 text-muted-foreground">
                    {fmtMoney(r.materialSpent)}
                  </td>
                  <td className="p-3 text-destructive">
                    {r.unbudgeted ? "—" : fmtMoney(r.materialToSpend)}
                  </td>
                  <td
                    className={`p-3 font-semibold ${
                      r.netExpected >= 0 ? "text-success" : "text-destructive"
                    }`}
                  >
                    {fmtMoney(r.netExpected)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ---- Receivables aging: what fell due on each job and is still unpaid ---- */}
      <h2 className="mt-8 mb-1 font-semibold">{t("receivablesAging")}</h2>
      <p className="mb-3 text-xs text-muted-foreground">{t("agingHint")}</p>
      {aging.rows.length === 0 ? (
        <div className="card-surface p-4 text-sm text-muted-foreground" data-aging-empty>{t("noLateReceivables")}</div>
      ) : (
        <div className="card-surface overflow-x-auto" data-aging>
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("customer")}</th>
                <th className="p-3 text-start">{t("agingDue")}</th>
                {AGING_BUCKETS.map((b) => (
                  <th key={b} className="p-3 text-start whitespace-nowrap">{t(BUCKET_LABEL[b])}</th>
                ))}
                <th className="p-3 text-start">{t("oldestLate")}</th>
                <th className="p-3 text-start">{t("lastPaid")}</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {aging.rows.map((r) => {
                const isOpen = openAging === r.customerId;
                return (
                  <Fragment key={r.customerId}>
                    <tr
                      className="border-t border-border cursor-pointer hover:bg-muted/30"
                      onClick={() => setOpenAging(isOpen ? null : r.customerId)}
                      data-aging-row={custName(r.customerId)}
                    >
                      <td className="p-3 font-medium">
                        <ChevronDown className={`inline h-3.5 w-3.5 me-1 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                        {custName(r.customerId)}
                      </td>
                      <td className="p-3 font-semibold whitespace-nowrap">{fmtMoney(r.total)}</td>
                      {AGING_BUCKETS.map((b) => (
                        <td
                          key={b}
                          className={`p-3 whitespace-nowrap ${r.buckets[b] > 0 ? (b === "b0" ? "" : b === "b30" ? "text-amber-700 dark:text-amber-400" : "font-semibold text-destructive") : "text-muted-foreground"}`}
                        >
                          {r.buckets[b] > 0 ? fmtMoney(r.buckets[b]) : "—"}
                        </td>
                      ))}
                      <td className={`p-3 whitespace-nowrap ${r.oldestDays > 60 ? "font-semibold text-destructive" : r.oldestDays > 30 ? "text-amber-700 dark:text-amber-400" : ""}`}>
                        {r.oldestDays} {t("daysUnit")}
                      </td>
                      <td className="p-3 whitespace-nowrap text-muted-foreground">{r.lastPaymentDate ? fmtDate(r.lastPaymentDate) : t("neverPaid")}</td>
                      <td className="p-3" onClick={(e) => e.stopPropagation()}>
                        <Link
                          to="/statement/$kind/$id"
                          params={{ kind: "customer", id: r.customerId }}
                          className="text-xs text-primary whitespace-nowrap"
                        >
                          {t("printStatement")} →
                        </Link>
                      </td>
                    </tr>
                    {isOpen &&
                      r.parts.map((p, i) => (
                        <tr key={`${p.order.id}-${p.milestone}`} className="bg-muted/20 text-xs" data-aging-part={i}>
                          <td className="p-2 ps-8">{p.order.number} · {t(`milestone_${p.milestone}` as TKey)}</td>
                          <td className="p-2">{fmtMoney(p.amount)}</td>
                          <td className="p-2 text-muted-foreground" colSpan={4}>{fmtDate(p.dueAt)}</td>
                          <td className="p-2">{p.days} {t("daysUnit")}</td>
                          <td className="p-2" colSpan={2} />
                        </tr>
                      ))}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot className="border-t-2 border-border font-semibold">
              <tr data-aging-total>
                <td className="p-3">{t("total")}</td>
                <td className="p-3 whitespace-nowrap">{fmtMoney(aging.total)}</td>
                {AGING_BUCKETS.map((b) => (
                  <td key={b} className="p-3 whitespace-nowrap">{fmtMoney(aging.buckets[b])}</td>
                ))}
                <td className="p-3" colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

        </>
      )}
      {tab === "profit" && (
        <>
      {/* ---- Operating cost per m²: the workshop's running cost shared over the metres delivered ---- */}
      <h2 className="mt-8 mb-1 font-semibold">{t("operatingCost")}</h2>
      <p className="mb-3 text-xs text-muted-foreground">{t("operatingCostHint")}</p>
      <div className="card-surface p-4" data-operating-cost={op.source ?? "none"}>
        {op.source !== "actual" && (
          <p className="mb-3 rounded-md bg-amber-500/10 p-2 text-sm text-amber-700 dark:text-amber-400" data-op-nodata>
            {op.source === "manual" ? t("opManualUsed") : t("opNoData")}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard
            label={t("operatingRate")}
            value={op.rate != null ? fmtMoney(op.rate) : "—"}
            tone="primary"
          />
          <StatCard
            label={t("minPricePerM2")}
            value={op.minPricePerM2 != null ? fmtMoney(op.minPricePerM2) : "—"}
            hint={t("minPriceHint")}
            tone="warning"
          />
          <StatCard label={t("avgPricePerM2")} value={op.pricePerM2 != null ? fmtMoney(op.pricePerM2) : "—"} />
          <StatCard
            label={t("breakevenM2")}
            value={op.breakevenM2 != null ? `${Math.ceil(op.breakevenM2)} ${t("m2Unit")}` : "—"}
            hint={t("breakevenHint")}
            tone="info"
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground" data-op-breakdown>
          <span>{op.months[0]} → {op.months[op.months.length - 1]}</span>
          <span>{t("opPayroll")}: {fmtMoney(op.payroll)}</span>
          <span>{t("opOverhead")}: {fmtMoney(op.overhead)}</span>
          <span>{t("depreciation")}: {fmtMoney(op.depreciation)}</span>
          <span>{t("monthlyWorkshopCost")}: {fmtMoney(op.monthlyPool)}</span>
          {op.directPerM2 != null && <span>{t("directPerM2")}: {fmtMoney(op.directPerM2)}</span>}
          <span>{t("opDeliveredArea")}: {op.area.toFixed(1)} {t("m2Unit")} ({op.jobsCount} {t("opJobs")})</span>
          {op.othersArea > 0 && <span data-op-others>{t("oiForOthers")}: {op.othersArea.toFixed(1)} {t("m2Unit")}</span>}
        </div>
        {isPartner && op.source !== "actual" && (
          <div className="mt-3 flex flex-wrap items-end gap-2" data-op-manual>
            <div>
              <Label>{t("opManualRate")}</Label>
              <Input type="number" min={0} className="w-40" value={manualRate} onChange={(e) => setManualRate(e.target.value)} />
            </div>
            <Button size="sm" variant="outline" onClick={() => saveManualRate()} data-op-manual-save>
              {t("save")}
            </Button>
          </div>
        )}
      </div>

      {/* ---- Job profitability: full cost per job, worst margin first (0023) ---- */}
      <h2 className="mt-8 mb-1 font-semibold">{t("jobProfitability")}</h2>
      <p className="mb-3 text-xs text-muted-foreground">{t("jobProfitabilityHint")}</p>
      {jobs.length === 0 ? (
        <div className="card-surface p-4 text-sm text-muted-foreground">{t("empty")}</div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("orderNumber")}</th>
                <th className="p-3 text-start">{t("customer")}</th>
                <th className="p-3 text-start">{t("total")}</th>
                <th className="p-3 text-start">{t("costFromStock")}</th>
                <th className="p-3 text-start">{t("costDirectPurchases")}</th>
                <th className="p-3 text-start">{t("costJobExpenses")}</th>
                <th className="p-3 text-start">{t("grossProfit")}</th>
                <th className="p-3 text-start">{t("margin")}</th>
                <th className="p-3 text-start">{t("jobOperating")}</th>
                <th className="p-3 text-start">{t("jobNetProfit")}</th>
                <th className="p-3 text-start">{t("netMarginCol")}</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.order.id} className="border-t border-border">
                  <td className="p-3 font-medium">{j.order.number}</td>
                  <td className="p-3">{s.customers.find((c) => c.id === j.order.customerId)?.name ?? "—"}</td>
                  <td className="p-3">{fmtMoney(j.order.total)}</td>
                  <td className="p-3 text-muted-foreground">{fmtMoney(j.materialsCost)}</td>
                  <td className="p-3 text-muted-foreground">{fmtMoney(j.directPurchasesCost)}</td>
                  <td className="p-3 text-muted-foreground">{fmtMoney(j.expensesCost)}</td>
                  <td className={`p-3 font-semibold ${j.grossProfit < 0 ? "text-destructive" : "text-success"}`}>
                    {fmtMoney(j.grossProfit)}
                  </td>
                  <td className={`p-3 ${j.spent === 0 ? "text-muted-foreground" : j.grossMargin < 0.15 ? "font-semibold text-destructive" : ""}`}>
                    {j.spent === 0 ? t("noCostsYet") : `${(j.grossMargin * 100).toFixed(0)}%`}
                  </td>
                  {j.op ? (
                    <>
                      <td className="p-3 text-muted-foreground" data-job-op>{fmtMoney(j.op.operating)}</td>
                      <td className={`p-3 font-semibold ${j.op.netProfit < 0 ? "text-destructive" : "text-success"}`} data-job-net>
                        {fmtMoney(j.op.netProfit)}
                      </td>
                      <td className={`p-3 ${j.op.netMargin < 0.05 ? "font-semibold text-destructive" : ""}`}>{(j.op.netMargin * 100).toFixed(0)}%</td>
                    </>
                  ) : (
                    <td className="p-3 text-xs text-muted-foreground" colSpan={3}>
                      {op.rate == null ? "—" : t("noArea")}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

        </>
      )}
      {/* ---- Sales by salesperson (partner only) ---- */}
      {isPartner && tab === "sales" && (
        <>
          <h2 className="mt-8 mb-1 font-semibold">{t("salesBySalesperson")}</h2>
          <p className="mb-3 text-xs text-muted-foreground">{t("salesAttributionNote")}</p>
          {sales.length === 0 ? (
            <div className="card-surface p-4 text-sm text-muted-foreground">{t("empty")}</div>
          ) : (
            <div className="card-surface overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="p-3 text-start">{t("salesperson")}</th>
                    <th className="p-3 text-start">{t("newCustomers")}</th>
                    <th className="p-3 text-start">{t("wonDeals")}</th>
                    <th className="p-3 text-start">{t("lostDeals")}</th>
                    <th className="p-3 text-start">{t("conversion")}</th>
                    <th className="p-3 text-start">{t("soldValue")}</th>
                    <th className="p-3 text-start">{t("collectedValue")}</th>
                    <th className="p-3 text-start">{t("openQuotesValue")}</th>
                  </tr>
                </thead>
                <tbody>
                  {sales.map((r) => (
                    <tr key={r.owner ?? "none"} className="border-t border-border">
                      <td className={`p-3 font-medium ${r.owner ? "" : "text-muted-foreground"}`}>{userName(r.owner)}</td>
                      <td className="p-3">{r.newCustomers}</td>
                      <td className="p-3 text-success">{r.won}</td>
                      <td className="p-3 text-destructive">{r.lost}</td>
                      <td className="p-3">{pct(r.conversion)}</td>
                      <td className="p-3 font-semibold">{fmtMoney(r.soldValue)}</td>
                      <td className="p-3 text-success">{fmtMoney(r.collected)}</td>
                      <td className="p-3 text-muted-foreground">{fmtMoney(r.openQuotesValue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === "collect" && (
        <>
      {/* ---- Who owes whom ---- */}
      <div className="grid lg:grid-cols-2 gap-4 mt-8">
        <div className="card-surface p-4">
          <h2 className="font-semibold mb-3">{t("customerBalances")}</h2>
          <BalanceTable rows={custBalances} t={t} />
        </div>
        <div className="card-surface p-4">
          <h2 className="font-semibold mb-3">{t("supplierBalances")}</h2>
          <BalanceTable rows={supBalances} t={t} />
        </div>
      </div>
        </>
      )}
    </div>
  );
}

function Line({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between py-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{fmtMoney(value)}</span>
    </div>
  );
}

function Total({ label, value }: { label: string; value: number }) {
  return (
    <div className="mt-2 flex items-center justify-between border-t border-border pt-2 text-sm">
      <span className="font-semibold">{label}</span>
      <span className="font-bold">{fmtMoney(value)}</span>
    </div>
  );
}

function BalanceTable({
  rows,
  t,
}: {
  rows: { c: { id: string; name: string }; total: number; paid: number; rem: number }[];
  t: (k: "name" | "total" | "paid" | "remaining" | "empty") => string;
}) {
  if (rows.length === 0) {
    return (
      <div className="py-8 text-center text-sm text-muted-foreground">
        {t("empty")}
      </div>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="text-start py-2">{t("name")}</th>
            <th className="text-start py-2">{t("total")}</th>
            <th className="text-start py-2">{t("paid")}</th>
            <th className="text-start py-2">{t("remaining")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.c.id} className="border-t border-border">
              <td className="py-2">{b.c.name}</td>
              <td className="py-2">{fmtMoney(b.total)}</td>
              <td className="py-2 text-success">{fmtMoney(b.paid)}</td>
              <td className="py-2 text-destructive">{fmtMoney(b.rem)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
