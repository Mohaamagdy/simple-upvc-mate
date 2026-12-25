import type { AppState } from "./types";
import type { ReportModel } from "./report-export";
import { addMonths } from "./obligations";
import { partnerMonth, partnerShares, profitToShare, safeLimit, type SafeLimit } from "./partners";
import { fcText, type FcKey } from "./i18n-forecast";
import { fmtDate, todayISO } from "./format";

/**
 * The month's page for the partners (→ Save as PDF): its profit against the
 * month before, each one's part of it, what they drew, what is left to each at
 * the month's end, and how much is safe to share out today. Same numbers as the
 * assistant's cards: both read lib/partners.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;

/** What the safe limit doesn't know: each makes the number higher than the truth. */
export function weakSpots(l: SafeLimit): { key: FcKey; vars?: Record<string, string | number>; names?: string[] }[] {
  const f = l.forecast;
  const out: { key: FcKey; vars?: Record<string, string | number>; names?: string[] }[] = [];
  const bare = f.unpriced.filter((x) => x.amount <= 0).length;
  if (bare) out.push({ key: "fc_unpricedZero", vars: { n: bare }, names: f.unpriced.filter((x) => x.amount <= 0).map((x) => x.label) });
  if (f.partlyPriced.length) out.push({ key: "fc_partly", names: f.partlyPriced.map((x) => x.label) });
  if (f.noObligations) out.push({ key: "fc_noObl" });
  if (f.noEmployees) out.push({ key: "fc_noEmp" });
  if (!f.running) out.push({ key: "fc_noRunning" });
  if (f.noAccount) out.push({ key: "fc_noAccount", vars: { n: f.noAccount } });
  return out;
}

export function partnerReport(s: AppState, month: string, lang: "ar" | "en"): ReportModel | null {
  const t = fcText(lang);
  const setup = s.partnerSetup;
  const own = partnerMonth(s, month);
  if (!setup || !own) return null;
  const prev = addMonths(month, -1);
  const a = own.profit;
  // Before the start month only what was recorded: salaries nobody entered then are not guessed.
  const early = prev < setup.startMonth;
  const all = profitToShare(s, prev);
  const b = early ? { ...all, salaries: 0, obligations: 0, profit: all.books } : all;
  const lines = (x: typeof a): [string, number][] => {
    const p = x.pl;
    const pending = -(x.salaries + x.obligations);
    const other = p.netProfit - (p.revenue - p.cogs - p.expenses - p.payroll);
    return [
      [t("pm_revenue"), p.revenue],
      [t("pm_cogs"), -p.cogs],
      [t("pm_expenses"), -p.expenses],
      [t("pm_payroll"), -p.payroll],
      [t("pm_other"), other],
      [t("pm_pending"), pending],
    ];
  };
  const before = lines(b);
  const inSplit = month >= setup.startMonth;
  const shares = inSplit ? partnerShares(s, month) : null;
  const prevShares = prev >= setup.startMonth ? partnerMonth(s, prev) : null;
  const closed = s.closedMonths.some((c) => c.month === month);
  const model: ReportModel = {
    title: `${t("pm_title")} — ${month}`,
    subtitle: t("pm_sub", { month, prev }),
    fileName: `partners-${month}`,
    sections: [
      {
        title: t("pm_money"),
        table: {
          headers: [t("pm_item"), month, prev, t("pm_change")],
          rows: lines(a)
            .map(([k, v], i) => [k, r2(v), r2(before[i][1]), r2(v - before[i][1])])
            .filter((r) => r[1] !== 0 || r[2] !== 0),
          footer: [t("ps_profit"), a.profit, b.profit, r2(a.profit - b.profit)],
        },
        note: [closed ? "" : t("pm_draft"), early ? t("pm_early", { prev }) : "", t("ps_rule")].filter(Boolean).join(" "),
      },
    ],
  };
  if (!shares) {
    model.sections.push({ title: t("pm_shares"), note: t("pm_beforeStart", { from: setup.startMonth }) });
    return model;
  }
  model.sections.push({
    title: t("pm_shares"),
    table: {
      headers: [t("pm_name"), t("pm_pct"), month, prev, t("pm_drewMonth")],
      rows: own.rows.map((r, i) => [r.partner.name, r.partner.share, r.profit, prevShares ? prevShares.rows[i].profit : "—", r.drawings]),
      footer: [t("pm_total"), "", a.profit, prevShares ? b.profit : "—", r2(own.rows.reduce((n, r) => n + r.drawings, 0))],
      plain: [1],
    },
  });
  model.sections.push({
    title: t("pm_balance"),
    table: {
      headers: [t("pm_name"), t("ps_opening"), t("pm_profitAll"), t("pm_drewAll"), t("pm_left")],
      rows: shares.rows.map((r) => [r.partner.name, r.partner.opening, r.profit, r.drawings, r.balance]),
      footer: [
        t("pm_total"),
        r2(shares.rows.reduce((n, r) => n + r.partner.opening, 0)),
        shares.profit.profit,
        r2(shares.rows.reduce((n, r) => n + r.drawings, 0)),
        r2(shares.rows.reduce((n, r) => n + r.balance, 0)),
      ],
    },
    note: shares.looseOut > 0 ? `${t("ps_loose")}: ${shares.loose.filter((x) => x.out > 0).map((x) => `${x.name || t("ps_noName")} ${x.out}`).join("، ")}` : undefined,
  });

  // The limit looks forward from today, whichever month is printed: it takes today's balances.
  const now = partnerShares(s)!;
  const limit = safeLimit(s, now);
  const weak = weakSpots(limit).map((w) => [t(w.key, w.vars), ...(w.names ?? [])].join(" "));
  model.sections.push({
    title: t("sl_title"),
    ...(limit.amount == null
      ? {}
      : {
          kv: [
            [t("sl_undistributed"), limit.undistributed],
            [t("sl_low", { date: fmtDate(limit.low.date) }), limit.low.amount],
            [t("sl_reserve"), -limit.reserve],
            ...(limit.laterMaterials > 0 ? [[t("sl_later"), -limit.laterMaterials] as [string, number]] : []),
            ...(limit.estimate > 0 ? [[t("sl_estimate"), -limit.estimate] as [string, number]] : []),
            [t("sl_room"), limit.cashRoom],
            [t("sl_amount"), limit.amount],
            ...(limit.amount > 0 ? limit.parts.map((p) => [p.partner.name, p.amount] as [string, number]) : []),
          ] as [string, number][],
        }),
    note: [limit.amount == null ? t("sl_blocked") : "", t("pm_safeDay", { date: fmtDate(todayISO()) }), weak.length ? `${t("sl_weak")} ${weak.join(" · ")}` : "", t("sl_guide")].filter(Boolean).join(" "),
  });
  return model;
}
