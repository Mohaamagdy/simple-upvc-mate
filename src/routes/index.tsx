import { createFileRoute, Link } from "@tanstack/react-router";
import { receivablesAging } from "@/lib/aging";
import { useMemo } from "react";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { fmtDate, fmtMoney, startOfMonth } from "@/lib/format";
import { cashForecast, equitySnapshot, inPeriod, pendingJobLines, profitAndLoss } from "@/lib/finance";
import { isDelayed } from "@/lib/production";
import { PageHeader, StatCard, EmptyState } from "@/components/ui-bits";
import { StatusBadge } from "@/components/StatusBadge";
import { SalesDashboard } from "@/components/SalesDashboard";
import { PartnerSalesSection } from "@/components/PartnerSalesSection";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/")({
  component: Dashboard,
});

/** Sales get their own day; everyone else the business overview. */
function Dashboard() {
  const { profile } = useAuth();
  if (profile?.role === "sales") return <SalesDashboard />;
  return <OwnerDashboard isPartner={profile?.role === "partner"} />;
}

function OwnerDashboard({ isPartner }: { isPartner: boolean }) {
  const t = useT();
  const s = useStore((x) => x);

  // Every figure below comes from finance.ts / treasury.ts. The dashboard does
  // not do its own accounting — that is how the old "profit" number lied.
  const period = useMemo(
    () => ({ start: startOfMonth(), end: new Date() }),
    [],
  );
  const pl = useMemo(() => profitAndLoss(s, period), [s, period]);
  const eq = useMemo(() => equitySnapshot(s), [s]);
  const fc = useMemo(() => cashForecast(s), [s]);
  const aging = useMemo(() => receivablesAging(s), [s]);

  const ordersInProduction = s.orders.filter(
    (o) => o.status === "in_production",
  ).length;
  const installations = s.orders.filter((o) => o.status === "installing").length;
  // Signed but not started yet: shown under "in production" so 0 there is not a surprise.
  const approvedWaiting = s.orders.filter((o) => o.status === "approved").length;
  // Bills for a job with no contract linked yet count as cost the day bought.
  // Same rule as the cost figure above, so the two always agree.
  const unlinkedCost = useMemo(
    () => pendingJobLines(s).filter((l) => inPeriod(l.date, period)).reduce((a, l) => a + l.cost, 0),
    [s, period],
  );
  const delayedCount = s.orders.filter(isDelayed).length;

  const recentOrders = [...s.orders]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 5);
  const recentPayments = [...s.payments]
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 5);
  const recentExpenses = [...s.expenses]
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 5);

  const custName = (id: string) =>
    s.customers.find((c) => c.id === id)?.name ?? "-";

  // Drawings approved from a browser signed in to the app, last 60 days (0067): the partner should look.
  const staffApprovals = useMemo(() => {
    const since = Date.now() - 60 * 24 * 3600 * 1000;
    const fromLinks = s.drawingShares
      .filter((x) => x.status === "approved" && x.staffUser && x.respondedAt && new Date(x.respondedAt).getTime() >= since)
      .map((x) => ({ id: x.id, staffUser: x.staffUser!, at: x.respondedAt!, order: s.orders.find((o) => o.id === x.orderId) }));
    // Closed jobs keep the trace on the job once their links are deleted (0069).
    const fromJobs = s.orders
      .filter((o) => o.drawingsApproval?.staffUser && o.drawingsApproval.at && new Date(o.drawingsApproval.at).getTime() >= since)
      .filter((o) => !s.drawingShares.some((x) => x.orderId === o.id))
      .map((o) => ({ id: o.id, staffUser: o.drawingsApproval!.staffUser!, at: o.drawingsApproval!.at!, order: o }));
    return [...fromLinks, ...fromJobs].filter((x) => !!x.order);
  }, [s.drawingShares, s.orders]);

  return (
    <div>
      <PageHeader title={t("dashboard")} />

      {isPartner && staffApprovals.length > 0 && (
        <div className="card-surface mb-3 border-destructive/50 p-3 text-sm" data-staff-approvals>
          <div className="font-semibold text-destructive">{t("staffApprovalsTitle")}</div>
          <ul className="mt-1 space-y-0.5">
            {staffApprovals.map(({ id, staffUser, at, order }) => (
              <li key={id}>
                <Link to={order!.status === "quotation" ? "/quotations" : "/orders"} className="text-primary hover:underline">
                  {order!.number} · {custName(order!.customerId)}
                </Link>
                {" · "}
                {s.users.find((u) => u.id === staffUser)?.name ?? "—"} · {fmtDate(at.slice(0, 10))}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
        <StatCard
          label={t("totalPosition")}
          value={fmtMoney(eq.cash)}
          hint={t("treasury")}
          tone="primary"
        />
        <StatCard
          label={t("revenue")}
          value={fmtMoney(pl.revenue)}
          hint={`${fmtMoney(pl.contracted)} ${t("contracted")}`}
          tone="primary"
        />
        <StatCard
          label={t("cogs")}
          value={fmtMoney(pl.cogs)}
          hint={unlinkedCost > 0.005 ? `${t("unlinkedBills")}: ${fmtMoney(unlinkedCost)}` : undefined}
          tone="info"
        />
        <StatCard
          label={t("delayedJobs")}
          value={String(delayedCount)}
          hint={delayedCount > 0 ? t("delayedCloseHint") : undefined}
          tone={delayedCount > 0 ? "destructive" : "success"}
        />
        <StatCard
          label={t("suppliersDue")}
          value={fmtMoney(eq.payables)}
          tone={eq.payables > 0 ? "warning" : "default"}
        />
        <StatCard
          label={t("projectedCash")}
          value={fmtMoney(fc.projectedCash)}
          hint={fc.unbudgetedCount > 0 ? `${t("forecastAfterDues")} · ${fc.unbudgetedCount} ${t("noCostJobs")}` : t("forecastAfterDues")}
          tone="info"
        />
        <StatCard
          label={t("receivablesDelivered")}
          value={fmtMoney(eq.receivables)}
          hint={eq.customerAdvances > 0 ? `${fmtMoney(eq.customerAdvances)} ${t("customerAdvances")}` : undefined}
          tone="warning"
        />
        <Link to="/reports" className="block" data-late-card>
          <StatCard
            label={t("lateOver30")}
            value={fmtMoney(aging.over30)}
            hint={aging.over30Customers > 0 ? `${aging.over30Customers} ${t("lateCustomers")}` : t("noLateReceivables")}
            tone={aging.over30 > 0 ? "destructive" : "success"}
          />
        </Link>
        <StatCard
          label={t("ordersInProduction")}
          value={String(ordersInProduction)}
          hint={`${installations} ${t("installationsInProgress")}${approvedWaiting > 0 ? ` · ${approvedWaiting} ${t("approvedWaiting")}` : ""}`}
        />
      </div>

      {/* Partner only: how the sales team is doing (not shown to the accountant). */}
      {isPartner && <PartnerSalesSection />}

      <div className="grid lg:grid-cols-3 gap-4 mt-6">
        <div className="card-surface p-4 lg:col-span-2">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold">{t("recentOrders")}</h2>
            <Link to="/orders" className="text-xs text-primary">
              {t("view")} →
            </Link>
          </div>
          {recentOrders.length === 0 ? (
            <EmptyState>{t("empty")}</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="text-start">
                    <th className="text-start py-2">{t("orderNumber")}</th>
                    <th className="text-start py-2">{t("customer")}</th>
                    <th className="text-start py-2">{t("date")}</th>
                    <th className="text-start py-2">{t("total")}</th>
                    <th className="text-start py-2">{t("status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {recentOrders.map((o) => (
                    <tr key={o.id} className="border-t border-border">
                      <td className="py-2 font-medium">{o.number}</td>
                      <td className="py-2">{custName(o.customerId)}</td>
                      <td className="py-2 text-muted-foreground">
                        {fmtDate(o.date)}
                      </td>
                      <td className="py-2">{fmtMoney(o.total)}</td>
                      <td className="py-2">
                        <StatusBadge status={o.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card-surface p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold">{t("recentPayments")}</h2>
            <Link to="/treasury" className="text-xs text-primary">
              {t("treasury")} →
            </Link>
          </div>
          {recentPayments.length === 0 ? (
            <EmptyState>{t("empty")}</EmptyState>
          ) : (
            <ul className="space-y-2 text-sm">
              {recentPayments.map((p) => {
                const order = s.orders.find((o) => o.id === p.orderId);
                return (
                  <li
                    key={p.id}
                    className="flex items-center justify-between border-b border-border pb-2 last:border-0"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">
                        {order ? custName(order.customerId) : "-"}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {fmtDate(p.date)}
                      </div>
                    </div>
                    <div className="font-semibold text-success">
                      {fmtMoney(p.amount)}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="card-surface p-4 lg:col-span-3">
          <h2 className="font-semibold mb-3">{t("recentExpenses")}</h2>
          {recentExpenses.length === 0 ? (
            <EmptyState>{t("empty")}</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="text-start py-2">{t("date")}</th>
                    <th className="text-start py-2">{t("category")}</th>
                    <th className="text-start py-2">{t("description")}</th>
                    <th className="text-start py-2">{t("amount")}</th>
                  </tr>
                </thead>
                <tbody>
                  {recentExpenses.map((e) => (
                    <tr key={e.id} className="border-t border-border">
                      <td className="py-2 text-muted-foreground">
                        {fmtDate(e.date)}
                      </td>
                      <td className="py-2">{e.category}</td>
                      <td className="py-2">{e.description}</td>
                      <td className="py-2 font-medium">{fmtMoney(e.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
