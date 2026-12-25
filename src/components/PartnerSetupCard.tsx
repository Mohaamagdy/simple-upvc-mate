import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { savePartnerSetup } from "@/lib/db";
import { useLang } from "@/lib/i18n";
import { fcText } from "@/lib/i18n-forecast";
import { fmtMoney, monthISO } from "@/lib/format";
import { looseNames, setupProblem } from "@/lib/partners";
import type { PartnerSetup, PartnerShare } from "@/lib/types";
import { MonthSelect } from "@/components/MonthSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** As typed: a half-written number stays as it is until saved. */
type Draft = { id: string; name: string; share: string; opening: string; owes: boolean; aliases: string[] };

const blank = (): Draft => ({ id: crypto.randomUUID(), name: "", share: "", opening: "", owes: false, aliases: [] });
const num = (x: string) => Number(x) || 0;
const toDraft = (p: PartnerShare): Draft => ({ id: p.id, name: p.name, share: String(p.share), opening: p.opening ? String(Math.abs(p.opening)) : "", owes: p.opening < 0, aliases: p.aliases });

/**
 * The partners' split (0079): percentages, the month it counts from, and what
 * each was owed or owed that day. Names typed another way on old movements are
 * linked to their partner here; the movements themselves never change.
 */
export function PartnerSetupCard() {
  const s = useStore((x) => x);
  const lang = useLang();
  const f = fcText(lang);
  const saved = s.partnerSetup;
  const [edited, setRows] = useState<Draft[] | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  /** Old name → partner id, "" = nobody; missing = not answered yet. */
  const [links, setLinks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [empty] = useState(() => [blank(), blank(), blank()]);
  const rows = edited ?? saved?.partners.map(toDraft) ?? empty;
  const start = month ?? saved?.startMonth ?? monthISO();

  const draft: PartnerSetup = {
    startMonth: start,
    partners: rows.map((r) => ({ id: r.id, name: r.name.replace(/\s+/g, " ").trim(), share: num(r.share), opening: r.owes ? -num(r.opening) : num(r.opening), aliases: r.aliases })),
  };
  const loose = useMemo(() => looseNames(s, draft).filter((x) => x.name), [s, JSON.stringify(draft.partners)]);
  if (saved === undefined) return null;

  const set = (id: string, patch: Partial<Draft>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  /** Back to the list below, with nobody chosen for it. */
  const unlink = (r: Draft, name: string) => {
    set(r.id, { aliases: r.aliases.filter((a) => a !== name) });
    setLinks({ ...links, [name]: "" });
  };
  const sum = Math.round(draft.partners.reduce((a, p) => a + p.share, 0) * 100) / 100;
  const problem = setupProblem(draft);
  /** Someone's look-alike is chosen for him on the screen, and counts only once he saves. */
  const linkOf = (n: (typeof loose)[number]) => links[n.name] ?? n.like ?? "";

  const save = async () => {
    if (problem) return void toast.error(f(`st_e_${problem}`));
    setBusy(true);
    try {
      const before = new Map((saved?.partners ?? []).map((p) => [p.id, p.name]));
      await savePartnerSetup({
        startMonth: start,
        partners: draft.partners.map((p) => {
          // Renamed: what is already recorded under the old name stays his.
          const old = before.get(p.id);
          const mine = loose.filter((n) => linkOf(n) === p.id).map((n) => n.name);
          return { ...p, aliases: [...new Set([...p.aliases, ...mine, ...(old && old !== p.name ? [old] : [])])].filter((a) => a !== p.name) };
        }),
      });
      setRows(null);
      setMonth(null);
      setLinks({});
      toast.success(f("st_saved"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const field = "h-9 w-full rounded-md border border-input bg-field px-2 text-sm focus:bg-card";
  return (
    <div id="partners" className="card-surface scroll-mt-20 space-y-3 p-4" data-partner-setup>
      <div>
        <h2 className="font-semibold">{f("st_title")}</h2>
        <p className="text-xs text-muted-foreground">{f("st_only")}</p>
      </div>
      <div>
        <Label>{f("st_start")}</Label>
        <MonthSelect value={start} onChange={setMonth} lang={lang} count={25} className="w-full" />
        <p className="mt-1 text-xs text-muted-foreground">{f("st_startNote")}</p>
      </div>
      {rows.map((r) => (
        <div key={r.id} className="space-y-2 rounded-md border border-border p-2" data-split-row>
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Label>{f("st_name")}</Label>
              <Input data-split="name" dir="auto" value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} />
            </div>
            <div className="w-20 shrink-0">
              <Label>{f("st_share")}</Label>
              <Input data-split="share" type="number" min="0" max="100" step="0.01" value={r.share} onChange={(e) => set(r.id, { share: e.target.value })} />
            </div>
            {rows.length > 1 && (
              <Button variant="ghost" size="icon" aria-label={f("st_remove")} onClick={() => setRows(rows.filter((x) => x.id !== r.id))}>
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            )}
          </div>
          <div>
            <Label>{f("st_opening")}</Label>
            <div className="flex gap-2">
              <select data-split="side" className={`${field} max-w-24`} value={r.owes ? "owes" : "owed"} onChange={(e) => set(r.id, { owes: e.target.value === "owes" })}>
                <option value="owed">{f("st_owed")}</option>
                <option value="owes">{f("st_owes")}</option>
              </select>
              <Input data-split="opening" type="number" min="0" step="0.01" placeholder="0" value={r.opening} onChange={(e) => set(r.id, { opening: e.target.value })} />
            </div>
          </div>
          {r.aliases.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
              {f("st_linked")}
              {r.aliases.map((a) => (
                <span key={a} className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-0.5">
                  {a}
                  <button type="button" data-unlink={a} aria-label={f("st_unlink")} className="text-destructive" onClick={() => unlink(r, a)}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      ))}
      <Button variant="outline" size="sm" onClick={() => setRows([...rows, blank()])}>
        <Plus className="me-1 h-4 w-4" /> {f("st_add")}
      </Button>
      <p data-split-sum={sum} className={`text-sm ${Math.abs(sum - 100) <= 0.011 ? "text-success" : "text-amber-700 dark:text-amber-400"}`}>
        {Math.abs(sum - 100) <= 0.011 ? f("st_sumOk") : f("st_sum", { sum })}
      </p>
      {loose.length > 0 && (
        <div className="space-y-2 border-t border-border pt-3" data-split-loose>
          <div className="font-semibold">{f("st_loose")}</div>
          <p className="text-xs text-muted-foreground">{f("st_looseNote")}</p>
          {loose.map((n) => {
            const like = draft.partners.find((p) => p.id === n.like);
            return (
              <div key={n.name}>
                <Label>
                  {f("st_looseRow", { name: n.name, n: n.count, out: fmtMoney(n.out) })}
                  {like && links[n.name] === undefined ? <span className="ms-1 text-xs text-muted-foreground">{f("st_guess", { name: like.name })}</span> : null}
                </Label>
                <select data-link={n.name} className={field} value={linkOf(n)} onChange={(e) => setLinks({ ...links, [n.name]: e.target.value })}>
                  <option value="">{f("st_nobody")}</option>
                  {draft.partners.filter((p) => p.name).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      )}
      <Button data-split-save onClick={save} disabled={busy}>
        {f("save")}
      </Button>
      {problem && <p className="text-xs text-amber-700 dark:text-amber-400">{f(`st_e_${problem}`)}</p>}
    </div>
  );
}
