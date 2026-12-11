import type { ActivityType, Customer, NextActionType } from "./types";
import { localDay } from "./crm";
import { matchNames, norm } from "./money-bot";
import { findSerial, latinDigits } from "./quote-ai";

/**
 * Art Bot's sales side: "كلمت أحمد محمود، عايز يفكر، أكلمه الخميس" is read
 * HERE, on the device, into a follow-up the sales person confirms: what
 * happened, the next step and its date, and a won/lost stage when said.
 * Names are matched against the user's own customers; nothing is sent to an
 * AI (a voice note's words come back from the quotation reader as "heard").
 */

export const LOST_REASONS = ["price", "competitor", "postponed", "notSerious", "other"] as const;
export type LostReason = (typeof LOST_REASONS)[number];

export interface ActionDraft {
  customerId: string | null;
  /** Several customers matched the name said: the card asks which. */
  ambiguous: string[];
  /** What happened; null = nothing to log, only the next step / stage. */
  type: ActivityType | null;
  note: string;
  nextType: NextActionType | null;
  nextDate: string | null;
  stage: "won" | "lost" | null;
  lostReason: LostReason | "";
}

export type SalesParsed =
  | { kind: "action"; draft: ActionDraft }
  | { kind: "agenda"; day: "today" | "tomorrow" }
  | null;

// ---------- dates ----------

const pad = (n: number) => String(n).padStart(2, "0");

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() + n);
  return localDay(d);
}

/** Sunday = 0, as Date.getDay(). Spellings after norm(). */
const WEEKDAYS: [RegExp, number][] = [
  [/(^| )(يوم )?(الحد|الاحد)( |$)|(^| )يوم حد( |$)/, 0],
  [/(^| )(يوم )?(الاتنين|الاثنين|اتنين)( |$)/, 1],
  [/(^| )(يوم )?(التلات|الثلاثاء|الثلاث|التلاته|الثلاثا)( |$)/, 2],
  [/(^| )(يوم )?(الاربع|الاربعاء|الاربعا)( |$)/, 3],
  [/(^| )(يوم )?الخميس( |$)/, 4],
  [/(^| )(يوم )?الجمعه( |$)/, 5],
  [/(^| )(يوم )?السبت( |$)/, 6],
];

const NUM_WORDS: Record<string, number> = {
  يومين: 2, اسبوعين: 14, شهرين: 60,
};

/**
 * The date said for the next step, and where it starts in the normalized
 * text (to tell "what happened" from "what next"). Null when none is said.
 */
export function findDate(t: string, today = localDay()): { date: string; at: number } | null {
  const hits: { date: string; at: number }[] = [];
  const add = (re: RegExp, f: (m: RegExpMatchArray) => string | null) => {
    const m = t.match(re);
    if (m && m.index !== undefined) {
      const d = f(m);
      if (d) hits.push({ date: d, at: m.index });
    }
  };
  add(/بعد (بكره|بكرا)/, () => addDays(today, 2));
  if (!/بعد (بكره|بكرا)/.test(t)) add(/(^| )(بكره|بكرا|غدا|بكرة)( |$)/, () => addDays(today, 1));
  add(/(^| )(النهارده|انهارده|النهاردا|اليوم ده)( |$)/, () => today);
  add(/بعد (يومين|اسبوعين|شهرين)/, (m) => addDays(today, NUM_WORDS[m[1]]));
  add(/بعد (\d{1,2}) (يوم|ايام)/, (m) => addDays(today, Number(m[1])));
  add(/بعد (\d{1,2}) (اسبوع|اسابيع)/, (m) => addDays(today, 7 * Number(m[1])));
  add(/بعد (اسبوع|اسبوع كده)( |$)|(^| )الاسبوع الجاي/, () => addDays(today, 7));
  add(/بعد (شهر)( |$)|(^| )الشهر الجاي/, () => addDays(today, 30));
  const dow = new Date(`${today}T00:00:00`).getDay();
  for (const [re, day] of WEEKDAYS) {
    add(re, () => addDays(today, ((day - dow + 7) % 7) || 7));
  }
  // 15/12, 15-12 (and 15/12/2026), or "يوم 15".
  add(/(^| )(\d{1,2})[/\-.](\d{1,2})([/\-.](\d{2,4}))?( |$)/, (m) => {
    const d = Number(m[2]);
    const mo = Number(m[3]);
    if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
    const ty = Number(today.slice(0, 4));
    let y = m[5] ? Number(m[5].length === 2 ? `20${m[5]}` : m[5]) : ty;
    let out = `${y}-${pad(mo)}-${pad(d)}`;
    if (!m[5] && out < today) out = `${++y}-${pad(mo)}-${pad(d)}`;
    return out;
  });
  add(/(^| )يوم (\d{1,2})( |$)/, (m) => {
    const d = Number(m[2]);
    if (d < 1 || d > 31) return null;
    const [y, mo, td] = today.split("-").map(Number);
    if (d >= td) return `${y}-${pad(mo)}-${pad(d)}`;
    return mo === 12 ? `${y + 1}-01-${pad(d)}` : `${y}-${pad(mo + 1)}-${pad(d)}`;
  });
  if (!hits.length) return null;
  hits.sort((a, b) => a.at - b.at);
  return hits[0];
}

// ---------- what happened / what next ----------

/** Done, in the past tense, by priority (a quote sent on WhatsApp is a quote sent). */
const DONE: [ActivityType, RegExp][] = [
  ["quote_sent", /(بعت|ارسلت|سلمت|اديت|بعتنا|وصلت)\S* (\S+ ){0,3}(ال)?عرض|(ال)?عرض (السعر )?(اتبعت|وصل|اتسلم)/],
  ["measure", /(^| )[وف]?(قست|قسنا|قيست|قيسنا|خدت المقاسات النهائيه|خدنا المقاسات النهائيه)( |$)|القياس النهائي (اتعمل|خلص)/],
  ["inspection", /(^| )[وف]?(عاينت|عاينا|عاينته|رفعت|رفعنا)( |$)|(^| )[وف]?(رفعت|رفعنا) (ال)?مقاسات|(^| )عملت (ال)?معاينه/],
  ["visit", /(^| )[وف]?(زرت|زرته|زرتها|زرناه|زرناها|روحت|رحت|روحتله|روحتلها|رحتله|قابلت|قابلته|قابلتها|قابلناه|جالي|جالنا|جه المعرض|جت المعرض|عدي عليا|عدي علينا)( |$)/],
  ["call", /(^| )[وف]?(كلمت|كلمته|كلمتها|كلمتهم|كلمنا|اتصلت|اتصلت بيه|اتكلمت|اتكلمنا|رنيت|رنيتله|كلمني|اتصل بيا|رن عليا|عملت مكالمه|مكالمه)( |$)/],
  ["whatsapp", /(^| )[وف]?(راسلت|راسلته|راسلتها|بعتله رساله|بعتلها رساله|رد عليا|ردت عليا)( |$)|(واتس|واتساب|whatsapp)/],
  ["note", /(^| )[وف]?(ملاحظه|ملحوظه)( |$)/],
];

/** The next step said with a verb (future or imperative). */
const NEXT_VERBS: [NextActionType, RegExp][] = [
  ["quote_sent", /(^| )[وف]?(ابعتله|ابعتلها|هبعتله|هبعتلها|نبعتله|نبعتلها|هنبعتله|ابعت|هبعت)( \S+){0,3} (ال)?عرض|(^| )[وف]?(اعمله|هعمله|نعمله|اجهزله|هجهزله) (ال)?عرض/],
  ["measure", /(^| )[وف]?(نقيس|هنقيس|اقيس|هقيس)( |$)/],
  ["inspection", /(^| )[وف]?(نعاين|هنعاين|اعاين|هعاين|نرفع (ال)?مقاسات|ارفع (ال)?مقاسات|هرفع (ال)?مقاسات)( |$)/],
  ["visit", /(^| )[وف]?(ازوره|ازورها|هزوره|هزورها|نزوره|نزورها|هنزوره|نروحله|نروحلها|هروحله|هروحلها|اروحله|اروحلها|هيجي|هيجيلنا|هيعدي|هتيجي|هيجوا|نعدي عليه|نعدي عليها|نعدي عليهم|هنعدي عليه|هنعدي عليهم|اعدي عليه|اعدي عليها|هعدي عليه|هعدي عليها)( |$)/],
  ["call", /(^| )[وف]?(اكلمه|اكلمها|اكلمهم|هكلمه|هكلمها|هكلمهم|نكلمه|نكلمها|هنكلمه|هنكلمها|كلمه|كلمها|اتصل بيه|اتصل بيها|هتصل|ارن عليه|هرن عليه|نتصل|هيكلمني|هيتصل|هيرد)( |$)|(^| )اتصل( |$)(?!بيا)/],
  ["whatsapp", /(^| )[وف]?(ابعتله|ابعتلها|هبعتله|هبعتلها|نبعتله|نبعتلها|راسله|راسلها|هراسله)( |$)/],
];

/** The next step said with a noun ("ميعاد القياس السبت"). */
const NEXT_NOUNS: [NextActionType, RegExp][] = [
  ["measure", /(القياس النهائي|قياس نهائي|ميعاد (ال)?قياس|(^| )[وف]?(ال)?قياس( |$))/],
  ["inspection", /(^| )[وف]?(ال)?معاينه( |$)/],
  ["quote_sent", /(^| )[وف]?(ال)?عرض( |$)/],
  ["visit", /(^| )[وف]?(ال)?زياره( |$)/],
  ["call", /(^| )[وف]?(ال)?مكالمه( |$)/],
  ["whatsapp", /(واتس|واتساب)/],
];

const WON = /(^| )(وافق|وافقت|وافقوا|اتفقنا|اتفقت|مضي|مضينا|مضيت|تم التعاقد|اتعاقد|اتعاقدنا|دفع العربون|دفع عربون|ادي عربون|قفلنا معاه|قفلنا معاها|قفلت معاه|قفلت معاها|كسبناه)( |$)/;
const LOST = /(^| )(رفض|رفضت|رفضوا|مش هيكمل|مش هتكمل|مش هيعمل|لغي (الشغل|الطلب|الاوردر|التعاقد)|اشتري من|اشترت من|راح لحد تاني|راحت لحد تاني|راح لمكان تاني|خسرناه|خسرناها|مش موافق|مش موافقه)( |$)/;
const REASONS: [LostReason, RegExp][] = [
  ["competitor", /(حد تاني|مكان تاني|منافس|شركه تانيه|اشتري من|اشترت من|ورشه تانيه)/],
  ["price", /(غالي|غاليه|غالين|ميزانيه|فلوس|السعر عالي|سعر اقل|ارخص)/],
  ["postponed", /(^| )(اجل|ماجل|مأجل|هيأجل|هياجل|بعدين|الموسم الجاي|السنه الجايه|مش دلوقتي)( |$)/],
  ["notSerious", /(مش جاد|بيسال بس|بيتفرج)/],
];

const AGENDA = /(عندي ايه|ايه اللي عندي|ايه المطلوب|المطلوب (مني )?(النهارده|انهارده|بكره|بكرا)|متابعاتي|مواعيدي|مين اكلمه|مين اكلم|اكلم مين|عندي مواعيد|جدول (النهارده|بكره))/;

/** Sizes such as 120x150, 1.2 في 1.5: a measurements message, not a follow-up. */
const SIZES = /\d+(\.\d+)?\s*(x|×|\*|في|ف)\s*\d+/;

function firstMatch<T>(t: string, list: [T, RegExp][]): { v: T; at: number } | null {
  let best: { v: T; at: number } | null = null;
  for (const [v, re] of list) {
    const m = t.match(re);
    if (m && m.index !== undefined && (!best || m.index < best.at)) best = { v, at: m.index };
  }
  return best;
}

function firstByPriority<T>(t: string, list: [T, RegExp][]): T | null {
  for (const [v, re] of list) if (re.test(t)) return v;
  return null;
}

/**
 * A sales follow-up or an agenda question, else null (then the message is a
 * customer's order and goes to the quotation reader as before).
 * `current`: the customer already chosen in the draft, used when no name is said.
 */
export function parseSales(text: string, customers: Customer[], current: string | null = null, today = localDay()): SalesParsed {
  // "15/1" keeps its separator through norm() as "15.1".
  const t = norm(latinDigits(text).replace(/(\d)\s*[/\-]\s*(\d)/g, "$1.$2"));
  if (!t) return null;
  if (SIZES.test(latinDigits(text).toLowerCase())) return null;
  if (AGENDA.test(t)) return { kind: "agenda", day: /(بكره|بكرا)/.test(t) ? "tomorrow" : "today" };

  const date = findDate(t, today);
  const verb = firstMatch(t, NEXT_VERBS);
  const won = WON.test(t);
  const lost = LOST.test(t);
  // Where "what next" starts: the first future verb or the date, whichever first.
  const cut = Math.min(verb?.at ?? Infinity, date?.at ?? Infinity);
  const before = cut === Infinity ? t : t.slice(0, cut);
  const type = firstByPriority(before, DONE);
  const planned = !!date && NEXT_NOUNS.some(([, re]) => re.test(t));
  if (!type && !verb && !lost && !won && !planned) return null;

  let nextType: NextActionType | null = verb?.v ?? null;
  if (!nextType && date) {
    nextType =
      firstByPriority(t.slice(date.at), NEXT_NOUNS) ??
      NEXT_NOUNS.find(([v, re]) => v !== type && re.test(t))?.[0] ??
      "call";
  }
  const stage = lost ? "lost" : won ? "won" : null;

  // The customer: a serial first, then a name, then the one already chosen.
  let customerId: string | null = null;
  let ambiguous: string[] = [];
  const serial = findSerial(text);
  const bySerial = serial ? customers.find((c) => c.customerNo === serial.no) : undefined;
  if (bySerial) customerId = bySerial.id;
  else {
    const m = matchNames(text, customers, (c) => c.name);
    if (m.length === 1) customerId = m[0].id;
    else if (m.length > 1) ambiguous = m.map((c) => c.id);
    else customerId = current;
  }

  return {
    kind: "action",
    draft: {
      customerId,
      ambiguous,
      type,
      note: text.trim().slice(0, 500),
      nextType: stage === "lost" ? null : nextType,
      nextDate: stage === "lost" ? null : nextType ? (date?.date ?? null) : null,
      stage,
      lostReason: lost ? (firstByPriority(t, REASONS) ?? "other") : "",
    },
  };
}

// ---------- today's list ----------

export interface AgendaRow {
  customer: Customer;
  overdue: boolean;
}

/** Open customers of mine with a step due (overdue + that day), and new ones nobody called. */
export function agendaOf(
  customers: Customer[],
  contacted: Set<string>,
  me: string,
  day: string,
  includeOverdue: boolean,
): { due: AgendaRow[]; fresh: Customer[] } {
  const open = customers.filter(
    (c) => c.assignedTo === me && !["won", "lost"].includes(c.stage ?? "lead"),
  );
  const due = open
    .filter((c) => c.nextActionDate && (c.nextActionDate === day || (includeOverdue && c.nextActionDate < day)))
    .sort((a, b) => (a.nextActionDate ?? "").localeCompare(b.nextActionDate ?? ""))
    .map((c) => ({ customer: c, overdue: c.nextActionDate! < day }));
  const fresh = includeOverdue ? open.filter((c) => !contacted.has(c.id) && !c.nextActionDate) : [];
  return { due, fresh };
}
