import type { CompanyInfo, GlassOption, HandleType, MeshExtra, MeshType, PriceList, ProfileOption, Quote, QuoteConfig, QuoteExtraItem, QuoteLine, TurnType } from "./types";
import { georgianCrossings, withInnerRule } from "./window-shape";

/**
 * Quotation maths (0034). PURE — the builder, the print-out and the order
 * totals all read from here, so the three can never disagree.
 *
 *   price per m² = profile colour (its sash-in-sash price for ضلفة داخل ضلفة,
 *                  unless the settings have an m² factor for it: then the
 *                  normal price, and the line's m² × the factor)
 *                  + glass colour (its single or double price),
 *                    or for a panel the profile colour's panel price
 *                  + (double glass: georgian)
 *   دوران        = fixed / moving price per window, × count (not per m²)
 *                  — all from the line's price list (one per profile, 0035)
 *   line total   = price per m² × width × height × count + دوران × count   (mm)
 *   extras       = plissé, blackout and مفصلي قلاب (per m² of the window) and
 *                  jumbo / super jumbo handles and Georgian decor (per piece):
 *                  separate items under the windows, so the price per m² does
 *                  not carry them. Lines
 *                  priced before that (no plisseM2Price / tiltTurnM2Price)
 *                  keep theirs inside the price. Blackout sold on its own, with
 *                  no window, is one of these too (isLoose).
 *   grand total  = Σ lines + Σ extras − discount + transport
 */

/** A header choice meaning "the lines differ": they are shown in groups. */
export const MIX = "*";

export const MESH_TYPES: MeshType[] = ["none", "fixed", "sliding", "plisse", "plisse2", "plisseBlackout", "blackout"];
export const TURN_TYPES: TurnType[] = ["none", "fixed", "moving"];
export const HANDLE_TYPES: HandleType[] = ["none", "jumbo", "superJumbo"];

export const DEFAULT_QUOTE_CONFIG: QuoteConfig = {
  // No prices in the code: price lists live only in company_settings
  // (the price lists page). A new company starts with none.
  priceLists: [],
  types: ["جرار", "مفصلي", "قلاب", "ثابت"],
  // The workshop's usual specs when the customer does not say (0036).
  typeDefaults: {
    قلاب: { glass: "single", glassColor: "مصنفر", mesh: "fixed" },
    جرار: { mesh: "sliding" },
    مفصلي: { mesh: "none" },
    ثابت: { mesh: "none" },
  },
  maxDiscountPct: 10,
  validityDays: 3,
  defaultSplit: [70, 20, 10],
  terms: [
    "نظراً لعدم استقرار أسعار القطاعات في الفترة الحالية فإن عرض السعر ساري حتى التاريخ المذكور.",
    "أي تغيير في التوصيف والكمية سيتطلب إعادة التسعير.",
    "في حالة قرر العميل رفض العقد سيتم خصم 20% فقط من الإجمالي.",
    "تقع مسؤولية التشوين على عاتق العميل في حالة وجود الأعمال أعلى من الدور الثالث أو أن المبنى غير مناسب للتشوين.",
    "من حق المكتب الفني الرجوع للعميل لتعديل مواصفات بعض النماذج في حالة عدم صلاحيتها للتنفيذ الفني، وبناءً عليه يتم إعادة التسعير.",
    "مدة التوريد 30 يوم عمل من تاريخ استكمال رفع المقاسات التنفيذية كاملة واستكمال الدفعة المقدمة، وتزيد المدة حسب حجم الأعمال.",
  ].join("\n"),
  notes: [
    "جميع الإكسسوارات المستخدمة من شركة Vorne التركية.",
    "الزجاج سان جوبان فرنسي 6 مم.",
    "السلك فايبر أمريكي إذا كان جرار أو ثابت، وفايبر تركي في حالة وجود بليسيه.",
  ].join("\n"),
};

/** The company's settings with every missing field (not prices) taken from the defaults. */
export function quoteConfig(company: CompanyInfo): QuoteConfig {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = (company.quoteConfig ?? {}) as any;
  const cfg: QuoteConfig = { ...DEFAULT_QUOTE_CONFIG, ...raw };
  if (!raw.typeDefaults || typeof raw.typeDefaults !== "object") cfg.typeDefaults = DEFAULT_QUOTE_CONFIG.typeDefaults;
  if (!Array.isArray(raw.priceLists)) cfg.priceLists = [];
  // Settings saved before price lists (one flat list) become one list for the first profile.
  if (cfg.priceLists.length === 0 && Array.isArray(raw.profileColors) && raw.profileColors.length) {
    cfg.priceLists = [
      {
        id: "main",
        name: "الأساسية",
        profile: raw.profiles?.[0] ?? "",
        isDefault: true,
        profileColors: raw.profileColors,
        glassColors: raw.glassColors ?? [],
        georgianPrice: raw.georgianPrice ?? 0,
        georgianDecorPrice: 0,
        tiltTurnPrice: 0,
        plissePrice: 0,
        plisse2Price: 0,
        plisseBlackoutPrice: 0,
        blackoutPrice: 0,
        jumboPrice: 0,
        superJumboPrice: 0,
        turnFixedPrice: 0,
        turnMovingPrice: 0,
      },
    ];
  }
  // Glass colours saved before single/double prices: the one number is the single price.
  // Lists saved before sash-in-sash / tilt-and-turn / دوران prices: those start at 0.
  cfg.priceLists = cfg.priceLists.map((l) => ({
    ...l,
    profileColors: (l.profileColors ?? []).map(profileOption),
    glassColors: (l.glassColors ?? []).map(glassOption),
    georgianPrice: Number(l.georgianPrice) || 0,
    georgianDecorPrice: Number(l.georgianDecorPrice) || 0,
    tiltTurnPrice: Number(l.tiltTurnPrice) || 0,
    plissePrice: Number(l.plissePrice) || 0,
    plisse2Price: Number(l.plisse2Price) || 0,
    plisseBlackoutPrice: Number(l.plisseBlackoutPrice) || 0,
    blackoutPrice: Number(l.blackoutPrice) || 0,
    jumboPrice: Number(l.jumboPrice) || 0,
    superJumboPrice: Number(l.superJumboPrice) || 0,
    turnFixedPrice: Number(l.turnFixedPrice) || 0,
    turnMovingPrice: Number(l.turnMovingPrice) || 0,
  }));
  return cfg;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const profileOption = (c: any): ProfileOption => ({
  name: String(c?.name ?? ""),
  price: Number(c?.price) || 0,
  sash: Number(c?.sash) || 0,
  panel: Number(c?.panel) || 0,
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const glassOption = (c: any): GlassOption => ({ name: String(c?.name ?? ""), price: Number(c?.price) || 0, double: Number(c?.double) || 0 });

/** Profiles, in the order their first price list appears. */
export const profilesOf = (cfg: QuoteConfig) => [...new Set(cfg.priceLists.map((l) => l.profile))];
export const listsFor = (cfg: QuoteConfig, profile: string) => cfg.priceLists.filter((l) => l.profile === profile);
export const defaultListFor = (cfg: QuoteConfig, profile: string): PriceList | undefined => {
  const lists = listsFor(cfg, profile);
  return lists.find((l) => l.isDefault) ?? lists[0];
};
/** A line's price list; if it was deleted, its profile's default. */
export const listOf = (cfg: QuoteConfig, l: Pick<QuoteLine, "priceListId" | "profile">): PriceList | undefined =>
  cfg.priceLists.find((p) => p.id === l.priceListId) ?? defaultListFor(cfg, l.profile) ?? cfg.priceLists[0];

const r2 = (n: number) => Math.round(n * 100) / 100;
type PricedSpecs = Pick<QuoteLine, "priceListId" | "profile" | "profileColor" | "glass" | "glassColor" | "georgian" | "mesh" | "type" | "areaFactor">;

/** A type named like «ضلفة داخل ضلفة» (also ضلفه جوه ضلفه...). */
export const SASH_TYPE_NAME = /ضلف\S*\s+(?:داخل|جوه|جوا|في)\s+(?:ال)?ضلف/;

/**
 * Window types priced from the colour's sash-in-sash price: ticked in the
 * type defaults on the price lists page; a type named «ضلفة داخل ضلفة» is
 * ticked unless unticked there.
 */
export function isSashType(cfg: QuoteConfig, type: string): boolean {
  return cfg.typeDefaults?.[type]?.sashInSash ?? SASH_TYPE_NAME.test(type);
}

/** The m² factor a window of this type is priced with today; undefined = none (not sash-in-sash, or the setting is empty). */
export function sashAreaFactor(cfg: QuoteConfig, type: string): number | undefined {
  const f = Number(cfg.sashAreaFactor) || 0;
  return f > 0 && isSashType(cfg, type) ? f : undefined;
}

/** May the m² be typed by hand (no price list)? Only sash-in-sash, and only while no m² factor is set. */
export const areaByHand = (cfg: QuoteConfig, type: string) => isSashType(cfg, type) && !sashAreaFactor(cfg, type);

/**
 * With an m² factor set, m² typed by hand on an older quotation stays only
 * while the window does: a new size (`was` → `l`) is billed from today's factor.
 */
export function dropTypedArea(cfg: QuoteConfig, was: Pick<QuoteLine, "width" | "height">, l: QuoteLine): QuoteLine {
  if (!l.areaOverride || areaByHand(cfg, l.type) || (was.width === l.width && was.height === l.height)) return l;
  return { ...l, areaOverride: undefined, areaFactor: sashAreaFactor(cfg, l.type) };
}

/** A type named like «مفصلي قلاب» (also قلاب مفصلي, مفصلي وقلاب). */
export const TILT_TURN_TYPE_NAME = /مفصل\S*\s*(?:و\s*)?قلاب|قلاب\S*\s*(?:و\s*)?مفصل|tilt.?(?:and.?|&.?)?turn/i;

/**
 * Window types priced at the colour's price plus the list's tilt-and-turn extra: ticked in the
 * type defaults on the price lists page; a type named «مفصلي قلاب» is ticked
 * unless unticked there. Sash-in-sash wins when a type is ticked as both.
 */
export function isTiltTurnType(cfg: QuoteConfig, type: string): boolean {
  return !isSashType(cfg, type) && (cfg.typeDefaults?.[type]?.tiltTurn ?? TILT_TURN_TYPE_NAME.test(type));
}

/** Price per m² straight from the line's price list (plissé, tilt-and-turn and handles are extras, not in it). */
export function listPricePerM2(cfg: QuoteConfig, l: PricedSpecs): number {
  const pl = listOf(cfg, l);
  if (!pl) return 0;
  const color = pl.profileColors.find((o) => o.name === l.profileColor);
  let p = (isSashType(cfg, l.type) && !sashAreaFactor(cfg, l.type) ? color?.sash : color?.price) ?? 0;
  const glass = pl.glassColors.find((o) => o.name === l.glassColor);
  if (l.glass === "panel") p += color?.panel ?? 0;
  else if (l.glass === "double") {
    p += glass?.double ?? 0;
    if (l.georgian) p += pl.georgianPrice;
  } else p += glass?.price ?? 0;
  return r2(p);
}

/** The list's price of each mesh billed apart. */
const MESH_PRICE = {
  plisse: "plissePrice",
  plisse2: "plisse2Price",
  plisseBlackout: "plisseBlackoutPrice",
  blackout: "blackoutPrice",
} as const satisfies Record<MeshExtra, keyof PriceList>;
/** Mesh billed as a separate item per m² (plissé, blackout). */
export const isMeshExtra = (mesh: unknown): mesh is MeshExtra => typeof mesh === "string" && mesh in MESH_PRICE;

/**
 * Blackout sold on its own: in the editor, a line with a size, blackout as its
 * mesh and NO window type. It is not a window: no number, no price per m² of a
 * window, not in the count or the m². Saved apart from the windows (settleLoose),
 * so nothing that reads the windows (drawings, production, materials) sees it.
 */
export const isLoose = (l: Pick<QuoteLine, "type" | "mesh">) => !l.type && l.mesh === "blackout";
export const hasHandle = (h: unknown): h is "jumbo" | "superJumbo" => h === "jumbo" || h === "superJumbo";

/** Price per m² of a line's separate mesh (plissé, blackout) from its list (0 = none or not priced). */
export function listMeshPrice(cfg: QuoteConfig, l: Pick<QuoteLine, "priceListId" | "profile" | "mesh">): number {
  if (!isMeshExtra(l.mesh)) return 0;
  return listOf(cfg, l)?.[MESH_PRICE[l.mesh]] ?? 0;
}

/** Tilt-and-turn extra per m² from the line's list (0 = not tilt-and-turn or not priced). */
export function listTiltTurnPrice(cfg: QuoteConfig, l: Pick<QuoteLine, "priceListId" | "profile" | "type">): number {
  if (!isTiltTurnType(cfg, l.type)) return 0;
  return listOf(cfg, l)?.tiltTurnPrice ?? 0;
}

/** Price of one handle from the line's list (0 = normal handle or not priced). */
export function listHandlePrice(cfg: QuoteConfig, l: Pick<QuoteLine, "priceListId" | "profile" | "handle">): number {
  if (!hasHandle(l.handle)) return 0;
  const pl = listOf(cfg, l);
  if (!pl) return 0;
  return l.handle === "jumbo" ? pl.jumboPrice : pl.superJumboPrice;
}

/** Price of one Georgian decor piece from the line's list (0 = ordinary Georgian or not priced). */
export function listDecorPrice(cfg: QuoteConfig, l: Pick<QuoteLine, "priceListId" | "profile" | "georgianDecor">): number {
  return l.georgianDecor ? (listOf(cfg, l)?.georgianDecorPrice ?? 0) : 0;
}

/**
 * The line with its decor pieces counted from its drawing again (a typed count
 * stays), and with no decor once it has no Georgian. Run on every change of a
 * line that is still being quoted; a saved line keeps the count it was priced with.
 */
export function countDecor(l: QuoteLine): QuoteLine {
  if (!l.georgianDecor && l.decorCount === undefined) return l;
  if (!l.georgianDecor || !l.georgian || l.glass !== "double")
    return { ...l, georgianDecor: undefined, decorCount: undefined, decorTyped: undefined, decorPrice: undefined };
  return l.decorTyped ? l : { ...l, decorCount: georgianCrossings(l) };
}

/**
 * A sash-in-sash line whose colour has no sash price on its list (it would be
 * priced too low). With an m² factor, now or when the line was priced, that price is not used.
 */
export function sashUnpriced(cfg: QuoteConfig, l: PricedSpecs): boolean {
  if (!isSashType(cfg, l.type) || sashAreaFactor(cfg, l.type) || (l.areaFactor ?? 1) !== 1) return false;
  const pl = listOf(cfg, l);
  return !!pl && !(pl.profileColors.find((o) => o.name === l.profileColor)?.sash ?? 0);
}

/** A tilt-and-turn line whose list has no tilt-and-turn price. */
export function tiltTurnUnpriced(cfg: QuoteConfig, l: PricedSpecs): boolean {
  if (!isTiltTurnType(cfg, l.type)) return false;
  const pl = listOf(cfg, l);
  return !!pl && !pl.tiltTurnPrice;
}

/** A panel line whose colour has no panel price on its list. */
export function panelUnpriced(cfg: QuoteConfig, l: PricedSpecs): boolean {
  if (l.glass !== "panel") return false;
  const pl = listOf(cfg, l);
  return !!pl && !(pl.profileColors.find((o) => o.name === l.profileColor)?.panel ?? 0);
}

/** A two-handle plissé line whose list has no two-handle price. */
export function plisse2Unpriced(cfg: QuoteConfig, l: PricedSpecs): boolean {
  if (l.mesh !== "plisse2") return false;
  const pl = listOf(cfg, l);
  return !!pl && !pl.plisse2Price;
}

/** Why a line's list price is missing a part (its i18n key), or "" when it is complete. */
export function unpricedKey(cfg: QuoteConfig, l: PricedSpecs): "" | "sashUnpriced" | "tiltTurnUnpriced" | "panelUnpriced" | "plisse2Unpriced" {
  if (isLoose(l)) return "";
  if (sashUnpriced(cfg, l)) return "sashUnpriced";
  if (panelUnpriced(cfg, l)) return "panelUnpriced";
  if (tiltTurnUnpriced(cfg, l)) return "tiltTurnUnpriced";
  return plisse2Unpriced(cfg, l) ? "plisse2Unpriced" : "";
}

/** دوران price per window from the line's list (0 = none). */
export function listTurnPrice(cfg: QuoteConfig, l: Pick<QuoteLine, "priceListId" | "profile" | "turn">): number {
  if (!l.turn || l.turn === "none") return 0;
  const pl = listOf(cfg, l);
  if (!pl) return 0;
  return l.turn === "fixed" ? pl.turnFixedPrice : pl.turnMovingPrice;
}

/** Re-price a line from its list; without a list only the georgian rule applies. */
export function reprice(cfg: QuoteConfig, line: QuoteLine, manual = false): QuoteLine {
  let l = countDecor(line);
  // A decor price already typed stays by hand, as the other separate items' prices.
  if (l.georgianDecor) l = { ...l, decorPrice: (manual && l.decorPrice) || listDecorPrice(cfg, l) };
  // Blackout on its own: only its own price per m²; by hand a price already typed stays.
  if (isLoose(l)) {
    const own = listMeshPrice(cfg, l);
    return {
      ...countDecor({ ...l, georgian: false }),
      listPrice: 0,
      price: 0,
      areaOverride: undefined,
      areaFactor: undefined,
      turn: "none",
      turnPrice: 0,
      turnTyped: undefined,
      tiltTurn: undefined,
      handle: "none",
      handlePrice: 0,
      plisseM2Price: manual ? l.plisseM2Price || own : own,
    };
  }
  if (l.glass !== "double") l = { ...l, georgian: false };
  // m² typed by hand only on a sash-in-sash line of a quotation without a price list, while no factor
  // is set. Its price is the normal one, so without the typed m² the line gets today's factor.
  if (l.areaOverride !== undefined && !(manual && areaByHand(cfg, l.type))) l = { ...l, areaOverride: undefined, areaFactor: undefined };
  // Sash-in-sash m² factor: today's, except that a typed price keeps the factor it was typed against.
  const factor = sashAreaFactor(cfg, l.type);
  l = { ...l, areaFactor: manual && isSashType(cfg, l.type) ? (l.areaFactor ?? factor) : factor };
  // دوران is priced from the list even without list prices per m².
  // By hand (no list) a دوران price read from a message stays until the دوران is changed.
  l = manual && l.turnTyped ? l : { ...l, turnPrice: listTurnPrice(cfg, l), turnTyped: undefined };
  // Plissé, blackout, مفصلي قلاب and jumbo handles are separate items, priced from the
  // list. By hand (no list) a price already typed stays; a line priced before
  // extras (no plisseM2Price / tiltTurnM2Price) keeps its part inside its typed price.
  const plisse = listMeshPrice(cfg, l);
  const handle = listHandlePrice(cfg, l);
  const tiltTurn = isTiltTurnType(cfg, l.type) || undefined;
  const tilt = listTiltTurnPrice(cfg, l);
  if (manual) {
    return {
      ...l,
      listPrice: 0,
      plisseM2Price: l.plisseM2Price === undefined ? undefined : l.plisseM2Price || plisse,
      tiltTurn,
      tiltTurnM2Price: l.tiltTurnM2Price === undefined ? undefined : l.tiltTurnM2Price || tilt,
      handlePrice: l.handlePrice || handle,
    };
  }
  const listPrice = listPricePerM2(cfg, l);
  return { ...l, listPrice, price: listPrice, plisseM2Price: plisse, tiltTurn, tiltTurnM2Price: tilt, handlePrice: handle };
}

/** Moving a line to another list: keep its colours if that list has them. */
export function fitTo(pl: PriceList | undefined, l: Pick<QuoteLine, "profileColor" | "glassColor">): Partial<QuoteLine> {
  if (!pl) return {};
  return {
    profile: pl.profile,
    priceListId: pl.id,
    profileColor: pl.profileColors.some((c) => c.name === l.profileColor) ? l.profileColor : (pl.profileColors[0]?.name ?? ""),
    glassColor: pl.glassColors.some((c) => c.name === l.glassColor) ? l.glassColor : (pl.glassColors[0]?.name ?? ""),
  };
}

/** Lines in groups, in the order each group first appears (mix mode). */
export function groupsOf(lines: QuoteLine[]): { group: number; idx: number[] }[] {
  const out: { group: number; idx: number[] }[] = [];
  lines.forEach((l, i) => {
    const g = out.find((x) => x.group === l.group);
    if (g) g.idx.push(i);
    else out.push({ group: l.group, idx: [i] });
  });
  return out;
}

/** Each window is billed at least 1 m² ("كسر المتر متر"). */
export const MIN_WINDOW_M2 = 1;
/** Billed m² of one window from its size in mm: raised to 1 m² first, then × the sash-in-sash factor. */
export const windowM2 = (width: number, height: number, factor = 1) => {
  const one = (width * height) / 1e6;
  return one > 0 ? Math.max(MIN_WINDOW_M2, one) * factor : 0;
};
/**
 * Billed m², from a width and height in millimetres: per window, a window
 * under 1 m² counts as 1 m²; over that it is exact. A sash-in-sash line is
 * multiplied by the factor it was priced with (areaFactor); on a quotation
 * without a price list its m² per window may be typed by hand while no factor
 * is set (areaByHand), and what was typed wins.
 * Lines saved from Dec 22 2026 (area3dp) are rounded to 3 decimals per window
 * (1.452, as on the Excel quotations), then × count. Lines saved earlier in
 * Dec 2026 (area2dp) are rounded to 2 decimals per window, so
 * m² × price per m² is the line total on paper; older ones keep 3 decimals.
 */
export const lineArea = (l: QuoteLine) => {
  const typed = Number(l.areaOverride) || 0;
  const billed = typed > 0 ? typed : windowM2(l.width, l.height, l.areaFactor);
  if (l.area3dp) return Math.round(Math.round(billed * 1000) * (l.count || 0)) / 1000;
  if (l.area2dp) return Math.round(Math.round(billed * 100) * (l.count || 0)) / 100;
  return Math.round(billed * (l.count || 0) * 1000) / 1000;
};

/** m² as printed: 2 decimals, a third only when an older line has one (1.00, 2.016). */
export const fmtArea = (n: number, lang: "ar" | "en" = "en") =>
  n.toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

/**
 * Line sizes are millimetres. Quotations saved before that switch hold metres
 * (no real window is 10 mm wide), so those are converted when they are read.
 */
export function quoteInMm(q: Quote): Quote {
  if (!q || !Array.isArray(q.lines)) return q;
  const mm = (v: unknown) => {
    const n = Number(v) || 0;
    return n > 0 && n <= 10 ? Math.round(n * 1000) : n;
  };
  return { ...q, lines: q.lines.map((l) => ({ ...l, width: mm(l.width), height: mm(l.height) })) };
}
/** دوران on a line: price per window × count. */
export const lineTurns = (l: QuoteLine) => (l.turn && l.turn !== "none" ? r2((l.turnPrice || 0) * l.count) : 0);
export const lineTotal = (l: QuoteLine) => r2(l.price * lineArea(l) + lineTurns(l));

/** Plissé / blackout billed apart: its price per m² × the line's billed m² (0 for lines priced before extras). */
export const linePlisse = (l: QuoteLine) => (isMeshExtra(l.mesh) && l.plisseM2Price !== undefined ? r2(l.plisseM2Price * lineArea(l)) : 0);
/** Tilt-and-turn billed apart: its extra per m² × the line's billed m² (0 for lines priced before that). */
export const isTiltTurnExtra = (l: QuoteLine) => !!l.tiltTurn && l.tiltTurnM2Price !== undefined;
export const lineTiltTurn = (l: QuoteLine) => (isTiltTurnExtra(l) ? r2((l.tiltTurnM2Price || 0) * lineArea(l)) : 0);
/** Handles on a line: per window × count. */
export const lineHandleCount = (l: QuoteLine) => (hasHandle(l.handle) ? Math.max(1, Math.round(l.handleCount || 1)) * (l.count || 0) : 0);
export const lineHandles = (l: QuoteLine) => r2(lineHandleCount(l) * (l.handlePrice || 0));
/** Georgian decor pieces on a line: per window × count. */
export const lineDecorCount = (l: QuoteLine) => (l.georgianDecor ? Math.max(0, Math.round(l.decorCount || 0)) * (l.count || 0) : 0);
export const lineDecor = (l: QuoteLine) => r2(lineDecorCount(l) * (l.decorPrice || 0));
/** Everything a line adds below the windows (plissé / blackout + مفصلي قلاب + handles + Georgian decor). */
export const lineExtras = (l: QuoteLine) => r2(linePlisse(l) + lineTiltTurn(l) + lineHandles(l) + lineDecor(l));

export type ExtraKind = QuoteExtraItem["kind"] | "georgianDecor";
/** One separate item under the windows: lines with the same kind and unit price together. */
export interface ExtraRow {
  kind: ExtraKind;
  /** "m2" for plissé, blackout and مفصلي قلاب, "piece" for handles and Georgian decor. */
  unit: "m2" | "piece";
  qty: number;
  unitPrice: number;
  total: number;
  pozs: number[];
  /** Index in quote.extraItems when the row is an item no window carries. */
  item?: number;
  /** Blackout sold on its own: its size (mm), how many, and where. */
  loose?: { width: number; height: number; count: number; location: string; notes: string };
}

/** Unit of a separate item's kind. */
export const extraUnit = (kind: ExtraKind): ExtraRow["unit"] => (kind === "jumbo" || kind === "superJumbo" || kind === "georgianDecor" ? "piece" : "m2");

/** The quotation's separate items (plissé, blackout and مفصلي قلاب by m², handles and Georgian decor by piece), in the order they first appear. */
export function extraRows(lines: QuoteLine[], items: QuoteExtraItem[] = []): ExtraRow[] {
  const out: ExtraRow[] = [];
  const add = (kind: ExtraKind, unit: ExtraRow["unit"], qty: number, unitPrice: number, poz: number) => {
    if (!(qty > 0)) return;
    const row = out.find((x) => x.kind === kind && x.unitPrice === unitPrice);
    if (row) {
      row.qty += qty;
      if (!row.pozs.includes(poz)) row.pozs.push(poz);
    } else out.push({ kind, unit, qty, unitPrice, total: 0, pozs: [poz] });
  };
  for (const l of lines) {
    if (isMeshExtra(l.mesh) && l.plisseM2Price !== undefined) add(l.mesh, "m2", lineArea(l), r2(l.plisseM2Price), l.poz);
    if (isTiltTurnExtra(l)) add("tiltTurn", "m2", lineArea(l), r2(l.tiltTurnM2Price || 0), l.poz);
    if (hasHandle(l.handle)) add(l.handle, "piece", lineHandleCount(l), r2(l.handlePrice || 0), l.poz);
    if (l.georgianDecor) add("georgianDecor", "piece", lineDecorCount(l), r2(l.decorPrice || 0), l.poz);
  }
  items.forEach((it, item) => {
    const qty = Math.max(0, Number(it.qty) || 0);
    if (!(qty > 0)) return;
    const loose = isSized(it) ? { width: it.width!, height: it.height!, count: it.count || 1, location: it.location ?? "", notes: it.notes ?? "" } : undefined;
    out.push({ kind: it.kind, unit: extraUnit(it.kind), qty, unitPrice: r2(Number(it.unitPrice) || 0), total: 0, pozs: [], item, ...(loose ? { loose } : {}) });
  });
  for (const x of out) {
    x.qty = x.unit === "m2" ? Math.round(x.qty * 1000) / 1000 : x.qty;
    x.total = r2(x.qty * x.unitPrice);
  }
  return out;
}

/** The line field an extras row's unit price is kept in. */
export const extraPriceKey = (kind: ExtraKind) =>
  isMeshExtra(kind) ? "plisseM2Price" : kind === "tiltTurn" ? "tiltTurnM2Price" : kind === "georgianDecor" ? "decorPrice" : "handlePrice";

/** Does a line belong to an extras row (for changing that row's unit price)? */
export function inExtraRow(l: QuoteLine, row: Pick<ExtraRow, "kind" | "unitPrice" | "item">): boolean {
  if (row.item !== undefined || isLoose(l)) return false;
  if (isMeshExtra(row.kind))
    return l.mesh === row.kind && l.plisseM2Price !== undefined && r2(l.plisseM2Price) === row.unitPrice;
  if (row.kind === "tiltTurn") return isTiltTurnExtra(l) && r2(l.tiltTurnM2Price || 0) === row.unitPrice;
  if (row.kind === "georgianDecor") return !!l.georgianDecor && r2(l.decorPrice || 0) === row.unitPrice;
  return l.handle === row.kind && r2(l.handlePrice || 0) === row.unitPrice;
}

// ---------- blackout sold on its own ----------

/** An item sold by size (blackout on its own), not a bare quantity. */
const isSized = (it: QuoteExtraItem) => it.kind === "blackout" && (it.width ?? 0) > 0 && (it.height ?? 0) > 0;

/** The quotation as it is saved: its loose blackout lines moved from the windows to the separate items (at their end, in order). */
export function settleLoose(q: Quote): Quote {
  if (!q.lines.some(isLoose)) return q;
  const items = q.lines.filter(isLoose).map((l): QuoteExtraItem => ({
    kind: "blackout",
    qty: lineArea(l),
    unitPrice: r2(l.plisseM2Price || 0),
    width: l.width,
    height: l.height,
    count: l.count,
    location: l.location || undefined,
    notes: l.notes,
    profile: l.profile,
    profileColor: l.profileColor,
    priceListId: l.priceListId,
    group: l.group,
    key: l.key,
  }));
  return { ...q, lines: q.lines.filter((l) => !isLoose(l)), extraItems: [...(q.extraItems ?? []), ...items] };
}

/** For the editor: blackout sold on its own as lines again, after the windows, at the prices they were saved with. */
export function openLoose(cfg: QuoteConfig, q: Quote): Quote {
  if (!q.extraItems?.some(isSized)) return q;
  const lines = q.extraItems.filter(isSized).map((it): QuoteLine => {
    const base = newLine(cfg, 0);
    const at = { profile: it.profile ?? base.profile, priceListId: it.priceListId ?? base.priceListId, profileColor: it.profileColor ?? base.profileColor };
    const l: QuoteLine = {
      ...base,
      ...fitTo(listOf(cfg, at), { profileColor: at.profileColor, glassColor: base.glassColor }),
      ...at,
      type: "",
      mesh: "blackout",
      width: it.width!,
      height: it.height!,
      count: it.count || 1,
      location: it.location ?? "",
      notes: it.notes,
      group: it.group ?? 0,
      key: it.key,
    };
    return { ...reprice(cfg, l, true), plisseM2Price: it.unitPrice };
  });
  return { ...q, lines: [...q.lines, ...lines], extraItems: q.extraItems.filter((it) => !isSized(it)) };
}

/** Is there anything on it (windows, or only separate items)? False for a quotation uploaded as a file. */
export const hasQuoteItems = (q: Pick<Quote, "lines" | "extraItems"> | null | undefined) => !!(q?.lines?.length || q?.extraItems?.length);

/** The size of a blackout sold on its own, in metres, into the `looseSize` text. */
export function looseText(tpl: string, x: Pick<NonNullable<ExtraRow["loose"]>, "width" | "height" | "count">): string {
  const m = (mm: number) => (mm / 1000).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  return tpl.replace("{w}", m(x.width)).replace("{h}", m(x.height)).replace("{n}", String(x.count));
}

/** Windows numbered 1, 2, 3…; blackout on its own has no number (0). */
export function numbered(lines: QuoteLine[]): QuoteLine[] {
  let n = 0;
  return lines.map((l) => ({ ...l, poz: isLoose(l) ? 0 : ++n }));
}

/** The lowest price per m² a sales user may offer for this list price. */
export const minPriceFor = (cfg: QuoteConfig, listPrice: number) =>
  r2(listPrice * (1 - Math.max(0, cfg.maxDiscountPct) / 100));

export interface QuoteTotals {
  area: number;
  count: number;
  /** Σ windows (with دوران), without the extras. */
  linesTotal: number;
  /** Separate items under the windows (plissé, blackout, handles, Georgian decor). */
  extras: ExtraRow[];
  extrasTotal: number;
  /** Σ lines at their list prices (0 without a price list). */
  listTotal: number;
  discount: number;
  grandTotal: number;
  /** دوران in the lines total (per window, not per m²). */
  turns: number;
  /** Lines total without دوران ÷ area: the average price per m² on the print-out. */
  avgPerM2: number;
  /** Advance, before installation, after installation. */
  payments: [number, number, number];
}

export function quoteTotals(quote: Quote): QuoteTotals {
  const q = settleLoose(quote);
  const area = Math.round(q.lines.reduce((a, l) => a + lineArea(l), 0) * 1000) / 1000;
  const count = q.lines.reduce((a, l) => a + l.count, 0);
  const linesTotal = r2(q.lines.reduce((a, l) => a + lineTotal(l), 0));
  const turns = r2(q.lines.reduce((a, l) => a + lineTurns(l), 0));
  const extras = extraRows(q.lines, q.extraItems);
  const extrasTotal = r2(extras.reduce((a, x) => a + x.total, 0));
  const listTotal = r2(q.lines.reduce((a, l) => a + l.listPrice * lineArea(l), 0) + (q.manual ? 0 : turns + extrasTotal));
  const d = Math.max(0, q.discount || 0);
  // The discount is on the windows and the extras together (as before extras were apart).
  // A percentage unless the quotation says "amount".
  const discount = r2(q.discountType === "amount" ? d : ((linesTotal + extrasTotal) * d) / 100);
  const grandTotal = r2(linesTotal + extrasTotal - discount + (q.transport || 0));
  const first = r2((grandTotal * q.split[0]) / 100);
  const second = r2((grandTotal * q.split[1]) / 100);
  return {
    area,
    count,
    linesTotal,
    extras,
    extrasTotal,
    listTotal,
    discount,
    grandTotal,
    turns,
    avgPerM2: area > 0 ? r2((linesTotal - turns) / area) : 0,
    // The last payment takes the rounding, so the three always add up exactly.
    payments: [first, second, r2(grandTotal - first - second)],
  };
}

/**
 * How far below the price list a quotation goes in all, in % of the list:
 * lower prices per m² plus the header discount. Sales may go to maxDiscountPct.
 */
export function totalDiscountPct(t: QuoteTotals): number {
  if (!(t.listTotal > 0)) return 0;
  return ((t.listTotal - (t.linesTotal + t.extrasTotal - t.discount)) / t.listTotal) * 100;
}

/** An empty line on the first profile's default list. */
export function newLine(cfg: QuoteConfig, poz: number): QuoteLine {
  const pl = defaultListFor(cfg, profilesOf(cfg)[0] ?? "");
  const l: QuoteLine = {
    poz,
    location: "",
    profile: pl?.profile ?? "",
    type: cfg.types[0] ?? "",
    width: 0,
    height: 0,
    count: 1,
    glass: "double",
    glassColor: pl?.glassColors[0]?.name ?? "",
    profileColor: pl?.profileColors[0]?.name ?? "",
    georgian: false,
    mesh: "none",
    turn: "none",
    turnPrice: 0,
    plisseM2Price: 0,
    tiltTurnM2Price: 0,
    handle: "none",
    handleCount: 1,
    handlePrice: 0,
    area3dp: true,
    priceListId: pl?.id ?? "",
    group: 0,
    listPrice: 0,
    price: 0,
  };
  l.areaFactor = sashAreaFactor(cfg, l.type);
  l.listPrice = listPricePerM2(cfg, l);
  l.price = l.listPrice;
  l.tiltTurn = isTiltTurnType(cfg, l.type) || undefined;
  l.tiltTurnM2Price = listTiltTurnPrice(cfg, l);
  return withInnerRule(l);
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
