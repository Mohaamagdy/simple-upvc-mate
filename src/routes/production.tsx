import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { CheckCircle2, Clock, Play, Square } from "lucide-react";
import { useStore } from "@/lib/store";
import { advanceOrder } from "@/lib/db";
import { useT } from "@/lib/i18n";
import { fmtDate, startOfMonth, startOfWeek } from "@/lib/format";
import {
  backlogArea,
  fmtDuration,
  installedInPeriod,
  isInProduction,
  isReadyToInstall,
  isWaitingToStart,
  producedInPeriod,
  productionTime,
} from "@/lib/production";
import { PageHeader, StatCard, EmptyState } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import type { Order } from "@/lib/types";

export const Route = createFileRoute("/production")({
  component: Production,
});

/**
 * The shop floor. Two buttons, no typing.
 *
 * Start  → the job goes into production and the moment is stamped.
 * End    → the job is made, ready for installation, and that moment is stamped.
 *
 * Duration is then a fact, not an estimate.
 */
function Production() {
  const t = useT();
  const s = useStore((x) => x);
  const [busy, setBusy] = useState<string | null>(null);

  const waiting = useMemo(() => s.orders.filter(isWaitingToStart), [s.orders]);
  const running = useMemo(() => s.orders.filter(isInProduction), [s.orders]);
  const made = useMemo(() => s.orders.filter(isReadyToInstall), [s.orders]);

  const week = useMemo(
    () => producedInPeriod(s, { start: startOfWeek(), end: new Date() }),
    [s],
  );
  const month = useMemo(
    () => producedInPeriod(s, { start: startOfMonth(), end: new Date() }),
    [s],
  );
  const installedMonth = useMemo(
    () => installedInPeriod(s, { start: startOfMonth(), end: new Date() }),
    [s],
  );
  const backlog = useMemo(() => backlogArea(s), [s]);

  const custName = (id: string) =>
    s.customers.find((c) => c.id === id)?.name ?? "—";

  const move = async (order: Order, to: "in_production" | "ready_for_installation") => {
    setBusy(order.id);
    try {
      await advanceOrder(order.id, to);
      toast.success(to === "in_production" ? t("productionStarted") : t("productionEnded"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader title={t("production")} />
      <p className="mb-4 text-sm text-muted-foreground">{t("productionHint")}</p>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <StatCard label={t("inProductionNow")} value={String(running.length)} tone="primary" />
        <StatCard
          label={`${t("producedArea")} · ${t("thisWeek")}`}
          value={`${week.area.toFixed(2)} m²`}
          tone="success"
        />
        <StatCard
          label={`${t("producedArea")} · ${t("thisMonth")}`}
          value={`${month.area.toFixed(2)} m²`}
          hint={`${month.jobs} ${t("jobs")}`}
          tone="success"
        />
        <StatCard
          label={t("avgProductionTime")}
          value={fmtDuration(month.avgProductionMs)}
          tone="info"
        />
        <StatCard
          label={t("backlog")}
          value={`${backlog.toFixed(2)} m²`}
          hint={`${installedMonth.jobs} ${t("installedThisMonth")}`}
          tone="warning"
        />
      </div>

      {/* ---- running: the only place End can be pressed ---- */}
      <h2 className="mt-6 mb-3 font-semibold">{t("inProductionNow")}</h2>
      {running.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {running.map((o) => (
            <div key={o.id} className="card-surface border-primary/30 p-4">
              <div className="font-semibold">{o.number}</div>
              <div className="text-sm text-muted-foreground">
                {custName(o.customerId)} · {o.totalArea ?? 0} m²
              </div>
              <div className="mt-3 flex items-center gap-2 text-sm">
                <Clock className="h-4 w-4 text-muted-foreground" />
                <span className="font-medium">{fmtDuration(productionTime(o))}</span>
                <span className="text-xs text-muted-foreground">
                  {t("since")} {fmtDate(o.productionStartedAt ?? "")}
                </span>
              </div>
              <Button
                className="mt-3 w-full"
                disabled={busy === o.id}
                onClick={() => void move(o, "ready_for_installation")}
              >
                <Square className="h-4 w-4 me-1" /> {t("endProduction")}
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* ---- waiting: the only place Start can be pressed ---- */}
      <h2 className="mt-6 mb-3 font-semibold">{t("waitingToStart")}</h2>
      {waiting.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("noApprovedJobs")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("orderNumber")}</th>
                <th className="p-3 text-start">{t("customer")}</th>
                <th className="p-3 text-start">{t("contractedArea")}</th>
                <th className="p-3 text-start">{t("date")}</th>
                <th className="p-3 text-start" />
              </tr>
            </thead>
            <tbody>
              {waiting.map((o) => (
                <tr key={o.id} className="border-t border-border">
                  <td className="p-3 font-medium">{o.number}</td>
                  <td className="p-3">{custName(o.customerId)}</td>
                  <td className="p-3">{o.totalArea ?? 0} m²</td>
                  <td className="p-3 text-muted-foreground">{fmtDate(o.date)}</td>
                  <td className="p-3">
                    <Button
                      size="sm"
                      disabled={busy === o.id}
                      onClick={() => void move(o, "in_production")}
                    >
                      <Play className="h-4 w-4 me-1" /> {t("startProduction")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ---- made: handed over to installation ---- */}
      <h2 className="mt-6 mb-3 font-semibold">{t("ready_for_installation")}</h2>
      {made.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("orderNumber")}</th>
                <th className="p-3 text-start">{t("customer")}</th>
                <th className="p-3 text-start">{t("producedArea")}</th>
                <th className="p-3 text-start">{t("productionTime")}</th>
                <th className="p-3 text-start">{t("endedAt")}</th>
              </tr>
            </thead>
            <tbody>
              {made.map((o) => (
                <tr key={o.id} className="border-t border-border">
                  <td className="p-3 font-medium">{o.number}</td>
                  <td className="p-3">{custName(o.customerId)}</td>
                  <td className="p-3">{o.totalArea ?? 0} m²</td>
                  <td className="p-3">{fmtDuration(productionTime(o))}</td>
                  <td className="p-3 text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                      {fmtDate(o.productionEndedAt ?? "")}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
