import { useMemo, useState } from "react";
import { FileSpreadsheet, Printer } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { fmtDate, fmtMoney, startOfMonth, todayISO } from "@/lib/format";
import { accountStatement, type LedgerKind } from "@/lib/treasury";
import { exportReportXlsx, isoDay, periodLabel, printReport, type ReportModel } from "@/lib/report-export";
import type { Account } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export const KIND_LABEL: Record<LedgerKind, TKey> = {
  payment: "kPayment",
  supplier_payment: "kSupplierPayment",
  expense: "kExpense",
  salary: "kSalary",
  transfer_in: "kTransferIn",
  transfer_out: "kTransferOut",
  transfer_fee: "kTransferFee",
  capital_in: "kCapitalIn",
  drawing: "kDrawing",
  count_adjustment: "kCountAdjustment",
  advance: "kAdvance",
  advance_repayment: "kAdvanceRepayment",
  asset_purchase: "kAssetPurchase",
  asset_sale: "kAssetSale",
  other_income: "kOtherIncome",
};

/**
 * Bank-style statement for one money pot: balance brought forward, every
 * movement in the period with a running balance, and the closing balance.
 */
export function AccountStatementDialog({ account, onClose }: { account: Account | null; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const s = useStore((x) => x);
  const [from, setFrom] = useState(() => isoDay(startOfMonth()));
  const [to, setTo] = useState(() => todayISO());

  const st = useMemo(
    () => (account ? accountStatement(s, account.id, from, to) : null),
    [s, account, from, to],
  );

  const details = (label: string, note: string) => [label, note].filter(Boolean).join(" — ");

  const model = (): ReportModel | null => {
    if (!account || !st) return null;
    return {
      title: `${t("accountStatement")} — ${account.name}`,
      subtitle: periodLabel(new Date(from + "T00:00:00"), new Date(to + "T00:00:00"), lang),
      fileName: `statement-${from}-${to}`,
      sections: [
        {
          title: t("accountStatement"),
          kv: [
            [t("periodOpening"), st.opening],
            [t("moneyIn"), st.totalIn],
            [t("moneyOut"), st.totalOut],
            [t("closingBalance"), st.closing],
          ],
          table: {
            headers: [t("date"), t("movementType"), t("details"), t("moneyIn"), t("moneyOut"), t("balance")],
            rows: [
              ["", t("periodOpening"), "", null, null, st.opening],
              ...st.lines.map((l) => [
                fmtDate(l.date),
                t(KIND_LABEL[l.kind]),
                details(l.label, l.note),
                l.direction === "in" ? l.amount : null,
                l.direction === "out" ? l.amount : null,
                l.running,
              ]),
            ],
            footer: [t("closingBalance"), "", "", st.totalIn, st.totalOut, st.closing],
          },
        },
      ],
    };
  };

  const doPrint = () => {
    const m = model();
    if (m && !printReport(m, lang)) toast.error(t("popupBlocked"));
  };
  const doExcel = () => {
    const m = model();
    if (!m) return;
    try {
      exportReportXlsx(m, lang);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={!!account} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {t("accountStatement")} — {account?.name}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-2">
          <div>
            <Label className="text-xs">{t("from")}</Label>
            <Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
          </div>
          <div>
            <Label className="text-xs">{t("to")}</Label>
            <Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
          </div>
          <div className="ms-auto flex gap-2">
            <Button variant="outline" size="sm" onClick={doPrint}>
              <Printer className="h-4 w-4 me-1" /> {t("print")}
            </Button>
            <Button variant="outline" size="sm" onClick={doExcel}>
              <FileSpreadsheet className="h-4 w-4 me-1" /> {t("exportExcel")}
            </Button>
          </div>
        </div>

        {st && (
          <>
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <Box label={t("periodOpening")} value={st.opening} />
              <Box label={t("moneyIn")} value={st.totalIn} tone="text-success" />
              <Box label={t("moneyOut")} value={st.totalOut} tone="text-destructive" />
              <Box label={t("closingBalance")} value={st.closing} bold />
            </div>
            <div className="max-h-[50vh] overflow-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                  <tr>
                    <th className="p-2 text-start">{t("date")}</th>
                    <th className="p-2 text-start">{t("movementType")}</th>
                    <th className="p-2 text-start">{t("details")}</th>
                    <th className="p-2 text-start">{t("moneyIn")}</th>
                    <th className="p-2 text-start">{t("moneyOut")}</th>
                    <th className="p-2 text-start">{t("balance")}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="bg-muted/30">
                    <td className="p-2" />
                    <td className="p-2 font-medium" colSpan={4}>
                      {t("periodOpening")}
                    </td>
                    <td className="p-2 font-semibold">{fmtMoney(st.opening)}</td>
                  </tr>
                  {st.lines.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-4 text-center text-muted-foreground">
                        {t("noMovementsInPeriod")}
                      </td>
                    </tr>
                  ) : (
                    st.lines.map((l) => (
                      <tr key={l.id} className="border-t border-border">
                        <td className="whitespace-nowrap p-2">{fmtDate(l.date)}</td>
                        <td className="p-2 text-muted-foreground">{t(KIND_LABEL[l.kind])}</td>
                        <td className="p-2">{details(l.label, l.note)}</td>
                        <td className="p-2 text-success">{l.direction === "in" ? fmtMoney(l.amount) : ""}</td>
                        <td className="p-2 text-destructive">{l.direction === "out" ? fmtMoney(l.amount) : ""}</td>
                        <td className={`p-2 font-medium ${l.running < 0 ? "text-destructive" : ""}`}>{fmtMoney(l.running)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Box({ label, value, tone = "", bold = false }: { label: string; value: number; tone?: string; bold?: boolean }) {
  return (
    <div className="rounded-md border border-border p-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`${bold ? "font-bold" : "font-semibold"} ${tone}`}>{fmtMoney(value)}</div>
    </div>
  );
}
