import { useMemo, useState } from "react";
import { Phone } from "lucide-react";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { fmtDate, fmtMoney } from "@/lib/format";
import { ALL_STAGES, crmAlerts, localDay } from "@/lib/crm";
import type { Customer } from "@/lib/types";
import { CustomerDetail, StageBadge, actKey, stageKey } from "@/components/CustomerDetail";
import { MyTargetCard } from "@/components/SalesTargetCard";
import { PageHeader, StatCard } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Link } from "@tanstack/react-router";
import { MessageSquareWarning } from "lucide-react";
import { pendingChangeRequests } from "@/components/DrawingsApproval";
import { QUOTE_T } from "@/lib/i18n-quote";
import { useLang } from "@/lib/i18n";

/**
 * A salesperson's home: what to do today, who still needs a first call, and
 * where their deals stand. Everything here is already limited by the database
 * to their own customers.
 */
export function SalesDashboard() {
  const t = useT();
  const customers = useStore((s) => s.customers);
  const activities = useStore((s) => s.activities);
  const orders = useStore((s) => s.orders);
  const requests = useStore((s) => s.paymentRequests);
  const [viewId, setViewId] = useState<string | null>(null);

  const alerts = useMemo(() => crmAlerts(customers, activities), [customers, activities]);
  const todayWork = [...alerts.overdue, ...alerts.today];
  const today = localDay();

  const openQuotes = useMemo(() => orders.filter((o) => o.status === "quotation"), [orders]);
  const openQuotesValue = openQuotes.reduce((a, o) => a + o.total, 0);

  const stageCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of customers) m[c.stage ?? "lead"] = (m[c.stage ?? "lead"] ?? 0) + 1;
    return m;
  }, [customers]);

  const myPayments = useMemo(
    () =>
      [...requests].sort((a, b) =>
        a.status === b.status ? (a.date < b.date ? 1 : -1) : a.status === "pending" ? -1 : 1,
      ),
    [requests],
  );
  const orderOf = (id: string) => orders.find((o) => o.id === id);
  const customerOf = (id?: string) => customers.find((c) => c.id === id);

  const TaskTable = ({ rows, showAction = true }: { rows: Customer[]; showAction?: boolean }) => (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <tbody>
          {rows.map((c) => {
            const late = !!c.nextActionDate && c.nextActionDate < today;
            return (
              <tr key={c.id} className="border-t border-border first:border-0">
                <td className="py-2.5 pe-3">
                  <div className="font-medium">{c.name}{c.customerNo ? <span className="ms-1.5 font-mono text-[11px] text-muted-foreground" dir="ltr">#{c.customerNo}</span> : null}</div>
                  <div className="mt-0.5"><StageBadge stage={c.stage ?? "lead"} /></div>
                </td>
                {showAction && (
                  <td className={`py-2.5 pe-3 ${late ? "font-semibold text-destructive" : ""}`}>
                    {c.nextActionType ? t(actKey(c.nextActionType)) : "—"}
                    <div className="text-xs font-normal text-muted-foreground">
                      {c.nextActionDate ? fmtDate(c.nextActionDate) : ""}
                    </div>
                  </td>
                )}
                <td className="py-2.5 pe-3">
                  {c.mobile ? (
                    <a href={`tel:${c.mobile}`} className="inline-flex items-center gap-1 text-primary" dir="ltr">
                      <Phone className="h-3.5 w-3.5" /> {c.mobile}
                    </a>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="py-2.5 text-end">
                  <Button size="sm" variant="outline" onClick={() => setViewId(c.id)}>
                    {t("logActivity")}
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div>
      <PageHeader title={t("todayTasks")} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard
          label={t("followOverdue")}
          value={String(alerts.overdue.length)}
          tone={alerts.overdue.length > 0 ? "destructive" : "success"}
        />
        <StatCard
          label={t("followToday")}
          value={String(alerts.today.length)}
          tone={alerts.today.length > 0 ? "warning" : "default"}
        />
        <StatCard
          label={t("followUncontacted")}
          value={String(alerts.uncontacted.length)}
          tone={alerts.uncontacted.length > 0 ? "warning" : "default"}
        />
        <StatCard
          label={t("openQuotes")}
          value={String(openQuotes.length)}
          hint={fmtMoney(openQuotesValue)}
          tone="primary"
        />
      </div>

      <MyTargetCard />
      <ChangeRequestsCard />

      {/* ---- today: overdue first ---- */}
      <div className="card-surface mt-4 p-4">
        <h2 className="mb-2 font-semibold">{t("todayTasks")}</h2>
        {todayWork.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noFollowUps")}</p>
        ) : (
          <TaskTable rows={todayWork} />
        )}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="card-surface p-4">
          <h2 className="mb-2 font-semibold">{t("newNeedContact")}</h2>
          {alerts.uncontacted.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noFollowUps")}</p>
          ) : (
            <TaskTable rows={alerts.uncontacted} showAction={false} />
          )}
        </div>

        <div className="card-surface p-4">
          <h2 className="mb-2 font-semibold">{t("followUpcoming")}</h2>
          {alerts.upcoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noFollowUps")}</p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {alerts.upcoming.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => setViewId(c.id)}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start hover:bg-muted/60"
                  >
                    <span className="font-medium">{c.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {c.nextActionType ? t(actKey(c.nextActionType)) : ""} — {fmtDate(c.nextActionDate!)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* ---- where my deals stand ---- */}
      <div className="card-surface mt-4 p-4">
        <h2 className="mb-3 font-semibold">{t("myPipeline")}</h2>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {ALL_STAGES.map((st) => (
            <div key={st} className="rounded-lg border p-2 text-center">
              <div className="text-xl font-bold">{stageCounts[st] ?? 0}</div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">{t(stageKey(st))}</div>
            </div>
          ))}
        </div>
      </div>

      {/* ---- my recorded payments that aren't confirmed ---- */}
      {myPayments.length > 0 && (
        <div className="card-surface mt-4 p-4">
          <h2 className="mb-2 font-semibold">{t("myPayments")}</h2>
          <ul className="space-y-1.5 text-sm">
            {myPayments.map((p) => {
              const o = orderOf(p.orderId ?? "");
              const pending = p.status === "pending";
              return (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
                  <span className="font-medium">
                    {customerOf(o?.customerId)?.name ?? "—"} · {o?.number}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className={pending ? "" : "line-through"}>{fmtMoney(p.amount)}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        pending
                          ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                          : "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-200"
                      }`}
                    >
                      {pending ? t("paymentStatusPending") : t("paymentStatusRejected")}
                    </span>
                  </span>
                  {!pending && p.rejectionReason && (
                    <span className="w-full text-xs text-red-700 dark:text-red-300">
                      {t("rejectionReasonPrompt")}: {p.rejectionReason}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <CustomerDetail id={viewId} onClose={() => setViewId(null)} />
    </div>
  );
}

/** Customers' change requests on the drawings (0067): newest first, each opens its quotation. */
function ChangeRequestsCard() {
  const lang = useLang();
  const tq = QUOTE_T[lang];
  const orders = useStore((s) => s.orders);
  const drawingShares = useStore((s) => s.drawingShares);
  const rows = useMemo(() => pendingChangeRequests({ orders, drawingShares }), [orders, drawingShares]);
  const customers = useStore((s) => s.customers);
  if (!rows.length) return null;
  return (
    <div className="card-surface mt-4 border-amber-300 p-4" data-change-requests>
      <h2 className="mb-2 flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
        <MessageSquareWarning className="h-4 w-4" /> {tq.changeRequestsTitle} ({rows.length})
      </h2>
      <ul className="divide-y divide-border">
        {rows.map(({ order, share }) => (
          <li key={order.id} className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm">
            <div className="min-w-0">
              <div className="font-medium">
                {order.number} · {customers.find((c) => c.id === order.customerId)?.name ?? "—"}
                {share.respondedAt && <span className="ms-2 text-xs text-muted-foreground">{fmtDate(share.respondedAt.slice(0, 10))}</span>}
              </div>
              {share.changeNote && <div className="mt-0.5 text-muted-foreground">{share.changeNote}</div>}
            </div>
            <Button size="sm" variant="outline" asChild>
              <Link to="/quotations/$id" params={{ id: order.id }}>{tq.openQuote}</Link>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
