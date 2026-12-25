/**
 * Cards of the money assistant that are not a draft: the morning brief,
 * documents found by number or by person, the undo confirmation and the
 * month closing. Kept out of the page file, which is long enough.
 */
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { FileSpreadsheet, MessageCircle, Printer, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { AppState } from "@/lib/types";
import { useLang, useT } from "@/lib/i18n";
import type { MoneyTKey } from "@/lib/i18n-money";
import { blankDraft, type MoneyDraft } from "@/lib/money-bot";
import { morningBrief, briefEmpty, shareOf, waLink, type DocRow, type PrintRef } from "@/lib/money-extras";
import { monthClose } from "@/lib/month-close";
import { exportReportXlsx, printReport } from "@/lib/report-export";
import { fmtDate, fmtMoney } from "@/lib/format";
import { isSold, orderCost } from "@/lib/finance";
import { jobOperatingCost, operatingRate } from "@/lib/operating-cost";
import { Button } from "@/components/ui/button";
import { MonthSelect } from "@/components/MonthSelect";

type TM = (k: MoneyTKey) => string;
const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/** WhatsApp button for a saved document: opens WhatsApp with the text ready. */
export function ShareButton({ s, doc: r, tm, small }: { s: AppState; doc: PrintRef; tm: TM; small?: boolean }) {
  const lang = useLang();
  return (
    <Button
      size={small ? "icon" : "sm"}
      variant="outline"
      className={small ? "h-7 w-7" : "h-7 px-2"}
      data-money-share={r.doc}
      aria-label={tm("shareWa")}
      title={tm("shareWa")}
      onClick={() => {
        const sh = shareOf(s, r, lang);
        if (!sh) {
          toast.error(tm("docGone"));
          return;
        }
        window.open(waLink(sh.phone, sh.text), "_blank", "noopener");
      }}
    >
      <MessageCircle className="h-3.5 w-3.5" />
      {!small && <span className="ms-1">{tm("shareWa")}</span>}
    </Button>
  );
}

export function BriefCard({ s, tm, onDraft, onShow }: { s: AppState; tm: TM; onDraft: (d: MoneyDraft) => void; onShow: (q: "shortages" | "waiting") => void }) {
  const b = useMemo(() => morningBrief(s), [s]);
  const row = "flex items-center justify-between gap-2 py-1";
  return (
    <div className="space-y-2 whitespace-normal" data-brief>
      <div className="font-semibold">{tm("briefTitle")}</div>
      {briefEmpty(b) && <p data-brief-empty>{tm("briefAllGood")}</p>}
      {b.obligations.length > 0 && (
        <div data-brief-obligations>
          <div className="text-xs text-muted-foreground">{tm("briefObligations")}</div>
          {b.obligations.map((o) => (
            <div key={`${o.id}-${o.month}`} className={row}>
              <span>
                {o.name} — {fmtMoney(o.left)}
                <span className={`ms-1 text-xs ${o.overdue ? "text-destructive" : "text-muted-foreground"}`}>
                  ({o.overdue ? tm("briefOverdue") : ""} {fmtDate(o.dueDate)})
                </span>
              </span>
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2"
                onClick={() => onDraft({ ...blankDraft("obligationPay", s), obligationId: o.id, amount: o.left, month: o.month })}
              >
                {tm("briefPay")}
              </Button>
            </div>
          ))}
        </div>
      )}
      {b.salaries && (
        <div className={row} data-brief-salaries>
          <span>{fill(tm("briefSalaries"), { month: b.salaries.month, amount: fmtMoney(b.salaries.amount) })}</span>
          <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => onDraft({ ...blankDraft("salary", s), month: b.salaries!.month, allEmployees: true })}>
            {tm("briefPaySalaries")}
          </Button>
        </div>
      )}
      {b.customersCount > 0 && (
        <div data-brief-customers>
          <div className="text-xs text-muted-foreground">{fill(tm("briefCustomers"), { n: b.customersCount, amount: fmtMoney(b.customersTotal) })}</div>
          {b.customers.map((c) => (
            <div key={c.orderId} className="flex justify-between gap-2 py-0.5 text-sm">
              <span className="truncate">{c.label}</span>
              <span className="shrink-0">{fmtMoney(c.owe)}</span>
            </div>
          ))}
        </div>
      )}
      {b.shortages > 0 && (
        <div className={row}>
          <span>{fill(tm("briefShortages"), { n: b.shortages })}</span>
          <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => onShow("shortages")}>
            {tm("briefShow")}
          </Button>
        </div>
      )}
      {b.waiting > 0 && (
        <div className={row}>
          <span>{fill(tm("briefWaiting"), { n: b.waiting })}</span>
          <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => onShow("waiting")}>
            {tm("briefShow")}
          </Button>
        </div>
      )}
      {b.pendingRequests > 0 && (
        <div className={row}>
          <span>{fill(tm("briefRequests"), { n: b.pendingRequests })}</span>
          <Link to="/payments" className="text-sm font-medium text-primary underline-offset-2 hover:underline">
            {tm("briefOpen")}
          </Link>
        </div>
      )}
    </div>
  );
}

export function DocsCard({ s, tm, title, rows, onPrint }: { s: AppState; tm: TM; title: string; rows: DocRow[]; onPrint: (r: PrintRef) => void }) {
  return (
    <div className="space-y-1 whitespace-normal" data-docs>
      <div className="font-semibold">{title}</div>
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2 border-t border-border py-1.5 first-of-type:border-t-0" data-doc-row>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm">{r.label}</div>
            <div className="text-xs text-muted-foreground">
              {fmtDate(r.date)} · <span className={r.dir === "in" ? "text-emerald-600" : ""}>{r.dir === "in" ? "+" : "−"}{fmtMoney(r.amount)}</span>
            </div>
          </div>
          <Button size="icon" variant="outline" className="h-7 w-7" aria-label={tm("print")} title={tm("print")} data-doc-print={r.ref.doc} onClick={() => onPrint(r.ref)}>
            <Printer className="h-3.5 w-3.5" />
          </Button>
          <ShareButton s={s} doc={r.ref} tm={tm} small />
        </div>
      ))}
    </div>
  );
}

export function UndoCard({
  label,
  status,
  tm,
  onYes,
  onNo,
}: {
  label: string;
  status: "open" | "done" | "kept";
  tm: TM;
  onYes: () => Promise<void>;
  onNo: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-2 whitespace-normal" data-undo={status}>
      <div className="font-semibold">{tm("undoTitle")}</div>
      <p className="rounded-md bg-muted/60 p-2 text-sm">{label}</p>
      {status === "open" ? (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="destructive"
            disabled={busy}
            data-undo-yes
            onClick={async () => {
              setBusy(true);
              try {
                await onYes();
              } finally {
                setBusy(false);
              }
            }}
          >
            <Trash2 className="h-4 w-4 me-1" /> {tm("undoYes")}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={onNo}>
            {tm("undoNo")}
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{tm(status === "done" ? "undoDone" : "undoKept")}</p>
      )}
    </div>
  );
}

export function CloseCard({ s, tm, month: initial, extra }: { s: AppState; tm: TM; month: string; extra?: (month: string) => ReactNode }) {
  const t = useT();
  const lang = useLang();
  const [month, setMonth] = useState(initial);
  const mc = useMemo(() => monthClose(s, month, t, lang), [s, month, t, lang]);
  const line = (label: string, v: number, strong = false) => (
    <div className={`flex justify-between gap-3 ${strong ? "font-semibold" : ""}`}>
      <span>{label}</span>
      <span>{fmtMoney(v)}</span>
    </div>
  );
  return (
    <div className="space-y-2 whitespace-normal" data-close={month}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{t("monthClose")}</span>
        <MonthSelect value={month} onChange={setMonth} lang={lang} className="h-8" />
      </div>
      {line(t("totalIn"), mc.totalIn)}
      {line(t("totalOut"), mc.totalOut)}
      {line(t("netMovement"), mc.totalIn - mc.totalOut, true)}
      {line(t("monthClosing"), mc.closingCash)}
      <p className="text-xs text-muted-foreground">{t("monthCloseHint")}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" data-close-print onClick={() => !printReport(mc.model, lang) && toast.error(t("popupBlocked"))}>
          <Printer className="h-4 w-4 me-1" /> {tm("print")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => exportReportXlsx(mc.model, lang)}>
          <FileSpreadsheet className="h-4 w-4 me-1" /> {t("exportExcel")}
        </Button>
        {extra?.(month)}
      </div>
    </div>
  );
}

/** «تكلفة شغلانة أحمد»: each of the customer's jobs, what it cost so far (before labor) and its margin. */
export function JobCostCard({ s, tm, customerId, ambiguous }: { s: AppState; tm: TM; customerId: string | null; ambiguous: string[] }) {
  const customer = customerId ? s.customers.find((c) => c.id === customerId) : null;
  const jobs = useMemo(
    () =>
      customerId
        ? s.orders
            .filter((o) => o.customerId === customerId && isSold(o))
            .sort((a, b) => (a.date < b.date ? 1 : -1))
            .slice(0, 3)
        : [],
    [s.orders, customerId],
  );
  const op = useMemo(() => operatingRate(s), [s]);
  if (!customer)
    return (
      <p className="text-muted-foreground" data-job-cost="who">
        {ambiguous.length ? `${tm("jc_which")}\n${ambiguous.map((n) => `• ${n}`).join("\n")}` : tm("jc_who")}
      </p>
    );
  if (!jobs.length) return <p className="text-muted-foreground" data-job-cost="none">{fill(tm("jc_none"), { name: customer.name })}</p>;
  return (
    <div className="space-y-3" data-job-cost>
      {jobs.map((o) => {
        const c = orderCost(s, o.id);
        const share = jobOperatingCost(s, o, op, c.grossProfit);
        const rows: [string, number][] = [
          [tm("jc_materials"), c.materialsCost],
          [tm("jc_purchases"), c.directPurchasesCost - c.serviceCost],
          [tm("jc_service"), c.serviceCost],
          [tm("jc_expenses"), c.expensesCost],
          [tm("jc_opening"), c.openingCost],
        ];
        const loss = c.grossProfit < 0;
        return (
          <div key={o.id} className="rounded-lg border border-border p-3" data-job-cost-order={o.number}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="font-semibold">
                {o.number} — {customer.name}
              </span>
              <span className="text-xs text-muted-foreground">{fmtDate(o.date)}</span>
            </div>
            <table className="w-full text-sm">
              <tbody>
                {rows
                  .filter(([, v]) => Math.abs(v) > 0.005)
                  .map(([k, v]) => (
                    <tr key={k}>
                      <td className="py-0.5 text-muted-foreground">{k}</td>
                      <td className="py-0.5 text-end">{fmtMoney(v)}</td>
                    </tr>
                  ))}
                <tr className="border-t border-border font-semibold">
                  <td className="pt-1">{tm("jc_total")}</td>
                  <td className="pt-1 text-end">{fmtMoney(c.spent)}</td>
                </tr>
                <tr>
                  <td className="py-0.5 text-muted-foreground">{tm("jc_orderTotal")}</td>
                  <td className="py-0.5 text-end">{fmtMoney(o.total)}</td>
                </tr>
                <tr className={loss ? "text-destructive" : "text-success"}>
                  <td className="py-0.5">{tm("jc_margin")}</td>
                  <td className="py-0.5 text-end font-semibold">
                    {fmtMoney(c.grossProfit)} ({Math.round(c.grossMargin * 100)}%)
                  </td>
                </tr>
                {c.budget > 0 && (() => {
                  const matSpent = c.materialsCost + c.directPurchasesCost - c.serviceCost + c.openingCost;
                  const diff = matSpent - c.budget;
                  return (
                    <>
                      <tr className="border-t border-border" data-job-cost-expected>
                        <td className="pt-1 text-muted-foreground">
                          {tm("jc_expected")}
                          {c.expected?.fromFile && <div className="text-[11px]">{tm("jc_expectedFile")}</div>}
                        </td>
                        <td className="pt-1 text-end">{fmtMoney(c.budget)}</td>
                      </tr>
                      {matSpent > 0.005 && (
                        <tr className={diff > 0.005 ? "text-destructive" : "text-success"}>
                          <td className="py-0.5">{tm("jc_diff")}</td>
                          <td className="py-0.5 text-end">{diff > 0 ? "+" : ""}{fmtMoney(diff)}</td>
                        </tr>
                      )}
                    </>
                  );
                })()}
              </tbody>
            </table>
            {c.spent <= 0.005 && <p className="mt-1 text-xs text-muted-foreground">{tm("jc_nothingYet")}</p>}
            {c.overBudget && <p className="mt-1 text-xs text-destructive">{tm("jc_overBudget")}</p>}
            {c.expected?.fromFile && c.expected.unpriced + c.expected.missing > 0 && (
              <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">{fill(tm("jc_partial"), { n: String(c.expected.unpriced + c.expected.missing) })}</p>
            )}
            {share && (
              <table className="mt-1 w-full border-t border-border text-sm" data-job-cost-net>
                <tbody>
                  {share.labor && (
                    <tr>
                      <td className="pt-1 text-muted-foreground">{tm(share.labor.final ? "jc_labor" : "jc_laborEst")}</td>
                      <td className="pt-1 text-end">{fmtMoney(share.labor.amount)}</td>
                    </tr>
                  )}
                  {share.overheadRate != null && (
                    <tr>
                      <td className="py-0.5 text-muted-foreground">{tm(share.overheadHasWages ? "jc_operating" : "jc_overhead")}</td>
                      <td className="py-0.5 text-end">{fmtMoney(share.overhead)}</td>
                    </tr>
                  )}
                  <tr className={share.netProfit < 0 ? "text-destructive" : "text-success"}>
                    <td className="py-0.5 font-semibold">{tm("jc_net")}</td>
                    <td className="py-0.5 text-end font-semibold">{fmtMoney(share.netProfit)} ({Math.round(share.netMargin * 100)}%)</td>
                  </tr>
                </tbody>
              </table>
            )}
            {o.closedAt && <p className="mt-1 text-[11px] text-success">{tm("jc_closed")}</p>}
            {!share?.labor && <p className="mt-1 text-[11px] text-muted-foreground">{tm("jc_beforeLabor")}</p>}
          </div>
        );
      })}
    </div>
  );
}
