import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Copy, Plus, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { addOrder, updateOrder } from "@/lib/db";
import { useLang, useT } from "@/lib/i18n";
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
import { QUOTE_T, type QuoteTKey } from "@/lib/i18n-quote";
import { PageHeader } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * Quotation editor (0034) — a full page, laid out like the Excel sheet it
 * replaces: one row per window with ALL its specs visible, because windows in
 * one quotation often differ (kitchen glass, a bedroom in another colour).
 *
 *   - a new row copies the specs of the row above; only the sizes are empty;
 *   - Tab moves across, Enter on the last row adds a row;
 *   - "apply to all" under a column header sets that spec on every row.
 *
 * Prices come from the price list in Settings; sales may go down to the
 * allowed discount only. Saving writes the order's total, area and count.
 */

/** Specs that decide the list price: changing one re-prices the line. */
const PRICED: (keyof QuoteLine)[] = ["profileColor", "glass", "glassColor", "georgian", "mesh"];
const num = (v: string) => (v === "" ? 0 : Number(v));

function reprice(cfg: QuoteConfig, l: QuoteLine): QuoteLine {
  if (l.glass === "single") l = { ...l, georgian: false };
  const listPrice = listPricePerM2(cfg, l);
  return { ...l, listPrice, price: listPrice };
}

const cell =
  "h-8 w-full min-w-0 rounded-md border border-input bg-background px-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

type Opt = { value: string; label: string };
const opts = (list: string[]): Opt[] => list.map((x) => ({ value: x, label: x }));

/** Native select: compact in a table row and Tab-friendly. */
function NSelect({
  value,
  options,
  onChange,
  className = cell,
  ...rest
}: {
  value: string;
  options: Opt[];
  onChange: (v: string) => void;
  className?: string;
} & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "value">) {
  // A value no longer in the list (renamed in Settings) still shows.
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

/** Column header with a small "apply to all rows" picker under it. */
function ApplyAll({ label, options, onApply, allLabel }: { label: string; options: Opt[]; onApply: (v: string) => void; allLabel: string }) {
  return (
    <div className="space-y-1">
      <div>{label}</div>
      <select
        className="h-6 w-full rounded border border-dashed border-input bg-transparent px-1 text-[11px] font-normal"
        value=""
        onChange={(e) => e.target.value && onApply(e.target.value)}
        title={allLabel}
      >
        <option value="">{allLabel}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </div>
  );
}

export function QuotationEditor({ orderId }: { orderId?: string }) {
  const t = useT();
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const navigate = useNavigate();
  const company = useStore((s) => s.company);
  const customers = useStore((s) => s.customers);
  const orders = useStore((s) => s.orders);
  const cfg: QuoteConfig = useMemo(() => quoteConfig(company), [company]);
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const order = orderId ? (orders.find((o) => o.id === orderId) ?? null) : null;

  const [ready, setReady] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState("");
  const [quote, setQuote] = useState<Quote>({ lines: [], transport: 0, validUntil: todayISO(), split: [70, 20, 10] });
  const [saving, setSaving] = useState(false);

  // Fill the form once the data is there (a direct link may arrive before it).
  useEffect(() => {
    if (ready) return;
    if (orderId) {
      if (!order) return;
      setCustomerId(order.customerId);
      setDate(order.date);
      setNotes(order.notes ?? "");
      if (order.quote) setQuote(structuredClone(order.quote));
      else
        setQuote({
          lines: [newLine(cfg, 1)],
          transport: 0,
          validUntil: addDays(order.date, cfg.validityDays),
          split: [...cfg.defaultSplit] as [number, number, number],
        });
      setReady(true);
      return;
    }
    const today = todayISO();
    setCustomerId(customers[0]?.id ?? "");
    setDate(today);
    setQuote({
      lines: [newLine(cfg, 1)],
      transport: 0,
      validUntil: addDays(today, cfg.validityDays),
      split: [...cfg.defaultSplit] as [number, number, number],
    });
    setReady(true);
  }, [ready, orderId, order, cfg, customers]);

  const totals = useMemo(() => quoteTotals(quote), [quote]);
  const renumber = (lines: QuoteLine[]) => lines.map((l, i) => ({ ...l, poz: i + 1 }));

  const patchLine = (i: number, patch: Partial<QuoteLine>) =>
    setQuote((q) => ({
      ...q,
      lines: q.lines.map((l, idx) => {
        if (idx !== i) return l;
        const next = { ...l, ...patch };
        return PRICED.some((k) => k in patch) ? reprice(cfg, next) : next;
      }),
    }));

  const applyAll = (patch: Partial<QuoteLine>) =>
    setQuote((q) => ({
      ...q,
      lines: q.lines.map((l) => {
        const next = { ...l, ...patch };
        return PRICED.some((k) => k in patch) ? reprice(cfg, next) : next;
      }),
    }));

  const focusCell = (row: number) =>
    setTimeout(() => document.querySelector<HTMLElement>(`[data-qrow="${row}"]`)?.focus(), 30);

  /** A new row takes the specs of the row above; sizes start empty. */
  const addLine = () => {
    const row = quote.lines.length;
    setQuote((q) => {
      const prev = q.lines[q.lines.length - 1];
      const fresh = newLine(cfg, q.lines.length + 1);
      const line = prev
        ? reprice(cfg, {
            ...fresh,
            type: prev.type,
            profile: prev.profile,
            profileColor: prev.profileColor,
            glass: prev.glass,
            glassColor: prev.glassColor,
            lockType: prev.lockType,
            georgian: prev.georgian,
            mesh: prev.mesh,
          })
        : fresh;
      return { ...q, lines: [...q.lines, line] };
    });
    focusCell(row);
  };
  const copyLine = (i: number) => {
    setQuote((q) => ({ ...q, lines: renumber([...q.lines.slice(0, i + 1), { ...q.lines[i] }, ...q.lines.slice(i + 1)]) }));
    focusCell(i + 1);
  };
  const removeLine = (i: number) => setQuote((q) => ({ ...q, lines: renumber(q.lines.filter((_, idx) => idx !== i)) }));

  /** Enter: next row, or a new one from the last row. */
  const onKey = (i: number) => (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (i === quote.lines.length - 1) addLine();
    else focusCell(i + 1);
  };

  const back = () => navigate({ to: "/quotations" });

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
    const fields = { customerId, date, notes, quote, total: totals.grandTotal, totalArea: totals.area, itemCount: totals.count };
    setSaving(true);
    try {
      if (order) await updateOrder(order.id, fields);
      else await addOrder({ ...fields, status: "quotation" });
      toast.success(t("orderSaved"));
      void back();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const BackIcon = ArrowRight; // RTL-first: "back" points right in Arabic
  if (orderId && !order) {
    return (
      <div className="card-surface p-6 text-sm text-muted-foreground">
        {tq("loading")}…{" "}
        <Link to="/quotations" className="underline">{t("quotations")}</Link>
      </div>
    );
  }
  if (order && order.status !== "quotation") {
    return (
      <div className="card-surface p-6 text-sm">
        {tq("quoteNotEditable")}{" "}
        <Link to="/quotations" className="underline">{t("quotations")}</Link>
      </div>
    );
  }

  const glassOpts: Opt[] = [
    { value: "double", label: t("glassDouble") },
    { value: "single", label: t("glassSingle") },
  ];
  const typeOpts = opts(cfg.types);
  const profileOpts = opts(cfg.profiles);
  const pColorOpts = opts(cfg.profileColors.map((p) => p.name));
  const gColorOpts = opts(cfg.glassColors.map((g) => g.name));
  const lockOpts = opts(cfg.lockTypes);
  const all = tq("applyToAll");
  const th = "p-1 text-start align-bottom font-medium";

  return (
    <div>
      <PageHeader
        title={order ? `${t("edit")} · ${order.number}` : t("newQuotation")}
        action={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void back()}>
              <BackIcon className={`h-4 w-4 me-1 ${lang === "ar" ? "" : "rotate-180"}`} /> {t("cancel")}
            </Button>
            <Button onClick={save} disabled={saving || !ready}>{t("save")}</Button>
          </div>
        }
      />

      <div className="card-surface mb-4 grid gap-3 p-4 sm:grid-cols-3">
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

      <div className="card-surface overflow-x-auto p-3">
        <table className="w-full min-w-[1250px] text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className={`${th} w-7`}>{t("poz")}</th>
              <th className={`${th} min-w-[110px]`}>{t("location")}</th>
              <th className={`${th} w-24`}><ApplyAll label={t("windowType")} options={typeOpts} allLabel={all} onApply={(v) => applyAll({ type: v })} /></th>
              <th className={`${th} w-24`}><ApplyAll label={t("profile")} options={profileOpts} allLabel={all} onApply={(v) => applyAll({ profile: v })} /></th>
              <th className={`${th} w-24`}><ApplyAll label={t("profileColor")} options={pColorOpts} allLabel={all} onApply={(v) => applyAll({ profileColor: v })} /></th>
              <th className={`${th} w-20`}><ApplyAll label={t("glass")} options={glassOpts} allLabel={all} onApply={(v) => applyAll({ glass: v as QuoteLine["glass"] })} /></th>
              <th className={`${th} w-28`}><ApplyAll label={t("glassColor")} options={gColorOpts} allLabel={all} onApply={(v) => applyAll({ glassColor: v })} /></th>
              <th className={`${th} w-24`}>
                {lockOpts.length > 0 ? (
                  <ApplyAll label={t("lockType")} options={lockOpts} allLabel={all} onApply={(v) => applyAll({ lockType: v })} />
                ) : (
                  t("lockType")
                )}
              </th>
              <th className={`${th} w-12 text-center`}>{t("georgian")}</th>
              <th className={`${th} w-10 text-center`}>{t("mesh")}</th>
              <th className={`${th} w-[72px]`}>{t("widthM")}</th>
              <th className={`${th} w-[72px]`}>{t("heightM")}</th>
              <th className={`${th} w-14`}>{t("count")}</th>
              <th className={`${th} w-14`}>{t("area")}</th>
              <th className={`${th} w-28`}>{t("pricePerM2")}</th>
              <th className={`${th} w-28 text-end`}>{t("lineTotal")}</th>
              <th className={`${th} w-16`} />
            </tr>
          </thead>
          <tbody>
            {quote.lines.map((l, i) => {
              const changed = Math.abs(l.price - l.listPrice) > 0.004;
              const minP = minPriceFor(cfg, l.listPrice);
              const tooLow = !isPartner && l.price < minP - 0.004;
              const k = onKey(i);
              return (
                <tr key={i} className="border-t border-border">
                  <td className="p-1 font-medium">{l.poz}</td>
                  <td className="p-1"><input data-qrow={i} className={cell} value={l.location} onKeyDown={k} onChange={(e) => patchLine(i, { location: e.target.value })} /></td>
                  <td className="p-1"><NSelect value={l.type} options={typeOpts} onKeyDown={k} onChange={(v) => patchLine(i, { type: v })} /></td>
                  <td className="p-1"><NSelect value={l.profile} options={profileOpts} onKeyDown={k} onChange={(v) => patchLine(i, { profile: v })} /></td>
                  <td className="p-1"><NSelect value={l.profileColor} options={pColorOpts} onKeyDown={k} onChange={(v) => patchLine(i, { profileColor: v })} /></td>
                  <td className="p-1"><NSelect value={l.glass} options={glassOpts} onKeyDown={k} onChange={(v) => patchLine(i, { glass: v as QuoteLine["glass"] })} /></td>
                  <td className="p-1"><NSelect value={l.glassColor} options={gColorOpts} onKeyDown={k} onChange={(v) => patchLine(i, { glassColor: v })} /></td>
                  <td className="p-1">
                    {lockOpts.length > 0 ? (
                      <NSelect value={l.lockType} options={lockOpts} onKeyDown={k} onChange={(v) => patchLine(i, { lockType: v })} />
                    ) : (
                      <input className={cell} value={l.lockType} onKeyDown={k} onChange={(e) => patchLine(i, { lockType: e.target.value })} />
                    )}
                  </td>
                  <td className="p-1 text-center">
                    {l.glass === "double" ? (
                      <input type="checkbox" className="h-4 w-4 accent-[color:var(--brand-gold)]" checked={l.georgian} onKeyDown={k} onChange={(e) => patchLine(i, { georgian: e.target.checked })} />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="p-1 text-center">
                    <input type="checkbox" className="h-4 w-4 accent-[color:var(--brand-gold)]" checked={l.mesh} onKeyDown={k} onChange={(e) => patchLine(i, { mesh: e.target.checked })} />
                  </td>
                  <td className="p-1"><input className={cell} type="number" step="0.01" min={0} value={l.width || ""} onKeyDown={k} onChange={(e) => patchLine(i, { width: num(e.target.value) })} /></td>
                  <td className="p-1"><input className={cell} type="number" step="0.01" min={0} value={l.height || ""} onKeyDown={k} onChange={(e) => patchLine(i, { height: num(e.target.value) })} /></td>
                  <td className="p-1"><input className={cell} type="number" min={1} value={l.count || ""} onKeyDown={k} onChange={(e) => patchLine(i, { count: num(e.target.value) })} /></td>
                  <td className="p-1 tabular-nums text-muted-foreground">{lineArea(l)}</td>
                  <td className="p-1">
                    <div className="flex items-center gap-1">
                      <input
                        className={`${cell} ${tooLow ? "border-destructive ring-1 ring-destructive" : ""}`}
                        type="number"
                        min={0}
                        value={l.price || ""}
                        title={`${t("listPrice")}: ${fmtMoney(l.listPrice)}${isPartner ? "" : ` · ${t("minPrice")}: ${fmtMoney(minP)}`}`}
                        onKeyDown={k}
                        onChange={(e) => patchLine(i, { price: num(e.target.value) })}
                      />
                      {changed && <TriangleAlert className="h-4 w-4 shrink-0 text-amber-600" aria-label={t("priceChanged")} />}
                    </div>
                  </td>
                  <td className="p-1 text-end font-semibold tabular-nums">{fmtMoney(lineTotal(l))}</td>
                  <td className="p-1">
                    <div className="flex justify-end">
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
              <td colSpan={12} className="p-1">
                <Button type="button" variant="outline" size="sm" onClick={addLine}>
                  <Plus className="h-4 w-4 me-1" /> {t("addLine")}
                </Button>
              </td>
              <td className="p-1 tabular-nums">{totals.count}</td>
              <td className="p-1 tabular-nums">{totals.area}</td>
              <td />
              <td className="p-1 text-end tabular-nums">{fmtMoney(totals.linesTotal)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
        <p className="mt-2 text-xs text-muted-foreground">{tq("keysHint")}</p>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1fr_auto]">
        <div className="card-surface space-y-3 p-4">
          <div>
            <Label>{t("transportInstall")}</Label>
            <Input type="number" min={0} value={quote.transport || ""} onChange={(e) => setQuote({ ...quote, transport: num(e.target.value) })} />
          </div>
          <div>
            <Label>{t("paymentSplit")}</Label>
            <div className="grid grid-cols-3 gap-2">
              {[t("payAdvance"), t("payBeforeInstall"), t("payAfterInstall")].map((label, idx) => (
                <div key={idx}>
                  <span className="text-xs text-muted-foreground">{label} %</span>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={quote.split[idx]}
                    onChange={(e) => {
                      const split = [...quote.split] as [number, number, number];
                      split[idx] = num(e.target.value);
                      setQuote({ ...quote, split });
                    }}
                  />
                  <span className="text-xs tabular-nums">{fmtMoney(totals.payments[idx])}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="card-surface p-4">
          <Label>{t("notes")}</Label>
          <Textarea rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div className="card-surface min-w-[260px] space-y-1 p-4 text-sm">
          <div className="flex justify-between gap-6"><span>{t("totalArea")}</span><b className="tabular-nums">{totals.area} {t("sqm")}</b></div>
          <div className="flex justify-between gap-6"><span>{t("count")}</span><b className="tabular-nums">{totals.count}</b></div>
          <div className="flex justify-between gap-6"><span>{t("unitsTotal")}</span><b className="tabular-nums">{fmtMoney(totals.linesTotal)}</b></div>
          <div className="flex justify-between gap-6"><span>{t("transportInstall")}</span><b className="tabular-nums">{fmtMoney(quote.transport || 0)}</b></div>
          <div className="flex justify-between gap-6 border-t border-border pt-2 text-lg">
            <span>{t("grandTotal")}</span><b className="tabular-nums">{fmtMoney(totals.grandTotal)}</b>
          </div>
          <Button className="mt-3 w-full" onClick={save} disabled={saving || !ready}>{t("save")}</Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Bridge for the order book's existing buttons ("New quotation", "Edit"):
 * opening it sends the user to the full-page editor instead of a pop-up.
 */
export function QuotationBuilder({
  open,
  setOpen,
  order,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  order?: Order | null;
  onSaved?: (orderId: string) => void;
}) {
  const navigate = useNavigate();
  useEffect(() => {
    if (!open) return;
    setOpen(false);
    if (order) void navigate({ to: "/quotations/$id", params: { id: order.id } });
    else void navigate({ to: "/quotations/new" });
  }, [open, order, setOpen, navigate]);
  return null;
}
