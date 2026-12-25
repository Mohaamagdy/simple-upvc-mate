import type { AppState } from "./types";
import { addMonths } from "./obligations";
import { findAmount, findMonth, matchNames, norm } from "./money-bot";
import { partnerNames } from "./partners";
import { addDaysISO, todayISO } from "./format";

/**
 * Questions about what is coming and who gets what: «توقع السيولة», «لو اشتريت
 * خامات بـ 100 ألف الأسبوع الجاي؟», «خطة سد العجز», «حلل مصروفات الشهر»,
 * «بنكسب ولا لأ», «نصيب الشركاء», «ملخص الشركاء». Read here, never by an AI,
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
  | { q: "payoutHow" };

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

/** The month a closing summary most likely means: the one just ended early in a month, else this one. */
const closing = (today = todayISO()) => (Number(today.slice(8, 10)) <= 15 ? addMonths(today.slice(0, 7), -1) : today.slice(0, 7));

export function readAsk(text: string, s: AppState): AskQuery | null {
  const t = norm(text).replace(/[.,]+$/, "").trim();
  if (!t || t.length > 160) return null;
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
