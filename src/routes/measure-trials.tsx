import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { useStore } from "@/lib/store";
import { useLang } from "@/lib/i18n";
import { MEASURE_T, type MeasureTKey } from "@/lib/i18n-measure";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney } from "@/lib/format";
import {
  batchErrors,
  deleteTrial,
  listTrials,
  photoUrls,
  setActual,
  stats,
  trialError,
  type RefStats,
  type Trial,
} from "@/lib/measure";
import { refLabel } from "@/components/ArtBotMeasure";
import { EmptyState, PageHeader } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Measuring from photos, phase A: the trials. A sales person enters the tape
 * size after the site visit (the thumbnail is deleted then); the summary
 * shows, per reference, how far the estimates were in money — the same specs,
 * so the area's error — and the ± range that would cover 9 of 10.
 * Each person sees their own trials; partners see everyone's (0041).
 */
export const Route = createFileRoute("/measure-trials")({
  component: MeasureTrials,
});

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));
const pct = (n: number) => `${n.toFixed(1)}٪`;
const REFS = ["brick", "a4", "card"] as const;

function MeasureTrials() {
  const lang = useLang();
  const tm = (k: MeasureTKey) => MEASURE_T[lang][k];
  const { profile } = useAuth();
  const users = useStore((s) => s.users);
  const customers = useStore((s) => s.customers);
  const [trials, setTrials] = useState<Trial[] | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [edit, setEdit] = useState<Record<string, { w: string; h: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const t = await listTrials();
      setTrials(t);
      setUrls(await photoUrls(t.filter((x) => x.photoPath).map((x) => x.photoPath!)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      setTrials([]);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const done = useMemo(() => (trials ?? []).filter((t) => t.actualW && t.actualH), [trials]);
  const perRef = useMemo(
    () => REFS.map((r) => ({ r, s: stats(done.filter((t) => t.reference === r).map((t) => trialError(t)!.pct)) })),
    [done],
  );
  const perQuote = useMemo(() => stats(batchErrors(done)), [done]);

  const save = async (t: Trial) => {
    const e = edit[t.id];
    const w = Math.round(Number(e?.w) * 10);
    const h = Math.round(Number(e?.h) * 10);
    if (!(w >= 100 && h >= 100 && w <= 8000 && h <= 6000)) return toast.error(tm("badSize"));
    setBusy(t.id);
    try {
      await setActual(t, w, h);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };
  const remove = async (t: Trial) => {
    if (!(await confirmDialog(lang === "ar" ? "متأكد؟" : "Are you sure?"))) return;
    try {
      await deleteTrial(t);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const statRow = (label: string, s: RefStats | null, key: string) => {
    const passed = !!s && s.n >= 20 && s.within10 >= 0.9;
    return (
      <tr key={key} className="border-t border-border" data-stat={key}>
        <td className="py-1.5 pe-2 font-medium">{label}</td>
        <td className="px-2 text-center">{s?.n ?? 0}</td>
        <td className="px-2 text-center">{s ? pct(s.median) : "—"}</td>
        <td className="px-2 text-center">{s ? pct(s.max) : "—"}</td>
        <td className="px-2 text-center">{s ? `${Math.round(s.within10 * 100)}٪` : "—"}</td>
        <td className="px-2 text-center font-semibold">{s ? `±${pct(s.p90)}` : "—"}</td>
        <td className={`ps-2 text-center text-xs ${passed ? "text-emerald-600" : "text-muted-foreground"}`}>{passed ? tm("passed") : tm("notYet")}</td>
      </tr>
    );
  };

  const nameOf = (uid: string | null) => users.find((u) => u.id === uid)?.name ?? "—";
  const custOf = (id: string | null) => customers.find((c) => c.id === id)?.name ?? "—";
  const cm = (mm: number) => Math.round(mm / 10);
  const partner = profile?.role === "partner";

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <PageHeader title={tm("pageTitle")} subtitle={tm("pageHint")} />

      <div className="card-surface overflow-x-auto p-4" data-summary>
        <h2 className="mb-1 font-semibold">{tm("summary")}</h2>
        <p className="mb-3 text-xs text-muted-foreground">{tm("target")}</p>
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="pb-1 pe-2 text-start font-normal">{tm("perRef")}</th>
              <th className="px-2 font-normal">{tm("trials")}</th>
              <th className="px-2 font-normal">{tm("medianErr")}</th>
              <th className="px-2 font-normal">{tm("maxErr")}</th>
              <th className="px-2 font-normal">{tm("within10")}</th>
              <th className="px-2 font-normal">{tm("neededRange")}</th>
              <th className="ps-2 font-normal" />
            </tr>
          </thead>
          <tbody>
            {perRef.map(({ r, s }) => statRow(refLabel(tm, r, "red_solid"), s, r))}
            {statRow(tm("perQuote"), perQuote, "quote")}
          </tbody>
        </table>
      </div>

      {trials === null ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : trials.length === 0 ? (
        <EmptyState>{tm("noTrials")}</EmptyState>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {trials.map((t) => {
            const err = trialError(t);
            const url = t.photoPath ? urls[t.photoPath] : undefined;
            const e = edit[t.id] ?? { w: "", h: "" };
            return (
              <div key={t.id} className="card-surface space-y-2 p-3" data-trial={t.id} data-trial-done={err ? "1" : "0"}>
                <div className="flex gap-3">
                  {url ? (
                    <img src={url} alt="" className="h-24 w-24 shrink-0 rounded-md object-cover" />
                  ) : (
                    <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-md bg-muted text-center text-[10px] text-muted-foreground">
                      {tm("photoGone")}
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{refLabel(tm, t.reference, t.brickKind)}</span>
                      <span className="text-xs text-muted-foreground">{fmtDate(t.createdAt)}</span>
                    </div>
                    <div>
                      {tm("estimated")}: <b>{cm(t.estW)} × {cm(t.estH)}</b> {lang === "ar" ? "سم" : "cm"}
                      <span className="ms-2 text-xs text-muted-foreground">({tm(`conf_${t.confidence}` as MeasureTKey).split("—")[0].trim()})</span>
                    </div>
                    {err && (
                      <>
                        <div>
                          {tm("actual")}: <b>{cm(t.actualW!)} × {cm(t.actualH!)}</b>
                        </div>
                        <div className={Math.abs(err.pct) <= 10 ? "text-emerald-600" : "text-destructive"} data-trial-err>
                          {fill(tm("errMoney"), { pct: `${err.pct > 0 ? "+" : ""}${err.pct.toFixed(1)}`, money: fmtMoney(Math.round(err.money)) })}
                        </div>
                      </>
                    )}
                    <div className="text-xs text-muted-foreground">
                      {t.customerId && `${tm("customer")}: ${custOf(t.customerId)} · `}
                      {partner && `${tm("by")}: ${nameOf(t.createdBy)}`}
                    </div>
                  </div>
                </div>
                {!err && (
                  <div className="flex flex-wrap items-end gap-2">
                    <span className="w-full text-xs text-amber-600">{tm("pending")}</span>
                    <Input
                      data-actual-w
                      inputMode="decimal"
                      className="h-8 w-24"
                      placeholder={tm("widthCm")}
                      value={e.w}
                      onChange={(x) => setEdit({ ...edit, [t.id]: { ...e, w: x.target.value } })}
                    />
                    <Input
                      data-actual-h
                      inputMode="decimal"
                      className="h-8 w-24"
                      placeholder={tm("heightCm")}
                      value={e.h}
                      onChange={(x) => setEdit({ ...edit, [t.id]: { ...e, h: x.target.value } })}
                    />
                    <Button size="sm" className="h-8" data-actual-save disabled={busy === t.id} onClick={() => void save(t)}>
                      {busy === t.id && <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" />}
                      {tm("save")}
                    </Button>
                    <Button size="icon" variant="ghost" className="ms-auto h-8 w-8" aria-label={tm("delete")} onClick={() => void remove(t)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
