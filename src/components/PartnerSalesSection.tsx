import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { fmtMoney } from "@/lib/format";
import { crmAlerts, isOpen } from "@/lib/crm";
import { StatCard } from "@/components/ui-bits";

const NONE = "__none__";

/** Start of the current month in local time, as an ISO string. */
function monthStart(): string {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
}

/**
 * Partner only. How the sales team is doing, and what needs the partner to act:
 * customers with no owner, and payments waiting to be confirmed.
 */
export function PartnerSalesSection() {
  const t = useT();
  const customers = useStore((s) => s.customers);
  const activities = useStore((s) => s.activities);
  const orders = useStore((s) => s.orders);
  const users = useStore((s) => s.users);
  const requests = useStore((s) => s.paymentRequests);

  const data = useMemo(() => {
    const since = monthStart();
    const alerts = crmAlerts(customers, activities);
    const overdue = new Set(alerts.overdue.map((c) => c.id));
    const uncontacted = new Set(alerts.uncontacted.map((c) => c.id));
    const thisMonth = (c: (typeof customers)[number]) => (c.stageChangedAt ?? "") >= since;

    type Row = { owner: string | null; open: number; overdue: number; uncontacted: number; won: number; lost: number };
    const rows = new Map<string, Row>();
    for (const c of customers) {
      const key = c.assignedTo ?? NONE;
      const r = rows.get(key) ?? { owner: c.assignedTo ?? null, open: 0, overdue: 0, uncontacted: 0, won: 0, lost: 0 };
      if (isOpen(c)) r.open++;
      if (overdue.has(c.id)) r.overdue++;
      if (uncontacted.has(c.id)) r.uncontacted++;
      if (c.stage === "won" && thisMonth(c)) r.won++;
      if (c.stage === "lost" && thisMonth(c)) r.lost++;
      rows.set(key, r);
    }

    const wonMonth = customers.filter((c) => c.stage === "won" && thisMonth(c)).length;
    const lostMonthList = customers.filter((c) => c.stage === "lost" && thisMonth(c));
    const decided = wonMonth + lostMonthList.length;

    // "Price — he wanted it cheaper" → "Price"
    const reasons = new Map<string, number>();
    for (const c of lostMonthList) {
      const key = (c.lostReason ?? "").split(" — ")[0] || "—";
      reasons.set(key, (reasons.get(key) ?? 0) + 1);
    }

    const quotes = orders.filter((o) => o.status === "quotation");
    const pending = requests.filter((p) => p.status === "pending");

    return {
      rows: [...rows.values()].sort((a, b) => b.open - a.open),
      wonMonth,
      lostMonth: lostMonthList.length,
      conversion: decided > 0 ? Math.round((wonMonth / decided) * 100) : null,
      reasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]),
      quotesCount: quotes.length,
      quotesValue: quotes.reduce((a, o) => a + o.total, 0),
      unassigned: customers.filter((c) => !c.assignedTo && isOpen(c)).length,
      pendingCount: pending.length,
      pendingValue: pending.reduce((a, p) => a + p.amount, 0),
    };
  }, [customers, activities, orders, requests]);

  const nameOf = (uid: string | null) =>
    uid ? (users.find((u) => u.id === uid)?.name ?? "—") : t("unassigned");

  return (
    <section className="mt-8">
      <h2 className="mb-3 text-lg font-bold">{t("salesSection")}</h2>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard
          label={t("openQuotesValue")}
          value={fmtMoney(data.quotesValue)}
          hint={`${data.quotesCount} ${t("openQuotes")}`}
          tone="primary"
        />
        <StatCard
          label={t("conversionThisMonth")}
          value={data.conversion === null ? "—" : `${data.conversion}%`}
          hint={`${data.wonMonth} ${t("stage_won")} · ${data.lostMonth} ${t("stage_lost")}`}
          tone={data.conversion === null ? "default" : data.conversion >= 50 ? "success" : "warning"}
        />
        <Link to="/customers" className="block">
          <StatCard
            label={t("unassignedCustomers")}
            value={String(data.unassigned)}
            tone={data.unassigned > 0 ? "warning" : "success"}
          />
        </Link>
        <Link to="/payments" className="block">
          <StatCard
            label={t("pendingPayments")}
            value={String(data.pendingCount)}
            hint={data.pendingCount > 0 ? fmtMoney(data.pendingValue) : undefined}
            tone={data.pendingCount > 0 ? "warning" : "success"}
          />
        </Link>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="card-surface overflow-x-auto p-4 lg:col-span-2">
          <h3 className="mb-2 font-semibold">{t("teamPerformance")}</h3>
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-2 text-start">{t("assignedTo")}</th>
                <th className="py-2 text-center">{t("openDeals")}</th>
                <th className="py-2 text-center">{t("overdueCol")}</th>
                <th className="py-2 text-center">{t("followUncontacted")}</th>
                <th className="py-2 text-center">{t("wonThisMonth")}</th>
                <th className="py-2 text-center">{t("lostThisMonth")}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.owner ?? NONE} className="border-t border-border">
                  <td className="py-2 font-medium">{nameOf(r.owner)}</td>
                  <td className="py-2 text-center">{r.open}</td>
                  <td className={`py-2 text-center ${r.overdue ? "font-semibold text-destructive" : "text-muted-foreground"}`}>
                    {r.overdue || "—"}
                  </td>
                  <td className={`py-2 text-center ${r.uncontacted ? "font-semibold text-amber-600" : "text-muted-foreground"}`}>
                    {r.uncontacted || "—"}
                  </td>
                  <td className="py-2 text-center text-green-700 dark:text-green-400">{r.won || "—"}</td>
                  <td className="py-2 text-center text-muted-foreground">{r.lost || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card-surface p-4">
          <h3 className="mb-2 font-semibold">{t("lostReasons")}</h3>
          {data.reasons.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noLostThisMonth")}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {data.reasons.map(([reason, n]) => (
                <li key={reason}>
                  <div className="flex justify-between">
                    <span>{reason}</span>
                    <span className="font-semibold">{n}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-muted">
                    <div
                      className="h-1.5 rounded-full bg-red-400"
                      style={{ width: `${(n / data.lostMonth) * 100}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
