import { createFileRoute, Link } from "@tanstack/react-router";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { fmtDate, fmtMoney, startOfMonth } from "@/lib/format";
import { totalPosition } from "@/lib/treasury";
import { PageHeader, StatCard, EmptyState } from "@/components/ui-bits";
import { StatusBadge } from "@/components/StatusBadge";

export const Route = createFileRoute("/")({
  component: Dashboard,
});

function Dashboard() {
  const t = useT();
  const s = useStore((x) => x);

  const monthStart = startOfMonth();
  const monthOrders = s.orders.filter(
    (o) => new Date(o.date) >= monthStart && o.status !== "cancelled",
  );
  const totalSales = monthOrders.reduce((a, o) => a + o.total, 0);
  const totalCollections = s.payments
    .filter((p) => new Date(p.date) >= monthStart)
    .reduce((a, p) => a + p.amount, 0);
  const totalExpensesMonth = s.expenses
    .filter((e) => new Date(e.date) >= monthStart)
    .reduce((a, e) => a + e.amount, 0);
  const payrollMonth = s.payroll.reduce(
    (a, p) =>
      a +
      (p.month === new Date().toISOString().slice(0, 7)
        ? p.salary + p.bonus - p.deduction
        : 0),
    0,
  );
  const netProfit = totalSales - totalExpensesMonth - payrollMonth;

  const outstandingCustomers = s.orders
    .filter((o) => o.status !== "cancelled")
    .reduce((a, o) => a + (o.total - o.paid), 0);
  const outstandingSuppliers = s.purchases.reduce(
    (a, p) => a + (p.total - p.paid),
    0,
  );
  const inventoryValue = s.inventory.reduce(
    (a, i) => a + i.quantity * i.purchasePrice,
    0,
  );
  // Phase 1: how much money the workshop is actually holding right now.
  const cashPosition = totalPosition(s);
  const ordersInProduction = s.orders.filter(
    (o) => o.status === "in_production",
  ).length;
  const installations = s.orders.filter((o) => o.status === "installing").length;

  const recentOrders = [...s.orders]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 5);
  const recentExpenses = [...s.expenses]
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 5);
  const recentPayments = [...s.payments]
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 5);

  const custName = (id: string) =>
    s.customers.find((c) => c.id === id)?.name ?? "-";

  return (
    <div>
      <PageHeader title={t("dashboard")} />

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
        <StatCard
          label={t("totalPosition")}
          value={fmtMoney(cashPosition)}
          hint={t("treasury")}
          tone="primary"
        />
        <StatCard
          label={t("totalSales")}
          value={fmtMoney(totalSales)}
          tone="primary"
        />
        <StatCard
          label={t("totalCollections")}
          value={fmtMoney(totalCollections)}
          tone="success"
        />
        <StatCard
          label={t("totalExpenses")}
          value={fmtMoney(totalExpensesMonth + payrollMonth)}
          tone="warning"
        />
        <StatCard
          label={t("netProfit")}
          value={fmtMoney(netProfit)}
          tone={netProfit >= 0 ? "success" : "destructive"}
        />
        <StatCard
          label={t("outstandingCustomers")}
          value={fmtMoney(outstandingCustomers)}
          tone="info"
        />
        <StatCard
          label={t("outstandingSuppliers")}
          value={fmtMoney(outstandingSuppliers)}
          tone="destructive"
        />
        <StatCard
          label={t("inventoryValue")}
          value={fmtMoney(inventoryValue)}
        />
        <StatCard
          label={t("ordersInProduction")}
          value={String(ordersInProduction)}
          hint={`${installations} ${t("installationsInProgress")}`}
        />
      </div>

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
          <h2 className="font-semibold mb-3">{t("recentPayments")}</h2>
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
