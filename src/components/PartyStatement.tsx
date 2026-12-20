import { useMemo, useState } from "react";
import { FileSpreadsheet, Printer } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { exportReportXlsx, type ReportModel } from "@/lib/report-export";
import { AdvancesCard } from "@/components/AdvancePayments";
import { customerLines, customerOrders, linesFor, partyStatement, supplierLines } from "@/lib/statements";
import { printCustomerStatement, printSupplierStatement } from "@/lib/print-docs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui-bits";
import { ReferrerTag } from "@/components/ReferrerPicker";

export type StatementKind = "customer" | "supplier";
/** What the page keeps in the URL: the period and (for a customer) one job. */
export type StatementSearch = { from?: string; to?: string; order?: string };

const ALL = "";

/**
 * كشف حساب on screen, for a customer or a supplier: pick the period (and,
 * for a customer, one job), see the balance brought forward, every invoice
 * and payment with the balance after it, then print it or take it to Excel.
 */
export function PartyStatementPage({
  kind,
  id,
  search,
  onSearch,
  onBack,
}: {
  kind: StatementKind;
  id: string;
  search: StatementSearch;
  onSearch: (next: StatementSearch) => void;
  onBack: () => void;
}) {
  const t = useT();
  const tt = (k: string) => t(k as TKey);
  const lang = useLang();
  const s = useStore((x) => x);
  const from = search.from ?? "";
  const to = search.to ?? todayISO();
  const orderId = search.order ?? ALL;
  // Empty values stay out of the URL.
  const put = (patch: StatementSearch) => {
    const next = { ...search, ...patch };
    onSearch({ from: next.from || undefined, to: next.to || undefined, order: next.order || undefined });
  };
  const setFrom = (v: string) => put({ from: v });
  const setTo = (v: string) => put({ to: v });
  const setOrderId = (v: string) => put({ order: v });

  const isCustomer = kind === "customer";
  const who = isCustomer ? s.customers.find((c) => c.id === id) : s.suppliers.find((c) => c.id === id);
  const name = who?.name ?? "";

  const all = useMemo(
    () => (isCustomer ? customerLines(s, id, tt) : supplierLines(s, id, tt)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s, kind, id, lang],
  );
  const jobs = useMemo(() => (isCustomer ? customerOrders(s, id) : []), [s, isCustomer, id]);
  const lines = useMemo(() => linesFor(all, orderId || undefined), [all, orderId]);
  const st = useMemo(() => partyStatement(lines, from, to), [lines, from, to]);

  const debitLabel = isCustomer ? t("invoiced") : t("purchasesLabel");
  const title = isCustomer ? t("customerStatement") : t("supplierStatement");
  const today = todayISO();
  const monthStart = today.slice(0, 8) + "01";
  const yearStart = today.slice(0, 5) + "01-01";
  const [y, m] = today.split("-").map(Number);
  const lastY = m === 1 ? y - 1 : y;
  const lastM = m === 1 ? 12 : m - 1;
  const lastStart = `${lastY}-${String(lastM).padStart(2, "0")}-01`;
  const lastEnd = `${lastStart.slice(0, 8)}${String(new Date(Date.UTC(lastY, lastM, 0)).getUTCDate()).padStart(2, "0")}`;
  const thisMonth = () => put({ from: monthStart, to: undefined });
  const lastMonth = () => put({ from: lastStart, to: lastEnd });
  const thisYear = () => put({ from: yearStart, to: undefined });
  const fromStart = () => put({ from: undefined, to: undefined });
  const [show, setShow] = useState<"all" | "invoices" | "payments">("all");

  const model = (): ReportModel => ({
    title: `${title} — ${name}`,
    subtitle: from ? `${fmtDate(from)} — ${fmtDate(to)}` : `${t("fromStart")} — ${fmtDate(to)}`,
    fileName: `statement-${isCustomer ? "customer" : "supplier"}-${from || "all"}-${to}`,
    sections: [
      {
        title,
        kv: [
          ...(from ? [[t("periodOpening"), st.opening] as [string, number]] : []),
          [debitLabel, st.debit],
          [t("paid"), st.credit],
          [t("balanceDue"), st.closing],
        ],
        table: {
          headers: [t("date"), t("description"), t("reference"), debitLabel, t("paid"), t("balance")],
          rows: [
            ...(from ? [["", t("periodOpening"), "", null, null, st.opening]] : []),
            ...st.lines.map((l) => [fmtDate(l.date), l.text, l.ref, l.debit || null, l.credit || null, l.running]),
          ],
          footer: [t("total"), "", "", st.debit, st.credit, st.closing],
        },
      },
      ...(isCustomer && jobs.length > 1
        ? [
            {
              title: t("perOrder"),
              table: {
                headers: [t("orderNumber"), t("date"), t("total"), t("paid"), t("remaining")],
                rows: jobs.filter((o) => !orderId || o.id === orderId).map((o) => [o.number, fmtDate(o.date), o.total, o.paid, o.left]),
              },
            },
          ]
        : []),
    ],
  });

  const doPrint = () => {
    const opts = { from, to, orderId: orderId || undefined };
    const ok = isCustomer ? printCustomerStatement(s, id, tt, lang, opts) : printSupplierStatement(s, id, tt, lang, opts);
    if (!ok) toast.error(t("popupBlocked"));
  };
  const doExcel = () => {
    try {
      exportReportXlsx(model(), lang);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  if (!who)
    return (
      <div className="card-surface p-6 text-center text-sm text-muted-foreground" data-statement-missing>
        {t("statementNotFound")}{" "}
        <button type="button" className="text-primary underline" onClick={onBack}>
          {t("back")}
        </button>
      </div>
    );

  const phone = isCustomer ? (who as { mobile?: string }).mobile : (who as { phone?: string }).phone;
  const status = st.closing > 0.005 ? "owes" : st.closing < -0.005 ? "credit" : "settled";
  const shown = st.lines.filter((l) => show === "all" || (show === "invoices" ? l.kind === "invoice" : l.kind === "payment"));
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-xs transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted"}`;

  return (
    <div className="mx-auto max-w-5xl space-y-4" data-party-statement>
      <PageHeader
        title={title}
        subtitle={from ? `${fmtDate(from)} — ${fmtDate(to)}` : `${t("fromStart")} — ${fmtDate(to)}`}
        action={
          <Button variant="outline" onClick={onBack} data-st-back>
            {t("back")}
          </Button>
        }
      />

      {/* who, and where they stand */}
      <div className="card-surface flex flex-wrap items-center justify-between gap-4 p-4" data-st-hero>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {isCustomer && (who as { customerNo?: number }).customerNo && (
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground" dir="ltr">
                #{(who as { customerNo?: number }).customerNo}
              </span>
            )}
            <h2 className="truncate text-lg font-bold">{name}</h2>
            {isCustomer && <ReferrerTag referrerId={(who as { referrerId?: string | null }).referrerId} />}
          </div>
          {phone && <div className="text-sm text-muted-foreground" dir="ltr">{phone}</div>}
        </div>
        <div className="text-end">
          <span
            className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
              status === "owes" ? "bg-destructive/10 text-destructive" : status === "credit" ? "bg-info/15 text-info" : "bg-success/15 text-success"
            }`}
            data-st-state={status}
          >
            {t(status === "owes" ? "stOwes" : status === "credit" ? "stHasCredit" : "stSettled")}
          </span>
          <div className={`mt-1 text-2xl font-bold ${status === "owes" ? "text-destructive" : ""}`} data-st-box="closing">
            {fmtMoney(Math.abs(st.closing))}
          </div>
          <div className="text-xs text-muted-foreground">{t("balanceDue")}</div>
        </div>
      </div>

      {/* period, job, what to show */}
      <div className="card-surface space-y-3 p-3" data-st-filters>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={chip(!from && !search.to)} onClick={fromStart} data-st-start>{t("fromStart")}</button>
          <button type="button" className={chip(from === monthStart && !search.to)} onClick={thisMonth} data-st-month>{t("thisMonth")}</button>
          <button type="button" className={chip(from === lastStart && to === lastEnd)} onClick={lastMonth} data-st-last-month>{t("stLastMonth")}</button>
          <button type="button" className={chip(from === yearStart && !search.to)} onClick={thisYear} data-st-year>{t("stThisYear")}</button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <Label className="text-xs">{t("from")}</Label>
            <Input type="date" value={from} max={to} data-st-from onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <Label className="text-xs">{t("to")}</Label>
            <Input type="date" value={to} min={from || undefined} data-st-to onChange={(e) => e.target.value && setTo(e.target.value === todayISO() ? "" : e.target.value)} />
          </div>
          {isCustomer && jobs.length > 1 && (
            <div>
              <Label className="text-xs">{t("orderNumber")}</Label>
              <select
                className="block h-9 rounded-md border border-input bg-field focus:bg-card px-2 text-sm"
                value={orderId}
                data-st-order
                onChange={(e) => setOrderId(e.target.value)}
              >
                <option value={ALL}>{t("allOrders")}</option>
                {jobs.map((o) => (
                  <option key={o.id} value={o.id}>{o.number}</option>
                ))}
              </select>
            </div>
          )}
          <div className="inline-flex h-9 overflow-hidden rounded-md border border-input text-xs" data-st-show>
            {(["all", "invoices", "payments"] as const).map((k) => (
              <button
                key={k}
                type="button"
                className={`px-3 ${show === k ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
                onClick={() => setShow(k)}
              >
                {k === "all" ? t("stAll") : k === "invoices" ? (isCustomer ? t("stInvoicesOnly") : t("purchasesLabel")) : t("stPaymentsOnly")}
              </button>
            ))}
          </div>
          <div className="ms-auto flex gap-2">
            <Button variant="outline" size="sm" onClick={doPrint} data-st-print>
              <Printer className="h-4 w-4 me-1" /> {t("print")}
            </Button>
            <Button variant="outline" size="sm" onClick={doExcel} data-st-excel>
              <FileSpreadsheet className="h-4 w-4 me-1" /> {t("exportExcel")}
            </Button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <Box label={t("periodOpening")} value={st.opening} muted={!from} />
        <Box label={debitLabel} value={st.debit} tint="bg-muted/40" />
        <Box label={t("paid")} value={st.credit} tone="text-success" tint="bg-success/5" />
        <Box label={t("balanceDue")} value={st.closing} bold tone={st.closing > 0.005 ? "text-destructive" : ""} tint={st.closing > 0.005 ? "bg-destructive/5" : ""} />
      </div>

      {/* advances (0072): paid before a job / invoice, and what is left of them */}
      {!orderId && <AdvancesCard party={isCustomer ? "customer" : "supplier"} partyId={id} />}

      {/* a customer's jobs: how much of each is paid; tap one to see only it */}
      {isCustomer && jobs.length > 1 && (
        <div data-st-jobs>
          <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("perOrder")}</span>
            {orderId && (
              <button type="button" className="text-primary underline" onClick={() => setOrderId(ALL)}>
                {t("allOrders")}
              </button>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {jobs.map((o) => {
              const pct = o.total > 0 ? Math.min(100, Math.round((o.paid / o.total) * 100)) : 100;
              return (
                <button
                  key={o.id}
                  type="button"
                  data-st-job={o.number}
                  onClick={() => setOrderId(orderId === o.id ? ALL : o.id)}
                  className={`rounded-lg border p-3 text-start transition-colors hover:bg-muted/40 ${orderId === o.id ? "border-primary ring-1 ring-primary" : "border-border"}`}
                >
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-semibold">{o.number}</span>
                    <span className="text-xs text-muted-foreground">{fmtDate(o.date)}</span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className={`h-full ${pct >= 100 ? "bg-success" : "bg-primary"}`} style={{ width: `${pct}%` }} />
                  </div>
                  <div className="mt-1.5 flex justify-between text-xs">
                    <span className="text-muted-foreground">{t("stPaidPct")} {pct}%</span>
                    <span className={o.left > 0.005 ? "font-semibold text-destructive" : "text-success"}>
                      {o.left > 0.005 ? `${t("remaining")} ${fmtMoney(o.left)}` : t("stSettled")}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* the movements: a table on wide screens, a list on the phone */}
      <div>
        <div className="mb-1.5 text-xs text-muted-foreground">
          {t("stMovements")} ({shown.length})
        </div>
        <div className="hidden overflow-x-auto rounded-md border border-border sm:block">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
              <tr>
                <th className="p-2 text-start">{t("date")}</th>
                <th className="p-2 text-start">{t("description")}</th>
                <th className="p-2 text-start">{debitLabel}</th>
                <th className="p-2 text-start">{t("paid")}</th>
                <th className="p-2 text-start">{t("balance")}</th>
              </tr>
            </thead>
            <tbody>
              {from && show === "all" && (
                <tr className="bg-muted/30" data-st-opening>
                  <td className="p-2" />
                  <td className="p-2 font-medium" colSpan={3}>{t("periodOpening")}</td>
                  <td className="p-2 font-semibold">{fmtMoney(st.opening)}</td>
                </tr>
              )}
              {shown.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-4 text-center text-muted-foreground">{t("noMovementsInPeriod")}</td>
                </tr>
              ) : (
                shown.map((l) => (
                  <tr key={l.id} className="border-t border-border hover:bg-muted/30" data-st-line={l.kind}>
                    <td className="whitespace-nowrap p-2">{fmtDate(l.date)}</td>
                    <td className="p-2">
                      <Kind kind={l.kind} isCustomer={isCustomer} />
                      {l.text}
                      {l.ref && !l.text.includes(l.ref) && (
                        <span className="ms-1 text-xs text-muted-foreground">
                          <bdi>({l.ref})</bdi>
                        </span>
                      )}
                    </td>
                    <td className="p-2 whitespace-nowrap">{l.debit ? fmtMoney(l.debit) : ""}</td>
                    <td className="p-2 whitespace-nowrap text-success">{l.credit ? fmtMoney(l.credit) : ""}</td>
                    <td className={`p-2 whitespace-nowrap font-medium ${l.running < 0 ? "text-destructive" : ""}`}>{fmtMoney(l.running)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <ul className="space-y-2 sm:hidden" data-st-list>
          {from && show === "all" && (
            <li className="flex justify-between rounded-md bg-muted/40 p-3 text-sm">
              <span className="font-medium">{t("periodOpening")}</span>
              <span className="font-semibold">{fmtMoney(st.opening)}</span>
            </li>
          )}
          {shown.length === 0 ? (
            <li className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">{t("noMovementsInPeriod")}</li>
          ) : (
            shown.map((l) => (
              <li key={l.id} className="rounded-md border border-border p-3" data-st-line={l.kind}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 text-sm">
                    <Kind kind={l.kind} isCustomer={isCustomer} />
                    <span className="break-words">{l.text}</span>
                  </div>
                  <span className={`shrink-0 font-semibold ${l.credit ? "text-success" : ""}`}>
                    {l.credit ? `− ${fmtMoney(l.credit)}` : `+ ${fmtMoney(l.debit)}`}
                  </span>
                </div>
                <div className="mt-1 flex justify-between text-xs text-muted-foreground">
                  <span>{fmtDate(l.date)}</span>
                  <span className={l.running < 0 ? "text-destructive" : ""}>
                    {t("balance")}: {fmtMoney(l.running)}
                  </span>
                </div>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}

function Kind({ kind, isCustomer }: { kind: "invoice" | "payment"; isCustomer: boolean }) {
  const t = useT();
  return (
    <span
      className={`me-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${
        kind === "payment" ? "bg-success/15 text-success" : "bg-primary/10 text-primary"
      }`}
    >
      {kind === "payment" ? t("payment") : isCustomer ? t("orderNumber") : t("purchase")}
    </span>
  );
}

function Box({ label, value, tone = "", bold = false, muted = false, tint = "" }: { label: string; value: number; tone?: string; bold?: boolean; muted?: boolean; tint?: string }) {
  return (
    <div className={`rounded-lg border border-border p-3 ${tint} ${muted ? "opacity-60" : ""}`}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`mt-0.5 text-base ${bold ? "font-bold" : "font-semibold"} ${tone}`}>{fmtMoney(value)}</div>
    </div>
  );
}
