import type { AppState, AssetCategory, ObligationKind, Order, OtherIncomeKind } from "./types";
import { ASSET_MIN_COST } from "./fixed-assets";
import { isOpen, isSold } from "./finance";
import { wholeFor } from "./stock";
import { accountBalances } from "./treasury";
import { outstandingAdvances, payrollNet, installmentFor, suggestedAdvanceDeduction } from "./advances";
import { findSerial, latinDigits, maskPhones, type AiError } from "./quote-ai";
import { supabase } from "./supabase";
import { addDaysISO, monthISO, todayISO } from "./format";
import { addMonths, dueRows, liquidity, paidFor, thisMonth, type Liquidity } from "./obligations";
import { linePlan } from "./materials";
import { forOthersProblem } from "./production";
import { receivablesAging } from "./aging";
import { readAsk, type AskQuery } from "./money-ask";
import { partnerNames, splitNames } from "./partners";
import { fillSupplier, readNewSupplier, saysNewSupplier, saysSupplier, similarSuppliers, withoutName, withoutOwed, type NewSupplier } from "./money-supplier";

/**
 * The money assistant's brain, all of it local: a message such as
 * "صرفنا 300 نقل" or "حصلنا 5000 من أحمد" becomes a draft the user confirms,
 * and "وضعنا المالي" is answered from the data already in the app. No AI is
 * used here; the page calls the money-from-text function only when nothing
 * below understood the message (or for a voice note / invoice photo).
 */

export type MoneyKind =
  | "expense"
  | "supplier"
  | "collect"
  | "advance"
  | "stage"
  | "obligationPay"
  | "obligationAdd"
  | "custodyOut"
  | "custodySpend"
  | "custodyBack"
  | "salary"
  | "payrollAdj"
  | "purchase"
  | "materials"
  | "issue"
  | "asset"
  | "otherIncome"
  /** A partner took money out for himself (capital_movements): never an expense, so the profit stays whole. */
  | "drawing"
  /** A supplier we don't have yet; amount = his opening balance (money-supplier). */
  | "supplierAdd";
/** completed = installed and handed over: revenue and the last payment fall due then. */
export type Stage = "in_production" | "ready_for_installation" | "completed";

/** One line of an invoice (purchase) or of a job's materials list. */
export interface Line {
  /** item = an inventory item; new = add it to the inventory; none = not stock (purchase only). */
  mode: "item" | "new" | "none";
  itemId: string | null;
  text: string;
  qty: number;
  price: number;
}

export interface MoneyDraft {
  kind: MoneyKind;
  amount: number;
  date: string;
  accountId: string | null;
  note: string;
  /** expense */
  category: string;
  /** expense (optional job), collect, stage, materials, issue */
  orderId: string | null;
  customerId: string | null;
  supplierId: string | null;
  employeeId: string | null;
  /** advance: months to repay from salary */
  months: number;
  stage: Stage;
  /** stage start: also issue the job's reserved materials */
  issueNow: boolean;
  /** obligations, salary, payroll adjustments: YYYY-MM */
  month: string;
  obligationId: string | null;
  oblName: string;
  oblKind: ObligationKind;
  dueDay: number;
  endMonth: string | null;
  /** custody holder, or the partner on a drawing (a person's name) */
  person: string;
  adj: "bonus" | "deduction";
  /** salary: pay every employee still unpaid this month */
  allEmployees: boolean;
  lines: Line[];
  /** purchase: paid to the supplier now */
  paidNow: number;
  /** asset: what it is, its kind and how it is paid (installments are set up on the assets page). */
  assetName: string;
  assetCategory: AssetCategory;
  assetPay: "account" | "supplier" | "installment";
  /** otherIncome: scrap (sold by the ton), windows made for others (0078) or anything else; the quantities are optional. */
  oiKind: OtherIncomeKind;
  tons: number;
  pricePerTon: number;
  area: number;
  windows: number;
  madeOn: string;
  /** Names that matched more than one record: the card asks which. */
  ambiguous?: string[];
  /**
   * collect / supplier: an advance (0072), money before there is a job / an
   * invoice. Saved on the customer / supplier and applied later.
   */
  prepay?: boolean;
  /** supplierAdd */
  sup?: NewSupplier;
  /** supplier / purchase / asset: the name said (or read by the AI) when it is none of ours. */
  said?: string;
}

export type Section = "cash" | "recv" | "pay" | "adv" | "liq";

export interface Position {
  at: string;
  cash: number;
  accounts: { name: string; balance: number; custody: boolean }[];
  recv: number;
  recvTop: { name: string; amount: number }[];
  recvCount: number;
  /** Of what customers owe: late more than 30 days (receivables aging). */
  late30: number;
  late30Count: number;
  lateTop: { name: string; amount: number; days: number }[];
  pay: number;
  payTop: { name: string; amount: number }[];
  payCount: number;
  advances: number;
  unpaidSalaries: number;
  pendingRequests: number;
  liq: Liquidity | null;
  sections: Section[];
}

export type Query =
  | { q: "custody"; person: string }
  | { q: "production"; month: string }
  | { q: "shortages" }
  | { q: "waiting" }
  /** "امسح آخر حركة" / "امسح آخر مصروف": family narrows which kind. */
  | { q: "undo"; family: string | null }
  /** "إيصال مصروف 15": a saved document by its number. */
  | { q: "doc"; doc: "expense" | "supplier" | "salary" | "custody" | "receipt" | "advance"; no: number }
  /** "آخر حركات محمود": someone's recent movements. */
  | { q: "history"; party: { type: "customer" | "supplier" | "employee"; id: string; name: string } }
  | { q: "historyAmbiguous"; names: string[] }
  /** What needs doing soon (the morning card). */
  | { q: "brief" }
  /** قفلة الشهر */
  | { q: "close"; month: string }
  /** «تكلفة شغلانة أحمد»: what a customer's jobs cost so far, before labor (round 7). */
  | { q: "jobCost"; customerId: string | null; ambiguous: string[] }
  /** What is coming, and the partners' shares (money-ask). */
  | AskQuery;

export type Parsed =
  /** `then`: an operation said with a new supplier, that waits for him («… ودفعنا له 5000»). */
  | { type: "draft"; draft: MoneyDraft; then?: MoneyDraft }
  | { type: "position"; sections: Section[] }
  | { type: "query"; query: Query }
  | { type: "unknown"; amount: number }
  /** Overtime / deductions now live in the fingerprint sheet on the payroll page. */
  | { type: "payrollMoved" }
  /** «55800 وليد زجاج», and we owe him nothing: paid to him, or his bill? */
  | { type: "askSupplier"; supplierId: string; amount: number; text: string };

// ---------- months ----------

export const MONTH_NAMES = [
  ["يناير"],
  ["فبراير"],
  ["مارس"],
  ["ابريل"],
  ["مايو"],
  ["يونيو", "يونيه"],
  ["يوليو", "يوليه"],
  ["اغسطس"],
  ["سبتمبر"],
  ["اكتوبر"],
  ["نوفمبر"],
  ["ديسمبر"],
];
const MONTH_WORD = MONTH_NAMES.flat().join("|");
const MONTH_YEAR_RE = new RegExp(`(${MONTH_WORD})\\s*(?:سنه\\s*)?\\d{4}`, "g");

/**
 * A month named in the text, as YYYY-MM: "نوفمبر", "يونيو 2028", "شهر 11",
 * "11/2026", "الشهر اللي فات", "الشهر الجاي". Without a year, `dir` decides
 * which one: the latest one not after this month (past) or the next one
 * from this month on (future). Null when no month is named.
 */
export function findMonth(text: string, dir: "past" | "future" = "past"): string | null {
  const t = norm(text);
  const now = new Date();
  const cur = monthISO(now);
  if (/الشهر\s+(اللي\s+)?(فات|الماضي|السابق|اللي فات)/.test(t)) return addMonths(cur, -1);
  if (/الشهر\s+(الجاي|القادم|اللي جاي|الجديد)/.test(t)) return addMonths(cur, 1);
  if (/(الشهر\s+(ده|دا|الحالي)|هذا الشهر)/.test(t)) return cur;
  const pick = (m: number, y?: number) => {
    if (y) return `${y}-${String(m).padStart(2, "0")}`;
    const yy = now.getFullYear();
    const cm = now.getMonth() + 1;
    if (dir === "past") return `${m > cm ? yy - 1 : yy}-${String(m).padStart(2, "0")}`;
    return `${m < cm ? yy + 1 : yy}-${String(m).padStart(2, "0")}`;
  };
  for (let i = 0; i < MONTH_NAMES.length; i++) {
    for (const n of MONTH_NAMES[i]) {
      const m = t.match(new RegExp(`(^|\\s|[وبل])${n}(?:\\s*(?:سنه\\s*)?(\\d{4}))?`));
      if (m) return pick(i + 1, m[2] ? Number(m[2]) : undefined);
    }
  }
  const num = t.match(/شهر\s*(\d{1,2})(?:\s*(?:سنه\s*)?(\d{4}))?(?!\d)/) ?? t.match(/(?:^|\s)(\d{1,2})\s*\/\s*(\d{4})/);
  if (num && Number(num[1]) >= 1 && Number(num[1]) <= 12) return pick(Number(num[1]), num[2] ? Number(num[2]) : undefined);
  return null;
}

// ---------- text helpers ----------

/** Arabic spelling folded so "أحمد"/"احمد" and "فاتورة"/"فاتوره" compare equal. */
export const norm = (s: string) =>
  latinDigits(s)
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.,]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

export const words = (s: string) => norm(s).split(" ").filter(Boolean);

/** The ways a word can appear with a stuck-on preposition: لأحمد، للأهرام، وأحمد. */
export function variants(w: string): string[] {
  const out = [w];
  if (w.length > 4 && w.startsWith("ال")) out.push(w.slice(2));
  if (w.length > 3 && /^[وفب]/.test(w)) out.push(w.slice(1));
  if (w.length > 3 && w.startsWith("ل")) out.push(w.slice(1));
  if (w.length > 4 && w.startsWith("لل")) out.push("ال" + w.slice(2), w.slice(2));
  if (w.length > 4 && /^[وفب]ال/.test(w)) out.push(w.slice(1));
  return out;
}

export const WEAK_FIRST = new Set(["شركه", "مؤسسه", "مصنع", "معرض", "الحاج", "حاج", "م", "ا", "مكتب", "محل", "دكتور", "د", "استاذ", "مهندس"]);

/**
 * Records whose name appears in the text. The best match wins: the whole name
 * beats its first two words, which beat the first word alone. Several records
 * tied on the best match are all returned (the card then asks which one).
 */
export function matchNames<T>(text: string, items: T[], name: (x: T) => string): T[] {
  const tw = words(text).map(variants);
  const hit = (phrase: string[]) => {
    for (let i = 0; i + phrase.length <= tw.length; i++) {
      if (phrase.every((p, j) => tw[i + j].includes(p) || (p.length > 4 && p.startsWith("ال") && tw[i + j].includes(p.slice(2))))) return true;
    }
    return false;
  };
  let best = 0;
  let found: T[] = [];
  for (const x of items) {
    const nw = words(name(x));
    if (!nw.length) continue;
    const tries: string[][] = [nw];
    if (nw.length > 2) tries.push(nw.slice(0, 2));
    if (nw.length > 1 && nw[0].length >= 3 && !WEAK_FIRST.has(nw[0])) tries.push([nw[0]]);
    if (nw.length > 1 && WEAK_FIRST.has(nw[0]) && nw[1].length >= 3) tries.push([nw[1]]);
    for (const p of tries) {
      if (!hit(p)) continue;
      // A whole name always outranks a part of a longer one.
      const score = p.length * 10 + (p === nw ? 5 : 0);
      if (score > best) {
        best = score;
        found = [x];
      } else if (score === best) found.push(x);
      break;
    }
  }
  return found;
}

/**
 * Consonants only, one letter per sound, so a name kept in English letters
 * ("Digi Print") and said in Arabic («ديجي برينت») compare equal.
 */
const SOUNDS: Record<string, string> = {
  ب: "b", p: "b", ت: "t", ط: "t", ث: "s", ج: "g", j: "g", غ: "g", ح: "h", خ: "h", د: "d", ض: "d", ذ: "z", ر: "r", ز: "z", ظ: "z",
  س: "s", ص: "s", ش: "s", ف: "f", v: "f", ق: "k", ك: "k", c: "k", q: "k", ل: "l", م: "m", ن: "n", ه: "h",
};
const sound = (w: string) =>
  [...w.replace(/ph/g, "f").replace(/sh|ch/g, "s").replace(/th/g, "t").replace(/ck/g, "k").replace(/[aeiouwyاويعء]/g, "")]
    .map((ch) => SOUNDS[ch] ?? ch)
    .join("")
    .replace(/(.)\1+/g, "$1");
const isLatin = (w: string) => /^[a-z]+$/.test(w);
const isArabic = (w: string) => /^[ء-ي]+$/.test(w);

/** Names said in the other alphabet: at least two words of the name, one after the other, with the same sounds. */
function matchSound<T>(text: string, items: T[], name: (x: T) => string): T[] {
  const tw = words(text);
  const hit = (from: (w: string) => boolean, to: (w: string) => boolean, nw: string[]) => {
    for (let n = 0; n + 2 <= nw.length; n++) {
      if (!from(nw[n]) || !from(nw[n + 1])) continue;
      const [a, b] = [sound(nw[n]), sound(nw[n + 1])];
      if (a.length + b.length < 4 || !a || !b) continue;
      for (let i = 0; i + 2 <= tw.length; i++) if (to(tw[i]) && to(tw[i + 1]) && variants(tw[i]).some((v) => sound(v) === a) && sound(tw[i + 1]) === b) return true;
    }
    return false;
  };
  return items.filter((x) => {
    const nw = words(name(x));
    return hit(isLatin, isArabic, nw) || hit(isArabic, isLatin, nw);
  });
}

/** A customer or a supplier named in the text, in either alphabet. */
export function matchParty<T>(text: string, items: T[], name: (x: T) => string): T[] {
  const m = matchNames(text, items, name);
  return m.length ? m : matchSound(text, items, name);
}

/**
 * The same, but sure: two words of the name, or the only real word it has.
 * For a full name off a transfer, where «محمد» in the middle proves nothing.
 */
export function sureParty<T>(text: string, items: T[], name: (x: T) => string): T[] {
  const real = (x: string) => words(x).filter((w) => !WEAK_FIRST.has(w));
  const said = real(text).map(variants);
  return matchParty(text, items, name).filter((x) => {
    const nw = real(name(x));
    const hits = nw.filter((w) => said.some((v) => v.includes(w))).length;
    return hits >= 2 || (nw.length === 1 && !!said[0]?.includes(nw[0])) || matchSound(text, [x], name).length > 0;
  });
}

export const THOUSAND = /^(الف|الاف|االف|k|ك)$/;

/**
 * The money amount in the text: "5000", "5,000", "٥ آلاف", "2.5 الف", "ألف",
 * "ألفين", "مليون". Serial numbers (#12, عميل 12) and month counts
 * ("على 3 شهور") are taken out first. The largest number wins.
 */
export function findAmount(text: string): number {
  const t = norm(text)
    .replace(/(?:#|(?:العميل|عميل|كود)\s*(?:رقم|نمره)?\s*#?)\s*\d{1,7}/g, " ")
    // «شيك رقم 123456», a phone or a transfer's reference: never money.
    .replace(/رقم\s*\d{3,}/g, " ")
    .replace(/(?<![\d.,])\d{10,}(?![\d.,])/g, " ")
    .replace(/\d+\s*(?:شهر|شهور|اشهر|اقساط|قسط)/g, " ")
    .replace(/(?:شهر|سنه)\s*\d+/g, " ")
    .replace(/\d{4}-\d{2}(?:-\d{2})?/g, " ")
    .replace(MONTH_YEAR_RE, " ")
    .replace(/يوم\s*\d{1,2}(?!\d)/g, " ")
    .replace(/\d{1,2}\s*\/\s*\d{4}/g, " ");
  const w = t.split(" ");
  let best = 0;
  for (let i = 0; i < w.length; i++) {
    const tok = w[i];
    const m = tok.match(/^(\d+(?:[.,]\d+)*)(k|ك)?$/);
    let v = 0;
    if (m) {
      const raw = m[1];
      // "5,000" is five thousand; "2,5" / "2.5" a decimal.
      v = /^\d{1,3}(,\d{3})+$/.test(raw) ? Number(raw.replace(/,/g, "")) : Number(raw.replace(",", "."));
      if (m[2] || THOUSAND.test(w[i + 1] ?? "")) v *= 1000;
      else if (/^مليون$/.test(w[i + 1] ?? "")) v *= 1_000_000;
    } else if (/^(الفين|الفان)$/.test(tok)) v = 2000;
    else if (tok === "الف" && !/^\d/.test(w[i - 1] ?? "")) v = 1000;
    else if (tok === "مليون" && !/^\d/.test(w[i - 1] ?? "")) v = 1_000_000;
    if (Number.isFinite(v) && v > best) best = v;
  }
  return Math.round(best * 100) / 100;
}

/** "على 3 شهور" → 3. */
export function findMonths(text: string): number {
  const m = norm(text).match(/(\d+)\s*(?:شهر|شهور|اشهر|اقساط|قسط)/);
  return m ? Math.min(60, Number(m[1])) : 0;
}

// ---------- intents ----------

const has = (t: string, re: RegExp) => re.test(t);

const RE_START = /(بدا|بدانا|بدينا|ابتدينا|هنبدا|نبدا|ابدا|دخل|دخلنا|نزلنا|نزل)\S*\s+(?:\S+\s+){0,3}?(تصنيع|التصنيع|انتاج|الانتاج|الورشه|المصنع)|(تصنيع|انتاج)\s+\S*\s*(بدا|اتبدا)/;
const RE_END = /(خلص|خلصنا|خلصت|انتهينا|انتهي|اتقفل|قفلنا)\S*\s+(?:\S+\s+){0,3}?(تصنيع|التصنيع|انتاج|الانتاج)|جاهز\S*\s+(?:لل)?تركيب|(تصنيع|انتاج)\s+\S*\s*(خلص|اتقفل)/;
/** "خلصنا تركيب عند أحمد" / "اتركب عند أحمد": the job is installed and handed over. */
const RE_INSTALLED = /(خلص|خلصنا|خلصت|انتهينا|كملنا|تم)\S*\s+(?:\S+\s+){0,2}?(تركيب|التركيب)(\s|$)|(^|\s)(اتركب|اتركبت|ركبنا|ركبناله|ركبنالها|سلمنا الشغل|اتسلم الشغل)(\s|$)/;
/** Buying equipment: a machine, a car, tools, furniture or a computer. */
const RE_ASSET_WORD = /(^|\s)[وبل]?(ال)?(مكنه|ماكينه|مكينه|ماكينات|مكن|عربيه|سياره|تروسيكل|ونش|موتوسيكل|فان|ميكروباص|كمبروسر|كمبريسور|مولد|شنيور|صاروخ|معدات|ميزان|تكييف|كمبيوتر|لابتوب|طابعه|دولاب|ترابيزه|كراسي|اثاث|جهاز)(\s|$)/;
const RE_BUY = /(^|\s)(اشترينا|اشترنا|اشتريت|اشتري|شرينا|شرا|شراء|جبنا|جبت)(\s|$)/;
/** Spending on equipment we already have is an expense, not a new asset. */
const RE_NOT_ASSET = /(صيانه|تصليح|اصلاح|عطل|غيار|بنزين|سولار|وقود|زيت|كاوتش|ترخيص|تامين|ايجار|نقل|نقله|مشوار|غسيل|(^|\s)[وب]?(ال)?(قسط|اقساط)(\s|$))/;
const RE_ON_CREDIT = /(اجل|بالاجل|علي الحساب|عالحساب|مدفعناش|مادفعناش|من غير ما ندفع|(^|\s)دين(\s|$))/;
const RE_INSTALLMENTS = /(تقسيط|بالقسط|(^|\s)[وب]?(ال)?(قسط|اقساط)(\s|$))/;

const RE_ADVANCE = /(^|\s)[وفب]?(سلفه|سلف|سلفيه|السلفه)(\s|$)/;
/** «دفعة مقدمة من أحمد 5000», «مقدم لمورد الصفوة 10000», «تحت الحساب» (0072). */
const RE_PREPAY = /((^|\s)[وكب]?(مقدمه|مقدم|مقدما|المقدم|المقدمه)(\s|$)|تحت الحساب)/;
const RE_COLLECT = /(حصلنا|حصلت|تحصيل|حصلنا|استلمنا|استلمت|قبضنا|قبضت|اتحصل|عربون|دفعلنا|دفع لنا|دفعولنا|ادانا|ادالنا|جالنا|وصلنا من|دفعه من|قسط من|حول لنا|حولنا من)/;
const RE_THEY_PAID = /(^|\s)(دفع|دفعوا|حول|حولوا|سدد|سددوا)(\s|$)/;
/** «وصل 8000 من أحمد», «دفعة 5000 من أحمد». */
const RE_CAME_FROM = /(^|\s)(وصل|وصلت|وصلنا|دفعه)\s+(\S+\s+){1,3}?من\s/;
const RE_PAY = /(دفعنا|دفعت|سددنا|سددت|سداد|سدد|ادينا|اديت|صرفنا|صرفت|اصرف|حولنا|حولت|اتصرف|اتدفع|مصروف|مصاريف|دفع)/;
const RE_QUERY = /(وضع\S*\s+المالي|الوضع|المركز المالي|ملخص|رصيد|ارصده|الخزن|معانا كام|فلوسنا|لينا كام|لينا فلوس|علينا|متحصلش|لم تحصل|مش متحصل|لم تسدد|متسددش|مستحق|مديونيه|ديون|سلف مفتوحه|السلف|التزامات|الالتزامات|السيوله|يغطي|هنغطي|نغطي)/;
const RE_CUSTODY = /(^|\s)[وبل]?(ال)?عهد(ه|ته|تي|تك|تهم|ات)?(\s|$)/;
const RE_CUSTODY_BACK = /(رجع|رجعت|رجعو|رد|ردت|رجعلنا|رجعنا|سلم الباقي|قفل)/;
const RE_CUSTODY_SPEND = /(صرف|اشتري|اشترى|دفع|جاب)/;
const RE_MONTHLY = /(كل شهر|شهري|شهريا|كل اول شهر|في الشهر)/;
const RE_SALARY = /(مرتب|مرتبات|رواتب|راتب|الماهيه|ماهيه|القبض)/;
const RE_BONUS = /(اوفر ?تايم|اوفرتايم|اوفر|ساعات اضافي|اضافي|حافز|حوافز|مكافاه|بونص)/;
const RE_DEDUCT = /(^|\s)(خصم|جزاء|خصمنا)(\s|$)/;
const RE_PURCHASE = /(استلمنا|استلمت|وصل|وصلت|وصلنا|جالنا|جات|اشترينا|اشترنا|توريد|اذن استلام|فاتوره|بضاعه|طلبيه)/;
const RE_MATERIALS = /(خامات|الخامات|احجز|حجز|نحجز|هنحتاج|محتاجين)/;
const RE_ISSUE = /(اصرف|صرف|نصرف|طلع|طلعنا|سلم|سلمنا|خرج|خرجنا|اخرج|خرجت)\s+(ال)?(خامات|الخامات|المحجوز)/;
/** «اصرف 6 بار بروفايل لشغلانة أحمد»: stock lines straight to a job, with no reservation (round 7). */
const RE_ISSUE_VERB = /(^|\s)[وف]?(اصرف|اصرفلي|صرفنا|نصرف|طلع|طلعنا|طلعلنا|سلم|سلمنا|خرج|خرجنا|اخرج|خرجت|خرجلنا)(\s|$)/;
/** A job named in the message: «شغلانة أحمد», «تعاقد أحمد», «طلب أحمد», «أوردر أحمد». */
const RE_JOB_WORD = /(^|\s)[وبلف]?(ال)?(شغلانه|شغلانات|شغلانته|شغلانتهم|تعاقد|طلب|طلبيه|اوردر|اوردار|مشروع)(\s|$)/;
/** «تكلفة شغلانة أحمد كام؟» / «شغلانة أحمد كلفتنا كام»: the job's cost so far. */
const RE_JOB_COST = /(تكلف\S*|تكاليف|كلف\S*|اتكلف\S*|صرفنا\s+كام|دخل\s+فيها\s+كام|هامش|مكسب)/;
const RE_PRODUCTION_Q = /(انتاج\S*|انتجنا|صنعنا|اتصنع|متر اتعمل)/;
const RE_SHORT_Q = /(النواقص|ناقص ايه|ايه الناقص|الناقص|نطلب ايه|اقتراح طلبيه|طلبيه المورد|نشتري ايه|محتاجين نشتري)/;
const RE_WAIT_Q = /(مين مستني|مستنيين|منتظرين|مستني بضاعه)/;

export const CATEGORY_WORDS: [RegExp, RegExp][] = [
  [/(نقل|نقله|نقلات|مواصلات|توصيل|شحن|عربيه|تروسيكل|ونش|اوبر|تاكسي|كاوتش)/, /(مواصلات|نقل)/],
  [/(كهربا|كهرباء|كهربه|نور)/, /كهرب/],
  [/(ايجار|الايجار)/, /ايجار/],
  [/(صيانه|تصليح|اصلاح|عطل|قطع غيار)/, /(صيانه|تصليح)/],
  [/(بنزين|سولار|وقود|جاز)/, /(وقود|بنزين)/],
  [/(مكتب|ورق|احبار|طباعه|قرطاسيه|انترنت|نت|تليفون|كارت شحن)/, /مكتب/],
  [/(اكل|غدا|فطار|عشا|شاي|بوفيه|ضيافه)/, /(ضيافه|بوفيه|اكل)/],
];

/** The expense category the words name, or null. */
export function namedCategory(t: string, cats: string[]): string | null {
  // A category written by its own name ("مصروف صيانة") wins.
  for (const c of cats) {
    const n = norm(c).replace(/^ال/, "");
    if (n.length >= 3 && t.includes(n)) return c;
  }
  for (const [word, cat] of CATEGORY_WORDS) {
    if (!word.test(t)) continue;
    const c = cats.find((x) => cat.test(norm(x)));
    if (c) return c;
  }
  return null;
}

export function guessCategory(t: string, cats: string[]): string {
  const c = namedCategory(t, cats);
  if (c) return c;
  return cats.find((c) => /اخري|متنوع|نثري/.test(norm(c))) ?? cats[0] ?? "";
}

/**
 * What a customer's money can go on: jobs he still owes on, then his open
 * quotations (a deposit), oldest first. Money from a customer who has one of
 * these goes on it, not as an advance (0074).
 */
export const owingOrders = (s: AppState, customerId: string) =>
  s.orders
    .filter((o) => o.customerId === customerId && (isSold(o) || o.status === "quotation") && o.total - o.paid > 0.005)
    .sort((a, b) =>
      isSold(a) !== isSold(b) ? (isSold(a) ? -1 : 1) : a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
    );

/** The database refuses production for a job with quotation lines whose drawings aren't confirmed (0062). */
export const needsDrawingsConfirmed = (o: { quote?: { lines?: unknown[] } | null; drawingsConfirmedAt?: string | null }) =>
  !!o.quote?.lines?.length && !o.drawingsConfirmedAt;

/** Jobs that can move to `stage` (approved → in production → ready). */
export const stageOrders = (s: AppState, customerId: string | null, stage: Stage) =>
  s.orders
    .filter(
      (o) =>
        (!customerId || o.customerId === customerId) &&
        (stage === "completed"
          ? o.status === "ready_for_installation" || o.status === "installing"
          : o.status === (stage === "in_production" ? "approved" : "in_production")),
    )
    // Production: jobs with confirmed drawings first, so the card doesn't open on one the database will refuse.
    .sort((a, b) => (stage === "in_production" ? Number(needsDrawingsConfirmed(a)) - Number(needsDrawingsConfirmed(b)) : 0) || (a.date < b.date ? -1 : 1));

/** Jobs materials are reserved/issued for: approved or in production. */
export const materialOrders = (s: AppState, customerId: string | null) =>
  s.orders
    .filter((o) => (!customerId || o.customerId === customerId) && (o.status === "approved" || o.status === "in_production"))
    .sort((a, b) => (a.date < b.date ? -1 : 1));

/** Open jobs of a customer an expense may be charged to. */
const openJobs = (s: AppState, customerId: string) =>
  s.orders.filter((o) => o.customerId === customerId && isOpen(o));

/** A supplier's unpaid invoices, oldest first: a payment settles them in that order. */
export const openPurchases = (s: AppState, supplierId: string) =>
  s.purchases
    .filter((p) => p.supplierId === supplierId && p.total - p.paid > 0.005)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt < b.createdAt ? -1 : 1));

export function allocate(s: AppState, supplierId: string, amount: number) {
  let left = amount;
  const parts: { purchaseId: string; date: string; amount: number; outstanding: number }[] = [];
  for (const p of openPurchases(s, supplierId)) {
    if (left <= 0.005) break;
    const out = p.total - p.paid;
    const a = Math.min(out, left);
    parts.push({ purchaseId: p.id, date: p.date, amount: Math.round(a * 100) / 100, outstanding: out });
    left -= a;
  }
  return { parts, over: Math.max(0, Math.round(left * 100) / 100) };
}

function pickCustomer(s: AppState, text: string): { id: string | null; ambiguous: string[] } {
  const serial = findSerial(text);
  if (serial) {
    const c = s.customers.find((x) => x.customerNo === serial.no);
    if (c) return { id: c.id, ambiguous: [] };
  }
  const m = matchParty(text, s.customers, (c) => c.name);
  if (m.length === 1) return { id: m[0].id, ambiguous: [] };
  return { id: null, ambiguous: m.map((c) => c.id) };
}

function pickOne<T extends { id: string }>(text: string, items: T[], name: (x: T) => string) {
  const m = matchNames(text, items, name);
  return m.length === 1 ? { id: m[0].id, ambiguous: [] as string[] } : { id: null, ambiguous: m.map((x) => x.id) };
}

const pickSupplier = (s: AppState, text: string) => {
  const m = matchParty(text, s.suppliers, (x) => x.name);
  return m.length === 1 ? { id: m[0].id, ambiguous: [] as string[] } : { id: null, ambiguous: m.map((x) => x.id) };
};

/** A word for goods or work («للزجاج»), not a name. */
export const isTrade = (x: string) => variants(x).some((v) => TRADE.has(v));
/** What a supplier sells, said beside his name («وليد زجاج») though it isn't in it. */
const TRADE = new Set(
  "زجاج ازاز قزاز الوميتال المونيوم الومنيوم حديد اكسسوار اكسسوارات خشب رخام سلك بليسيه كاوتش قطاع قطاعات بروفايل خامات مفصلات كوالين ستاير سيليكون مسامير نقل".split(" "),
);
const BARE_FILLER = /^(ج|جم|جنيه|جنيها|مصري|egp|le|الف|الاف|مليون|k|ل|الي|لي|بتاع|بتاعت|مبلغ|قيمه|يا|م)$/;
const NAME_LEAD = new Set([...WEAK_FIRST, "وكيل", "عم", "سيارات", "سيارت"]);
/** Below this a number beside a name is more likely a quantity («10 كومبين»). */
const BARE_MIN = 100;

/**
 * «55800 وليد زجاج»: an amount and a supplier's name and nothing else, the way
 * the messages reach the accountant. A trade word that isn't in his name is
 * allowed; a name that fits a customer or an employee just as well is not.
 */
export function bareSupplier(text: string, amount: number, s: AppState): string[] {
  if (amount < BARE_MIN) return [];
  const w = words(text);
  if (w.filter((x) => /\d/.test(x)).length !== 1) return [];
  const rest = w.filter((x) => !/\d/.test(x) && !BARE_FILLER.test(x));
  const core = rest.filter((x) => !isTrade(x));
  const inName = (list: string[], name: string) => {
    const nw = words(name);
    const lead = nw.filter((x) => !NAME_LEAD.has(x)).slice(0, 2);
    return list.every((x) => variants(x).some((v) => nw.includes(v))) && list.some((x) => variants(x).some((v) => lead.includes(v)));
  };
  if (!core.length) return s.suppliers.filter((x) => rest.length > 0 && words(x.name).join(" ") === rest.join(" ")).map((x) => x.id);
  let found = s.suppliers.filter((x) => inName(rest, x.name));
  if (!found.length && core.length < rest.length) return s.suppliers.filter((x) => inName(core, x.name)).map((x) => x.id);
  if (!found.length) found = matchSound(rest.join(" "), s.suppliers, (x) => x.name).filter(() => rest.length === 2);
  if (found.length && [...s.customers, ...s.employees.filter((e) => e.active)].some((x) => inName(rest, x.name))) return [];
  return found.map((x) => x.id);
}

/** «أحمد سحب 5000», «سحب شخصي 3000 لأحمد»: a partner's drawing. */
const RE_DRAW = /(^|\s)[وف]?(سحب|سحبت|سحبوا|سحبنا|مسحوبات|مسحوب)(\s|$)/;
const RE_PARTNER_WORD = /(شريك|شركا|شخصي|(^|\s)(ال)?ارباح(\s|$))/;
/** Who drew, or null when it is not a drawing: money moved between our own accounts («سحبنا 5000 من البنك») names nobody. */
function drawingOf(t: string, text: string, s: AppState): { person: string; ambiguous: string[] } | null {
  if (!RE_DRAW.test(t) || RE_CUSTODY.test(t) || RE_ADVANCE.test(t)) return null;
  const names = partnerNames(s).map((name) => ({ name }));
  const m = matchNames(text, names, (x) => x.name);
  if (m.length) return m.length === 1 ? { person: m[0].name, ambiguous: [] } : { person: "", ambiguous: m.map((x) => x.name) };
  if (RE_PARTNER_WORD.test(t)) return { person: "", ambiguous: [] };
  // No partner was ever named here: a drawing by someone who is none of ours is asked about on the card.
  const known = [...s.employees, ...s.customers, ...s.suppliers];
  return !names.length && /(^|\s)[وف]?(سحب|سحبت)(\s|$)/.test(t) && !matchNames(text, known, (x) => x.name).length && !/(^|\s)(من|الي|في)\s+(ال)?(بنك|خزنه|خزينه|محفظه|حساب|ماكينه)/.test(t) ? { person: "", ambiguous: [] } : null;
}

/** Scrap sold, or another income outside sales ("بعنا إسكراب بـ 3000 كاش"). */
const RE_SCRAP = /(اسكراب|سكراب|اسكرب|خرده|scrap)/;
const RE_OTHER_INCOME = /(اسكراب|سكراب|اسكرب|خرده|scrap|ايراد(ات)?\s+(اخر|اخري|تانيه|تاني)|دخل\s+(اخر|تاني))/;
/** «تصنيع للغير 45 متر 12 شباك بـ 18000 كاش»: windows made for someone else (0078). Not what we spent on it. */
const OTHERS = "(?:للغير|لغيرنا|[لب]?حساب\\s+(?:ال)?غير(?:نا)?)";
const RE_FOR_OTHERS = new RegExp(
  `(تصنيع|صنعنا|انتاج|مصنعيه)\\S*\\s+(?:\\S+\\s+){0,6}?${OTHERS}(\\s|$)|(^|\\s)${OTHERS}\\s+(?:\\S+\\s+){0,4}?(ال)?(تصنيع|مصنعيه)(\\s|$)`,
);
/** «وصل 8000 من إبراهيم مصنعية»: the price of making windows for someone else, when nothing says it is ours. */
const RE_LABOUR = /(^|\s)[وب]?(ال)?مصنعيه(\s|$)/;
const RE_LABOUR_IN = /(^|\s)(وصل|وصلت|وصلنا|جالنا|حصلنا|حصلت|استلمنا|استلمت|قبضنا|قبضت|حول لنا|قيمه|من)(\s|$)/;
const RE_WE_PAID = /(دفعنا|سددنا|صرفنا|صرفت|اصرف|ادينا|مصروف|مصاريف)/;
const RE_BOUGHT = /(اشترينا|شرينا|اشتري|شراء)/;
const isForOthers = (t: string) => RE_FOR_OTHERS.test(t) && !RE_WE_PAID.test(t) && !RE_BOUGHT.test(t);
/** «المصنعية» alone: money in, with no job, supplier or customer of ours in the message. */
const isLabourIncome = (t: string, text: string, s: AppState) => {
  if (!RE_LABOUR.test(t) || !RE_LABOUR_IN.test(t) || RE_WE_PAID.test(t) || RE_BOUGHT.test(t) || /(دفعت|سددت|حولت|تركيب|مورد|فاتوره)/.test(t) || RE_JOB_WORD.test(t)) return false;
  const sup = pickSupplier(s, text);
  return !sup.id && !sup.ambiguous.length && !findSerial(text) && !/(عميل)/.test(t) && !sureParty(text, s.customers, (c) => c.name).length;
};
const num = (v: string, k?: string) => Number(v) * (k ? 1000 : 1);

/** "2 طن" / "نص طن" / "500 كيلو" and "الطن بـ 6000" from a normalised message. */
export function otherIncomeWeights(t: string): { tons: number; pricePerTon: number } {
  let tons = 0;
  const tm = t.match(/(\d+(?:\.\d+)?)\s*(?:طن|اطنان|ton|t)(?![\p{L}])/u);
  const km = t.match(/(\d+(?:\.\d+)?)\s*(?:كيلو|كجم|كيلوجرام|kg)(?![\p{L}])/u);
  if (tm) tons = Number(tm[1]);
  else if (/(^|\s)(نص|نصف)\s*طن/.test(t)) tons = 0.5;
  else if (/(^|\s)ربع\s*طن/.test(t)) tons = 0.25;
  else if (/(^|\s)طن(\s|$)/.test(t)) tons = 1;
  else if (km) tons = Number(km[1]) / 1000;
  const pm = t.match(/(?:الطن|سعر\s+الطن)\s*(?:ب|بسعر|بـ)?\s*(\d+(?:\.\d+)?)\s*(الف|الاف|k)?/);
  return { tons: Math.round(tons * 1000) / 1000, pricePerTon: pm ? num(pm[1], pm[2]) : 0 };
}

/**
 * The m², windows and money of a "made for others" message. The quantities are
 * taken out before the money is looked for, so «45 متر» is never an amount.
 * «المتر بـ 400» with the metres gives the total.
 */
export function forOthersWork(text: string): { area: number; windows: number; amount: number } {
  // «٫» is the Arabic keyboard's decimal point; «9000 شهر 11» is 9000 for November's work, not 9000 months.
  const t = norm(text.replace(/٫/g, ".")).replace(/م²/g, "م2").replace(/شهر\s*\d{1,2}(?!\d)/g, " ");
  const am = t.match(/(\d+(?:\.\d+)?)\s*(?:متر|امتار|م2|م)(?![\p{L}\p{N}])(?:\s*مربع)?/u);
  const wm = t.match(/(\d+)\s*(?:شباك|شبابيك|قطعه|قطع|وحده|وحدات)(?![\p{L}])/u);
  const pm = t.match(/(?:المتر|سعر\s+المتر)\s*(?:ب|بسعر)?\s*(\d+(?:\.\d+)?)/);
  let rest = t;
  for (const m of [am, wm, pm]) if (m) rest = rest.replace(m[0], " ");
  const area = am ? Number(am[1]) : 0;
  // «وصل 5000 … قيمة المصنعية 8000»: what came in is the money, not the price of the work.
  const received = findAmount(rest.replace(/قيمه\s+(?:ال)?(?:مصنعيه|تصنيع)\s*(?:ب\s*)?\d[\d.,]*(?:\s*(?:الف|الاف|k)(?=\s|$))?/g, " "));
  const amount = received || findAmount(rest) || (pm ? Math.round(area * Number(pm[1]) * 100) / 100 : 0);
  return { area, windows: wm ? Number(wm[1]) : /(^|\s)شباكين(\s|$)/.test(t) ? 2 : 0, amount };
}

export function blankDraft(kind: MoneyKind, s: AppState): MoneyDraft {
  return {
    kind,
    amount: 0,
    date: todayISO(),
    accountId: null,
    note: "",
    category: guessCategory("", s.expenseCategories),
    orderId: null,
    customerId: null,
    supplierId: null,
    employeeId: null,
    months: 1,
    stage: "in_production",
    issueNow: true,
    month: thisMonth(),
    obligationId: null,
    oblName: "",
    oblKind: "other",
    dueDay: 1,
    endMonth: null,
    person: "",
    adj: "bonus",
    allEmployees: false,
    lines: [],
    paidNow: 0,
    assetName: "",
    assetCategory: "machines",
    assetPay: "account",
    oiKind: "scrap",
    tons: 0,
    pricePerTon: 0,
    area: 0,
    windows: 0,
    madeOn: todayISO(),
  };
}

/** The account named in the text ("من البنك", "كاش أحمد"), if exactly one. Custody accounts are matched by their holder elsewhere. */
function pickAccount(s: AppState, text: string): string | null {
  const active = s.accounts.filter((a) => a.active && a.kind !== "custody");
  const m = matchNames(text, active, (a) => a.name);
  return m.length === 1 ? m[0].id : null;
}

/** People who can hold custody: active employees and anyone already holding a custody account. */
export function custodyPeople(s: AppState): string[] {
  const names = new Set<string>();
  for (const e of s.employees) if (e.active) names.add(e.name);
  for (const a of s.accounts) if (a.kind === "custody" && a.holder.trim()) names.add(a.holder.trim());
  return [...names];
}

export const custodyAccountOf = (s: AppState, person: string) =>
  s.accounts.find((a) => a.kind === "custody" && norm(a.holder) === norm(person)) ?? null;

function pickPerson(s: AppState, text: string): { person: string; ambiguous: string[] } {
  const list = custodyPeople(s).map((n) => ({ id: n, name: n }));
  const m = matchNames(text, list, (x) => x.name);
  return m.length === 1 ? { person: m[0].name, ambiguous: [] } : { person: "", ambiguous: m.map((x) => x.name) };
}

// ---------- lines (invoice items / a job's materials) ----------

const UNIT_WORDS = "عود|اعواد|لوح|الواح|قطعه|قطع|علبه|علب|كرتونه|كراتين|حبه|حبات|طقم|اطقم|رول|لفه|لفات|شيكاره|كيس|اكياس|عدد|متر طولي|كيلو|جالون|بستله|سيت";

/** Splits a list ("20 عود بروفايل بـ 350\n5 لوح زجاج") into lines, matching items in the inventory. */
export function parseLines(text: string, s: AppState, withPrice: boolean): Line[] {
  const out: Line[] = [];
  const segs = latinDigits(text)
    .split(/\n|،|؛|;|:|(?:\s+و\s*)(?=\d)|,(?!\d{3})/)
    .map((x) => x.trim())
    .filter(Boolean);
  for (const seg of segs) {
    const t = norm(seg);
    if (!/\d/.test(t)) continue;
    let price = 0;
    let rest = t;
    if (withPrice) {
      const pm = t.match(/(?:^|\s)(?:بسعر|سعر|ب|بـ|ب\s|الواحد ب|للواحد)\s*(\d+(?:\.\d+)?)/) ?? t.match(/(\d+(?:\.\d+)?)\s*(?:ج|جنيه|للواحد|الواحد)(?:\s|$)/);
      if (pm) {
        price = Number(pm[1]);
        rest = t.replace(pm[0], " ");
      }
    }
    const qm = rest.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:${UNIT_WORDS})(?:\\s|$)`)) ?? rest.match(/^\s*(\d+(?:\.\d+)?)(?:\s|$)/) ?? rest.match(/(?:عدد|كميه)\s*(\d+(?:\.\d+)?)/) ?? rest.match(/(\d+(?:\.\d+)?)\s*$/) ?? (rest.match(/\d+(?:\.\d+)?/g)?.length === 1 ? rest.match(/(\d+(?:\.\d+)?)/) : null);
    if (!qm) continue;
    const qty = Number(qm[1]);
    if (!(qty > 0)) continue;
    const label = seg
      .replace(/^[\s\-•*]+/, "")
      .trim();
    const m = matchNames(rest, s.inventory, (i) => i.name);
    out.push({
      mode: m.length === 1 ? "item" : withPrice ? "new" : "item",
      itemId: m.length === 1 ? m[0].id : null,
      text: label.slice(0, 120),
      qty,
      price,
    });
  }
  return out;
}

/** "إنتاجنا الشهر ده"/"إنتاج نوفمبر" and the like: what is being asked, with no amount. */
const RE_UNDO = /^(?:لو سمحت\s+|ممكن\s+)?(امسح|امسحلي|الغي|الغيلي|شيل|احذف|امسح لي|كنسل|الغاء|مسح)\s+(.+)$/;
const RE_UNDO_WHAT = /(اخر|الحركه|اللي فات|اللي لسه|المصروف|مصروف|الدفعه|التحصيل|العهده|السلفه|المرتب|الفاتوره|الالتزام|الايصال|اللي سجلته|اللي اتسجل)/;
const RE_DOC = /(?:^|\s)(ايصال|اذن|استماره|وصل)\s+(?:صرف\s+)?(?:(مصروف|مصاريف|نقديه|مورد|المورد|لمورد|مرتب|المرتب|مرتبات|عهده|العهده|تحصيل|عميل|العميل|استلام|سلفه|السلفه)\s+)?(?:رقم\s*)?(\d+)\s*$/;
const RE_HISTORY = /(^|\s)(حركات|اخر حركات|اخر الحركات|كشف حساب|سجل)(\s|$)/;
/** «سجل دفعة للصفوة» asks to record a payment; «سجل الصفوة» / «كشف حساب» asks for the history. */
const RE_RECORD_ASK = /(^|\s)سجل(ي|لي|نا)?\s+(?!حساب|حركات)(\S+\s+)?(دفعه|مصروف|مصاريف|تحصيل|سلفه|فاتوره|قسط|مرتب|عهده|ايراد|صرف|مبلغ)/;
const RE_BRIEF = /(ملخص النهارده|ملخص اليوم|النهارده ايه|ايه المطلوب|المطلوب النهارده|ورايا ايه|ورانا ايه|عندنا ايه النهارده|ملخص الصبح|المطلوب مني)/;
const RE_CLOSE = /(قفله|تقفيل|نقفل|اقفل|قفل)\s*(ال)?شهر/;

/** The month a closing most likely means: the one just ended early in a month, else this one. */
function closeMonth(): string {
  const now = new Date();
  return now.getDate() <= 15 ? addMonths(thisMonth(), -1) : thisMonth();
}

/** Requests that are about saved movements, checked before any amount is read ("إيصال 15" is not 15 pounds). */
function findSpecial(t: string, text: string, s: AppState): Query | null {
  const ask = readAsk(text, s);
  if (ask) return ask;
  const u = t.match(RE_UNDO);
  if (u && RE_UNDO_WHAT.test(u[2])) {
    const w = u[2];
    const family = /مصروف|المصروف|مصاريف/.test(w)
      ? "expense"
      : /تحصيل|التحصيل/.test(w)
        ? "collect"
        : /فاتوره/.test(w)
          ? "purchase"
          : /مورد/.test(w)
            ? "supplier"
            : /عهد/.test(w)
              ? "custody"
              : /سلف/.test(w)
                ? "advance"
                : /مرتب/.test(w)
                  ? "salary"
                  : /سحب/.test(w)
                    ? "drawing"
                  : /التزام|قسط|ايجار/.test(w)
                    ? "obligation"
                    : null;
    return { q: "undo", family };
  }
  const d = t.match(RE_DOC);
  if (d) {
    const word = d[2] ?? "";
    const doc = /مصروف|مصاريف|نقديه/.test(word)
      ? "expense"
      : /مورد/.test(word)
        ? "supplier"
        : /مرتب/.test(word)
          ? "salary"
          : /عهد/.test(word)
            ? "custody"
            : /سلف/.test(word) || d[1] === "استماره"
              ? "advance"
              : /تحصيل|عميل|استلام/.test(word)
                ? "receipt"
                : d[1] === "اذن"
                  ? "expense"
                  : "receipt";
    return { q: "doc", doc, no: Number(d[3]) };
  }
  if (RE_JOB_COST.test(t) && (RE_JOB_WORD.test(t) || /(^|\s)(كام|قد\s+ايه)(\s|$)/.test(t)) && !RE_RECORD_ASK.test(t) && !/\d{3,}/.test(t.replace(/#?\d{4}\b/, ""))) {
    const c = pickCustomer(s, text);
    if (c.id || c.ambiguous.length || RE_JOB_WORD.test(t)) return { q: "jobCost", customerId: c.id, ambiguous: c.ambiguous };
  }
  if (RE_BRIEF.test(t)) return { q: "brief" };
  if (RE_CLOSE.test(t)) return { q: "close", month: findMonth(text, "past") ?? closeMonth() };
  if (RE_HISTORY.test(t) && !RE_CUSTODY.test(t) && !RE_RECORD_ASK.test(t)) {
    const found = [
      ...matchNames(text, s.customers, (c) => c.name).map((c) => ({ type: "customer" as const, id: c.id, name: c.name })),
      ...matchNames(text, s.suppliers, (c) => c.name).map((c) => ({ type: "supplier" as const, id: c.id, name: c.name })),
      ...matchNames(text, s.employees, (c) => c.name).map((c) => ({ type: "employee" as const, id: c.id, name: c.name })),
    ];
    if (found.length === 1) return { q: "history", party: found[0] };
    if (found.length > 1) return { q: "historyAmbiguous", names: found.map((f) => f.name) };
  }
  return null;
}

function findQuery(t: string, text: string, s: AppState): Query | null {
  if (RE_CUSTODY.test(t) && /(كام|فيها|فيه|رصيد|باقي|معاه|معاها|حساب|كشف)/.test(t)) {
    return { q: "custody", person: pickPerson(s, text).person };
  }
  if (RE_WAIT_Q.test(t)) return { q: "waiting" };
  if (RE_SHORT_Q.test(t)) return { q: "shortages" };
  if (RE_PRODUCTION_Q.test(t) && !RE_START.test(t) && !RE_END.test(t)) {
    return { q: "production", month: findMonth(text, "past") ?? thisMonth() };
  }
  return null;
}

/** What the money message is, and its draft. `hint` forces a kind (from the AI). */
export function parseMoney(text: string, s: AppState, hint?: MoneyKind | "position" | ""): Parsed {
  const t = norm(text);
  // «سجل مورد جديد …», before «سجل» is read as asking for a history.
  const added = hint ? null : readNewSupplier(text, s);
  if (added) return { type: "draft", ...added };
  const others = isForOthers(t) || ((!hint || hint === "otherIncome" || hint === "collect") && isLabourIncome(t, text, s)) ? forOthersWork(text) : null;
  const amount = others ? others.amount : findAmount(text);

  let kind: MoneyKind | null = null;
  let stage: Stage = "in_production";
  let prepay = false;
  // «لمورد جديد النور»: none of ours, though we may have a name like his.
  const newSup = saysNewSupplier(t);
  let supplier = newSup ? { id: null, ambiguous: [] as string[] } : pickSupplier(s, text);
  const employee = pickOne(text, s.employees.filter((e) => e.active), (x) => x.name);
  const activeObl = s.fixedObligations.filter((o) => o.active);
  const obligation = pickOne(text, activeObl, (x) => x.name);
  const allLines = parseLines(text, s, false);
  const hasLines = allLines.length > 0;
  // Lines that are stock items (withPrice=false keeps mode "item" even when unmatched).
  const stockLines = allLines.filter((l) => l.itemId);
  const jobNamed = has(t, RE_JOB_WORD);

  if (hint === "position") return { type: "position", sections: querySections(t) };
  if (!hint) {
    const sp = findSpecial(t, text, s);
    if (sp) return { type: "query", query: sp };
  }
  if (!hint && amount <= 0 && !others?.area) {
    const q = findQuery(t, text, s);
    if (q) return { type: "query", query: q };
  }
  const assetWord = amount >= ASSET_MIN_COST && has(t, RE_ASSET_WORD) && !has(t, RE_MONTHLY);
  const buysAsset = assetWord && has(t, RE_BUY) && !has(t, /(صيانه|تصليح|اصلاح|غيار)/);
  // Before the hint and the production words: «خلصنا تصنيع للغير» is not a job's stage.
  const draw = !hint && amount > 0 ? drawingOf(t, text, s) : null;
  if (others) kind = "otherIncome";
  else if (hint) kind = hint;
  else if (draw) kind = "drawing";
  else if (has(t, RE_END)) {
    kind = "stage";
    stage = "ready_for_installation";
  } else if (has(t, RE_INSTALLED)) {
    kind = "stage";
    stage = "completed";
  } else if (has(t, RE_START)) kind = "stage";
  else if (has(t, RE_ISSUE)) kind = "issue";
  else if (has(t, RE_ISSUE_VERB) && stockLines.length && !supplier.id && pickCustomer(s, text).id) kind = "issue";
  // «دفعنا 5000 للمورد الشرق للخامات»: a word of his name, not materials to reserve.
  else if (has(t, RE_MATERIALS) && (hasLines || /\n/.test(text)) && !supplier.id && !(saysSupplier(t) && has(t, /(دفعنا|دفعت|سددنا|سددت|حولنا|حولت)/))) kind = "materials";
  else if (amount > 0 && has(t, RE_CUSTODY)) {
    kind = has(t, RE_CUSTODY_BACK) ? "custodyBack" : has(t, /(من|في)\s+(ال)?عهد/) && has(t, RE_CUSTODY_SPEND) ? "custodySpend" : "custodyOut";
  } else if (buysAsset) kind = "asset";
  else if (amount > 0 && has(t, RE_OTHER_INCOME) && !has(t, RE_BOUGHT)) kind = "otherIncome";
  else if (amount > 0 && has(t, RE_MONTHLY) && !has(t, RE_ADVANCE) && !has(t, RE_SALARY)) kind = "obligationAdd";
  else if ((obligation.id || obligation.ambiguous.length) && (has(t, RE_PAY) || amount <= 0)) kind = "obligationPay";
  else if (has(t, RE_SALARY) && (has(t, RE_PAY) || /(قبضنا|قبض)/.test(t)) && !has(t, RE_BONUS)) kind = "salary";
  else if (amount > 0 && (has(t, RE_BONUS) || (has(t, RE_DEDUCT) && employee.id))) kind = "payrollAdj";
  // «زجاج شغلانة أحمد من مورد الزجاج بـ 4000»: a supplier's bill charged to a job, not into stock.
  else if ((supplier.id || supplier.ambiguous.length) && jobNamed && !has(t, /(دفعنا|سددنا|حولنا|سداد|سددت|دفعت)/) && pickCustomer(s, text).id) kind = "purchase";
  else if ((supplier.id || supplier.ambiguous.length || newSup || /المورد/.test(t)) && has(t, RE_PURCHASE) && !/(دفعنا|سددنا|حولنا)\s+\d/.test(t)) kind = "purchase";
  // An advance from a customer or to a supplier, before a job / an invoice (0072).
  else if (amount > 0 && has(t, RE_PREPAY) && !has(t, RE_ADVANCE)) {
    kind = supplier.id || supplier.ambiguous.length || newSup || /(للمورد|المورد)/.test(t) ? "supplier" : "collect";
    prepay = true;
  } else if (amount > 0 && has(t, RE_ADVANCE)) kind = "advance";
  else if (amount > 0 && has(t, RE_COLLECT)) kind = "collect";
  // "العميل أحمد دفع 3000": a customer named, paying us.
  else if (amount > 0 && (has(t, RE_THEY_PAID) || has(t, RE_CAME_FROM)) && !supplier.id && !supplier.ambiguous.length && pickCustomer(s, text).id) kind = "collect";
  else if (amount > 0 && (supplier.id || supplier.ambiguous.length) && (has(t, RE_PAY) || /مورد/.test(t))) kind = "supplier";
  else if (amount > 0 && (newSup || /(للمورد|المورد)/.test(t))) kind = "supplier";
  // «دفعنا 5000 لمورد النور», who is not in the app; «300 نقل لمورد …» stays an expense.
  else if (amount > 0 && saysSupplier(t) && has(t, RE_PAY) && !namedCategory(t, s.expenseCategories)) kind = "supplier";
  else if (amount > 0 && has(t, RE_PAY)) kind = "expense";
  else if (amount <= 0 && has(t, RE_QUERY)) return { type: "position", sections: querySections(t) };

  // «55800 وليد زجاج»: an amount and a supplier. Money to him if we owe him, else ask.
  if (!kind) {
    const bare = bareSupplier(text, amount, s);
    if (bare.length === 1 && !openPurchases(s, bare[0]).length) return { type: "askSupplier", supplierId: bare[0], amount, text: text.trim() };
    if (bare.length) {
      kind = "supplier";
      supplier = bare.length === 1 ? { id: bare[0], ambiguous: [] } : { id: null, ambiguous: bare };
    }
  }

  // Equipment of 5,000 or more is an asset (depreciated), not a month's expense or stock.
  if ((kind === "expense" || kind === "purchase") && assetWord && (buysAsset || !has(t, RE_NOT_ASSET))) kind = "asset";
  if (!kind) return { type: "unknown", amount };
  // Saving the fingerprint sheet rewrites a month's bonus/deduction, so an
  // overtime or deduction typed here would be silently lost: point to the sheet.
  if (kind === "payrollAdj") return { type: "payrollMoved" };

  const d = blankDraft(kind, s);
  // The AI says only the kind: an advance still shows in the words.
  if (prepay || ((kind === "collect" || kind === "supplier") && has(t, RE_PREPAY))) d.prepay = true;
  d.amount = kind === "stage" || kind === "materials" || kind === "issue" || kind === "salary" ? 0 : amount;
  d.accountId = pickAccount(s, text);
  if (/(^|\s)(امبارح|امس|البارح)(\s|$)/.test(t)) {
    d.date = addDaysISO(todayISO(), -1);
  }
  d.stage = hint === "stage" ? (has(t, RE_END) ? "ready_for_installation" : has(t, RE_INSTALLED) ? "completed" : "in_production") : stage;
  const ambiguous: string[] = [];
  const named = findMonth(text, "past");

  switch (kind) {
    case "drawing":
      d.person = draw?.person ?? "";
      ambiguous.push(...(draw?.ambiguous ?? []));
      break;
    case "supplier":
      d.supplierId = supplier.id;
      ambiguous.push(...supplier.ambiguous);
      // «… للمورد النور وليه عندنا 12000»: what we owed a man we don't have is not what we paid him.
      if (!supplier.id && !supplier.ambiguous.length) d.amount = withoutOwed(text)?.amount ?? d.amount;
      break;
    case "advance":
      d.employeeId = employee.id;
      ambiguous.push(...employee.ambiguous);
      d.months = findMonths(text) || 1;
      break;
    case "collect":
    case "stage":
    case "expense":
    case "materials":
    case "issue": {
      const c = pickCustomer(s, text);
      // An expense names a customer only when it is charged to their job.
      d.customerId = c.id;
      if (kind !== "expense") ambiguous.push(...c.ambiguous);
      if (c.id) {
        const list =
          kind === "collect"
            ? owingOrders(s, c.id)
            : kind === "stage"
              ? stageOrders(s, c.id, d.stage)
              : kind === "expense"
                ? openJobs(s, c.id)
                : materialOrders(s, c.id);
        // «دفعة مقدمة» from a customer who already has a job or a quotation goes on it (0074).
        if (kind === "collect" && list.length) d.prepay = false;
        if (!(kind === "collect" && d.prepay) && (list.length === 1 || (kind === "collect" && list.length))) d.orderId = list[0].id;
      }
      if (kind === "expense") d.category = guessCategory(t, s.expenseCategories);
      if (kind === "materials") d.lines = parseLines(text, s, false);
      // Issue: stock lines straight to the job; none = issue what is reserved for it.
      // Unmatched lines stay only when the message really lists items («اصرف 6 بار …»).
      if (kind === "issue") d.lines = has(t, RE_ISSUE) ? stockLines : allLines;
      break;
    }
    case "obligationPay": {
      d.obligationId = obligation.id;
      ambiguous.push(...obligation.ambiguous);
      d.month = named ?? thisMonth();
      const o = activeObl.find((x) => x.id === obligation.id);
      if (o) {
        if (!(amount > 0)) d.amount = Math.max(0, o.amount - paidFor(s, o.id, d.month));
        d.accountId = d.accountId ?? o.accountId;
        d.category = o.category || d.category;
      }
      break;
    }
    case "obligationAdd": {
      d.oblKind = /قسط|اقساط/.test(t) ? "installment" : /ايجار/.test(t) ? "rent" : /اشتراك/.test(t) ? "subscription" : "other";
      const day = t.match(/يوم\s*(\d{1,2})(?!\d)/);
      d.dueDay = day ? Math.min(31, Math.max(1, Number(day[1]))) : 1;
      const until = t.match(new RegExp(`(?:لحد|لغايه|حتي|الي|ل)\\s*(?:شهر\\s*)?((?:${MONTH_WORD})(?:\\s*\\d{4})?|\\d{1,2}\\s*\\/\\s*\\d{4})`));
      d.endMonth = until ? findMonth(until[1], "future") : null;
      const count = t.match(/(\d+)\s*(?:قسط|اقساط|شهر|شهور)/);
      if (!d.endMonth && count && d.oblKind === "installment") d.endMonth = addMonths(thisMonth(), Number(count[1]) - 1);
      d.month = thisMonth();
      d.oblName = obligationName(text);
      d.category = guessCategory(t, s.expenseCategories);
      break;
    }
    case "custodyOut":
    case "custodySpend":
    case "custodyBack": {
      const p = pickPerson(s, text);
      d.person = p.person;
      ambiguous.push(...p.ambiguous);
      if (kind === "custodySpend") d.category = guessCategory(t, s.expenseCategories);
      break;
    }
    case "salary":
      d.month = named ?? thisMonth();
      d.employeeId = employee.id;
      d.allEmployees = !employee.id && !employee.ambiguous.length;
      ambiguous.push(...employee.ambiguous);
      break;
    case "asset": {
      d.supplierId = supplier.id;
      ambiguous.push(...supplier.ambiguous);
      d.assetCategory = assetCategoryOf(t);
      d.assetPay = has(t, RE_INSTALLMENTS) ? "installment" : has(t, RE_ON_CREDIT) ? "supplier" : "account";
      d.assetName = assetNameOf(text, s, supplier.id);
      break;
    }
    case "otherIncome": {
      if (others) {
        d.oiKind = "for_others";
        d.area = others.area;
        d.windows = others.windows;
        // «شغل شهر 11»: made in an earlier month than the money.
        d.madeOn = named && named < d.date.slice(0, 7) ? addDaysISO(`${addMonths(named, 1)}-01`, -1) : d.date;
        break;
      }
      d.oiKind = has(t, RE_SCRAP) ? "scrap" : "other";
      const w = otherIncomeWeights(t);
      d.tons = w.tons;
      if (w.tons > 0 && w.pricePerTon > 0) {
        d.pricePerTon = w.pricePerTon;
        d.amount = Math.round(w.tons * w.pricePerTon * 100) / 100;
      } else if (w.tons > 0 && amount > 0) d.pricePerTon = Math.round((amount / w.tons) * 100) / 100;
      break;
    }
    case "purchase": {
      d.supplierId = supplier.id;
      ambiguous.push(...supplier.ambiguous);
      d.lines = parseLines(withoutName(text, supplier.id ? s.suppliers.find((x) => x.id === supplier.id)?.name : undefined), s, true).filter((l) => l.price > 0 || l.mode === "item");
      const paid = t.match(/(?:دفعنا|ودفعنا|مدفوع|اتدفع|دفعت)\s*(?:منها|منهم)?\s*(\d+(?:\.\d+)?)\s*(الف|الاف)?/);
      d.paidNow = paid ? Number(paid[1]) * (paid[2] ? 1000 : 1) : 0;
      // A total with no item lines (e.g. "فاتورة الأهرام 12 ألف") is kept as one line.
      d.amount = d.lines.length ? 0 : amount;
      // A bill for one job (glass, aluminium…): every line goes on the job, none into stock.
      if (jobNamed) {
        const c = pickCustomer(s, text);
        if (c.id) {
          d.customerId = c.id;
          const jobs = openJobs(s, c.id);
          if (jobs.length === 1) d.orderId = jobs[0].id;
          d.lines = d.lines.map((l) => {
            // A glass type named on the line (a per-job item, 0064): its price will follow this bill.
            const j = l.qty > 0 && l.price > 0 ? jobItemIn(s, l.text) : null;
            return j ? { ...l, mode: "item" as const, itemId: j.id, text: j.name } : { ...l, mode: "none" as const, itemId: null };
          });
          if (!d.lines.length && amount > 0) {
            // "زجاج شفاف 12 متر 5400": metres given, so it is 12 m² at 450.
            const j = jobItemIn(s, text);
            const m2 = Number(t.match(/(\d+(?:\.\d+)?)\s*(?:متر|م2|م ?مربع)/)?.[1] ?? 0);
            d.lines =
              j && m2 > 0
                ? [{ mode: "item", itemId: j.id, text: j.name, qty: m2, price: Math.round((amount / m2) * 100) / 100 }]
                : [{ mode: "none", itemId: null, text: j?.name ?? jobBuyText(t), qty: 1, price: amount }];
            d.amount = 0;
          }
        }
      }
      break;
    }
  }
  d.ambiguous = ambiguous.length ? ambiguous : undefined;
  d.note = text.trim().slice(0, 200);
  return { type: "draft", draft: d };
}

/**
 * The per-job item (glass type) the words name, if one: the longest name
 * found (without its leading "زجاج"), double only when the words say double.
 */
export function jobItemIn(s: AppState, text: string) {
  const t = ` ${norm(text)} `;
  const dbl = /\s(دبل|دبول|مزدوج|double)\s/.test(t);
  let best: { id: string; name: string } | null = null;
  let bestLen = 0;
  for (const j of s.jobItems ?? []) {
    let core = norm(j.name).replace(/^(زجاج|ازاز|قزاز)\s+/, "");
    const isDbl = /\s(دبل|مزدوج)$/.test(core);
    core = core.replace(/\s(دبل|مزدوج)$/, "").trim();
    if (!core || isDbl !== dbl || !t.includes(` ${core} `)) continue;
    if (core.length > bestLen) {
      best = j;
      bestLen = core.length;
    }
  }
  return best;
}

/** What a job's bill with no item lines was for, in a word. */
function jobBuyText(t: string): string {
  if (/زجاج|ازاز|قزاز/.test(t)) return "زجاج";
  if (/سلك|بليسيه/.test(t)) return "سلك";
  if (/اكسسوار|كوالين|مفصلات/.test(t)) return "اكسسوار";
  if (/حديد|تقويه/.test(t)) return "حديد";
  if (/المونيوم|الومنيوم/.test(t)) return "ألومنيوم";
  if (/تركيب|مصنعيه/.test(t)) return "تركيب";
  return "مشتريات";
}

/** Which kind of fixed asset the words point to (machines when unsure). */
export function assetCategoryOf(t: string): AssetCategory {
  if (/(عربيه|سياره|تروسيكل|ونش|موتوسيكل|فان|ميكروباص|نص نقل|ربع نقل)/.test(t)) return "vehicles";
  if (/(شنيور|صاروخ|عده|عدد|كمبروسر|كمبريسور|مولد|ميزان|سلم|ليزر)/.test(t)) return "tools";
  if (/(تكييف|كمبيوتر|لابتوب|طابعه|دولاب|ترابيزه|كراسي|كرسي|مكتب|اثاث|شاشه|تلاجه|ثلاجه)/.test(t)) return "furniture";
  return "machines";
}

/** The asset's name: the message without the amount, the buying/paying words, the supplier and the account. */
function assetNameOf(text: string, s: AppState, supplierId: string | null): string {
  let x = latinDigits(text);
  const sup = s.suppliers.find((y) => y.id === supplierId)?.name;
  if (sup) x = x.replace(sup, " ");
  for (const a of s.accounts) if (a.name.trim().length >= 3) x = x.replace(a.name, " ");
  x = x
    .replace(/\d[\d,.]*\s*(?:ألف|الف|آلاف|الاف|ج\.?م|جنيه|ج)?/g, " ")
    .replace(/(?<=^|\s)(?:اشترينا|اشترنا|اشتريت|اشترى|اشتري|شرينا|جبنا|جبت|بـ|ب|من|عند|على|علي|في|و|كاش|نقدي|نقداً|دفعنا|آجل|اجل|بالآجل|بالاجل|الحساب|حساب|بالتقسيط|تقسيط|بالقسط|أقساط|اقساط|المورد|مورد|بسعر|تمنها|تمنه|سعرها|سعره)(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return x.slice(0, 60);
}

/** The obligation's name: the message without the amount, the schedule and filler words. */
function obligationName(text: string): string {
  const name = latinDigits(text)
    .replace(/\d[\d,.]*\s*(?:ألف|الف|آلاف|الاف|ج|جنيه)?/g, " ")
    .replace(new RegExp(`(?:لحد|لغاية|لغايه|حتى|حتي)\\s*(?:شهر\\s*)?(?:${MONTH_NAMES.flat().join("|")}|يونيه|أبريل|أغسطس|أكتوبر)?`, "g"), " ")
    .replace(/(?:يونيو|يونيه|يوليو|يوليه|يناير|فبراير|مارس|أبريل|ابريل|مايو|أغسطس|اغسطس|سبتمبر|أكتوبر|اكتوبر|نوفمبر|ديسمبر)/g, " ")
    .replace(/(?:عندنا|عندينا|ضيف|ضيفي|سجل|سجّل|التزام|جديد|ثابت|كل\s+أول\s+شهر|كل\s+اول\s+شهر|كل\s+شهر|شهرياً|شهريا|شهري|في\s+الشهر|يوم|أقساط|اقساط|شهور|شهر|بنده?فع|بيندفع|ندفع|بندفع|بيتدفع)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return name.slice(0, 80);
}

function querySections(t: string): Section[] {
  const out: Section[] = [];
  if (/(رصيد|ارصده|الخزن|معانا كام|فلوسنا)/.test(t)) out.push("cash");
  if (/(لينا|متحصلش|لم تحصل|مش متحصل|العملاء|تعاقدات)/.test(t)) out.push("recv");
  if (/(علينا|الموردين|للموردين|لم تسدد|متسددش)/.test(t)) out.push("pay");
  if (/(سلف)/.test(t)) out.push("adv");
  if (/(التزام|السيوله|يغطي|نغطي|هنغطي)/.test(t)) out.push("liq");
  return out.length ? out : ["cash", "recv", "pay", "adv", "liq"];
}

// ---------- salaries ----------

export interface SalaryRow {
  employeeId: string;
  name: string;
  /** Existing payroll row, or null: one is created from the base salary. */
  entryId: string | null;
  net: number;
  advanceDeduction: number;
  fromBase: boolean;
}

/** Who gets paid by a salary draft: one employee, or everyone still unpaid that month. */
export function salaryRows(s: AppState, d: MoneyDraft): SalaryRow[] {
  const emps = s.employees.filter((e) => e.active && (d.allEmployees || e.id === d.employeeId));
  const rows: SalaryRow[] = [];
  for (const e of emps) {
    const row = s.payroll.find((r) => r.employeeId === e.id && r.month === d.month);
    if (row?.paidAt) continue;
    if (row) {
      rows.push({ employeeId: e.id, name: e.name, entryId: row.id, net: Math.max(0, payrollNet(row)), advanceDeduction: row.advanceDeduction, fromBase: false });
    } else {
      const adv = Math.max(0, Math.min(suggestedAdvanceDeduction(s, e.id, d.month), e.baseSalary));
      rows.push({ employeeId: e.id, name: e.name, entryId: null, net: e.baseSalary - adv, advanceDeduction: adv, fromBase: true });
    }
  }
  return rows;
}

// ---------- what a draft still needs ----------

export type Missing =
  | "amount"
  | "account"
  | "customer"
  | "order"
  | "supplier"
  | "employee"
  | "category"
  | "noPurchase"
  | "over"
  | "months"
  | "obligation"
  | "oblName"
  | "person"
  | "noCustody"
  | "custodyOver"
  | "nobodyToPay"
  | "lines"
  | "lineItem"
  | "nothingReserved"
  | "issueShort"
  | "issueHasReserved"
  | "perJobNeedsJob"
  | "job"
  | "drawingsNotConfirmed"
  | "sameAccount"
  | "assetName"
  | "assetMin"
  | "assetInstallment"
  | "forOthersBoth"
  | "forOthersDate"
  | "supName"
  | "supSame"
  | "partner";

const NO_MONEY: MoneyKind[] = ["stage", "materials", "issue", "salary", "payrollAdj", "obligationAdd", "asset", "supplierAdd"];

/** The card for this customer: with the job or quotation his money, stage or materials go on. */
export function withCustomer(d: MoneyDraft, customerId: string, s: AppState): MoneyDraft {
  const list =
    d.kind === "collect" ? owingOrders(s, customerId) : d.kind === "stage" ? stageOrders(s, customerId, d.stage) : d.kind === "materials" || d.kind === "issue" ? materialOrders(s, customerId) : [];
  const onJob = d.kind === "collect" && list.length > 0;
  return {
    ...d,
    customerId,
    ambiguous: undefined,
    ...(onJob && d.prepay ? { prepay: false } : {}),
    orderId: d.prepay && !onJob ? null : list.length === 1 || onJob ? list[0].id : null,
  };
}

/**
 * A follow-up message for a card that still misses something («دفعة للصفوة»
 * then «5000 من الخزنة»): fills what the card is missing, and only that.
 * `heardAmount` is the AI's amount for a voice note («خمسة آلاف»).
 * null when the message adds nothing the card needs.
 */
export function fillDraft(d: MoneyDraft, text: string, s: AppState, heardAmount = 0): MoneyDraft | null {
  if (d.kind === "supplierAdd") return fillSupplier(d, text);
  const missing = new Set(draftProblems(d, s));
  if (!missing.size) return null;
  const t = norm(text);
  const out: MoneyDraft = { ...d };
  let changed = false;
  const others = d.kind === "otherIncome" && d.oiKind === "for_others" ? forOthersWork(text) : null;
  if (others && !d.area && others.area) {
    out.area = others.area;
    changed = true;
  }
  if (others && !d.windows && others.windows) {
    out.windows = others.windows;
    changed = true;
  }
  if (missing.has("amount")) {
    const a = (others ? others.amount : findAmount(text)) || heardAmount;
    if (a > 0) {
      out.amount = a;
      changed = true;
    }
  }
  if (missing.has("account")) {
    const a = pickAccount(s, text);
    if (a) {
      out.accountId = a;
      changed = true;
    }
  }
  if (missing.has("supplier")) {
    const p = pickSupplier(s, text);
    if (p.id) {
      out.supplierId = p.id;
      out.ambiguous = undefined;
      changed = true;
    }
  }
  if (missing.has("employee")) {
    const p = pickOne(text, s.employees.filter((e) => e.active), (x) => x.name);
    if (p.id) {
      out.employeeId = p.id;
      out.ambiguous = undefined;
      changed = true;
    }
  }
  if (missing.has("customer")) {
    const c = pickCustomer(s, text);
    if (c.id) {
      Object.assign(out, withCustomer(out, c.id, s));
      changed = true;
    }
  }
  // «مقدم» answering «which order?» or «no open invoices»: it's an advance (0072).
  if ((missing.has("order") && d.kind === "collect") || (missing.has("noPurchase") && d.kind === "supplier")) {
    if (has(t, RE_PREPAY)) {
      out.prepay = true;
      out.orderId = null;
      changed = true;
    }
  }
  if (missing.has("person")) {
    const p = pickPerson(s, text);
    if (p.person) {
      out.person = p.person;
      out.ambiguous = undefined;
      changed = true;
    }
  }
  if (missing.has("partner")) {
    const m = matchNames(text, partnerNames(s).map((name) => ({ name })), (x) => x.name);
    if (m.length === 1) {
      out.person = m[0].name;
      out.ambiguous = undefined;
      changed = true;
    }
  }
  if (missing.has("category")) {
    const c = s.expenseCategories.find((x) => x && t.includes(norm(x)));
    if (c) {
      out.category = c;
      changed = true;
    }
  }
  return changed ? out : null;
}

export function draftProblems(d: MoneyDraft, s: AppState): Missing[] {
  const out: Missing[] = [];
  if (d.kind === "supplierAdd") {
    if (!d.sup?.name.trim()) out.push("supName");
    if (similarSuppliers(d, s).length) out.push("supSame");
    return out;
  }
  const needsMoney = !NO_MONEY.includes(d.kind) && d.kind !== "purchase";
  if ((needsMoney || d.kind === "payrollAdj" || d.kind === "obligationAdd") && !(d.amount > 0)) out.push("amount");
  const anyAccount = s.accounts.some((a) => a.active && a.kind !== "custody");
  const needsAccount = (needsMoney && d.kind !== "custodySpend") || d.kind === "salary" || (d.kind === "purchase" && d.paidNow > 0);
  if (needsAccount && !d.accountId && anyAccount) out.push("account");
  if ((d.kind === "expense" || d.kind === "custodySpend") && !d.category) out.push("category");
  if (d.kind === "collect" || d.kind === "stage" || d.kind === "materials" || d.kind === "issue") {
    if (!d.customerId) out.push("customer");
    else if (!d.orderId && !(d.kind === "collect" && d.prepay)) out.push("order");
    if (d.kind === "collect" && d.orderId && !d.prepay) {
      const o = s.orders.find((x) => x.id === d.orderId);
      if (o && d.amount > o.total - o.paid + 0.005) out.push("over");
    }
    if (d.kind === "issue" && d.lines.length) {
      // Straight from stock to the job: each line needs its item and enough free stock.
      if (d.lines.some((l) => !l.itemId || !(l.qty > 0))) out.push("lineItem");
      else if (issuePlan(s, d).some((p) => p.short > 0)) out.push("issueShort");
      if (d.orderId && d.lines.some((l) => s.materialReservations.some((r) => r.orderId === d.orderId && r.itemId === l.itemId && r.reserved > 0)))
        out.push("issueHasReserved");
    } else if (d.kind === "issue" && d.orderId && !s.materialReservations.some((r) => r.orderId === d.orderId && r.reserved > 0)) out.push("nothingReserved");
    if (d.kind === "stage" && d.stage === "in_production" && d.orderId) {
      const o = s.orders.find((x) => x.id === d.orderId);
      if (o && needsDrawingsConfirmed(o)) out.push("drawingsNotConfirmed");
    }
  }
  if (d.kind === "supplier") {
    if (!d.supplierId) out.push("supplier");
    else if (d.prepay) {
      // An advance (0072): no invoice needed.
    } else if (!openPurchases(s, d.supplierId).length) out.push("noPurchase");
    else if (allocate(s, d.supplierId, d.amount).over > 0) out.push("over");
  }
  if (d.kind === "purchase") {
    if (!d.supplierId) out.push("supplier");
    if (!d.lines.length && !(d.amount > 0)) out.push("lines");
    if (d.lines.some((l) => l.mode === "item" && !l.itemId)) out.push("lineItem");
    if (d.paidNow > purchaseTotal(d) + 0.005) out.push("over");
    // A bill for a customer's job: which job.
    if (d.customerId && !d.orderId) out.push("job");
    // Glass types are never stocked (0064): such a line needs a job.
    if (!d.customerId && d.lines.some((l) => l.itemId && (s.jobItems ?? []).some((j) => j.id === l.itemId))) out.push("perJobNeedsJob");
  }
  if (d.kind === "materials") {
    if (!d.lines.length) out.push("lines");
    if (d.lines.some((l) => !l.itemId)) out.push("lineItem");
  }
  if (d.kind === "advance" || d.kind === "payrollAdj") {
    if (!d.employeeId) out.push("employee");
    if (d.kind === "advance" && !(d.months >= 1)) out.push("months");
  }
  if (d.kind === "salary") {
    if (!d.allEmployees && !d.employeeId) out.push("employee");
    else if (!salaryRows(s, d).length) out.push("nobodyToPay");
  }
  if (d.kind === "asset") {
    if (!d.assetName.trim()) out.push("assetName");
    if (!(d.amount >= ASSET_MIN_COST)) out.push("assetMin");
    if (d.assetPay === "installment") out.push("assetInstallment");
    else if (d.assetPay === "supplier" && !d.supplierId) out.push("supplier");
    else if (d.assetPay === "account" && !d.accountId && anyAccount) out.push("account");
  }
  if (d.kind === "otherIncome" && d.oiKind === "for_others") {
    const p = forOthersProblem(d);
    if (p) out.push(p);
  }
  if (d.kind === "drawing") {
    const names = splitNames(s);
    if (!d.person.trim() || (names.length > 0 && !names.includes(d.person))) out.push("partner");
  }
  if (d.kind === "obligationPay" && !d.obligationId) out.push("obligation");
  if (d.kind === "obligationAdd" && !d.oblName.trim()) out.push("oblName");
  if (d.kind === "custodyOut" || d.kind === "custodySpend" || d.kind === "custodyBack") {
    if (!d.person.trim()) out.push("person");
    else if (d.kind !== "custodyOut") {
      const acct = custodyAccountOf(s, d.person);
      if (!acct) out.push("noCustody");
      else if (d.amount > custodyBalance(s, acct.id) + 0.005) out.push("custodyOver");
    }
  }
  return out;
}

export const purchaseTotal = (d: MoneyDraft) =>
  d.lines.length ? Math.round(d.lines.reduce((a, l) => a + l.qty * l.price, 0) * 100) / 100 : d.amount;

export const custodyBalance = (s: AppState, accountId: string) => accountBalances(s).get(accountId)?.balance ?? 0;

export const advanceInstallment = (d: MoneyDraft) => installmentFor(d.amount, Math.max(1, d.months));

export const orderLabel = (s: AppState, o: Order) => {
  const c = s.customers.find((x) => x.id === o.customerId);
  return `${o.number}${c ? ` — ${c.name}` : ""}`;
};

/** Plan of a materials draft: per line what is free now, what will be reserved and what is short. */
export const materialsPlan = (s: AppState, d: MoneyDraft) =>
  d.lines.map((l) => {
    if (!l.itemId) return { line: l, onHand: 0, heldOthers: 0, free: 0, reserve: 0, short: l.qty };
    // Bars are reserved whole (0043): 4.5 → 5.
    const qty = wholeFor(s.inventory.find((i) => i.id === l.itemId), l.qty);
    return { line: l, ...linePlan(s, d.orderId, l.itemId, qty) };
  });

/** Direct issue: per line the whole quantity, what is free (not held for other jobs), and what is short. */
export const issuePlan = (s: AppState, d: MoneyDraft) =>
  d.lines.map((l) => {
    if (!l.itemId) return { line: l, qty: l.qty, free: 0, short: l.qty };
    const item = s.inventory.find((i) => i.id === l.itemId);
    const qty = wholeFor(item, l.qty);
    const p = linePlan(s, d.orderId, l.itemId, qty);
    // An item nobody counted yet (0071) is issued without a balance to take it from.
    return { line: l, qty, free: p.free, short: item && !item.counted ? 0 : Math.max(0, qty - p.free) };
  });

/** Customers' jobs a cost can be charged to (open ones). */
export const jobsOf = (s: AppState, customerId: string) => openJobs(s, customerId);

// ---------- financial position ----------

export function position(s: AppState, sections: Section[]): Position {
  const bal = accountBalances(s);
  const accounts = s.accounts
    .filter((a) => a.active)
    .map((a) => ({ name: a.name, balance: bal.get(a.id)?.balance ?? 0, custody: a.kind === "custody" }));
  const cash = accounts.reduce((a, x) => a + x.balance, 0);

  const byCustomer = new Map<string, number>();
  for (const o of s.orders.filter(isSold)) {
    const owe = o.total - o.paid;
    if (owe > 0.005) byCustomer.set(o.customerId, (byCustomer.get(o.customerId) ?? 0) + owe);
  }
  const bySupplier = new Map<string, number>();
  for (const p of s.purchases) {
    const owe = p.total - p.paid;
    if (owe > 0.005) bySupplier.set(p.supplierId, (bySupplier.get(p.supplierId) ?? 0) + owe);
  }
  const top = (m: Map<string, number>, name: (id: string) => string) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, amount]) => ({ name: name(id), amount }));

  const aging = receivablesAging(s);
  const lateTop = aging.rows
    .map((r) => ({ name: s.customers.find((c) => c.id === r.customerId)?.name ?? "—", amount: r.buckets.b30 + r.buckets.b60 + r.buckets.b90, days: r.oldestDays }))
    .filter((r) => r.amount > 0.005)
    .slice(0, 5);

  return {
    at: new Date().toISOString(),
    cash,
    accounts,
    recv: [...byCustomer.values()].reduce((a, x) => a + x, 0),
    recvTop: top(byCustomer, (id) => s.customers.find((c) => c.id === id)?.name ?? "—"),
    recvCount: byCustomer.size,
    late30: aging.over30,
    late30Count: aging.over30Customers,
    lateTop,
    pay: [...bySupplier.values()].reduce((a, x) => a + x, 0),
    payTop: top(bySupplier, (id) => s.suppliers.find((c) => c.id === id)?.name ?? "—"),
    payCount: bySupplier.size,
    advances: outstandingAdvances(s),
    unpaidSalaries: s.payroll.filter((r) => !r.paidAt).reduce((a, r) => a + Math.max(0, payrollNet(r)), 0),
    pendingRequests: s.paymentRequests.filter((p) => p.status === "pending").length,
    liq: sections.includes("liq") ? liquidity(s) : null,
    sections,
  };
}

/** A custody account's movements, newest first: given, spent, returned. */
export function custodyMoves(s: AppState, accountId: string) {
  const moves: { date: string; label: string; amount: number }[] = [];
  for (const t of s.transfers) {
    if (t.toAccountId === accountId) moves.push({ date: t.date, label: "in", amount: t.amount });
    if (t.fromAccountId === accountId) moves.push({ date: t.date, label: "back", amount: -t.amount });
  }
  for (const e of s.expenses) if (e.accountId === accountId) moves.push({ date: e.date, label: `${e.category}${e.description ? ` — ${e.description}` : ""}`, amount: -e.amount });
  return moves.sort((a, b) => (a.date < b.date ? 1 : -1));
}

export { dueRows };

// ---------- the AI fallback ----------

export interface AiMoney {
  intent: MoneyKind | "position" | "";
  amount: number;
  party: string;
  category: string;
  months: number;
  heard: string;
  items: { name: string; qty: number; price: number }[];
  /** A photo: what it is. A cheque or a transfer also gives who paid whom, and its date. */
  doc: "invoice" | "cheque" | "transfer" | "";
  from: string;
  to: string;
  date: string;
  /** With a card: is the message about it? And the account it names, as said. (Older function versions send neither.) */
  follow?: "edit" | "new" | "unclear";
  account?: string;
}

/** The open card as the AI is shown it: what it is and its numbers, no names. */
export const cardForAi = (d: MoneyDraft) => ({ kind: d.kind, amount: d.amount, date: d.date, today: todayISO(), ...(d.kind === "expense" || d.kind === "custodySpend" ? { category: d.category } : {}), ...(d.kind === "advance" ? { months: d.months } : {}) });

/** A name off a cheque or a transfer: no account, phone or reference number, no payment address. */
export const nameOnly = (x: unknown) =>
  latinDigits(String(x ?? ""))
    .split(/\s+/)
    .filter((w) => w && !/[\d@*]/.test(w))
    .join(" ")
    .slice(0, 80);

const AI_INTENT: Record<string, AiMoney["intent"]> = {
  expense: "expense",
  supplier: "supplier",
  collect: "collect",
  advance: "advance",
  start_production: "stage",
  end_production: "stage",
  position: "position",
  purchase: "purchase",
  custody_out: "custodyOut",
  custody_spend: "custodySpend",
  custody_back: "custodyBack",
  salary: "salary",
  overtime: "payrollAdj",
  obligation_pay: "obligationPay",
  other_income: "otherIncome",
};

/** Only for a message the local reader could not understand, a voice note or an invoice photo. */
export async function readMoney(input: {
  text: string;
  audio?: { data: string; mimeType: string };
  image?: { data: string; mimeType: string };
  categories: string[];
  card?: ReturnType<typeof cardForAi>;
}): Promise<(AiMoney & { end: boolean }) | { error: AiError }> {
  try {
    const body = { ...input, text: maskPhones(input.text) };
    const { data, error } = await supabase.functions.invoke("money-from-text", { body });
    if (error) {
      let code = (data as { error?: AiError } | null)?.error;
      const ctx = (error as { context?: Response }).context;
      if (!code && ctx && typeof ctx.json === "function") {
        try {
          code = (await ctx.json())?.error;
        } catch {
          /* not json */
        }
      }
      return { error: code ?? "network" };
    }
    const items = Array.isArray(data?.items) ? data.items : [];
    const doc = ["invoice", "cheque", "transfer"].includes(String(data?.doc)) ? (data.doc as AiMoney["doc"]) : "";
    return {
      intent: AI_INTENT[String(data?.intent)] ?? "",
      end: data?.intent === "end_production",
      amount: Number(data?.amount) > 0 ? Number(data.amount) : 0,
      party: String(data?.party ?? "").trim(),
      category: String(data?.category ?? "").trim(),
      months: Math.max(0, Math.round(Number(data?.months) || 0)),
      heard: maskPhones(String(data?.heard ?? "").trim()),
      items: items
        .map((x: { name?: unknown; qty?: unknown; price?: unknown }) => ({ name: String(x?.name ?? "").trim(), qty: Number(x?.qty) || 0, price: Number(x?.price) || 0 }))
        .filter((x: { name: string; qty: number }) => x.name && x.qty > 0),
      doc,
      from: nameOnly(data?.from),
      to: nameOnly(data?.to),
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(data?.date)) ? String(data.date) : "",
      ...(input.card && ["edit", "new", "unclear"].includes(String(data?.follow)) ? { follow: data.follow as AiMoney["follow"], account: String(data?.account ?? "").trim() } : {}),
    };
  } catch {
    return { error: "network" };
  }
}

/**
 * The AI's answer turned into a draft: the name it heard is matched here
 * against our own records, the same way as a typed message.
 */
export function fromAi(ai: AiMoney & { end: boolean }, text: string, s: AppState): Parsed {
  if (!ai.intent) return { type: "unknown", amount: ai.amount };
  if (ai.intent === "position") return { type: "position", sections: querySections(norm(text)) };
  const said = [text, ai.party].filter(Boolean).join(" ");
  const p = parseMoney(said, s, ai.intent);
  if (p.type !== "draft") return p;
  const d = p.draft;
  if (ai.intent === "stage") {
    d.stage = ai.end ? "ready_for_installation" : has(norm(text), RE_INSTALLED) ? "completed" : "in_production";
    if (d.customerId) {
      const list = stageOrders(s, d.customerId, d.stage);
      d.orderId = list.length === 1 ? list[0].id : null;
    }
  }
  const noAmount: MoneyKind[] = ["stage", "materials", "issue", "salary"];
  if (!(d.amount > 0) && ai.amount > 0 && !noAmount.includes(d.kind)) d.amount = ai.amount;
  if ((d.kind === "expense" || d.kind === "custodySpend") && ai.category && s.expenseCategories.includes(ai.category)) d.category = ai.category;
  if (d.kind === "advance" && ai.months > 0 && d.months <= 1) d.months = ai.months;
  if (d.kind === "purchase" && ai.items.length) {
    d.lines = ai.items.map((x) => {
      const m = matchNames(x.name, s.inventory, (i) => i.name);
      return { mode: m.length === 1 ? "item" : "new", itemId: m.length === 1 ? m[0].id : null, text: x.name, qty: x.qty, price: x.price };
    });
    d.amount = 0;
  }
  if (d.kind === "purchase" && !d.supplierId && ai.party) {
    const m = matchNames(ai.party, s.suppliers, (x) => x.name);
    if (m.length === 1) d.supplierId = m[0].id;
  }
  // Somebody we don't have: his name as read, for adding him from this card.
  if ((d.kind === "purchase" || d.kind === "supplier" || d.kind === "asset") && !d.supplierId && ai.party) d.said = nameOnly(ai.party);
  return p;
}
