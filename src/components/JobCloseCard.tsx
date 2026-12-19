import { useMemo, useState } from "react";
import { Lock, LockOpen } from "lucide-react";
import { toast } from "sonner";
import { getState, useStore } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n";
import { closeJob, reopenJob } from "@/lib/db";
import { buildCloseSnapshot, canCloseJob, jobFinal } from "@/lib/job-close";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Order } from "@/lib/types";

const monthLabel = (m: string) => {
  const [y, mo] = m.split("-");
  return `${mo}/${y}`;
};

/**
 * Closing a job (0066): the partner's last look at what the job really cost
 * and earned, then a press that freezes it. Once closed the card shows the
 * frozen figures; only labor moves, until its month's payroll is in.
 */
export function JobCloseBox({ order }: { order: Order }) {
  const t = useT();
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const users = useStore((x) => x.users);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!order.closedAt && !(isPartner && canCloseJob(order))) return null;
  const closer = users.find((u) => u.id === order.closedBy)?.name ?? "";

  const doClose = async () => {
    setBusy(true);
    try {
      await closeJob(order.id, buildCloseSnapshot(getState(), order), profile?.id ?? null);
      toast.success(t("jobClosedDone"));
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const doReopen = async () => {
    if (!(await confirmDialog(t("jobReopenConfirm")))) return;
    setBusy(true);
    try {
      await reopenJob(order.id);
      toast.success(t("jobReopened"));
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {order.closedAt ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/40 bg-success/5 p-2.5 text-sm" data-job-closed>
          <span>
            <Lock className="me-1 inline h-3.5 w-3.5" />
            {t("jobClosedOn").replace("{date}", fmtDate(order.closedAt.slice(0, 10)))}
            {closer ? ` · ${closer}` : ""}
          </span>
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" data-job-close-open onClick={() => setOpen(true)}>
            {t("jobCloseCard")}
          </Button>
        </div>
      ) : (
        <Button size="sm" className="mt-2 w-full" data-job-close-open onClick={() => setOpen(true)}>
          <Lock className="me-1 h-4 w-4" /> {t("jobClose")}
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        {/* No inner scroll box: the card scrolls only when it is taller than the screen (a phone). */}
        <DialogContent className="max-w-lg overflow-y-auto overflow-x-hidden">
          <DialogHeader>
            <DialogTitle>
              {order.closedAt ? t("jobCloseCard") : t("jobClose")} — {order.number}
            </DialogTitle>
          </DialogHeader>
          <JobFinalTable order={order} />
          <DialogFooter className="gap-2">
            {order.closedAt ? (
              isPartner && (
                <Button variant="outline" disabled={busy} data-job-reopen onClick={() => void doReopen()}>
                  <LockOpen className="me-1 h-4 w-4" /> {t("jobReopen")}
                </Button>
              )
            ) : (
              <>
                <Button variant="outline" onClick={() => setOpen(false)}>{t("cancel")}</Button>
                <Button disabled={busy} data-job-close-confirm onClick={() => void doClose()}>
                  <Lock className="me-1 h-4 w-4" /> {t("jobCloseConfirm")}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function JobFinalTable({ order }: { order: Order }) {
  const t = useT();
  const s = useStore((x) => x);
  const f = useMemo(() => jobFinal(s, order), [s, order]);
  const row = (label: string, value: string, cls = "", hint?: string) => (
    <tr className={cls}>
      <td className="py-1 text-muted-foreground">
        {label}
        {hint && <div className="text-[11px]">{hint}</div>}
      </td>
      <td className="py-1 text-end font-medium">{value}</td>
    </tr>
  );
  const lab = f.labor;
  return (
    <div className="space-y-2 text-sm" data-job-final>
      <table className="w-full">
        <tbody>
          {row(t("jobRevenue"), fmtMoney(f.revenue))}
          {f.owed > 0.005 && row(t("jobStillOwed"), fmtMoney(f.owed), "text-amber-700 dark:text-amber-400")}
          <tr><td colSpan={2} className="pt-2 text-xs font-semibold">{t("jobDirectCost")}</td></tr>
          {row(
            t("jobMaterialsActual"),
            fmtMoney(f.materials),
            "",
            f.expectedTotal > 0
              ? `${t("expected")}: ${fmtMoney(f.expectedTotal)}${f.expectedFromFile ? ` (${t("expectedMaterialsFile")} ${fmtMoney(f.expectedMaterials)} + ${t("bomGlass")} ${fmtMoney(f.expectedGlass)})` : ""}`
              : undefined,
          )}
          {f.materialsDiff != null && f.materials > 0.005 &&
            row(t("expectedVsActual"), `${f.materialsDiff > 0 ? "+" : ""}${fmtMoney(f.materialsDiff)}`, f.materialsDiff > 0.005 ? "text-destructive" : "text-success")}
          {f.services > 0.005 && row(t("jobServicesCost"), fmtMoney(f.services))}
          {row(t("jobTotalCost"), fmtMoney(f.spent), "border-t border-border")}
          <tr><td colSpan={2} className="pt-2 text-xs font-semibold">{t("jobShares")}</td></tr>
          {lab &&
            row(
              t("jobLabor"),
              fmtMoney(lab.amount),
              "",
              `${lab.area.toFixed(1)} ${t("m2Unit")} × ${fmtMoney(lab.rate)} · ${lab.final ? t("jobLaborFinal").replace("{m}", monthLabel(lab.rateMonth)) : t("jobLaborEstimate").replace("{m}", monthLabel(lab.rateMonth))}`,
            )}
          {f.overheadRate != null &&
            row(
              f.overheadHasWages ? t("jobOperating") : t("jobOverhead"),
              fmtMoney(f.overhead),
              "",
              `${f.area.toFixed(1)} ${t("m2Unit")} × ${fmtMoney(f.overheadRate)}`,
            )}
          <tr className={`border-t border-border text-base font-semibold ${f.netProfit < 0 ? "text-destructive" : "text-success"}`}>
            <td className="pt-1.5">{t("jobNetProfit")}</td>
            <td className="pt-1.5 text-end">
              {fmtMoney(f.netProfit)} · {(f.netMargin * 100).toFixed(0)}%
            </td>
          </tr>
        </tbody>
      </table>
      {f.noTechs && <p className="text-[11px] text-amber-700 dark:text-amber-400">{t("jobNoTechsHint")}</p>}
      {!f.noTechs && !lab && f.overheadHasWages === false && (
        <p className="text-[11px] text-amber-700 dark:text-amber-400">{t("jobLaborUnknown")}</p>
      )}
      {lab && !lab.final && <p className="text-[11px] text-muted-foreground">{t("jobLaborEstimateHint")}</p>}
      {!f.closed && <p className="text-[11px] text-muted-foreground">{t("jobCloseHint")}</p>}
    </div>
  );
}
