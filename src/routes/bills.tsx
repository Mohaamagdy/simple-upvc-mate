import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { FileText, Plus } from "lucide-react";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { fmtDate, fmtMoney } from "@/lib/format";
import { EmptyState, PageHeader, StatCard } from "@/components/ui-bits";
import { pendingJobLines } from "@/lib/finance";
import { PendingBills } from "@/components/PendingApprovals";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Kind = "materials" | "service";
type Status = "open" | "paid";
interface BillsSearch {
  supplier?: string;
  kind?: Kind;
  status?: Status;
  from?: string;
  to?: string;
  q?: string;
  /** Only bills with a line waiting for its job. */
  pending?: boolean;
}

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const isDate = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

/** Every supplier invoice in one place (materials and service), filtered by the link. */
export const Route = createFileRoute("/bills")({
  validateSearch: (s: Record<string, unknown>): BillsSearch => {
    const out: BillsSearch = {};
    if (str(s.supplier)) out.supplier = str(s.supplier);
    if (s.kind === "materials" || s.kind === "service") out.kind = s.kind;
    if (s.status === "open" || s.status === "paid") out.status = s.status;
    if (isDate(s.from)) out.from = isDate(s.from);
    if (isDate(s.to)) out.to = isDate(s.to);
    if (str(s.q)) out.q = str(s.q);
    if (s.pending === true || s.pending === "1" || s.pending === "true") out.pending = true;
    return out;
  },
  component: Bills,
});

const selectCls = "h-9 rounded-md border border-input bg-field focus:bg-card px-2 text-sm";
const ymd = (d: Date) => d.toLocaleDateString("en-CA");

function Bills() {
  const t = useT();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/bills" });
  const purchases = useStore((s) => s.purchases);
  const suppliers = useStore((s) => s.suppliers);
  const set = (patch: Partial<BillsSearch>) =>
    void navigate({ search: (cur: BillsSearch) => ({ ...cur, ...patch }), replace: true });

  const kindOf = (id: string): Kind => (suppliers.find((s) => s.id === id)?.kind === "service" ? "service" : "materials");
  const nameOf = (id: string) => suppliers.find((s) => s.id === id)?.name ?? "—";

  // Lines charged to a job not registered yet: linking them is optional, so only a filter shows them.
  const waiting = useMemo(() => pendingJobLines({ purchases }), [purchases]);
  const waitingBills = useMemo(() => new Set(waiting.map((l) => l.purchaseId)), [waiting]);

  const rows = useMemo(() => {
    const q = (search.q ?? "").trim().toLowerCase();
    return purchases
      .filter((p) => {
        if (search.supplier && p.supplierId !== search.supplier) return false;
        if (search.pending && !waitingBills.has(p.id)) return false;
        if (search.kind && kindOf(p.supplierId) !== search.kind) return false;
        const left = p.total - p.paid;
        if (search.status === "open" && left <= 0.005) return false;
        if (search.status === "paid" && left > 0.005) return false;
        if (search.from && p.date < search.from) return false;
        if (search.to && p.date > search.to) return false;
        if (q && !`${p.invoiceNo ?? ""} ${p.notes} ${nameOf(p.supplierId)}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.createdAt < b.createdAt ? 1 : -1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [purchases, suppliers, search, waitingBills]);

  const total = rows.reduce((a, p) => a + p.total, 0);
  const paid = rows.reduce((a, p) => a + p.paid, 0);
  const now = new Date();
  const monthFrom = ymd(new Date(now.getFullYear(), now.getMonth(), 1));
  const monthTo = ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  const filtered = Object.keys(search).length > 0;

  return (
    <div data-bills-page>
      <PageHeader
        title={t("bills")}
        action={
          <Button asChild disabled={suppliers.length === 0}>
            <Link to="/bills/new" search={search.supplier ? { supplier: search.supplier } : {}} data-new-bill>
              <Plus className="me-1 h-4 w-4" /> {t("addPurchase")}
            </Link>
          </Button>
        }
      />

      <PendingBills />

      <div className="card-surface mb-4 flex flex-wrap items-end gap-2 p-3" data-bills-filters>
        <select className={selectCls} value={search.supplier ?? ""} data-filter="supplier" onChange={(e) => set({ supplier: e.target.value || undefined })}>
          <option value="">{t("allSuppliers")}</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select className={selectCls} value={search.kind ?? ""} data-filter="kind" onChange={(e) => set({ kind: (e.target.value || undefined) as Kind | undefined })}>
          <option value="">{t("allKinds")}</option>
          <option value="materials">{t("kindMaterials")}</option>
          <option value="service">{t("serviceTag")}</option>
        </select>
        <select className={selectCls} value={search.status ?? ""} data-filter="status" onChange={(e) => set({ status: (e.target.value || undefined) as Status | undefined })}>
          <option value="">{t("allStatuses")}</option>
          <option value="open">{t("billOpen")}</option>
          <option value="paid">{t("billPaid")}</option>
        </select>
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          {t("from")}
          <Input type="date" className="h-9 w-36" value={search.from ?? ""} data-filter="from" onChange={(e) => set({ from: e.target.value || undefined })} />
        </label>
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          {t("to")}
          <Input type="date" className="h-9 w-36" value={search.to ?? ""} data-filter="to" onChange={(e) => set({ to: e.target.value || undefined })} />
        </label>
        <Button size="sm" variant="outline" data-filter="month" onClick={() => set({ from: monthFrom, to: monthTo })}>
          {t("thisMonth")}
        </Button>
        <Input
          className="h-9 min-w-[10rem] flex-1"
          placeholder={t("searchBills")}
          value={search.q ?? ""}
          data-filter="q"
          onChange={(e) => set({ q: e.target.value || undefined })}
        />
        {(waiting.length > 0 || search.pending) && (
          <Button
            size="sm"
            variant={search.pending ? "default" : "outline"}
            data-filter="pending"
            title={t("pendingCostsHint")}
            onClick={() => set({ pending: search.pending ? undefined : true })}
          >
            {t("waitingLink")} ({waiting.length})
          </Button>
        )}
        {filtered && (
          <Button size="sm" variant="ghost" data-filter="clear" onClick={() => navigate({ search: {}, replace: true })}>
            {t("clearFilters")}
          </Button>
        )}
      </div>

      <div className="mb-4 grid grid-cols-3 gap-3">
        <StatCard label={t("total")} value={fmtMoney(total)} />
        <StatCard label={t("paid")} value={fmtMoney(paid)} tone="success" />
        <StatCard label={t("remaining")} value={fmtMoney(total - paid)} tone="warning" />
      </div>

      {rows.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("date")}</th>
                <th className="p-3 text-start">{t("supplier")}</th>
                <th className="p-3 text-start">{t("total")}</th>
                <th className="p-3 text-start">{t("paid")}</th>
                <th className="p-3 text-start">{t("remaining")}</th>
                <th className="p-3 text-start" />
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const left = p.total - p.paid;
                return (
                  <tr
                    key={p.id}
                    className="cursor-pointer border-t border-border hover:bg-muted/40"
                    data-bill-row={p.id}
                    onClick={() => navigate({ to: "/bills/$id", params: { id: p.id } })}
                  >
                    <td className="p-3 text-muted-foreground">
                      {fmtDate(p.date)}
                      {p.invoiceNo && (
                        <div className="text-[11px]" dir="auto">
                          {t("invoiceNoShort")} {p.invoiceNo}
                        </div>
                      )}
                    </td>
                    <td className="p-3">
                      {nameOf(p.supplierId)}
                      {kindOf(p.supplierId) === "service" && (
                        <span className="ms-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{t("serviceTag")}</span>
                      )}
                      {waitingBills.has(p.id) && (
                        <span className="ms-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground" data-waiting-tag>
                          {t("waitingLink")}
                        </span>
                      )}
                      {p.isOpening && (
                        <span className="ms-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{t("openingBalanceTag")}</span>
                      )}
                    </td>
                    <td className="p-3 font-medium">{fmtMoney(p.total)}</td>
                    <td className="p-3 text-success">{fmtMoney(p.paid)}</td>
                    <td className={`p-3 ${left > 0.005 ? "text-destructive" : "text-muted-foreground"}`}>{fmtMoney(left)}</td>
                    <td className="p-3 text-muted-foreground">
                      {(p.attachments ?? []).length > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <FileText className="h-3.5 w-3.5" /> {(p.attachments ?? []).length}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
