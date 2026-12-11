import type { CompanyInfo, MeshType, PriceList, PricedOption, Quote, QuoteConfig, QuoteLine } from "./types";

/**
 * Quotation maths (0034). PURE — the builder, the print-out and the order
 * totals all read from here, so the three can never disagree.
 *
 *   price per m² = profile colour + (double glass: glass colour + georgian) + plissé
 *                  — all from the line's price list (one per profile, 0035)
 *   line total   = price per m² × width × height × count   (width, height in mm)
 *   grand total  = Σ lines − discount + transport
 */

/** A header choice meaning "the lines differ": they are shown in groups. */
export const MIX = "*";

export const MESH_TYPES: MeshType[] = ["none", "fixed", "sliding", "plisse"];

const DEFAULT_PROFILE_COLORS: PricedOption[] = [
  { name: "أوف وايت", price: 1300 },
  { name: "بيج", price: 1400 },
  // Price to be set on the price lists page (a 0 price can't be saved on a quotation).
  { name: "أبيض", price: 0 },
];
const DEFAULT_GLASS_COLORS: PricedOption[] = [
  { name: "شفاف", price: 260 },
  { name: "عاكس بني", price: 370 },
  { name: "عاكس لايت جولد", price: 370 },
  { name: "عاكس أخضر", price: 370 },
  { name: "عاكس أبيض", price: 470 },
  // Price (double glass only) to be set on the price lists page.
  { name: "مصنفر", price: 0 },
];

export const DEFAULT_QUOTE_CONFIG: QuoteConfig = {
  priceLists: [
    {
      id: "emapen-main",
      name: "الأساسية",
      profile: "Emapen",
      isDefault: true,
      profileColors: DEFAULT_PROFILE_COLORS,
      glassColors: DEFAULT_GLASS_COLORS,
      georgianPrice: 0,
      plissePrice: 0,
    },
  ],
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

/**
 * The company's settings with every missing field taken from the defaults.
 * Settings saved before price lists (one flat list) become one list for the
 * first profile.
 */
export function quoteConfig(company: CompanyInfo): QuoteConfig {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = (company.quoteConfig ?? {}) as any;
  const cfg: QuoteConfig = { ...DEFAULT_QUOTE_CONFIG, ...raw };
  if (!raw.typeDefaults || typeof raw.typeDefaults !== "object") cfg.typeDefaults = DEFAULT_QUOTE_CONFIG.typeDefaults;
  if (!Array.isArray(raw.priceLists) || raw.priceLists.length === 0) {
    cfg.priceLists = [
      {
        ...DEFAULT_QUOTE_CONFIG.priceLists[0],
        profile: raw.profiles?.[0] ?? DEFAULT_QUOTE_CONFIG.priceLists[0].profile,
        profileColors: raw.profileColors ?? DEFAULT_PROFILE_COLORS,
        glassColors: raw.glassColors ?? DEFAULT_GLASS_COLORS,
        georgianPrice: raw.georgianPrice ?? 0,
      },
    ];
  }
  return cfg;
}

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
const priceOf = (list: PricedOption[], name: string) => list.find((o) => o.name === name)?.price ?? 0;

/** Price per m² straight from the line's price list. */
export function listPricePerM2(
  cfg: QuoteConfig,
  l: Pick<QuoteLine, "priceListId" | "profile" | "profileColor" | "glass" | "glassColor" | "georgian" | "mesh">,
): number {
  const pl = listOf(cfg, l);
  if (!pl) return 0;
  let p = priceOf(pl.profileColors, l.profileColor);
  if (l.glass === "double") {
    p += priceOf(pl.glassColors, l.glassColor);
    if (l.georgian) p += pl.georgianPrice;
  }
  if (l.mesh === "plisse") p += pl.plissePrice;
  return r2(p);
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

/** m², from a width and height in millimetres. */
export const lineArea = (l: QuoteLine) => Math.round((l.width * l.height * l.count) / 1000) / 1000;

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
export const lineTotal = (l: QuoteLine) => r2(l.price * lineArea(l));

/** The lowest price per m² a sales user may offer for this list price. */
export const minPriceFor = (cfg: QuoteConfig, listPrice: number) =>
  r2(listPrice * (1 - Math.max(0, cfg.maxDiscountPct) / 100));

export interface QuoteTotals {
  area: number;
  count: number;
  linesTotal: number;
  /** Σ lines at their list prices (0 without a price list). */
  listTotal: number;
  discount: number;
  grandTotal: number;
  /** Lines total ÷ area: the average price per m² on the print-out. */
  avgPerM2: number;
  /** Advance, before installation, after installation. */
  payments: [number, number, number];
}

export function quoteTotals(q: Quote): QuoteTotals {
  const area = Math.round(q.lines.reduce((a, l) => a + lineArea(l), 0) * 1000) / 1000;
  const count = q.lines.reduce((a, l) => a + l.count, 0);
  const linesTotal = r2(q.lines.reduce((a, l) => a + lineTotal(l), 0));
  const listTotal = r2(q.lines.reduce((a, l) => a + l.listPrice * lineArea(l), 0));
  const d = Math.max(0, q.discount || 0);
  // A percentage unless the quotation says "amount".
  const discount = r2(q.discountType === "amount" ? d : (linesTotal * d) / 100);
  const grandTotal = r2(linesTotal - discount + (q.transport || 0));
  const first = r2((grandTotal * q.split[0]) / 100);
  const second = r2((grandTotal * q.split[1]) / 100);
  return {
    area,
    count,
    linesTotal,
    listTotal,
    discount,
    grandTotal,
    avgPerM2: area > 0 ? r2(linesTotal / area) : 0,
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
  return ((t.listTotal - (t.linesTotal - t.discount)) / t.listTotal) * 100;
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
    priceListId: pl?.id ?? "",
    group: 0,
    listPrice: 0,
    price: 0,
  };
  l.listPrice = listPricePerM2(cfg, l);
  l.price = l.listPrice;
  return l;
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
