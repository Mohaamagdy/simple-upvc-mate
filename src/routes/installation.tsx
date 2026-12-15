import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { CheckCircle2, Clock, Play, Wrench } from "lucide-react";
import { useStore } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { advanceOrder } from "@/lib/db";
import { useT } from "@/lib/i18n";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, startOfMonth } from "@/lib/format";
import {
  fmtDuration,
  installationTime,
  installedInPeriod,
  isInstalling,
  isReadyToInstall,
} from "@/lib/production";
import { PageHeader, StatCard, EmptyState } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import type { Order } from "@/lib/types";

export const Route = createFileRoute("/installation")({
  component: Installation,
});

/**
 * The last mile. A job made in the workshop is not finished until it is on the
 * customer's wall — and marking it done is a real event, so it is stamped with
 * who said so and when.
 *
 * Marking a job installed also completes it, which is the point at which the
 * money still owed on it becomes genuinely overdue rather than "in progress".
 */
function Installation() {
  const t = useT();
  const s = useStore((x) => x);
  // The technician installs, but sees no money (0024) — their data has none anyway.
  const { profile } = useAuth();
  const showMoney = profile?.role !== "technician";
  const [busy, setBusy] = useState<string | null>(null);

  const ready = useMemo(() => s.orders.filter(isReadyToInstall), [s.orders]);
  const installing = useMemo(() => s.orders.filter(isInstalling), [s.orders]);
  const month = useMemo(
    () => installedInPeriod(s, { start: startOfMonth(), end: new Date() }),
    [s],
  );

  const custName = (id: string) =>
    s.customers.find((c) => c.id === id)?.name ?? "—";
  const custMobile = (id: string) =>
    s.customers.find((c) => c.id === id)?.mobile ?? "";
  const custAddress = (id: string) =>
    s.customers.find((c) => c.id === id)?.address ?? "";

  const move = async (order: Order, to: "installing" | "completed") => {
    if (to === "completed" && !(await confirmDialog(t("confirmInstalled")))) return;
    setBusy(order.id);
    try {
      await advanceOrder(order.id, to);
      toast.success(to === "installing" ? t("startInstallation") : t("markInstalled"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const outstanding = (o: Order) => Math.max(0, o.total - o.paid);

  return (
    <div>
      <PageHeader title={t("installation")} />
      <p className="mb-4 text-sm text-muted-foreground">{t("installationHint")}</p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label={t("ready_for_installation")} value={String(ready.length)} tone="warning" />
        <StatCard label={t("installingNow")} value={String(installing.length)} tone="primary" />
        <StatCard
          label={`${t("installedThisMonth")}`}
          value={String(month.jobs)}
          hint={`${month.area.toFixed(2)} m²`}
          tone="success"
        />
        {showMoney && (
          <StatCard
            label={t("outstandingOnSite")}
            value={fmtMoney(
              [...ready, ...installing].reduce((a, o) => a + outstanding(o), 0),
            )}
            tone="info"
          />
        )}
      </div>

      {/* ---- on site now: the only place "installed" can be pressed ---- */}
      <h2 className="mt-6 mb-3 font-semibold">{t("installingNow")}</h2>
      {installing.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {installing.map((o) => (
            <div key={o.id} className="card-surface border-primary/30 p-4">
              <div className="font-semibold">{o.number}</div>
              <div className="text-sm text-muted-foreground">
                {custName(o.customerId)} · {custMobile(o.customerId)}
              </div>
              {custAddress(o.customerId) && (
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {custAddress(o.customerId)}
                </div>
              )}
              <div className="mt-2 text-sm">
                {o.totalArea ?? 0} m²
                {showMoney && (
                  <>
                    {" · "}
                    <span className={outstanding(o) > 0 ? "text-destructive" : "text-success"}>
                      {t("remaining")}: {fmtMoney(outstanding(o))}
                    </span>
                  </>
                )}
              </div>
              <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                <Clock className="h-3.5 w-3.5" />
                {fmtDuration(installationTime(o))} · {t("since")}{" "}
                {fmtDate(o.installationStartedAt ?? "")}
              </div>
              <Button
                className="mt-3 w-full"
                disabled={busy === o.id}
                onClick={() => void move(o, "completed")}
              >
                <CheckCircle2 className="h-4 w-4 me-1" /> {t("markInstalled")}
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* ---- waiting for the crew ---- */}
      <h2 className="mt-6 mb-3 font-semibold">{t("ready_for_installation")}</h2>
      {ready.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("nothingReadyToInstall")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("orderNumber")}</th>
                <th className="p-3 text-start">{t("customer")}</th>
                <th className="p-3 text-start">{t("mobile")}</th>
                <th className="p-3 text-start">{t("address")}</th>
                <th className="p-3 text-start">{t("producedArea")}</th>
                <th className="p-3 text-start">{t("endedAt")}</th>
                {showMoney && <th className="p-3 text-start">{t("remaining")}</th>}
                <th className="p-3 text-start" />
              </tr>
            </thead>
            <tbody>
              {ready.map((o) => (
                <tr key={o.id} className="border-t border-border">
                  <td className="p-3 font-medium">{o.number}</td>
                  <td className="p-3">{custName(o.customerId)}</td>
                  <td className="p-3 text-muted-foreground">
                    {custMobile(o.customerId) || "—"}
                  </td>
                  <td className="p-3 text-muted-foreground">{custAddress(o.customerId) || "—"}</td>
                  <td className="p-3">{o.totalArea ?? 0} m²</td>
                  <td className="p-3 text-muted-foreground">
                    {fmtDate(o.productionEndedAt ?? "")}
                  </td>
                  {showMoney && (
                    <td
                      className={`p-3 font-medium ${
                        outstanding(o) > 0 ? "text-destructive" : "text-success"
                      }`}
                    >
                      {fmtMoney(outstanding(o))}
                    </td>
                  )}
                  <td className="p-3">
                    <Button
                      size="sm"
                      disabled={busy === o.id}
                      onClick={() => void move(o, "installing")}
                    >
                      <Play className="h-4 w-4 me-1" /> {t("startInstallation")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ---- finished ---- */}
      <h2 className="mt-6 mb-3 font-semibold">
        <span className="inline-flex items-center gap-2">
          <Wrench className="h-4 w-4" /> {t("installedThisMonth")}
        </span>
      </h2>
      <InstalledList showMoney={showMoney} />
    </div>
  );
}

function InstalledList({ showMoney }: { showMoney: boolean }) {
  const t = useT();
  const s = useStore((x) => x);

  const done = useMemo(
    () =>
      s.orders
        .filter((o) => o.installedAt)
        .sort((a, b) => new Date(b.installedAt ?? 0).getTime() - new Date(a.installedAt ?? 0).getTime())
        .slice(0, 10),
    [s.orders],
  );

  const custName = (id: string) =>
    s.customers.find((c) => c.id === id)?.name ?? "—";

  if (done.length === 0) {
    return (
      <div className="card-surface">
        <EmptyState>{t("empty")}</EmptyState>
      </div>
    );
  }

  return (
    <div className="card-surface overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            <th className="p-3 text-start">{t("orderNumber")}</th>
            <th className="p-3 text-start">{t("customer")}</th>
            <th className="p-3 text-start">{t("producedArea")}</th>
            <th className="p-3 text-start">{t("installedAt")}</th>
            {showMoney && <th className="p-3 text-start">{t("remaining")}</th>}
          </tr>
        </thead>
        <tbody>
          {done.map((o) => (
            <tr key={o.id} className="border-t border-border">
              <td className="p-3 font-medium">{o.number}</td>
              <td className="p-3">{custName(o.customerId)}</td>
              <td className="p-3">{o.totalArea ?? 0} m²</td>
              <td className="p-3 text-muted-foreground">
                {fmtDate(o.installedAt ?? "")}
              </td>
              {showMoney && (
                <td
                className={`p-3 font-medium ${
                  o.total - o.paid > 0 ? "text-destructive" : "text-success"
                }`}
              >
                {fmtMoney(Math.max(0, o.total - o.paid))}
              </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
