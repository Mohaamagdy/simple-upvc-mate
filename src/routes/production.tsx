import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { CheckCircle2, Clock, Play, Printer, Square } from "lucide-react";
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
import { cuttingFileOf, printAttachment } from "@/lib/print-file";
import type { Order } from "@/lib/types";
import { useAuth } from "@/lib/auth";
import { SupervisorFloor, type FloorView } from "@/components/SupervisorFloor";
import { UsedWaiting } from "@/components/UsedMaterialsReview";

export const Route = createFileRoute("/production")({
  validateSearch: (q: Record<string, unknown>): FloorView => ({
    ...(typeof q.job === "string" && q.job ? { job: q.job } : {}),
    ...(q.step === "end" || q.step === "count" ? { step: q.step } : {}),
  }),
  component: Production,
});

/** The workshop's own page on a technician's phone; the office's page for everyone else (and before 0081). */
function Production() {
  const { profile } = useAuth();
  const floor = useStore((x) => !!x.floor);
  const view = Route.useSearch();
  const navigate = useNavigate();
  if (profile?.role === "technician" && floor)
    return <SupervisorFloor view={view} go={(v, replace) => void navigate({ to: "/production", search: v, replace })} />;
  return <OfficeProduction />;
}

/**
 * The shop floor. Two buttons, no typing.
 *
 * Start  → the job goes into production and the moment is stamped.
 * End    → the job is made, ready for installation, and that moment is stamped.
 *
 * Duration is then a fact, not an estimate.
 */
function OfficeProduction() {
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

  // The technicians' copy of the cutting file, printed as it is (0065).
  const printCutting = (o: Order) => {
    const f = cuttingFileOf(o.attachments);
    if (f) void printAttachment(f).catch((e) => toast.error(e instanceof Error ? e.message : String(e)));
  };
  const cuttingButton = (o: Order, full = false) =>
    cuttingFileOf(o.attachments) ? (
      <Button size="sm" variant="outline" className={full ? "mt-2 w-full" : ""} data-print-cutting onClick={() => printCutting(o)}>
        <Printer className="h-4 w-4 me-1" /> {t("printCutting")}
      </Button>
    ) : null;

  // Of the metres above: made for others, no installation (0078).
  const othersHint = (area: number) => (area > 0 ? `${t("oiForOthers")} ${area.toFixed(2)} m²` : undefined);

  const custName = (id: string) =>
    s.customers.find((c) => c.id === id)?.name ?? "—";

  const move = async (order: Order, to: "in_production" | "ready_for_installation") => {
    setBusy(order.id);
    try {
      await advanceOrder(order.id, to);
      if (to === "in_production" && cuttingFileOf(order.attachments))
        toast.success(t("productionStarted"), { action: { label: t("printCutting"), onClick: () => printCutting(order) }, duration: 10000 });
      else toast.success(to === "in_production" ? t("productionStarted") : t("productionEnded"));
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
          hint={othersHint(week.othersArea)}
          tone="success"
        />
        <StatCard
          label={`${t("producedArea")} · ${t("thisMonth")}`}
          value={`${month.area.toFixed(2)} m²`}
          hint={[`${month.jobs} ${t("jobs")}`, othersHint(month.othersArea)].filter(Boolean).join(" · ")}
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

      <UsedWaiting />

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
                onClick={() => move(o, "ready_for_installation")}
              >
                <Square className="h-4 w-4 me-1" /> {t("endProduction")}
              </Button>
              {cuttingButton(o, true)}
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
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={busy === o.id}
                        onClick={() => move(o, "in_production")}
                      >
                        <Play className="h-4 w-4 me-1" /> {t("startProduction")}
                      </Button>
                      {cuttingButton(o)}
                    </div>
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
