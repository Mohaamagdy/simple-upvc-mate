import { THOUSAND, WEAK_FIRST, blankDraft, findAmount, isTrade, matchParty, norm, openPurchases, parseMoney, variants, words, type MoneyDraft } from "./money-bot";
import { latinDigits, normalizeMobile } from "./quote-ai";
import type { AppState, Supplier, SupplierKind } from "./types";

/**
 * A supplier who is not in the app yet, added from the money assistant:
 *
 * - readNewSupplier: «سجل مورد جديد النور للزجاج 01001234567» becomes a card,
 *   with what we owed him before («ليه عندنا 12000») as his opening balance.
 * - supplierFor: the same card out of a payment, a bill or an asset that names
 *   somebody we don't have.
 * - supplierFields: a message that changes that card («خليه خدمة», «الموبايل …»).
 * - similarSuppliers: who we already have by that name or phone, so nobody is
 *   added twice.
 *
 * All local: the name and the phone never go to the AI from here.
 * (Imports money-bot, which imports this: nothing of it may be used while the
 * module loads, only inside functions.)
 */

/** What the card holds about him; his opening balance is the draft's amount, on its date. */
export interface NewSupplier {
  name: string;
  phone: string;
  kind: SupplierKind;
  /** Shown only when it was said. */
  address: string;
  /** Suppliers like him that were asked about and are somebody else. */
  notSame: string[];
  /** «لينا عنده 5000»: said, but an opening balance is only what we owe. */
  owesUs?: boolean;
  /** A voice note's phone never reaches us: it has to be typed. */
  phoneLost?: boolean;
}

// ---------- the words ----------

const ADD_VERB = /^(سجل|سجلي|سجللي|سجلنا|اسجل|نسجل|تسجل|تسجيل|ضيف|ضيفي|ضيفلي|ضيفلنا|اضف|اضيف|نضيف|تضيف|اضافه|كود|كودي|كودلي|اكود|نكود|تكود|تكويد)$/;
/** These read as something else without «جديد» («سجل المورد الأهرام» asks for his history). */
const NEEDS_NEW = /^(سجل|سجلي|سجللي|سجلنا|تسجيل|كود)$/;
const POLITE = /^(و|لو|سمحت|من|فضلك|ممكن|عايز|عايزه|عايزين|عاوز|عاوزه|عاوزين|محتاج|محتاجين|نفسي|طيب|تمام|معلش|يا|باشا|ريس|لي|لنا|ليا|انا|احنا|عندنا|فيه|في|اعمل|اعملي|اعمللي|نعمل|حط|حطلي)$/;
const SUPPLIER = /^[وك]?(ال)?مورد$/;
const NEW = /^(ال)?جديد$/;
/** Money that is not his opening balance: the message goes on to an operation. */
const CLAUSE = /^و?(دفعنا|دفعت|دفعناله|سددنا|سددت|سددناله|حولنا|حولت|حولناله|ادينا|اديناه|اديناله|صرفنا|صرفت|صرفناله|اشترينا|استلمنا|جبنا|جاب|جابلنا|جالنا|وصلنا|فاتوره|فاتورته|بفاتوره|دفعه|سلفه)$/;
/** A request about money or records, not about adding someone («سجل دفعة لمورد جديد»). */
const NOT_ADD = /^[وبل]?(ال)?(دفعه|دفعات|فاتوره|فواتير|مصروف|مصاريف|تحصيل|سلفه|مبلغ|مقدم|رصيد|حساب|كشف|حركات|قسط|شيك|تحويل|عهده|كام|مين|ايه|فين|امسح|الغي|شيل|احذف|عدل)$/;
const PHONE_WORD = /^و?(ال)?(موبايل|موبيل|موبايله|موبيله|تليفون|تلفون|تليفونه|تلفونه|رقم|رقمه|رقمها|نمره|نمرته|واتس|واتساب|واتسابه|فون)$/;
const NAME_WORD = /^و?(ال)?(اسم|اسمه|اسمها|باسم)$/;
const ADDRESS_WORD = /^و?(ال)?(عنوان|عنوانه|عنوانها)$/;
const KIND_WORD = /^و?(ال)?(نوع|نوعه|نوعها)$/;
const SERVICE = /^(مورد)?خدم(ه|ات)$/;
const MATERIALS = /^(خامات|بضاعه|مواد|خامه)$/;
/** Work and not goods, when nobody said which. */
const SERVICE_WORK = /^(ال)?(نقل|نقليات|شحن|تركيب|تركيبات|ونش|اوناش|تحميل|مشال|مصنعيه|عماله|صيانه)$/;
/** Said about what we owe him before the app. */
const OWED = /^و?(ليه|له|لهم|ليهم|لها|ليها|علينا|رصيد|رصيده|رصيدها|مستحق|باقيله|فاضله)$/;
const OWED_MORE = /^(عندنا|علينا|له|ليه|افتتاحي|الافتتاحي|سابق|قديم|القديم|اول|المده|مده|ب|مبلغ|هو|كان|كانله|حساب|قديمه|من|قبل|كده|كدا)$/;
const OWES_US = /^و?(لينا|عليه|عليهم|عليها)$/;
const NO_BALANCE = /^(مالوش|ملوش|مالهاش|مالهمش|بدون|من|بلاش|صفر|امسح|شيل|الغي)$/;
const JOINER = /^(و|ورقمه|رقمه|ده|دي|هو|هي|يبقي|كمان|بس|جنيه|جنيها|ج|جم|مصري)$/;
const ALL_POLITE = /^(صباح|مساء|شكرا|متشكر|تسلم|اه|ايوه|لا|لأ|تمام|اوك|ok|ازيك|سلام|السلام|مش|ليه|ايه|كام|فين|مين|ازاي|امتي|هل)$/;

interface Tok {
  raw: string;
  n: string;
}
/** Words as written beside their folded form; «|» where a comma, a colon or a new line parts them. */
function tokens(text: string): Tok[] {
  const parted = latinDigits(text)
    .replace(/(\d)[,،٬](?=\d{3}(?!\d))/g, "$1")
    .replace(/[،,؛;:\n«»"“”()؟?!]+|\s[-–—]+\s/g, " | ");
  return parted
    .split(/\s+/)
    .filter(Boolean)
    .map((raw) => ({ raw: /^(\||\p{L}\.)$/u.test(raw) ? raw : raw.replace(/^[.\-–—_*•]+|[.\-–—_*]+$/g, ""), n: raw === "|" ? "|" : norm(raw).replace(/[.]+$/, "") }))
    .filter((x) => x.raw && x.n);
}

/** Phone numbers in a message, as digits, and the message without them. */
function phonesIn(text: string): { phone: string; rest: string; lost: boolean } {
  const found: string[] = [];
  const rest = latinDigits(text)
    // A mobile with its country code or its spaces, else a landline or a mistyped one: a zero first, 8 digits or more.
    .replace(/(?<![\d+])(?:(?:\+|00)20[ \-]?0?|0)1[0-25](?:[ \-]?\d){8}(?!\d)|(?<![\d.,+])0\d{1,3}[ \-]?\d{6,9}(?![\d.,]\d)(?!\d)/g, (m) => {
      const d = normalizeMobile(m);
      if (!found.includes(d)) found.push(d);
      return " | ";
    });
  return { phone: found.join(" / "), rest: rest.replace(/\[رقم\]/g, " | "), lost: !found.length && /\[رقم\]/.test(text) };
}

const amountAt = (w: Tok[], i: number): { n: number; len: number } | null => {
  const m = w[i]?.n.match(/^[ب]?(\d+(?:\.\d+)?)(k|ك)?$/);
  if (m) {
    const k = !m[2] && THOUSAND.test(w[i + 1]?.n ?? "");
    return { n: Math.round(Number(m[1]) * (m[2] || k ? 1000 : 1) * 100) / 100, len: k ? 2 : 1 };
  }
  if (/^ب?(الفين|الفان)$/.test(w[i]?.n ?? "")) return { n: 2000, len: 1 };
  if (/^ب?الف$/.test(w[i]?.n ?? "")) return { n: 1000, len: 1 };
  return null;
};

/** «ليه عندنا 12000», «رصيده 12 ألف»: how long it is, and how much. */
function owedAt(w: Tok[], i: number): { n: number; len: number; us: boolean } | null {
  const us = OWES_US.test(w[i].n);
  if (!us && !OWED.test(w[i].n)) return null;
  let j = i + 1;
  while (j < w.length && j < i + 6 && (OWED_MORE.test(w[j].n) || (us && /^(عنده|عندهم|عندها|فلوس)$/.test(w[j].n)) || w[j].n === "فلوس" || w[j].n === "|")) j++;
  const a = amountAt(w, j);
  return a ? { n: a.n, len: j + a.len - i, us } : null;
}

export interface SupplierFields {
  name?: string;
  phone?: string;
  kind?: SupplierKind;
  address?: string;
  amount?: number;
  owesUs?: boolean;
  phoneLost?: boolean;
  /** What is left of the message, folded: words that are none of these. */
  rest: string;
}

/** The name as it will be saved: the words as written, without what only leads to it or follows it. */
function nameOf(w: Tok[]): string {
  const x = [...w];
  while (x.length && (JOINER.test(x[0].n) || NAME_WORD.test(x[0].n))) x.shift();
  while (x.length && (JOINER.test(x[x.length - 1].n) || PHONE_WORD.test(x[x.length - 1].n))) x.pop();
  return x.map((t) => t.raw).join(" ").slice(0, 80);
}

/**
 * What a message says about a supplier, each thing by the word that names it.
 * `free`: words with no such name in front are his name (a message that adds
 * him); otherwise they are left in `rest`.
 */
export function supplierFields(text: string, free: boolean): SupplierFields {
  const p = phonesIn(text);
  const w = tokens(p.rest);
  const out: SupplierFields = { rest: "" };
  if (p.phone) out.phone = p.phone;
  if (p.lost) out.phoneLost = true;
  const left: Tok[] = [];
  const name: Tok[] = [];
  let named = false;
  let closed = false;
  const upTo = (i: number, stop: (t: Tok, k: number) => boolean) => {
    let j = i;
    while (j < w.length && w[j].n !== "|" && !stop(w[j], j)) j++;
    return j;
  };
  const isField = (t: Tok, k: number) => PHONE_WORD.test(t.n) || KIND_WORD.test(t.n) || ADDRESS_WORD.test(t.n) || !!owedAt(w, k);
  let i = 0;
  while (i < w.length) {
    const t = w[i];
    if (t.n === "|") {
      if (name.length) closed = true;
      i++;
      continue;
    }
    const owed = owedAt(w, i);
    if (owed) {
      if (owed.us) out.owesUs = true;
      else out.amount = owed.n;
      if (name.length) closed = true;
      i += owed.len;
      continue;
    }
    // «مالوش رصيد», «من غير رصيد».
    const bal = upTo(i, (x, k) => k > i + 2 || /^(ال)?رصيد$/.test(x.n));
    if (!free && NO_BALANCE.test(t.n) && /^(ال)?رصيد$/.test(w[bal]?.n ?? "")) {
      out.amount = 0;
      i = bal + 1;
      continue;
    }
    if (KIND_WORD.test(t.n) && [i + 1, i + 2].some((k) => SERVICE.test(w[k]?.n ?? "") || MATERIALS.test(w[k]?.n ?? ""))) {
      i++;
      continue;
    }
    if (ADDRESS_WORD.test(t.n)) {
      const from = w[i + 1]?.n === "|" ? i + 2 : i + 1;
      const j = upTo(from, (x, k) => PHONE_WORD.test(x.n) || KIND_WORD.test(x.n) || NAME_WORD.test(x.n) || !!owedAt(w, k));
      out.address = w.slice(from, j).map((x) => x.raw).join(" ").slice(0, 120);
      if (name.length) closed = true;
      i = j;
      continue;
    }
    // «اسمه النور للزجاج», «غير الاسم لـ النور».
    if (NAME_WORD.test(t.n)) {
      let from = w[i + 1]?.n === "|" ? i + 2 : i + 1;
      while (/^(ل|الي|يبقي|تبقي|هو|خليه|بقي|كده|كدا)$/.test(w[from]?.n ?? "")) from++;
      const j = upTo(from, isField);
      const said = w.slice(from, j);
      // «الاسم النور مش النورس»: what it was is not part of it.
      const not = said.findIndex((x) => /^(مش|بدل|وليس)$/.test(x.n));
      const kindAt = said.length > 1 && (SERVICE.test(said[said.length - 1].n) || MATERIALS.test(said[said.length - 1].n)) && not < 0 ? said.length - 1 : -1;
      const value = nameOf(said.slice(0, not >= 0 ? not : kindAt >= 0 ? kindAt : undefined));
      if (value) {
        out.name = value;
        named = true;
        if (kindAt >= 0) out.kind = SERVICE.test(said[kindAt].n) ? "service" : "materials";
        i = j;
        continue;
      }
    }
    if (PHONE_WORD.test(t.n)) {
      if (name.length) closed = true;
      if (!out.phone) left.push(t);
      i++;
      continue;
    }
    const prev = w[i - 1]?.n;
    const next = w[i + 1]?.n;
    // «… مورد خدمة»
    if (SUPPLIER.test(t.n) && (SERVICE.test(next ?? "") || MATERIALS.test(next ?? ""))) {
      i++;
      continue;
    }
    const alone = (prev === undefined || prev === "|" || SUPPLIER.test(prev) || KIND_WORD.test(prev) || (free && !name.length)) || next === undefined || next === "|" || (!!w[i + 1] && !!owedAt(w, i + 1));
    if ((SERVICE.test(t.n) || MATERIALS.test(t.n)) && (!free || alone)) {
      // «خدمة مش خامات».
      if (/^(مش|بدل|وليس)$/.test(prev ?? "")) {
        const k = left.map((x) => x.n).lastIndexOf(prev!);
        if (k >= 0) left.splice(k, 1);
        if (!out.kind) out.kind = SERVICE.test(t.n) ? "materials" : "service";
      } else out.kind = SERVICE.test(t.n) ? "service" : "materials";
      i++;
      continue;
    }
    if (free && !named && !closed) {
      // A big number with no word about it: what we owe him, shown on the card to be checked.
      const a = amountAt(w, i);
      const after = a && w[i + a.len]?.n;
      if (a && a.n >= 1000 && out.amount === undefined && (!after || after === "|" || JOINER.test(after) || PHONE_WORD.test(after) || SERVICE.test(after) || MATERIALS.test(after) || ADDRESS_WORD.test(after))) {
        out.amount = a.n;
        closed = name.length > 0;
        i += a.len;
        continue;
      }
      name.push(t);
    } else left.push(t);
    i++;
  }
  if (free && !named && name.length) out.name = nameOf(name);
  out.rest = left.map((x) => x.raw).join(" ");
  return out;
}

/** Service when he is said to carry, lift or fit things, else goods. */
const kindOf = (text: string): SupplierKind => (words(text).some((x) => variants(x).some((v) => SERVICE_WORK.test(v))) ? "service" : "materials");

const cardOf = (s: AppState, f: Partial<SupplierFields>, said: string): MoneyDraft => ({
  ...blankDraft("supplierAdd", s),
  amount: f.amount ?? 0,
  // Words of the message with no place on the card are kept, not dropped.
  note: tokens(f.rest ?? "").filter((x) => x.raw !== "|" && !JOINER.test(x.n) && !PHONE_WORD.test(x.n) && !POLITE.test(x.n)).map((x) => x.raw).join(" ").slice(0, 200),
  sup: {
    name: f.name ?? "",
    phone: f.phone ?? "",
    kind: f.kind ?? kindOf(said),
    address: f.address ?? "",
    notSame: [],
    ...(f.owesUs ? { owesUs: true } : {}),
    ...(f.phoneLost ? { phoneLost: true } : {}),
  },
});

/**
 * «سجل مورد جديد النور للزجاج 01001234567», «ضيف النور للزجاج مورد جديد»,
 * «مورد جديد اسمه النور»: his card. `then` is an operation said with it
 * («… ودفعنا له 5000»): its own card, waiting for him or standing alone.
 */
export function readNewSupplier(text: string, s: AppState): { draft: MoneyDraft; then?: MoneyDraft } | null {
  const w = tokens(phonesIn(text).rest);
  let i = 0;
  while (i < w.length && (POLITE.test(w[i].n) || w[i].n === "|")) i++;
  const verb = ADD_VERB.test(w[i]?.n ?? "") ? w[i].n : "";
  let j = verb ? i + 1 : i;
  while (verb && POLITE.test(w[j]?.n ?? "")) j++;
  let isNew = false;
  /** Where the words about him start, and those before «مورد» («ضيف النور مورد جديد»). */
  let from = -1;
  let before: Tok[] = [];
  if (SUPPLIER.test(w[j]?.n ?? "")) {
    from = j + 1;
    // «مورد زجاج جديد اسمه …»
    const at = NEW.test(w[from]?.n ?? "") ? 1 : NEW.test(w[from + 1]?.n ?? "") && isTrade(w[from].n) ? 2 : 0;
    isNew = at > 0;
    from += at;
  } else {
    const k = w.findIndex((x, n) => n > j && SUPPLIER.test(x.n) && (NEW.test(w[n + 1]?.n ?? "") || (!!verb && !NEEDS_NEW.test(verb))));
    // «لقينا مورد جديد للزجاج» asks for nothing.
    if (!verb || k < 0 || k - j > 6) return null;
    before = w.slice(j, k);
    if (before.some((x) => NOT_ADD.test(x.n) || CLAUSE.test(x.n) || /\d{3,}/.test(x.n) || /^(من|ل|الي|علي|عند|مع)$/.test(x.n))) return null;
    isNew = NEW.test(w[k + 1]?.n ?? "");
    from = k + (isNew ? 2 : 1);
  }
  if (!verb && !isNew) return null;
  // «فيه مورد جديد عايز أضيفه»
  let rest = w.slice(from).filter((x) => !/^(عايز|عاوز|محتاج)(ه|ين)?$|^[انت]?(ضيف|سجل|كود)ه$/.test(x.n));
  // «سجل المورد حساب …», «مورد جديد ولا قديم؟»
  if (rest[0] && NOT_ADD.test(rest[0].n)) return null;
  if (!verb && /[؟?]/.test(text)) return null;

  const at = rest.findIndex((x) => CLAUSE.test(x.n));
  const clause = at >= 0 ? rest.slice(at) : [];
  if (at >= 0) rest = rest.slice(0, at);
  const phone = phonesIn(text);
  const about = [...before, ...(before.length && rest.length ? [{ raw: "|", n: "|" }] : []), ...rest].map((x) => x.raw).join(" ");
  const f = supplierFields(about, true);
  if (phone.phone) f.phone = phone.phone;
  if (phone.lost) f.phoneLost = true;
  // «المورد الجديد دفعنا له 5000»: a payment to somebody, not a name to add.
  if (!f.name && clause.length && !verb) return null;
  // Without «جديد», a supplier we have is asked about, as always («سجل المورد الأهرام»).
  if (!isNew && NEEDS_NEW.test(verb) && (!f.name || matchParty(f.name, s.suppliers, (x) => x.name).length)) return null;
  const draft = cardOf(s, f, about);
  if (!clause.length || !f.name) return { draft };
  return { draft, then: afterwards(clause.map((x) => (x.raw === "|" ? " " : x.raw)).join(" "), f.name, s) };
}

/** A line under «سجل مورد جديد …» in the same paste that goes on about him, or his phone and balance under a payment to him; not an operation of its own. */
export function isSupplierLine(text: string, d: MoneyDraft): boolean {
  if (!d.sup && !wantsSupplier(d)) return false;
  const w = tokens(phonesIn(text).rest).filter((x) => x.n !== "|");
  if (w[0] && CLAUSE.test(w[0].n)) return !!d.sup && (/^و?(دفعناله|سددناله|حولناله|اديناه|اديناله|صرفناله|فاتورته)$/.test(w[0].n) || /^(له|ليه|لهم|منه|منهم)$/.test(w[1]?.n ?? ""));
  if (!d.sup?.name && fillSupplier(d, text)) return true;
  const f = supplierFields(text, false);
  const some = f.name || f.phone || f.kind || f.address || f.amount !== undefined || f.owesUs;
  return !!some && tokens(f.rest).every((x) => JOINER.test(x.n) || POLITE.test(x.n));
}

/** «دفعنا له 5000» said right after adding him: that operation, waiting for him to be added. */
function afterwards(clause: string, name: string, s: AppState): MoneyDraft | undefined {
  const t = norm(clause);
  const alone = parseMoney(clause, s);
  if (/^و?صرف/.test(t) && !/(^|\s)(له|ليه|لهم)(\s|$)/.test(t)) return alone.type === "draft" ? alone.draft : undefined;
  const bill = /(فاتور|اشترينا|استلمنا|جبنا|جالنا|وصلنا)/.test(t);
  const plain = clause.replace(/(^|\s)(له|ليه|لهم|ليهم|منه|منهم)(?=\s|$)/g, " ").trim();
  const p = parseMoney(`${bill ? "فاتورة من المورد" : "دفعنا للمورد"} ${name} ${plain}`, s);
  const ok = p.type === "draft" && (p.draft.kind === "supplier" || p.draft.kind === "purchase") ? p.draft : { ...blankDraft(bill ? "purchase" : "supplier", s), amount: findAmount(clause) };
  return { ...ok, supplierId: null, ambiguous: undefined, said: name, note: `${plain} ${name}`.slice(0, 200) };
}

// ---------- from a card that names somebody we don't have ----------

const NAME_END = /^(من|كاش|نقدي|نقدا|علي|عن|في|امبارح|امس|النهارده|تحت|مقدم|مقدما|مقدمه|جنيه|جنيها|ج|جم|الف|الاف|ب|ل|يوم|شيك|تحويل|بشيك|بتحويل|قيمه|مبلغ|حساب|اجل|بالاجل|لشغلانه|شغلانه|انستا|انستاباي|فودافون|و|بخصوص|عشان|مقابل|كل|ده|دي|بسعر|عدد|الباقي|باقي)$/;
/** On a bill, the goods after his name are not part of it. */
const GOODS = /^(زجاج|لوح|الواح|عود|اعواد|بروفايل|سلك|اكسسوار|خامات|بضاعه)$/;
/** Whether the words name a supplier though none of ours is meant: «للمورد النور», «لمورد جديد». */
export const saysSupplier = (t: string) => /(^|\s)[ولب]?(ل|لل|ال|بال|وال)?مورد(\s|$)/.test(t);
export const saysNewSupplier = (t: string) => /(^|\s)[ولب]?(ل|لل|ال)?مورد\s+(ال)?جديد(\s|$)/.test(t);

/** Who a payment or a bill names: the words after «المورد», after «من» / «فاتورة» on a bill, or «لـ…» on a payment. */
export function saidName(text: string, bill: boolean): string {
  const w = tokens(phonesIn(text).rest);
  const take = (i: number): string => {
    let k = i;
    while (k < w.length && (NEW.test(w[k].n) || NAME_WORD.test(w[k].n) || w[k].n === "ل")) k++;
    const out: Tok[] = [];
    for (; k < w.length && out.length < 5; k++) {
      const x = w[k].n;
      if (x === "|" || /\d/.test(x) || (NAME_END.test(x) && !(x === "في" && w[k - 1]?.n === "بي")) || (bill && out.length > 0 && GOODS.test(x)) || CLAUSE.test(x) || PHONE_WORD.test(x) || owedAt(w, k)) break;
      out.push(w[k]);
    }
    return nameOf(out);
  };
  const s = w.findIndex((x) => /^[ولب]?(ل|لل|ال|بال|وال)?مورد$/.test(x.n));
  if (s >= 0) return take(s + 1);
  if (bill) {
    const from = w.findIndex((x) => x.n === "من");
    if (from >= 0 && take(from + 1)) return take(from + 1);
    const inv = w.findIndex((x) => /^(ال)?فاتوره$/.test(x.n));
    return inv >= 0 ? take(inv + 1) : "";
  }
  // «حولنا 5000 لشركة النور»
  const to = w.findIndex((x, i) => i > 0 && x.n.length > 3 && /^ل/.test(x.n) && !NAME_END.test(x.n));
  if (to < 0) return "";
  const raw = w[to].raw;
  const first = { raw: /^لل/.test(raw) ? `ال${raw.slice(2)}` : raw.replace(/^لـ?/, ""), n: "" };
  const more = take(to + 1);
  return [first.raw, more].filter(Boolean).join(" ");
}

/**
 * A bill's words without its supplier's name, so «للزجاج» in it is not read as
 * goods. Only a name that has such a word is taken out.
 */
export function withoutName(text: string, known: string | undefined): string {
  const name = known?.trim() || saidName(text, true);
  return name && words(name).some(isTrade) && !words(name).every(isTrade) ? text.replace(name, " ") : text;
}

/** The money in a payment that also says what we owed him: «دفعنا 5000 للمورد النور وليه عندنا 12000» is 5000. */
export function withoutOwed(text: string): { amount: number; owed: number } | null {
  const w = tokens(phonesIn(text).rest);
  for (let i = 0; i < w.length; i++) {
    const o = owedAt(w, i);
    // «دفعنا له 5000» is the payment itself.
    if (!o || o.us || (/^و?(له|ليه|لهم|ليهم)$/.test(w[i].n) && !w.slice(i, i + o.len).some((x) => /^(عندنا|علينا|رصيد)$/.test(x.n)))) continue;
    const amount = findAmount([...w.slice(0, i), ...w.slice(i + o.len)].map((x) => (x.raw === "|" ? "" : x.raw)).join(" "));
    if (amount > 0) return { amount, owed: o.n };
  }
  return null;
}

/** The new-supplier card for a payment, a bill or an asset whose supplier we don't have. */
export function supplierFor(d: MoneyDraft, s: AppState): MoneyDraft {
  const first = d.note.split("\n").slice(0, d.kind === "purchase" ? 2 : 1).join("\n");
  const name = d.said || saidName(first, d.kind !== "supplier");
  const owed = withoutOwed(d.note);
  return cardOf(s, { name, phone: phonesIn(d.note).phone, amount: owed?.owed ?? 0 }, d.kind === "supplier" ? `${name} ${d.note}` : name);
}

/** The card he was added for, with him on it. With nothing owed to him, money paid is an advance (0072). */
export const withSupplier = (d: MoneyDraft, supplierId: string, s: AppState): MoneyDraft => ({
  ...d,
  supplierId,
  ambiguous: undefined,
  ...(d.kind === "supplier" && !openPurchases(s, supplierId).length ? { prepay: true } : {}),
});

/** Does this card wait for a supplier? */
export const wantsSupplier = (d: MoneyDraft) => !d.supplierId && (d.kind === "supplier" || d.kind === "purchase" || (d.kind === "asset" && d.assetPay === "supplier"));

/** «مورد جديد النور للزجاج» typed under a payment to «النور»: is it him it waits for? */
export function sameSaid(d: MoneyDraft, name: string): boolean {
  const said = d.said || saidName(d.note.split("\n")[0], d.kind !== "supplier");
  if (!said || !name) return true;
  return near(said, name);
}

/** A message that is his card's missing name («النور للزجاج 01001234567»), and what else it says. */
export function fillSupplier(d: MoneyDraft, text: string): MoneyDraft | null {
  if (!d.sup || d.sup.name.trim()) return null;
  const f = supplierFields(text, true);
  const w = words(f.name ?? "");
  if (!w.length || w.length > 6 || ALL_POLITE.test(w[0]) || !/\p{L}{2}/u.test(f.name!) || /[؟?]/.test(text)) return null;
  return applySupplier(d, f, kindOf(text));
}

/** The card with what was said on it. */
export function applySupplier(d: MoneyDraft, f: Partial<SupplierFields>, guess?: SupplierKind): MoneyDraft {
  const sup = d.sup!;
  return {
    ...d,
    amount: f.amount ?? d.amount,
    sup: {
      ...sup,
      name: f.name || sup.name,
      phone: f.phone || sup.phone,
      kind: f.kind ?? (guess === "service" ? guess : sup.kind),
      address: f.address ?? sup.address,
      owesUs: f.owesUs ?? (f.amount !== undefined ? undefined : sup.owesUs),
      phoneLost: f.phone ? undefined : (f.phoneLost ?? sup.phoneLost),
    },
  };
}

// ---------- somebody we already have ----------

/** Words in a business's name that say what it is, not whose it is. */
const COMMON = new Set("تجاره توريدات مقاولات صناعه صناعات استيراد تصدير مؤسسه موسسه مجموعه وكيل عم سيارات خدمه خدمات upvc يو بي في سي pvc و ابن اولاد".split(" "));
const bare = (w: string) => (w.length > 4 && w.startsWith("ال") ? w.slice(2) : w);
/** The words of a name that tell him from the others; all of them when none does. */
function core(name: string): string[] {
  const w = words(name).map((x) => x.replace(/[.,]/g, "")).filter(Boolean);
  const own = w.filter((x) => !WEAK_FIRST.has(x) && !isTrade(x) && !variants(x).some((v) => COMMON.has(v) || COMMON.has(bare(v))) && !/^\d+$/.test(x));
  return (own.length ? own : w).map(bare);
}
/** One letter wrong, missing or extra, in a word long enough for it to mean nothing. */
function close(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1 || /[a-z]/.test(a + b)) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y;
}
/** The same name, or one inside the other: «وليد زجاج» and «وليد اوروجينال», «النور» and «شركة النور للتجارة». */
function near(a: string, b: string): boolean {
  const [x, y] = [core(a), core(b)];
  if (!x.length || !y.length) return false;
  const [few, many] = x.length <= y.length ? [x, y] : [y, x];
  const hits = few.filter((p) => many.some((q) => close(p, q))).length;
  if (hits === few.length || hits >= 2) return true;
  return matchParty(a, [{ name: b }], (z) => z.name).length > 0 && (/[a-z]/i.test(a) !== /[a-z]/i.test(b));
}
/** Every number written in a phone field. */
const numbers = (x: string) =>
  latinDigits(x)
    .split(/[/|،,;\n]|\s-\s|\s{2,}|(?<=\d{7})\s+(?=0)/)
    .map(normalizeMobile)
    .filter((d) => d.length >= 7);

export interface Similar {
  id: string;
  name: string;
  phone: string;
  /** The phone is his, not only the name. */
  byPhone: boolean;
  owed: number;
}
/** Suppliers with this phone or a name like this one, by phone first; those already said to be somebody else are left out. */
export function similarSuppliers(d: MoneyDraft, s: AppState): Similar[] {
  const n = d.sup;
  if (!n) return [];
  const mine = numbers(n.phone);
  const hit = (x: Supplier) => ({ phone: mine.length > 0 && numbers(x.phone ?? "").some((p) => mine.includes(p)), name: !!n.name.trim() && near(n.name, x.name) });
  return s.suppliers
    .filter((x) => x.id !== d.supplierId && !n.notSame.includes(x.id))
    .map((x) => ({ x, h: hit(x) }))
    .filter(({ h }) => h.phone || h.name)
    .map(({ x, h }) => ({ id: x.id, name: x.name.trim(), phone: x.phone ?? "", byPhone: h.phone, owed: openPurchases(s, x.id).reduce((a, p) => a + p.total - p.paid, 0) }))
    .sort((a, b) => Number(b.byPhone) - Number(a.byPhone))
    .slice(0, 4);
}

/** «هو ده» / «لأ، جديد» typed under the question on the card: the supplier's id, "new", or null. */
export function answerSimilar(text: string, found: Similar[]): string | null {
  if (!found.length) return null;
  const t = norm(text).replace(/[.,]/g, "");
  if (/^(لا |لاء |لأ )?(ده |دا |هو )?(مورد )?(جديد|تاني|واحد تاني|مورد تاني|غيره|حد تاني)$/.test(t) || /^(لا|لاء|مش هو|لا مش هو|مش نفسه|لا مش نفسه)$/.test(t)) return "new";
  if (/^(اه |ايوه )?(هو|هو ده|هو نفسه|نفسه|نفس المورد|اه|ايوه)$/.test(t)) return found.length === 1 ? found[0].id : null;
  const m = found.length > 1 ? matchParty(text, found, (x) => x.name) : [];
  return m.length === 1 && t.split(" ").length <= 4 ? m[0].id : null;
}
