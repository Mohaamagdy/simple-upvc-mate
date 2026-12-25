/**
 * The quarter's sales target (0080): what to sell and deliver for the profit
 * the partners want, how far along it is, and each salesperson's part of it.
 * Partners only. MyTargetCard is what a salesperson sees: his own amount, and
 * what his own customers signed.
 */
import { useMemo, useState } from "react";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import type { AppState, SalesTarget } from "@/lib/types";
import { useStore } from "@/lib/store";
import { saveSalesTarget } from "@/lib/db";
import { useLang } from "@/lib/i18n";
import { fcText, type Fc } from "@/lib/i18n-forecast";
import { fmtDate, fmtMoneyWhole } from "@/lib/format";
import { addQuarters, defaultQuarter, ENOUGH_CONTRACTS, ENOUGH_JOBS, evenly, FIRST_QUARTER, myTarget, quarterMonths, targetPlan, targetProblem, type Pace, type Phase, type TargetPlan, type Track } from "@/lib/sales-target";
import { bad, box, good, m2, Part, Row, small, warn } from "@/components/AskBits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const money = fmtMoneyWhole;

/** «يناير – مارس 2027». */
export function quarterName(q: string, lang: "ar" | "en") {
  const m = quarterMonths(q);
  const name = (x: string) => new Date(Number(x.slice(0, 4)), Number(x.slice(5)) - 1, 15).toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { month: "long" });
  return `${name(m[0])} – ${name(m[2])} ${q.slice(0, 4)}`;
}
const startOf = (q: string) => fmtDate(`${quarterMonths(q)[0]}-01`);

function Bar({ p }: { p: Pace }) {
  const pct = p.target > 0 ? Math.min(100, Math.round((p.done / p.target) * 100)) : 100;
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full ${p.ahead >= 0 ? "bg-emerald-500" : "bg-amber-500"}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Reached, left, and whether it keeps pace. */
function Progress({ p, phase, f, k }: { p: Pace; phase: Phase; f: Fc; k: string }) {
  return (
    <div data-pace={k} data-ok={p.ahead >= 0 ? "1" : "0"} className="space-y-1">
      <Row label={f("tg_done")} value={money(p.done)} strong />
      <Bar p={p} />
      {p.left > 0 ? <Row label={f("tg_left")} value={money(p.left)} /> : <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{f("tg_reached")}</p>}
      {phase === "running" && p.left > 0 && (
        <p className={p.ahead >= 0 ? "text-xs text-emerald-700 dark:text-emerald-400" : "text-xs text-destructive"}>
          {p.ahead >= 0 ? f("tg_ahead", { due: money(p.due) }) : f("tg_behind", { due: money(p.due), amount: money(-p.ahead) })}
        </p>
      )}
      {phase === "running" && p.ahead < 0 && p.monthly != null && <p className={small}>{f("tg_catch", { amount: money(p.monthly) })}</p>}
      {phase === "over" && p.left > 0 && <p className="text-xs text-destructive">{f("tg_missed")}</p>}
    </div>
  );
}

function Follow({ title, t, phase, f, k }: { title: string; t: Track; phase: Phase; f: Fc; k: string }) {
  return (
    <div className="space-y-1 rounded-md border border-border p-2">
      <div className="font-semibold">
        {title} <span className={`font-normal ${small}`}>{f("tg_count", { n: t.contracts, area: m2(t.area) })}</span>
      </div>
      <Progress p={t} phase={phase} f={f} k={k} />
    </div>
  );
}

function Costs({ p, f, withRunning }: { p: TargetPlan; f: Fc; withRunning: boolean }) {
  const c = p.costs;
  const g = p.margin;
  const basis = c.runningBasis;
  return (
    <Part title={f("tg_how")} k="how">
      <Row label={f("tg_obligations")} value={money(c.obligations)} k="obligations" />
      <Row label={f("tg_salaries")} value={money(c.salaries)} k="salaries" />
      {c.assets > 0 && <Row label={f("tg_assets")} value={money(c.assets)} k="assets" />}
      {c.running > 0 && <Row label={f("tg_running")} value={money(c.running)} k="running" />}
      <Row label={f("tg_profit")} value={money(p.profit)} k="profit" />
      {p.otherIncome > 0 && <Row label={f("tg_other")} value={money(-p.otherIncome)} k="other" />}
      <Row label={f("tg_toEarn")} value={money(p.toEarn)} strong k="toEarn" />
      {g.used != null && <Row label={f("tg_share")} value={`${g.used}%`} strong k="share" />}
      {g.source === "typed" && (
        <p className={small} data-share="typed">
          {f("tg_typed", { n: ENOUGH_JOBS, jobs: g.jobs })} {g.measured != null ? f("tg_soFar", { pct: g.measured }) : ""}
        </p>
      )}
      {g.source === "measured" && (
        <p className={small} data-share="measured">
          {f("tg_measured", { jobs: g.jobs })} {g.typed != null ? f("tg_wasTyped", { pct: g.typed }) : ""}
        </p>
      )}
      {g.leftOut > 0 && <p className={warn}>{f("tg_leftOut", { n: g.leftOut })}</p>}
      {c.running > 0 && basis && basis.months === 0 && <p className={small}>{f("tg_runningDays", { n: basis.days })}</p>}
      {!withRunning && basis && <p className={warn}>{f("tg_runningOut", { amount: money(basis.perMonth) })}</p>}
      {withRunning && !basis && <p className={small}>{f("tg_runningNone")}</p>}
    </Part>
  );
}

function Monthly({ p, f }: { p: TargetPlan; f: Fc }) {
  const x = p.monthly;
  const a = p.averages;
  if (!x) return null;
  const known = [...(a.perM2 ? [f("tg_avgM2", { amount: money(a.perM2) })] : []), ...(a.perContract ? [f("tg_avgContract", { amount: money(a.perContract) })] : [])];
  return (
    <Part title={f("tg_monthly")} k="monthly">
      <Row label={f("tg_sales")} value={money(x.sales)} strong k="m-sales" />
      {x.m2 != null && <Row label={f("tg_m2")} value={m2(x.m2)} k="m-m2" />}
      {x.contracts != null && <Row label={f("tg_contracts")} value={m2(x.contracts)} k="m-contracts" />}
      {known.length > 0 && <p className={small}>{f("tg_avg", { what: known.join("، "), n: a.contracts })}</p>}
      {x.contractsWithoutBig != null && a.big && (
        <p className={warn} data-big>
          {f("tg_big", { total: money(a.big.total), avg: money(a.big.without), n: x.contractsWithoutBig })}
        </p>
      )}
      {x.m2 == null && <p className={warn}>{f("tg_noM2", { need: ENOUGH_CONTRACTS, n: a.withArea })}</p>}
      {x.contracts == null && <p className={warn}>{f("tg_noContract", { need: ENOUGH_CONTRACTS, n: a.contracts })}</p>}
    </Part>
  );
}

function Team({ p, f }: { p: TargetPlan; f: Fc }) {
  if (!p.people.length) return null;
  const gap = p.need != null ? Math.round(p.peopleTotal - p.need) : 0;
  return (
    <Part title={f("tg_team")} k="team">
      {p.people.map((x) => (
        <div key={x.id} data-person={x.id} className="space-y-1 rounded-md border border-border p-2">
          <Row label={x.name || f("tg_gone")} value={money(x.target)} strong />
          {p.phase !== "before" && <Progress p={x} phase={p.phase} f={f} k={x.id} />}
        </div>
      ))}
      {Math.abs(gap) >= 1 && <p className={gap < 0 ? warn : small}>{f(gap < 0 ? "tg_teamLess" : "tg_teamMore", { total: money(p.peopleTotal), amount: money(Math.abs(gap)) })}</p>}
      {p.phase !== "before" && p.restSold > 0 && <Row label={f("tg_rest")} value={money(p.restSold)} k="rest" />}
      <p className={small}>{f("tg_owner")}</p>
    </Part>
  );
}

function Plan({ p, f, withRunning }: { p: TargetPlan; f: Fc; withRunning: boolean }) {
  return (
    <>
      {p.need == null ? (
        <p className={p.noNeed === "margin" ? "text-amber-700 dark:text-amber-400" : bad} data-headline="none">
          {f(`tg_no_${p.noNeed!}`)}
        </p>
      ) : (
        <p className={good} data-headline={p.need}>
          {p.need > 0 ? f("tg_need", { need: money(p.need), month: money(p.monthly!.sales) }) : f("tg_covered")}
        </p>
      )}
      {p.sold && p.delivered && (
        <Part title={f("tg_follow")} k="follow">
          {p.phase === "before" ? (
            <p>{f("tg_before", { date: startOf(p.quarter) })}</p>
          ) : (
            <>
              <Follow title={f("tg_soldTitle")} t={p.sold} phase={p.phase} f={f} k="sold" />
              <Follow title={f("tg_deliveredTitle")} t={p.delivered} phase={p.phase} f={f} k="delivered" />
              {p.earned != null && <Row label={f(p.phase === "over" ? "tg_earnedOver" : "tg_earned")} value={money(p.earned)} strong k="earned" />}
              {p.costless > 0 && <p className={warn}>{f("tg_costless", { n: p.costless })}</p>}
            </>
          )}
          {p.phase !== "over" && p.backlog.contracts > 0 && (
            <p className={small} data-backlog={p.backlog.value}>
              {f("tg_backlog", { n: p.backlog.contracts, amount: money(p.backlog.value) })}
            </p>
          )}
        </Part>
      )}
      <Monthly p={p} f={f} />
      <Team p={p} f={f} />
      <Costs p={p} f={f} withRunning={withRunning} />
      <details className={small}>
        <summary className="cursor-pointer">{f("tg_rules")}</summary>
        <p className="pt-1">{f("tg_rulesText")}</p>
      </details>
    </>
  );
}

/** As typed: a half-written number stays as it is until saved. */
interface Draft {
  profit: string;
  margin: string;
  withRunning: boolean;
  people: Record<string, string>;
}
const num = (x: string) => Number(x.replace(/,/g, "")) || 0;

function Quarter({ s, f, quarter, asked }: { s: AppState; f: Fc; quarter: string; asked: number }) {
  const saved = s.salesTargets!.find((x) => x.quarter === quarter);
  // A new quarter starts from the last one's share: only the profit is asked again.
  const before = [...s.salesTargets!].filter((x) => x.quarter < quarter).sort((a, b) => (a.quarter < b.quarter ? 1 : -1))[0];
  const from = (x: SalesTarget | undefined, profit: number): Draft => ({
    profit: profit > 0 ? String(profit) : x && x === saved ? String(x.profit) : "",
    margin: x?.margin != null ? String(x.margin) : "",
    withRunning: x?.withRunning ?? true,
    people: x && x === saved ? Object.fromEntries(x.people.map((p) => [p.id, String(p.amount)])) : {},
  });
  // Asked with another profit than the saved one: offered as a change, saved only on the button.
  const [edited, setDraft] = useState<Draft | null>(() => (saved && asked > 0 && asked !== saved.profit ? from(saved, asked) : null));
  const draft = edited ?? (saved ? null : from(before, asked));
  const [busy, setBusy] = useState(false);
  const team = s.users.filter((u) => u.role === "sales" && u.active);

  const next: SalesTarget | null = draft
    ? {
        quarter,
        profit: num(draft.profit),
        margin: draft.margin.trim() ? num(draft.margin) : null,
        withRunning: draft.withRunning,
        people: team.map((u) => ({ id: u.id, amount: num(draft.people[u.id] ?? "") })).filter((x) => x.amount !== 0),
      }
    : null;
  const shown = next ?? saved!;
  const plan = useMemo(() => targetPlan(s, shown), [s, JSON.stringify(shown)]);
  const problem = next ? (draft!.profit.trim() ? targetProblem(next) : "profit") : null;

  const save = async () => {
    if (!next) return;
    if (problem) return void toast.error(f(`tg_e_${problem}`));
    setBusy(true);
    try {
      await saveSalesTarget(next);
      setDraft(null);
      toast.success(f("tg_saved"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!draft)
    return (
      <>
        <Plan p={plan} f={f} withRunning={shown.withRunning} />
        <Button size="sm" variant="outline" data-target-edit onClick={() => setDraft(from(saved, 0))}>
          <Pencil className="me-1 h-4 w-4" /> {f("tg_edit")}
        </Button>
      </>
    );
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const basis = plan.costs.runningBasis;
  return (
    <>
      <div className="space-y-2" data-target-form>
        <p className={small}>{saved ? f("tg_unsavedOver", { profit: money(saved.profit) }) : f("tg_unsaved")}</p>
        <div>
          <Label>{f("tg_f_profit")}</Label>
          <Input data-target="profit" type="number" min="0" inputMode="numeric" value={draft.profit} onChange={(e) => set({ profit: e.target.value })} />
        </div>
        <div>
          <Label>{f("tg_f_margin")}</Label>
          <Input data-target="margin" type="number" min="0" max="100" step="0.5" inputMode="decimal" value={draft.margin} onChange={(e) => set({ margin: e.target.value })} />
          <p className={`mt-1 ${small}`}>{f("tg_f_marginNote")}</p>
        </div>
        {basis && (
          <label className="flex items-start gap-2 text-sm">
            <input data-target="running" type="checkbox" className="mt-1" checked={draft.withRunning} onChange={(e) => set({ withRunning: e.target.checked })} />
            <span>{f("tg_f_running", { amount: money(basis.perMonth) })}</span>
          </label>
        )}
        {team.length > 0 && (
          <div className="space-y-2 border-t border-border pt-2">
            <div className="font-semibold">{f("tg_f_team")}</div>
            {team.map((u) => (
              <div key={u.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1">{u.name}</span>
                <Input data-target-person={u.id} type="number" min="0" inputMode="numeric" className="w-36" value={draft.people[u.id] ?? ""} onChange={(e) => set({ people: { ...draft.people, [u.id]: e.target.value } })} />
              </div>
            ))}
            {plan.need != null && plan.need > 0 && (
              <Button size="sm" variant="outline" data-target-even onClick={() => set({ people: Object.fromEntries(evenly(plan.need!, team.length).map((x, i) => [team[i].id, String(x)])) })}>
                {f(team.length > 1 ? "tg_f_even" : "tg_f_all")}
              </Button>
            )}
            <p className={small}>{f("tg_f_teamNote")}</p>
          </div>
        )}
        <div className="flex gap-2">
          <Button size="sm" data-target-save onClick={save} disabled={busy}>
            {f("save")}
          </Button>
          {saved && (
            <Button size="sm" variant="outline" data-target-cancel onClick={() => setDraft(null)} disabled={busy}>
              {f("tg_cancel")}
            </Button>
          )}
        </div>
      </div>
      {draft.profit.trim() && !problem && <Plan p={plan} f={f} withRunning={draft.withRunning} />}
    </>
  );
}

export function TargetCard({ s, f, quarter: initial, profit }: { s: AppState; f: Fc; quarter: string; profit: number }) {
  const lang = useLang();
  const [quarter, setQuarter] = useState(initial);
  if (s.salesTargets === undefined)
    return (
      <p data-ask="target-notReady">{f("ps_notReady")}</p>
    );
  const last = addQuarters(defaultQuarter(), 3);
  const list: string[] = [];
  for (let q = FIRST_QUARTER; q <= last; q = addQuarters(q, 1)) list.push(q);
  const options = [...new Set([...list.slice(-8), quarter])].sort();
  return (
    <div className={box} data-ask="target">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{f("tg_title")}</span>
        <select data-target-quarter value={quarter} onChange={(e) => setQuarter(e.target.value)} className="h-8 rounded-md border border-input bg-field px-2 text-sm focus:bg-card">
          {options.map((q) => (
            <option key={q} value={q}>
              {quarterName(q, lang)}
            </option>
          ))}
        </select>
      </div>
      <Quarter key={quarter} s={s} f={f} quarter={quarter} asked={quarter === initial ? profit : 0} />
    </div>
  );
}

/** A salesperson's own target on his home page. Nothing when he has none. */
export function MyTargetCard() {
  const lang = useLang();
  const f = fcText(lang);
  const myTargets = useStore((s) => s.myTargets);
  const orders = useStore((s) => s.orders);
  const t = useMemo(() => myTarget({ myTargets, orders }), [myTargets, orders]);
  if (!t) return null;
  return (
    <div className="card-surface mt-4 space-y-2 p-4 text-sm" data-my-target={t.quarter}>
      <h2 className="text-base font-semibold">
        {f("tg_mine")} <span className={`font-normal ${small}`}>{quarterName(t.quarter, lang)}</span>
      </h2>
      <Row label={f("tg_mineTarget")} value={money(t.target)} strong />
      {t.phase === "before" ? <p className={small}>{f("tg_before", { date: startOf(t.quarter) })}</p> : <Progress p={t} phase={t.phase} f={f} k="mine" />}
      <p className={small}>{f("tg_mineNote")}</p>
    </div>
  );
}
