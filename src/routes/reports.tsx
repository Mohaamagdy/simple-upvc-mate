import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { fmtMoney, startOfMonth, startOfWeek } from "@/lib/format";
import {
  cashForecast,
  equitySnapshot,
  isSold,
  orderProfitability,
  profitAndLoss,
} from "@/lib/finance";
import { PageHeader, StatCard } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Range = "today" | "week" | "month" | "custom";

export const Route = createFileRoute("/reports")({
  component: Reports,
});

function Reports() {
  const t = useT();
  const s = useStore((x) => x);
  const [range, setRange] = useState<Range>("month");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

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
  const fc = useMemo(() => cashForecast(s), [s]);
  const jobs = useMemo(() => orderProfitability(s, period), [s, period]);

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
      </div>

      {/* ---- Profit & loss: revenue starts at 'approved', cost is what was consumed ---- */}
      <h2 className="mb-3 font-semibold">{t("netProfitReport")}</h2>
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
        <StatCard label={t("payroll")} value={fmtMoney(pl.payroll)} tone="warning" />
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
        <StatCard
          label={t("netProfit")}
          value={fmtMoney(pl.netProfit)}
          tone={pl.netProfit >= 0 ? "success" : "destructive"}
        />
        <StatCard label={t("totalCollections")} value={fmtMoney(pl.collected)} tone="success" />
        <StatCard
          label={t("pipelineValue")}
          value={fmtMoney(pl.pipeline)}
          hint={t("quotation")}
        />
      </div>

      {/* ---- What the business is actually worth to the three partners ---- */}
      <h2 className="mt-8 mb-3 font-semibold">{t("equity")}</h2>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card-surface p-4">
          <div className="text-xs text-muted-foreground mb-2">{t("assets")}</div>
          <Line label={t("totalPosition")} value={eq.cash} />
          <Line label={t("inventoryValue")} value={eq.inventoryValue} />
          <Line label={t("receivables")} value={eq.receivables} />
          <Total label={t("assets")} value={eq.assets} />
        </div>
        <div className="card-surface p-4">
          <div className="text-xs text-muted-foreground mb-2">{t("liabilities")}</div>
          <Line label={t("payables")} value={eq.payables} />
          <Line label={t("unpaidSalaries")} value={eq.unpaidSalaries} />
          <Total label={t("liabilities")} value={eq.liabilities} />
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

      {/* ---- Cash forecast from the order book ---- */}
      <h2 className="mt-8 mb-3 font-semibold">{t("forecast")}</h2>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <StatCard label={t("cashNow")} value={fmtMoney(fc.cashNow)} />
        <StatCard label={t("toCollect")} value={fmtMoney(fc.toCollect)} tone="success" />
        <StatCard
          label={t("materialToSpend")}
          value={fmtMoney(fc.materialToSpend)}
          tone="warning"
        />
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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
