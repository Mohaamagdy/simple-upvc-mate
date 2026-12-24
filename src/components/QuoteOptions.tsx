import { useMemo, useState } from "react";
import { Copy, Star, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { setOrderStatus, updateOrder } from "@/lib/db";
import { fmtMoney } from "@/lib/format";
import { useLang, useT } from "@/lib/i18n";
import { QUOTE_T, type QuoteTKey } from "@/lib/i18n-quote";
import { listsFor, profilesOf, quoteTotals } from "@/lib/quote";
import {
  copyOnto,
  copySources,
  copyTarget,
  glassKey,
  hasPriceGap,
  missingGlass,
  oldPrices,
  optionSummaries,
  withMainOption,
  type CopyPlan,
  type OptionItem,
} from "@/lib/quote-options";
import type { Order, Quote, QuoteConfig } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** The options of one job: their tabs in the editor, the copy window, the list's chips and the approval. */

const box =
  "h-9 min-w-0 rounded-md border border-input bg-field px-2 text-sm focus:bg-card focus:outline-none focus:ring-2 focus:ring-ring";
const pick = `${box} w-full`;
const bad = "border-destructive ring-1 ring-destructive";

function useTq() {
  const lang = useLang();
  return (k: QuoteTKey) => QUOTE_T[lang][k];
}

/** Above the editor: a tab for each option with its total, and the copy button. */
export function OptionBar({
  items,
  names,
  activeId,
  mainId,
  canCopy,
  onShow,
  onCopy,
  onMain,
  onRemove,
}: {
  items: OptionItem[];
  names: Record<string, string>;
  activeId: string;
  mainId: string;
  canCopy: boolean;
  onShow: (id: string) => void;
  onCopy: () => void;
  onMain: () => void;
  onRemove: () => void;
}) {
  const tq = useTq();
  const several = items.length > 1;
  return (
    <div className="mb-3 space-y-1.5" data-quote-options={items.length}>
      <div className="flex flex-wrap items-center gap-2">
        {several &&
          items.map((x) => (
            <button
              key={x.id}
              type="button"
              data-option-tab={x.id}
              aria-pressed={x.id === activeId}
              onClick={() => onShow(x.id)}
              className={`rounded-lg border px-3 py-1.5 text-start text-sm ${x.id === activeId ? "border-primary bg-primary/10 font-semibold" : "border-border bg-card hover:bg-muted"}`}
            >
              <span className="flex items-center gap-1">
                {x.id === mainId && <Star className="h-3.5 w-3.5 fill-current text-amber-500" aria-label={tq("optionMain")} />}
                {names[x.id]}
              </span>
              <span className="flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
                {fmtMoney(quoteTotals(x.quote).grandTotal)}
                {hasPriceGap(x.quote) && (
                  <span className="flex items-center gap-0.5 text-destructive" data-option-gap={x.id}>
                    <TriangleAlert className="h-3 w-3" /> {tq("optionGap")}
                  </span>
                )}
              </span>
            </button>
          ))}
        <Button type="button" variant="outline" size="sm" data-option-copy onClick={onCopy} disabled={!canCopy}>
          <Copy className="h-4 w-4 me-1" /> {tq("optionCopy")}
        </Button>
        {several && activeId !== mainId && (
          <>
            <Button type="button" variant="ghost" size="sm" data-option-main onClick={onMain}>
              <Star className="h-4 w-4 me-1" /> {tq("optionMakeMain")}
            </Button>
            <Button type="button" variant="ghost" size="sm" className="text-destructive" data-option-remove onClick={onRemove}>
              <Trash2 className="h-4 w-4 me-1" /> {tq("optionRemove")}
            </Button>
          </>
        )}
      </div>
      {several && <p className="text-xs text-muted-foreground">{tq("optionHint")}</p>}
    </div>
  );
}

/** The same windows on another profile: where each profile and colour goes, and the new prices when there is no list. */
export function OptionCopyDialog({
  cfg,
  quote,
  name,
  capped,
  onClose,
  onCopy,
}: {
  cfg: QuoteConfig;
  quote: Quote;
  name: string;
  /** Sales: a reduction carried over stays within the cap. */
  capped: boolean;
  onClose: () => void;
  onCopy: (copy: Quote) => void;
}) {
  const t = useT();
  const tq = useTq();
  const from = useMemo(() => copySources(quote), [quote]);
  const profiles = profilesOf(cfg);
  const [plan, setPlan] = useState<CopyPlan>(() => ({
    to: Object.fromEntries(
      from.map((f) => [f.key, copyTarget(cfg, profiles.find((p) => p !== f.profile && !from.some((x) => x.profile === p)) ?? profiles.find((p) => p !== f.profile) ?? f.profile, f.color)]),
    ),
    glass: {},
    prices: {},
  }));
  const listById = (id: string) => cfg.priceLists.find((p) => p.id === id);
  const setTo = (key: string, to: { listId: string; color: string }) => setPlan((p) => ({ ...p, to: { ...p.to, [key]: to } }));
  const glass = missingGlass(cfg, quote, plan.to);
  const prices = quote.manual ? oldPrices(quote) : [];

  const copy = () => {
    if (from.some((f) => !plan.to[f.key]?.listId || !plan.to[f.key]?.color)) return toast.error(tq("optionPickColor"));
    if (glass.some((g) => !plan.glass[g.key])) return toast.error(tq("optionPickGlass"));
    onCopy(copyOnto(cfg, quote, plan, capped));
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-xl overflow-y-auto" data-option-dialog>
        <DialogHeader>
          <DialogTitle>
            {tq("optionCopyTitle")} «{name}»
          </DialogTitle>
          <DialogDescription>{tq(quote.manual ? "optionCopyHintManual" : "optionCopyHint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {from.map((f, i) => {
            const to = plan.to[f.key];
            const pl = listById(to.listId);
            const lists = listsFor(cfg, pl?.profile ?? "");
            return (
              <div key={f.key} className="space-y-1.5 rounded-lg border border-border p-3" data-option-from={i}>
                <div className="text-xs text-muted-foreground">
                  {tq("optionNow")}: <b className="text-foreground">{f.profile} · {f.color}</b>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs text-muted-foreground">
                    {t("profile")}
                    <select className={pick} data-option-profile={i} value={pl?.profile ?? ""} onChange={(e) => setTo(f.key, copyTarget(cfg, e.target.value, f.color))}>
                      {profiles.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-muted-foreground">
                    {t("profileColor")}
                    <select className={`${pick} ${to.color ? "" : bad}`} data-option-color={i} value={to.color} onChange={(e) => setTo(f.key, { ...to, color: e.target.value })}>
                      {!to.color && <option value="">{tq("optionNoColor")}</option>}
                      {(pl?.profileColors ?? []).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                    </select>
                  </label>
                  {!quote.manual && lists.length > 1 && (
                    <label className="col-span-2 text-xs text-muted-foreground">
                      {tq("priceList")}
                      <select
                        className={pick}
                        data-option-list={i}
                        value={to.listId}
                        onChange={(e) => {
                          const next = listById(e.target.value);
                          setTo(f.key, { listId: e.target.value, color: next?.profileColors.some((c) => c.name === to.color) ? to.color : "" });
                        }}
                      >
                        {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                      </select>
                    </label>
                  )}
                </div>
              </div>
            );
          })}

          {glass.map((g) => (
            <label key={g.key} className="block text-xs text-muted-foreground" data-option-glass={g.from}>
              {tq("optionGlassMissing")} «{g.from}»
              <select
                className={`${pick} ${plan.glass[g.key] ? "" : bad}`}
                value={plan.glass[g.key] ?? ""}
                onChange={(e) => setPlan((p) => ({ ...p, glass: { ...p.glass, [glassKey(g.listId, g.from)]: e.target.value } }))}
              >
                {!plan.glass[g.key] && <option value="">{tq("optionNoColor")}</option>}
                {(listById(g.listId)?.glassColors ?? []).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
            </label>
          ))}

          {prices.length > 0 && (
            <div className="space-y-1.5" data-option-prices>
              <div className="text-sm font-medium">{tq("optionPrices")}</div>
              {prices.map((p) => (
                <div key={p.price} className="flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1">
                    <b className="tabular-nums">{fmtMoney(p.price)}</b>
                    <span className="ms-1 text-xs text-muted-foreground">{p.types.join("، ")} ({p.count})</span>
                  </span>
                  <input
                    data-option-price={p.price}
                    className={`${box} w-32 flex-none`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    placeholder={tq("optionNewPrice")}
                    aria-label={`${tq("optionNewPrice")} ${fmtMoney(p.price)}`}
                    value={plan.prices[String(p.price)] || ""}
                    onChange={(e) => setPlan((x) => ({ ...x, prices: { ...x.prices, [String(p.price)]: Number(e.target.value) || 0 } }))}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button data-option-copy-go onClick={copy}>{tq("optionCopyGo")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** On the list, under a quotation's amount: each option with its total. */
export function OptionChips({ order }: { order: Order }) {
  const tq = useTq();
  const options = order.status === "quotation" ? optionSummaries(order.quote, tq("mix")) : [];
  if (!options.length) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1" data-option-chips={order.number}>
      {options.map((o) => (
        <span key={o.id} className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-normal ${o.main ? "border-amber-400" : "border-border text-muted-foreground"}`}>
          {o.main && <Star className="h-3 w-3 fill-current text-amber-500" aria-label={tq("optionMain")} />}
          {o.name}
          <span className={`tabular-nums ${o.gap ? "text-destructive" : ""}`}>{o.gap ? tq("optionGap") : fmtMoney(o.total)}</span>
        </span>
      ))}
    </div>
  );
}

/** Approving a quotation with options asks which one; it becomes the main one, and the rest stay on record. */
export function ApproveOptionDialog({ order, onClose }: { order: Order; onClose: () => void }) {
  const t = useT();
  const tq = useTq();
  const options = optionSummaries(order.quote, tq("mix"));
  const [id, setId] = useState(options.find((o) => o.main)?.id ?? "");
  const chosen = options.find((o) => o.id === id);

  const approve = async () => {
    if (!order.quote || !chosen || chosen.gap) return;
    try {
      // Still an open quotation if the second step fails: nothing is half approved.
      if (!chosen.main) await updateOrder(order.id, withMainOption(order.quote, chosen.id));
      await setOrderStatus(order.id, "approved");
      toast.success(t("approved"));
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md" data-approve-option>
        <DialogHeader>
          <DialogTitle>{tq("optionWhich")} · {order.number}</DialogTitle>
          <DialogDescription>{tq("optionWhichHint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {options.map((o) => (
            <label key={o.id} className={`flex items-center gap-3 rounded-lg border p-3 text-sm ${o.id === id ? "border-primary bg-primary/10" : "border-border"} ${o.gap ? "opacity-60" : "cursor-pointer"}`}>
              <input type="radio" name="option" data-approve-pick={o.id} checked={o.id === id} disabled={o.gap} onChange={() => setId(o.id)} />
              <span className="flex-1 font-medium">{o.name}</span>
              <span className="tabular-nums">{o.gap ? <span className="text-destructive">{tq("optionGap")}</span> : fmtMoney(o.total)}</span>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button data-approve-go disabled={!chosen || chosen.gap} onClick={() => approve()}>
            {tq("optionApprove")} {chosen?.name ?? ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
