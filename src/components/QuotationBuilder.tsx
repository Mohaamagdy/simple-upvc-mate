import { useEffect, useMemo, useState } from "react";
import { Copy, Plus, Trash2, TriangleAlert } from "lucide-react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** Specs that decide the list price: changing one re-prices the line. */
const PRICED: (keyof QuoteLine)[] = ["profileColor", "glass", "glassColor", "georgian", "mesh"];

const num = (v: string) => (v === "" ? 0 : Number(v));

function Pick({
  value,
  options,
  onChange,
}: {
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  // A value no longer in the list (renamed in settings) still shows.
  const all = value && !options.includes(value) ? [value, ...options] : options;
  return (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger className="h-9"><SelectValue placeholder="—" /></SelectTrigger>
      <SelectContent>
        {all.map((o) => (
          <SelectItem key={o} value={o}>{o}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Build or edit a quotation line by line (0034). Prices come from the price
 * list in Settings; a sales user may go down to the allowed discount only.
 * Saving writes the order's total, area and item count from the lines.
 */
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
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (order?.quote) {
      setCustomerId(order.customerId);
      setDate(order.date);
      setNotes(order.notes ?? "");
      setQuote(structuredClone(order.quote));
    } else {
      const today = todayISO();
      setCustomerId(order?.customerId ?? customers[0]?.id ?? "");
      setDate(today);
      setNotes("");
      setQuote({
        lines: [newLine(cfg, 1)],
        transport: 0,
        validUntil: addDays(today, cfg.validityDays),
        split: [...cfg.defaultSplit] as [number, number, number],
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, order?.id]);

  const totals = useMemo(() => quoteTotals(quote), [quote]);

  const renumber = (lines: QuoteLine[]) => lines.map((l, i) => ({ ...l, poz: i + 1 }));

  const patchLine = (i: number, patch: Partial<QuoteLine>) =>
    setQuote((q) => ({
      ...q,
      lines: q.lines.map((l, idx) => {
        if (idx !== i) return l;
        const next = { ...l, ...patch };
        if (patch.glass === "single") next.georgian = false;
        if (PRICED.some((k) => k in patch)) {
          next.listPrice = listPricePerM2(cfg, next);
          next.price = next.listPrice;
        }
        return next;
      }),
    }));

  const addLine = () => setQuote((q) => ({ ...q, lines: [...q.lines, newLine(cfg, q.lines.length + 1)] }));
  const copyLine = (i: number) =>
    setQuote((q) => ({ ...q, lines: renumber([...q.lines.slice(0, i + 1), { ...q.lines[i] }, ...q.lines.slice(i + 1)]) }));
  const removeLine = (i: number) => setQuote((q) => ({ ...q, lines: renumber(q.lines.filter((_, idx) => idx !== i)) }));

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

  const glassNames = cfg.glassColors.map((g) => g.name);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{order ? `${t("edit")} · ${order.number}` : t("newQuotation")}</DialogTitle>
        </DialogHeader>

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

        <div className="mt-2 space-y-3">
          {quote.lines.map((l, i) => {
            const minPrice = minPriceFor(cfg, l.listPrice);
            const changed = Math.abs(l.price - l.listPrice) > 0.004;
            return (
              <div key={i} className="rounded-lg border border-border p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="font-semibold">{t("poz")} {l.poz}</span>
                  <div className="flex gap-1">
                    <Button type="button" size="icon" variant="ghost" onClick={() => copyLine(i)} aria-label={t("copyLine")} title={t("copyLine")}>
                      <Copy className="h-4 w-4" />
                    </Button>
                    <Button type="button" size="icon" variant="ghost" onClick={() => removeLine(i)} aria-label={t("delete")}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                  <div className="col-span-2">
                    <Label className="text-xs">{t("location")}</Label>
                    <Input className="h-9" value={l.location} onChange={(e) => patchLine(i, { location: e.target.value })} />
                  </div>
                  <div>
                    <Label className="text-xs">{t("windowType")}</Label>
                    <Pick value={l.type} options={cfg.types} onChange={(v) => patchLine(i, { type: v })} />
                  </div>
                  <div>
                    <Label className="text-xs">{t("profile")}</Label>
                    <Pick value={l.profile} options={cfg.profiles} onChange={(v) => patchLine(i, { profile: v })} />
                  </div>
                  <div>
                    <Label className="text-xs">{t("profileColor")}</Label>
                    <Pick value={l.profileColor} options={cfg.profileColors.map((p) => p.name)} onChange={(v) => patchLine(i, { profileColor: v })} />
                  </div>
                  <div>
                    <Label className="text-xs">{t("lockType")}</Label>
                    {cfg.lockTypes.length > 0 ? (
                      <Pick value={l.lockType} options={cfg.lockTypes} onChange={(v) => patchLine(i, { lockType: v })} />
                    ) : (
                      <Input className="h-9" value={l.lockType} onChange={(e) => patchLine(i, { lockType: e.target.value })} />
                    )}
                  </div>
                  <div>
                    <Label className="text-xs">{t("widthM")}</Label>
                    <Input className="h-9" type="number" step="0.01" min={0} value={l.width || ""} onChange={(e) => patchLine(i, { width: num(e.target.value) })} />
                  </div>
                  <div>
                    <Label className="text-xs">{t("heightM")}</Label>
                    <Input className="h-9" type="number" step="0.01" min={0} value={l.height || ""} onChange={(e) => patchLine(i, { height: num(e.target.value) })} />
                  </div>
                  <div>
                    <Label className="text-xs">{t("count")}</Label>
                    <Input className="h-9" type="number" min={1} value={l.count || ""} onChange={(e) => patchLine(i, { count: num(e.target.value) })} />
                  </div>
                  <div>
                    <Label className="text-xs">{t("glass")}</Label>
                    <Select value={l.glass} onValueChange={(v) => patchLine(i, { glass: v as QuoteLine["glass"] })}>
                      <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="double">{t("glassDouble")}</SelectItem>
                        <SelectItem value="single">{t("glassSingle")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-xs">{t("glassColor")}</Label>
                    <Pick value={l.glassColor} options={glassNames} onChange={(v) => patchLine(i, { glassColor: v })} />
                  </div>
                  <div className="flex items-end gap-3 pb-2 text-sm">
                    {l.glass === "double" && (
                      <label className="flex items-center gap-1.5">
                        <Checkbox checked={l.georgian} onCheckedChange={(v) => patchLine(i, { georgian: v === true })} />
                        {t("georgian")}
                      </label>
                    )}
                    <label className="flex items-center gap-1.5">
                      <Checkbox checked={l.mesh} onCheckedChange={(v) => patchLine(i, { mesh: v === true })} />
                      {t("mesh")}
                    </label>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-end gap-x-6 gap-y-2 text-sm">
                  <div className="text-muted-foreground">
                    {t("area")}: <b className="text-foreground">{lineArea(l)} {t("sqm")}</b>
                  </div>
                  <div className="text-muted-foreground">
                    {t("listPrice")}: <b className="text-foreground">{fmtMoney(l.listPrice)}</b>
                  </div>
                  <div className="w-36">
                    <Label className="text-xs">{t("pricePerM2")}</Label>
                    <Input
                      className="h-9"
                      type="number"
                      min={isPartner ? 0 : minPrice}
                      value={l.price || ""}
                      onChange={(e) => patchLine(i, { price: num(e.target.value) })}
                    />
                  </div>
                  {changed && (
                    <span className="flex items-center gap-1 text-xs text-amber-600">
                      <TriangleAlert className="h-3.5 w-3.5" /> {t("priceChanged")}
                    </span>
                  )}
                  {!isPartner && (
                    <span className="text-xs text-muted-foreground">{t("minPrice")}: {fmtMoney(minPrice)}</span>
                  )}
                  <div className="ms-auto font-semibold">{fmtMoney(lineTotal(l))}</div>
                </div>
              </div>
            );
          })}
          <Button type="button" variant="outline" onClick={addLine}>
            <Plus className="h-4 w-4 me-1" /> {t("addLine")}
          </Button>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <div>
              <Label>{t("transportInstall")}</Label>
              <Input type="number" min={0} value={quote.transport || ""} onChange={(e) => setQuote({ ...quote, transport: num(e.target.value) })} />
            </div>
            <div>
              <Label>{t("paymentSplit")}</Label>
              <div className="grid grid-cols-3 gap-2">
                {[t("payAdvance"), t("payBeforeInstall"), t("payAfterInstall")].map((label, k) => (
                  <div key={k}>
                    <span className="text-xs text-muted-foreground">{label} %</span>
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      value={quote.split[k]}
                      onChange={(e) => {
                        const split = [...quote.split] as [number, number, number];
                        split[k] = num(e.target.value);
                        setQuote({ ...quote, split });
                      }}
                    />
                    <span className="text-xs">{fmtMoney(totals.payments[k])}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <Label>{t("notes")}</Label>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
          <div className="card-surface space-y-1 p-3 text-sm">
            <div className="flex justify-between"><span>{t("totalArea")}</span><b>{totals.area} {t("sqm")}</b></div>
            <div className="flex justify-between"><span>{t("count")}</span><b>{totals.count}</b></div>
            <div className="flex justify-between"><span>{t("unitsTotal")}</span><b>{fmtMoney(totals.linesTotal)}</b></div>
            <div className="flex justify-between"><span>{t("transportInstall")}</span><b>{fmtMoney(quote.transport || 0)}</b></div>
            <div className="flex justify-between border-t border-border pt-1 text-base">
              <span>{t("grandTotal")}</span><b>{fmtMoney(totals.grandTotal)}</b>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>{t("cancel")}</Button>
          <Button onClick={save} disabled={saving}>{t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
