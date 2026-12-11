import type { AppState, Order } from "./types";
import { isOpen, isSold } from "./finance";
import { accountBalances } from "./treasury";
import { outstandingAdvances, payrollNet, installmentFor } from "./advances";
import { findSerial, latinDigits, maskPhones, type AiError } from "./quote-ai";
import { supabase } from "./supabase";
import { todayISO } from "./format";

/**
 * The money assistant's brain, all of it local: a message such as
 * "صرفنا 300 نقل" or "حصلنا 5000 من أحمد" becomes a draft the user confirms,
 * and "وضعنا المالي" is answered from the data already in the app. No AI is
 * used here; the page calls the money-from-text function only when nothing
 * below understood the message (or for a voice note).
 */

export type MoneyKind = "expense" | "supplier" | "collect" | "advance" | "stage";
export type Stage = "in_production" | "ready_for_installation";

export interface MoneyDraft {
  kind: MoneyKind;
  amount: number;
  date: string;
  accountId: string | null;
  note: string;
  /** expense */
  category: string;
  /** expense (optional job), collect, stage */
  orderId: string | null;
  customerId: string | null;
  supplierId: string | null;
  employeeId: string | null;
  /** advance: months to repay from salary */
  months: number;
  stage: Stage;
  /** Names that matched more than one record: the card asks which. */
  ambiguous?: string[];
}

export type Section = "cash" | "recv" | "pay" | "adv";

export interface Position {
  at: string;
  cash: number;
  accounts: { name: string; balance: number }[];
  recv: number;
  recvTop: { name: string; amount: number }[];
  recvCount: number;
  pay: number;
  payTop: { name: string; amount: number }[];
  payCount: number;
  advances: number;
  unpaidSalaries: number;
  pendingRequests: number;
  sections: Section[];
}

export type Parsed =
  | { type: "draft"; draft: MoneyDraft }
  | { type: "position"; sections: Section[] }
  | { type: "unknown"; amount: number };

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

const words = (s: string) => norm(s).split(" ").filter(Boolean);

/** The ways a word can appear with a stuck-on preposition: لأحمد، للأهرام، وأحمد. */
function variants(w: string): string[] {
  const out = [w];
  if (w.length > 4 && w.startsWith("ال")) out.push(w.slice(2));
  if (w.length > 3 && /^[وفب]/.test(w)) out.push(w.slice(1));
  if (w.length > 3 && w.startsWith("ل")) out.push(w.slice(1));
  if (w.length > 4 && w.startsWith("لل")) out.push("ال" + w.slice(2), w.slice(2));
  if (w.length > 4 && /^[وفب]ال/.test(w)) out.push(w.slice(1));
  return out;
}

const WEAK_FIRST = new Set(["شركه", "مؤسسه", "مصنع", "معرض", "الحاج", "حاج", "م", "ا", "مكتب", "محل", "دكتور", "د", "استاذ", "مهندس"]);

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

const THOUSAND = /^(الف|الاف|االف|k|ك)$/;

/**
 * The money amount in the text: "5000", "5,000", "٥ آلاف", "2.5 الف", "ألف",
 * "ألفين", "مليون". Serial numbers (#12, عميل 12) and month counts
 * ("على 3 شهور") are taken out first. The largest number wins.
 */
export function findAmount(text: string): number {
  const t = norm(text)
    .replace(/(?:#|(?:العميل|عميل|كود)\s*(?:رقم|نمره)?\s*#?)\s*\d{1,7}/g, " ")
    .replace(/\d+\s*(?:شهر|شهور|اشهر|اقساط|قسط)/g, " ")
    .replace(/(?:شهر|سنه)\s*\d+/g, " ")
    .replace(/\d{4}-\d{2}(?:-\d{2})?/g, " ");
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
const RE_ADVANCE = /(^|\s)[وفب]?(سلفه|سلف|سلفيه|السلفه)(\s|$)/;
const RE_COLLECT = /(حصلنا|حصلت|تحصيل|حصلنا|استلمنا|استلمت|قبضنا|قبضت|اتحصل|عربون|دفعلنا|دفع لنا|دفعولنا|ادانا|ادالنا|جالنا|وصلنا من|دفعه من|قسط من|حول لنا|حولنا من)/;
const RE_THEY_PAID = /(^|\s)(دفع|دفعوا|حول|حولوا|سدد|سددوا)(\s|$)/;
const RE_PAY = /(دفعنا|دفعت|سددنا|سددت|سداد|ادينا|اديت|صرفنا|صرفت|حولنا|حولت|اتصرف|اتدفع|مصروف|مصاريف|دفع)/;
const RE_QUERY = /(وضع\S*\s+المالي|الوضع|المركز المالي|ملخص|رصيد|ارصده|الخزن|معانا كام|فلوسنا|لينا كام|لينا فلوس|علينا|متحصلش|لم تحصل|مش متحصل|لم تسدد|متسددش|مستحق|مديونيه|ديون|سلف مفتوحه|السلف)/;

const CATEGORY_WORDS: [RegExp, RegExp][] = [
  [/(نقل|نقله|نقلات|مواصلات|توصيل|شحن|عربيه|تروسيكل|ونش|اوبر|تاكسي|كاوتش)/, /(مواصلات|نقل)/],
  [/(كهربا|كهرباء|كهربه|نور)/, /كهرب/],
  [/(ايجار|الايجار)/, /ايجار/],
  [/(صيانه|تصليح|اصلاح|عطل|قطع غيار)/, /(صيانه|تصليح)/],
  [/(بنزين|سولار|وقود|جاز)/, /(وقود|بنزين)/],
  [/(مكتب|ورق|احبار|طباعه|قرطاسيه|انترنت|نت|تليفون|كارت شحن)/, /مكتب/],
  [/(اكل|غدا|فطار|عشا|شاي|بوفيه|ضيافه)/, /(ضيافه|بوفيه|اكل)/],
];

function guessCategory(t: string, cats: string[]): string {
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
  return cats.find((c) => /اخري|متنوع|نثري/.test(norm(c))) ?? cats[0] ?? "";
}

/** Jobs a customer still owes money on, oldest first. */
export const owingOrders = (s: AppState, customerId: string) =>
  s.orders
    .filter((o) => o.customerId === customerId && isSold(o) && o.total - o.paid > 0.005)
    .sort((a, b) => (a.date < b.date ? -1 : 1));

/** Jobs that can move to `stage` (approved → in production → ready). */
export const stageOrders = (s: AppState, customerId: string | null, stage: Stage) =>
  s.orders
    .filter((o) => (!customerId || o.customerId === customerId) && o.status === (stage === "in_production" ? "approved" : "in_production"))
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
  const m = matchNames(text, s.customers, (c) => c.name);
  if (m.length === 1) return { id: m[0].id, ambiguous: [] };
  return { id: null, ambiguous: m.map((c) => c.id) };
}

function pickOne<T extends { id: string }>(text: string, items: T[], name: (x: T) => string) {
  const m = matchNames(text, items, name);
  return m.length === 1 ? { id: m[0].id, ambiguous: [] as string[] } : { id: null, ambiguous: m.map((x) => x.id) };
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
  };
}

/** The account named in the text ("من البنك", "كاش أحمد"), if exactly one. */
function pickAccount(s: AppState, text: string): string | null {
  const active = s.accounts.filter((a) => a.active);
  const m = matchNames(text, active, (a) => a.name);
  return m.length === 1 ? m[0].id : null;
}

/** What the money message is, and its draft. `hint` forces a kind (from the AI). */
export function parseMoney(text: string, s: AppState, hint?: MoneyKind | "position" | ""): Parsed {
  const t = norm(text);
  const amount = findAmount(text);

  let kind: MoneyKind | null = null;
  let stage: Stage = "in_production";
  const supplier = pickOne(text, s.suppliers, (x) => x.name);
  const employee = pickOne(text, s.employees.filter((e) => e.active), (x) => x.name);

  if (hint === "position") return { type: "position", sections: querySections(t) };
  if (hint) kind = hint;
  else if (has(t, RE_END)) {
    kind = "stage";
    stage = "ready_for_installation";
  } else if (has(t, RE_START)) kind = "stage";
  else if (amount > 0 && has(t, RE_ADVANCE)) kind = "advance";
  else if (amount > 0 && has(t, RE_COLLECT)) kind = "collect";
  // "العميل أحمد دفع 3000": a customer named, paying us.
  else if (amount > 0 && has(t, RE_THEY_PAID) && !supplier.id && !supplier.ambiguous.length && pickCustomer(s, text).id) kind = "collect";
  else if (amount > 0 && (supplier.id || supplier.ambiguous.length) && (has(t, RE_PAY) || /مورد/.test(t))) kind = "supplier";
  else if (amount > 0 && /(للمورد|المورد)/.test(t)) kind = "supplier";
  else if (amount > 0 && has(t, RE_PAY)) kind = "expense";
  else if (amount <= 0 && has(t, RE_QUERY)) return { type: "position", sections: querySections(t) };

  if (!kind) return { type: "unknown", amount };

  const d = blankDraft(kind, s);
  d.amount = kind === "stage" ? 0 : amount;
  d.accountId = pickAccount(s, text);
  if (/(^|\s)(امبارح|امس|البارح)(\s|$)/.test(t)) {
    const y = new Date();
    y.setDate(y.getDate() - 1);
    d.date = y.toISOString().slice(0, 10);
  }
  d.stage = hint === "stage" ? (has(t, RE_END) ? "ready_for_installation" : "in_production") : stage;
  const ambiguous: string[] = [];

  if (kind === "supplier") {
    d.supplierId = supplier.id;
    ambiguous.push(...supplier.ambiguous);
  } else if (kind === "advance") {
    d.employeeId = employee.id;
    ambiguous.push(...employee.ambiguous);
    d.months = findMonths(text) || 1;
  } else if (kind === "collect" || kind === "stage" || kind === "expense") {
    const c = pickCustomer(s, text);
    // An expense names a customer only when it is charged to their job.
    d.customerId = c.id;
    if (kind !== "expense") ambiguous.push(...c.ambiguous);
    if (c.id) {
      const list =
        kind === "collect" ? owingOrders(s, c.id) : kind === "stage" ? stageOrders(s, c.id, d.stage) : openJobs(s, c.id);
      if (list.length === 1 || (kind === "collect" && list.length)) d.orderId = list[0].id;
      if (kind === "expense" && list.length !== 1) d.orderId = null;
    }
    if (kind === "expense") d.category = guessCategory(t, s.expenseCategories);
  }
  d.ambiguous = ambiguous.length ? ambiguous : undefined;
  d.note = text.trim().slice(0, 200);
  return { type: "draft", draft: d };
}

function querySections(t: string): Section[] {
  const out: Section[] = [];
  if (/(رصيد|ارصده|الخزن|معانا كام|فلوسنا)/.test(t)) out.push("cash");
  if (/(لينا|متحصلش|لم تحصل|مش متحصل|العملاء|تعاقدات)/.test(t)) out.push("recv");
  if (/(علينا|الموردين|للموردين|لم تسدد|متسددش)/.test(t)) out.push("pay");
  if (/(سلف)/.test(t)) out.push("adv");
  return out.length ? out : ["cash", "recv", "pay", "adv"];
}

// ---------- what a draft still needs ----------

export type Missing = "amount" | "account" | "customer" | "order" | "supplier" | "employee" | "category" | "noPurchase" | "over" | "months";

export function draftProblems(d: MoneyDraft, s: AppState): Missing[] {
  const out: Missing[] = [];
  const needsMoney = d.kind !== "stage";
  if (needsMoney && !(d.amount > 0)) out.push("amount");
  if (needsMoney && !d.accountId && s.accounts.some((a) => a.active)) out.push("account");
  if (d.kind === "expense" && !d.category) out.push("category");
  if (d.kind === "collect" || d.kind === "stage") {
    if (!d.customerId) out.push("customer");
    else if (!d.orderId) out.push("order");
    if (d.kind === "collect" && d.orderId) {
      const o = s.orders.find((x) => x.id === d.orderId);
      if (o && d.amount > o.total - o.paid + 0.005) out.push("over");
    }
  }
  if (d.kind === "supplier") {
    if (!d.supplierId) out.push("supplier");
    else if (!openPurchases(s, d.supplierId).length) out.push("noPurchase");
    else if (allocate(s, d.supplierId, d.amount).over > 0) out.push("over");
  }
  if (d.kind === "advance") {
    if (!d.employeeId) out.push("employee");
    if (!(d.months >= 1)) out.push("months");
  }
  return out;
}

export const advanceInstallment = (d: MoneyDraft) => installmentFor(d.amount, Math.max(1, d.months));

export const orderLabel = (s: AppState, o: Order) => {
  const c = s.customers.find((x) => x.id === o.customerId);
  return `${o.number}${c ? ` — ${c.name}` : ""}`;
};

// ---------- financial position ----------

export function position(s: AppState, sections: Section[]): Position {
  const bal = accountBalances(s);
  const accounts = s.accounts
    .filter((a) => a.active)
    .map((a) => ({ name: a.name, balance: bal.get(a.id)?.balance ?? 0 }));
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

  return {
    at: new Date().toISOString(),
    cash,
    accounts,
    recv: [...byCustomer.values()].reduce((a, x) => a + x, 0),
    recvTop: top(byCustomer, (id) => s.customers.find((c) => c.id === id)?.name ?? "—"),
    recvCount: byCustomer.size,
    pay: [...bySupplier.values()].reduce((a, x) => a + x, 0),
    payTop: top(bySupplier, (id) => s.suppliers.find((c) => c.id === id)?.name ?? "—"),
    payCount: bySupplier.size,
    advances: outstandingAdvances(s),
    unpaidSalaries: s.payroll.filter((r) => !r.paidAt).reduce((a, r) => a + Math.max(0, payrollNet(r)), 0),
    pendingRequests: s.paymentRequests.filter((p) => p.status === "pending").length,
    sections,
  };
}

// ---------- the AI fallback ----------

export interface AiMoney {
  intent: MoneyKind | "position" | "";
  amount: number;
  party: string;
  category: string;
  months: number;
  heard: string;
}

const AI_INTENT: Record<string, AiMoney["intent"]> = {
  expense: "expense",
  supplier: "supplier",
  collect: "collect",
  advance: "advance",
  start_production: "stage",
  end_production: "stage",
  position: "position",
};

/** Only for a message the local reader could not understand, or a voice note. */
export async function readMoney(input: {
  text: string;
  audio?: { data: string; mimeType: string };
  categories: string[];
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
    return {
      intent: AI_INTENT[String(data?.intent)] ?? "",
      end: data?.intent === "end_production",
      amount: Number(data?.amount) > 0 ? Number(data.amount) : 0,
      party: String(data?.party ?? "").trim(),
      category: String(data?.category ?? "").trim(),
      months: Math.max(0, Math.round(Number(data?.months) || 0)),
      heard: maskPhones(String(data?.heard ?? "").trim()),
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
    d.stage = ai.end ? "ready_for_installation" : "in_production";
    if (d.customerId) {
      const list = stageOrders(s, d.customerId, d.stage);
      d.orderId = list.length === 1 ? list[0].id : null;
    }
  }
  if (!(d.amount > 0) && ai.amount > 0 && d.kind !== "stage") d.amount = ai.amount;
  if (d.kind === "expense" && ai.category && s.expenseCategories.includes(ai.category)) d.category = ai.category;
  if (d.kind === "advance" && ai.months > 0 && d.months <= 1) d.months = ai.months;
  return p;
}
