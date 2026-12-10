import { useEffect, useMemo, useState } from "react";
import { Copy, MoreHorizontal, Plus, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { addOrder, updateOrder } from "@/lib/db";
import { useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { fmtMoney, todayISO } from "@/lib/format";
import {
  addDays,
  lineArea,
  lineTotal,
  listPricePerM2,
  minPriceFor,
  newLine,
  quoteConfig,
  quoteTotals,
} from "@/lib/quote";
import type { Order, Quote, QuoteConfig, QuoteLine } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * Build or edit a quotation (0034), laid out like the Excel sheet it replaces:
 *
 *   - the specs most windows share (profile, colours, glass, lock) are chosen
 *     ONCE at the top and apply to every line that hasn't been changed on its own;
 *   - each window is one compact row: place, type, width, height, qty, mesh,
 *     georgian, price — Tab moves across, Enter on the last row adds a new one;
 *   - ⋯ opens the specs of one line when it differs from the rest.
 *
 * Prices come from the price list in Settings; sales may go down to the
 * allowed discount only. Saving writes the order's total, area and count.
 */

type Specs = Pick<QuoteLine, "profile" | "profileColor" | "glass" | "glassColor" | "lockType">;
const SPEC_KEYS: (keyof Specs)[] = ["profile", "profileColor", "glass", "glassColor", "lockType"];
const PRICED: (keyof QuoteLine)[] = ["profileColor", "glass", "glassColor", "georgian", "mesh"];

const specsOf = (l: QuoteLine): Specs => ({
  profile: l.profile,
  profileColor: l.profileColor,
  glass: l.glass,
  glassColor: l.glassColor,
  lockType: l.lockType,
});
const sameSpecs = (a: Specs, b: Specs) => SPEC_KEYS.every((k) => a[k] === b[k]);
const num = (v: string) => (v === "" ? 0 : Number(v));

/** Re-price a line after its specs changed (the offered price follows the list). */
function reprice(cfg: QuoteConfig, l: QuoteLine): QuoteLine {
  if (l.glass === "single") l = { ...l, georgian: false };
  const listPrice = listPricePerM2(cfg, l);
  return { ...l, listPrice, price: listPrice };
}

const cell =
  "h-8 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

/** Native select: compact in a table row and Tab-friendly. */
function NSelect({
  value,
  options,
  onChange,
  className = cell,
  ...rest
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  className?: string;
} & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "value">) {
  const all = value && !options.some((o) => o.value === value) ? [{ value, label: value }, ...options] : options;
  return (
    <select className={className} value={value} onChange={(e) => onChange(e.target.value)} {...rest}>
      {!value && <option value="">—</option>}
      {all.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}

const opts = (list: string[]) => list.map((x) => ({ value: x, label: x }));

export function QuotationBuilder({
  open,
  setOpen,
  order,
  onSaved,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  /** Editing an existing quotation; omitted = new. */
  order?: Order | null;
  onSaved?: (orderId: string) => void;
}) {
  const t = useT();
  const company = useStore((s) => s.company);
  const customers = useStore((s) => s.customers);
  const cfg: QuoteConfig = useMemo(() => quoteConfig(company), [company]);
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";

  const [customerId, setCustomerId] = useState("");
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState("");
  const [quote, setQuote] = useState<Quote>({ lines: [], transport: 0, validUntil: todayISO(), split: [70, 20, 10] });
  const [defaults, setDefaults] = useState<Specs>(() => specsOf(newLine(cfg, 1)));
  const [specsFor, setSpecsFor] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (order?.quote) {
      const q = structuredClone(order.quote);
      setCustomerId(order.customerId);
      setDate(order.date);
      setNotes(order.notes ?? "");
      setQuote(q);
      // The specs most lines share become the quotation's defaults.
      const counts = new Map<string, { specs: Specs; n: number }>();
      for (const l of q.lines) {
        const k = JSON.stringify(specsOf(l));
        counts.set(k, { specs: specsOf(l), n: (counts.get(k)?.n ?? 0) + 1 });
      }
      const top = [...counts.values()].sort((a, b) => b.n - a.n)[0];
      setDefaults(top?.specs ?? specsOf(newLine(cfg, 1)));
    } else {
      const today = todayISO();
      const first = newLine(cfg, 1);
      setCustomerId(order?.customerId ?? customers[0]?.id ?? "");
      setDate(today);
      setNotes("");
      setDefaults(specsOf(first));
      setQuote({
        lines: [first],
        transport: 0,
        validUntil: addDays(today, cfg.validityDays),
        split: [...cfg.defaultSplit] as [number, number, number],
      });
    }
    setSpecsFor(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, order?.id]);

  const totals = useMemo(() => quoteTotals(quote), [quote]);

  const renumber = (lines: QuoteLine[]) => lines.map((l, i) => ({ ...l, poz: i + 1 }));

  /** Change a default: every line still on the old defaults follows. */
  const setDefault = (patch: Partial<Specs>) => {
    const next = { ...defaults, ...patch };
    setQuote((q) => ({
      ...q,
      lines: q.lines.map((l) => (sameSpecs(specsOf(l), defaults) ? reprice(cfg, { ...l, ...patch }) : l)),
    }));
    setDefaults(next);
  };

  const patchLine = (i: number, patch: Partial<QuoteLine>) =>
    setQuote((q) => ({
      ...q,
      lines: q.lines.map((l, idx) => {
        if (idx !== i) return l;
        const next = { ...l, ...patch };
        return PRICED.some((k) => k in patch) ? reprice(cfg, next) : next;
      }),
    }));

  const focusCell = (row: number, col = "location") =>
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-qrow="${row}"][data-qcol="${col}"]`);
      el?.focus();
    }, 30);

  const addLine = () => {
    const row = quote.lines.length;
    setQuote((q) => ({
      ...q,
      lines: [...q.lines, reprice(cfg, { ...newLine(cfg, q.lines.length + 1), ...defaults })],
    }));
    focusCell(row);
  };
  const copyLine = (i: number) => {
    setQuote((q) => ({ ...q, lines: renumber([...q.lines.slice(0, i + 1), { ...q.lines[i] }, ...q.lines.slice(i + 1)]) }));
    focusCell(i + 1);
  };
  const removeLine = (i: number) => setQuote((q) => ({ ...q, lines: renumber(q.lines.filter((_, idx) => idx !== i)) }));

  /** Enter in any cell of the last row starts a new row. */
  const onKey = (i: number) => (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (i === quote.lines.length - 1) addLine();
      else focusCell(i + 1);
    }
  };

  const save = async () => {
    if (!customerId) return toast.error(t("chooseCustomerFirst"));
    if (quote.lines.length === 0) return toast.error(t("quoteNeedsLines"));
    const bad = quote.lines.find((l) => !(l.width > 0 && l.height > 0 && l.count > 0));
    if (bad) return toast.error(`${t("quoteLineDims")} (${t("poz")} ${bad.poz})`);
    if (!isPartner) {
      const low = quote.lines.find((l) => l.price < minPriceFor(cfg, l.listPrice) - 0.004);
      if (low)
        return toast.error(`${t("belowMinPrice")} ${fmtMoney(minPriceFor(cfg, low.listPrice))} (${t("poz")} ${low.poz})`);
    }
    if (quote.split.some((p) => p < 0) || Math.abs(quote.split[0] + quote.split[1] + quote.split[2] - 100) > 0.001)
      return toast.error(t("splitMust100"));
    const fields = {
      customerId,
      date,
      notes,
      quote,
      total: totals.grandTotal,
      totalArea: totals.area,
      itemCount: totals.count,
    };
    setSaving(true);
    try {
      let id = order?.id;
      if (order) await updateOrder(order.id, fields);
      else id = await addOrder({ ...fields, status: "quotation" });
      toast.success(t("orderSaved"));
      setOpen(false);
      if (id) onSaved?.(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const glassOpts = [
    { value: "double", label: t("glassDouble") },
    { value: "single", label: t("glassSingle") },
  ];
  const specFields = (s: Specs, onChange: (p: Partial<Specs>) => void, compact = false) => {
    const box = compact ? "" : "min-w-0";
    return (
      <>
        <div className={box}>
          <Label className="text-xs">{t("profile")}</Label>
          <NSelect value={s.profile} options={opts(cfg.profiles)} onChange={(v) => onChange({ profile: v })} />
        </div>
        <div className={box}>
          <Label className="text-xs">{t("profileColor")}</Label>
          <NSelect value={s.profileColor} options={opts(cfg.profileColors.map((p) => p.name))} onChange={(v) => onChange({ profileColor: v })} />
        </div>
        <div className={box}>
          <Label className="text-xs">{t("glass")}</Label>
          <NSelect value={s.glass} options={glassOpts} onChange={(v) => onChange({ glass: v as Specs["glass"] })} />
        </div>
        <div className={box}>
          <Label className="text-xs">{t("glassColor")}</Label>
          <NSelect value={s.glassColor} options={opts(cfg.glassColors.map((g) => g.name))} onChange={(v) => onChange({ glassColor: v })} />
        </div>
        <div className={box}>
          <Label className="text-xs">{t("lockType")}</Label>
          {cfg.lockTypes.length > 0 ? (
            <NSelect value={s.lockType} options={opts(cfg.lockTypes)} onChange={(v) => onChange({ lockType: v })} />
          ) : (
            <input className={cell} value={s.lockType} onChange={(e) => onChange({ lockType: e.target.value })} />
          )}
        </div>
      </>
    );
  };

  const editing = specsFor !== null ? quote.lines[specsFor] : null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[94vh] max-w-6xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{order ? `${t("edit")} · ${order.number}` : t("newQuotation")}</DialogTitle>
        </DialogHeader>

        {/* ---- who and when ---- */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label>{t("customer")}</Label>
            <Select value={customerId || undefined} onValueChange={setCustomerId}>
              <SelectTrigger><SelectValue placeholder={t("chooseCustomerFirst")} /></SelectTrigger>
              <SelectContent>
                {customers.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.customerNo ? `#${c.customerNo} ` : ""}{c.name}{c.mobile ? ` — ${c.mobile}` : ""}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>{t("date")}</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <Label>{t("validUntil")}</Label>
            <Input type="date" value={quote.validUntil} onChange={(e) => setQuote({ ...quote, validUntil: e.target.value })} />
          </div>
        </div>

        {/* ---- specs for the whole quotation ---- */}
        <div className="rounded-lg bg-muted/40 p-3">
          <div className="mb-2 text-xs font-semibold text-muted-foreground">{t("quoteSpecs")}</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{specFields(defaults, setDefault)}</div>
        </div>

        {/* ---- one row per window ---- */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="w-8 p-1 text-start">{t("poz")}</th>
                <th className="p-1 text-start">{t("location")}</th>
                <th className="w-28 p-1 text-start">{t("windowType")}</th>
                <th className="w-20 p-1 text-start">{t("widthM")}</th>
                <th className="w-20 p-1 text-start">{t("heightM")}</th>
                <th className="w-16 p-1 text-start">{t("count")}</th>
                <th className="w-12 p-1 text-center">{t("mesh")}</th>
                <th className="w-14 p-1 text-center">{t("georgian")}</th>
                <th className="w-16 p-1 text-start">{t("area")}</th>
                <th className="w-28 p-1 text-start">{t("pricePerM2")}</th>
                <th className="w-28 p-1 text-end">{t("lineTotal")}</th>
                <th className="w-24 p-1" />
              </tr>
            </thead>
            <tbody>
              {quote.lines.map((l, i) => {
                const custom = !sameSpecs(specsOf(l), defaults);
                const changed = Math.abs(l.price - l.listPrice) > 0.004;
                const tooLow = !isPartner && l.price < minPriceFor(cfg, l.listPrice) - 0.004;
                return (
                  <tr key={i} className="border-t border-border align-middle">
                    <td className="p-1 font-medium">{l.poz}</td>
                    <td className="p-1">
                      <input data-qrow={i} data-qcol="location" className={cell} value={l.location} onKeyDown={onKey(i)} onChange={(e) => patchLine(i, { location: e.target.value })} />
                      {custom && (
                        <div className="mt-0.5 truncate text-[11px] text-amber-700">
                          {[l.profileColor, l.glass === "double" ? t("glassDouble") : t("glassSingle"), l.glassColor, l.lockType].filter(Boolean).join(" · ")}
                        </div>
                      )}
                    </td>
                    <td className="p-1">
                      <NSelect value={l.type} options={opts(cfg.types)} onChange={(v) => patchLine(i, { type: v })} onKeyDown={onKey(i)} />
                    </td>
                    <td className="p-1"><input className={cell} type="number" step="0.01" min={0} value={l.width || ""} onKeyDown={onKey(i)} onChange={(e) => patchLine(i, { width: num(e.target.value) })} /></td>
                    <td className="p-1"><input className={cell} type="number" step="0.01" min={0} value={l.height || ""} onKeyDown={onKey(i)} onChange={(e) => patchLine(i, { height: num(e.target.value) })} /></td>
                    <td className="p-1"><input className={cell} type="number" min={1} value={l.count || ""} onKeyDown={onKey(i)} onChange={(e) => patchLine(i, { count: num(e.target.value) })} /></td>
                    <td className="p-1 text-center">
                      <input type="checkbox" className="h-4 w-4 accent-[color:var(--brand-gold)]" checked={l.mesh} onKeyDown={onKey(i)} onChange={(e) => patchLine(i, { mesh: e.target.checked })} />
                    </td>
                    <td className="p-1 text-center">
                      {l.glass === "double" ? (
                        <input type="checkbox" className="h-4 w-4 accent-[color:var(--brand-gold)]" checked={l.georgian} onKeyDown={onKey(i)} onChange={(e) => patchLine(i, { georgian: e.target.checked })} />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="p-1 tabular-nums text-muted-foreground">{lineArea(l)}</td>
                    <td className="p-1">
                      <div className="flex items-center gap-1">
                        <input
                          className={`${cell} ${tooLow ? "border-destructive" : ""}`}
                          type="number"
                          min={0}
                          value={l.price || ""}
                          title={`${t("listPrice")}: ${fmtMoney(l.listPrice)}${isPartner ? "" : ` · ${t("minPrice")}: ${fmtMoney(minPriceFor(cfg, l.listPrice))}`}`}
                          onKeyDown={onKey(i)}
                          onChange={(e) => patchLine(i, { price: num(e.target.value) })}
                        />
                        {changed && <TriangleAlert className="h-4 w-4 shrink-0 text-amber-600" aria-label={t("priceChanged")} />}
                      </div>
                    </td>
                    <td className="p-1 text-end font-semibold tabular-nums">{fmtMoney(lineTotal(l))}</td>
                    <td className="p-1">
                      <div className="flex justify-end">
                        <Button type="button" size="icon" variant="ghost" className={`h-8 w-8 ${custom ? "text-amber-700" : ""}`} onClick={() => setSpecsFor(i)} title={t("lineSpecs")} aria-label={t("lineSpecs")}>
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                        <Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={() => copyLine(i)} title={t("copyLine")} aria-label={t("copyLine")}>
                          <Copy className="h-4 w-4" />
                        </Button>
                        <Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={() => removeLine(i)} aria-label={t("delete")}>
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-border font-semibold">
                <td colSpan={5} className="p-1">
                  <Button type="button" variant="outline" size="sm" onClick={addLine}>
                    <Plus className="h-4 w-4 me-1" /> {t("addLine")}
                  </Button>
                </td>
                <td className="p-1 tabular-nums">{totals.count}</td>
                <td colSpan={2} />
                <td className="p-1 tabular-nums">{totals.area}</td>
                <td />
                <td className="p-1 text-end tabular-nums">{fmtMoney(totals.linesTotal)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">{t("quoteKeysHint")}</p>

        {/* ---- money ---- */}
        <div className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[1fr_1fr_auto]">
          <div>
            <Label className="text-xs">{t("transportInstall")}</Label>
            <Input type="number" min={0} value={quote.transport || ""} onChange={(e) => setQuote({ ...quote, transport: num(e.target.value) })} />
          </div>
          <div>
            <Label className="text-xs">{t("paymentSplit")} %</Label>
            <div className="grid grid-cols-3 gap-1">
              {[t("payAdvance"), t("payBeforeInstall"), t("payAfterInstall")].map((label, k) => (
                <input
                  key={k}
                  className={cell}
                  type="number"
                  min={0}
                  max={100}
                  title={`${label}: ${fmtMoney(totals.payments[k])}`}
                  value={quote.split[k]}
                  onChange={(e) => {
                    const split = [...quote.split] as [number, number, number];
                    split[k] = num(e.target.value);
                    setQuote({ ...quote, split });
                  }}
                />
              ))}
            </div>
          </div>
          <div className="text-end">
            <div className="text-xs text-muted-foreground">{t("grandTotal")}</div>
            <div className="text-xl font-bold tabular-nums">{fmtMoney(totals.grandTotal)}</div>
            <div className="text-xs text-muted-foreground tabular-nums">
              {totals.payments.map((p) => fmtMoney(p)).join(" · ")}
            </div>
          </div>
        </div>

        <div>
          <Label className="text-xs">{t("notes")}</Label>
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>{t("cancel")}</Button>
          <Button onClick={save} disabled={saving}>{t("save")}</Button>
        </DialogFooter>

        {/* ---- specs of one line that differs from the rest ---- */}
        <Dialog open={editing !== null} onOpenChange={(v) => !v && setSpecsFor(null)}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>{t("lineSpecs")} — {t("poz")} {editing?.poz}</DialogTitle>
            </DialogHeader>
            {editing && specsFor !== null && (
              <div className="grid grid-cols-2 gap-3">
                {specFields(specsOf(editing), (p) => patchLine(specsFor, p), true)}
              </div>
            )}
            <DialogFooter className="sm:justify-between">
              <Button
                variant="ghost"
                onClick={() => {
                  if (specsFor !== null) patchLine(specsFor, { ...defaults });
                }}
              >
                {t("backToQuoteSpecs")}
              </Button>
              <Button onClick={() => setSpecsFor(null)}>{t("done")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}
