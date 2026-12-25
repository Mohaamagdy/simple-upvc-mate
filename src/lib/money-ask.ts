import type { AppState } from "./types";
import { addMonths } from "./obligations";
import { findAmount, findMonth, matchNames, norm } from "./money-bot";
import { partnerNames } from "./partners";
import { addQuarters, defaultQuarter, FIRST_QUARTER, quarterOf } from "./sales-target";
import { addDaysISO, todayISO } from "./format";

/**
 * Questions about what is coming and who gets what: «توقع السيولة», «لو اشتريت
 * خامات بـ 100 ألف الأسبوع الجاي؟», «خطة سد العجز», «حلل مصروفات الشهر»,
 * «بنكسب ولا لأ», «نصيب الشركاء», «ملخص الشركاء», «تارجت الربع الجاي». Read here, never by an AI,
 * and before anything else: a question must not become an operation.
 */
export type AskQuery =
  | { q: "forecast" }
  | { q: "gapPlan" }
  /** Nothing is recorded: the forecast with one more move. amount 0 = the message named none. */
  | { q: "whatIf"; amount: number; dir: "in" | "out"; date: string; label: string }
  | { q: "expenses"; month: string }
  | { q: "breakEven"; month: string }
  | { q: "partners" }
  | { q: "partnersMonth"; month: string }
  /** «وزعنا أرباح 30000»: each partner's drawing is recorded on its own. */
  | { q: "payoutHow" }
  /** The quarter's sales target. profit 0 = the message named none; it is offered to be saved, never saved by itself. */
  | { q: "target"; quarter: string; profit: number };

const RE_IF = /^(?:(?:طيب|و|بس|يعني|ايه اللي (?:هيحصل|يحصل|حصل)|هيحصل ايه|ماذا|شوف|احسبلي|احسب)\s+)?و?(?:لو|افرض|نفترض|افترض)(?:\s+(?:ان|اننا|اني|انه))?\s+(?!سمحت|تكرمت|ممكن|امكن|في\s+امكان)(.+)$/;
const RE_CAN = /^(?:طيب\s+)?(?:هو\s+)?(?:ينفع|نقدر|اقدر|هينفع)\s+((?:ا|ن)?(?:شتري|دفع|سدد|وزع|سحب|صرف|جيب)\S*\s.+)$/;
const RE_IN = /(حصلنا|حصلت|نحصل|احصل|هنحصل|قبضنا|نقبض|استلمنا|جالنا|جاتلنا|دخلنا|دفعلنا|دفعولنا|بعنا|نبيع|حول لنا|حولنا من|(^|\s)(دفع|دفعوا|سدد|سددوا|حول|حولوا)(\s|$))/;

/** The day a «what if» talks about; today when it names none. */
export function askDate(text: string, today = todayISO()): string {
  const t = norm(text);
  const cur = today.slice(0, 7);
  const n = t.match(/(?:بعد|كمان|خلال)\s+(\d{1,2})\s*(يوم|ايام|اسبوع|اسابيع|شهر|شهور)/);
  if (n) return n[2].startsWith("شه") ? addDaysISO(today, Number(n[1]) * 30) : addDaysISO(today, Number(n[1]) * (/اس/.test(n[2]) ? 7 : 1));
  if (/(بعد|كمان)\s+(اسبوعين)|الاسبوع\s+اللي\s+بعد/.test(t)) return addDaysISO(today, 14);
  if (/(بعد|كمان)\s+شهرين/.test(t)) return addDaysISO(today, 60);
  if (/(بعد|كمان)\s+شهر/.test(t)) return addDaysISO(today, 30);
  if (/(الاسبوع\s+(الجاي|القادم|اللي\s+جاي)|(بعد|كمان)\s+اسبوع)/.test(t)) return addDaysISO(today, 7);
  if (/بعد\s+بكره/.test(t)) return addDaysISO(today, 2);
  if (/(^|\s)بكره(\s|$)/.test(t)) return addDaysISO(today, 1);
  if (/اخر\s+الشهر(?!\s+(الجاي|القادم))/.test(t)) return addDaysISO(`${addMonths(cur, 1)}-01`, -1);
  if (/(اول\s+الشهر|الشهر\s+(الجاي|القادم|اللي\s+جاي))/.test(t)) return `${addMonths(cur, 1)}-01`;
  const d = t.match(/يوم\s+(\d{1,2})(?!\d)/);
  if (d && Number(d[1]) >= 1 && Number(d[1]) <= 28) {
    const day = d[1].padStart(2, "0");
    return `${cur}-${day}` >= today ? `${cur}-${day}` : `${addMonths(cur, 1)}-${day}`;
  }
  const m = findMonth(text, "future");
  return m && m > cur ? `${m}-01` : today;
}

const RE_TARGET = /(^|\s)[وبلف]?(ال)?(تارجت|تارجيت|تارقت|تارجتنا|تارجتات|target)(\s|$)/;
/** «الهدف» is also a name people give a company. */
const RE_GOAL = /(^|\s)[وبلف]?(ال)?(مستهدف|هدف)(\s|$)/;
/** «عايزين نكسب 300 ألف في 3 شهور», «نبيع بكام عشان نكسب 300 ألف الربع الجاي». */
const RE_WANT = /(^|\s)(لو\s+)?(عايز|عاوز|عايزين|عاوزين|محتاجين|نفسنا|لازم|عشان|علشان)\s(.*\s)?(ربح|مكسب|نكسب|اكسب|يكسب|ارباح)(\s|$)/;
const RE_QUARTER = /(^|\s)[وبلف]?(ال)?(ربع|كوارتر|quarter)(\s|$)|(^|\s)q\s?[1-4](\s|$)|(3|ثلاث|تلات|تلت)\s*(ال)?(شهور|اشهر)/;
/** Money that moved or a person paid: an operation, whatever else it says. */
const RE_MOVED = /(^|\s)[وف]?(دفع|سدد|صرف|حول|حصل|قبض|استلم|سجل|اشتر|شرينا|سلف|سحب|عمول|مكافا|حافز|حوافز|بونص|خصم|فاتور|جالنا|وزعنا)/;

/** The quarter a message names; else this one (the first there is, before it starts). */
export function askQuarter(text: string, today = todayISO()): string {
  const t = norm(text);
  const cur = quarterOf(today);
  const fit = (q: string) => (q < FIRST_QUARTER ? FIRST_QUARTER : q);
  if (/ربع\s+(السنه\s+)?(اللي\s+)?(جاي|الجاي|القادم)/.test(t)) return fit(addQuarters(cur, 1));
  if (/ربع\s+(السنه\s+)?(اللي\s+)?(فات|الفات|الماضي|السابق)/.test(t)) return fit(addQuarters(cur, -1));
  const no = t.match(/ربع\s+(ال)?(اول|تاني|ثاني|تالت|ثالث|رابع)(\s|$)/)?.[2] ?? t.match(/(?:^|\s)q\s?([1-4])(\s|$)/)?.[1];
  if (!no) return defaultQuarter(today);
  const n = ({ اول: 1, تاني: 2, ثاني: 2, تالت: 3, ثالث: 3, رابع: 4 } as Record<string, number>)[no] ?? Number(no);
  const year = t.match(/(?:^|\s)(20\d{2})(?:\s|$)/)?.[1];
  if (year) return fit(`${year}-Q${n}`);
  // With no year: the next one with that number, this one included.
  const q = `${cur.slice(0, 4)}-Q${n}`;
  return fit(q < cur ? `${Number(cur.slice(0, 4)) + 1}-Q${n}` : q);
}

/** «تارجت الربع», with or without the profit wanted. */
function readTarget(text: string, t: string): AskQuery | null {
  if (RE_MOVED.test(t)) return null;
  // A year is not a profit: «تارجت الربع الأول 2027».
  const read = findAmount(text.replace(/(^|\D)20[2-9]\d(?!\d)/g, "$1 "));
  const part = t.match(/(^|\s)[بو]?(نص|ربع)\s+مليون/)?.[2];
  const money = part ? (part === "نص" ? 500_000 : 250_000) : /مليون\s+ونص/.test(t) ? read + 500_000 : /مليون\s+وربع/.test(t) ? read + 250_000 : read;
  const wants = RE_WANT.test(t) && RE_QUARTER.test(t);
  const goal = RE_GOAL.test(t) && /(مبيعات|بيع|ربح|ربع|شهور|كام|سيلز)/.test(t) && !/(مورد|شركه|عميل|مصنع|حساب|رصيد)/.test(t);
  if (!RE_TARGET.test(t) && !wants && !goal) return null;
  return { q: "target", quarter: askQuarter(text), profit: money >= 1000 ? money : 0 };
}

/** The month a closing summary most likely means: the one just ended early in a month, else this one. */
const closing = (today = todayISO()) => (Number(today.slice(8, 10)) <= 15 ? addMonths(today.slice(0, 7), -1) : today.slice(0, 7));

export function readAsk(text: string, s: AppState): AskQuery | null {
  const t = norm(text).replace(/[.,]+$/, "").trim();
  if (!t || t.length > 160) return null;
  const target = readTarget(text, t);
  if (target) return target;
  // «نقدر نوزع كام؟» asks for a number instead of naming one: not a «what if».
  const w = t.match(RE_IF) ?? (findAmount(text) > 0 ? t.match(RE_CAN) : null);
  if (w) return { q: "whatIf", amount: findAmount(text), dir: RE_IN.test(w[1]) ? "in" : "out", date: askDate(text), label: w[1].slice(0, 80) };

  const money = findAmount(text);
  const job = /(^|\s)[وبلف]?(ال)?(شغلانه|تعاقد|طلب|اوردر|مشروع)(\s|$)/.test(t);
  const partner = /(شركا|شريك)/.test(t);
  if (/(^|\s)(وزعنا|وزع|وزعت|هنوزع|توزيع)\s/.test(t) && /(ربح|ارباح)/.test(t) && money >= 100) return { q: "payoutHow" };
  // «8 أسابيع», a month or a year is not money; an amount makes it an operation.
  if (money >= 100) return null;

  if (partner && /(قفله|تقفيل|ملخص|تقرير)/.test(t)) return { q: "partnersMonth", month: findMonth(text, "past") ?? closing() };
  if (
    (partner && /(نصيب|حصه|حصص|انصبه|كام|ليهم|عليهم|ارباح|ربح|رصيد|مسحوبات|حساب)/.test(t) && !/(سجل|سحب)\s/.test(t)) ||
    /(حد\s+(ال)?امن|الحد\s+الامن|رقم\s+امن)/.test(t) ||
    /(^|\s)(نوزع|اوزع|توزيع|التوزيع|يتوزع)(\s|$)/.test(t) ||
    /(^|\s)نصيبي(\s|$)/.test(t) ||
    (/(^|\s)(نصيب|حصه|مسحوبات)\s/.test(t) && matchNames(text, partnerNames(s).map((n) => ({ n })), (x) => x.n).length > 0)
  )
    return { q: "partners" };

  if (/(خطه|نسد|اسد|يسد|سد|نغطي|نعالج|نحل|حل|نعمل ايه في|اعمل ايه في)\s+(ال)?عجز/.test(t) || /(نحصل|احصل)\s+(من\s+)?مين/.test(t) || /مين\s+(نحصل|احصل)/.test(t)) return { q: "gapPlan" };
  if (
    (/(توقع|متوقع|نتوقع)/.test(t) && /(سيوله|رصيد|كاش|فلوس|خزن|عجز)/.test(t)) ||
    /(السيوله|الفلوس|الكاش|الرصيد)\s.*(الاسابيع|اسابيع|الشهرين)/.test(t) ||
    /(هيحصل|هيبقي|يحصل|في|فيه|امتي|عندنا)\s+(\S+\s+)?عجز/.test(t)
  )
    return { q: "forecast" };

  if (
    (/(حلل|تحليل|قارن|مقارنه)/.test(t) && /(مصروف|مصاريف)/.test(t)) ||
    /(مصروفات|مصاريف|مصاريفنا|المصروفات|المصاريف)\s+(زادت|زايده|زياده|عليت|عاليه)/.test(t) ||
    /ليه\s+(المصاريف|المصروفات|مصاريفنا)/.test(t) ||
    /(مصروف|مصاريف|مصروفات)\s.*(مرتين|متكرر|مكرر)/.test(t)
  )
    return { q: "expenses", month: findMonth(text, "past") ?? todayISO().slice(0, 7) };

  if (!job && /(التعادل|(^|\s)(بنكسب|بنخسر|كسبانين|خسرانين|كسبنا|ربحنا)(\s|$)|(ربح|ارباح|صافي ربح|مكسب)\s+(الشهر|شهر)|تحت\s+(سعر\s+)?التكلفه|اقل\s+من\s+(سعر\s+)?التكلفه)/.test(t))
    return { q: "breakEven", month: findMonth(text, "past") ?? todayISO().slice(0, 7) };
  return null;
}
