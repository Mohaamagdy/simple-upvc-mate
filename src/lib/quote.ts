import type { CompanyInfo, PricedOption, Quote, QuoteConfig, QuoteLine } from "./types";

/**
 * Quotation maths (0034). PURE — the builder, the print-out and the order
 * totals all read from here, so the three can never disagree.
 *
 *   price per m² = profile colour + (double glass: glass colour + georgian) + mesh
 *   line total   = price per m² × width × height × count
 *   grand total  = Σ lines + transport & installation
 */

export const DEFAULT_QUOTE_CONFIG: QuoteConfig = {
  profiles: ["Emapen"],
  profileColors: [
    { name: "أوف وايت", price: 1300 },
    { name: "بيج", price: 1400 },
  ],
  glassColors: [
    { name: "شفاف", price: 260 },
    { name: "عاكس بني", price: 370 },
    { name: "عاكس لايت جولد", price: 370 },
    { name: "عاكس أخضر", price: 370 },
    { name: "عاكس أبيض", price: 470 },
  ],
  georgianPrice: 0,
  meshPrice: 180,
  types: ["جرار", "مفصلي", "قلاب", "ثابت"],
  lockTypes: [],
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

/** The company's settings with every missing field taken from the defaults. */
export function quoteConfig(company: CompanyInfo): QuoteConfig {
  return { ...DEFAULT_QUOTE_CONFIG, ...(company.quoteConfig ?? {}) };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const priceOf = (list: PricedOption[], name: string) => list.find((o) => o.name === name)?.price ?? 0;

/** Price per m² straight from the price list for this line's specs. */
export function listPricePerM2(cfg: QuoteConfig, l: Pick<QuoteLine, "profileColor" | "glass" | "glassColor" | "georgian" | "mesh">): number {
  let p = priceOf(cfg.profileColors, l.profileColor);
  if (l.glass === "double") {
    p += priceOf(cfg.glassColors, l.glassColor);
    if (l.georgian) p += cfg.georgianPrice;
  }
  if (l.mesh) p += cfg.meshPrice;
  return r2(p);
}

export const lineArea = (l: QuoteLine) => Math.round(l.width * l.height * l.count * 1000) / 1000;
export const lineTotal = (l: QuoteLine) => r2(l.price * lineArea(l));

/** The lowest price per m² a sales user may offer for this list price. */
export const minPriceFor = (cfg: QuoteConfig, listPrice: number) =>
  r2(listPrice * (1 - Math.max(0, cfg.maxDiscountPct) / 100));

export interface QuoteTotals {
  area: number;
  count: number;
  linesTotal: number;
  grandTotal: number;
  /** Advance, before installation, after installation. */
  payments: [number, number, number];
}

export function quoteTotals(q: Quote): QuoteTotals {
  const area = Math.round(q.lines.reduce((a, l) => a + lineArea(l), 0) * 1000) / 1000;
  const count = q.lines.reduce((a, l) => a + l.count, 0);
  const linesTotal = r2(q.lines.reduce((a, l) => a + lineTotal(l), 0));
  const grandTotal = r2(linesTotal + (q.transport || 0));
  const first = r2((grandTotal * q.split[0]) / 100);
  const second = r2((grandTotal * q.split[1]) / 100);
  // The last payment takes the rounding, so the three always add up exactly.
  return { area, count, linesTotal, grandTotal, payments: [first, second, r2(grandTotal - first - second)] };
}

export function newLine(cfg: QuoteConfig, poz: number): QuoteLine {
  const l: QuoteLine = {
    poz,
    location: "",
    profile: cfg.profiles[0] ?? "",
    type: cfg.types[0] ?? "",
    width: 0,
    height: 0,
    count: 1,
    glass: "double",
    glassColor: cfg.glassColors[0]?.name ?? "",
    profileColor: cfg.profileColors[0]?.name ?? "",
    lockType: cfg.lockTypes[0] ?? "",
    georgian: false,
    mesh: false,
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
