/**
 * Cards of the money assistant that are not a draft: the morning brief,
 * documents found by number or by person, the undo confirmation and the
 * month closing. Kept out of the page file, which is long enough.
 */
import { useMemo, useState } from "react";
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
import { Button } from "@/components/ui/button";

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

export function CloseCard({ s, tm, month: initial }: { s: AppState; tm: TM; month: string }) {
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
        <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-8 rounded-md border border-input bg-background px-2 text-sm" data-close-month />
      </div>
      {line(t("totalIn"), mc.totalIn)}
      {line(t("totalOut"), mc.totalOut)}
      {line(t("netMovement"), mc.totalIn - mc.totalOut, true)}
      {line(t("monthClosing"), mc.closingCash)}
      <p className="text-xs text-muted-foreground">{t("monthCloseHint")}</p>
      <div className="flex gap-2">
        <Button size="sm" data-close-print onClick={() => !printReport(mc.model, lang) && toast.error(t("popupBlocked"))}>
          <Printer className="h-4 w-4 me-1" /> {tm("print")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => exportReportXlsx(mc.model, lang)}>
          <FileSpreadsheet className="h-4 w-4 me-1" /> {t("exportExcel")}
        </Button>
      </div>
    </div>
  );
}
