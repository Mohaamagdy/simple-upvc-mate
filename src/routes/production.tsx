import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Factory, Plus, Trash2 } from "lucide-react";
import { useStore } from "@/lib/store";
import { addProductionLog, deleteProductionLog } from "@/lib/db";
import { useT } from "@/lib/i18n";
import { fmtDate, startOfMonth, startOfWeek, todayISO } from "@/lib/format";
import { openJobsProgress, producedInPeriod } from "@/lib/production";
import { PageHeader, StatCard, EmptyState } from "@/components/ui-bits";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";

export const Route = createFileRoute("/production")({
  component: Production,
});

function Production() {
  const t = useT();
  const s = useStore((x) => x);
  const [open, setOpen] = useState(false);

  const jobs = useMemo(() => openJobsProgress(s), [s]);
  const week = useMemo(
    () => producedInPeriod(s, { start: startOfWeek(), end: new Date() }),
    [s],
  );
  const month = useMemo(
    () => producedInPeriod(s, { start: startOfMonth(), end: new Date() }),
    [s],
  );

  const contracted = jobs.reduce((a, j) => a + j.contractedArea, 0);
  const made = jobs.reduce((a, j) => a + j.producedArea, 0);
  const remaining = jobs.reduce((a, j) => a + j.remainingArea, 0);

  const custName = (id: string) =>
    s.customers.find((c) => c.id === id)?.name ?? "—";

  const recent = useMemo(
    () =>
      [...s.productionLogs]
        .sort((a, b) => (a.date < b.date ? 1 : -1))
        .slice(0, 15),
    [s.productionLogs],
  );

  const orderNumber = (id: string) =>
    s.orders.find((o) => o.id === id)?.number ?? "—";

  const remove = async (id: string) => {
    if (!confirm(t("areYouSure"))) return;
    try {
      await deleteProductionLog(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      <PageHeader
        title={t("production")}
        action={
          <Button onClick={() => setOpen(true)} disabled={jobs.length === 0}>
            <Plus className="h-4 w-4 me-1" /> {t("logProduction")}
          </Button>
        }
      />

      <p className="mb-4 text-sm text-muted-foreground">{t("productionHint")}</p>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <StatCard label={t("contractedArea")} value={`${contracted.toFixed(2)} m²`} />
        <StatCard
          label={t("producedArea")}
          value={`${made.toFixed(2)} m²`}
          tone="success"
        />
        <StatCard
          label={t("remainingArea")}
          value={`${remaining.toFixed(2)} m²`}
          tone="warning"
        />
        <StatCard
          label={`${t("producedArea")} · ${t("thisWeek")}`}
          value={`${week.area.toFixed(2)} m²`}
          tone="info"
        />
        <StatCard
          label={`${t("producedArea")} · ${t("thisMonth")}`}
          value={`${month.area.toFixed(2)} m²`}
          tone="info"
        />
      </div>

      <h2 className="mt-6 mb-3 font-semibold">{t("openJobs")}</h2>
      {jobs.length === 0 ? (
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
                <th className="p-3 text-start">{t("status")}</th>
                <th className="p-3 text-start">{t("contractedArea")}</th>
                <th className="p-3 text-start">{t("producedArea")}</th>
                <th className="p-3 text-start">{t("progress")}</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.order.id} className="border-t border-border">
                  <td className="p-3 font-medium">{j.order.number}</td>
                  <td className="p-3">{custName(j.order.customerId)}</td>
                  <td className="p-3">
                    <StatusBadge status={j.order.status} />
                  </td>
                  <td className="p-3">
                    {j.contractedArea > 0 ? `${j.contractedArea} m²` : "—"}
                  </td>
                  <td className="p-3">{j.producedArea} m²</td>
                  <td className="p-3 min-w-40">
                    {j.contractedArea > 0 ? (
                      <div className="flex items-center gap-2">
                        <div className="h-2 flex-1 rounded-full bg-muted">
                          <div
                            className="h-2 rounded-full bg-primary"
                            style={{
                              width: `${Math.min(100, j.ratio * 100).toFixed(0)}%`,
                            }}
                          />
                        </div>
                        <span className="text-xs text-muted-foreground w-10 text-end">
                          {(j.ratio * 100).toFixed(0)}%
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {t("noAreaOnJob")}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="mt-6 mb-3 font-semibold">{t("recentProduction")}</h2>
      {recent.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("date")}</th>
                <th className="p-3 text-start">{t("orderNumber")}</th>
                <th className="p-3 text-start">{t("producedArea")}</th>
                <th className="p-3 text-start">{t("units")}</th>
                <th className="p-3 text-start">{t("notes")}</th>
                <th className="p-3 text-start" />
              </tr>
            </thead>
            <tbody>
              {recent.map((l) => (
                <tr key={l.id} className="border-t border-border">
                  <td className="p-3 text-muted-foreground">{fmtDate(l.date)}</td>
                  <td className="p-3 font-medium">{orderNumber(l.orderId)}</td>
                  <td className="p-3">{l.area} m²</td>
                  <td className="p-3">{l.units}</td>
                  <td className="p-3 text-muted-foreground">{l.note}</td>
                  <td className="p-3">
                    <Button variant="ghost" size="icon" onClick={() => remove(l.id)}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <LogDialog open={open} setOpen={setOpen} />
    </div>
  );
}

function LogDialog({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const t = useT();
  const s = useStore((x) => x);
  const jobs = useMemo(() => openJobsProgress(s), [s]);

  const [orderId, setOrderId] = useState("");
  const [date, setDate] = useState(todayISO());
  const [area, setArea] = useState(0);
  const [units, setUnits] = useState(0);
  const [note, setNote] = useState("");

  const selected = jobs.find((j) => j.order.id === orderId);

  const submit = async () => {
    if (!orderId || (area <= 0 && units <= 0)) {
      toast.error(t("chooseJobAndAmount"));
      return;
    }
    try {
      await addProductionLog({ orderId, date, area, units, note });
      setArea(0);
      setUnits(0);
      setNote("");
      setOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <Factory className="h-4 w-4" /> {t("logProduction")}
            </span>
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>{t("orders")}</Label>
            <Select value={orderId} onValueChange={setOrderId}>
              <SelectTrigger>
                <SelectValue placeholder={t("orderNumber")} />
              </SelectTrigger>
              <SelectContent>
                {jobs.map((j) => (
                  <SelectItem key={j.order.id} value={j.order.id}>
                    {j.order.number} — {j.producedArea}/{j.contractedArea} m²
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selected && selected.contractedArea > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t("remainingArea")}: {selected.remainingArea.toFixed(2)} m²
              </p>
            )}
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <Label>{t("date")}</Label>
              <Input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div>
              <Label>{t("producedArea")}</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={area}
                onChange={(e) => setArea(Number(e.target.value))}
              />
            </div>
            <div>
              <Label>{t("units")}</Label>
              <Input
                type="number"
                min="0"
                value={units}
                onChange={(e) => setUnits(Number(e.target.value))}
              />
            </div>
          </div>
          <div>
            <Label>{t("notes")}</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
          <Button onClick={submit}>{t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
