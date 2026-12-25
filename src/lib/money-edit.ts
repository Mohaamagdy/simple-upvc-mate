import {
  CATEGORY_WORDS,
  MONTH_NAMES,
  THOUSAND,
  WEAK_FIRST,
  custodyPeople,
  jobsOf,
  matchParty,
  norm,
  parseMoney,
  variants,
  withCustomer,
  type AiMoney,
  type MoneyDraft,
  type MoneyKind,
  type Parsed,
} from "./money-bot";
import { applySupplier, supplierFields, type SupplierFields } from "./money-supplier";
import { partnerNames } from "./partners";
import { latinDigits } from "./quote-ai";
import { addDaysISO, fmtDate, fmtMoney, todayISO } from "./format";
import { MONEY_T, type MoneyTKey } from "./i18n-money";
import type { AppState } from "./types";

/**
 * A message that corrects the card the money assistant just made: «لا، 6000
 * مش 5000», «خليها من البنك», «ده كان امبارح», «لا دي سلفة مش مصروف».
 *
 * Read here, word by word, with no AI: the card changes only when every word
 * is understood, and only in what was said. A correction with a word nobody
 * knows goes to the AI with the card ("unclear"). A message that is an
 * operation of its own gets its own card, as always ("none"). What is already
 * recorded is never changed from here ("saved").
 */

/** What a message says about a card. */
export interface CardFix {
  amount?: number;
  /** «زودها 500», «نقصها 500». */
  add?: number;
  accountId?: string;
  date?: string;
  /** The customer, supplier or employee, or who holds the custody. */
  party?: string;
  category?: string;
  prepay?: boolean;
  months?: number;
  note?: string;
  /** The customer whose job an expense goes on. */
  job?: string;
  /** What changes on a new supplier's card. */
  sup?: Partial<SupplierFields>;
}

/** A card in the chat, oldest first. */
export interface FixCard {
  id: string;
  draft: MoneyDraft;
  open: boolean;
  /** The last thing the bot said. */
  last: boolean;
  /** Made with others from one paste: «لا، 6000» does not say which of them. */
  many?: boolean;
}

export type FixRead =
  | { kind: "none" }
  | { kind: "edit"; id: string; draft: MoneyDraft }
  /** Which card, or (`fresh`) a change to this one or an operation of its own? */
  | { kind: "ask"; ids: string[]; fresh?: number }
  | { kind: "unclear"; id: string }
  /** Understood, but this kind of card has no such thing, or its lines hold the amount. */
  | { kind: "byHand"; id: string }
  | { kind: "future"; date: string }
  | { kind: "saved" };

// ---------- the day ----------

const WEEKDAYS: [RegExp, number][] = [
  [/^(ال)?حد$|^الاحد$/, 0],
  [/^الا[تث]نين$/, 1],
  [/^(ال)?(تلات|ثلاثاء|ثلاثا|ثلاث)$/, 2],
  [/^(ال)?(اربع|اربعاء|اربعا)$/, 3],
  [/^(ال)?خميس$/, 4],
  [/^(ال)?جمعه$/, 5],
  [/^(ال)?سبت$/, 6],
];
const MONTH_OF = new Map(MONTH_NAMES.flatMap((names, i) => names.map((n) => [n, i + 1] as const)));
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const real = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(y, m, 0).getDate();
/** The latest such day that is not after today; with no month, this month's or the last one's. */
function dayOf(d: number, m?: number, y?: number): string | null {
  const [ty, tm] = todayISO().split("-").map(Number);
  if (m) {
    if (y) return real(y, m, d) ? iso(y, m, d) : null;
    if (!real(ty, m, d)) return null;
    const x = iso(ty, m, d);
    // «5/1» said in December is a day to come; said in January, «28/12» is last year's.
    return x > todayISO() && tm <= 2 && m >= 11 ? iso(ty - 1, m, d) : x;
  }
  if (real(ty, tm, d) && iso(ty, tm, d) <= todayISO()) return iso(ty, tm, d);
  const [py, pm] = tm === 1 ? [ty - 1, 12] : [ty, tm - 1];
  return real(py, pm, d) ? iso(py, pm, d) : null;
}

// ---------- reading ----------

const NO = /^(لا|لاء|لاه|لأ)$/;
const CHANGE = /^(خلي|خليه|خليها|خليهم|خلوها|يبقي|تبقي|بقت|غير|غيره|غيرها|غيري|عدل|عدله|عدلها|عدلي|صلح|صلحه|صلحها|قصدي|اقصد|غلط|غلطت|غلطه|اصلها|اصله)$/;
const OLD = /^(مش|بدل|مكان|وليس)$/;
const FILLER =
  /^(ده|دي|دا|هي|هو|هما|كان|كانت|كانوا|اللي|في|فيها|من|علي|عن|ل|ب|الي|و|ف|بس|جنيه|جنيها|ج|جم|مصري|مبلغ|حساب|تاريخ|تاريخها|بتاريخ|يوم|معلش|معلهش|اه|ايوه|طيب|تمام|سمحت|لو|عمليه|كارت|كلها|كله|اصلا|فعلا|عملتها|عملناها|دفعناها|دفعتها|حصلناها|استلمناها|استلمتها|صرفناها|صرفتها|حولناها|اتدفعت|اتحصلت|اتصرفت|اتحولت|باسم|اسمه|اسمها|عميل|مورد|موظف|تصنيف|تصنيفها|بند|نوع|نوعها|يعني|صح|الصح|يا|عم|باشا|ريس|هندسه|مظبوط|شكرا)$/;
/** A word that names what a card is («لا حصلنا 6000» on a collection says nothing new). */
const KIND_WORDS: [RegExp, MoneyKind[]][] = [
  [/^(مصروف|مصاريف|صرفنا|صرفت)$/, ["expense", "custodySpend"]],
  [/^(تحصيل|حصلنا|حصلت|استلمنا|استلمت|قبضنا|عربون)$/, ["collect"]],
  [/^(سلفه|سلف)$/, ["advance"]],
  [/^(دفعه)$/, ["collect", "supplier"]],
  [/^(دفعنا|دفعت|سددنا|سداد|حولنا)$/, ["supplier", "expense", "obligationPay"]],
  [/^(عهده|عهدته)$/, ["custodyOut", "custodySpend", "custodyBack"]],
  [/^(فاتوره)$/, ["purchase"]],
  [/^(سحب|سحبت|مسحوبات)$/, ["drawing"]],
];

type Named = { id: string; name: string };
/** Who a card can be about. */
function partiesOf(d: MoneyDraft, s: AppState): Named[] {
  switch (d.kind) {
    case "collect":
    case "stage":
    case "materials":
    case "issue":
      return s.customers;
    case "supplier":
    case "purchase":
      return s.suppliers;
    case "asset":
      return d.assetPay === "supplier" ? s.suppliers : [];
    case "advance":
      return s.employees.filter((e) => e.active);
    case "salary":
      return d.allEmployees ? [] : s.employees.filter((e) => e.active);
    case "custodyOut":
    case "custodySpend":
    case "custodyBack":
      return custodyPeople(s).map((n) => ({ id: n, name: n }));
    case "drawing":
      return partnerNames(s).map((n) => ({ id: n, name: n }));
    default:
      return [];
  }
}
const partyNow = (d: MoneyDraft) => (d.kind.startsWith("custody") || d.kind === "drawing" ? d.person : d.kind === "supplier" || d.kind === "purchase" || d.kind === "asset" ? d.supplierId : d.kind === "advance" || d.kind === "salary" ? d.employeeId : d.customerId) || null;

/** The longest run of words from `i` that is a name on the list. Several names fit: null, with its length. */
function nameAt(w: string[], i: number, list: Named[]): { id: string | null; len: number } | null {
  for (let len = Math.min(5, w.length - i); len > 0; len--) {
    const phrase = w.slice(i, i + len);
    if (!phrase.some((x) => x.length >= 3 && !WEAK_FIRST.has(x) && !FILLER.test(x))) continue;
    const hits = list.filter((x) => {
      const n = norm(x.name).split(" ");
      return phrase.every((p, k) => (k ? [p, p.replace(/^ال/, "")] : variants(p)).some((v) => n.includes(v) || n.includes(`ال${v}`)));
    });
    if (hits.length) {
      const whole = hits.filter((x) => norm(x.name).split(" ").length === len);
      return { id: hits.length === 1 ? hits[0].id : whole.length === 1 ? whole[0].id : null, len };
    }
  }
  return null;
}

/** An account by its name, or «كاش» / «البنك» / «المحفظة» when there is only one of the kind. */
function accountAt(w: string[], i: number, s: AppState): { id: string | null; len: number } | null {
  const active = s.accounts.filter((a) => a.active && a.kind !== "custody");
  const named = nameAt(w, i, active);
  if (named && named.len > 1) return named;
  const kinds = variants(w[i]).flatMap((v) => (/^(كاش|نقدي|نقدا|خزنه|خزينه)$/.test(v) ? ["cash"] : v === "بنك" ? ["bank"] : /^(محفظه|فودافون)$/.test(v) ? ["wallet"] : []));
  // «كاش» alone is the safe, also when another account has the word in its name («فودافون كاش»).
  const only = active.filter((a) => a.kind === kinds[0]);
  if (kinds.length && only.length === 1) return { id: only[0].id, len: 1 };
  return named ?? (kinds.length ? { id: null, len: 1 } : null);
}

function categoryOf(word: string, cats: string[]): string | null {
  const vs = variants(word);
  const own = cats.filter((c) => norm(c).split(" ").some((x) => vs.some((v) => v.length >= 3 && variants(x).includes(v))));
  if (own.length === 1) return own[0];
  for (const [re, cat] of CATEGORY_WORDS) if (vs.some((v) => new RegExp(`^${re.source}$`).test(v))) return cats.find((c) => cat.test(norm(c))) ?? null;
  return null;
}

interface Reading {
  fix: CardFix;
  cue: boolean;
  /** «5000» in «6000 مش 5000». */
  was?: number;
  /** Words that name what the card already is, or who it is already about. */
  same: boolean;
  /** «دفعنا», «حصلنا», «سلفة»: an operation is being told. */
  verb: boolean;
  /** Said to be wrong about it («مش مصروف»). */
  notKind: boolean;
  left: string[];
  future?: string;
}

const numberAt = (w: string[], i: number): { n: number; len: number } | null => {
  const m = w[i]?.match(/^[لب]?(\d+(?:[.,]\d+)*)(k|ك)?$/);
  if (!m) return null;
  const n = /^\d{1,3}(,\d{3})+$/.test(m[1]) ? Number(m[1].replace(/,/g, "")) : Number(m[1].replace(",", "."));
  const k = !m[2] && THOUSAND.test(w[i + 1] ?? "");
  return { n: Math.round(n * (m[2] || k ? 1000 : 1) * 100) / 100, len: k ? 2 : 1 };
};

const DIGIT_WORDS: [RegExp, number][] = [
  [/^(تلات|تلاته|ثلاث|ثلاثه)$/, 3],
  [/^(اربع|اربعه)$/, 4],
  [/^(خمس|خمسه)$/, 5],
  [/^(ست|سته)$/, 6],
  [/^(سبع|سبعه)$/, 7],
  [/^(تمن|تمنيه|تمانيه|تمان|ثمانيه)$/, 8],
  [/^(تسع|تسعه)$/, 9],
  [/^(عشر|عشره)$/, 10],
];
const HUNDREDS: [RegExp, number][] = [
  [/^(ميه|مايه)$/, 100],
  [/^(ميتين|مايتين)$/, 200],
  [/^(تلتميه|تلاتميه|تلتمايه|ثلاثمايه)$/, 300],
  [/^(ربعميه|اربعميه|ربعمايه|اربعمايه)$/, 400],
  [/^(خمسميه|خمسمايه)$/, 500],
  [/^(ستميه|ستمايه)$/, 600],
  [/^(سبعميه|سبعمايه)$/, 700],
  [/^(تمنميه|تمانميه|تمنمايه|ثمانمايه)$/, 800],
  [/^(تسعميه|تسعمايه)$/, 900],
];
/** Amounts said in words, as a voice note writes them: «ستة آلاف» → 6000, «خمسمية» → 500. */
function numerals(w: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < w.length; i++) {
    const k = DIGIT_WORDS.find(([re]) => re.test(w[i]))?.[1];
    const h = HUNDREDS.find(([re]) => re.test(w[i]))?.[1];
    if (k && /^(الاف|تلاف)$/.test(w[i + 1] ?? "")) {
      out.push(String(k * 1000));
      i++;
    } else if (h) out.push(String(h));
    else if (/^(الفين|الفان)$/.test(w[i])) out.push("2000");
    else if (w[i] === "الف" && !/\d$/.test(w[i - 1] ?? "")) out.push("1000");
    else out.push(w[i] === "تلاف" ? "الاف" : w[i]);
  }
  return out;
}

/** Everything a message says about this card, word by word. */
export function readCard(text: string, d: MoneyDraft, s: AppState): Reading {
  const out: Reading = { fix: {}, cue: false, same: false, verb: false, notKind: false, left: [] };
  let raw = latinDigits(text);
  const day = (x: string | null) => {
    if (!x) return false;
    if (x > todayISO()) out.future = x;
    else out.fix.date = x;
    return true;
  };
  // «الموبايل 010…», «خليه خدمة», «ليه عندنا 15000»: a new supplier's own fields first.
  if (d.kind === "supplierAdd") {
    const { rest, ...f } = supplierFields(raw, false);
    if (Object.keys(f).length) {
      out.fix.sup = f;
      if (f.name !== undefined || f.amount !== undefined || f.address !== undefined || f.owesUs || (f.phone && /(موب[اي]|تل[يف]|رقم|نمر|واتس)/.test(norm(raw)))) out.cue = true;
    }
    raw = rest;
  }
  // «البيان: ...»: the rest of the message, as written.
  const note = raw.match(/(?:^|[\s،,])(?:ال)?(?:ملاحظ[ةه]|ملاحظات|بيان)\s*[:：]?\s*(?:تبقى|يبقى|خليها|خليه)?\s*(\S[\s\S]*)$/);
  if (note) {
    out.fix.note = note[1].trim().slice(0, 200);
    raw = raw.slice(0, note.index);
    out.cue = true;
  }
  raw = raw.replace(/(?<!\d)(\d{1,2})\s*[/\-]\s*(\d{1,2})(?:\s*[/\-]\s*(\d{4}|\d{2}))?(?!\d)/g, (m, a, b, y) => (day(dayOf(Number(a), Number(b), y ? Number(y.length === 2 ? `20${y}` : y) : undefined)) ? " " : m));
  const w = numerals(norm(raw).replace(/[.,](?=\s|$)/g, "").split(" ").filter(Boolean));
  const people = partiesOf(d, s);
  const spends = d.kind === "expense" || d.kind === "custodySpend";
  let old = false;
  let sign = 0;
  let i = 0;
  while (i < w.length) {
    const x = w[i];
    const bare = variants(x);
    const next = w[i + 1] ?? "";
    if (OLD.test(x) && (x !== "بدل" && x !== "مكان" ? true : i > 0)) {
      old = true;
      i++;
      continue;
    }
    if (NO.test(x) || CHANGE.test(x.replace(/^و(?=..)/, ""))) {
      out.cue = true;
      i++;
      continue;
    }
    if (/^(زود|زودها|زوده|ضيف|ضيفي)$/.test(x) || /^(نقص|نقصها|نقصه|اخصم)$/.test(x)) {
      sign = /^(زود|ضيف)/.test(x) ? 1 : -1;
      i++;
      continue;
    }
    // The day.
    const dm = /^\d{1,2}$/.test(x) ? MONTH_OF.get(next) : undefined;
    if (dm && !old) {
      if (!day(dayOf(Number(x), dm))) out.left.push(x);
      i += 2;
      continue;
    }
    if (/^اول$/.test(x) && /^(امبارح|امس)$/.test(next)) {
      if (!old) out.fix.date = addDaysISO(todayISO(), -2);
      old = false;
      i += 2;
      continue;
    }
    if (bare.some((v) => /^(امبارح|امس|بارح|البارح)$/.test(v)) || bare.some((v) => /^(النهارده|انهارده|نهارده|النهاردا)$/.test(v))) {
      if (!old) out.fix.date = bare.some((v) => /نهارد/.test(v)) ? todayISO() : addDaysISO(todayISO(), -1);
      old = false;
      i++;
      continue;
    }
    if (/^يوم$/.test(x) && /^\d{1,2}$/.test(next)) {
      const month = MONTH_OF.get(w[i + 2] ?? "");
      if (!old && !day(dayOf(Number(next), month))) out.left.push(next);
      old = false;
      i += month ? 3 : 2;
      continue;
    }
    const wd = WEEKDAYS.find(([re]) => re.test(x));
    if (wd && !old) {
      const back = (new Date(`${todayISO()}T12:00:00Z`).getUTCDay() - wd[1] + 7) % 7;
      out.fix.date = addDaysISO(todayISO(), -back);
      i++;
      if (w[i] === "اللي" && /^(فات|فاتت)$/.test(w[i + 1] ?? "")) i += 2;
      continue;
    }
    // Numbers.
    const num = numberAt(w, i);
    if (num) {
      const after = w[i + num.len] ?? "";
      if (/^(شهر|شهور|اشهر)$/.test(after)) {
        if (!old && d.kind === "advance") out.fix.months = Math.min(60, num.n);
        else if (!old) out.left.push(x, after);
        old = false;
        i += num.len + 1;
        continue;
      }
      if (old) out.was = num.n;
      else if (sign && !/^ل/.test(x) && !/^(ل|الي)$/.test(w[i - 1] ?? "")) out.fix.add = sign * num.n;
      else if (out.fix.amount !== undefined && out.fix.amount !== num.n) out.left.push(x);
      else out.fix.amount = num.n;
      old = false;
      sign = 0;
      i += num.len;
      continue;
    }
    // «شهرين»
    if (x === "شهرين" && d.kind === "advance") {
      if (!old) out.fix.months = 2;
      old = false;
      i++;
      continue;
    }
    // «على شغلانة أحمد»
    if (spends && /^[وبلف]?(ال)?(شغلانه|شغلانات|تعاقد|طلبيه|اوردر|مشروع)$/.test(x)) {
      const c = nameAt(w, i + 1, s.customers);
      if (!old) c?.id ? (out.fix.job = c.id) : out.left.push(x);
      old = false;
      i += 1 + (c?.len ?? 0);
      continue;
    }
    // Who, from where, on what: the longest name that fits.
    const who = nameAt(w, i, people);
    const acct = accountAt(w, i, s);
    if (acct && acct.len >= (who?.len ?? 0)) {
      if (!old) acct.id ? (out.fix.accountId = acct.id) : out.left.push(x);
      old = false;
      i += acct.len;
      continue;
    }
    if (who) {
      if (!old) {
        if (!who.id) out.left.push(x);
        else if (who.id === partyNow(d)) out.same = true;
        else out.fix.party = who.id;
      }
      old = false;
      i += who.len;
      continue;
    }
    if ((d.kind === "collect" || d.kind === "supplier") && (/^[وكب]?(ال)?مقدم(ه|ا)?$/.test(x) || (x === "تحت" && /^الحساب$/.test(next)))) {
      if (!old) out.fix.prepay = true;
      old = false;
      i += x === "تحت" ? 2 : 1;
      continue;
    }
    const kind = KIND_WORDS.find(([re]) => bare.some((v) => re.test(v)));
    if (kind && (kind[1].includes(d.kind) || old)) {
      if (old) out.notKind = out.notKind || kind[1].includes(d.kind);
      else out.same = out.verb = true;
      old = false;
      i++;
      continue;
    }
    const cat = spends ? categoryOf(x, s.expenseCategories) : null;
    if (cat) {
      if (!old) out.fix.category = cat;
      old = false;
      i++;
      continue;
    }
    if (bare.some((v) => FILLER.test(v)) || FILLER.test(x.replace(/^و(?=..)/, ""))) {
      i++;
      continue;
    }
    out.left.push(x);
    old = false;
    i++;
  }
  if (sign) out.left.push("زود");
  if (old) out.left.push("مش");
  // «6000 مش 5000», «نقل مش صيانة», «زودها 500» are corrections with no other word for it.
  if (out.was !== undefined || out.fix.add !== undefined || (w.some((x, k) => OLD.test(x) && (k > 0 || x === "مش")) && Object.keys(out.fix).length > 0)) out.cue = true;
  return out;
}

// ---------- the change itself ----------

const NO_AMOUNT: MoneyKind[] = ["stage", "materials", "issue", "salary", "payrollAdj"];
const NO_ACCOUNT: MoneyKind[] = ["stage", "materials", "issue", "payrollAdj", "custodySpend", "supplierAdd"];
const sameMoney = (a: number, b: number) => Math.abs(a - b) < 0.005;

/** The card with what was said on it, the rest as it was; null when this kind of card can't take it. */
export function applyFix(d: MoneyDraft, f: CardFix, s: AppState): MoneyDraft | null {
  let out = { ...d };
  const amount = f.amount ?? (f.add !== undefined ? d.amount + f.add : undefined);
  if (amount !== undefined) {
    if (NO_AMOUNT.includes(d.kind) || (d.kind === "purchase" && d.lines.length) || !(amount > 0)) return null;
    out.amount = Math.round(amount * 100) / 100;
    // Scrap by the ton: the total was said, so the ton's price follows it.
    if (d.kind === "otherIncome" && d.oiKind === "scrap" && d.tons > 0) out.pricePerTon = Math.round((out.amount / d.tons) * 100) / 100;
  }
  if (f.accountId) {
    if (NO_ACCOUNT.includes(d.kind) || (d.kind === "asset" && d.assetPay !== "account")) return null;
    out.accountId = f.accountId;
  }
  if (f.date) {
    if (d.kind === "obligationAdd") return null;
    // Windows made for others: the day they were made follows the money's, as when the card was made.
    if (d.madeOn === d.date || d.madeOn > f.date) out.madeOn = f.date;
    out.date = f.date;
  }
  if (f.category) {
    if (d.kind !== "expense" && d.kind !== "custodySpend") return null;
    out.category = f.category;
  }
  if (f.months !== undefined) {
    if (d.kind !== "advance" || f.months < 1) return null;
    out.months = f.months;
  }
  if (f.note !== undefined) out.note = f.note;
  if (f.sup) out = applySupplier(out, f.sup);
  if (f.job) {
    const orderId = jobsOf(s, f.job)[0]?.id;
    if ((d.kind !== "expense" && d.kind !== "custodySpend") || !orderId) return null;
    out.customerId = f.job;
    out.orderId = orderId;
  }
  if (f.party) {
    if (d.kind.startsWith("custody") || d.kind === "drawing") out = { ...out, person: f.party, ambiguous: undefined };
    else if (d.kind === "supplier" || d.kind === "purchase" || d.kind === "asset") out = { ...out, supplierId: f.party, ambiguous: undefined };
    else if (d.kind === "advance" || d.kind === "salary") out = { ...out, employeeId: f.party, ambiguous: undefined };
    else if (d.kind === "collect" || d.kind === "stage" || d.kind === "materials" || d.kind === "issue") out = withCustomer(out, f.party, s);
    else return null;
  }
  if (f.prepay) {
    if (d.kind !== "collect" && d.kind !== "supplier") return null;
    out.prepay = true;
    if (d.kind === "collect") out.orderId = null;
  }
  return out;
}

/** «لا دي سلفة لإسلام»: the same money on another kind of card. */
function otherKind(text: string, d: MoneyDraft, r: Reading, s: AppState): MoneyDraft | null {
  // Without the «no» and without what it says it is not.
  const said = norm(text)
    .split(" ")
    .filter((x) => !NO.test(x) && !CHANGE.test(x))
    .join(" ")
    .replace(/(^|\s)(مش|وليس)\s+\S+/g, " ")
    .trim();
  if (!said || d.kind === "supplierAdd") return null;
  const amount = r.fix.amount ?? d.amount;
  const p = [said, `${said} ${amount > 0 ? amount : 1}`].map((x) => parseMoney(x, s)).find((x): x is Extract<Parsed, { type: "draft" }> => x.type === "draft");
  if (!p || p.draft.kind === d.kind || ["purchase", "materials", "issue", "stage", "salary", "obligationAdd", "supplierAdd"].includes(p.draft.kind)) return null;
  return { ...p.draft, amount: NO_AMOUNT.includes(p.draft.kind) ? 0 : amount, date: r.fix.date ?? d.date, madeOn: r.fix.date ?? d.date, accountId: p.draft.accountId ?? r.fix.accountId ?? d.accountId, note: d.note };
}

// ---------- which card ----------

/** A new supplier's card stands under the payment he is added for: that payment, and his card. */
const whose = (c: FixCard, open: FixCard[]) => [...open.filter((x) => x.draft.kind !== "supplierAdd").slice(-1), c];
/** Then «من البنك» is about the payment, and an amount alone may be about either. */
function notHis(c: FixCard, r: Reading, open: FixCard[]): FixCard | "ask" | null {
  const [pay, his] = whose(c, open);
  if (c.draft.kind !== "supplierAdd" || !his || r.fix.sup) return null;
  if (r.fix.accountId || r.fix.category) return pay;
  return r.fix.amount !== undefined || r.fix.add !== undefined ? "ask" : null;
}

/**
 * What a message means for the cards in the chat. `own`: how it reads on its
 * own. `cued`: only a message that says it is a correction (asked before
 * anything else reads it); otherwise also bare pieces («من البنك», «امبارح»)
 * right under a card. `card`: the card already chosen.
 */
export function readFix(text: string, own: Parsed, cards: FixCard[], s: AppState, opts: { cued: boolean; card?: string }): FixRead {
  const open = cards.filter((c) => c.open);
  const last = cards[cards.length - 1];
  const probe = last && readCard(text, last.draft, s);
  if (!probe) return { kind: "none" };
  const some = (r: Reading) => Object.keys(r.fix).length > 0 || !!r.future;

  if (!opts.cued && !opts.card) {
    // Pieces with no «no» or «make it»: only right under an open card, and only when nothing else is in them.
    const c = open.find((x) => x.last);
    if (!c || own.type === "draft" || own.type === "query" || own.type === "askSupplier") return { kind: "none" };
    const r = readCard(text, c.draft, s);
    if (r.left.length || r.verb || !some(r)) return { kind: "none" };
    const other = notHis(c, r, open);
    if (other === "ask") return { kind: "ask", ids: whose(c, open).map((x) => x.id) };
    if (other) return finish(other, readCard(text, other.draft, s), text, s);
    // «المبلغ 6000» names the card's own field.
    if (r.fix.amount !== undefined && !/(^| )المبلغ( |$)/.test(norm(text))) return NO_AMOUNT.includes(c.draft.kind) || sameMoney(r.fix.amount, c.draft.amount) ? { kind: "none" } : { kind: "ask", ids: [c.id], fresh: r.fix.amount };
    return finish(c, r, text, s);
  }

  // A question («مش متحصل كام؟»), or an operation that only sounds like a correction.
  if (!opts.card && own.type === "query") return { kind: "none" };
  if (!probe.cue && !opts.card) return { kind: "none" };
  const starts = NO.test(norm(text).split(" ")[0] ?? "") || CHANGE.test(norm(text).split(" ")[0] ?? "");
  // «سلفة إسلام خليها 600» reads as an operation too: it is a correction only of an open card it names.
  const named = own.type === "draft" && !starts && probe.was === undefined && !opts.card;
  if (named && !/^[^\d]*(^|\s)(خلي|خليها|خليه|عدلها|عدله|قصدي)\s+(ل|ب)?\s*\d/.test(norm(text))) return { kind: "none" };

  let c = opts.card ? open.find((x) => x.id === opts.card) : undefined;
  if (!c) {
    const read = open.map((x) => ({ c: x, r: readCard(text, x.draft, s) }));
    // «6000 مش 5000»: the card with 5000 on it.
    const was = probe.was !== undefined ? read.filter((x) => sameMoney(x.c.draft.amount, probe.was!)) : [];
    if (probe.was !== undefined && !was.length && last && !last.open && sameMoney(last.draft.amount, probe.was)) return { kind: "saved" };
    // «سلفة إسلام خليها 600»: the card about him.
    const about = read.filter((x) => x.r.same && !x.r.left.length && some(x.r) && x.r.fix.party === undefined);
    const both = was.filter((x) => about.includes(x));
    if (was.length === 1) c = was[0].c;
    else if (both.length === 1) c = both[0].c;
    else if (was.length > 1) return { kind: "ask", ids: was.map((x) => x.c.id) };
    else if (about.length === 1) c = about[0].c;
    else if (named) return { kind: "none" };
    else {
      // Nothing names a card: the one just made, unless several were made together.
      if (!last.open) return !open.length || last.last ? { kind: "saved" } : { kind: "ask", ids: open.map((x) => x.id) };
      const group = open.filter((x) => x.many);
      if (last.many && group.length > 1) return { kind: "ask", ids: (about.length > 1 ? about.map((x) => x.c) : group).map((x) => x.id) };
      c = last;
      const other = notHis(c, probe, open);
      if (other === "ask") return { kind: "ask", ids: whose(c, open).map((x) => x.id) };
      c = other ?? c;
    }
  }
  return finish(c, readCard(text, c.draft, s), text, s);
}

function finish(c: FixCard, r: Reading, text: string, s: AppState): FixRead {
  if (r.future && !Object.keys(r.fix).length) return { kind: "future", date: r.future };
  const has = Object.keys(r.fix).length > 0;
  if (r.left.length || r.notKind || !has) {
    const other = otherKind(text, c.draft, r, s);
    return other ? { kind: "edit", id: c.id, draft: withWords(other, text) } : { kind: "unclear", id: c.id };
  }
  const draft = applyFix(c.draft, r.fix, s);
  return draft ? { kind: "edit", id: c.id, draft: r.fix.note === undefined ? withWords(draft, text) : draft } : { kind: "byHand", id: c.id };
}

/** The card's note is the message it came from: the correction goes under it, so the two don't disagree. */
export const withWords = (d: MoneyDraft, text: string): MoneyDraft => ({ ...d, note: d.note && d.kind !== "supplierAdd" ? `${d.note.slice(0, 200 - Math.min(80, text.trim().length) - 1)}\n${text.trim().slice(0, 80)}` : d.note });

/** The account and the day named beside the amount a card was waiting for («5000 من البنك»). */
export function alsoSaid(d: MoneyDraft, text: string, s: AppState): MoneyDraft {
  const { fix } = readCard(text, d, s);
  return applyFix(d, { ...(fix.accountId ? { accountId: fix.accountId } : {}), ...(fix.date ? { date: fix.date } : {}) }, s) ?? d;
}

/** The AI's reading of an unclear correction, its names matched against our own records. Null when it adds nothing. */
export function fixFromAi(ai: AiMoney, d: MoneyDraft, s: AppState): MoneyDraft | null {
  const f: CardFix = {};
  if (ai.amount > 0 && !sameMoney(ai.amount, d.amount)) f.amount = ai.amount;
  if (ai.category && s.expenseCategories.includes(ai.category) && ai.category !== d.category && (d.kind === "expense" || d.kind === "custodySpend")) f.category = ai.category;
  if (ai.months > 0 && d.kind === "advance" && ai.months !== d.months) f.months = ai.months;
  if (ai.date && ai.date <= todayISO() && ai.date !== d.date) f.date = ai.date;
  const one = (text: string, list: Named[]) => {
    const m = text ? matchParty(text, list, (x) => x.name) : [];
    return m.length === 1 ? m[0].id : undefined;
  };
  const accountId = one(ai.account ?? "", s.accounts.filter((a) => a.active && a.kind !== "custody"));
  if (accountId && accountId !== d.accountId) f.accountId = accountId;
  const party = one(ai.party, partiesOf(d, s));
  if (party && party !== partyNow(d)) f.party = party;
  return Object.keys(f).length ? applyFix(d, f, s) : null;
}

/** «المبلغ: 5,000 ← 6,000»: every field that is not what it was. "" when nothing changed. */
export function describeFix(a: MoneyDraft, b: MoneyDraft, s: AppState, lang: "ar" | "en"): string {
  const tm = (k: MoneyTKey) => MONEY_T[lang][k];
  const name = (list: Named[], id: string | null) => list.find((x) => x.id === id)?.name.trim() ?? "";
  const rows: [MoneyTKey, (d: MoneyDraft) => string][] = [
    ["kind", (d) => tm(`k_${d.kind}`)],
    ["sup_name", (d) => d.sup?.name ?? ""],
    ["sup_phone", (d) => d.sup?.phone ?? ""],
    ["sup_kind", (d) => (d.sup ? tm(`sup_${d.sup.kind}`) : "")],
    ["sup_address", (d) => d.sup?.address ?? ""],
    b.kind === "supplierAdd" ? ["sup_opening", (d) => fmtMoney(d.amount)] : ["amount", (d) => (d.amount > 0 ? fmtMoney(d.amount) : "")],
    ["account", (d) => name(s.accounts, d.accountId)],
    ["date", (d) => fmtDate(d.date)],
    ["category", (d) => (d.kind === "expense" || d.kind === "custodySpend" ? d.category : "")],
    ["customer", (d) => name(s.customers, d.customerId)],
    ["supplier", (d) => name(s.suppliers, d.supplierId)],
    ["employee", (d) => name(s.employees, d.employeeId)],
    ["person", (d) => (d.kind === "drawing" ? "" : d.person)],
    ["partner", (d) => (d.kind === "drawing" ? d.person : "")],
    ["order", (d) => (d.prepay ? tm("prepayOption") : (s.orders.find((o) => o.id === d.orderId)?.number ?? ""))],
    ["months", (d) => (d.kind === "advance" ? String(d.months) : "")],
    // The correction's own words under the note are not a change to show.
    ["note", (d) => (d === b && b.note.startsWith(`${a.note}\n`) ? a.note : d.note)],
  ];
  const arrow = lang === "ar" ? "←" : "→";
  return rows.flatMap(([k, f]) => (f(a) === f(b) || !f(b) ? [] : [`${tm(k)}: ${f(a) ? `${f(a)} ${arrow} ` : ""}${f(b)}`])).join("\n");
}
