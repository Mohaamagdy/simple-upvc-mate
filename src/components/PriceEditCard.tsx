import { useMemo, useState } from "react";
import { Check, Loader2, Tags, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fmtMoney } from "@/lib/format";
import type { MoneyTKey } from "@/lib/i18n-money";
import { latinDigits } from "@/lib/quote-ai";
import { PRICE_TARGETS, isListWide, priceChanges, priceProblems, type PriceEdit, type PriceTarget } from "@/lib/price-bot";
import type { QuoteConfig } from "@/lib/types";

/** A price-list edit in the money assistant: every price old → new, saved on confirm. */
export type PriceCardState = { edit: PriceEdit; status: "open" | "done" | "cancelled"; list?: string; n?: number };

const fieldCls = "h-9 w-full rounded-md border border-input bg-field focus:bg-card px-2 text-sm";
const numIn = (v: string) => {
  const s = latinDigits(v).replace(/[^\d.-]/g, "");
  return s === "" || s === "-" ? 0 : Number(s) || 0;
};

export function PriceEditCard({
  card,
  cfg,
  tm,
  onChange,
  onCancel,
  onConfirm,
}: {
  card: PriceCardState;
  cfg: QuoteConfig;
  tm: (k: MoneyTKey) => string;
  onChange: (e: PriceEdit) => void;
  onCancel: () => void;
  onConfirm: (e: PriceEdit) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const e = card.edit;
  const set = (patch: Partial<PriceEdit>) => onChange({ ...e, ...patch });
  const changes = useMemo(() => priceChanges(cfg, e), [cfg, e]);
  const problems = useMemo(() => priceProblems(cfg, e), [cfg, e]);
  const locked = card.status !== "open" || saving;
  const targetLabel = (x: PriceTarget) => tm(`pr_t_${x}`);

  if (card.status !== "open") {
    return (
      <div data-price-card={card.status} className="flex flex-wrap items-center gap-2">
        {card.status === "done" ? <Check className="h-4 w-4 text-emerald-600" /> : <X className="h-4 w-4 text-muted-foreground" />}
        <span className={card.status === "cancelled" ? "text-muted-foreground line-through" : ""}>
          {tm("pr_doneShort").replace("{list}", card.list ?? "")}
          {card.status === "done" && card.n ? ` — ${card.n}` : ""}
        </span>
        <span className="ms-auto text-xs text-muted-foreground">{tm(card.status === "done" ? "done" : "cancelled")}</span>
      </div>
    );
  }

  const choices = e.listChoices.length ? cfg.priceLists.filter((l) => e.listChoices.includes(l.id)) : [];
  const listName = (id: string) => {
    const l = cfg.priceLists.find((x) => x.id === id);
    return l ? `${l.name} (${l.profile})` : "";
  };
  const named = e.target ? !isListWide(e.target) : !!e.name;
  const diff = (o: number | null, n: number) => (o && o > 0 ? `${n >= o ? "+" : ""}${Math.round(((n - o) / o) * 1000) / 10}%` : "");

  const confirm = async () => {
    if (problems.length) return;
    setSaving(true);
    try {
      await onConfirm(e);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-price-card="open" data-mode={e.mode} className="space-y-2.5 whitespace-normal">
      <div className="flex items-center gap-2 font-semibold">
        <Tags className="h-4 w-4" /> {tm("pr_title")}
      </div>

      {cfg.priceLists.length === 0 ? (
        <p className="text-xs text-amber-700 dark:text-amber-400">{tm("pr_noLists")}</p>
      ) : (
        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">{tm("pr_list")}</span>
          <select data-pf="list" className={fieldCls} value={e.listId ?? ""} disabled={locked} onChange={(x) => set({ listId: x.target.value || null, overrides: {} })}>
            {!e.listId && <option value="">{tm("pr_chooseList")}</option>}
            {(choices.length ? [...choices, ...cfg.priceLists.filter((l) => !e.listChoices.includes(l.id))] : cfg.priceLists).map((l) => (
              <option key={l.id} value={l.id}>
                {listName(l.id)}
              </option>
            ))}
          </select>
          {!e.listId && choices.length > 1 && (
            <span data-pf-which className="block text-xs text-amber-700 dark:text-amber-400">
              {tm("pr_whichList")} {choices.map((l) => l.name).join(" / ")}
            </span>
          )}
        </label>
      )}

      {e.mode === "set" ? (
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">{tm("pr_target")}</span>
            <select data-pf="target" className={fieldCls} value={e.target ?? ""} disabled={locked} onChange={(x) => set({ target: (x.target.value || null) as PriceTarget | null })}>
              {!e.target && <option value="">{tm("pr_chooseTarget")}</option>}
              {PRICE_TARGETS.map((x) => (
                <option key={x} value={x}>
                  {targetLabel(x)}
                </option>
              ))}
            </select>
          </label>
          {named && (
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">{tm("pr_name")}</span>
              <input data-pf="name" className={fieldCls} dir="auto" value={e.name} disabled={locked} onChange={(x) => set({ name: x.target.value })} />
            </label>
          )}
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">{tm("pr_price")}</span>
            <input data-pf="price" className={fieldCls} inputMode="decimal" value={e.price || ""} disabled={locked} onChange={(x) => set({ price: numIn(x.target.value) })} />
          </label>
        </div>
      ) : (
        <label className="block max-w-[12rem] space-y-1">
          <span className="text-xs text-muted-foreground">{tm("pr_pct")}</span>
          <input data-pf="pct" className={fieldCls} inputMode="decimal" value={e.pct || ""} disabled={locked} onChange={(x) => set({ pct: numIn(x.target.value), overrides: {} })} />
        </label>
      )}

      {changes.length > 0 && (
        <div className="overflow-x-auto">
          <table data-price-changes className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="p-1 text-start">{tm("pr_target")}</th>
                <th className="p-1 text-start">{tm("pr_old")}</th>
                <th className="p-1 text-start">{tm("pr_new")}</th>
                <th className="p-1" />
              </tr>
            </thead>
            <tbody>
              {changes.map((c) => (
                <tr key={c.key} data-price-row={c.key} className="border-t border-border">
                  <td className="p-1">
                    {targetLabel(c.target)}
                    {c.name && <span className="font-medium"> — {c.name}</span>}
                    {c.old === null && (
                      <span data-price-new className="ms-1 rounded bg-amber-100 px-1 text-xs text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                        {tm("pr_newColor")}
                      </span>
                    )}
                  </td>
                  <td className="p-1 tabular-nums text-muted-foreground">{c.old === null ? "—" : fmtMoney(c.old)}</td>
                  <td className="p-1 tabular-nums">
                    {e.mode === "percent" ? (
                      <input
                        data-price-new-value
                        className="h-8 w-24 rounded-md border border-input bg-field focus:bg-card px-2 text-sm"
                        inputMode="decimal"
                        value={c.price}
                        disabled={locked}
                        onChange={(x) => set({ overrides: { ...e.overrides, [c.key]: numIn(x.target.value) } })}
                      />
                    ) : (
                      <span className="font-semibold">{fmtMoney(c.price)}</span>
                    )}
                  </td>
                  <td className="p-1 text-xs text-muted-foreground tabular-nums" dir="ltr">
                    {diff(c.old, c.price)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {problems.length > 0 && (
        <ul data-problems className="space-y-0.5 text-xs text-amber-700 dark:text-amber-400">
          {problems.map((p) => (
            <li key={p}>• {tm(`p_pr_${p}`)}</li>
          ))}
        </ul>
      )}

      <div className="flex justify-end gap-2 pt-1">
        <Button variant="outline" size="sm" onClick={onCancel} disabled={locked}>
          {tm("cancel")}
        </Button>
        <Button size="sm" data-confirm onClick={() => void confirm()} disabled={locked || problems.length > 0}>
          {saving ? <Loader2 className="h-4 w-4 me-1 animate-spin" /> : <Check className="h-4 w-4 me-1" />}
          {saving ? tm("saving") : tm("pr_save")}
        </Button>
      </div>
    </div>
  );
}
