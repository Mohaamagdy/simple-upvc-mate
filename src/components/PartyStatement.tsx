import { useMemo } from "react";
import { FileSpreadsheet, Printer } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { exportReportXlsx, type ReportModel } from "@/lib/report-export";
import { customerLines, customerOrders, partyStatement, supplierLines } from "@/lib/statements";
import { printCustomerStatement, printSupplierStatement } from "@/lib/print-docs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui-bits";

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
  const lines = useMemo(() => (orderId ? all.filter((l) => l.orderId === orderId) : all), [all, orderId]);
  const st = useMemo(() => partyStatement(lines, from, to), [lines, from, to]);

  const debitLabel = isCustomer ? t("invoiced") : t("purchasesLabel");
  const title = isCustomer ? t("customerStatement") : t("supplierStatement");
  const thisMonth = () => put({ from: todayISO().slice(0, 8) + "01", to: undefined });
  const fromStart = () => put({ from: undefined, to: undefined });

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

  return (
    <div className="mx-auto max-w-5xl space-y-4" data-party-statement>
      <PageHeader
        title={name}
        subtitle={title}
        action={
          <Button variant="outline" onClick={onBack} data-st-back>
            {t("back")}
          </Button>
        }
      />

      <div className="flex flex-wrap items-end gap-2">
        <div>
          <Label className="text-xs">{t("from")}</Label>
          <Input type="date" value={from} max={to} data-st-from onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <Label className="text-xs">{t("to")}</Label>
          <Input type="date" value={to} min={from || undefined} data-st-to onChange={(e) => e.target.value && setTo(e.target.value === todayISO() ? "" : e.target.value)} />
        </div>
        <Button variant={from ? "outline" : "default"} size="sm" onClick={fromStart}>{t("fromStart")}</Button>
        <Button variant="outline" size="sm" onClick={thisMonth} data-st-month>{t("thisMonth")}</Button>
        {isCustomer && jobs.length > 1 && (
          <div>
            <Label className="text-xs">{t("orderNumber")}</Label>
            <select
              className="block h-9 rounded-md border border-input bg-background px-2 text-sm"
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
        <div className="ms-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={doPrint} data-st-print>
            <Printer className="h-4 w-4 me-1" /> {t("print")}
          </Button>
          <Button variant="outline" size="sm" onClick={doExcel} data-st-excel>
            <FileSpreadsheet className="h-4 w-4 me-1" /> {t("exportExcel")}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <Box label={t("periodOpening")} value={st.opening} muted={!from} />
        <Box label={debitLabel} value={st.debit} />
        <Box label={t("paid")} value={st.credit} tone="text-success" />
        <Box label={t("balanceDue")} value={st.closing} bold tone={st.closing > 0.005 ? "text-destructive" : ""} testId="closing" />
      </div>

      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full text-xs sm:text-sm">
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
            {from && (
              <tr className="bg-muted/30" data-st-opening>
                <td className="p-2" />
                <td className="p-2 font-medium" colSpan={3}>{t("periodOpening")}</td>
                <td className="p-2 font-semibold">{fmtMoney(st.opening)}</td>
              </tr>
            )}
            {st.lines.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-4 text-center text-muted-foreground">{t("noMovementsInPeriod")}</td>
              </tr>
            ) : (
              st.lines.map((l) => (
                <tr key={l.id} className="border-t border-border" data-st-line={l.kind}>
                  <td className="whitespace-nowrap p-2">{fmtDate(l.date)}</td>
                  <td className="p-2">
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

      {isCustomer && jobs.length > 1 && !orderId && (
        <div className="overflow-x-auto" data-st-jobs>
          <div className="mb-1 text-xs text-muted-foreground">{t("perOrder")}</div>
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="p-1.5 text-start">{t("orderNumber")}</th>
                <th className="p-1.5 text-start">{t("total")}</th>
                <th className="p-1.5 text-start">{t("paid")}</th>
                <th className="p-1.5 text-start">{t("remaining")}</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((o) => (
                <tr key={o.id} className="border-t border-border cursor-pointer hover:bg-muted/40" onClick={() => setOrderId(o.id)}>
                  <td className="p-1.5 font-medium">{o.number}</td>
                  <td className="p-1.5">{fmtMoney(o.total)}</td>
                  <td className="p-1.5 text-success">{fmtMoney(o.paid)}</td>
                  <td className={`p-1.5 font-semibold ${o.left > 0.005 ? "text-destructive" : ""}`}>{fmtMoney(o.left)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Box({ label, value, tone = "", bold = false, muted = false, testId }: { label: string; value: number; tone?: string; bold?: boolean; muted?: boolean; testId?: string }) {
  return (
    <div className={`rounded-md border border-border p-2 ${muted ? "opacity-60" : ""}`} data-st-box={testId}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`${bold ? "font-bold" : "font-semibold"} ${tone}`}>{fmtMoney(value)}</div>
    </div>
  );
}
