import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { FileSpreadsheet, HandCoins, Printer } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useLang, useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { addReferrerPayment } from "@/lib/db";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { exportReportXlsx, printReport, type ReportModel } from "@/lib/report-export";
import {
  referrerLabel,
  referrerOwingJobs,
  referrerStatement,
  splitOldestFirst,
  type RefFilters,
  type RefPayer,
  type RefSort,
  type RefStatusFilter,
} from "@/lib/referrers";
import type { OrderStatus } from "@/lib/types";
import { PageHeader } from "@/components/ui-bits";
import { StatusBadge } from "@/components/StatusBadge";
import { AccountSelect } from "@/components/AccountSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Search = RefFilters & { group?: boolean };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown) => (typeof v === "string" && DAY.test(v) ? v : undefined);
const STATUSES: OrderStatus[] = ["approved", "in_production", "ready_for_installation", "installing", "completed"];
const PAYERS: RefPayer[] = ["office", "customer"];
const SORTS: RefSort[] = ["newest", "oldest", "left", "total"];

/** كشف حساب an engineer / design office: its customers' jobs and payments, with filters (round 7). */
export const Route = createFileRoute("/referrers_/$id")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    from: day(s.from),
    to: day(s.to),
    customerId: typeof s.customerId === "string" && s.customerId ? s.customerId : undefined,
    status:
      s.status === "quotes" || STATUSES.includes(s.status as OrderStatus) ? (s.status as RefStatusFilter) : undefined,
    owingOnly: s.owingOnly === true || s.owingOnly === "true" ? true : undefined,
    payer: PAYERS.includes(s.payer as RefPayer) ? (s.payer as RefPayer) : undefined,
    sort: SORTS.includes(s.sort as RefSort) && s.sort !== "newest" ? (s.sort as RefSort) : undefined,
    group: s.group === true || s.group === "true" ? true : undefined,
  }),
  component: ReferrerStatementPage,
});

function ReferrerStatementPage() {
  const { id } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const t = useT();
  const lang = useLang();
  const { profile } = useAuth();
  const canPay = profile?.role === "partner" || profile?.role === "accountant";
  const s = useStore((x) => x);
  const [payOpen, setPayOpen] = useState(false);

  const r = s.referrers.find((x) => x.id === id) ?? null;
  const label = referrerLabel(r, lang);
  const customers = useMemo(
    () => s.customers.filter((c) => c.referrerId === id).sort((a, b) => a.name.localeCompare(b.name)),
    [s.customers, id],
  );
  const st = useMemo(() => referrerStatement(s, id, search), [s, id, search]);

  // Empty values stay out of the URL.
  const put = (patch: Partial<Search>) => {
    const next: Search = { ...search, ...patch };
    const clean = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined && v !== "" && v !== false)) as Search;
    void navigate({ search: clean, replace: true });
  };
  const back = () => {
    if (window.history.length > 1) router.history.back();
    else void navigate({ to: "/referrers" });
  };

  const today = todayISO();
  const monthStart = today.slice(0, 8) + "01";
  const yearStart = today.slice(0, 5) + "01-01";
  const [y, m] = today.split("-").map(Number);
  const lastY = m === 1 ? y - 1 : y;
  const lastM = m === 1 ? 12 : m - 1;
  const lastStart = `${lastY}-${String(lastM).padStart(2, "0")}-01`;
  const lastEnd = `${lastStart.slice(0, 8)}${String(new Date(Date.UTC(lastY, lastM, 0)).getUTCDate()).padStart(2, "0")}`;
  const presets: [string, string | undefined, string | undefined][] = [
    [t("fromStart"), undefined, undefined],
    [t("thisMonth"), monthStart, undefined],
    [t("stLastMonth"), lastStart, lastEnd],
    [t("stThisYear"), yearStart, undefined],
  ];
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-xs transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted"}`;
  const pick = "block h-9 rounded-md border border-input bg-field focus:bg-card px-2 text-sm";
  const filtered = !!(search.from || search.to || search.customerId || search.status || search.owingOnly || search.payer);

  const period = search.from ? `${fmtDate(search.from)} — ${fmtDate(search.to ?? today)}` : `${t("fromStart")} — ${fmtDate(search.to ?? today)}`;
  const model = (): ReportModel => ({
    title: `${t("referrerStatement")} — ${label}`,
    subtitle: period,
    fileName: `statement-referrer-${search.from || "all"}-${search.to || today}`,
    sections: [
      {
        title: t("referrerStatement"),
        kv: [
          [t("rsSold"), st.totals.sold],
          [t("rsPaidByOffice"), st.totals.paidByOffice],
          [t("rsPaidByCustomers"), st.totals.paidByCustomers],
          [t("remaining"), st.totals.left],
          [t("rsOpenQuotes"), st.totals.openQuotesValue],
        ],
      },
      {
        title: t("rsJobs"),
        table: {
          headers: [t("customer"), t("orderNumber"), t("date"), t("total"), t("rsPaidByOffice"), t("rsPaidByCustomers"), t("remaining")],
          rows: st.jobs.map((j) => [j.customerName, j.number, fmtDate(j.date), j.total, j.paidByOffice || null, j.paidByCustomer || null, j.sold ? j.left : null]),
          footer: [t("total"), "", "", st.jobs.reduce((a, j) => a + (j.sold ? j.total : 0), 0), st.totals.paidByOffice, st.totals.paidByCustomers, st.totals.left],
        },
      },
      {
        title: t("rsPayments"),
        table: {
          headers: [t("date"), t("customer"), t("orderNumber"), t("rsPayer"), t("receiptNo"), t("amount")],
          rows: st.payments.map((p) => [fmtDate(p.date), p.customerName, p.orderNumber, p.byOffice ? t("rsPayerOffice") : t("rsPayerCustomer"), p.receiptNo, p.amount]),
          footer: [t("total"), "", "", "", "", st.totals.paymentsShown],
          plain: [4],
        },
      },
    ],
  });
  const doPrint = () => {
    if (!printReport(model(), lang)) toast.error(t("popupBlocked"));
  };
  const doExcel = () => {
    try {
      exportReportXlsx(model(), lang);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  if (!r)
    return (
      <div className="card-surface p-6 text-center text-sm text-muted-foreground" data-rs-missing>
        {t("statementNotFound")}{" "}
        <button type="button" className="text-primary underline" onClick={back}>
          {t("back")}
        </button>
      </div>
    );

  // Jobs grouped by customer (when asked), each group with its subtotal.
  const groups = search.group
    ? [...new Set(st.jobs.map((j) => j.customerId))].map((cid) => ({ cid, jobs: st.jobs.filter((j) => j.customerId === cid) }))
    : [{ cid: "", jobs: st.jobs }];

  return (
    <div className="mx-auto max-w-6xl space-y-4" data-referrer-statement>
      <PageHeader
        title={label}
        subtitle={`${t("referrerStatement")} · ${period}`}
        action={
          <div className="flex gap-2">
            {canPay && (
              <Button onClick={() => setPayOpen(true)} data-rs-pay>
                <HandCoins className="h-4 w-4 me-1" /> {t("rsOfficePay")}
              </Button>
            )}
            <Button variant="outline" onClick={back} data-rs-back>
              {t("back")}
            </Button>
          </div>
        }
      />

      <div className="card-surface space-y-3 p-3" data-rs-filters>
        <div className="flex flex-wrap gap-1.5">
          {presets.map(([name, from, to]) => (
            <button
              key={name}
              type="button"
              className={chip((search.from ?? "") === (from ?? "") && (search.to ?? "") === (to ?? ""))}
              onClick={() => put({ from, to })}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <div>
            <Label className="text-xs">{t("from")}</Label>
            <Input type="date" value={search.from ?? ""} data-rs-from onChange={(e) => put({ from: e.target.value || undefined })} />
          </div>
          <div>
            <Label className="text-xs">{t("to")}</Label>
            <Input type="date" value={search.to ?? today} data-rs-to onChange={(e) => put({ to: !e.target.value || e.target.value === today ? undefined : e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">{t("customer")}</Label>
            <select className={`${pick} w-full`} value={search.customerId ?? ""} data-rs-customer onChange={(e) => put({ customerId: e.target.value || undefined })}>
              <option value="">{t("rsAllCustomers")}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <Label className="text-xs">{t("rsStatus")}</Label>
            <select className={`${pick} w-full`} value={search.status ?? ""} data-rs-status onChange={(e) => put({ status: (e.target.value || undefined) as RefStatusFilter | undefined })}>
              <option value="">{t("rsAllSold")}</option>
              {STATUSES.map((x) => (
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                <option key={x} value={x}>{t(x as any)}</option>
              ))}
              <option value="quotes">{t("rsOpenQuotes")}</option>
            </select>
          </div>
          <div>
            <Label className="text-xs">{t("rsPayer")}</Label>
            <select className={`${pick} w-full`} value={search.payer ?? ""} data-rs-payer onChange={(e) => put({ payer: (e.target.value || undefined) as RefPayer | undefined })}>
              <option value="">{t("stAll")}</option>
              <option value="office">{t("rsPayerOffice")}</option>
              <option value="customer">{t("rsPayerCustomer")}</option>
            </select>
          </div>
          <div>
            <Label className="text-xs">{t("rsSort")}</Label>
            <select className={`${pick} w-full`} value={search.sort ?? "newest"} data-rs-sort onChange={(e) => put({ sort: e.target.value === "newest" ? undefined : (e.target.value as RefSort) })}>
              {SORTS.map((x) => (
                <option key={x} value={x}>
                  {t(x === "newest" ? "rsSortNewest" : x === "oldest" ? "rsSortOldest" : x === "left" ? "rsSortLeft" : "rsSortTotal")}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={!!search.owingOnly} data-rs-owing onChange={(e) => put({ owingOnly: e.target.checked || undefined })} />
            {t("rsOwingOnly")}
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={!!search.group} data-rs-group onChange={(e) => put({ group: e.target.checked || undefined })} />
            {t("rsGroup")}
          </label>
          {filtered && (
            <button type="button" className="text-xs text-primary underline" onClick={() => void navigate({ search: {}, replace: true })}>
              {t("rsClear")}
            </button>
          )}
          <div className="ms-auto flex gap-2">
            <Button variant="outline" size="sm" onClick={doPrint} data-rs-print>
              <Printer className="h-4 w-4 me-1" /> {t("print")}
            </Button>
            <Button variant="outline" size="sm" onClick={doExcel} data-rs-excel>
              <FileSpreadsheet className="h-4 w-4 me-1" /> {t("exportExcel")}
            </Button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" data-rs-totals>
        <Tile label={t("rsSold")} value={fmtMoney(st.totals.sold)} sub={`${st.jobs.filter((j) => j.sold).length} ${t("rsJobs")} · ${st.totals.customers} ${t("customers")}`} />
        <Tile label={t("rsPaidByOffice")} value={fmtMoney(st.totals.paidByOffice)} tone="text-info" tint="bg-info/5" />
        <Tile label={t("rsPaidByCustomers")} value={fmtMoney(st.totals.paidByCustomers)} tone="text-success" tint="bg-success/5" />
        <Tile label={t("remaining")} value={fmtMoney(st.totals.left)} tone={st.totals.left > 0.005 ? "text-destructive" : ""} tint={st.totals.left > 0.005 ? "bg-destructive/5" : ""} />
        <Tile label={t("rsOpenQuotes")} value={fmtMoney(st.totals.openQuotesValue)} sub={String(st.totals.openQuotes)} />
      </div>

      <section>
        <h2 className="mb-1.5 text-sm font-semibold">
          {t("rsJobs")} <span className="font-normal text-muted-foreground">({st.jobs.length})</span>
        </h2>
        {st.jobs.length === 0 ? (
          <div className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">{t("rsNoJobs")}</div>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full min-w-[720px] text-sm" data-rs-jobs>
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className="p-2 text-start">{t("customer")}</th>
                  <th className="p-2 text-start">{t("orderNumber")}</th>
                  <th className="p-2 text-start">{t("date")}</th>
                  <th className="p-2 text-start">{t("status")}</th>
                  <th className="p-2 text-start">{t("total")}</th>
                  <th className="p-2 text-start">{t("rsPaidByOffice")}</th>
                  <th className="p-2 text-start">{t("rsPaidByCustomers")}</th>
                  <th className="p-2 text-start">{t("remaining")}</th>
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g.cid || "all"}>
                  {g.jobs.map((j, i) => (
                    <tr key={j.id} className="border-t border-border hover:bg-muted/30" data-rs-job={j.number}>
                      <td className="p-2 font-medium">{search.group && i > 0 ? "" : j.customerName}</td>
                      <td className="p-2">{j.number}</td>
                      <td className="whitespace-nowrap p-2">{fmtDate(j.date)}</td>
                      <td className="p-2"><StatusBadge status={j.status} /></td>
                      <td className="whitespace-nowrap p-2">{fmtMoney(j.total)}</td>
                      <td className="whitespace-nowrap p-2 text-info">{j.paidByOffice ? fmtMoney(j.paidByOffice) : ""}</td>
                      <td className="whitespace-nowrap p-2 text-success">{j.paidByCustomer ? fmtMoney(j.paidByCustomer) : ""}</td>
                      <td className={`whitespace-nowrap p-2 font-semibold ${j.left > 0.005 ? "text-destructive" : "text-muted-foreground"}`}>
                        {j.sold ? fmtMoney(j.left) : "—"}
                      </td>
                    </tr>
                  ))}
                  {search.group && g.jobs.length > 1 && (
                    <tr className="border-t border-border bg-muted/30 text-xs font-semibold" data-rs-subtotal>
                      <td className="p-2" colSpan={4}>{t("rsSubtotal")}</td>
                      <td className="p-2">{fmtMoney(g.jobs.reduce((a, j) => a + j.total, 0))}</td>
                      <td className="p-2">{fmtMoney(g.jobs.reduce((a, j) => a + j.paidByOffice, 0))}</td>
                      <td className="p-2">{fmtMoney(g.jobs.reduce((a, j) => a + j.paidByCustomer, 0))}</td>
                      <td className="p-2">{fmtMoney(g.jobs.reduce((a, j) => a + j.left, 0))}</td>
                    </tr>
                  )}
                </tbody>
              ))}
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-1.5 text-sm font-semibold">
          {t("rsPayments")} <span className="font-normal text-muted-foreground">({st.payments.length} · {fmtMoney(st.totals.paymentsShown)})</span>
        </h2>
        {st.payments.length === 0 ? (
          <div className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">{t("rsNoPayments")}</div>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full min-w-[640px] text-sm" data-rs-payments>
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className="p-2 text-start">{t("date")}</th>
                  <th className="p-2 text-start">{t("customer")}</th>
                  <th className="p-2 text-start">{t("orderNumber")}</th>
                  <th className="p-2 text-start">{t("rsPayer")}</th>
                  <th className="p-2 text-start">{t("receiptNo")}</th>
                  <th className="p-2 text-start">{t("amount")}</th>
                </tr>
              </thead>
              <tbody>
                {st.payments.map((p) => (
                  <tr key={p.id} className="border-t border-border" data-rs-payment={p.byOffice ? "office" : "customer"}>
                    <td className="whitespace-nowrap p-2">{fmtDate(p.date)}</td>
                    <td className="p-2">{p.customerName}</td>
                    <td className="p-2">{p.orderNumber}</td>
                    <td className="p-2">
                      <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${p.byOffice ? "bg-info/15 text-info" : "bg-success/15 text-success"}`}>
                        {p.byOffice ? t("rsPayerOffice") : t("rsPayerCustomer")}
                      </span>
                      {p.note && <span className="ms-1.5 text-xs text-muted-foreground">{p.note}</span>}
                    </td>
                    <td className="p-2 font-mono text-xs">{p.receiptNo ?? "—"}</td>
                    <td className="whitespace-nowrap p-2 font-semibold">{fmtMoney(p.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canPay && <OfficePayDialog open={payOpen} onClose={() => setPayOpen(false)} referrerId={id} label={label} />}
    </div>
  );
}

function Tile({ label, value, sub, tone = "", tint = "" }: { label: string; value: string; sub?: string; tone?: string; tint?: string }) {
  return (
    <div className={`rounded-lg border border-border p-3 ${tint}`}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`mt-0.5 text-base font-bold ${tone}`}>{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** One payment from the office, split over its customers' owed jobs; each part lands on its job. */
function OfficePayDialog({ open, onClose, referrerId, label }: { open: boolean; onClose: () => void; referrerId: string; label: string }) {
  const t = useT();
  const s = useStore((x) => x);
  const jobs = useMemo(() => referrerOwingJobs(s, referrerId), [s, referrerId]);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayISO());
  const [accountId, setAccountId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [split, setSplit] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);

  const total = Number(amount) || 0;
  const allocated = Math.round(Object.values(split).reduce((a, v) => a + (v || 0), 0) * 100) / 100;
  const rest = Math.round((total - allocated) * 100) / 100;
  const over = jobs.some((j) => (split[j.id] ?? 0) > j.left + 0.005);

  const reset = () => {
    setAmount("");
    setDate(todayISO());
    setAccountId(null);
    setNote("");
    setSplit({});
  };
  const save = async () => {
    if (total <= 0) return toast.error(t("rsMustMatch"));
    if (Math.abs(rest) > 0.005 || over) return toast.error(over ? t("rsOverAllocated") : t("rsMustMatch"));
    if (!accountId) return toast.error(t("chooseAccount"));
    setSaving(true);
    try {
      const n = await addReferrerPayment({
        referrerId,
        date,
        accountId,
        note: [`${t("paidByWho")} ${label}`, note.trim()].filter(Boolean).join(" · "),
        splits: jobs.map((j) => ({ orderId: j.id, amount: split[j.id] ?? 0 })),
      });
      toast.success(t("rsSaved").replace("{n}", String(n)));
      reset();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" data-office-pay>
        <DialogHeader>
          <DialogTitle>
            {t("rsOfficePay")} · {label}
          </DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">{t("rsOfficePayHint")}</p>
        {jobs.length === 0 ? (
          <div className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">{t("rsNothingOwed")}</div>
        ) : (
          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-3">
              <div>
                <Label>{t("amount")}</Label>
                <Input type="number" min={0} value={amount} data-op-amount onChange={(e) => setAmount(e.target.value)} />
              </div>
              <div>
                <Label>{t("date")}</Label>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value || todayISO())} />
              </div>
              <AccountSelect value={accountId} onChange={setAccountId} />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Button size="sm" variant="outline" disabled={total <= 0} onClick={() => setSplit(splitOldestFirst(jobs, total))} data-op-auto>
                {t("rsSplitOldest")}
              </Button>
              <span className={`text-xs ${Math.abs(rest) > 0.005 || over ? "text-destructive" : "text-muted-foreground"}`} data-op-rest>
                {over ? t("rsOverAllocated") : rest < -0.005 ? t("rsOverAllocated") : `${t("rsUnallocated")}: ${fmtMoney(Math.max(0, rest))}`}
              </span>
            </div>
            <div className="max-h-[40vh] overflow-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                  <tr>
                    <th className="p-2 text-start">{t("customer")}</th>
                    <th className="p-2 text-start">{t("orderNumber")}</th>
                    <th className="p-2 text-start">{t("remaining")}</th>
                    <th className="p-2 text-start">{t("amount")}</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((j) => (
                    <tr key={j.id} className="border-t border-border" data-op-job={j.number}>
                      <td className="p-2">{j.customerName}</td>
                      <td className="p-2">
                        {j.number}
                        <div className="text-[11px] text-muted-foreground">{fmtDate(j.date)}</div>
                      </td>
                      <td className="whitespace-nowrap p-2 text-destructive">{fmtMoney(j.left)}</td>
                      <td className="p-2">
                        <Input
                          type="number"
                          min={0}
                          max={j.left}
                          className="h-8 w-28"
                          value={split[j.id] || ""}
                          onChange={(e) => setSplit((m) => ({ ...m, [j.id]: Number(e.target.value) || 0 }))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <Label>{t("notes")}</Label>
              <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={`${t("paidByWho")} ${label}`} />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          {jobs.length > 0 && (
            <Button onClick={() => void save()} disabled={saving || total <= 0 || Math.abs(rest) > 0.005 || over} data-op-save>
              {t("rsSavePay")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
