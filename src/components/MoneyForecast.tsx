/**
 * The money assistant's answers about what is coming: the 8-week forecast, a
 * «what if», closing a shortfall, the month's expenses, break-even, and the
 * partners' shares. All are computed from the current data when they are drawn:
 * the chat keeps the question, never the numbers.
 */
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { FileText, LifeBuoy, MessageCircle, Settings2 } from "lucide-react";
import { toast } from "sonner";
import type { AppState } from "@/lib/types";
import { useLang, useT } from "@/lib/i18n";
import { fcText, type Fc } from "@/lib/i18n-forecast";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { forecast, gapPlan, type CashEvent, type CashForecast, type DueCustomer, type JobNote } from "@/lib/cash-forecast";
import { analyseExpenses, breakEven } from "@/lib/expense-analysis";
import { partnerMonth, partnerShares, safeLimit } from "@/lib/partners";
import { partnerReport, weakSpots } from "@/lib/partner-report";
import type { AskQuery } from "@/lib/money-ask";
import { waLink, waPhone } from "@/lib/money-extras";
import { printReport } from "@/lib/report-export";
import { brandName } from "@/lib/brand";
import { Button } from "@/components/ui/button";
import { MonthSelect } from "@/components/MonthSelect";

const small = "text-xs text-muted-foreground";
const good = "rounded-md bg-emerald-50 px-2 py-1.5 font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400";
const bad = "rounded-md bg-red-50 px-2 py-1.5 font-semibold text-destructive dark:bg-red-950/40";
const box = "space-y-3 whitespace-normal";
const m2 = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });

function Row({ label, value, strong, k }: { label: ReactNode; value: ReactNode; strong?: boolean; k?: string }) {
  return (
    <div data-row={k} className={`flex items-baseline justify-between gap-3 ${strong ? "font-semibold" : ""}`}>
      <span className="min-w-0">{label}</span>
      <span dir="ltr" className="shrink-0 whitespace-nowrap">
        {value}
      </span>
    </div>
  );
}

function Part({ title, children, k }: { title: ReactNode; children: ReactNode; k?: string }) {
  return (
    <div data-part={k} className="space-y-1 border-t border-border pt-2">
      <div className="font-semibold">{title}</div>
      {children}
    </div>
  );
}

const eventName = (e: CashEvent, f: Fc) =>
  f(`k_${e.kind}`, { name: e.label, month: e.month ?? "" });

const names = (list: JobNote[], n = 5) => `${list.slice(0, n).map((x) => x.label).join("، ")}${list.length > n ? ` +${list.length - n}` : ""}`;

/** What is not in the numbers, and what would put it there. */
function Missing({ c, f }: { c: CashForecast; f: Fc }) {
  const sum = (l: JobNote[]) => fmtMoney(l.reduce((a, x) => a + x.amount, 0));
  const bare = c.unpriced.filter((x) => x.amount <= 0).length;
  const lines: string[] = [
    ...(c.undated.length ? [`${f("fc_undated", { amount: sum(c.undated) })} ${names(c.undated)}`] : []),
    ...(c.overdue.length ? [`${f("fc_overdue", { amount: sum(c.overdue) })} ${names(c.overdue)}`] : []),
    ...(c.unpriced.length ? [`${f("fc_unpriced")} ${names(c.unpriced)}.${bare ? ` ${f("fc_unpricedZero", { n: bare })}` : ""}`] : []),
    ...(c.partlyPriced.length ? [`${f("fc_partly")} ${names(c.partlyPriced)}`] : []),
    ...(c.noObligations ? [f("fc_noObl")] : []),
    ...(c.noEmployees ? [f("fc_noEmp")] : []),
    ...(!c.running ? [f("fc_noRunning")] : []),
    ...(c.pendingBills > 0 ? [f("fc_pendingBills", { amount: fmtMoney(c.pendingBills) })] : []),
    ...(c.pendingIn > 0 ? [f("fc_pendingIn", { amount: fmtMoney(c.pendingIn) })] : []),
    ...(c.noAccount > 0 ? [f("fc_noAccount", { n: c.noAccount })] : []),
  ];
  if (!lines.length) return null;
  return (
    <Part title={f("fc_missing")} k="missing">
      <ul className="space-y-1 text-xs text-amber-700 dark:text-amber-400">
        {lines.map((x) => (
          <li key={x}>• {x}</li>
        ))}
      </ul>
    </Part>
  );
}

function How({ c, f }: { c: CashForecast; f: Fc }) {
  const r = c.running;
  const pay = c.events.find((e) => e.kind === "salary" && e.date > c.today);
  return (
    <details className={small}>
      <summary className="cursor-pointer">{f("fc_how")}</summary>
      <div className="space-y-1 pt-1">
        <p>{f("fc_howRules")}</p>
        {r && <p>{f("fc_howRunning", { amount: fmtMoney(r.perMonth), basis: r.months > 1 ? f("fc_basisMonths", { n: r.months }) : r.months ? f("fc_basisMonth") : f("fc_basisDays", { n: r.days }) })}</p>}
        {pay && <p>{c.payDay.guessed ? f("fc_howPayDayGuess") : f("fc_howPayDay", { date: fmtDate(pay.date) })}</p>}
        {(c.laterIn > 0 || c.laterMaterials > 0) && <p>{f("fc_later", { in: fmtMoney(c.laterIn), out: fmtMoney(c.laterMaterials) })}</p>}
      </div>
    </details>
  );
}

function DueList({ list, f, limit = 5, extra }: { list: DueCustomer[]; f: Fc; limit?: number; extra?: (d: DueCustomer) => ReactNode }) {
  return (
    <>
      {list.slice(0, limit).map((d) => (
        <div key={d.customerId} data-due={d.customerId} className="space-y-1 py-0.5">
          <Row
            label={
              <>
                {d.name} <span className={small}>({d.days > 0 ? f("fc_days", { n: d.days }) : f("fc_today")})</span>
              </>
            }
            value={fmtMoney(d.amount)}
          />
          {extra?.(d)}
        </div>
      ))}
      {list.length > limit && <div className={small}>+{list.length - limit}</div>}
    </>
  );
}

function Headline({ c, f }: { c: CashForecast; f: Fc }) {
  if (!c.shortfall)
    return (
      <p className={good} data-headline="ok">
        {f("fc_ok", { low: fmtMoney(c.low.amount), date: fmtDate(c.low.date) })}
      </p>
    );
  const g = c.shortfall;
  return (
    <div className={bad} data-headline="gap">
      <p>{f("fc_gap", { amount: fmtMoney(g.amount), week: g.week, date: fmtDate(g.date) })}</p>
      {c.low.week !== g.week && <p>{f("fc_deeper", { amount: fmtMoney(-c.low.amount), date: fmtDate(c.low.date) })}</p>}
      {g.causes.length > 0 && <p className="text-xs font-normal">{f("fc_why", { what: g.causes.map((e) => `${eventName(e, f)} ${fmtMoney(-e.amount)}`).join("، ") })}</p>}
    </div>
  );
}

/** Materials nobody priced: an estimate, so on its own and in none of the numbers above it. */
function Estimate({ c, f, list }: { c: CashForecast; f: Fc; list?: boolean }) {
  const { total, low } = c.estimate;
  if (!(total > 0)) return null;
  return (
    <div className="space-y-1 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300" data-estimate={total}>
      <p className="font-semibold">{f("es_title", { amount: fmtMoney(total) })}</p>
      <p>{f("es_what")}</p>
      <p>{low < 0 ? f("es_gap", { amount: fmtMoney(-low) }) : f("es_low", { low: fmtMoney(low) })}</p>
      {list && (
        <details>
          <summary className="cursor-pointer">{f("es_jobs")}</summary>
          {c.unpriced
            .filter((x) => x.amount > 0)
            .sort((a, b) => b.amount - a.amount)
            .map((x) => (
              <Row key={x.orderId} label={x.label} value={fmtMoney(x.amount)} />
            ))}
        </details>
      )}
    </div>
  );
}

function ForecastCard({ s, f, onAsk }: { s: AppState; f: Fc; onAsk: (q: AskQuery) => void }) {
  const c = useMemo(() => forecast(s), [s]);
  return (
    <div className={box} data-ask="forecast">
      <div className="font-semibold">{f("fc_title")}</div>
      <Headline c={c} f={f} />
      <Estimate c={c} f={f} list />
      <div>
        <Row label={f("fc_cash")} value={fmtMoney(c.cash)} strong k="cash" />
        {c.custody > 0 && <p className={small}>{f("fc_custody", { amount: fmtMoney(c.custody) })}</p>}
      </div>
      <div>
        {c.weeks.map((w) => (
          <details key={w.no} data-week={w.no} className="border-t border-border py-1.5">
            <summary className="cursor-pointer list-none">
              <Row
                label={
                  <>
                    {f("fc_week")} {w.no} <span className={small}>{fmtDate(w.from).slice(5)} ← {fmtDate(w.to).slice(5)}</span>
                  </>
                }
                value={<span className={w.end < 0 ? "text-destructive" : ""}>{fmtMoney(w.end)}</span>}
                strong
              />
              <div className={`flex justify-between gap-3 ${small}`}>
                <span>
                  {f("fc_in")} {fmtMoney(w.in)}
                </span>
                <span>
                  {f("fc_out")} {fmtMoney(w.out)}
                </span>
              </div>
              {w.low < 0 && w.end >= 0 && <p className="text-xs text-destructive">{f("fc_dips", { low: fmtMoney(w.low) })}</p>}
            </summary>
            <div className="space-y-0.5 pt-1 text-xs">
              {w.events.length ? (
                w.events.map((e, i) => <Row key={i} label={`${fmtDate(e.date).slice(5)} · ${eventName(e, f)}`} value={fmtMoney(e.amount)} />)
              ) : (
                <p className="text-muted-foreground">{f("fc_nothing")}</p>
              )}
            </div>
          </details>
        ))}
      </div>
      {c.shortfall && (
        <Button size="sm" variant="outline" data-gap-plan onClick={() => onAsk({ q: "gapPlan" })}>
          <LifeBuoy className="me-1 h-4 w-4" /> {f("fc_plan")}
        </Button>
      )}
      {c.due.length > 0 && (
        <Part title={`${f("fc_due")}: ${fmtMoney(c.dueTotal)}`} k="due">
          <DueList list={c.due} f={f} />
          <p className={small}>{f("fc_dueNote")}</p>
        </Part>
      )}
      <Missing c={c} f={f} />
      <How c={c} f={f} />
    </div>
  );
}

function WhatIfCard({ s, f, q, partner }: { s: AppState; f: Fc; q: Extract<AskQuery, { q: "whatIf" }>; partner: boolean }) {
  // Asked last week for «next week»: that day has come, so the move is counted from today.
  const move = useMemo(() => ({ amount: q.dir === "in" ? q.amount : -q.amount, date: q.date < todayISO() ? todayISO() : q.date, label: q.label }), [q]);
  const [a, b] = useMemo(() => [forecast(s), forecast(s, q.amount > 0 ? [move] : [])], [s, q.amount, move]);
  if (!(q.amount > 0)) return <p data-ask="whatIf-ask">{f("wi_noAmount")}</p>;
  if (move.date > a.until) return <p data-ask="whatIf-far">{f("wi_far", { date: fmtDate(move.date) })}</p>;
  const says = !b.shortfall
    ? { ok: true, text: a.shortfall ? f("wi_helps", { low: fmtMoney(b.low.amount) }) : f("wi_fine", { low: fmtMoney(b.low.amount), date: fmtDate(b.low.date) }) }
    : !a.shortfall
      ? { ok: false, text: f("wi_bad", { amount: fmtMoney(-b.low.amount), week: b.shortfall.week }) }
      : { ok: false, text: f(b.low.amount > a.low.amount ? "wi_eases" : "wi_worse", { amount: fmtMoney(-b.low.amount) }) };
  const gap = (c: CashForecast) => (c.shortfall ? f("wi_weekN", { n: c.shortfall.week }) : f("wi_none"));
  return (
    <div className={box} data-ask="whatIf">
      <div className="font-semibold">{f("wi_title", { what: q.label })}</div>
      <p className={says.ok ? good : bad} data-headline={says.ok ? "ok" : "gap"}>
        {says.text}
      </p>
      <p className={small}>{f("wi_when", { dir: f(q.dir === "in" ? "wi_in" : "wi_out"), amount: fmtMoney(q.amount), date: fmtDate(move.date) })}</p>
      <table className="w-full text-sm">
        <thead>
          <tr className={small}>
            <th />
            <th className="text-start font-normal">{f("wi_before")}</th>
            <th className="text-start font-normal">{f("wi_after")}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{f("wi_low")}</td>
            <td dir="ltr" className="text-start" data-wi="before">{fmtMoney(a.low.amount)}</td>
            <td dir="ltr" className="text-start font-semibold" data-wi="after">{fmtMoney(b.low.amount)}</td>
          </tr>
          <tr>
            <td>{f("wi_firstGap")}</td>
            <td>{gap(a)}</td>
            <td className="font-semibold">{gap(b)}</td>
          </tr>
        </tbody>
      </table>
      <Estimate c={b} f={f} />
      {q.dir === "out" && b.events.some((e) => e.kind === "materials") && /(خامات|زجاج|قطاع|بروفايل|اكسسوار|حديد|بضاعه)/.test(q.label) && <p className={small}>{f("wi_materials")}</p>}
      <p className={small}>{f("wi_nothing")}</p>
      {/* Cash that can take it is not profit that may be shared out: the limit answers that. */}
      {q.dir === "out" && /(وزع|ارباح|سحب|شركا)/.test(q.label) && (
        <>
          <p className="text-xs text-amber-700 dark:text-amber-400" data-wi="payout">
            {f("wi_payout")}
          </p>
          {partner && <Safe s={s} f={f} />}
        </>
      )}
    </div>
  );
}

function GapCard({ s, f }: { s: AppState; f: Fc }) {
  const lang = useLang();
  const c = useMemo(() => forecast(s), [s]);
  const g = useMemo(() => gapPlan(c), [c]);
  if (!g)
    return (
      <div className={box} data-ask="gapPlan-none">
        <p className={good}>{f("gp_none", { low: fmtMoney(c.low.amount), date: fmtDate(c.low.date) })}</p>
        <Estimate c={c} f={f} />
      </div>
    );
  const text = (d: DueCustomer) =>
    f("wa_text", { name: d.name, amount: fmtMoney(d.amount), orders: d.orders.map((no) => f("wa_order", { no })).join("، "), brand: brandName("ar") });
  return (
    <div className={box} data-ask="gapPlan">
      <div className="font-semibold">{f("gp_title")}</div>
      <p className={bad}>{f("gp_need", { amount: fmtMoney(g.need), date: fmtDate(c.low.date) })}</p>
      <Estimate c={c} f={f} />
      <Part title={f("gp_collect")} k="collect">
        {g.collect.length ? (
          <>
            <DueList
              list={g.collect}
              f={f}
              extra={(d) => {
                const after = g.collect.find((x) => x.customerId === d.customerId)!.after;
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={small}>{after > 0 ? f("gp_stillAfter", { amount: fmtMoney(after) }) : f("gp_covers")}</span>
                    <Button size="sm" variant="outline" className="h-7 px-2" data-gap-wa={d.customerId} onClick={() => window.open(waLink(d.phone, text(d)), "_blank", "noopener")}>
                      <MessageCircle className="me-1 h-3.5 w-3.5" /> {f("gp_wa")}
                    </Button>
                    {!waPhone(d.phone) && <span className={`w-full ${small}`}>{f("gp_noPhone")}</span>}
                  </div>
                );
              }}
            />
            <p className={small}>{f("gp_waNote")}</p>
          </>
        ) : (
          <p>{f("gp_noDue")}</p>
        )}
      </Part>
      <Part title={f("gp_postpone")} k="postpone">
        {g.postpone.length ? (
          <>
            {g.postpone.map((p) => (
              <div key={p.supplierId} data-postpone={p.supplierId}>
                <div>{p.name}</div>
                <div className={small}>{f("gp_postponeRow", { amount: fmtMoney(p.amount), date: fmtDate(p.to), week: p.week })}</div>
              </div>
            ))}
            <p className={small}>{f("gp_postponeNote")}</p>
          </>
        ) : (
          <p>{f("gp_noPostpone")}</p>
        )}
      </Part>
      {g.still > 0 && <p className="text-destructive">{f("gp_still", { amount: fmtMoney(g.still) })}</p>}
      {lang === "en" && <p className={small}>The customer's message is in Arabic.</p>}
    </div>
  );
}

function ExpensesCard({ s, f, month: initial }: { s: AppState; f: Fc; month: string }) {
  const lang = useLang();
  const [month, setMonth] = useState(initial);
  const a = useMemo(() => analyseExpenses(s, month), [s, month]);
  const up = a.rows.filter((r) => r.up);
  const list = a.rows.filter((r) => r.now > 0 || r.avg > 0);
  return (
    <div className={box} data-ask="expenses">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{f("ex_title", { month })}</span>
        <MonthSelect value={month} onChange={setMonth} lang={lang} className="h-8" />
      </div>
      {!(a.total > 0) ? (
        <p>{f("ex_empty")}</p>
      ) : (
        <p className={up.length ? bad : a.months.length ? good : ""} data-headline={up.length ? "up" : "ok"}>
          {up.length ? `${f("ex_upHead", { n: up.length })}: ${up.slice(0, 3).map((r) => r.category).join("، ")}` : f(a.months.length ? "ex_noUp" : "ex_noAvg")}
        </p>
      )}
      {a.months.length > 0 && (
        <p className={small}>
          {f(a.months.length === 3 ? "ex_avgOf3" : "ex_avgOf", { n: a.months.length, months: a.months.join("، ") })} {a.day ? f("ex_toDay", { day: a.day }) : ""}
        </p>
      )}
      {list.length > 0 && (
        <table className="w-full text-sm" data-expense-table>
          <thead>
            <tr className={small}>
              <th />
              <th className="text-start font-normal">{f("ex_now")}</th>
              {a.months.length > 0 && <th className="text-start font-normal">{f("ex_avg")}</th>}
            </tr>
          </thead>
          <tbody>
            {[...list, { category: f("ex_total"), now: a.total, avg: a.avgTotal, pct: a.avgTotal > 0 ? (a.total - a.avgTotal) / a.avgTotal : null, up: false, diff: 0 }].map((r, i) => (
              <tr key={r.category} className={`border-t border-border ${i === list.length ? "font-semibold" : ""}`}>
                <td className="py-1">
                  {r.category}
                  {r.up && <span className="ms-1 text-xs text-destructive">{r.pct == null ? f("ex_new") : `${f("ex_up")} ${Math.round(r.pct * 100)}%`}</span>}
                </td>
                <td dir="ltr" className="text-start">{fmtMoney(r.now)}</td>
                {a.months.length > 0 && <td dir="ltr" className="text-start text-muted-foreground">{fmtMoney(r.avg)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {a.twice.length > 0 && (
        <Part title={f("ex_twice")} k="twice">
          {a.twice.map((x) => (
            <div key={x.b.id} data-twice={x.why}>
              {f(x.why === "same" ? "ex_twiceRow" : "ex_twiceObl", { category: x.a.category, amount: fmtMoney(x.a.amount), a: fmtDate(x.a.date), b: fmtDate(x.b.date) })}
              {x.a.voucherNo && x.b.voucherNo ? <span className={small}> {f("ex_twiceNo", { a: x.a.voucherNo, b: x.b.voucherNo })}</span> : null}
            </div>
          ))}
          <p className={small}>{f("ex_twiceNote")}</p>
        </Part>
      )}
      {a.total > 0 && (
        <Part title={f("ex_perM2")} k="perM2">
          <p>{a.perM2 == null ? f("ex_perM2None") : f("ex_perM2Row", { rate: fmtMoney(a.perM2), overhead: fmtMoney(a.overhead), area: m2(a.area) })}</p>
          {a.avgPerM2 != null && <p>{f("ex_perM2Avg", { rate: fmtMoney(a.avgPerM2) })}</p>}
          <p className={small}>{f("ex_perM2Note")}</p>
        </Part>
      )}
    </div>
  );
}

function BreakEvenCard({ s, f, month: initial }: { s: AppState; f: Fc; month: string }) {
  const lang = useLang();
  const [month, setMonth] = useState(initial);
  const b = useMemo(() => breakEven(s, month), [s, month]);
  const p = b.profit.profit;
  const pending = b.profit.salaries + b.profit.obligations;
  const now = month === todayISO().slice(0, 7);
  const loses = b.op.pricePerM2 != null && b.op.directPerM2 != null && b.op.pricePerM2 <= b.op.directPerM2;
  return (
    <div className={box} data-ask="breakEven">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{f("be_title", { month })}</span>
        <MonthSelect value={month} onChange={setMonth} lang={lang} className="h-8" />
      </div>
      <p className={p >= 0 ? good : bad} data-headline={p >= 0 ? "ok" : "gap"}>
        {f(p >= 0 ? (now ? "be_win" : "be_winPast") : now ? "be_lose" : "be_losePast", { amount: fmtMoney(Math.abs(p)) })}
      </p>
      <p className={small}>
        {f("ps_rule")} {pending > 0 ? f("be_pending", { amount: fmtMoney(pending) }) : ""}
      </p>
      <div data-part="need">
        {b.need != null ? (
          <>
            <p>{f("be_need", { need: m2(b.need) })}</p>
            <p className="font-semibold">{b.left! > 0 ? f("be_left", { done: m2(b.delivered), left: m2(b.left!) }) : f("be_done", { done: m2(b.delivered) })}</p>
          </>
        ) : (
          <p>{f(loses ? "be_loss" : "be_noNeed")}</p>
        )}
        {b.others > 0 && <p className={small}>{f("be_others", { others: m2(b.others) })}</p>}
      </div>
      <Part title={f("be_cheap")} k="cheap">
        {b.cheap.length ? (
          b.cheap.slice(0, 6).map((j) => (
            <div key={j.order.id} data-cheap={j.order.id}>
              <div>{j.label}</div>
              <div className="text-xs text-destructive">
                {f("be_cheapRow", { price: fmtMoney(j.pricePerM2), cost: fmtMoney(j.costPerM2) })}
                {j.average ? <span className="text-muted-foreground"> ({f("be_average")})</span> : null}
              </div>
            </div>
          ))
        ) : (
          <p>{f(b.op.directPerM2 == null && b.op.rate == null ? "be_noCost" : "be_noCheap")}</p>
        )}
        {b.op.rate == null && b.cheap.length > 0 && <p className={small}>{f("be_noRate")}</p>}
        {b.noArea.length > 0 && <p className={small}>{f("be_noArea", { names: b.noArea.slice(0, 5).join("، ") })}</p>}
      </Part>
    </div>
  );
}

/** The split is not there to answer from: says what is missing, with the way to it. */
function NoSplit({ s, f }: { s: AppState; f: Fc }) {
  return (
    <div className={box} data-ask="partners-setup">
      <p>{f(s.partnerSetup === undefined ? "ps_notReady" : "ps_noSetup")}</p>
      {s.partnerSetup !== undefined && <SplitLink label={f("ps_open")} />}
    </div>
  );
}
function SplitLink({ label }: { label: string }) {
  return (
    <Link to="/settings" hash="partners" className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-2 hover:underline">
      <Settings2 className="h-4 w-4" /> {label}
    </Link>
  );
}

function Safe({ s, f }: { s: AppState; f: Fc }) {
  const l = useMemo(() => {
    const sh = partnerShares(s);
    return sh ? safeLimit(s, sh) : null;
  }, [s]);
  if (!l) return null;
  const weak = weakSpots(l);
  return (
    <Part title={f("sl_title")} k="safe">
      {l.amount == null ? (
        <p data-safe="blocked">{f("sl_blocked")}</p>
      ) : (
        <>
          {l.amount > 0 ? (
            <div className={good} data-safe={l.amount}>
              <Row label={f("sl_amount")} value={fmtMoney(l.amount)} />
            </div>
          ) : (
            <p className={bad} data-safe="0">
              {f("sl_zero")}
            </p>
          )}
          <p className={small}>{l.undistributed <= 0 ? f("sl_noProfit") : l.by === "profit" ? f("sl_byProfit") : f("sl_byCash", { profit: fmtMoney(l.undistributed) })}</p>
          <Row label={f("sl_undistributed")} value={fmtMoney(l.undistributed)} />
          <Row label={f("sl_low", { date: fmtDate(l.low.date) })} value={fmtMoney(l.low.amount)} />
          <Row label={f("sl_reserve")} value={fmtMoney(-l.reserve)} />
          {l.laterMaterials > 0 && <Row label={f("sl_later")} value={fmtMoney(-l.laterMaterials)} />}
          {l.estimate > 0 && <Row label={f("sl_estimate")} value={fmtMoney(-l.estimate)} />}
          <Row label={f("sl_room")} value={fmtMoney(l.cashRoom)} strong />
          {l.amount > 0 && (
            <div className="pt-1" data-safe-split>
              <div className={small}>{f("sl_split")}</div>
              {l.parts.map((p) => (
                <Row key={p.partner.id} label={p.partner.name} value={fmtMoney(p.amount)} />
              ))}
              <p className={small}>{f("sl_splitNote")}</p>
            </div>
          )}
        </>
      )}
      {l.amount != null && weak.length > 0 && (
        <div className="text-xs text-amber-700 dark:text-amber-400" data-safe-weak>
          {f("sl_weak")}
          <ul>
            {weak.map((w) => (
              <li key={w.key}>
                • {f(w.key, w.vars)} {w.names?.slice(0, 5).join("، ")}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className={small}>{f("sl_guide")}</p>
    </Part>
  );
}

function PartnersCard({ s, f }: { s: AppState; f: Fc }) {
  const x = useMemo(() => partnerShares(s), [s]);
  if (!x) return <NoSplit s={s} f={f} />;
  const { profit: p } = x;
  return (
    <div className={box} data-ask="partners">
      <div>
        <div className="font-semibold">{f("ps_title")}</div>
        <div className={small}>{f("ps_since", { from: x.setup.startMonth, to: f("ps_now") })}</div>
      </div>
      {x.rows.map((r) => (
        <div key={r.partner.id} data-partner={r.partner.name} className="rounded-md border border-border p-2">
          <Row
            label={`${r.partner.name} (${r.partner.share}%)`}
            value={
              <span dir="auto" className={r.balance < 0 ? "text-destructive" : ""}>
                {Math.abs(r.balance) < 0.005 ? f("ps_even") : `${f(r.balance > 0 ? "ps_owed" : "ps_owes")} ${fmtMoney(Math.abs(r.balance))}`}
              </span>
            }
            strong
          />
          <div className={small}>
            {r.partner.opening !== 0 && <Row label={f("ps_opening")} value={fmtMoney(r.partner.opening)} />}
            <Row label={f("ps_share")} value={fmtMoney(r.profit)} />
            <Row label={f("ps_drew")} value={fmtMoney(-r.drawings)} />
            {r.capitalIn > 0 && <p>{f("ps_capital", { amount: fmtMoney(r.capitalIn) })}</p>}
          </div>
        </div>
      ))}
      <div data-part="profit">
        <Row label={f("ps_books")} value={fmtMoney(p.books)} />
        {p.salaries > 0 && <Row label={f("ps_pendingSalaries")} value={fmtMoney(-p.salaries)} />}
        {p.obligations > 0 && <Row label={f("ps_pendingObl")} value={fmtMoney(-p.obligations)} />}
        <Row label={f("ps_profit")} value={fmtMoney(p.profit)} strong />
        <p className={small}>{f("ps_rule")}</p>
      </div>
      {x.loose.length > 0 && (
        <Part title={f("ps_loose")} k="loose">
          {x.loose.map((n) => (
            <div key={n.name} data-loose={n.name}>
              {n.out > 0 && f("ps_looseRow", { name: n.name || f("ps_noName"), out: fmtMoney(n.out) })} {n.in > 0 && f("ps_looseRowIn", { name: n.name || f("ps_noName"), in: fmtMoney(n.in) })}
            </div>
          ))}
          <p className="text-xs text-amber-700 dark:text-amber-400">{f("ps_looseNote")}</p>
        </Part>
      )}
      {x.asExpense.count > 0 && <p className="text-xs text-amber-700 dark:text-amber-400">{f("ps_asExpense", { n: x.asExpense.count, amount: fmtMoney(x.asExpense.amount) })}</p>}
      <Safe s={s} f={f} />
      <SplitLink label={f("ps_edit")} />
    </div>
  );
}

/** Opens the partners' page of a month for printing or saving as PDF. */
export function PartnerPdfButton({ s, month }: { s: AppState; month: string }) {
  const t = useT();
  const lang = useLang();
  const f = fcText(lang);
  return (
    <Button
      size="sm"
      variant="outline"
      data-partner-pdf={month}
      onClick={() => {
        const m = partnerReport(s, month, lang);
        if (!m || !printReport(m, lang)) toast.error(t("popupBlocked"));
      }}
    >
      <FileText className="me-1 h-4 w-4" /> {f("pm_print")}
    </Button>
  );
}

function PartnersMonthCard({ s, f, month: initial }: { s: AppState; f: Fc; month: string }) {
  const lang = useLang();
  const [month, setMonth] = useState(initial);
  const x = useMemo(() => ({ own: partnerMonth(s, month), end: partnerShares(s, month) }), [s, month]);
  if (!x.own) return <NoSplit s={s} f={f} />;
  return (
    <div className={box} data-ask="partnersMonth">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{f("pm_title")}</span>
        <MonthSelect value={month} onChange={setMonth} lang={lang} className="h-8" />
      </div>
      <Row label={f("ps_profit")} value={fmtMoney(x.own.profit.profit)} strong k="profit" />
      {x.end ? (
        x.own.rows.map((r, i) => (
          <div key={r.partner.id} className="border-t border-border pt-1" data-partner={r.partner.name}>
            <div className="font-semibold">{r.partner.name}</div>
            <div className={small}>
              <Row label={f("ps_share")} value={fmtMoney(r.profit)} />
              <Row label={f("pm_drewMonth")} value={fmtMoney(r.drawings)} />
            </div>
            <Row label={f("pm_left")} value={fmtMoney(x.end!.rows[i].balance)} />
          </div>
        ))
      ) : (
        <p>{f("pm_beforeStart", { from: s.partnerSetup!.startMonth })}</p>
      )}
      {!s.closedMonths.some((c) => c.month === month) && <p className={small}>{f("pm_draft")}</p>}
      <PartnerPdfButton s={s} month={month} />
    </div>
  );
}

export function AskCard({ q, s, partner, onAsk }: { q: AskQuery; s: AppState; partner: boolean; onAsk: (q: AskQuery) => void }) {
  const f = fcText(useLang());
  switch (q.q) {
    case "forecast":
      return <ForecastCard s={s} f={f} onAsk={onAsk} />;
    case "whatIf":
      return <WhatIfCard s={s} f={f} q={q} partner={partner} />;
    case "gapPlan":
      return <GapCard s={s} f={f} />;
    case "expenses":
      return <ExpensesCard s={s} f={f} month={q.month} />;
    case "breakEven":
      return <BreakEvenCard s={s} f={f} month={q.month} />;
    case "payoutHow":
      return <p data-ask="payoutHow">{f("ps_payoutHow", { name: s.partnerSetup?.partners[0]?.name || f("ps_someone") })}</p>;
    case "partners":
    case "partnersMonth":
      // The database gives the split to partners alone; this only words the answer.
      if (!partner) return <p data-ask="partners-only">{f("ps_only")}</p>;
      return q.q === "partners" ? <PartnersCard s={s} f={f} /> : <PartnersMonthCard s={s} f={f} month={q.month} />;
  }
}
