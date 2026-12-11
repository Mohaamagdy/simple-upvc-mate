import { fmtDate, fmtMoney } from "@/lib/format";
import type { MoneyTKey } from "@/lib/i18n-money";
import type { Liquidity } from "@/lib/obligations";

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));

/** Can the cash we hold cover what is due this month? Shared with the money assistant. */
export function LiquidityCard({ liq, tm, compact = false }: { liq: Liquidity; tm: (k: MoneyTKey) => string; compact?: boolean }) {
  const row = (label: string, v: number, cls = "", key?: string) => (
    <div data-liq={key} className={`flex items-baseline justify-between gap-3 ${cls}`}>
      <span>{label}</span>
      <span dir="ltr" className="whitespace-nowrap">
        {fmtMoney(v)}
      </span>
    </div>
  );
  const ok = liq.gap >= 0;
  return (
    <div className={`${compact ? "" : "card-surface p-4"} space-y-1.5 text-sm`} data-liquidity>
      <div className="font-semibold">{fill(tm("l_title"), { month: liq.month })}</div>
      {row(tm("cash"), liq.cash, "font-semibold", "cash")}
      {row(tm("l_obligations"), liq.obligationsLeft, "", "obl")}
      {liq.obligationRows.length > 0 && (
        <div className="space-y-0.5 ps-3 text-xs text-muted-foreground">
          {liq.obligationRows.map((r, i) => (
            <div key={i} className="flex justify-between gap-3">
              <span className="truncate">
                {r.name} · {fmtDate(r.dueDate)}
              </span>
              <span dir="ltr">{fmtMoney(r.left)}</span>
            </div>
          ))}
        </div>
      )}
      {row(tm("l_salaries"), liq.salariesLeft, "", "sal")}
      {row(tm("pay"), liq.payables, "", "pay")}
      {row(tm("l_needed"), liq.needed, "font-semibold border-t border-border pt-1.5", "need")}
      <div
        data-liq="gap"
        className={`flex items-baseline justify-between gap-3 rounded-md px-2 py-1 font-bold ${
          ok ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400" : "bg-red-50 text-destructive dark:bg-red-950/40"
        }`}
      >
        <span>{ok ? tm("l_covers") : tm("l_short")}</span>
        <span dir="ltr">{fmtMoney(Math.abs(liq.gap))}</span>
      </div>
      <div className="pt-1 text-xs text-muted-foreground">
        {fill(tm("l_monthly"), { fixed: fmtMoney(liq.monthlyFixed), months: liq.monthsCovered.toFixed(1) })}
        <br />
        {fill(tm("l_next"), { month: liq.nextMonth, fixed: fmtMoney(liq.nextFixed), collect: fmtMoney(liq.toCollect) })}
      </div>
    </div>
  );
}
