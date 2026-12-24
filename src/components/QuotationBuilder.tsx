import { Fragment, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Copy, Layers, Plus, Sparkles, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { isSupabaseConfigured } from "@/lib/supabase";
import { useIsMobile } from "@/hooks/use-mobile";
import { addOrder, setCustomerReferrer, updateOrder } from "@/lib/db";
import { useLang, useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { confirmDialog } from "@/lib/confirm";
import { fmtMoney, todayISO } from "@/lib/format";
import {
  MESH_TYPES,
  HANDLE_TYPES,
  MIX,
  TURN_TYPES,
  hasHandle,
  extraPriceKey,
  inExtraRow,
  lineExtras,
  addDays,
  areaByHand,
  countDecor,
  defaultListFor,
  dropTypedArea,
  fitTo,
  fmtArea,
  groupsOf,
  isLoose,
  isMeshExtra,
  isSashType,
  lineArea,
  lineTotal,
  lineTurns,
  listDecorPrice,
  listOf,
  looseText,
  numbered,
  openLoose,
  unpricedKey,
  listsFor,
  minPriceFor,
  newLine,
  profilesOf,
  quoteConfig,
  quoteInMm,
  quoteTotals,
  reprice,
  sashAreaFactor,
  settleLoose,
  totalDiscountPct,
  type QuoteTotals,
} from "@/lib/quote";
import { FIRST_OPTION, hasPriceGap, nextOptionId, optionNames, packOptions, syncWindows, unpackOptions, withKeys, type OptionItem } from "@/lib/quote-options";
import { OptionBar, OptionCopyDialog } from "@/components/QuoteOptions";
import type { Customer, HandleType, MeshType, Order, PriceList, Quote, QuoteConfig, QuoteExtraItem, QuoteLine, TurnType } from "@/lib/types";
import { EXTRA_KEY, HANDLE_KEY, MESH_KEY, QUOTE_T, TURN_KEY, type QuoteTKey } from "@/lib/i18n-quote";
import { PageHeader } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ReferrerPicker } from "@/components/ReferrerPicker";
import { QuoteAiImport, customerFromChoice, type AiCustomerChoice } from "@/components/QuoteAiImport";
import { CustomerPicker } from "@/components/CustomerPicker";
import { WindowShapeDialog, WindowThumb } from "@/components/WindowShapeDialog";
import { newInnerWords, withInnerRule } from "@/lib/window-shape";
import { SizeInput } from "@/components/SizeInput";
import { AreaInput } from "@/components/AreaInput";
import { canUseAi, clearHandoff, draftPriced, draftSpec, isLooseDraft, peekHandoff, toHeader, type DraftHeader, type DraftLine } from "@/lib/quote-ai";

/**
 * Quotation editor (0034/0035) — a full page, laid out like the Excel sheet it
 * replaces.
 *
 *   - Profile and profile colour are chosen ONCE in the header. "Mix" instead
 *     splits the lines into groups, each under one row that names its profile,
 *     colour and price list — on screen and on the print-out.
 *   - Every price comes from the line's price list (one or more per profile,
 *     see /price-lists).
 *   - A row with an empty type and blackout as its mesh is blackout sold on its
 *     own (isLoose in quote.ts): only a size and its price, no window. It is
 *     saved with the separate items, not with the windows.
 *   - A new row copies the row above; Tab moves across; Enter on the last row
 *     of a group adds a row to that group.
 */

/** Specs that decide the list price: changing one re-prices the line. */
const PRICED: (keyof QuoteLine)[] = ["profile", "priceListId", "profileColor", "glass", "glassColor", "georgian", "mesh", "type", "turn", "handle"];
const num = (v: string) => (v === "" ? 0 : Number(v));
const same = <T,>(xs: T[]) => xs.every((x) => x === xs[0]);

/** Special Georgian with nothing to put the decor on: no crossings in the drawing, and no count typed. */
const decorEmpty = (l: QuoteLine) => !!l.georgianDecor && l.width > 0 && l.height > 0 && !((l.decorCount ?? 0) > 0);

/** The header's price-list choice meaning "no list: prices typed by hand". */
const MANUAL = "manual";

/** A quotation saved before the header/groups existed gets them from its lines. */
function normalize(cfg: QuoteConfig, q: Quote): Quote {
  const lines = q.lines.map((l) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const m = l.mesh as any;
    const mesh: MeshType = m === true ? "fixed" : m === false || m == null ? "none" : m;
    // Saved again from here, m² is rounded to 3 decimals per window (confirmed quotations are not edited here).
    // A sash-in-sash line saved before the m² factor: its typed price may already carry the increase,
    // so it stays without one (1). Where the m² was typed by hand the price is the normal one: once the
    // typed m² goes (a new size), today's factor works it out.
    const areaFactor = isSashType(cfg, l.type) ? ((l.areaOverride ? sashAreaFactor(cfg, l.type) : l.areaFactor) ?? 1) : undefined;
    // Its drawing may have changed on the drawings sheet since: the decor pieces are counted again.
    return { ...countDecor(l), mesh, areaFactor, area3dp: true, area2dp: undefined, group: l.group ?? 0, priceListId: l.priceListId ?? listOf(cfg, { ...l, priceListId: "" })?.id ?? "" };
  });
  const profile = q.profile ?? (same(lines.map((l) => l.profile)) ? (lines[0]?.profile ?? "") : MIX);
  const profileColor = q.profileColor ?? (same(lines.map((l) => l.profileColor)) ? (lines[0]?.profileColor ?? "") : MIX);
  return { ...q, lines, profile, profileColor, priceListId: q.priceListId ?? lines[0]?.priceListId ?? "" };
}

const cell =
  "h-8 w-full min-w-0 rounded-md border border-input bg-field focus:bg-card px-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring";
const field =
  "h-10 w-full rounded-md border border-input bg-field focus:bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring";
const small =
  "h-7 min-w-[110px] rounded-md border border-input bg-field focus:bg-card px-1.5 text-xs font-normal focus:outline-none focus:ring-2 focus:ring-ring";

type Opt = { value: string; label: string };
const opts = (list: string[]): Opt[] => list.map((x) => ({ value: x, label: x }));
const uniq = (xs: string[]) => [...new Set(xs)];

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
  // A value no longer in the list (renamed or deleted) still shows.
  const all = value && !options.some((o) => o.value === value) ? [{ value, label: value }, ...options] : options;
  return (
    <select className={className} value={value} onChange={(e) => onChange(e.target.value)} {...rest}>
      {all.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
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

/**
 * Date as dd/mm/yyyy on phones: the native picker still opens (it sits,
 * invisible, over the text), but iOS's own "Dec 2026 10" is not shown.
 */
function DateField({ value, onChange, mobile }: { value: string; onChange: (v: string) => void; mobile: boolean }) {
  if (!mobile) return <Input type="date" value={value} onChange={(e) => onChange(e.target.value)} />;
  const [y, m, d] = value.split("-");
  return (
    <div className="relative">
      <div className="flex h-10 w-full items-center rounded-md border border-input bg-field focus:bg-card px-3 text-sm tabular-nums" dir="ltr">
        {value ? `${d}/${m}/${y}` : "—"}
      </div>
      <input
        type="date"
        aria-label="date"
        className="absolute inset-0 h-full w-full opacity-0"
        value={value}
        onChange={(e) => e.target.value && onChange(e.target.value)}
      />
    </div>
  );
}

/** Each line's width and height (mm) and type: what the drawings are confirmed against (0062 quote_size_key). */
const sizeKey = (q: Quote) => JSON.stringify(quoteInMm(settleLoose(q)).lines.map((l) => [Number(l.width) || 0, Number(l.height) || 0, l.type]));

export function QuotationEditor({ orderId }: { orderId?: string }) {
  const t = useT();
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const navigate = useNavigate();
  const company = useStore((s) => s.company);
  const customers = useStore((s) => s.customers);
  const orders = useStore((s) => s.orders);
  // Customers and price lists arrive after the page may already be open (a direct link, a refresh).
  const loaded = useStore((s) => s.dataLoaded) || !isSupabaseConfigured;
  const cfg: QuoteConfig = useMemo(() => quoteConfig(company), [company]);
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const isMobile = useIsMobile();
  const order = orderId ? (orders.find((o) => o.id === orderId) ?? null) : null;
  // Prices live only in the price lists (none in the code): without one, nothing can be priced.
  const noLists = loaded && cfg.priceLists.length === 0;

  const [ready, setReady] = useState(false);
  const [customerId, setCustomerId] = useState("");
  // The quote asks which engineer / office the customer came through (0045).
  const selectedCustomer = customers.find((c) => c.id === customerId) ?? null;
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState("");
  /** The option on screen; every edit goes through setQuote, which gives new lines their key and keeps the windows numbered. */
  const [quote, setRawQuote] = useState<Quote>({
    lines: [],
    profile: "",
    profileColor: "",
    priceListId: "",
    transport: 0,
    validUntil: todayISO(),
    split: [70, 20, 10],
  });
  const setQuote = (u: Quote | ((q: Quote) => Quote)) => setRawQuote((q) => {
    const next = withKeys(typeof u === "function" ? u(q) : u);
    // A line became blackout on its own, or a window again: the windows are numbered without it.
    return next.lines.some((l) => isLoose(l) !== (l.poz === 0)) ? { ...next, lines: numbered(next.lines) } : next;
  });
  /** The job's other options, as they were when they were last on screen (see quote-options.ts). */
  const [others, setOthers] = useState<OptionItem[]>([]);
  const [activeId, setActiveId] = useState(FIRST_OPTION);
  const [mainId, setMainId] = useState(FIRST_OPTION);
  /** Options that were on screen: their prices are checked again before saving. */
  const [seen, setSeen] = useState<string[]>([]);
  const [copying, setCopying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  /** The line whose shape (drawing) is being edited (0059). */
  const [shapeIdx, setShapeIdx] = useState<number | null>(null);
  // Confirmed drawings are locked for everyone (0068): a partner first reopens them on the drawings sheet.
  const shapesLocked = !!order?.drawingsConfirmedAt;
  // A new size or type cancels a confirmation the database keeps for non-partners (0062).
  const sizeUnconfirms = !!order?.drawingsConfirmedAt && !isPartner;
  const openShape = (i: number) => (shapesLocked ? toast.error(t("drawingsLocked")) : setShapeIdx(i));

  const blank = (from: string): Quote => {
    const listed = newLine(cfg, 1);
    // Price lists page: new quotations may start with no list (every price typed by hand).
    const first = cfg.manualByDefault ? { ...reprice(cfg, listed, true), price: 0 } : listed;
    return {
      manual: cfg.manualByDefault ? true : undefined,
      lines: [first],
      profile: first.profile,
      profileColor: first.profileColor,
      priceListId: first.priceListId,
      transport: 0,
      validUntil: addDays(from, cfg.validityDays),
      split: [...cfg.defaultSplit] as [number, number, number],
    };
  };

  // Fill the form once the data is there, so the first customer and the real
  // price lists are picked, not the empty defaults.
  useEffect(() => {
    if (ready || !loaded) return;
    if (orderId) {
      if (!order) return;
      setCustomerId(order.customerId);
      setDate(order.date);
      setNotes(order.notes ?? "");
      if (order.quote) {
        const saved = unpackOptions(structuredClone(order.quote));
        const items = saved.items.map((x) => ({ ...x, quote: normalize(cfg, openLoose(cfg, x.quote)) }));
        setQuote(items.find((x) => x.id === saved.mainId)!.quote);
        setOthers(items.filter((x) => x.id !== saved.mainId));
        setActiveId(saved.mainId);
        setMainId(saved.mainId);
      } else setQuote(blank(order.date));
      setReady(true);
      return;
    }
    const today = todayISO();
    // Coming from Art Bot: its customer and reviewed lines. Read, applied, then
    // cleared — reading twice (React may run this twice) gives the same result.
    const handoff = peekHandoff();
    setCustomerId(handoff?.customerId ?? customers[0]?.id ?? "");
    setDate(today);
    setQuote(blank(today));
    if (handoff?.drafts.length) addDrafts(handoff.drafts, 0, handoff.header ?? toHeader(null, cfg), handoff.header?.items ?? []);
    if (handoff) setTimeout(clearHandoff, 0);
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, loaded, orderId, order, cfg, customers]);

  const totals = useMemo(() => quoteTotals(quote), [quote]);
  /** All the options, oldest first, each with the windows as they are on screen now. */
  const items = useMemo(
    () =>
      [{ id: activeId, quote }, ...others.map((o) => ({ id: o.id, quote: syncWindows(cfg, quote, o.quote) }))].sort(
        (a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)),
      ),
    [cfg, quote, others, activeId],
  );
  const names = useMemo(() => optionNames(items, QUOTE_T[lang].mix), [items, lang]);
  /** Put one of `all` on screen; the rest are kept as they are now. */
  const show = (id: string, all: OptionItem[] = items) => {
    setSeen((s) => (s.includes(activeId) ? s : [...s, activeId]));
    setOthers(all.filter((x) => x.id !== id));
    setActiveId(id);
    setQuote(all.find((x) => x.id === id)!.quote);
  };
  const addOption = (copy: Quote) => {
    const id = nextOptionId(items);
    show(id, [...items, { id, quote: copy }]);
    setCopying(false);
  };
  const removeOption = async () => {
    if (activeId === mainId || !(await confirmDialog(`${tq("optionRemoveAsk")} «${names[activeId]}»؟`))) return;
    show(mainId, items.filter((x) => x.id !== activeId));
  };
  const mixP = quote.profile === MIX;
  const mixC = mixP || quote.profileColor === MIX;
  const grouped = mixP || mixC;
  const groups = useMemo(() => groupsOf(quote.lines), [quote.lines]);

  const renumber = numbered;
  const manual = !!quote.manual;
  /** Price lists page: sizes typed in metres (stored in mm). */
  const metres = !!cfg.sizesInMetres;
  const widthLabel = metres ? tq("widthMetres") : t("widthM");
  const heightLabel = metres ? tq("heightMetres") : t("heightM");
  const withPatch = (l: QuoteLine, patch: Partial<QuoteLine>) => {
    // A line that becomes a sash in a sash, or whose notes now say its small sash's part, is drawn by today's rule.
    const drawn = ("type" in patch && patch.type !== l.type) || ("notes" in patch && newInnerWords(l, patch.notes)) ? withInnerRule({ ...l, ...patch }) : { ...l, ...patch };
    const next = dropTypedArea(cfg, l, drawn);
    if ("turn" in patch) next.turnTyped = undefined;
    // Blackout has its own price: one typed for another mesh does not stay on it, nor its price on another.
    const own = (m: MeshType) => m === "blackout" || m === "plisseBlackout";
    if (next.mesh !== l.mesh && (own(next.mesh) || own(l.mesh))) next.plisseM2Price = 0;
    // Plissé put now on a line that had none (one the bot read, an older one) is a separate item to price.
    // An older line that already had it keeps it inside its typed price.
    else if (next.plisseM2Price === undefined && isMeshExtra(next.mesh) && !isMeshExtra(l.mesh)) next.plisseM2Price = 0;
    // Special Georgian picked now: its price from the list, without touching the window's price per m².
    if (patch.georgianDecor) next.decorPrice = listDecorPrice(cfg, next);
    return PRICED.some((k) => k in patch) ? reprice(cfg, next, manual) : countDecor(next);
  };

  const patchLine = (i: number, patch: Partial<QuoteLine>) =>
    setQuote((q) => ({ ...q, lines: q.lines.map((l, idx) => (idx === i ? withPatch(l, patch) : l)) }));
  /** Items no window carries (under the windows): change one, or take it off. */
  const patchItem = (i: number, patch: Partial<QuoteExtraItem>) =>
    setQuote((q) => ({ ...q, extraItems: (q.extraItems ?? []).map((x, idx) => (idx === i ? { ...x, ...patch } : x)) }));
  const removeItem = (i: number) =>
    setQuote((q) => ({ ...q, extraItems: (q.extraItems ?? []).filter((_, idx) => idx !== i) }));
  const applyAll = (patch: Partial<QuoteLine>) =>
    setQuote((q) => ({ ...q, lines: q.lines.map((l) => withPatch(l, patch)) }));
  /** patch(line) for every line of one group (or all lines, group = null). */
  const patchEach = (group: number | null, patch: (l: QuoteLine) => Partial<QuoteLine>) =>
    setQuote((q) => ({ ...q, lines: q.lines.map((l) => (group === null || l.group === group ? withPatch(l, patch(l)) : l)) }));

  // ---- header: profile / colour / price list ----
  const setHeaderProfile = (v: string) => {
    if (v === MIX) return setQuote((q) => ({ ...q, profile: MIX, profileColor: MIX }));
    const pl = defaultListFor(cfg, v);
    setQuote((q) => {
      const colorMix = q.profileColor === MIX;
      const lines = q.lines.map((l) =>
        withPatch(l, { ...fitTo(pl, colorMix ? l : { ...l, profileColor: q.profileColor }), group: colorMix ? l.group : 0 }),
      );
      return {
        ...q,
        lines,
        profile: v,
        priceListId: pl?.id ?? "",
        profileColor: colorMix ? MIX : (lines[0]?.profileColor ?? ""),
      };
    });
  };
  /** No price list: every price per m² starts empty and is typed by hand. */
  const setManual = (on: boolean) =>
    setQuote((q) => ({
      ...q,
      manual: on,
      lines: q.lines.map((l) => (on ? { ...reprice(cfg, { ...l, areaFactor: undefined }, true), price: 0 } : reprice(cfg, l))),
    }));
  const setHeaderList = (id: string) => {
    if (id === MANUAL) return setManual(true);
    if (id === MIX) return setManual(false);
    const pl = cfg.priceLists.find((p) => p.id === id);
    setQuote((q) => {
      const lines = q.lines.map((l) => reprice(cfg, { ...l, ...fitTo(pl, l) }));
      const profileColor = q.profileColor === MIX ? MIX : (lines[0]?.profileColor ?? q.profileColor);
      return { ...q, lines, priceListId: id, profileColor, manual: false };
    });
  };
  const setHeaderColor = (v: string) => {
    if (v === MIX) return setQuote((q) => ({ ...q, profileColor: MIX }));
    setQuote((q) => ({ ...q, profileColor: v, lines: q.lines.map((l) => withPatch(l, { profileColor: v, group: 0 })) }));
  };

  // ---- groups (mix) ----
  const setGroupProfile = (g: number, v: string) => {
    const pl = defaultListFor(cfg, v);
    patchEach(g, (l) => fitTo(pl, l));
  };
  const setGroupList = (g: number, id: string) => {
    const pl = cfg.priceLists.find((p) => p.id === id);
    patchEach(g, (l) => fitTo(pl, l));
  };

  const focusCell = (row: number) =>
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-qrow="${row}"]`);
      el?.focus();
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 30);

  /** A new row in a group takes the specs (and a typed price) of that group's last row; sizes start empty. */
  const copySpecs = (prev: QuoteLine, poz: number, group: number): QuoteLine => {
    const l = reprice(cfg, withInnerRule({
      ...newLine(cfg, poz),
      profile: prev.profile,
      priceListId: prev.priceListId,
      profileColor: prev.profileColor,
      type: prev.type,
      glass: prev.glass,
      glassColor: prev.glassColor,
      georgian: prev.georgian,
      georgianDecor: prev.georgianDecor,
      decorPrice: prev.decorPrice,
      mesh: prev.mesh,
      turn: prev.turn,
      handle: prev.handle,
      handleCount: prev.handleCount,
      ...(manual ? { areaFactor: prev.areaFactor, plisseM2Price: prev.plisseM2Price ?? 0, tiltTurnM2Price: prev.tiltTurnM2Price ?? 0, handlePrice: prev.handlePrice } : {}),
      group,
    }), manual);
    return manual ? { ...l, price: prev.price } : l;
  };

  const addLine = (group: number) => {
    const idx = quote.lines.map((l, i) => (l.group === group ? i : -1)).filter((i) => i >= 0);
    const at = idx.length ? idx[idx.length - 1] + 1 : quote.lines.length;
    setQuote((q) => {
      const prev = q.lines[at - 1];
      const line = prev ? copySpecs(prev, at + 1, group) : reprice(cfg, { ...newLine(cfg, at + 1), group }, manual);
      return { ...q, lines: renumber([...q.lines.slice(0, at), line, ...q.lines.slice(at)]) };
    });
    focusCell(at);
  };
  const addGroup = () => {
    const at = quote.lines.length;
    setQuote((q) => {
      const prev = q.lines[q.lines.length - 1];
      const group = Math.max(-1, ...q.lines.map((l) => l.group)) + 1;
      const line = prev ? copySpecs(prev, at + 1, group) : { ...newLine(cfg, at + 1), group };
      return { ...q, lines: renumber([...q.lines, line]) };
    });
    focusCell(at);
  };
  /**
   * Lines read from a message/photo (already reviewed), added at the end of a
   * group, with their own specs (no copying from the line above). A group
   * holding only one untouched empty line has it replaced. With `header`
   * (from Art Bot, on a new quotation) the lines bring their profile/colour:
   * one combination sets the quotation's header, more make a mix with a group
   * for each.
   */
  const addDrafts = (drafts: DraftLine[], group: number, header?: DraftHeader, items: QuoteExtraItem[] = []) => {
    setQuote((q0) => {
      // Rows of the message that no window carries (5 jumbo handles) go under the windows as they are.
      const q = items.length ? { ...q0, extraItems: [...(q0.extraItems ?? []), ...items] } : q0;
      // Prices written in the message: the quotation goes to "no price list"
      // (lines already there keep the prices they have), the read prices in it.
      const asManual = !!q.manual || (drafts.length > 0 && (drafts.some(draftPriced) || items.some((x) => x.unitPrice > 0)));
      let lines = q.manual || !asManual ? q.lines : q.lines.map((l) => reprice(cfg, l, true));
      const idx = lines.map((l, i) => (l.group === group ? i : -1)).filter((i) => i >= 0);
      let at = idx.length ? idx[idx.length - 1] + 1 : lines.length;
      let prev: QuoteLine | undefined = lines[at - 1];
      const only = idx.length === 1 ? lines[idx[0]] : undefined;
      if (only && !only.location.trim() && !(only.width > 0) && !(only.height > 0)) {
        lines = lines.filter((_, i) => i !== idx[0]);
        at = idx[0];
        prev = only;
      }
      const combos: string[] = [];
      const added = drafts.map((d) => {
        let base: QuoteLine;
        if (header) {
          const spec = draftSpec(d, header);
          const key = `${spec.profile}\u0000${spec.profileColor}`;
          if (!combos.includes(key)) combos.push(key);
          base = { ...newLine(cfg, 0), ...fitTo(defaultListFor(cfg, spec.profile), { profileColor: spec.profileColor, glassColor: d.glassColor }), group: combos.indexOf(key) };
        } else {
          base = { ...newLine(cfg, 0), group };
          if (prev) Object.assign(base, { profile: prev.profile, priceListId: prev.priceListId, profileColor: prev.profileColor });
        }
        const pl = listOf(cfg, base);
        const handle = d.handle ?? "none";
        const line = reprice(
          cfg,
          withInnerRule({
            ...base,
            location: d.location,
            notes: d.notes || undefined,
            width: d.width,
            height: d.height,
            count: d.count,
            type: isLooseDraft(d) ? "" : d.type || base.type,
            glass: d.glass || base.glass,
            glassColor: pl?.glassColors.some((c) => c.name === d.glassColor) ? d.glassColor : base.glassColor,
            mesh: d.mesh,
            georgian: d.georgian,
            turn: d.turn ?? "none",
            handle: handle === "none" ? undefined : handle,
            handleCount: handle === "none" ? undefined : Math.max(1, Math.round(d.handleCount ?? 1)),
            // By hand: the read prices, else the list's for the separate items (0 to type).
            ...(asManual
              ? {
                  plisseM2Price: isMeshExtra(d.mesh) ? (d.plissePrice ?? 0) : undefined,
                  tiltTurnM2Price: d.tiltTurnPrice ?? 0,
                  handlePrice: d.handlePrice ?? 0,
                  ...(d.turnPrice !== undefined && (d.turn ?? "none") !== "none" ? { turnPrice: d.turnPrice, turnTyped: true } : {}),
                  ...(d.area !== undefined ? { areaOverride: d.area } : {}),
                }
              : {}),
          }),
          asManual,
        );
        // No price list: the price per m² is the one read, else empty (typed by hand).
        return asManual ? { ...line, price: isLoose(line) ? 0 : (d.price ?? 0) } : line;
      });
      const all = renumber([...lines.slice(0, at), ...added, ...lines.slice(at)]);
      const next: Quote = { ...q, lines: all, ...(asManual ? { manual: true } : {}) };
      if (!header || !added.length) return next;
      const profiles = uniq(added.map((l) => l.profile));
      const first = added[0];
      return {
        ...next,
        profile: profiles.length > 1 ? MIX : first.profile,
        profileColor: combos.length > 1 ? MIX : first.profileColor,
        priceListId: first.priceListId,
        // Transport / discount written in the messages.
        ...(header.transport ? { transport: header.transport } : {}),
        ...(header.discount ? { discount: header.discount, discountType: header.discountType ?? "amount" } : {}),
      };
    });
  };
  /** "Add" in the read-from-message dialog: the customer first (picked or added), then the lines. */
  const addFromAi = async (drafts: DraftLine[], group: number, cust: AiCustomerChoice | null, items: QuoteExtraItem[] = []) => {
    if (cust) {
      try {
        setCustomerId(await customerFromChoice(cust, customers));
      } catch (e) {
        toast.error((e as Error).message);
        return false;
      }
    }
    if (!manual && drafts.some(draftPriced)) toast.info(tq("aiToManual"));
    addDrafts(drafts, group, undefined, items);
    return true;
  };
  const aiGroups: Opt[] = grouped
    ? groups.map((g) => {
        const f = quote.lines[g.idx[0]];
        return { value: String(g.group), label: `${f.profile} · ${f.profileColor}` };
      })
    : [];

  const copyLine = (i: number) => {
    setQuote((q) => ({ ...q, lines: renumber([...q.lines.slice(0, i + 1), { ...q.lines[i] }, ...q.lines.slice(i + 1)]) }));
  };
  const removeLine = (i: number) => setQuote((q) => ({ ...q, lines: renumber(q.lines.filter((_, idx) => idx !== i)) }));

  /** Enter: next row, or a new one from the last row of a group. */
  const onKey = (i: number) => (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const g = quote.lines[i].group;
    const last = quote.lines.reduce((acc, l, idx) => (l.group === g ? idx : acc), -1);
    if (i === last) addLine(g);
    else focusCell(i + 1);
  };

  const back = () => navigate({ to: "/quotations" });
  // "Back" until something is changed, then "Cancel": the form as it was once loaded is the baseline.
  const snapshot = JSON.stringify({ customerId, date, notes, items, mainId });
  const [baseline, setBaseline] = useState<string | null>(null);
  useEffect(() => {
    if (ready && baseline === null) setBaseline(snapshot);
  }, [ready, baseline, snapshot]);
  const dirty = baseline !== null && snapshot !== baseline;

  /** What stops an option from being saved, or null. */
  const problem = (q: Quote, tot: QuoteTotals): string | null => {
    const bad = q.lines.find((l) => !(l.width > 0 && l.height > 0 && l.count > 0));
    if (bad) return `${t("quoteLineDims")} (${isLoose(bad) ? tq("blackoutItem") : `${t("poz")} ${bad.poz}`})`;
    // An empty type is blackout on its own; with any other mesh the window's type was forgotten.
    const untyped = cfg.types.length > 0 && q.lines.find((l) => !l.type && !isLoose(l));
    if (untyped) return `${tq("typeMissing")} (${t("poz")} ${untyped.poz})`;
    // A line priced from a list at zero: that price is still missing from the list.
    const zero = !q.manual && q.lines.find((l) => !isLoose(l) && !(l.price > 0));
    if (zero) return `${tq("zeroPrice")} ${zero.poz} — ${tq("zeroPriceHint")}`;
    if (q.manual) {
      const noPrice = q.lines.find((l) => !isLoose(l) && !(l.price > 0));
      if (noPrice) return `${tq("priceRequired")} (${t("poz")} ${noPrice.poz})`;
    }
    if (!isPartner && !q.manual) {
      const low = q.lines.find((l) => l.price < minPriceFor(cfg, l.listPrice) - 0.004);
      if (low)
        return `${t("belowMinPrice")} ${fmtMoney(minPriceFor(cfg, low.listPrice))} (${t("poz")} ${low.poz})`;
    }
    const noPieces = q.lines.find(decorEmpty);
    if (noPieces) return `${tq("decorNone")} (${t("poz")} ${noPieces.poz})`;
    // Sash inside sash on a colour with no sash price: the list price is wrong (unless typed by hand).
    // A part with no list price (sash colour, 2-handle plissé) unless the price was typed by hand.
    const gap = q.manual ? undefined : q.lines.find((l) => unpricedKey(cfg, l) && Math.abs(l.price - l.listPrice) < 0.005);
    const gapKey = gap && unpricedKey(cfg, gap);
    if (gap && gapKey) return `${tq(gapKey)} (${t("poz")} ${gap.poz})`;
    // A separate item (plissé, blackout, مفصلي قلاب, jumbo handle, Georgian decor) with no price: missing from the list, or not typed yet.
    const noExtra = tot.extras.find((x) => !(x.unitPrice > 0));
    if (noExtra) return `${tq("extraZeroPrice")} ${tq(EXTRA_KEY[noExtra.kind])}${noExtra.pozs.length ? ` (${t("poz")} ${noExtra.pozs.join("، ")})` : ""} — ${tq("extraZeroHint")}`;
    if ((q.discount ?? 0) < 0 || tot.discount > tot.linesTotal + tot.extrasTotal) return tq("discountOverLines");
    // Sales: lower prices per m² and the quotation discount together stay within the cap.
    if (!isPartner && !q.manual && totalDiscountPct(tot) > cfg.maxDiscountPct + 0.01)
      return `${tq("discountTooBig")} (${cfg.maxDiscountPct}%)`;
    if (q.split.some((p) => p < 0) || Math.abs(q.split[0] + q.split[1] + q.split[2] - 100) > 0.001)
      return t("splitMust100");
    return null;
  };

  const save = async () => {
    if (!customerId) return toast.error(t("chooseCustomerFirst"));
    if (quote.lines.length === 0) return toast.error(t("quoteNeedsLines"));
    const wrong = problem(quote, totals);
    if (wrong) return toast.error(wrong);
    // The other options: whatever was on screen is checked too; a price still missing only stops the main one.
    for (const x of items) {
      if (x.id === activeId) continue;
      const gap = hasPriceGap(x.quote);
      if (gap && x.id !== mainId) continue;
      const w = gap || seen.includes(x.id) ? problem(x.quote, quoteTotals(x.quote)) : null;
      if (w) return toast.error(`${names[x.id]}: ${w}`);
    }
    // A new size or type after the drawings were confirmed means they must be confirmed again (0062).
    if (sizeUnconfirms && order?.quote && sizeKey(quote) !== sizeKey(order.quote) && !(await confirmDialog(tq("sizeChangeUnconfirms")))) return;
    // The order carries the main option's figures.
    const main = quoteTotals(items.find((x) => x.id === mainId)!.quote);
    const fields = { customerId, date, notes, quote: packOptions(items, mainId), total: main.grandTotal, totalArea: main.area, itemCount: main.count };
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
  if (!ready || (orderId && !order)) {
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

  const mixOpt: Opt = { value: MIX, label: tq("mix") };
  const profileOpts = opts(profilesOf(cfg));
  const listOpts = (p: string): Opt[] => listsFor(cfg, p).map((l) => ({ value: l.id, label: l.name }));
  const colorOpts = (pl: PriceList | undefined) => opts(pl?.profileColors.map((c) => c.name) ?? []);
  const headerList = cfg.priceLists.find((p) => p.id === quote.priceListId) ?? defaultListFor(cfg, quote.profile);
  // The lists the lines use, for the "apply to all" glass colours.
  const usedLists = uniq(quote.lines.map((l) => l.priceListId)).map((id) => listOf(cfg, { priceListId: id, profile: "" }));
  const glassColorOpts = (pl: PriceList | undefined) => opts(pl?.glassColors.map((c) => c.name) ?? []);
  const allGlassColors = opts(uniq(usedLists.flatMap((pl) => pl?.glassColors.map((c) => c.name) ?? [])));
  const glassOpts: Opt[] = [
    { value: "double", label: t("glassDouble") },
    { value: "single", label: t("glassSingle") },
    { value: "panel", label: t("glassPanel") },
  ];
  const meshOpts: Opt[] = MESH_TYPES.map((m) => ({ value: m, label: tq(MESH_KEY[m]) }));
  const turnOpts: Opt[] = TURN_TYPES.map((m) => ({ value: m, label: tq(TURN_KEY[m]) }));
  const handleOpts: Opt[] = HANDLE_TYPES.map((m) => ({ value: m, label: tq(HANDLE_KEY[m]) }));
  /** Handle choice, and how many per window once it is jumbo / super jumbo. */
  const handleField = (l: QuoteLine, i: number, h: string, k?: (e: React.KeyboardEvent) => void) => (
    <div className="flex items-center gap-1">
      <NSelect data-qhandle={i} className={`${cell} ${h} flex-1`} value={l.handle ?? "none"} options={handleOpts} onKeyDown={k} onChange={(v) => patchLine(i, { handle: v as HandleType })} />
      {hasHandle(l.handle) && (
        <input
          data-qhandles={i}
          // Not `cell` (w-full): the count stays narrow so the handle's name shows beside it.
          className={`${h || "h-8"} w-11 shrink-0 rounded-md border border-input bg-field px-1 text-center text-sm focus:bg-card focus:outline-none focus:ring-2 focus:ring-ring`}
          placeholder="1"
          type="number"
          inputMode="numeric"
          min={1}
          title={tq("handlesPerWindow")}
          aria-label={tq("handlesPerWindow")}
          value={l.handleCount || ""}
          onKeyDown={k}
          onChange={(e) => patchLine(i, { handleCount: num(e.target.value) })}
        />
      )}
    </div>
  );
  const fieldLabel = "mb-0.5 block text-[11px] text-muted-foreground";
  /** Under a ticked Georgian: ordinary or a special shape, and for a special one its pieces per window (empty = counted from the drawing). */
  const decorField = (l: QuoteLine, i: number, h: string, k?: (e: React.KeyboardEvent) => void) =>
    l.georgian && (
      <>
        <NSelect
          data-qdecor={i}
          className={`${cell} ${h}`}
          value={l.georgianDecor ? "special" : ""}
          options={[
            { value: "", label: tq("georgianPlain") },
            { value: "special", label: tq("georgianSpecial") },
          ]}
          onKeyDown={k}
          onChange={(v) => patchLine(i, { georgianDecor: v ? true : undefined })}
        />
        {l.georgianDecor && (
          <label className="block min-w-0">
            {isMobile && <span className={fieldLabel}>{tq("decorPieces")}</span>}
            <input
              data-qdecor-count={i}
              className={`${cell} ${h} text-center ${decorEmpty(l) ? "border-destructive ring-1 ring-destructive" : ""}`}
              type="number"
              inputMode="numeric"
              min={1}
              placeholder={l.decorTyped ? "" : String(l.decorCount ?? 0)}
              title={tq("decorPerWindow")}
              aria-label={tq("decorPerWindow")}
              value={l.decorTyped ? l.decorCount || "" : ""}
              onKeyDown={k}
              onChange={(e) => {
                const v = Math.round(num(e.target.value));
                patchLine(i, v > 0 ? { decorCount: v, decorTyped: true } : { decorTyped: undefined });
              }}
            />
          </label>
        )}
      </>
    );
  /** The notes carry the special shape's name to the drawings: asked for while they are empty. */
  const nameMissing = (l: QuoteLine) => !!l.georgianDecor && !l.notes?.trim();
  const decorWarning = (l: QuoteLine, i: number) =>
    decorEmpty(l) && (
      <p data-qdecor-none={i} className="mt-1 text-xs text-destructive">
        {tq("decorNone")}
      </p>
    );
  /**
   * The line's m²: shown, or on a sash-in-sash line of a quotation without a price
   * list, while no m² factor is set, typed by hand (for all its windows; empty = width × height again).
   */
  const areaField = (l: QuoteLine, i: number, h: string, k?: (e: React.KeyboardEvent) => void) =>
    manual && areaByHand(cfg, l.type) ? (
      <AreaInput
        data-qarea={i}
        className={`${cell} ${h} inline-block w-20 text-foreground`}
        title={tq("areaByHand")}
        aria-label={tq("areaByHand")}
        area={l.areaOverride ? lineArea(l) : 0}
        placeholder={fmtArea(lineArea({ ...l, areaOverride: undefined }))}
        onKeyDown={k}
        onArea={(v) => patchLine(i, { areaOverride: v > 0 && l.count > 0 ? v / l.count : undefined })}
      />
    ) : (
      fmtArea(lineArea(l))
    );
  /** Under a line's total: what it adds as separate items (plissé, مفصلي قلاب, handles). */
  const extrasNote = (l: QuoteLine, i: number) =>
    lineExtras(l) > 0 && (
      <div data-qextras={i} className="text-[11px] font-normal text-amber-700">
        {tq("lineExtras")} {fmtMoney(lineExtras(l))}
      </div>
    );
  const typeOpts = opts(cfg.types);
  /** On a line, the type may be left empty: blackout sold on its own. */
  const lineTypeOpts: Opt[] = [...typeOpts, { value: "", label: `— ${tq("noWindowType")}` }];
  const typeForgotten = (l: QuoteLine) => cfg.types.length > 0 && !l.type && !isLoose(l);
  /** Price per m² of blackout sold on its own: typed without a price list, else the list's. */
  const loosePrice = (l: QuoteLine, i: number, h: string, k?: (e: React.KeyboardEvent) => void) =>
    manual ? (
      <input
        data-qloose-price={i}
        className={`${cell} ${h} ${(l.plisseM2Price ?? 0) > 0 ? "" : "border-destructive ring-1 ring-destructive"}`}
        type="number"
        inputMode="decimal"
        min={0}
        value={l.plisseM2Price || ""}
        onKeyDown={k}
        onChange={(e) => patchLine(i, { plisseM2Price: num(e.target.value) })}
      />
    ) : (
      <span data-qloose-price={i} className={`tabular-nums ${(l.plisseM2Price ?? 0) > 0 ? "" : "text-destructive"}`}>
        {fmtMoney(l.plisseM2Price ?? 0)}
      </span>
    );
  const all = tq("applyToAll");
  const th = "p-1 text-start align-bottom font-medium";
  const COLS = 16;
  const manualOpt: Opt = { value: MANUAL, label: tq("manual") };

  /** Lines are ruled: every second one (counted within its group) has a light shade. */
  const stripe = (n: number) => (n % 2 ? "bg-muted" : "bg-card");
  const row = (l: QuoteLine, i: number, n = i) => {
    const noSash = manual ? "" : unpricedKey(cfg, l);
    const changed = !manual && Math.abs(l.price - l.listPrice) > 0.004;
    const minP = minPriceFor(cfg, l.listPrice);
    const tooLow = !isPartner && !manual && l.price < minP - 0.004;
    const k = onKey(i);
    const loose = isLoose(l);
    const dash = <span className="block text-center text-muted-foreground">—</span>;
    return (
      <tr key={i} className={`border-t border-border transition-colors hover:bg-primary/10 ${stripe(n)}`} data-stripe={n % 2 ? "shade" : "plain"}>
        <td className="p-1 font-medium">
          <div className="flex flex-col items-center gap-0.5">
            <span>{l.poz || "—"}</span>
            {!loose && <WindowThumb line={l} size={28} onClick={() => openShape(i)} />}
          </div>
        </td>
        <td className="p-1 align-top">
          <input data-qrow={i} className={cell} value={l.location} onKeyDown={k} onChange={(e) => patchLine(i, { location: e.target.value })} />
          <input
            data-qnotes={i}
            className={`${cell} mt-1 h-7 text-xs ${nameMissing(l) ? "border-amber-500 ring-1 ring-amber-500" : ""}`}
            placeholder={tq(l.georgianDecor ? "decorName" : "lineNotes")}
            value={l.notes ?? ""}
            onKeyDown={k}
            onChange={(e) => patchLine(i, { notes: e.target.value || undefined })}
          />
          {decorWarning(l, i)}
        </td>
        <td className="p-1"><SizeInput className={cell} mm={l.width} metres={metres} onKeyDown={k} onMm={(n) => patchLine(i, { width: n })} /></td>
        <td className="p-1"><SizeInput className={cell} mm={l.height} metres={metres} onKeyDown={k} onMm={(n) => patchLine(i, { height: n })} /></td>
        <td className="p-1"><NSelect data-qtype={i} className={`${cell} ${typeForgotten(l) ? "border-destructive ring-1 ring-destructive" : ""}`} title={typeForgotten(l) ? tq("typeMissing") : undefined} value={l.type} options={lineTypeOpts} onKeyDown={k} onChange={(v) => patchLine(i, { type: v })} /></td>
        <td className="p-1">{loose ? dash : <NSelect value={l.glass} options={glassOpts} onKeyDown={k} onChange={(v) => patchLine(i, { glass: v as QuoteLine["glass"] })} />}</td>
        <td className="p-1">
          {loose || l.glass === "panel" ? (
            <span data-qpanel={i} className="block text-center text-muted-foreground">—</span>
          ) : (
            <NSelect value={l.glassColor} options={glassColorOpts(listOf(cfg, l))} onKeyDown={k} onChange={(v) => patchLine(i, { glassColor: v })} />
          )}
        </td>
        <td className="p-1 text-center">
          {!loose && l.glass === "double" ? (
            <>
              <input type="checkbox" className="h-4 w-4 accent-[color:var(--brand-gold)]" checked={l.georgian} onKeyDown={k} onChange={(e) => patchLine(i, { georgian: e.target.checked })} />
              {l.georgian && <div className="mt-1 w-20 space-y-1">{decorField(l, i, "h-7 text-xs", k)}</div>}
            </>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </td>
        <td className="p-1"><NSelect data-qmesh={i} value={l.mesh} options={meshOpts} onKeyDown={k} onChange={(v) => patchLine(i, { mesh: v as MeshType })} /></td>
        <td className="p-1">{loose ? dash : <NSelect data-qturn={i} value={l.turn ?? "none"} options={turnOpts} onKeyDown={k} onChange={(v) => patchLine(i, { turn: v as TurnType })} />}</td>
        <td className="p-1">{loose ? dash : handleField(l, i, "", k)}</td>
        <td className="p-1"><input className={cell} type="number" inputMode="decimal" min={1} value={l.count || ""} onKeyDown={k} onChange={(e) => patchLine(i, { count: num(e.target.value) })} /></td>
        <td className="p-1 tabular-nums text-muted-foreground">{areaField(l, i, "", k)}</td>
        <td className="p-1">
          {loose ? loosePrice(l, i, "", k) : <div className="flex items-center gap-1">
            <input
              data-qprice={i}
              className={`${cell} ${tooLow || noSash ? "border-destructive ring-1 ring-destructive" : ""}`}
              type="number" inputMode="decimal"
              min={0}
              value={l.price || ""}
              title={noSash ? tq(noSash) : manual ? tq("manual") : `${t("listPrice")}: ${fmtMoney(l.listPrice)}${isPartner ? "" : ` · ${t("minPrice")}: ${fmtMoney(minP)}`}`}
              onKeyDown={k}
              onChange={(e) => patchLine(i, { price: num(e.target.value) })}
            />
            {noSash ? (
              <TriangleAlert data-qsash-unpriced={i} className="h-4 w-4 shrink-0 text-destructive" aria-label={tq(noSash)} />
            ) : (
              changed && <TriangleAlert className="h-4 w-4 shrink-0 text-amber-600" aria-label={t("priceChanged")} />
            )}
          </div>}
        </td>
        <td data-qtotal={i} className="p-1 text-end font-semibold tabular-nums">
          {loose ? "—" : fmtMoney(lineTotal(l))}
          {lineTurns(l) > 0 && (
            <div data-qturns={i} className="text-[11px] font-normal text-muted-foreground">
              {tq("turnsTotal")} {fmtMoney(lineTurns(l))}
            </div>
          )}
          {extrasNote(l, i)}
        </td>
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
  };

  // ---- phones: one card per line instead of a wide table ----
  const card = (l: QuoteLine, i: number, n = i) => {
    const noSash = manual ? "" : unpricedKey(cfg, l);
    const changed = !manual && Math.abs(l.price - l.listPrice) > 0.004;
    const minP = minPriceFor(cfg, l.listPrice);
    const tooLow = !isPartner && !manual && l.price < minP - 0.004;
    const num3 = (key: "width" | "height" | "count", label: string) => (
      <label className="min-w-0">
        <span className={fieldLabel}>{label}</span>
        {key !== "count" ? (
          <SizeInput className={`${cell} h-10 text-base`} mm={l[key]} metres={metres} onMm={(n) => patchLine(i, { [key]: n })} />
        ) : (
        <input
          className={`${cell} h-10 text-base`}
          type="number"
          inputMode="numeric"
          step={1}
          min={key === "count" ? 1 : 0}
          value={l[key] || ""}
          onChange={(e) => patchLine(i, { [key]: num(e.target.value) })}
        />
        )}
      </label>
    );
    const loose = isLoose(l);
    return (
      <div key={i} className={`rounded-lg border border-border p-3 space-y-2 ${stripe(n)}`} data-stripe={n % 2 ? "shade" : "plain"}>
        <div className="flex items-center gap-2">
          <span className="w-6 shrink-0 text-center font-semibold">{l.poz || "—"}</span>
          {!loose && <WindowThumb line={l} size={30} onClick={() => openShape(i)} />}
          <input
            data-qrow={i}
            className={`${cell} h-10 text-base`}
            placeholder={t("location")}
            value={l.location}
            onChange={(e) => patchLine(i, { location: e.target.value })}
          />
          <Button type="button" size="icon" variant="ghost" className="h-10 w-10 shrink-0" onClick={() => copyLine(i)} aria-label={t("copyLine")}>
            <Copy className="h-4 w-4" />
          </Button>
          <Button type="button" size="icon" variant="ghost" className="h-10 w-10 shrink-0" onClick={() => removeLine(i)} aria-label={t("delete")}>
            <Trash2 className="h-4 w-4 text-destructive" />
          </Button>
        </div>
        <input
          data-qnotes={i}
          className={`${cell} h-9 ${nameMissing(l) ? "border-amber-500 ring-1 ring-amber-500" : ""}`}
          placeholder={tq(l.georgianDecor ? "decorName" : "lineNotes")}
          value={l.notes ?? ""}
          onChange={(e) => patchLine(i, { notes: e.target.value || undefined })}
        />
        <div className="grid grid-cols-3 gap-2">
          {num3("width", widthLabel)}
          {num3("height", heightLabel)}
          {num3("count", t("count"))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="min-w-0">
            <span className={fieldLabel}>{t("windowType")}</span>
            <NSelect data-qtype={i} className={`${cell} h-10 ${typeForgotten(l) ? "border-destructive ring-1 ring-destructive" : ""}`} value={l.type} options={lineTypeOpts} onChange={(v) => patchLine(i, { type: v })} />
          </label>
          {!loose && <label className="min-w-0">
            <span className={fieldLabel}>{t("glass")}</span>
            <NSelect className={`${cell} h-10`} value={l.glass} options={glassOpts} onChange={(v) => patchLine(i, { glass: v as QuoteLine["glass"] })} />
          </label>}
          {!loose && <label className="min-w-0">
            <span className={fieldLabel}>{t("glassColor")}</span>
            {l.glass === "panel" ? (
              <span data-qpanel={i} className={`${cell} flex h-10 items-center text-muted-foreground`}>—</span>
            ) : (
              <NSelect className={`${cell} h-10`} value={l.glassColor} options={glassColorOpts(listOf(cfg, l))} onChange={(v) => patchLine(i, { glassColor: v })} />
            )}
          </label>}
          <label className="min-w-0">
            <span className={fieldLabel}>{t("mesh")}</span>
            <NSelect data-qmesh={i} className={`${cell} h-10`} value={l.mesh} options={meshOpts} onChange={(v) => patchLine(i, { mesh: v as MeshType })} />
          </label>
          {!loose && <label className="min-w-0">
            <span className={fieldLabel}>{tq("turn")}</span>
            <NSelect data-qturn={i} className={`${cell} h-10`} value={l.turn ?? "none"} options={turnOpts} onChange={(v) => patchLine(i, { turn: v as TurnType })} />
          </label>}
          {!loose && <div className="min-w-0">
            <span className={fieldLabel}>{tq("handle")}</span>
            {handleField(l, i, "h-10")}
          </div>}
        </div>
        {typeForgotten(l) && <p data-qtype-missing={i} className="text-xs text-destructive">{tq("typeMissing")}</p>}
        {noSash && (
          <p data-qsash-unpriced={i} className="text-xs text-destructive">
            {tq(noSash)}
          </p>
        )}
        {!loose && l.glass === "double" && (
          <div className="grid grid-cols-3 items-end gap-2">
            <label className={`flex items-center gap-2 text-sm ${l.georgian ? "h-10" : ""}`}>
              <input type="checkbox" className="h-5 w-5 accent-[color:var(--brand-gold)]" checked={l.georgian} onChange={(e) => patchLine(i, { georgian: e.target.checked })} />
              {t("georgian")}
            </label>
            {decorField(l, i, "h-10")}
          </div>
        )}
        {decorWarning(l, i)}
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1">
            <span className={fieldLabel}>
              {t("pricePerM2")}
              {!manual && !loose && ` · ${t("listPrice")} ${fmtMoney(l.listPrice)}`}
            </span>
            {loose ? loosePrice(l, i, "h-10 text-base") : <div className="flex items-center gap-1">
              <input
                data-qprice={i}
                className={`${cell} h-10 text-base ${tooLow || noSash ? "border-destructive ring-1 ring-destructive" : ""}`}
                type="number"
                inputMode="decimal"
                min={0}
                value={l.price || ""}
                onChange={(e) => patchLine(i, { price: num(e.target.value) })}
              />
              {changed && <TriangleAlert className="h-4 w-4 shrink-0 text-amber-600" aria-label={t("priceChanged")} />}
            </div>}
          </label>
          <div className="pb-2 text-end">
            <div className="text-[11px] text-muted-foreground">{areaField(l, i, "h-8 w-20")} {t("sqm")}</div>
            <div data-qtotal={i} className="font-semibold tabular-nums">{loose ? "—" : fmtMoney(lineTotal(l))}</div>
            {lineTurns(l) > 0 && (
              <div data-qturns={i} className="text-[11px] text-muted-foreground">
                {tq("turnsTotal")} {fmtMoney(lineTurns(l))}
              </div>
            )}
            {extrasNote(l, i)}
          </div>
        </div>
      </div>
    );
  };

  /** On phones, the group header is a band above its cards. */
  const groupBand = (g: number, first: QuoteLine) => {
    const pl = listOf(cfg, first);
    return (
      <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/70 p-2 text-xs font-semibold">
        {mixP && (
          <>
            <label className="min-w-0">
              <span className={fieldLabel}>{t("profile")}</span>
              <NSelect className={`${cell} h-9`} value={first.profile} options={profileOpts} onChange={(v) => setGroupProfile(g, v)} />
            </label>
            {!manual && (
              <label className="min-w-0">
                <span className={fieldLabel}>{tq("priceList")}</span>
                <NSelect className={`${cell} h-9`} value={first.priceListId} options={listOpts(first.profile)} onChange={(v) => setGroupList(g, v)} />
              </label>
            )}
          </>
        )}
        <label className="min-w-0">
          <span className={fieldLabel}>{t("profileColor")}</span>
          <NSelect className={`${cell} h-9`} value={first.profileColor} options={colorOpts(pl)} onChange={(v) => patchEach(g, () => ({ profileColor: v }))} />
        </label>
      </div>
    );
  };

  const addCardButton = (g: number) => (
    <Button type="button" variant="outline" className="h-11 w-full" onClick={() => addLine(g)}>
      <Plus className="h-4 w-4 me-1" /> {t("addLine")}
    </Button>
  );

  const mobileLines = (
    <div className="card-surface space-y-3 p-3">
      {grouped ? (
        <>
          {groups.map((g) => (
            <div key={g.group} className="space-y-2">
              {groupBand(g.group, quote.lines[g.idx[0]])}
              {g.idx.map((i, n) => card(quote.lines[i], i, n))}
              {addCardButton(g.group)}
            </div>
          ))}
          <Button type="button" variant="secondary" className="h-11 w-full" onClick={addGroup}>
            <Layers className="h-4 w-4 me-1" /> {tq("newGroup")}
          </Button>
        </>
      ) : (
        <>
          {quote.lines.map((l, i) => card(l, i))}
          {addCardButton(quote.lines[quote.lines.length - 1]?.group ?? 0)}
        </>
      )}
      <div className="flex justify-between border-t border-border pt-2 text-sm font-semibold">
        <span>{totals.count} · {fmtArea(totals.area)} {t("sqm")}</span>
        <span className="tabular-nums">{fmtMoney(totals.linesTotal)}</span>
      </div>
    </div>
  );

  /** The row above a group (mix): its profile, colour and price list. */
  const groupRow = (g: number, first: QuoteLine) => {
    const pl = listOf(cfg, first);
    return (
      <tr className="border-t-2 border-border bg-muted/60">
        <td colSpan={COLS} className="px-2 py-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <Layers className="h-4 w-4 text-muted-foreground" />
            {mixP && (
              <>
                <span>{t("profile")}</span>
                <NSelect className={small} value={first.profile} options={profileOpts} onChange={(v) => setGroupProfile(g, v)} />
                {!manual && (
                  <>
                    <span>{tq("priceList")}</span>
                    <NSelect className={small} value={first.priceListId} options={listOpts(first.profile)} onChange={(v) => setGroupList(g, v)} />
                  </>
                )}
              </>
            )}
            <span>{t("profileColor")}</span>
            <NSelect className={small} value={first.profileColor} options={colorOpts(pl)} onChange={(v) => patchEach(g, () => ({ profileColor: v }))} />
          </div>
        </td>
      </tr>
    );
  };

  const addRow = (g: number) => (
    <tr>
      <td />
      <td colSpan={COLS - 1} className="p-1">
        <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => addLine(g)}>
          <Plus className="h-3.5 w-3.5 me-1" /> {t("addLine")}
        </Button>
      </td>
    </tr>
  );

  return (
    <div className={isMobile ? "pb-24" : ""}>
      <WindowShapeDialog
        line={shapeIdx !== null ? (quote.lines[shapeIdx] ?? null) : null}
        open={shapeIdx !== null}
        onClose={() => setShapeIdx(null)}
        onSave={(shape) => {
          if (shapeIdx !== null) patchLine(shapeIdx, { shape });
          setShapeIdx(null);
        }}
      />
      <PageHeader
        title={order ? `${t("edit")} · ${order.number}` : t("newQuotation")}
        action={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => back()}>
              <BackIcon className={`h-4 w-4 me-1 ${lang === "ar" ? "" : "rotate-180"}`} /> {t(dirty ? "cancel" : "back")}
            </Button>
            <Button onClick={save} disabled={saving || !ready || noLists}>{t("save")}</Button>
          </div>
        }
      />
      {noLists && (
        <div className="mb-4 card-surface p-3 border-warning/40 bg-warning/10 flex flex-wrap items-center gap-2 text-sm" data-no-price-lists>
          <TriangleAlert className="h-4 w-4 text-warning" />
          {tq("noPriceLists")}
          {isPartner && (
            <Link to="/price-lists" className="underline font-medium">
              {tq("openPriceLists")}
            </Link>
          )}
        </div>
      )}

      <OptionBar
        items={items}
        names={names}
        activeId={activeId}
        mainId={mainId}
        canCopy={!noLists}
        onShow={(id) => id !== activeId && show(id)}
        onCopy={() => (quote.lines.some((l) => l.width > 0 && l.height > 0) ? setCopying(true) : toast.error(t("quoteNeedsLines")))}
        onMain={() => setMainId(activeId)}
        onRemove={() => void removeOption()}
      />
      {copying && <OptionCopyDialog cfg={cfg} quote={quote} name={names[activeId]} capped={!isPartner} onClose={() => setCopying(false)} onCopy={addOption} />}

      <div className="card-surface mb-4 grid grid-cols-2 gap-3 p-3 sm:p-4 lg:grid-cols-4">
        {/* Two even rows: who (customer, referrer, dates), then how it is priced. */}
        <div className="col-span-2 lg:col-span-1">
          <Label>{t("customer")}</Label>
          <CustomerPicker
            customers={customers}
            value={customerId}
            onChange={setCustomerId}
            placeholder={t("chooseCustomerFirst")}
            searchLabel={tq("searchCustomer")}
            emptyLabel={tq("noCustomer")}
            allowAdd
          />
        </div>
        <div className="col-span-2 lg:col-span-1">
          {selectedCustomer ? (
            <div data-quote-referrer>
              <ReferrerPicker
                value={selectedCustomer.referrerId ?? null}
                onChange={async (referrerId) => {
                  try {
                    await setCustomerReferrer(selectedCustomer.id, referrerId);
                  } catch (e) {
                    toast.error((e as Error).message);
                  }
                }}
              />
            </div>
          ) : (
            <div>
              <Label>{t("referredBy")}</Label>
              <select disabled className="mt-1 block h-9 w-full rounded-md border border-input bg-muted/40 px-2 text-sm text-muted-foreground">
                <option>{t("chooseCustomerFirst")}</option>
              </select>
            </div>
          )}
        </div>
        <div>
          <Label>{t("date")}</Label>
          <DateField mobile={isMobile} value={date} onChange={setDate} />
        </div>
        <div>
          <Label>{t("validUntil")}</Label>
          <DateField mobile={isMobile} value={quote.validUntil} onChange={(v) => setQuote({ ...quote, validUntil: v })} />
        </div>
        <div>
          <Label>{t("profile")}</Label>
          <NSelect className={field} value={quote.profile} options={[...profileOpts, mixOpt]} onChange={setHeaderProfile} />
        </div>
        <div>
          <Label>{t("profileColor")}</Label>
          {mixP ? (
            <NSelect className={field} value={MIX} options={[mixOpt]} onChange={() => {}} disabled />
          ) : (
            <NSelect className={field} value={quote.profileColor} options={[...colorOpts(headerList), mixOpt]} onChange={setHeaderColor} />
          )}
        </div>
        <div>
          <Label>{tq("priceList")}</Label>
          {mixP ? (
            <NSelect className={field} value={manual ? MANUAL : MIX} options={[{ value: MIX, label: tq("byGroup") }, manualOpt]} onChange={setHeaderList} />
          ) : (
            <NSelect className={field} value={manual ? MANUAL : quote.priceListId} options={[...listOpts(quote.profile), manualOpt]} onChange={setHeaderList} />
          )}
        </div>
        <div>
          <Label>{tq("discount")}</Label>
          <div className="flex gap-1">
            <Input
              type="number" inputMode="decimal"
              min={0}
              value={quote.discount || ""}
              onChange={(e) => setQuote({ ...quote, discount: num(e.target.value) })}
            />
            <NSelect
              className="h-10 w-20 shrink-0 rounded-md border border-input bg-field focus:bg-card px-2 text-sm"
              value={quote.discountType ?? "pct"}
              options={[
                { value: "pct", label: "%" },
                { value: "amount", label: lang === "ar" ? "ج.م" : "EGP" },
              ]}
              onChange={(v) => setQuote({ ...quote, discountType: v as "pct" | "amount" })}
            />
          </div>
        </div>
      </div>

      {canUseAi(profile) && (
        <div className="mb-2 flex justify-end">
          <Button type="button" variant="outline" size="sm" onClick={() => setAiOpen(true)} disabled={!ready}>
            <Sparkles className="h-4 w-4 me-1 text-primary" /> {tq("aiButton")}
          </Button>
        </div>
      )}
      <QuoteAiImport
        open={aiOpen}
        onOpenChange={setAiOpen}
        cfg={cfg}
        groups={aiGroups}
        defaultGroup={quote.lines[quote.lines.length - 1]?.group ?? 0}
        customers={orderId ? undefined : customers}
        customerChosen={!!customerId}
        onAdd={addFromAi}
      />

      {isMobile ? mobileLines : (
      <div className="card-surface overflow-x-auto p-3">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className={`${th} w-7`}>{t("poz")}</th>
              <th className={`${th} min-w-[120px]`}>{t("location")}</th>
              <th className={`${th} w-[72px]`}>{widthLabel}</th>
              <th className={`${th} w-[72px]`}>{heightLabel}</th>
              <th className={`${th} w-32`}><ApplyAll label={t("windowType")} options={typeOpts} allLabel={all} onApply={(v) => applyAll({ type: v })} /></th>
              <th className={`${th} w-24`}><ApplyAll label={t("glass")} options={glassOpts} allLabel={all} onApply={(v) => applyAll({ glass: v as QuoteLine["glass"] })} /></th>
              <th className={`${th} w-32`}><ApplyAll label={t("glassColor")} options={allGlassColors} allLabel={all} onApply={(v) => applyAll({ glassColor: v })} /></th>
              <th className={`${th} w-12 text-center`}>{t("georgian")}</th>
              <th className={`${th} w-24`}><ApplyAll label={t("mesh")} options={meshOpts} allLabel={all} onApply={(v) => applyAll({ mesh: v as MeshType })} /></th>
              <th className={`${th} w-20`}><ApplyAll label={tq("turn")} options={turnOpts} allLabel={all} onApply={(v) => applyAll({ turn: v as TurnType })} /></th>
              <th className={`${th} w-44`}><ApplyAll label={tq("handle")} options={handleOpts} allLabel={all} onApply={(v) => applyAll({ handle: v as HandleType })} /></th>
              <th className={`${th} w-14`}>{t("count")}</th>
              <th className={`${th} w-14`}>{t("area")}</th>
              <th className={`${th} w-28`}>{t("pricePerM2")}</th>
              <th className={`${th} w-32 text-end`}>{t("lineTotal")}</th>
              <th className={`${th} w-16`} />
            </tr>
          </thead>
          <tbody>
            {grouped
              ? groups.map((g) => (
                  <Fragment key={g.group}>
                    {groupRow(g.group, quote.lines[g.idx[0]])}
                    {g.idx.map((i, n) => row(quote.lines[i], i, n))}
                    {addRow(g.group)}
                  </Fragment>
                ))
              : quote.lines.map((l, i) => row(l, i))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border font-semibold">
              <td colSpan={11} className="p-1">
                {grouped ? (
                  <Button type="button" variant="outline" size="sm" onClick={addGroup}>
                    <Layers className="h-4 w-4 me-1" /> {tq("newGroup")}
                  </Button>
                ) : (
                  <Button type="button" variant="outline" size="sm" onClick={() => addLine(quote.lines[quote.lines.length - 1]?.group ?? 0)}>
                    <Plus className="h-4 w-4 me-1" /> {t("addLine")}
                  </Button>
                )}
              </td>
              <td className="p-1 tabular-nums">{totals.count}</td>
              <td className="p-1 tabular-nums">{fmtArea(totals.area)}</td>
              <td />
              <td className="p-1 text-end tabular-nums">{fmtMoney(totals.linesTotal)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
        <p className="mt-2 text-xs text-muted-foreground">{tq("keysHint")}</p>
      </div>
      )}

      {totals.extras.length > 0 && (
        <div className="card-surface mt-4 overflow-x-auto p-4" data-quote-extras>
          <h3 className="mb-2 text-sm font-semibold text-amber-700">{tq("extrasTitle")}</h3>
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="p-1 text-start">{tq("extraItem")}</th>
                <th className="p-1 text-start">{tq("extraOn")}</th>
                <th className="p-1 text-start">{tq("extraQty")}</th>
                <th className="p-1 text-start">{tq("extraUnit")}</th>
                <th className="p-1 text-start">{tq("extraUnitPrice")}</th>
                <th className="p-1 text-end">{t("total")}</th>
              </tr>
            </thead>
            <tbody>
              {/* Blackout sold on its own is a line above: its size and price are changed there. */}
              {totals.extras.map((x, n) => (
                <tr key={x.item !== undefined ? `item-${x.item}` : `${x.kind}-${x.unitPrice}`} className="border-t border-border" data-quote-extra={x.kind}>
                  <td className="p-1">{tq(EXTRA_KEY[x.kind])}</td>
                  <td className="p-1 tabular-nums">{x.loose ? [x.loose.location, looseText(tq("looseSize"), x.loose)].filter(Boolean).join(" — ") : x.item !== undefined ? "—" : `${t("poz")} ${x.pozs.join("، ")}`}</td>
                  <td className="p-1 tabular-nums">
                    {x.item !== undefined && !x.loose ? (
                      <input
                        data-qitem-qty={x.item}
                        className={`${cell} w-20`}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        value={x.qty || ""}
                        onChange={(e) => patchItem(x.item!, { qty: num(e.target.value) })}
                      />
                    ) : x.unit === "m2" ? (
                      fmtArea(x.qty)
                    ) : (
                      x.qty
                    )}
                  </td>
                  <td className="p-1">{tq(x.unit === "m2" ? "unitM2" : "unitPiece")}</td>
                  <td className="p-1">
                    {x.item !== undefined && !x.loose ? (
                      // An item no window carries: its own price, typed or read from the message.
                      <input
                        data-qitem-price={x.item}
                        className={`${cell} w-28 ${x.unitPrice > 0 ? "" : "border-destructive ring-1 ring-destructive"}`}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        value={x.unitPrice || ""}
                        onChange={(e) => patchItem(x.item!, { unitPrice: num(e.target.value) })}
                      />
                    ) : manual && !x.loose ? (
                      // No price list: the price is typed here and goes on every line of this row.
                      <input
                        data-qextra-price={n}
                        className={`${cell} w-28 ${x.unitPrice > 0 ? "" : "border-destructive ring-1 ring-destructive"}`}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        value={x.unitPrice || ""}
                        onChange={(e) => {
                          const v = num(e.target.value);
                          const key = extraPriceKey(x.kind);
                          setQuote((q) => ({ ...q, lines: q.lines.map((l) => (inExtraRow(l, x) ? { ...l, [key]: v } : l)) }));
                        }}
                      />
                    ) : (
                      <span className={`tabular-nums ${x.unitPrice > 0 ? "" : "text-destructive"}`}>{fmtMoney(x.unitPrice)}</span>
                    )}
                  </td>
                  <td className="p-1 text-end font-semibold tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      {fmtMoney(x.total)}
                      {x.item !== undefined && !x.loose && (
                        <button
                          type="button"
                          data-qitem-remove={x.item}
                          aria-label={tq("extraItemRemove")}
                          className="rounded p-0.5 text-destructive hover:bg-destructive/10"
                          onClick={() => removeItem(x.item!)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-border font-semibold">
                <td colSpan={5} className="p-1">{tq("extrasTotal")}</td>
                <td className="p-1 text-end tabular-nums">{fmtMoney(totals.extrasTotal)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1fr_auto]">
        <div className="card-surface space-y-3 p-4">
          <div>
            <Label>{t("transportInstall")}</Label>
            <Input type="number" inputMode="decimal" min={0} value={quote.transport || ""} onChange={(e) => setQuote({ ...quote, transport: num(e.target.value) })} />
          </div>
          <div>
            <Label>{t("paymentSplit")}</Label>
            <div className="grid grid-cols-3 gap-2">
              {[t("payAdvance"), t("payBeforeInstall"), t("payAfterInstall")].map((label, idx) => (
                <div key={idx}>
                  <span className="text-xs text-muted-foreground">{label} %</span>
                  <Input
                    type="number" inputMode="decimal"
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
          <div className="flex justify-between gap-6"><span>{t("totalArea")}</span><b className="tabular-nums">{fmtArea(totals.area)} {t("sqm")}</b></div>
          <div className="flex justify-between gap-6"><span>{t("count")}</span><b className="tabular-nums">{totals.count}</b></div>
          <div className="flex justify-between gap-6"><span>{totals.extrasTotal > 0 ? tq("windowsTotal") : t("unitsTotal")}</span><b className="tabular-nums">{fmtMoney(totals.linesTotal)}</b></div>
          {totals.extrasTotal > 0 && (
            <div className="flex justify-between gap-6 text-amber-700"><span>{tq("extrasShort")}</span><b className="tabular-nums">{fmtMoney(totals.extrasTotal)}</b></div>
          )}
          {totals.discount > 0 && (
            <div className="flex justify-between gap-6 text-destructive">
              <span>{tq("discount")}{quote.discountType !== "amount" ? ` ${quote.discount}%` : ""}</span>
              <b className="tabular-nums">− {fmtMoney(totals.discount)}</b>
            </div>
          )}
          <div className="flex justify-between gap-6"><span>{t("transportInstall")}</span><b className="tabular-nums">{fmtMoney(quote.transport || 0)}</b></div>
          <div className="flex justify-between gap-6 border-t border-border pt-2 text-lg">
            <span>{t("grandTotal")}</span><b className="tabular-nums">{fmtMoney(totals.grandTotal)}</b>
          </div>
          <Button className="mt-3 w-full" onClick={save} disabled={saving || !ready || noLists}>{t("save")}</Button>
        </div>
      </div>
      {isMobile && (
        // Phones: the total and Save stay in reach while scrolling the lines.
        <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t border-border bg-card/95 px-4 py-3 backdrop-blur">
          <div>
            <div className="text-[11px] text-muted-foreground">{t("grandTotal")}</div>
            <div className="text-lg font-bold tabular-nums">{fmtMoney(totals.grandTotal)}</div>
          </div>
          <Button className="h-11 px-8" onClick={save} disabled={saving || !ready || noLists}>{t("save")}</Button>
        </div>
      )}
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
