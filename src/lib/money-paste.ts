import type { AppState } from "./types";
import {
  bareSupplier,
  blankDraft,
  findAmount,
  matchParty,
  namedCategory,
  norm,
  owingOrders,
  parseLines,
  parseMoney,
  sureParty,
  type AiMoney,
  type MoneyDraft,
  type MoneyKind,
  type Parsed,
} from "./money-bot";
import { isSupplierLine } from "./money-supplier";
import { latinDigits } from "./quote-ai";
import { addDaysISO, todayISO } from "./format";

/**
 * The accountant's WhatsApp messages as they are (no fixed wording):
 *
 * - splitMoney: several messages pasted together become one part per
 *   operation. An invoice's items or a job's materials on several lines stay
 *   one request, as before.
 * - slipDraft / slipTarget / textTarget: a cheque or a transfer photo and the
 *   text that explains it are two messages but one operation, so they end up
 *   on one card, whichever came first.
 * - alreadySaved: the same money already recorded, said on the card.
 *
 * All local; nothing here saves or sends anything.
 */

/** One operation out of a paste. */
export interface Part {
  text: string;
  /** Lines beside it that are not part of the money («الباقي 3000»): kept in the note only. */
  note?: string;
  /** The day the message was sent, when WhatsApp's own heading was copied with it. */
  date?: string;
}

// ---------- WhatsApp's headings ----------

const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const HEAD = [
  // [11:14 AM, 12/23/2026] Name: …   [23/12/2026, 11:14:05] Name: …   [12/23, 11:14 AM] Name: …
  /^\[([^\]\n]*\d{1,2}:\d{2}[^\]\n]*)\]\s*([^:\n]{1,60}):\s?(.*)$/,
  // 23/12/2026, 11:14 - Name: …
  /^(\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\s*[,،]?\s*\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?\s?m\.?|ص|م)?)\s*-\s*([^:\n]{1,60}):\s?(.*)$/i,
];
/** What WhatsApp writes in place of a photo or a removed message, and a time or «Forwarded» on its own line. */
const NOISE =
  /^(<[^>]*>|\S+\.(jpe?g|png|webp|opus|pdf|mp4)( \(.*\))?|(image|photo|video|audio|document|sticker) omitted|forwarded( many times)?|(this|you deleted this) message( was deleted)?|تم استبعاد .*|(تمت|تم) اعاده (ال)?توجيه.*|معاد توجيهها.*|(تم|لقد) حذف.*|هذه الرساله محذوفه|\d{1,2}:\d{2}(:\d{2})?\s*([ap]\.?m\.?|ص|م)?)$/i;
const END_TIME = /\s+\d{1,2}:\d{2}\s*(?:[ap]\.?m\.?|ص|م)?\s*$/i;

/** A day out of a heading, as [a, b, year]: which of a and b is the month is settled over the whole paste. */
type Day = [number, number, number];
function dayIn(head: string): Day | null {
  const iso = head.match(/(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/);
  if (iso) return [Number(iso[3]), Number(iso[2]), -Number(iso[1])];
  const m = head.match(/(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?/);
  if (!m) return null;
  const y = m[3] ? Number(m[3]) : 0;
  return [Number(m[1]), Number(m[2]), y && y < 100 ? 2000 + y : y];
}
const isoOf = (d: number, m: number, y: number): string | null => {
  const now = todayISO();
  const mk = (yy: number) => `${yy}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= new Date(y || 2024, m, 0).getDate())) return null;
  if (y) return mk(y);
  const thisYear = Number(now.slice(0, 4));
  return mk(thisYear) <= now ? mk(thisYear) : mk(thisYear - 1);
};
function settleDays(days: (Day | null)[]): (string | undefined)[] {
  const today = todayISO();
  const known = days.filter((d): d is Day => !!d && d[2] >= 0);
  const all = (monthFirst: boolean) => known.map(([a, b, y]) => (monthFirst ? isoOf(b, a, y) : isoOf(a, b, y)));
  const fits = (list: (string | null)[]) => list.every((x) => !!x && x <= today);
  const [dm, md] = [all(false), all(true)];
  // Both readings possible (5/12): the later one, as a paste is of recent messages.
  const last = (l: (string | null)[]) => [...l].sort().pop() ?? "";
  const monthFirst = fits(md) && (!fits(dm) || last(md)! > last(dm)!);
  if (known.length && !fits(monthFirst ? md : dm)) return days.map(() => undefined);
  return days.map((d) => {
    if (!d) return undefined;
    const x = d[2] < 0 ? isoOf(d[0], d[1], -d[2]) : monthFirst ? isoOf(d[1], d[0], d[2]) : isoOf(d[0], d[1], d[2]);
    return x && x <= today ? x : undefined;
  });
}

interface Unit {
  text: string;
  date?: string;
}

/** The lines of a paste, with WhatsApp's headings taken off (their day kept). */
function unitsOf(body: string): { units: Unit[]; headed: boolean } {
  const lines = body.split(/\r?\n/).map((l) => l.replace(BIDI, "").replace(/[\u202f\u00a0]/g, " ").trim());
  const raw: { text: string; day: Day | null }[] = [];
  let headed = false;
  let day: Day | null = null;
  for (const line of lines) {
    if (!line) continue;
    const latin = latinDigits(line);
    const h = HEAD.map((re) => latin.match(re)).find(Boolean);
    let text = line;
    if (h) {
      headed = true;
      day = dayIn(h[1]);
      text = h[3].trim();
    }
    if (!text || NOISE.test(norm(text)) || NOISE.test(latinDigits(text))) continue;
    if (lines.length > 1) text = END_TIME.test(latinDigits(text)) ? text.slice(0, latinDigits(text).search(END_TIME)).trim() : text;
    if (text) raw.push({ text, day });
  }
  const dates = settleDays(raw.map((r) => r.day));
  return { units: raw.map((r, i) => ({ text: r.text, date: dates[i] })), headed };
}

// ---------- one part per operation ----------

const LISTS: MoneyKind[] = ["purchase", "materials", "issue"];
type Facts = { k: "op" | "partial" | "list" | "other"; d: MoneyDraft | null };

/** Who the draft is about: a customer, a supplier, an employee, a custody holder. */
const partyOf = (d: MoneyDraft | null) => (d ? (d.supplierId ?? d.customerId ?? d.employeeId ?? (d.person || (d.ambiguous?.length ? d.ambiguous.join() : null))) : null);

function factsOf(text: string, s: AppState): Facts {
  const p = parseMoney(text, s);
  if (p.type === "askSupplier") return { k: "op", d: { ...blankDraft("supplier", s), supplierId: p.supplierId, amount: p.amount } };
  if (p.type === "payrollMoved") return { k: "op", d: null };
  if (p.type === "draft") {
    const d = p.draft;
    if (LISTS.includes(d.kind)) return { k: "list", d };
    if (d.amount > 0 || d.area > 0 || d.kind === "stage" || d.kind === "salary" || d.kind === "supplierAdd") return { k: "op", d };
    return { k: "partial", d };
  }
  if (p.type === "unknown" && !(p.amount > 0)) {
    // «دفعة من العميل ديجي برينت»: all but the amount.
    const q = parseMoney(`${text} 1`, s);
    if (q.type === "draft" && q.draft.amount === 1 && (partyOf(q.draft) || q.draft.kind === "otherIncome")) return { k: "partial", d: { ...q.draft, amount: 0 } };
  }
  // «خامات أحمد» with the items on the lines after it.
  if (p.type === "unknown" && !/\d/.test(norm(text))) {
    const l = parseMoney(`${text}\n1 بار`, s);
    if (l.type === "draft" && (l.draft.kind === "materials" || l.draft.kind === "issue") && partyOf(l.draft)) return { k: "list", d: l.draft };
  }
  return { k: "other", d: null };
}

/** «قيمة المصنعية 8000» under «… تصنيع لحساب الغير»: the same money, not another operation. */
export const isWorkValue = (text: string) => {
  const w = norm(text).split(" ").filter((x) => x && !/\d/.test(x));
  return w.some((x) => /^(ال)?(مصنعيه|تصنيع)$/.test(x)) && w.every((x) => /^((ال)?(قيمه|مبلغ|اجمالي|مصنعيه|تصنيع|جنيه)|ج|ب|هي|كلها|الف|الاف)$/.test(x));
};
/** A line that explains the one above it and is no operation. */
const RE_REST = /^(و\s*)?(ال)?(باقي|متبقي|اجمالي|مجموع|صافي|من اصل|اصل المبلغ)/;
const RE_SPENT_HEAD = /(مصاريف|مصروف|مصروفات)/;
const onlyNumber = (text: string) => findAmount(text) > 0 && !norm(text).replace(/\d[\d.,]*|الف|الاف|جنيه|مصري|(^|\s)(ج|جم|k|مبلغ|المبلغ)(?=\s|$)/g, "").trim();
/** Looks like a line of goods: a unit or a price per piece. */
const isGoods = (text: string, s: AppState) =>
  /\d\s*(عود|اعواد|لوح|الواح|قطعه|قطع|علبه|علب|كرتونه|كراتين|حبه|طقم|اطقم|رول|لفه|لفات|شيكاره|كيس|اكياس|بار|بارات|متر|كيلو|جالون)(\s|$)|(^|\s)(ب|بسعر|سعر)\s*\d/.test(norm(text)) && parseLines(text, s, true).length > 0;

const namesSomeone = (text: string, s: AppState) =>
  [s.customers, s.suppliers, s.employees].some((list) => matchParty<{ name: string }>(text, list, (x) => x.name).length > 0);

/** Does this line belong to the list (an invoice, materials) open above it? */
function inList(list: MoneyDraft, f: Facts, text: string, s: AppState): boolean {
  if (f.k === "other") return true;
  const d = f.d;
  if (!d) return false;
  const [who, lead] = [partyOf(d), partyOf(list)];
  if (d.kind === "supplier" && bareSupplier(text, d.amount, s).length) return d.amount < 1000 || d.supplierId === lead;
  if (f.k === "list") return !who || who === lead || d.kind !== list.kind;
  if (who) return who === lead && ["supplier", "expense", "purchase"].includes(d.kind);
  const t = norm(text);
  if (d.kind === "otherIncome") return d.oiKind === "scrap" && !/(بيع|بعنا|اسكراب|سكراب)/.test(t);
  if (d.kind === "expense") return /(منها|منهم)/.test(t) || !namedCategory(t, s.expenseCategories);
  return d.kind === "collect" || d.kind === "supplier" || d.kind === "obligationPay";
}

/**
 * The operations in a message. Usually one (its text unchanged); several when
 * messages were pasted together. `left` = lines with money in them that
 * nothing here understood.
 */
export function splitMoney(body: string, s: AppState): { parts: Part[]; left: Part[] } {
  const { units, headed } = unitsOf(body);
  const whole: Part = { text: headed ? units.map((u) => u.text).join("\n") : body, date: units[0]?.date };
  if (units.length < 2) return { parts: [whole], left: [] };

  type Group = { k: Facts["k"]; d: MoneyDraft | null; lines: string[]; notes: string[]; date?: string };
  const groups: Group[] = [];
  const text = (g: Group) => g.lines.join("\n");
  let spending = false;
  for (const u of units) {
    const g = groups[groups.length - 1];
    let f = factsOf(u.text, s);
    let line = u.text;
    if (g?.k === "list" && g.d && inList(g.d, f, u.text, s)) {
      g.lines.push(line);
      continue;
    }
    // «مورد جديد النور» then his phone, his balance or «ودفعنا له 5000» on lines of their own.
    if (g?.d && f.d?.kind !== "supplierAdd" && isSupplierLine(u.text, g.d)) {
      g.lines.push(line);
      const j = parseMoney(text(g), s);
      if (j.type === "draft") g.d = j.draft;
      continue;
    }
    const amount = findAmount(u.text);
    if (f.k !== "other") {
      if (g?.d?.oiKind === "for_others" && g.d.kind === "otherIncome" && isWorkValue(u.text)) {
        g.lines.push(line);
        g.k = "op";
        continue;
      }
      // «5000» then «سلفة إسلام».
      if (g?.k === "other" && f.k === "partial" && g.lines.length === 1 && onlyNumber(text(g))) {
        g.lines.push(line);
        g.k = "op";
        g.d = f.d;
        continue;
      }
      spending = f.d?.kind === "expense";
      groups.push({ k: f.k, d: f.d, lines: [line], notes: [], date: u.date });
      continue;
    }
    if (amount > 0 && !RE_REST.test(norm(u.text))) {
      // The amount (or the metres) of the request above, on a line of its own and about nobody else.
      if (g?.d && (g.k === "partial" || (g.d.kind === "otherIncome" && g.d.oiKind === "for_others")) && !namesSomeone(u.text, s)) {
        const j = factsOf(`${text(g)}\n${line}`, s);
        const adds = !(g.d.amount > 0) || (j.d?.amount === g.d.amount && j.d.area > g.d.area);
        if (j.k === "op" && j.d?.kind === g.d.kind && partyOf(j.d) === partyOf(g.d) && adds) {
          g.lines.push(line);
          g.k = "op";
          g.d = j.d;
          continue;
        }
      }
      // Under «مصاريف النهارده»: «300 نقل» is an expense.
      if (spending && namedCategory(norm(u.text), s.expenseCategories) && !isGoods(u.text, s)) {
        line = `مصروف ${u.text}`;
        f = factsOf(line, s);
        if (f.k === "op") {
          groups.push({ k: "op", d: f.d, lines: [line], notes: [], date: u.date });
          continue;
        }
      }
      groups.push({ k: "other", d: null, lines: [u.text], notes: [], date: u.date });
      continue;
    }
    // No money of its own: the rest of the line above, or a word about it.
    if (RE_SPENT_HEAD.test(norm(u.text))) spending = true;
    if (!g) {
      groups.push({ k: "other", d: null, lines: [line], notes: [], date: u.date });
      continue;
    }
    const joined = factsOf(`${text(g)}\n${line}`, s);
    const same = g.k !== "other" && joined.k === g.k && joined.d?.kind === g.d?.kind && joined.d?.amount === g.d?.amount && partyOf(joined.d) === partyOf(g.d);
    if (g.k === "other" ? findAmount(text(g)) > 0 && joined.k !== "other" : same && !RE_REST.test(norm(u.text))) {
      g.lines.push(line);
      g.k = joined.k;
      g.d = joined.d;
    } else g.notes.push(line);
  }

  const ops = groups.filter((g) => g.k !== "other");
  const rest = groups.filter((g) => g.k === "other" && findAmount(text(g)) > 0);
  // One request on several lines: read as it always was.
  if (!ops.length) return { parts: [whole], left: [] };
  const part = (g: Group): Part => ({ text: text(g), note: g.notes.length ? g.notes.join("\n") : undefined, date: g.date });
  if (ops.length === 1) {
    if (!rest.length) return { parts: [ops[0].notes.some((n) => findAmount(n) > 0) ? part(ops[0]) : whole], left: [] };
    if (ops[0].k === "list" || rest.every((g) => g.lines.every((l) => isGoods(l, s)))) return { parts: [whole], left: [] };
  }
  return { parts: ops.map(part), left: rest.map(part) };
}

/**
 * A part read, on the day its message was sent. `waits` (one of several): a
 * request with everything but its amount still gets its card.
 */
export function readPart(part: Part, s: AppState, waits = false): Parsed {
  const p = parseMoney(part.text, s);
  const f = waits && p.type === "unknown" ? factsOf(part.text, s) : null;
  return dated(f?.k === "partial" && f.d ? { type: "draft", draft: { ...f.d, note: part.text.slice(0, 200) } } : p, part);
}

/** Puts the message's day and its extra lines on what was read from it. */
export function dated(p: Parsed, part: Part): Parsed {
  if (p.type !== "draft") return p;
  const d = { ...p.draft };
  const today = todayISO();
  if (part.date && part.date < today) {
    const shift = d.date === today ? part.date : d.date === addDaysISO(today, -1) ? addDaysISO(part.date, -1) : d.date;
    if (d.madeOn === d.date) d.madeOn = shift;
    d.date = shift;
  }
  if (part.note) d.note = `${d.note}\n${part.note}`.slice(0, 200);
  return { ...p, draft: d, ...(p.then ? { then: { ...p.then, date: d.date } } : {}) };
}

// ---------- a photo and its text are one operation ----------

/** Money in or out of the workshop, on one card with one amount. */
const MONEY_KINDS: MoneyKind[] = ["collect", "otherIncome", "supplier", "advance", "expense", "custodyOut", "custodyBack", "obligationPay", "drawing"];

/** A card in the chat, as the pairing needs it. */
export interface PairCard {
  id: string;
  draft: MoneyDraft;
  open: boolean;
  /** Made from a cheque / transfer photo that no text has explained yet. */
  slip: boolean;
  /** Already has its photo. */
  paired: boolean;
}

const sameMoney = (a: number, b: number) => a > 0 && Math.abs(a - b) < 0.005;
/** Two drafts that name different people, or a named customer's money against money going out. */
const conflict = (a: MoneyDraft, b: MoneyDraft) => {
  const [x, y] = [partyOf(a), partyOf(b)];
  return !!x && !!y && x !== y;
};

/** The only card, or among several the only one about the same person. */
const theOne = (list: PairCard[], who: string | null) => {
  if (list.length < 2) return list[0]?.id ?? null;
  const named = who ? list.filter((c) => partyOf(c.draft) === who) : [];
  return named.length === 1 ? named[0].id : null;
};

/** The card of the text this photo belongs to: the same amount, else the one card still waiting for its amount. */
export function slipTarget(cards: PairCard[], slip: MoneyDraft): string | null {
  const open = cards.filter((c) => c.open && !c.slip && !c.paired && MONEY_KINDS.includes(c.draft.kind) && !conflict(c.draft, slip));
  const same = open.filter((c) => sameMoney(c.draft.amount, slip.amount));
  if (same.length) return theOne(same, partyOf(slip));
  return slip.amount > 0 ? theOne(open.filter((c) => !(c.draft.amount > 0)), partyOf(slip)) : null;
}

/** The photo's card this text explains: the same amount, or the only one when the text gives no amount. */
export function textTarget(cards: PairCard[], d: MoneyDraft): string | null {
  if (!MONEY_KINDS.includes(d.kind)) return null;
  const open = cards.filter((c) => c.open && c.slip && !c.paired && !conflict(c.draft, d));
  const fit = d.amount > 0 ? open.filter((c) => sameMoney(c.draft.amount, d.amount) || (!(c.draft.amount > 0) && (d.kind === "collect" || d.kind === "otherIncome"))) : open;
  return theOne(fit, partyOf(d));
}

/** The text's card with what the photo adds: the amount it lacked and the day of the transfer. */
export function withSlip(d: MoneyDraft, slip: Pick<MoneyDraft, "amount" | "date">): MoneyDraft {
  const out = { ...d, amount: d.amount > 0 ? d.amount : slip.amount };
  if (out.date === todayISO() && slip.date < out.date) {
    if (out.madeOn === out.date) out.madeOn = slip.date;
    out.date = slip.date;
  }
  return out;
}

/** The photo's date when it can be trusted: a real day in the last year. */
const recent = (iso: string) => !!iso && iso >= addDaysISO(todayISO(), -365);

/**
 * A cheque or a transfer read from its photo. Who paid whom decides the card:
 * from us or to a supplier = a payment to him, else money from a customer.
 * `body` is the text sent with it, which wins over the photo.
 */
export function slipDraft(ai: AiMoney, body: Part | null, s: AppState): { parsed: Parsed; differs: number; future: string } {
  const cheque = ai.doc === "cheque";
  // A cheque's own date is when it can be cashed, not when we got it.
  const future = recent(ai.date) && ai.date > todayISO() ? ai.date : "";
  const date = !cheque && recent(ai.date) && !future ? ai.date : todayISO();
  const finish = (d: MoneyDraft) => withSlip(d, { amount: ai.amount, date });
  if (body?.text) {
    let p = readPart(body, s);
    if (p.type === "unknown" && !(p.amount > 0)) {
      const q = parseMoney(`${body.text} ${ai.amount > 0 ? ai.amount : 1}`, s);
      if (q.type === "draft") p = dated({ type: "draft", draft: { ...q.draft, amount: ai.amount, note: body.text.slice(0, 200) } }, body);
      else if (q.type === "askSupplier" && ai.amount > 0) p = q;
    }
    if (p.type === "askSupplier") return { parsed: p, differs: ai.amount > 0 && !sameMoney(ai.amount, p.amount) ? ai.amount : 0, future };
    if (p.type === "draft" && MONEY_KINDS.includes(p.draft.kind)) {
      const differs = p.draft.amount > 0 && ai.amount > 0 && !sameMoney(p.draft.amount, ai.amount) ? ai.amount : 0;
      return { parsed: { type: "draft", draft: finish(p.draft) }, differs, future };
    }
  }
  const find = <T extends { id: string; name: string }>(who: string, list: T[]) => (who ? sureParty(who, list, (x) => x.name).map((x) => x.id) : []);
  const own = norm(s.company?.name ?? "").split(" ").filter((w) => w.length > 1);
  const isUs = (who: string) => own.length > 0 && own.every((w) => norm(who).split(" ").includes(w));
  const sure = find(ai.to, s.suppliers);
  const paid = sure.length ? sure : bareSupplier(`${ai.to} 1000`, 1000, s);
  const payer = find(ai.from, s.customers);
  const pays = isUs(ai.from) || (paid.length > 0 && !payer.length);
  const d = blankDraft(pays ? "supplier" : "collect", s);
  const ids = pays ? paid : payer;
  if (pays && !ids.length && ai.to) d.said = ai.to;
  if (ids.length > 1) d.ambiguous = ids;
  else if (ids.length && pays) d.supplierId = ids[0];
  else if (ids.length) {
    d.customerId = ids[0];
    d.orderId = owingOrders(s, ids[0])[0]?.id ?? null;
  }
  const what = cheque ? "شيك" : "تحويل";
  const who = pays ? ai.to && `لـ${ai.to}` : ai.from && `من ${ai.from}`;
  const note = [what, who, body?.text].filter(Boolean).join(" ").slice(0, 200);
  return { parsed: { type: "draft", draft: finish({ ...d, amount: ai.amount, note }) }, differs: 0, future };
}

// ---------- recorded before? ----------

const NEAR_DAYS = 3;

/**
 * The day the same money was already recorded, or null: the same kind and
 * person within a few days. `anyKind` (a photo nobody has explained yet) looks
 * at every kind. Payments to a supplier are also compared by the day's total,
 * since one payment may be saved in parts.
 */
export function alreadySaved(d: MoneyDraft, s: AppState, anyKind = false): string | null {
  if (!(d.amount > 0)) return null;
  const near = (iso: string, days = NEAR_DAYS) => iso >= addDaysISO(d.date, -days) && iso <= addDaysISO(d.date, days);
  const hits: string[] = [];
  const add = (rows: { amount: number; date: string }[], days?: number) => {
    for (const r of rows) if (near(r.date, days) && sameMoney(r.amount, d.amount)) hits.push(r.date);
  };
  if (d.kind === "supplier" || anyKind) {
    const sup = new Map(s.purchases.concat(s.pendingPurchases ?? []).map((p) => [p.id, p.supplierId]));
    const byDay = new Map<string, number>();
    for (const p of [...s.supplierPayments, ...(s.pendingSupplierPayments ?? [])]) {
      const who = p.supplierId ?? (p.purchaseId ? sup.get(p.purchaseId) : null);
      if (d.supplierId ? who !== d.supplierId : !anyKind) continue;
      add([p]);
      for (const k of [`${who}|${p.date}`, ...(p.batchId ? [`${p.batchId}|${p.date}`] : [])]) byDay.set(k, (byDay.get(k) ?? 0) + p.amount);
    }
    add([...byDay].map(([k, amount]) => ({ amount, date: k.split("|")[1] })));
  }
  if (d.kind === "collect" || anyKind) {
    const cust = new Map(s.orders.map((o) => [o.id, o.customerId]));
    add(s.payments.filter((p) => anyKind || (!!d.customerId && (p.customerId ?? cust.get(p.orderId ?? "")) === d.customerId)));
  }
  if (d.kind === "advance" || anyKind) add(s.advances.filter((a) => anyKind || a.employeeId === d.employeeId));
  if (d.kind === "otherIncome" || anyKind) add(s.otherIncome.filter((o) => anyKind || o.kind === d.oiKind));
  if (d.kind === "drawing") add(s.capitalMovements.filter((c) => c.direction === "out" && c.partnerName.trim() === d.person.trim()));
  if (d.kind === "expense") add(s.expenses.filter((e) => e.category === d.category), 0);
  return hits.sort().pop() ?? null;
}
