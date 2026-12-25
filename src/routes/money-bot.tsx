import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CalendarCheck, Camera, Check, ClipboardList, Copy, Factory, Landmark, Loader2, PackageSearch, Plus, Printer, RotateCcw, SendHorizontal, Sun, Target, TrendingUp, Users, Wallet, X, Zap } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { getState, useStore } from "@/lib/store";
import { OI_KINDS, oiLabel, translateDbError, useLang, useT, type TKey } from "@/lib/i18n";
import { printAdvanceForm, printReceipt } from "@/lib/print-docs";
import { custodyReceiptHtml, expenseVoucherHtml, printHtml, salaryReceiptsHtml, supplierVoucherHtml } from "@/lib/print-vouchers";
import { MONEY_T, type MoneyTKey } from "@/lib/i18n-money";
import { QUOTE_T } from "@/lib/i18n-quote";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, monthISO, todayISO } from "@/lib/format";
import {
  addAdvance,
  addExpense,
  addFixedAsset,
  addOtherIncome,
  addInventoryItemReturning,
  addObligation,
  addPayment,
  addCustomerAdvance,
  addSupplier,
  addSupplierAdvance,
  addPayrollEntry,
  addPurchase,
  addPurchaseAttachment,
  addOrderMaterial,
  addSupplierPayment,
  addTransfer,
  addCapitalMovement,
  advanceOrder,
  custodyAccountFor,
  deleteAdvance,
  deleteCapitalMovement,
  deleteExpense,
  deleteObligation,
  deletePayment,
  deletePayrollEntry,
  deletePurchase,
  deleteSupplier,
  deleteSupplierPayment,
  deleteTransfer,
  issueReserved,
  refreshAll,
  reserveMaterial,
  setSupplierOpening,
  updateCompany,
  updatePayrollEntry,
  updateSupplier,
} from "@/lib/db";
import { canUseAi, latinDigits, shrinkImage } from "@/lib/quote-ai";
import {
  advanceInstallment,
  allocate,
  blankDraft,
  cardForAi,
  custodyAccountOf,
  custodyBalance,
  custodyMoves,
  custodyPeople,
  draftProblems,
  issuePlan,
  jobsOf,
  fromAi,
  fillDraft,
  norm,
  materialOrders,
  materialsPlan,
  orderLabel,
  owingOrders,
  parseMoney,
  position,
  purchaseTotal,
  readMoney,
  salaryRows,
  stageOrders,
  needsDrawingsConfirmed,
  findAmount,
  type AiMoney,
  type Line,
  type MoneyDraft,
  type MoneyKind,
  type Parsed,
  type Position,
  type Query,
  type Section,
} from "@/lib/money-bot";
import { alreadySaved, dated, isWorkValue, readPart, slipDraft, slipTarget, splitMoney, textTarget, withSlip, type PairCard, type Part } from "@/lib/money-paste";
import { alsoSaid, describeFix, fixFromAi, readFix, withWords, type FixCard, type FixRead } from "@/lib/money-edit";
import { answerSimilar, applySupplier, sameSaid, similarSuppliers, supplierFor, wantsSupplier, withSupplier, type NewSupplier } from "@/lib/money-supplier";
import { addMonths, dueRows, obligationCategory } from "@/lib/obligations";
import { DEFAULT_LIFE_MONTHS } from "@/lib/fixed-assets";
import type { AssetCategory } from "@/lib/types";
import { orderText, shortages, waitingWithStock } from "@/lib/materials";
import { BAR, GENERAL, barMetres, fmtQty, forJob, isBar, itemLabel, jobProfiles, otherProfile, suggestCode, wholeFor } from "@/lib/stock";
import { productionReport, type ProductionReport } from "@/lib/production";
import { orderCost, supplierOwed } from "@/lib/finance";
import { AI_ERR, VoiceButton } from "@/components/QuoteAiImport";
import { CustomerPicker } from "@/components/CustomerPicker";
import { LiquidityCard } from "@/components/LiquidityCard";
import { AskCard, PartnerPdfButton } from "@/components/MoneyForecast";
import { PartnerField } from "@/components/PartnerField";
import { readAsk, type AskQuery } from "@/lib/money-ask";
import { FC_T } from "@/lib/i18n-forecast";
import { BriefCard, CloseCard, DocsCard, JobCostCard, ShareButton, UndoCard } from "@/components/MoneyBotExtras";
import {
  findDoc,
  frequentShortcuts,
  lastUndoable,
  loadUndo,
  partyMoves,
  saveUndo,
  type DocRow,
  type PrintRef,
  type UndoEntry,
  type UndoRef,
} from "@/lib/money-extras";
import { Button } from "@/components/ui/button";
import { BOT_COLUMN, BOT_FRAME, BotEmpty, BotHelp, parseExamples } from "@/components/BotChrome";
import { moneySuggestions } from "@/lib/bot-suggestions";
import { PriceEditCard, type PriceCardState } from "@/components/PriceEditCard";
import { applyPriceEdit, parsePriceEdit, priceChanges, type PriceEdit } from "@/lib/price-bot";
import { quoteConfig } from "@/lib/quote";
import { fmtSeconds, type Voice } from "@/lib/voice";
import { RETRYABLE, settle, useGather, withRetry } from "@/lib/bot-flow";
import type { AppState } from "@/lib/types";

/**
 * The money assistant: a chat where a partner or the accountant writes what
 * happened ("صرفنا 300 نقل", "حصلنا 5000 من أحمد") and gets a card to check
 * and confirm. Confirming records it through the same functions (and database
 * rules) as the app's pages.
 *
 * WhatsApp messages can be pasted as they are, all at once: one card for each
 * operation, and a cheque or transfer photo joins the card of the text that
 * explains it (money-paste).
 *
 * Messages are understood here, without AI; only one the local reader could
 * not understand (or a voice note, or a photo) goes to the
 * money-from-text function, and that sends no customer/supplier names.
 * Questions (position, custody, production, shortages) are computed here.
 * The chat stays on this device (localStorage, per user); photos are not kept.
 */
export const Route = createFileRoute("/money-bot")({
  component: MoneyBotPage,
});

type Card = {
  draft: MoneyDraft;
  status: "open" | "done" | "cancelled";
  ai?: boolean;
  print?: PrintRef;
  undone?: boolean;
  /** When it was made, for joining a photo with its text. */
  at?: number;
  /** From a cheque / transfer photo: new = no text explained it yet, joined = photo and text are both on it. */
  slip?: "new" | "joined";
  /** Made with others from one paste, and not corrected since: «لا، 6000» does not say which of them. */
  many?: boolean;
  /** A new supplier's card: the payment or bill that waits for him, which goes on once he is saved. */
  forCard?: string;
};
type CustodySnap = { person: string; balance: number; moves: { date: string; label: string; amount: number }[] }[];
type Msg = {
  id: string;
  from: "me" | "bot";
  text: string;
  error?: boolean;
  card?: Card;
  pos?: Position;
  custody?: CustodySnap;
  prod?: { cur: ProductionReport; prev: ProductionReport };
  /** Live cards (act on the current data). */
  live?: "shortages" | "waiting" | "brief";
  /** «تكلفة شغلانة أحمد»: live, from the current data. */
  jobCost?: { customerId: string | null; ambiguous: string[] };
  /** "امسح آخر حركة": the movement it would take back. */
  undo?: { key: string; label: string; status: "open" | "done" | "kept" };
  /** Documents found by number or by person. */
  docs?: { title: string; rows: DocRow[] };
  /** Month closing card for this month (YYYY-MM). */
  close?: string;
  /** What is coming, and the partners' shares: the question only, answered from the data each time it is drawn. */
  view?: AskQuery;
  /** A price-list edit ("في ليستة الجملة سعر الأبيض بقى 450"). */
  price?: PriceCardState;
  preview?: string;
  /** «55800 وليد زجاج» with nothing owed to him: paid to him, or his bill? */
  ask?: { supplierId: string; amount: number; text: string; date: string; done?: boolean };
  /** A correction that fits several cards, or («6000» alone) may be an operation of its own. */
  fix?: { text: string; ids: string[]; fresh?: number; done?: boolean };
  /** A failed read that can be sent again (its message is kept in memory). */
  retry?: boolean;
};

type Shot = { data: string; mimeType: string; preview: string };
/** One message as sent: typed text, a voice note and/or a photo. */
type Item = { body: string; voice?: Voice; shot?: Shot | null; voiceId: string; voiceLabel: string };
/** How long an unfinished request («دفعنا للصفوة») waits for the rest («5000»). */
const PENDING_MS = 15 * 60_000;
/** Lines of one paste sent to the AI, at most. */
const MAX_AI_LINES = 4;

const KINDS: MoneyKind[] = [
  "expense",
  "supplier",
  "collect",
  "advance",
  "custodyOut",
  "custodySpend",
  "custodyBack",
  "obligationPay",
  "obligationAdd",
  "salary",
  "purchase",
  "materials",
  "issue",
  "stage",
  "asset",
  "otherIncome",
  "drawing",
];
const newId = () => Math.random().toString(36).slice(2);
const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
const nextMonth = () => {
  const d = new Date();
  return monthISO(new Date(d.getFullYear(), d.getMonth() + 1, 1));
};
/** The order picker's "advance, no job yet" choice (0072). */
const PREPAY = "__prepay__";
/** The supplier picker's "not on the list" choice. */
const NEW_SUPPLIER = "__new__";
const NO_ACCOUNT_KINDS: MoneyKind[] = ["stage", "materials", "issue", "payrollAdj", "obligationAdd", "custodySpend", "supplierAdd"];

function MoneyBotPage() {
  const lang = useLang();
  const t = useT();
  const tm = (k: MoneyTKey) => MONEY_T[lang][k];
  const { profile } = useAuth();
  const s = useStore((x) => x);
  const key = profile ? `moneybot:v1:${profile.id}` : "";
  const acctKey = profile ? `moneybot:acct:${profile.id}` : "";
  const undoKey = profile ? `moneybot:undo:${profile.id}` : "";
  const briefKey = profile ? `moneybot:brief:${profile.id}` : "";
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [loadedKey, setLoadedKey] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [image, setImage] = useState<Shot | null>(null);
  const photos = useRef(new Map<string, { data: string; mimeType: string }>());
  /** Failed reads, by their error message, for the "send again" button. */
  const failed = useRef(new Map<string, Item>());
  /** A request that was missing something, waiting for the next message to complete it. */
  const pending = useRef<{ text: string; at: number; date?: string; ask?: string } | null>(null);
  const msgsRef = useRef(msgs);
  msgsRef.current = msgs;
  const textRef = useRef(text);
  textRef.current = text;
  const recording = useRef(false);
  const runner = useRef<(batch: Item[]) => Promise<void>>(async () => {});
  const gather = useGather<Item>((b) => runner.current(b), () => !!textRef.current.trim() || recording.current);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const allowed = profile?.role === "partner" || profile?.role === "accountant";
  const ai = canUseAi(profile);
  const isPartner = profile?.role === "partner";

  useEffect(() => {
    if (!key || loadedKey === key) return;
    try {
      setMsgs((JSON.parse(localStorage.getItem(key) ?? "null") as Msg[] | null) ?? []);
    } catch {
      /* start empty */
    }
    setLoadedKey(key);
  }, [key, loadedKey]);
  useEffect(() => {
    if (!key || loadedKey !== key) return;
    try {
      localStorage.setItem(key, JSON.stringify(msgs.slice(-80).map(({ preview: _p, ...m }) => m)));
    } catch {
      /* storage full: keep going */
    }
  }, [key, loadedKey, msgs]);

  // Once a day, the first time the assistant opens: what needs doing soon.
  useEffect(() => {
    if (!briefKey || loadedKey !== key || !allowed) return;
    if (localStorage.getItem(briefKey) === todayISO()) return;
    localStorage.setItem(briefKey, todayISO());
    setMsgs((m) => [...m, { id: newId(), from: "bot", text: "", live: "brief" }]);
  }, [briefKey, key, loadedKey, allowed]);

  const shortcuts = useMemo(() => frequentShortcuts(s, lang), [s, lang]);

  const scrollDown = () => setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }), 50);

  if (!allowed) {
    return (
      <div className="card-surface mx-4 mt-10 max-w-md sm:mx-auto p-6 text-center text-muted-foreground">
        <Wallet className="mx-auto mb-2 h-8 w-8" />
        {tm("notAllowed")}
      </div>
    );
  }

  /** The account last used on this device, when the message named none. */
  const withAccount = (d: MoneyDraft): MoneyDraft => {
    if (d.accountId || NO_ACCOUNT_KINDS.includes(d.kind)) return d;
    const active = s.accounts.filter((a) => a.active && a.kind !== "custody");
    const last = acctKey ? localStorage.getItem(acctKey) : null;
    const id = active.find((a) => a.id === last)?.id ?? (active.length === 1 ? active[0].id : null);
    return { ...d, accountId: id };
  };

  const queryMsg = (q: Query): Msg => {
    const id = newId();
    if (q.q === "custody") {
      const people = q.person ? [q.person] : s.accounts.filter((a) => a.kind === "custody" && a.active).map((a) => a.holder);
      const snap: CustodySnap = people
        .map((p) => {
          const acct = custodyAccountOf(s, p);
          return acct ? { person: p, balance: custodyBalance(s, acct.id), moves: custodyMoves(s, acct.id).slice(0, 6) } : { person: p, balance: 0, moves: [] };
        })
        .filter((x) => q.person || x.balance !== 0 || x.moves.length);
      return { id, from: "bot", text: "", custody: snap };
    }
    if (q.q === "production") return { id, from: "bot", text: "", prod: { cur: productionReport(s, q.month), prev: productionReport(s, addMonths(q.month, -1)) } };
    if (q.q === "undo") {
      const e = lastUndoable(getState(), undoKey ? loadUndo(undoKey) : [], q.family);
      if (!e) return { id, from: "bot", text: tm("undoNone"), error: true };
      return { id, from: "bot", text: "", undo: { key: e.key, label: `${e.label}\n${fmtDate(e.at)}`, status: "open" } };
    }
    if (q.q === "doc") {
      const rows = findDoc(s, q.doc, q.no, lang);
      if (!rows.length) return { id, from: "bot", text: fill(tm("docNotFound"), { doc: tm(`doc_${q.doc}`), no: q.no }), error: true };
      return { id, from: "bot", text: "", docs: { title: `${tm(`doc_${q.doc}`)} ${q.no}`, rows } };
    }
    if (q.q === "history") {
      const rows = partyMoves(s, q.party, lang);
      if (!rows.length) return { id, from: "bot", text: fill(tm("historyEmpty"), { name: q.party.name }) };
      return { id, from: "bot", text: "", docs: { title: fill(tm("historyTitle"), { name: q.party.name }), rows } };
    }
    if (q.q === "historyAmbiguous") return { id, from: "bot", text: `${tm("historyWhich")}\n${q.names.map((n) => `• ${n}`).join("\n")}` };
    if (q.q === "close") return { id, from: "bot", text: "", close: q.month };
    if (q.q === "jobCost") return { id, from: "bot", text: "", jobCost: { customerId: q.customerId, ambiguous: q.ambiguous } };
    if (q.q === "brief" || q.q === "shortages" || q.q === "waiting") return { id, from: "bot", text: "", live: q.q };
    return { id, from: "bot", text: "", view: q };
  };

  const priceMsg = (edit: PriceEdit): Msg => ({ id: newId(), from: "bot", text: tm("pr_ready"), price: { edit, status: "open" } });
  const setPrice = (id: string, f: (c: PriceCardState) => PriceCardState) =>
    setMsgs((m) => m.map((x) => (x.id === id && x.price ? { ...x, price: f(x.price) } : x)));
  /** Saves on the list as it is now (not as it was when the card opened). */
  const savePrices = async (id: string, edit: PriceEdit) => {
    const cfg = quoteConfig(getState().company);
    const changes = priceChanges(cfg, edit);
    if (!changes.length) return;
    await updateCompany({ quoteConfig: applyPriceEdit(cfg, edit, changes) });
    const list = cfg.priceLists.find((l) => l.id === edit.listId)?.name ?? "";
    setPrice(id, (c) => ({ ...c, edit, status: "done", list, n: changes.length }));
    const lines = changes.map((c) => `• ${tm(`pr_t_${c.target}`)}${c.name ? ` ${c.name}` : ""}: ${c.old === null ? tm("pr_newColor") : fmtMoney(c.old)} ← ${fmtMoney(c.price)}`);
    setMsgs((m) => [...m, { id: newId(), from: "bot", text: `${fill(tm("pr_done"), { list, n: changes.length })}\n${lines.join("\n")}` }]);
    scrollDown();
  };

  const cardMsg = (d: MoneyDraft, text: string, more: Partial<Card> = {}): Msg => ({
    id: newId(),
    from: "bot",
    text,
    card: { draft: withAccount(d), status: "open", at: Date.now(), ...more },
  });

  /** Nothing is owed to him: says so, with a payment already recorded or a bill waiting for approval, and asks. */
  const askMsg = (supplierId: string, amount: number, text: string, date = todayISO()): Msg => {
    const name = s.suppliers.find((x) => x.id === supplierId)?.name.trim() ?? "";
    const before = alreadySaved({ ...blankDraft("supplier", s), supplierId, amount, date }, s);
    const lines = [
      fill(tm("ask_noDebt"), { name }),
      ...(before ? [fill(tm("ask_before"), { amount: fmtMoney(amount), date: fmtDate(before) })] : []),
      ...(s.pendingPurchases.some((p) => p.supplierId === supplierId) ? [tm("ask_pendingBill")] : []),
      fill(tm("ask_which"), { amount: fmtMoney(amount) }),
    ];
    return { id: newId(), from: "bot", text: lines.join("\n"), ask: { supplierId, amount, text, date } };
  };
  const answerAsk = (id: string, a: NonNullable<Msg["ask"]>, bill: boolean) => {
    pending.current = null;
    const base = { ...blankDraft(bill ? "purchase" : "supplier", s), supplierId: a.supplierId, amount: a.amount, note: a.text.slice(0, 200), date: a.date };
    setMsgs((m) => m.map((x) => (x.id === id && x.ask ? { ...x, ask: { ...x.ask, done: true } } : x)));
    // Money to him with no bill open is an advance (0072): it is applied when his bill comes.
    say(cardMsg(bill ? base : { ...base, prepay: true }, tm("readyCard")));
  };

  /** The open cards of the last minutes a photo and a text can meet on. */
  const pairCards = (): PairCard[] =>
    msgsRef.current
      .filter((m) => m.card?.at && Date.now() - m.card.at < PENDING_MS)
      .map((m) => ({ id: m.id, draft: m.card!.draft, open: m.card!.status === "open", slip: m.card!.slip === "new", paired: m.card!.slip === "joined" }));
  /** Photo and text of one operation: one card, moved down to the end of the chat. */
  const join = (id: string, draft: MoneyDraft, text: string) => {
    setMsgs((m) => {
      const old = m.find((x) => x.id === id);
      if (!old?.card) return m;
      return [...m.filter((x) => x.id !== id), { ...old, text, card: { ...old.card, draft: withAccount(draft), slip: "joined" as const } }];
    });
    scrollDown();
  };
  /** A text whose photo is already here goes on the photo's card. */
  const joinText = (d: MoneyDraft): boolean => {
    const cards = pairCards();
    const id = textTarget(cards, d);
    if (!id) return false;
    pending.current = null;
    join(id, withSlip(d, cards.find((c) => c.id === id)!.draft), tm("joinedSlip"));
    return true;
  };

  // ---------- a supplier we don't have yet (money-supplier) ----------

  /** The card waiting for a supplier that a new one named `name` is for: the last one made, if it can be him. */
  const waitingFor = (name: string): Msg | undefined => {
    const m = [...msgsRef.current].reverse().find((x) => x.card?.status === "open" && x.card.draft.kind !== "supplierAdd" && Date.now() - (x.card.at ?? 0) < PENDING_MS);
    return m?.card && wantsSupplier(m.card.draft) && sameSaid(m.card.draft, name) ? m : undefined;
  };
  /** His card, once for the same payment or bill; an operation said with him has its own card above it. */
  const newSupplierMsgs = (d: MoneyDraft, then?: MoneyDraft, text?: string): Msg[] => {
    if (then) {
      const op = cardMsg(then, tm("sup_thenWaits"));
      return [op, cardMsg(d, text ?? tm("sup_card"), wantsSupplier(then) ? { forCard: op.id } : {})];
    }
    const waits = waitingFor(d.sup?.name ?? "");
    if (!waits) return [cardMsg(d, text ?? tm("sup_card"))];
    // «مورد جديد» alone: his name is in the payment.
    const known = supplierFor(waits.card!.draft, s);
    const draft = d.sup?.name ? d : applySupplier(known, { phone: d.sup?.phone || undefined, amount: d.amount || undefined });
    return [cardMsg(draft, text ?? tm("sup_cardFor"), { forCard: waits.id })];
  };
  const showSupplier = (cards: Msg[]) => {
    pending.current = null;
    const waits = cards[cards.length - 1].card?.forCard;
    setMsgs((m) => [...m.filter((x) => !(waits && x.card?.status === "open" && x.card.forCard === waits)), ...cards]);
    scrollDown();
  };
  /** «مورد جديد» pressed on a card. */
  const addSupplierFor = (id: string) => {
    const card = msgsRef.current.find((m) => m.id === id)?.card;
    if (card?.status !== "open") return;
    // Not on the list: whoever was picked before is not him.
    if (card.draft.supplierId) setCard(id, (c) => ({ ...c, draft: { ...c.draft, supplierId: null, prepay: false } }));
    showSupplier([cardMsg(supplierFor(card.draft, s), tm("sup_cardFor"), { forCard: id })]);
  };
  /** He is saved, or was there already: the operation that waited for him goes on, at the end of the chat. */
  const goOn = (supplierId: string, forCard?: string) => {
    const st = getState();
    setMsgs((m) => {
      const old = m.find((x) => x.id === forCard);
      if (old?.card?.status !== "open" || !wantsSupplier(old.card.draft)) return m;
      const draft = withSupplier(old.card.draft, supplierId, st);
      const name = st.suppliers.find((x) => x.id === supplierId)?.name.trim() ?? "";
      const text = fill(tm(draft.prepay && !old.card.draft.prepay ? "sup_goPrepay" : "sup_go"), { name });
      return [...m.filter((x) => x !== old), { ...old, text, card: { ...old.card, draft, many: undefined } }];
    });
    scrollDown();
  };
  /** The question on his card answered: `who` is a supplier we have, or "new". */
  const answerSame = (id: string, who: string) => {
    const card = msgsRef.current.find((m) => m.id === id)?.card;
    if (card?.status !== "open" || !card.draft.sup) return;
    if (who === "new") {
      const ids = similarSuppliers(card.draft, s).map((x) => x.id);
      return setCard(id, (c) => ({ ...c, draft: { ...c.draft, sup: { ...c.draft.sup!, notSame: [...c.draft.sup!.notSame, ...ids] } } }));
    }
    setCard(id, (c) => ({ ...c, status: "cancelled" }));
    const waits = msgsRef.current.find((m) => m.id === card.forCard)?.card;
    if (waits?.status === "open" && wantsSupplier(waits.draft)) goOn(who, card.forCard);
    else botSays(fill(tm("sup_already"), { name: s.suppliers.find((x) => x.id === who)?.name.trim() ?? "" }));
  };
  /** The same question answered by typing: «هو ده», «لأ، جديد». */
  const typedSame = (said: string): boolean => {
    const last = [...msgsRef.current].reverse().find((m) => m.from === "bot");
    if (last?.card?.status !== "open" || last.card.draft.kind !== "supplierAdd") return false;
    const who = answerSimilar(said, similarSuppliers(last.card.draft, s));
    if (!who) return false;
    answerSame(last.id, who);
    return true;
  };

  // ---------- a message about a card already in the chat (money-edit) ----------

  /** The cards a correction can be about, oldest first. */
  const fixCards = (): FixCard[] => {
    const lastBot = [...msgsRef.current].reverse().find((m) => m.from === "bot");
    return msgsRef.current
      .filter((m) => m.card && m.card.status !== "cancelled" && !m.card.undone)
      .map((m) => ({ id: m.id, draft: m.card!.draft, open: m.card!.status === "open", last: m === lastBot, many: m.card!.many }));
  };
  /** The corrected card moves down to the end of the chat, with what it was and what it is now. */
  const editCard = (id: string, draft: MoneyDraft, viaAi = false) => {
    pending.current = null;
    setMsgs((m) => {
      const old = m.find((x) => x.id === id);
      if (old?.card?.status !== "open") return m;
      const next = withAccount(draft);
      const what = describeFix(old.card.draft, next, s, lang);
      const text = what ? `${tm("fix_done")}${viaAi ? ` ${tm("aiUsed")}` : ""}\n${what}` : tm("fix_same");
      return [...m.filter((x) => x !== old), { ...old, text, card: { ...old.card, draft: next, many: undefined } }];
    });
    scrollDown();
  };
  /** Does what a correction says, or asks. false: it is not one, or its words are not known here. */
  const applyFixRead = (f: FixRead, said: string): boolean => {
    if (f.kind === "none" || f.kind === "unclear") return false;
    pending.current = null;
    if (f.kind === "edit") editCard(f.id, f.draft);
    else if (f.kind === "ask") say({ id: newId(), from: "bot", text: f.fresh ? fill(tm("fix_fresh"), { amount: fmtMoney(f.fresh) }) : tm("fix_which"), fix: { text: said, ids: f.ids, fresh: f.fresh } });
    else botSays(f.kind === "future" ? fill(tm("fix_future"), { date: fmtDate(f.date) }) : tm(f.kind === "saved" ? "fix_saved" : "fix_byHand"));
    return true;
  };
  /** The answer to «which card?»: `card`, or null for an operation of its own. */
  const answerFix = (id: string, f: NonNullable<Msg["fix"]>, card: string | null) => {
    setMsgs((m) => m.map((x) => (x.id === id && x.fix ? { ...x, fix: { ...x.fix, done: true } } : x)));
    if (card) {
      if (!applyFixRead(readFix(f.text, parseMoney(f.text, s), fixCards(), s, { cued: true, card }), f.text)) botSays(tm("fix_unclear"));
      return;
    }
    // «6000» of an operation of its own: the next message says what it was.
    botSays(fill(tm("fix_what"), { amount: fmtMoney(f.fresh ?? 0) }));
    pending.current = { text: f.text, at: Date.now() };
  };
  /** What a card is, on a button: «سلفة موظف 500 · إسلام يحيى». */
  const cardLabel = (d: MoneyDraft) => {
    const who =
      d.sup?.name ||
      d.person ||
      [...s.customers, ...s.suppliers, ...s.employees].find((x) => x.id === (d.kind === "advance" || d.kind === "salary" ? d.employeeId : d.kind === "supplier" || d.kind === "purchase" ? d.supplierId : d.customerId))?.name.trim() ||
      (d.kind === "expense" ? d.category : "");
    return [`${tm(`k_${d.kind}`)}${d.amount > 0 ? ` ${fmtMoney(d.amount)}` : ""}`, who].filter(Boolean).join(" · ");
  };
  /** The question's choices, its cards that are still open. */
  const fixChoices = (f: NonNullable<Msg["fix"]>): { label: string; card: string | null }[] => {
    const open = msgsRef.current.filter((m) => f.ids.includes(m.id) && m.card?.status === "open");
    if (f.fresh) return [...open.map((m) => ({ label: tm("fix_edit"), card: m.id })), { label: tm("fix_new"), card: null }];
    return open.map((m, i) => ({ label: `${i + 1}. ${cardLabel(m.card!.draft)}`, card: m.id }));
  };
  /** The question answered by typing: «الجديدة», «عدّل الكارت», «2», «التاني», a name or an amount on one of the cards. */
  const typedFix = (said: string): boolean => {
    const last = [...msgsRef.current].reverse().find((m) => m.from === "bot");
    const f = last?.fix;
    if (!last || !f || f.done) return false;
    const choices = fixChoices(f);
    const w = norm(said);
    let pick: (typeof choices)[number] | undefined;
    if (w.split(" ").length > 4) return false;
    if (f.fresh) pick = /(جديد|لوحدها|عمليه تاني)/.test(w) ? choices.find((c) => !c.card) : /^(عدل|عدله|عدلها|عدل الكارت|الكارت|نفس الكارت|نفسه|غيره|اه|ايوه)$/.test(w) ? choices.find((c) => c.card) : undefined;
    else {
      const n = [/^(1|الاول|الاولي|اول واحد)$/, /^(2|التاني|التانيه|الثاني|تاني واحد)$/, /^(3|التالت|التالته|الثالث|تالت واحد)$/, /^(4|الرابع|الرابعه)$/, /^(5|الخامس|الخامسه)$/, /^(6|السادس|السادسه)$/].findIndex((re) => re.test(w));
      if (n >= 0) pick = choices[n];
      else if (/^(الاخير|الاخيره|اخر واحد)$/.test(w)) pick = choices[choices.length - 1];
      else {
        const hits = choices.filter((c) => {
          const x = norm(c.label).split(" ").slice(1);
          return w.split(" ").every((p) => x.some((y) => y === p || y === `ال${p}` || `ل${y}` === p || y.replace(/[,.]00$|,/g, "") === p));
        });
        if (hits.length === 1) pick = hits[0];
      }
    }
    if (!pick) return false;
    answerFix(last.id, f, pick.card);
    return true;
  };

  const answer = (p: Parsed, viaAi = false, date?: string): Msg => {
    if (p.type === "position") return { id: newId(), from: "bot", text: "", pos: position(s, p.sections) };
    if (p.type === "query") return queryMsg(p.query);
    if (p.type === "payrollMoved") return { id: newId(), from: "bot", text: tm("payrollAdjMoved") };
    if (p.type === "askSupplier") return askMsg(p.supplierId, p.amount, p.text, date);
    if (p.type === "draft") return cardMsg(p.draft, `${tm("readyCard")}${viaAi ? ` ${tm("aiUsed")}` : ""}`, { ai: viaAi });
    return { id: newId(), from: "bot", text: ai ? tm("notUnderstood") : `${tm("notUnderstood")}\n${tm("aiOffNote")}`, error: true };
  };

  const pickFile = async (file?: File) => {
    if (!file) return;
    try {
      setImage(await shrinkImage(file));
    } catch {
      toast.error(QUOTE_T[lang].aiErrFailed);
    }
  };

  const say = (m: Msg) => {
    setMsgs((x) => [...x, m]);
    scrollDown();
  };
  const botSays = (text: string, error = false) => say({ id: newId(), from: "bot", text, error: error || undefined });

  /** Sending only shows the message and queues it: the bot reads the queue a moment later (bot-flow). */
  const send = (recorded?: Voice, typed?: string) => {
    const body = (typed ?? text).trim();
    const shot = typed === undefined ? image : null;
    if (!body && !recorded && !shot) return;
    const voiceId = newId();
    const voiceLabel = recorded ? `${QUOTE_T[lang].voiceMsg} (${fmtSeconds(recorded.seconds)})` : "";
    setMsgs((m) => [
      ...m,
      ...(recorded ? [{ id: voiceId, from: "me" as const, text: voiceLabel }] : []),
      ...(shot ? [{ id: newId(), from: "me" as const, text: QUOTE_T[lang].botPhotoMsg, preview: shot.preview }] : []),
      ...(body ? [{ id: newId(), from: "me" as const, text: body }] : []),
    ]);
    if (typed === undefined) {
      setText("");
      setImage(null);
      if (inputRef.current) inputRef.current.style.height = "";
    }
    scrollDown();
    gather.push({ body, voice: recorded, shot, voiceId, voiceLabel }, typed !== undefined);
  };

  const retry = (id: string) => {
    const item = failed.current.get(id);
    if (!item) return;
    failed.current.delete(id);
    setMsgs((m) => m.filter((x) => x.id !== id));
    gather.push(item, true);
  };

  /** Worth trying as the rest of the last request: nothing new on its own, and not a question. */
  const followable = (p: Parsed, said: string) => p.type === "unknown" || (p.type === "position" && !/(كام|ايه|فين|\?|؟)/.test(norm(said)));

  /**
   * The rest of an unfinished request: fills the last card if it still misses
   * something (the card moves down to the end of the chat), or completes the
   * request that had no amount. true when it was used.
   */
  const followUp = (said: string, heardAmount = 0): boolean => {
    const last = [...msgsRef.current].reverse().find((m) => m.from === "bot");
    const asked = pending.current?.ask ? msgsRef.current.find((m) => m.id === pending.current!.ask) : undefined;
    if (asked?.ask && !asked.ask.done && Date.now() - pending.current!.at < PENDING_MS) {
      const w = norm(said);
      const bill = /فاتور/.test(w);
      if (bill || /(دفع|سدد|حول|اديناه)/.test(w)) {
        answerAsk(asked.id, asked.ask, bill);
        return true;
      }
    }
    if (last?.card?.status === "open") {
      const filled = fillDraft(last.card.draft, said, s, heardAmount);
      if (filled) {
        // «5000 من البنك امبارح»: the account and the day said with it too.
        const moved: Msg = { ...last, text: tm("filledCard"), card: { ...last.card, draft: filled.kind === "supplierAdd" ? filled : alsoSaid(filled, said, s) } };
        setMsgs((m) => [...m.filter((x) => x.id !== last.id), moved]);
        scrollDown();
        return true;
      }
    }
    // «71638» after several cards: the only one still waiting for its amount.
    if (!(last?.card?.status === "open" && !(last.card.draft.amount > 0)) && !norm(said).replace(/\d[\d.,]*|الف|الاف|جنيه/g, "").trim()) {
      const waiting = pairCards().filter((c) => c.open && draftProblems(c.draft, s).includes("amount"));
      const filled = waiting.length === 1 ? fillDraft(waiting[0].draft, said, s, heardAmount) : null;
      if (filled) {
        setMsgs((m) => {
          const old = m.find((x) => x.id === waiting[0].id)!;
          return [...m.filter((x) => x !== old), { ...old, text: tm("filledCard"), card: { ...old.card!, draft: filled } }];
        });
        scrollDown();
        return true;
      }
    }
    const p = pending.current;
    if (p && !p.ask && Date.now() - p.at < PENDING_MS) {
      let combo = parseMoney(`${p.text}\n${said}`, s);
      if (combo.type !== "draft" && heardAmount > 0) combo = parseMoney(`${p.text}\n${said} ${heardAmount}`, s);
      if (combo.type === "draft" || combo.type === "askSupplier") {
        pending.current = null;
        reply(answer(combo), `${p.text}\n${said}`);
        return true;
      }
    }
    return false;
  };

  /** The answer to a request, remembering it when it could not be understood (the next message may complete it). */
  const reply = (ans: Msg, said: string) => {
    pending.current = ans.ask ? { text: said, at: Date.now(), ask: ans.id } : ans.error && !ans.card ? { text: said, at: Date.now() } : ans.card ? null : pending.current;
    say(ans);
  };

  /** Several messages pasted together: one card for each operation, in their order. */
  const readMany = async (parts: Part[], left: Part[]) => {
    pending.current = null;
    // Lines not understood here go to the AI one by one, as a message of their own would.
    const read: { part: Part; p: Parsed; viaAi?: boolean }[] = parts.map((part) => ({ part, p: readPart(part, s, true) }));
    const lost: Part[] = [];
    for (const [i, part] of left.entries()) {
      if (!ai || i >= MAX_AI_LINES) {
        lost.push(part);
        continue;
      }
      setBusy(true);
      const res = await withRetry(() => readMoney({ text: part.text, categories: s.expenseCategories }));
      setBusy(false);
      const p = "error" in res ? null : dated(fromAi(res, part.text, s), part);
      if (p?.type === "draft") read.push({ part, p, viaAi: true });
      else lost.push(part);
    }
    const cards = pairCards();
    const used = new Set<string>();
    const n = read.length;
    const out: Msg[] = [];
    const joined: { id: string; draft: MoneyDraft; text: string }[] = [];
    for (const [i, { part, p, viaAi }] of read.entries()) {
      const no = `${fill(tm("manyNo"), { i: i + 1, n })}${viaAi ? ` ${tm("aiUsed")}` : ""}`;
      if (p.type !== "draft") {
        const m = answer(p, false, part.date);
        out.push({ ...m, text: [no, m.text].filter(Boolean).join("\n") });
        continue;
      }
      let d = p.draft;
      if (d.kind === "supplierAdd") {
        out.push(...newSupplierMsgs(d, p.then, `${no}. ${tm("sup_card")}`));
        continue;
      }
      // «دفعة من العميل …» with no amount: a card that waits for it (or for the cheque's photo).
      const id = textTarget(cards.filter((c) => !used.has(c.id)), d);
      if (id) {
        used.add(id);
        d = withSlip(d, cards.find((c) => c.id === id)!.draft);
        joined.push({ id, draft: d, text: `${no}. ${tm("joinedSlip")}` });
      } else out.push(cardMsg(d, d.amount > 0 || !draftProblems(d, s).includes("amount") ? no : `${no}. ${tm("manyNoAmount")}`, { ai: viaAi, many: n > 1 || undefined }));
    }
    // A new supplier and a payment to him in the same paste, in either order.
    for (const x of out) {
      if (!x.card?.draft.sup?.name || x.card.forCard) continue;
      const op = out.find((y) => y.card && wantsSupplier(y.card.draft) && !out.some((z) => z.card?.forCard === y.id) && sameSaid(y.card.draft, x.card!.draft.sup!.name));
      if (op) x.card.forCard = op.id;
    }
    if (n > 1) say({ id: newId(), from: "bot", text: fill(tm("manyFound"), { n }) });
    setMsgs((m) => [...m, ...out]);
    for (const j of joined) join(j.id, j.draft, j.text);
    if (lost.length) say({ id: newId(), from: "bot", error: true, text: `${tm("manyLost")}\n${lost.map((x) => `• ${x.text}`).join("\n")}` });
    scrollDown();
  };

  /** A cheque or a transfer photo: on the card of its text if that came first, else a card of its own. */
  const readSlip = (res: AiMoney, body: Part | null) => {
    const waits = pending.current && !pending.current.ask && Date.now() - pending.current.at < PENDING_MS ? pending.current : null;
    const { parsed, differs, future } = slipDraft(res, body ?? (waits ? { text: waits.text, date: waits.date } : null), s);
    const notes = [
      ...(differs ? [fill(tm("slipDiffers"), { amount: fmtMoney(differs) })] : []),
      ...(future ? [fill(tm("slipFuture"), { date: fmtDate(future) })] : []),
    ];
    const withNotes = (text: string) => [text, ...notes].join("\n");
    if (parsed.type !== "draft") {
      const m = answer(parsed, false, body?.date);
      return reply({ ...m, text: withNotes(m.text) }, body?.text ?? "");
    }
    pending.current = null;
    const cards = pairCards();
    const id = slipTarget(cards, parsed.draft);
    const card = cards.find((c) => c.id === id);
    if (card && (!body || body.text === card.draft.note || card.draft.kind === parsed.draft.kind)) return join(card.id, withSlip(card.draft, parsed.draft), withNotes(tm("joinedSlip")));
    say(cardMsg(parsed.draft, withNotes(tm(res.amount > 0 ? "slipCard" : "slipNoAmount")), { ai: true, slip: body || waits ? "joined" : "new" }));
  };

  runner.current = async (batch) => {
    for (const [i, item] of batch.entries()) {
      if (i) await settle();
      await readItem(item);
    }
  };

  const readItem = async (item: Item) => {
    const { voice: recorded, shot, voiceId, voiceLabel } = item;
    let body = item.body;
    /** The open card this message may be about; `sure`: it said it is a correction. */
    let about: { id: string; draft: MoneyDraft; sure: boolean } | null = null;
    // Typed: understood here first, free. Only what is not understood goes to the AI.
    if (!recorded && !shot) {
      // «لو اشتريت خامات بـ 100 ألف؟»: a question, before its amount is read as an operation or a price.
      const ask = readAsk(body, s);
      if (ask) return reply(queryMsg(ask), body);
      const pe = parsePriceEdit(body, quoteConfig(s.company));
      if (pe) return say(priceMsg(pe));
      if (typedSame(body) || typedFix(body)) return;
      const { parts, left } = splitMoney(body, s);
      if (parts.length + left.length > 1) {
        // A correction written with new operations: it is about a card from before them.
        const rest = left.filter((x) => {
          const f = readFix(x.text, readPart(x, s), fixCards(), s, { cued: true });
          return f.kind !== "edit" || !applyFixRead(f, x.text);
        });
        return parts.length || rest.length ? readMany(parts, rest) : undefined;
      }
      const [part] = parts;
      body = part.text;
      if (!body) return;
      // «قيمة المصنعية 8000» after «وصل 8000 … لحساب الغير»: the same money, already on its card.
      if (isWorkValue(body)) {
        const amount = findAmount(body);
        const card = pairCards().find((c) => c.open && c.draft.kind === "otherIncome" && c.draft.oiKind === "for_others" && (c.draft.amount === amount || !(c.draft.amount > 0)));
        if (card) {
          if (!(card.draft.amount > 0)) setCard(card.id, (c) => ({ ...c, draft: { ...c.draft, amount } }));
          return botSays(tm("sameWork"));
        }
      }
      const local = readPart(part, s);
      // «لا، 6000 مش 5000»: a correction of the card, before it is read as anything else.
      // «خليها 5000» right after «المبلغ كام؟» answers that question instead.
      const asked = pending.current && !pending.current.ask && ![...msgsRef.current].reverse().find((m) => m.from === "bot")?.card;
      if (asked && !/(^| )(مش|بدل)( |$)/.test(norm(body)) && followable(local, body) && followUp(body)) return;
      const fix = readFix(body, local, fixCards(), s, { cued: true });
      if (applyFixRead(fix, body)) return;
      if (fix.kind === "unclear") {
        const card = msgsRef.current.find((m) => m.id === fix.id)?.card;
        // His name and phone stay here: the AI is not asked about a new supplier's card.
        if (card?.draft.kind === "supplierAdd") return botSays(tm("sup_unclear"));
        if (!ai || !card || norm(body).split(" ").length < 2) return botSays(tm("fix_unclear"));
        about = { id: fix.id, draft: card.draft, sure: true };
      } else if (local.type === "draft" && local.draft.kind === "supplierAdd") return showSupplier(newSupplierMsgs(local.draft, local.then));
      else if (local.type === "draft") return joinText(local.draft) ? undefined : reply(answer(local), body);
      if (!about && local.type === "askSupplier") return reply(answer(local, false, part.date), body);
      // «دفعة من العميل ديجي برينت» after the cheque's photo: the photo has the amount.
      if (!about && local.type === "unknown" && !(local.amount > 0)) {
        const probe = parseMoney(`${body} 1`, s);
        if (probe.type === "draft" && probe.draft.amount === 1 && joinText({ ...probe.draft, amount: 0, note: body.slice(0, 200) })) return;
      }
      if (!about && followable(local, body) && followUp(body)) return;
      // «من البنك», «ده كان امبارح» right under a card.
      if (!about && applyFixRead(readFix(body, local, fixCards(), s, { cued: false }), body)) return;
      // «دفعنا للصفوة»: everything but the amount. Ask for it; the next message completes it.
      if (!about && local.type === "unknown" && !(local.amount > 0)) {
        const probe = parseMoney(`${body} 1`, s);
        if (probe.type === "draft" && probe.draft.amount === 1) {
          pending.current = { text: body, at: Date.now(), date: part.date };
          return botSays(tm("askAmount"));
        }
      }
      // No amount at all (a greeting, a question we don't know): not worth an AI call.
      if (!about && (local.type !== "unknown" || !ai || !(local.amount > 0))) return reply(answer(local), body);
    }
    if (!ai) return;
    // The AI is shown the open card right above the message (its numbers, no names), to say if the message is about it.
    if (!about && !shot) {
      const top = fixCards().find((c) => c.last && c.open && c.draft.kind !== "supplierAdd");
      if (top) about = { id: top.id, draft: top.draft, sure: false };
    }
    // A photo sent with its text: several operations in the text are read first, then the photo finds its card.
    let slipPart: Part | null = null;
    if (shot && body) {
      const { parts, left } = splitMoney(body, s);
      if (parts.length > 1) {
        await readMany(parts, left);
        await settle();
        body = "";
      } else {
        slipPart = parts[0];
        body = slipPart.text;
      }
    }
    setBusy(true);
    const res = await withRetry(() =>
      readMoney({
        text: body,
        audio: recorded ? { data: recorded.data, mimeType: recorded.mimeType } : undefined,
        image: shot ? { data: shot.data, mimeType: shot.mimeType } : undefined,
        categories: s.expenseCategories,
        ...(about ? { card: cardForAi(about.draft) } : {}),
      }),
    );
    setBusy(false);
    if ("error" in res) {
      const id = newId();
      const again = RETRYABLE.includes(res.error);
      if (again) failed.current.set(id, { ...item, body });
      return say({ id, from: "bot", text: QUOTE_T[lang][AI_ERR[res.error] ?? "aiErrFailed"], error: true, retry: again || undefined });
    }
    if (recorded && res.heard) setMsgs((m) => m.map((x) => (x.id === voiceId ? { ...x, text: `${voiceLabel}\n«${res.heard}»` } : x)));
    if (shot && (res.doc === "cheque" || res.doc === "transfer")) return readSlip(res, slipPart?.text ? slipPart : null);
    // A voice note is read like typed text first (the names and amounts as heard).
    const said = [body, res.heard].filter(Boolean).join(" ");
    const heardPrice = recorded ? parsePriceEdit(said, quoteConfig(s.company)) : null;
    if (heardPrice) return say(priceMsg(heardPrice));
    if (recorded && !shot && (typedSame(said) || typedFix(said))) return;
    const local = recorded ? parseMoney(said, s) : ({ type: "unknown", amount: 0 } as Parsed);
    if (recorded && !shot) {
      const fix = readFix(said, local, fixCards(), s, { cued: true });
      if (applyFixRead(fix, said)) return;
      const card = fix.kind === "unclear" ? fixCards().find((c) => c.id === fix.id) : undefined;
      if (card?.draft.kind === "supplierAdd") return botSays(tm("sup_unclear"));
      if (card) about = { id: card.id, draft: card.draft, sure: true };
    }
    if (about && (res.follow === "edit" || (about.sure && res.follow === "unclear"))) {
      const d = res.follow === "edit" ? fixFromAi(res, about.draft, s) : null;
      if (d) return editCard(about.id, withWords(d, said), true);
      if (about.sure || local.type !== "draft") return botSays(tm("fix_unclear"));
    }
    if (recorded && !shot && local.type !== "draft" && followable(local, said) && followUp(said, res.amount)) return;
    if (recorded && !shot && applyFixRead(readFix(said, local, fixCards(), s, { cued: false }), said)) return;
    if (local.type === "draft" && local.draft.kind === "supplierAdd") return showSupplier(newSupplierMsgs(local.draft, local.then));
    const ans = answer(local.type !== "unknown" ? local : fromAi(shot ? { ...res, intent: res.intent || "purchase" } : res, said, s), true);
    if (shot && ans.card) photos.current.set(ans.id, { data: shot.data, mimeType: shot.mimeType });
    reply(ans, said);
  };

  const printDoc = (ref: PrintRef) => {
    const st = getState();
    const tt = (k: string) => t(k as TKey);
    let ok = false;
    if (ref.doc === "receipt") {
      const p = st.payments.find((x) => x.id === ref.id);
      ok = !!p && printReceipt(st, p, tt, lang);
    } else if (ref.doc === "advance") {
      const a = st.advances.find((x) => x.id === ref.id);
      ok = !!a && printAdvanceForm(st, a, tt, lang);
    } else if (ref.doc === "expense") {
      const e = st.expenses.find((x) => x.id === ref.id);
      ok = !!e && printHtml(expenseVoucherHtml(st, e, lang));
    } else if (ref.doc === "supplier") {
      const p = st.supplierPayments.find((x) => x.id === ref.id);
      ok = !!p?.voucherNo && printHtml(supplierVoucherHtml(st, p.voucherNo, lang));
    } else if (ref.doc === "custody") {
      const tr = st.transfers.find((x) => x.id === ref.id);
      ok = !!tr && printHtml(custodyReceiptHtml(st, tr, lang));
    } else {
      const rows = st.payroll.filter((x) => ref.ids.includes(x.id));
      ok = printHtml(salaryReceiptsHtml(st, rows, lang));
    }
    if (!ok) toast.error(t("popupBlocked"));
  };

  const setCard = (id: string, f: (c: Card) => Card) => setMsgs((m) => m.map((x) => (x.id === id && x.card ? { ...x, card: f(x.card) } : x)));

  const commit = async (id: string, d: MoneyDraft) => {
    const st = getState();
    const name = (list: { id: string; name: string }[], x: string | null) => list.find((y) => y.id === x)?.name ?? "";
    let result = "";
    let after: Msg | null = null;
    let print: PrintRef | undefined;
    let undo: UndoRef | undefined;
    let supplierId: string | null = null;
    switch (d.kind) {
      case "supplierAdd": {
        const n = d.sup!;
        const row = { name: n.name.trim(), phone: n.phone.trim(), address: n.address.trim(), notes: d.note.trim(), kind: n.kind };
        // Saved a moment ago with his balance refused: the same supplier, never a second one.
        supplierId = d.supplierId;
        if (supplierId) await updateSupplier(supplierId, row);
        else supplierId = await addSupplier(row);
        if (d.amount > 0 || getState().purchases.some((p) => p.supplierId === supplierId && p.isOpening)) {
          try {
            await setSupplierOpening(supplierId, d.amount, d.date);
          } catch (e) {
            const saved = supplierId;
            setCard(id, (c) => ({ ...c, draft: { ...d, supplierId: saved } }));
            throw new Error(fill(tm("sup_openingFailed"), { err: e instanceof Error ? e.message : String(e) }));
          }
        }
        undo = { t: "supplier", id: supplierId };
        result = fill(tm(d.amount > 0 ? "r_supplierAddOpening" : "r_supplierAdd"), { name: row.name, amount: fmtMoney(d.amount) });
        break;
      }
      case "drawing":
        undo = { t: "drawing", id: await addCapitalMovement({ accountId: d.accountId!, partnerName: d.person.trim(), direction: "out", amount: d.amount, date: d.date, note: d.note }) };
        result = fill(tm("r_drawing"), { name: d.person.trim(), amount: fmtMoney(d.amount), account: name(st.accounts, d.accountId) });
        break;
      case "expense":
        print = { doc: "expense", id: await addExpense({ date: d.date, category: d.category, amount: d.amount, description: d.note, accountId: d.accountId, orderId: d.orderId }) };
        result = fill(tm("r_expense"), { amount: fmtMoney(d.amount), category: d.category });
        break;
      case "supplier": {
        if (d.prepay) {
          // Paid before his invoice (0072): it waits on the supplier, applied later.
          const id = await addSupplierAdvance({ supplierId: d.supplierId!, amount: d.amount, date: d.date, note: d.note, accountId: d.accountId });
          print = { doc: "supplier", id };
          undo = { t: "supplierPayments", ids: [id] };
          result = fill(tm("r_prepayOut"), { amount: fmtMoney(d.amount), name: name(st.suppliers, d.supplierId) });
          break;
        }
        // One payment spread over several invoices is still one voucher.
        const batchId = crypto.randomUUID();
        let first = "";
        for (const part of allocate(st, d.supplierId!, d.amount).parts) {
          const pid = await addSupplierPayment({ purchaseId: part.purchaseId, amount: part.amount, date: d.date, note: d.note, accountId: d.accountId, batchId }, { refresh: false });
          first ||= pid;
        }
        await refreshAll();
        if (first) print = { doc: "supplier", id: first };
        undo = {
          t: "supplierPayments",
          ids: [...getState().supplierPayments, ...getState().pendingSupplierPayments].filter((x) => x.batchId === batchId).map((x) => x.id),
        };
        const left = supplierOwed(getState(), d.supplierId!);
        result = fill(tm("r_supplier"), { amount: fmtMoney(d.amount), name: name(st.suppliers, d.supplierId), left: fmtMoney(left) });
        break;
      }
      case "collect": {
        if (d.prepay) {
          // Before there is a job (0072): it waits on the customer, applied later.
          print = { doc: "receipt", id: await addCustomerAdvance({ customerId: d.customerId!, amount: d.amount, date: d.date, note: d.note, accountId: d.accountId }) };
          result = fill(tm("r_prepayIn"), { amount: fmtMoney(d.amount), name: name(st.customers, d.customerId) });
          break;
        }
        print = { doc: "receipt", id: await addPayment({ orderId: d.orderId!, amount: d.amount, date: d.date, note: d.note, accountId: d.accountId }) };
        const o = getState().orders.find((x) => x.id === d.orderId);
        result = fill(tm("r_collect"), { amount: fmtMoney(d.amount), name: name(st.customers, d.customerId), left: fmtMoney(o ? o.total - o.paid : 0) });
        break;
      }
      case "advance":
        print = { doc: "advance", id: await addAdvance({
          date: d.date,
          employeeId: d.employeeId!,
          amount: d.amount,
          reason: d.note,
          repayMethod: "salary",
          installment: advanceInstallment(d),
          startMonth: nextMonth(),
          accountId: d.accountId,
          isOpening: false,
        }) };
        result = fill(tm("r_advance"), { amount: fmtMoney(d.amount), name: name(st.employees, d.employeeId), installment: fmtMoney(advanceInstallment(d)) });
        break;
      case "stage": {
        const o = st.orders.find((x) => x.id === d.orderId);
        await advanceOrder(d.orderId!, d.stage);
        result = fill(tm("r_stage"), { order: o ? orderLabel(st, o) : "", stage: tm(`st_${d.stage}`) });
        if (d.stage === "completed" && o && o.total - o.paid > 0.005) result += ` ${fill(tm("r_completedOwes"), { amount: fmtMoney(o.total - o.paid) })}`;
        if (d.stage === "in_production" && d.issueNow && st.materialReservations.some((r) => r.orderId === d.orderId && r.reserved > 0)) {
          const n = await issueReserved(d.orderId!, d.date);
          result += ` ${fill(tm("r_issued"), { n })}`;
        }
        break;
      }
      case "asset": {
        await addFixedAsset({
          name: d.assetName.trim(),
          category: d.assetCategory,
          purchaseDate: d.date,
          cost: d.amount,
          salvage: 0,
          lifeMonths: DEFAULT_LIFE_MONTHS[d.assetCategory],
          funding: d.assetPay === "supplier" ? "supplier" : "account",
          accountId: d.assetPay === "account" ? d.accountId : null,
          obligationId: null,
          downPayment: 0,
          supplierId: d.assetPay === "supplier" ? d.supplierId : null,
          notes: d.note,
        });
        result = fill(tm(d.assetPay === "supplier" ? "r_assetCredit" : "r_asset"), {
          name: d.assetName.trim(),
          amount: fmtMoney(d.amount),
          months: DEFAULT_LIFE_MONTHS[d.assetCategory],
          supplier: name(st.suppliers, d.supplierId),
        });
        break;
      }
      case "otherIncome": {
        const oid = await addOtherIncome({
          date: d.date,
          kind: d.oiKind,
          amount: d.amount,
          tons: d.oiKind === "scrap" && d.tons > 0 ? d.tons : undefined,
          pricePerTon: d.oiKind === "scrap" && d.tons > 0 && d.pricePerTon > 0 ? d.pricePerTon : undefined,
          ...(d.oiKind === "for_others" && d.area > 0 ? { area: d.area, windows: d.windows, madeOn: d.madeOn } : {}),
          accountId: d.accountId!,
          note: d.note,
        });
        const row = getState().otherIncome.find((x) => x.id === oid);
        result = fill(tm("r_otherIncome"), {
          what: t(oiLabel(d.oiKind)),
          amount: fmtMoney(d.amount),
          account: name(st.accounts, d.accountId),
          no: row?.voucherNo ?? "—",
        });
        break;
      }
      case "issue": {
        const o = st.orders.find((x) => x.id === d.orderId);
        if (d.lines.length) {
          // Straight from the shelf to the job, no reservation first.
          const before = orderCost(st, d.orderId!).materialsCost;
          for (const l of d.lines) {
            const it = st.inventory.find((x) => x.id === l.itemId)!;
            await addOrderMaterial({ orderId: d.orderId!, itemId: it.id, quantity: wholeFor(it, l.qty), date: d.date, note: d.note.slice(0, 120) });
          }
          const cost = orderCost(getState(), d.orderId!).materialsCost - before;
          result = fill(tm("r_issueDirect"), { n: d.lines.length, order: o ? orderLabel(st, o) : "", cost: fmtMoney(cost) });
          break;
        }
        const n = await issueReserved(d.orderId!, d.date);
        result = fill(tm("r_issue"), { n, order: o ? orderLabel(st, o) : "" });
        break;
      }
      case "obligationPay": {
        const o = st.fixedObligations.find((x) => x.id === d.obligationId)!;
        print = { doc: "expense", id: await addExpense({
          date: d.date,
          category: obligationCategory(o, st.expenseCategories),
          amount: d.amount,
          description: `${o.name} — ${d.month}`,
          accountId: d.accountId,
          orderId: null,
          obligationId: o.id,
          obligationMonth: d.month,
        }) };
        result = fill(tm("r_obligationPay"), { amount: fmtMoney(d.amount), name: o.name, month: d.month });
        break;
      }
      case "obligationAdd":
        undo = { t: "obligation", id: await addObligation({
          name: d.oblName.trim(),
          kind: d.oblKind,
          amount: d.amount,
          dueDay: d.dueDay,
          startMonth: d.month,
          endMonth: d.endMonth,
          category: "",
          accountId: d.accountId,
          active: true,
          notes: "",
        }) };
        result = fill(tm("r_obligationAdd"), { name: d.oblName.trim(), amount: fmtMoney(d.amount), day: d.dueDay });
        break;
      case "custodyOut": {
        const to = await custodyAccountFor(d.person);
        print = { doc: "custody", id: await addTransfer({ fromAccountId: d.accountId!, toAccountId: to, amount: d.amount, fee: 0, date: d.date, note: d.note }) };
        result = fill(tm("r_custodyOut"), { amount: fmtMoney(d.amount), name: d.person, balance: fmtMoney(custodyBalance(getState(), to)) });
        break;
      }
      case "custodySpend": {
        const acct = custodyAccountOf(st, d.person)!;
        print = { doc: "expense", id: await addExpense({ date: d.date, category: d.category, amount: d.amount, description: d.note, accountId: acct.id, orderId: d.orderId }) };
        result = fill(tm("r_custodySpend"), { amount: fmtMoney(d.amount), name: d.person, balance: fmtMoney(custodyBalance(getState(), acct.id)) });
        break;
      }
      case "custodyBack": {
        const acct = custodyAccountOf(st, d.person)!;
        print = { doc: "custody", id: await addTransfer({ fromAccountId: acct.id, toAccountId: d.accountId!, amount: d.amount, fee: 0, date: d.date, note: d.note }) };
        result = fill(tm("r_custodyBack"), { amount: fmtMoney(d.amount), name: d.person, balance: fmtMoney(custodyBalance(getState(), acct.id)) });
        break;
      }
      case "salary": {
        const rows = salaryRows(st, d);
        const paidAt = new Date().toISOString();
        const ids: string[] = [];
        const created: string[] = [];
        for (const r of rows) {
          if (r.entryId) {
            await updatePayrollEntry(r.entryId, { paidAt, accountId: d.accountId }, { refresh: false });
            ids.push(r.entryId);
          } else {
            const e = st.employees.find((x) => x.id === r.employeeId)!;
            created.push(await addPayrollEntry({ employeeId: e.id, month: d.month, salary: e.baseSalary, bonus: 0, deduction: 0, advanceDeduction: r.advanceDeduction, paidAt, accountId: d.accountId }, { refresh: false }));
          }
        }
        await refreshAll();
        if (ids.length + created.length) print = { doc: "salary", ids: [...ids, ...created] };
        undo = { t: "salary", paid: ids, created };
        result = fill(tm("r_salary"), { n: rows.length, month: d.month, total: fmtMoney(rows.reduce((a, r) => a + r.net, 0)) });
        break;
      }
      case "purchase": {
        const items: { itemId: string | null; orderId?: string | null; refItemId?: string | null; description?: string; quantity: number; price: number }[] = [];
        const extra: string[] = [];
        const cat = st.inventoryCategories[0] ?? "";
        // New items get a code like the inventory page gives (general profile; fix it there).
        const codes = st.inventory.map((i) => i.itemCode);
        const jobId = d.customerId ? d.orderId : null;
        // A bill for a job (glass, transport…): every line is the job's cost, nothing enters stock.
        if (jobId) {
          for (const l of d.lines)
            items.push({ itemId: null, orderId: jobId, refItemId: l.mode === "item" ? l.itemId : null, description: l.text.trim() || tm("jobLine"), quantity: l.qty, price: l.price });
          if (!d.lines.length && d.amount > 0) items.push({ itemId: null, orderId: jobId, description: d.note.trim() || tm("jobLine"), quantity: 1, price: d.amount });
        }
        for (const l of jobId ? [] : d.lines) {
          if (l.mode === "none") {
            extra.push(`${l.text} (${l.qty} × ${l.price})`);
            continue;
          }
          let itemId = l.itemId!;
          if (l.mode === "new") {
            const itemCode = suggestCode(codes, GENERAL, cat);
            codes.push(itemCode);
            itemId = await addInventoryItemReturning({ name: l.text, category: cat, quantity: 0, purchasePrice: l.price, minStock: 0, itemCode, profile: GENERAL });
          }
          items.push({ itemId, quantity: l.qty, price: l.price });
        }
        const total = purchaseTotal(d);
        const pid = await addPurchase({ supplierId: d.supplierId!, date: d.date, total, notes: [d.note, ...extra].filter(Boolean).join("\n"), items });
        const photo = photos.current.get(id);
        if (photo) {
          try {
            const bytes = Uint8Array.from(atob(photo.data), (c) => c.charCodeAt(0));
            await addPurchaseAttachment(pid, new File([bytes], `invoice-${d.date}.jpg`, { type: photo.mimeType }));
          } catch {
            toast.error(tm("photoNotSaved"));
          }
        }
        const payId = d.paidNow > 0 ? await addSupplierPayment({ purchaseId: pid, amount: d.paidNow, date: d.date, note: d.note, accountId: d.accountId }) : null;
        if (payId) print = { doc: "supplier", id: payId };
        undo = { t: "purchase", id: pid, payments: payId ? [payId] : [] };
        const jobOrder = jobId ? st.orders.find((x) => x.id === jobId) : undefined;
        result = jobOrder
          ? fill(tm("r_jobPurchase"), { total: fmtMoney(total), name: name(st.suppliers, d.supplierId), order: orderLabel(st, jobOrder) })
          : fill(tm("r_purchase"), { total: fmtMoney(total), name: name(st.suppliers, d.supplierId), n: items.length });
        const got = new Set(items.map((x) => x.itemId));
        if (waitingWithStock(getState()).some((w) => got.has(w.reservation.itemId))) after = { id: newId(), from: "bot", text: tm("waitingAfterPurchase"), live: "waiting" };
        break;
      }
      case "materials": {
        let reserved = 0;
        let short = 0;
        for (const l of d.lines) {
          const qty = wholeFor(st.inventory.find((i) => i.id === l.itemId), l.qty);
          const got = await reserveMaterial(d.orderId!, l.itemId!, qty, d.note.slice(0, 120));
          reserved += got > 0 ? 1 : 0;
          if (got < qty) short++;
        }
        await refreshAll();
        const o = getState().orders.find((x) => x.id === d.orderId);
        result = fill(tm(short ? "r_materialsShort" : "r_materials"), { order: o ? orderLabel(getState(), o) : "", n: reserved, short });
        if (short) after = { id: newId(), from: "bot", text: tm("shortAfterReserve"), live: "shortages" };
        break;
      }
    }
    if (!undo && print) {
      if (print.doc === "expense") undo = { t: "expense", id: print.id };
      else if (print.doc === "receipt") undo = { t: "payment", id: print.id };
      else if (print.doc === "custody") undo = { t: "transfer", id: print.id };
      else if (print.doc === "advance") undo = { t: "advance", id: print.id };
    }
    // Two stages (0075): collections, supplier payments and invoices wait for approval;
    // they get their receipt / voucher number then, so there is nothing to print yet.
    if (getState().twoStage && (d.kind === "collect" || d.kind === "supplier" || d.kind === "purchase")) {
      if (print && (print.doc === "receipt" || print.doc === "supplier")) print = undefined;
      result = `${result} ${tm("r_waitsApproval")}`;
    }
    if (undo && undoKey) {
      const entry: UndoEntry = { key: id, kind: d.kind, label: result, at: new Date().toISOString(), ref: undo };
      saveUndo(undoKey, [...loadUndo(undoKey), entry]);
    }
    if (d.accountId && acctKey && !NO_ACCOUNT_KINDS.includes(d.kind)) localStorage.setItem(acctKey, d.accountId);
    photos.current.delete(id);
    setCard(id, (c) => ({ ...c, status: "done", draft: d, print }));
    setMsgs((m) => [...m, { id: newId(), from: "bot", text: `✓ ${result}` }, ...(after ? [after] : [])]);
    if (supplierId) goOn(supplierId, msgsRef.current.find((m) => m.id === id)?.card?.forCard);
    scrollDown();
  };

  /** Takes back what a saved card created (asked for with "امسح آخر حركة"). */
  const runUndo = async (msgId: string, key: string) => {
    const list = undoKey ? loadUndo(undoKey) : [];
    const e = list.find((x) => x.key === key);
    if (!e) return;
    const r = e.ref;
    const st = getState();
    try {
      switch (r.t) {
        case "expense":
          await deleteExpense(r.id);
          break;
        case "payment":
          await deletePayment(r.id);
          break;
        case "supplierPayments":
          for (const pid of r.ids) if (st.supplierPayments.some((x) => x.id === pid)) await deleteSupplierPayment(pid);
          break;
        case "transfer":
          await deleteTransfer(r.id);
          break;
        case "advance":
          await deleteAdvance(r.id);
          break;
        case "drawing":
          await deleteCapitalMovement(r.id);
          // As with a supplier: only partners delete, and the database refuses in silence.
          if (getState().capitalMovements.some((x) => x.id === r.id)) throw new Error(tm("drawNoDelete"));
          break;
        case "obligation":
          await deleteObligation(r.id);
          break;
        case "salary":
          for (const pid of r.paid) await updatePayrollEntry(pid, { paidAt: undefined, accountId: null }, { refresh: false });
          for (const pid of r.created) if (st.payroll.some((x) => x.id === pid)) await deletePayrollEntry(pid);
          await refreshAll();
          break;
        case "purchase":
          for (const pid of r.payments) if (st.supplierPayments.some((x) => x.id === pid)) await deleteSupplierPayment(pid);
          await deletePurchase(r.id);
          break;
        case "supplier": {
          const bills = [...st.purchases, ...st.pendingPurchases].filter((x) => x.supplierId === r.id);
          if (bills.some((x) => !x.isOpening || x.paid > 0) || [...st.supplierPayments, ...st.pendingSupplierPayments].some((x) => x.supplierId === r.id)) throw new Error(tm("sup_hasMoves"));
          if (bills.length) await setSupplierOpening(r.id, 0, todayISO());
          await deleteSupplier(r.id);
          // The database lets only partners delete, and says nothing when it refuses.
          if (getState().suppliers.some((x) => x.id === r.id)) throw new Error(tm("sup_noDelete"));
          break;
        }
      }
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      const text = m.includes("ADVANCE_HAS_REPAYMENTS") ? tm("undoAdvanceRepaid") : translateDbError(m);
      setMsgs((ms) => [...ms, { id: newId(), from: "bot", text: `${tm("undoFailed")}\n${text}`, error: true }]);
      scrollDown();
      return;
    }
    saveUndo(undoKey, list.map((x) => (x.key === key ? { ...x, undone: true } : x)));
    setMsgs((ms) => [
      ...ms.map((x) =>
        x.id === msgId && x.undo
          ? { ...x, undo: { ...x.undo, status: "done" as const } }
          : x.id === key && x.card
            ? { ...x, card: { ...x.card, undone: true } }
            : x,
      ),
      { id: newId(), from: "bot", text: `✓ ${fill(tm("undoResult"), { what: e.label })}` },
    ]);
    scrollDown();
  };

  /** A blank draft card (from the brief or a shortcut button). */
  const pushDraft = (d: MoneyDraft, text = tm("readyCard")) => {
    setMsgs((m) => [...m, { id: newId(), from: "bot", text, card: { draft: withAccount(d), status: "open" } }]);
    scrollDown();
  };

  const reset = async () => {
    if (msgs.length && !(await confirmDialog(tm("confirmNew")))) return;
    pending.current = null;
    failed.current.clear();
    setMsgs([]);
    setText("");
    setImage(null);
  };

  const botRow = (k: string, kind: string, content: ReactNode, error = false, wide = false) => (
    <div key={k} className="flex items-end justify-start gap-2">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Wallet className="h-4 w-4" />
      </span>
      <div
        data-bot-msg={kind}
        dir="auto"
        className={`${wide ? "w-full max-w-[92%] sm:max-w-md" : "max-w-[80%]"} whitespace-pre-wrap rounded-2xl rounded-es-sm px-3 py-2 text-sm shadow-sm ${
          error ? "border border-destructive/30 bg-red-50 text-destructive dark:bg-red-950/40" : "border border-border bg-card"
        }`}
      >
        {content}
      </div>
    </div>
  );

  const bubble = (m: Msg) => {
    if (m.from === "me")
      return (
        <div key={m.id} className="flex justify-end">
          <div data-bot-msg="me" dir="auto" className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-ee-sm bg-primary px-3 py-2 text-sm text-primary-foreground shadow-sm">
            {m.preview && <img src={m.preview} alt="" className="mb-1 max-h-48 rounded-lg" />}
            {m.text}
          </div>
        </div>
      );
    if (m.pos) return botRow(m.id, "position", <PositionCard p={m.pos} tm={tm} />, false, true);
    if (m.custody) return botRow(m.id, "custody", <CustodyCard snap={m.custody} tm={tm} />, false, true);
    if (m.prod) return botRow(m.id, "production", <ProductionCard r={m.prod.cur} prev={m.prod.prev} tm={tm} />, false, true);
    if (m.docs) return botRow(m.id, "docs", <DocsCard s={s} tm={tm} title={m.docs.title} rows={m.docs.rows} onPrint={printDoc} />, false, true);
    if (m.close)
      return botRow(
        m.id,
        "close",
        <CloseCard s={s} tm={tm} month={m.close} extra={isPartner && s.partnerSetup ? (month) => <PartnerPdfButton s={s} month={month} /> : undefined} />,
        false,
        true,
      );
    if (m.view)
      return botRow(
        m.id,
        "view",
        <AskCard
          q={m.view}
          s={s}
          partner={isPartner}
          onAsk={(q) => {
            setMsgs((ms) => [...ms, { id: newId(), from: "bot", text: "", view: q }]);
            scrollDown();
          }}
        />,
        false,
        true,
      );
    if (m.undo) {
      const u = m.undo;
      return botRow(
        m.id,
        "undo",
        <UndoCard
          label={u.label}
          status={u.status}
          tm={tm}
          onYes={() => runUndo(m.id, u.key)}
          onNo={() => setMsgs((ms) => ms.map((x) => (x.id === m.id && x.undo ? { ...x, undo: { ...x.undo, status: "kept" as const } } : x)))}
        />,
        false,
        true,
      );
    }
    if (m.live === "brief")
      return botRow(
        m.id,
        "brief",
        <BriefCard
          s={s}
          tm={tm}
          onDraft={(d) => pushDraft(d)}
          onShow={(q) => {
            setMsgs((ms) => [...ms, { id: newId(), from: "bot", text: "", live: q }]);
            scrollDown();
          }}
        />,
        false,
        true,
      );
    if (m.jobCost)
      return botRow(m.id, "jobCost", <JobCostCard s={s} tm={tm} customerId={m.jobCost.customerId} ambiguous={m.jobCost.ambiguous} />, false, true);
    if (m.live)
      return botRow(
        m.id,
        m.live,
        <>
          {m.text && <p className="mb-2 text-muted-foreground">{m.text}</p>}
          {m.live === "shortages" ? <ShortagesCard s={s} tm={tm} /> : <WaitingCard s={s} tm={tm} />}
        </>,
        false,
        true,
      );
    if (m.price)
      return botRow(
        m.id,
        "price",
        <>
          {m.text && <p className="mb-2 text-muted-foreground">{m.text}</p>}
          <PriceEditCard
            card={m.price}
            cfg={quoteConfig(s.company)}
            tm={tm}
            onChange={(edit) => setPrice(m.id, (c) => ({ ...c, edit }))}
            onCancel={() => setPrice(m.id, (c) => ({ ...c, status: "cancelled", list: quoteConfig(s.company).priceLists.find((l) => l.id === c.edit.listId)?.name ?? "" }))}
            onConfirm={(edit) => savePrices(m.id, edit)}
          />
        </>,
        false,
        true,
      );
    if (m.card)
      return botRow(
        m.id,
        "card",
        <>
          {m.text && <p className="mb-2 text-muted-foreground">{m.text}</p>}
          <DraftCard
            card={m.card}
            s={s}
            tm={tm}
            hasPhoto={photos.current.has(m.id)}
            onChange={(d) => setCard(m.id, (c) => ({ ...c, draft: d }))}
            onCancel={() => setCard(m.id, (c) => ({ ...c, status: "cancelled" }))}
            onConfirm={(d) => commit(m.id, d)}
            onPrint={printDoc}
            onNewSupplier={() => addSupplierFor(m.id)}
            onSame={(who) => answerSame(m.id, who)}
          />
        </>,
        false,
        true,
      );
    if (m.ask && !m.ask.done) {
      const a = m.ask;
      return botRow(
        m.id,
        "ask",
        <>
          {m.text}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" data-ask="paid" onClick={() => answerAsk(m.id, a, false)}>
              {tm("ask_paid")}
            </Button>
            <Button type="button" size="sm" variant="outline" data-ask="bill" onClick={() => answerAsk(m.id, a, true)}>
              {tm("ask_bill")}
            </Button>
          </div>
        </>,
      );
    }
    if (m.fix && !m.fix.done) {
      const f = m.fix;
      return botRow(
        m.id,
        "fix",
        <>
          {m.text}
          <div className="mt-2 flex flex-wrap gap-2">
            {fixChoices(f).map((c) => (
              <Button key={c.card ?? "new"} type="button" size="sm" variant="outline" className="h-auto whitespace-normal py-1.5 text-start" data-fix={c.card ?? "new"} onClick={() => answerFix(m.id, f, c.card)}>
                {c.label}
              </Button>
            ))}
          </div>
        </>,
      );
    }
    if (m.retry && failed.current.has(m.id))
      return botRow(
        m.id,
        "bot",
        <>
          {m.text}
          <div className="mt-2">
            <Button type="button" size="sm" variant="outline" data-retry onClick={() => retry(m.id)}>
              <RotateCcw className="h-4 w-4 me-1" /> {QUOTE_T[lang].botRetry}
            </Button>
          </div>
        </>,
        true,
      );
    return botRow(m.id, "bot", m.text, m.error);
  };

  const examples = parseExamples(tm("examples"));
  // The quick ones come from the real work: money due, a job waiting, an unpaid bill.
  const live = moneySuggestions(s);
  // An example goes into the box to be edited, never straight out.
  const pickExample = (x: string) => {
    setText(x);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    });
  };

  const quick: { k: string; label: string; icon: ReactNode; text: string }[] = [
    { k: "brief", label: tm("q_brief"), icon: <Sun className="h-4 w-4 me-1" />, text: tm("q_briefText") },
    { k: "position", label: tm("position"), icon: <Landmark className="h-4 w-4 me-1" />, text: tm("position") },
    { k: "forecast", label: FC_T[lang].q_forecast, icon: <TrendingUp className="h-4 w-4 me-1" />, text: FC_T[lang].q_forecastText },
    ...(isPartner ? [{ k: "partners", label: FC_T[lang].q_partners, icon: <Users className="h-4 w-4 me-1" />, text: FC_T[lang].q_partnersText }, { k: "target", label: FC_T[lang].q_target, icon: <Target className="h-4 w-4 me-1" />, text: FC_T[lang].q_targetText }] : []),
    { k: "production", label: tm("q_production"), icon: <Factory className="h-4 w-4 me-1" />, text: tm("q_productionText") },
    { k: "shortages", label: tm("q_shortages"), icon: <PackageSearch className="h-4 w-4 me-1" />, text: tm("q_shortagesText") },
    { k: "custody", label: tm("q_custody"), icon: <ClipboardList className="h-4 w-4 me-1" />, text: tm("q_custodyText") },
    { k: "close", label: tm("q_close"), icon: <CalendarCheck className="h-4 w-4 me-1" />, text: tm("q_closeText") },
  ];

  return (
    <div className={BOT_FRAME} data-bot-page="money">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2 lg:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Wallet className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold leading-tight">{tm("title")}</h1>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <BotHelp label={tm("helpTitle")} title={tm("helpTitle")} pickHint={tm("helpPick")} live={live} liveTitle={tm("helpNow")} formatsTitle={tm("helpFormats")} examples={examples} onPick={pickExample} />
          <Button variant="outline" size="sm" onClick={() => reset()} disabled={busy}>
            <RotateCcw className="h-4 w-4 me-1" /> {tm("newChat")}
          </Button>
        </div>
      </div>

      <div data-bot-scroll className="min-h-0 flex-1 overflow-y-auto bg-muted/50 px-3 py-4">
        <div className={`${BOT_COLUMN} min-h-full space-y-3`}>
        {msgs.length === 0 && !busy ? (
          <BotEmpty icon={<Wallet className="h-7 w-7" />} text={tm("welcome")} examples={live} onPick={pickExample} />
        ) : null}
        {msgs.map(bubble)}
        {(busy || gather.waiting) &&
          botRow(
            "busy",
            "busy",
            <span className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> {tm("thinking")}
            </span>,
          )}
        <div ref={endRef} />
        </div>
      </div>

      <div className="shrink-0 border-t border-border bg-card px-3 py-2">
        <div className={BOT_COLUMN}>
        <div className="mb-2 flex gap-2 overflow-x-auto [scrollbar-width:none]">
          {quick.map((q) => (
            <Button key={q.k} type="button" variant="outline" size="sm" className="shrink-0 rounded-full" data-quick={q.k} onClick={() => send(undefined, q.text)}>
              {q.icon} {q.label}
            </Button>
          ))}
          {shortcuts.map((sc) => (
            <Button
              key={sc.key}
              type="button"
              variant="secondary"
              size="sm"
              className="shrink-0 rounded-full"
              data-shortcut={sc.key}
              onClick={() =>
                pushDraft(
                  sc.kind === "expense" ? { ...blankDraft("expense", s), category: sc.value } : { ...blankDraft("supplier", s), supplierId: sc.value },
                  tm("shortcutCard"),
                )
              }
            >
              <Zap className="h-4 w-4 me-1" /> {sc.label}
            </Button>
          ))}
        </div>
        {image && (
          <div className="relative mb-2 inline-block">
            <img src={image.preview} alt="" className="max-h-24 rounded-md border border-border" />
            <button type="button" aria-label={QUOTE_T[lang].aiRemovePhoto} className="absolute end-1 top-1 rounded-full bg-background/90 p-0.5 shadow" onClick={() => setImage(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        <div className="flex items-end gap-2">
          {ai && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                data-invoice-file
                onChange={(e) => {
                  void pickFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <Button type="button" variant="outline" size="icon" className="h-11 w-11 shrink-0 rounded-full" aria-label={tm("invoicePhoto")} onClick={() => fileRef.current?.click()}>
                <Camera className="h-5 w-5" />
              </Button>
              <VoiceButton
                onVoice={(v) => send(v)}
                onRecording={(on) => {
                  recording.current = on;
                  if (on) gather.touch();
                }}
                className="h-11 min-w-11 shrink-0 rounded-full px-3"
              />
            </>
          )}
          <textarea
            data-bot-input
            ref={inputRef}
            dir="auto"
            rows={1}
            value={text}
            placeholder={tm("placeholder")}
            onChange={(e) => {
              setText(e.target.value);
              gather.touch();
              e.target.style.height = "auto";
              e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
                e.preventDefault();
                send();
              }
            }}
            className="min-h-11 flex-1 resize-none rounded-2xl border border-input bg-field focus:bg-card px-4 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-ring sm:text-sm"
          />
          <Button type="button" size="icon" className="h-11 w-11 shrink-0 rounded-full" aria-label={tm("send")} onClick={() => send()} disabled={!text.trim() && !image}>
            <SendHorizontal className={`h-5 w-5 ${lang === "ar" ? "rotate-180" : ""}`} />
          </Button>
        </div>
        </div>
      </div>
    </div>
  );
}

// ---------- the confirmation card ----------

const fieldCls = "h-9 w-full rounded-md border border-input bg-field focus:bg-card px-2 text-sm";
const warnCls = "text-xs text-amber-700 dark:text-amber-400";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

const numIn = (v: string) => Number(latinDigits(v).replace(/[^\d.]/g, "")) || 0;

function DraftCard({
  card,
  s,
  tm,
  hasPhoto,
  onChange,
  onCancel,
  onConfirm,
  onPrint,
  onNewSupplier,
  onSame,
}: {
  card: Card;
  s: AppState;
  tm: (k: MoneyTKey) => string;
  hasPhoto: boolean;
  onChange: (d: MoneyDraft) => void;
  onCancel: () => void;
  onConfirm: (d: MoneyDraft) => Promise<void>;
  onPrint: (ref: PrintRef) => void;
  onNewSupplier: () => void;
  onSame: (who: string) => void;
}) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const d = card.draft;
  const set = (patch: Partial<MoneyDraft>) => onChange({ ...d, ...patch });
  const problems = useMemo(() => draftProblems(d, s), [d, s]);
  const before = useMemo(() => (card.status === "open" ? alreadySaved(d, s, card.slip === "new") : null), [card.status, card.slip, d, s]);
  const locked = card.status !== "open" || saving;
  const name = (list: { id: string; name: string }[], id: string | null) => list.find((x) => x.id === id)?.name ?? "—";

  if (card.status !== "open") {
    const who =
      d.kind === "supplierAdd"
        ? (d.sup?.name ?? "")
        : d.kind === "supplier" || d.kind === "purchase"
        ? name(s.suppliers, d.supplierId)
        : d.kind === "advance" || d.kind === "payrollAdj"
          ? name(s.employees, d.employeeId)
          : d.kind === "salary"
            ? d.allEmployees
              ? tm("allEmployees")
              : name(s.employees, d.employeeId)
            : d.kind === "expense"
              ? d.category
              : d.kind.startsWith("custody") || d.kind === "drawing"
                ? d.person
                : d.kind === "obligationPay"
                  ? name(s.fixedObligations, d.obligationId)
                  : d.kind === "obligationAdd"
                    ? d.oblName
                    : d.kind === "asset"
                      ? d.assetName
                      : d.kind === "otherIncome"
                        ? t(oiLabel(d.oiKind))
                        : name(s.customers, d.customerId);
    const money = d.kind === "purchase" ? purchaseTotal(d) : d.kind === "supplierAdd" ? 0 : d.amount;
    return (
      <div data-money-card={card.undone ? "undone" : card.status} className="flex flex-wrap items-center gap-2">
        {card.status === "done" && !card.undone ? <Check className="h-4 w-4 text-emerald-600" /> : <X className="h-4 w-4 text-muted-foreground" />}
        <span className={card.status === "cancelled" || card.undone ? "text-muted-foreground line-through" : ""}>
          {tm(`k_${d.kind}`)} — {who}
          {money > 0 && ` — ${fmtMoney(money)}`}
        </span>
        <span className="ms-auto text-xs text-muted-foreground">{tm(card.undone ? "undone" : card.status === "done" ? "done" : "cancelled")}</span>
        {card.status === "done" && !card.undone && card.print && (
          <span className="flex gap-1">
            <Button size="sm" variant="outline" className="h-7 px-2" data-money-print={card.print.doc} onClick={() => onPrint(card.print!)}>
              <Printer className="h-3.5 w-3.5 me-1" />
              {tm("print")}
            </Button>
            <ShareButton s={s} doc={card.print} tm={tm} />
          </span>
        )}
      </div>
    );
  }

  const changeKind = (kind: MoneyKind) => {
    const b = blankDraft(kind, s);
    onChange({ ...b, amount: d.amount, date: d.date, accountId: d.accountId, note: d.note, customerId: d.customerId, employeeId: d.employeeId, person: d.person, supplierId: d.supplierId });
  };
  const ordersFor = (customerId: string | null) =>
    d.kind === "collect" && customerId
      ? owingOrders(s, customerId)
      : d.kind === "stage"
        ? stageOrders(s, customerId, d.stage)
        : d.kind === "materials" || d.kind === "issue"
          ? materialOrders(s, customerId)
          : [];
  const pickCustomer = (customerId: string) => {
    const first = ordersFor(customerId)[0]?.id ?? null;
    // A customer with a job or quotation pays on it; an advance only when there is none (0074).
    set({ customerId, orderId: first, ambiguous: undefined, ...(d.kind === "collect" && first ? { prepay: false } : {}) });
  };
  const jobs = s.orders.filter((o) => ["approved", "in_production", "ready_for_installation", "installing"].includes(o.status));
  const amb = d.ambiguous ?? [];
  const ambList = <T extends { id: string; name: string }>(list: T[]) => (amb.length ? list.filter((x) => amb.includes(x.id)) : list);
  const accounts = s.accounts.filter((a) => a.active && a.kind !== "custody");
  const newName = wantsSupplier(d) ? (supplierFor(d, s).sup?.name ?? "") : "";
  const alloc = d.kind === "supplier" && d.supplierId && !d.prepay ? allocate(s, d.supplierId, d.amount) : null;
  const owed = d.kind === "supplier" && d.supplierId ? supplierOwed(s, d.supplierId) : 0;
  const order = s.orders.find((o) => o.id === d.orderId);
  const needsCustomer = d.kind === "collect" || d.kind === "stage" || d.kind === "materials" || d.kind === "issue";
  const showAmount = !["stage", "materials", "issue", "salary", "purchase"].includes(d.kind);
  const showAccount = d.kind === "asset" ? d.assetPay === "account" : !NO_ACCOUNT_KINDS.includes(d.kind) || d.kind === "obligationAdd";
  const custodyAcct = d.person ? custodyAccountOf(s, d.person) : null;
  const people = custodyPeople(s);
  const setLine = (i: number, patch: Partial<Line>) => set({ lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });

  const confirm = async () => {
    if (problems.length) return;
    setSaving(true);
    try {
      await onConfirm(d);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const buttons = (label: MoneyTKey) => (
    <div className="flex justify-end gap-2 pt-1">
      <Button variant="outline" size="sm" onClick={onCancel} disabled={locked}>
        {tm("cancel")}
      </Button>
      <Button size="sm" data-confirm onClick={() => confirm()} disabled={locked || problems.length > 0}>
        {saving ? <Loader2 className="h-4 w-4 me-1 animate-spin" /> : <Check className="h-4 w-4 me-1" />}
        {saving ? tm("saving") : tm(label)}
      </Button>
    </div>
  );
  const problemList = problems.length > 0 && (
    <ul data-problems className={`space-y-0.5 ${warnCls}`}>
      {problems.map((p) => (
        <li key={p}>• {tm(`p_${p}`)}</li>
      ))}
    </ul>
  );

  if (d.kind === "supplierAdd" && d.sup)
    return (
      <div data-money-card="open" data-kind={d.kind} className="space-y-2.5 whitespace-normal">
        <SupplierFieldsForm d={d} sup={d.sup} s={s} tm={tm} locked={locked} set={set} onSame={onSame} />
        {problemList}
        {buttons("sup_confirm")}
      </div>
    );

  return (
    <div data-money-card="open" data-kind={d.kind} className="space-y-2.5 whitespace-normal">
      <Field label={tm("kind")}>
        <select data-f="kind" className={fieldCls} value={d.kind} disabled={locked} onChange={(e) => changeKind(e.target.value as MoneyKind)}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {tm(`k_${k}`)}
            </option>
          ))}
        </select>
      </Field>

      {amb.length > 0 && <p className={warnCls}>{tm("ambiguous")}</p>}

      {needsCustomer && (
        <Field label={tm("customer")}>
          <CustomerPicker
            customers={amb.length ? s.customers.filter((c) => amb.includes(c.id)) : s.customers}
            value={d.customerId ?? ""}
            onChange={pickCustomer}
            placeholder={tm("choose")}
            searchLabel={tm("customer")}
            emptyLabel="—"
            className="h-9"
          />
        </Field>
      )}

      {d.kind === "stage" && (
        <Field label={tm("stage")}>
          <select
            data-f="stage"
            className={fieldCls}
            value={d.stage}
            disabled={locked}
            onChange={(e) => {
              const stage = e.target.value as MoneyDraft["stage"];
              set({ stage, orderId: stageOrders(s, d.customerId, stage)[0]?.id ?? null });
            }}
          >
            <option value="in_production">{tm("st_in_production")}</option>
            <option value="ready_for_installation">{tm("st_ready_for_installation")}</option>
            <option value="completed">{tm("st_completed")}</option>
          </select>
        </Field>
      )}

      {needsCustomer &&
        d.customerId &&
        (ordersFor(d.customerId).length || d.kind === "collect" ? (
          <Field label={tm("order")}>
            <select
              data-f="order"
              className={fieldCls}
              value={d.kind === "collect" && d.prepay ? PREPAY : (d.orderId ?? "")}
              disabled={locked}
              onChange={(e) =>
                e.target.value === PREPAY ? set({ prepay: true, orderId: null }) : set({ orderId: e.target.value || null, prepay: false })
              }
            >
              {!d.orderId && !(d.kind === "collect" && d.prepay) && <option value="">{tm("choose")}</option>}
              {/* Money before there is a job (0072). */}
              {d.kind === "collect" && !ordersFor(d.customerId).length && <option value={PREPAY}>{tm("prepayOption")}</option>}
              {ordersFor(d.customerId).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.number}
                  {d.kind === "collect" && o.status === "quotation" ? ` (${tm("quotationTag")})` : ""}
                  {d.kind === "collect" || (d.kind === "stage" && d.stage === "completed")
                    ? ` — ${tm("outstanding")} ${fmtMoney(o.total - o.paid)}`
                    : ` — ${fmtDate(o.date)}`}
                  {d.kind === "stage" && d.stage === "in_production" && needsDrawingsConfirmed(o) ? ` ⚠ ${tm("drawingsPending")}` : ""}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <p className={warnCls}>{tm(d.kind === "stage" ? "noStageOrders" : "noMaterialOrders")}</p>
        ))}

      {d.kind === "stage" && d.stage === "in_production" && d.orderId && s.materialReservations.some((r) => r.orderId === d.orderId && r.reserved > 0) && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-f="issueNow" checked={d.issueNow} disabled={locked} onChange={(e) => set({ issueNow: e.target.checked })} />
          {tm("issueNow")}
        </label>
      )}

      {d.kind === "issue" && d.orderId && !d.lines.length && (
        <div className="rounded-md bg-muted/60 p-2 text-xs" data-issue-list>
          {s.materialReservations
            .filter((r) => r.orderId === d.orderId)
            .map((r) => (
              <div key={r.id} className="flex justify-between gap-2">
                <span>{s.inventory.find((i) => i.id === r.itemId)?.name ?? "—"}</span>
                <span dir="ltr">
                  {r.reserved}
                  {r.requested > r.reserved ? ` (${tm("short")} ${Math.round((r.requested - r.reserved) * 1000) / 1000})` : ""}
                </span>
              </div>
            ))}
        </div>
      )}

      {d.kind === "stage" && d.stage === "completed" && order && (
        <p className="text-xs text-muted-foreground" data-completed-owes>
          {tm("completedHint")}
          {order.total - order.paid > 0.005 ? ` ${tm("outstanding")}: ${fmtMoney(order.total - order.paid)}` : ""}
        </p>
      )}

      {d.kind === "drawing" && (
        <Field label={tm("partner")}>
          <PartnerField value={d.person} onChange={(person) => set({ person, ambiguous: undefined })} disabled={locked} choose={tm("choose")} className={fieldCls} />
          <span className="block text-xs text-muted-foreground">{tm("drawHint")}</span>
        </Field>
      )}

      {d.kind === "otherIncome" && (
        <>
          <Field label={t("otherIncomeKind")}>
            <select data-f="oiKind" className={fieldCls} value={d.oiKind} disabled={locked} onChange={(e) => set({ oiKind: e.target.value as MoneyDraft["oiKind"] })}>
              {OI_KINDS.map((k) => (
                <option key={k.kind} value={k.kind}>
                  {t(k.label)}
                </option>
              ))}
            </select>
          </Field>
          {d.oiKind === "scrap" && (
            <div className="grid grid-cols-2 gap-2">
              <Field label={t("oiTons")}>
                <input
                  data-f="tons"
                  type="number"
                  min={0}
                  step="0.001"
                  className={fieldCls}
                  value={d.tons || ""}
                  disabled={locked}
                  onChange={(e) => {
                    const tons = Math.max(0, Number(e.target.value) || 0);
                    set({ tons, ...(tons > 0 && d.pricePerTon > 0 ? { amount: Math.round(tons * d.pricePerTon * 100) / 100 } : {}) });
                  }}
                />
              </Field>
              <Field label={t("oiPricePerTon")}>
                <input
                  data-f="pricePerTon"
                  type="number"
                  min={0}
                  className={fieldCls}
                  value={d.pricePerTon || ""}
                  disabled={locked}
                  onChange={(e) => {
                    const pricePerTon = Math.max(0, Number(e.target.value) || 0);
                    set({ pricePerTon, ...(d.tons > 0 && pricePerTon > 0 ? { amount: Math.round(d.tons * pricePerTon * 100) / 100 } : {}) });
                  }}
                />
              </Field>
            </div>
          )}
          {d.oiKind === "for_others" && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Field label={t("oiArea")}>
                  <input data-f="area" type="number" min={0} step="0.001" className={fieldCls} value={d.area || ""} disabled={locked} onChange={(e) => set({ area: Math.max(0, Number(e.target.value) || 0) })} />
                </Field>
                <Field label={t("oiWindows")}>
                  <input data-f="windows" type="number" min={0} step="1" className={fieldCls} value={d.windows || ""} disabled={locked} onChange={(e) => set({ windows: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
                </Field>
              </div>
              <Field label={t("oiMadeOn")}>
                <input data-f="madeOn" type="date" max={todayISO()} className={fieldCls} value={d.madeOn} disabled={locked} onChange={(e) => set({ madeOn: e.target.value })} />
              </Field>
              <p className="text-xs text-muted-foreground">{t("oiForOthersHint")}</p>
            </>
          )}
          <p className="text-xs text-muted-foreground" data-oi-hint>
            {tm("oiHint")}
          </p>
        </>
      )}

      {d.kind === "asset" && (
        <>
          <Field label={tm("assetName")}>
            <input data-f="assetName" className={fieldCls} dir="auto" value={d.assetName} disabled={locked} onChange={(e) => set({ assetName: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={tm("assetCategory")}>
              <select data-f="assetCategory" className={fieldCls} value={d.assetCategory} disabled={locked} onChange={(e) => set({ assetCategory: e.target.value as AssetCategory })}>
                {(["machines", "vehicles", "tools", "furniture"] as AssetCategory[]).map((c) => (
                  <option key={c} value={c}>
                    {t(`assetCat_${c}` as TKey)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={tm("assetPay")}>
              <select data-f="assetPay" className={fieldCls} value={d.assetPay} disabled={locked} onChange={(e) => set({ assetPay: e.target.value as MoneyDraft["assetPay"] })}>
                <option value="account">{t("fundAccount")}</option>
                <option value="supplier">{t("fundSupplier")}</option>
                <option value="installment">{t("fundInstallment")}</option>
              </select>
            </Field>
          </div>
          <p className="text-xs text-muted-foreground" data-asset-hint>
            {fill(tm("assetHint"), { months: DEFAULT_LIFE_MONTHS[d.assetCategory], monthly: fmtMoney(d.amount / DEFAULT_LIFE_MONTHS[d.assetCategory]) })}
          </p>
          {d.assetPay === "installment" && (
            <p className={warnCls} data-asset-installment>
              {tm("assetInstallmentHint")}{" "}
              <Link to="/assets" className="underline">
                {t("assets")}
              </Link>
            </p>
          )}
        </>
      )}

      {(d.kind === "supplier" || d.kind === "purchase" || (d.kind === "asset" && d.assetPay === "supplier")) && (
        <>
          <Field label={tm("supplier")}>
            <select
              data-f="supplier"
              className={fieldCls}
              value={d.supplierId ?? ""}
              disabled={locked}
              onChange={(e) => (e.target.value === NEW_SUPPLIER ? onNewSupplier() : set({ supplierId: e.target.value || null, ambiguous: undefined }))}
            >
              {!d.supplierId && <option value="">{tm("choose")}</option>}
              {ambList(s.suppliers).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
              <option value={NEW_SUPPLIER}>＋ {tm("sup_add")}</option>
            </select>
          </Field>
          {!d.supplierId && (
            <Button type="button" size="sm" variant="outline" className="h-auto whitespace-normal py-1.5 text-start" data-new-supplier disabled={locked} onClick={onNewSupplier}>
              <Plus className="h-4 w-4 me-1 shrink-0" /> {newName ? fill(tm("sup_addNamed"), { name: newName }) : tm("sup_add")}
            </Button>
          )}
        </>
      )}
      {d.kind === "supplier" && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-f="prepay" checked={!!d.prepay} disabled={locked} onChange={(e) => set({ prepay: e.target.checked })} />
          {tm("prepaySupplier")}
        </label>
      )}

      {(d.kind === "advance" || d.kind === "payrollAdj" || d.kind === "salary") && (
        <Field label={tm("employee")}>
          <select
            data-f="employee"
            className={fieldCls}
            value={d.kind === "salary" && d.allEmployees ? "__all__" : (d.employeeId ?? "")}
            disabled={locked}
            onChange={(e) => (e.target.value === "__all__" ? set({ allEmployees: true, employeeId: null, ambiguous: undefined }) : set({ employeeId: e.target.value || null, allEmployees: false, ambiguous: undefined }))}
          >
            {!d.employeeId && !(d.kind === "salary" && d.allEmployees) && <option value="">{tm("choose")}</option>}
            {d.kind === "salary" && <option value="__all__">{tm("allEmployees")}</option>}
            {ambList(s.employees.filter((x) => x.active)).map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Field>
      )}

      {d.kind === "payrollAdj" && (
        <Field label={tm("adj")}>
          <select data-f="adj" className={fieldCls} value={d.adj} disabled={locked} onChange={(e) => set({ adj: e.target.value as MoneyDraft["adj"] })}>
            <option value="bonus">{tm("adj_bonus")}</option>
            <option value="deduction">{tm("adj_deduction")}</option>
          </select>
        </Field>
      )}

      {(d.kind === "salary" || d.kind === "payrollAdj" || d.kind === "obligationPay") && (
        <Field label={tm("month")}>
          <input data-f="month" type="month" className={fieldCls} value={d.month} disabled={locked} onChange={(e) => set({ month: e.target.value || d.month })} />
        </Field>
      )}

      {d.kind === "salary" && (d.allEmployees || d.employeeId) && <SalaryList s={s} d={d} tm={tm} />}

      {d.kind === "obligationPay" && (
        <Field label={tm("obligation")}>
          <select
            data-f="obligation"
            className={fieldCls}
            value={d.obligationId ?? ""}
            disabled={locked}
            onChange={(e) => {
              const o = s.fixedObligations.find((x) => x.id === e.target.value);
              const left = o ? (dueRows(s, d.month).find((r) => r.obligation.id === o.id)?.left ?? o.amount) : 0;
              set({ obligationId: o?.id ?? null, amount: left, accountId: d.accountId ?? o?.accountId ?? null, ambiguous: undefined });
            }}
          >
            {!d.obligationId && <option value="">{tm("choose")}</option>}
            {ambList(s.fixedObligations.filter((o) => o.active)).map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} — {fmtMoney(o.amount)}
              </option>
            ))}
          </select>
        </Field>
      )}

      {d.kind === "obligationAdd" && (
        <>
          <Field label={tm("o_name")}>
            <input data-f="oblName" className={fieldCls} dir="auto" value={d.oblName} disabled={locked} onChange={(e) => set({ oblName: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={tm("o_kind")}>
              <select data-f="oblKind" className={fieldCls} value={d.oblKind} disabled={locked} onChange={(e) => set({ oblKind: e.target.value as MoneyDraft["oblKind"] })}>
                {(["rent", "installment", "subscription", "other"] as const).map((k) => (
                  <option key={k} value={k}>
                    {tm(`ok_${k}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={tm("o_dueDay")}>
              <input data-f="dueDay" type="number" min={1} max={31} className={fieldCls} value={d.dueDay} disabled={locked} onChange={(e) => set({ dueDay: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} />
            </Field>
            <Field label={tm("o_start")}>
              <input data-f="start" type="month" className={fieldCls} value={d.month} disabled={locked} onChange={(e) => set({ month: e.target.value || d.month })} />
            </Field>
            <Field label={tm("o_end")}>
              <input data-f="end" type="month" className={fieldCls} value={d.endMonth ?? ""} disabled={locked} onChange={(e) => set({ endMonth: e.target.value || null })} />
            </Field>
          </div>
        </>
      )}

      {d.kind.startsWith("custody") && (
        <Field label={tm("person")}>
          <input data-f="person" className={fieldCls} dir="auto" list="custody-people" value={d.person} disabled={locked} onChange={(e) => set({ person: e.target.value, ambiguous: undefined })} />
          <datalist id="custody-people">
            {people.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          {d.person && d.kind !== "custodyOut" && custodyAcct && (
            <span className="text-xs text-muted-foreground">
              {tm("custodyHas")} {fmtMoney(custodyBalance(s, custodyAcct.id))}
            </span>
          )}
          {d.person && d.kind === "custodyOut" && !custodyAcct && <span className="text-xs text-muted-foreground">{tm("custodyNew")}</span>}
        </Field>
      )}

      {(d.kind === "expense" || d.kind === "custodySpend") && (
        <div className="grid grid-cols-2 gap-2">
          <Field label={tm("category")}>
            <select data-f="category" className={fieldCls} value={d.category} disabled={locked} onChange={(e) => set({ category: e.target.value })}>
              {s.expenseCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Field>
          <Field label={tm("job")}>
            <select data-f="job" className={fieldCls} value={d.orderId ?? ""} disabled={locked} onChange={(e) => set({ orderId: e.target.value || null })}>
              <option value="">{tm("noJob")}</option>
              {jobs.map((o) => (
                <option key={o.id} value={o.id}>
                  {orderLabel(s, o)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}

      {d.kind === "purchase" && (
        <div className="space-y-2" data-purchase-job>
          <Field label={tm("job")}>
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <CustomerPicker
                  customers={s.customers}
                  value={d.customerId ?? ""}
                  onChange={(customerId) =>
                    set({
                      customerId,
                      orderId: jobsOf(s, customerId)[0]?.id ?? null,
                      // A job's bill never enters stock.
                      lines: d.lines.map((l) => ({ ...l, mode: "none" as const, itemId: null, text: l.text || (s.inventory.find((i) => i.id === l.itemId)?.name ?? "") })),
                    })
                  }
                  placeholder={tm("noJobBill")}
                  searchLabel={tm("customer")}
                  emptyLabel="—"
                  className="h-9"
                />
              </div>
              {d.customerId && (
                <button type="button" data-f="clearJob" className="text-xs text-muted-foreground underline" disabled={locked} onClick={() => set({ customerId: null, orderId: null })}>
                  {tm("clearJob")}
                </button>
              )}
            </div>
          </Field>
          {d.customerId &&
            (jobsOf(s, d.customerId).length ? (
              <select data-f="job" className={fieldCls} value={d.orderId ?? ""} disabled={locked} onChange={(e) => set({ orderId: e.target.value || null })}>
                {!d.orderId && <option value="">{tm("choose")}</option>}
                {jobsOf(s, d.customerId).map((o) => (
                  <option key={o.id} value={o.id}>
                    {orderLabel(s, o)}
                  </option>
                ))}
              </select>
            ) : (
              <p className={warnCls}>{tm("noMaterialOrders")}</p>
            ))}
        </div>
      )}

      {(d.kind === "purchase" || d.kind === "materials" || (d.kind === "issue" && d.lines.length > 0)) && <LinesEditor s={s} d={d} tm={tm} locked={locked} setLine={setLine} set={set} />}

      {d.kind === "purchase" && hasPhoto && <p className="text-xs text-muted-foreground">📷 {tm("photoAttached")}</p>}

      {(showAmount || d.kind === "purchase") && (
        <div className="grid grid-cols-2 gap-2">
          {showAmount ? (
            <Field label={tm("amount")}>
              <input data-f="amount" type="text" inputMode="decimal" dir="ltr" className={fieldCls} value={d.amount ? String(d.amount) : ""} disabled={locked} onChange={(e) => set({ amount: numIn(e.target.value) })} />
            </Field>
          ) : (
            <Field label={tm("paidNow")}>
              <input data-f="paidNow" type="text" inputMode="decimal" dir="ltr" className={fieldCls} value={d.paidNow ? String(d.paidNow) : ""} disabled={locked} onChange={(e) => set({ paidNow: numIn(e.target.value) })} />
            </Field>
          )}
          <Field label={tm("date")}>
            <input data-f="date" type="date" className={fieldCls} value={d.date} disabled={locked} onChange={(e) => set({ date: e.target.value })} />
          </Field>
        </div>
      )}
      {(d.kind === "salary" || d.kind === "issue") && (
        <Field label={tm("date")}>
          <input data-f="date" type="date" className={fieldCls} value={d.date} disabled={locked} onChange={(e) => set({ date: e.target.value })} />
        </Field>
      )}

      {d.kind === "advance" && (
        <div className="grid grid-cols-2 gap-2">
          <Field label={tm("months")}>
            <input data-f="months" type="number" min={1} className={fieldCls} value={d.months || ""} disabled={locked} onChange={(e) => set({ months: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
          </Field>
          <Field label={tm("installment")}>
            <div className="flex h-9 items-center text-sm font-semibold">
              {fmtMoney(advanceInstallment(d))} <span className="ms-1 text-xs font-normal text-muted-foreground">({tm("startMonth")} {nextMonth()})</span>
            </div>
          </Field>
        </div>
      )}

      {d.kind === "collect" && order && (
        <p className="text-xs text-muted-foreground">
          {tm("outstanding")}: {fmtMoney(order.total - order.paid)}
        </p>
      )}

      {alloc && alloc.parts.length > 0 && (
        <div className="rounded-md bg-muted/60 p-2 text-xs">
          <div className="mb-1 text-muted-foreground">
            {tm("supplierOwed")}: {fmtMoney(owed)}. {tm("allocation")}
          </div>
          {alloc.parts.map((p) => (
            <div key={p.purchaseId} className="flex justify-between">
              <span>{fill(tm("invoice"), { date: fmtDate(p.date) })}</span>
              <span dir="ltr">{fmtMoney(p.amount)}</span>
            </div>
          ))}
        </div>
      )}

      {showAccount && (d.kind !== "purchase" || d.paidNow > 0) && (
        <Field label={tm(d.kind === "custodyOut" ? "fromAccount" : d.kind === "custodyBack" ? "toAccount" : d.kind === "obligationAdd" ? "o_account" : "account")}>
          <select data-f="account" className={fieldCls} value={d.accountId ?? ""} disabled={locked} onChange={(e) => set({ accountId: e.target.value || null })}>
            {(!d.accountId || d.kind === "obligationAdd") && <option value="">{d.kind === "obligationAdd" ? "—" : tm("choose")}</option>}
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
      )}

      {!["stage", "issue", "salary"].includes(d.kind) && (
        <Field label={tm("note")}>
          <input data-f="note" className={fieldCls} dir="auto" value={d.note} disabled={locked} onChange={(e) => set({ note: e.target.value })} />
        </Field>
      )}

      {before && (
        <p data-saved-before className={warnCls}>
          {fill(tm("savedBefore"), { date: fmtDate(before) })}
        </p>
      )}

      {problemList}
      {buttons("confirm")}
    </div>
  );
}

/** A new supplier: what will be saved, and whoever we already have like him. */
function SupplierFieldsForm({
  d,
  sup,
  s,
  tm,
  locked,
  set,
  onSame,
}: {
  d: MoneyDraft;
  sup: NewSupplier;
  s: AppState;
  tm: (k: MoneyTKey) => string;
  locked: boolean;
  set: (patch: Partial<MoneyDraft>) => void;
  onSame: (who: string) => void;
}) {
  const put = (patch: Partial<NewSupplier>) => set({ sup: { ...sup, ...patch } });
  const like = useMemo(() => similarSuppliers(d, s), [d, s]);
  // Shown when they were said, and kept while they are being retyped.
  const [seen, setSeen] = useState({ address: false, note: false });
  if ((sup.address && !seen.address) || (d.note && !seen.note)) setSeen({ address: seen.address || !!sup.address, note: seen.note || !!d.note });
  return (
    <>
      <Field label={tm("sup_name")}>
        <input data-f="supName" className={fieldCls} dir="auto" value={sup.name} disabled={locked} onChange={(e) => put({ name: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={tm("sup_phone")}>
          <input data-f="supPhone" type="text" inputMode="tel" dir="ltr" className={fieldCls} value={sup.phone} disabled={locked} onChange={(e) => put({ phone: latinDigits(e.target.value), phoneLost: undefined })} />
        </Field>
        <Field label={tm("sup_kind")}>
          <select data-f="supKind" className={fieldCls} value={sup.kind} disabled={locked} onChange={(e) => put({ kind: e.target.value as NewSupplier["kind"] })}>
            <option value="materials">{tm("sup_materials")}</option>
            <option value="service">{tm("sup_service")}</option>
          </select>
        </Field>
      </div>
      {sup.phoneLost && !sup.phone && <p className={warnCls}>{tm("sup_phoneLost")}</p>}
      {(sup.address || seen.address) && (
        <Field label={tm("sup_address")}>
          <input data-f="supAddress" className={fieldCls} dir="auto" value={sup.address} disabled={locked} onChange={(e) => put({ address: e.target.value })} />
        </Field>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field label={tm("sup_opening")}>
          <input data-f="supOpening" type="text" inputMode="decimal" dir="ltr" className={fieldCls} value={d.amount ? String(d.amount) : ""} placeholder="0" disabled={locked} onChange={(e) => set({ amount: numIn(e.target.value) })} />
        </Field>
        {d.amount > 0 && (
          <Field label={tm("sup_openingDate")}>
            <input data-f="date" type="date" max={todayISO()} className={fieldCls} value={d.date} disabled={locked} onChange={(e) => set({ date: e.target.value || d.date })} />
          </Field>
        )}
      </div>
      {sup.owesUs && <p className={warnCls}>{tm("sup_owesUs")}</p>}
      {(d.note || seen.note) && (
        <Field label={tm("note")}>
          <input data-f="note" className={fieldCls} dir="auto" value={d.note} disabled={locked} onChange={(e) => set({ note: e.target.value })} />
        </Field>
      )}
      {like.length > 0 && (
        <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm dark:border-amber-800 dark:bg-amber-950/40" data-similar>
          <p>{tm(like[0].byPhone ? "sup_similarPhone" : "sup_similar")}</p>
          {like.map((x) => (
            <Button key={x.id} type="button" size="sm" variant="outline" className="h-auto w-full justify-start whitespace-normal py-1.5 text-start" data-same={x.id} disabled={locked} onClick={() => onSame(x.id)}>
              {[fill(tm("sup_isHim"), { name: x.name }), x.phone, x.owed > 0 ? fill(tm("sup_owed"), { amount: fmtMoney(x.owed) }) : ""].filter(Boolean).join(" · ")}
            </Button>
          ))}
          <Button type="button" size="sm" variant="outline" className="h-auto w-full justify-start py-1.5" data-same="new" disabled={locked} onClick={() => onSame("new")}>
            {tm("sup_isNew")}
          </Button>
        </div>
      )}
    </>
  );
}

function SalaryList({ s, d, tm }: { s: AppState; d: MoneyDraft; tm: (k: MoneyTKey) => string }) {
  const rows = salaryRows(s, d);
  if (!rows.length) return null;
  return (
    <div className="rounded-md bg-muted/60 p-2 text-xs" data-salary-list>
      {rows.map((r) => (
        <div key={r.employeeId} className="flex justify-between gap-2">
          <span>
            {r.name}
            {r.fromBase && <span className="text-muted-foreground"> ({tm("fromBase")})</span>}
            {r.advanceDeduction > 0 && (
              <span className="text-muted-foreground">
                {" "}
                − {tm("advShort")} {fmtMoney(r.advanceDeduction)}
              </span>
            )}
          </span>
          <span dir="ltr">{fmtMoney(r.net)}</span>
        </div>
      ))}
      <div className="mt-1 flex justify-between border-t border-border pt-1 font-semibold">
        <span>{tm("total")}</span>
        <span dir="ltr">{fmtMoney(rows.reduce((a, r) => a + r.net, 0))}</span>
      </div>
    </div>
  );
}

function LinesEditor({
  s,
  d,
  tm,
  locked,
  setLine,
  set,
}: {
  s: AppState;
  d: MoneyDraft;
  tm: (k: MoneyTKey) => string;
  locked: boolean;
  setLine: (i: number, patch: Partial<Line>) => void;
  set: (patch: Partial<MoneyDraft>) => void;
}) {
  const purchase = d.kind === "purchase";
  const issue = d.kind === "issue";
  // A bill on a customer's job: free-text lines only, nothing goes to stock.
  const jobBill = purchase && !!d.customerId;
  const plan = purchase ? [] : materialsPlan(s, d);
  const iplan = issue ? issuePlan(s, d) : [];
  const items = [...s.inventory].sort((a, b) => a.name.localeCompare(b.name));
  // Materials for a job: its quotation's profiles (and general items) first (0042).
  const profiles = purchase ? new Set<string>() : jobProfiles(s.orders.find((o) => o.id === d.orderId));
  const split = forJob(s.inventory, profiles);
  const label = (it: (typeof items)[number]) => (purchase ? it.name : itemLabel(it, tm("generalShort")));
  return (
    <div className="space-y-2" data-lines>
      <div className="text-xs text-muted-foreground">{tm(purchase ? "invoiceLines" : "materialLines")}</div>
      {d.lines.map((l, i) => (
        <div key={i} className="space-y-1 rounded-md border border-border p-2" data-line={i}>
          {l.text && (
            <div className="text-xs text-muted-foreground" dir="auto">
              {l.text}
            </div>
          )}
          {jobBill && (
            <select
              data-f="jobItem"
              className={fieldCls}
              value={l.mode === "item" ? (l.itemId ?? "") : ""}
              disabled={locked}
              onChange={(e) => {
                const j = s.jobItems.find((x) => x.id === e.target.value);
                setLine(i, j ? { mode: "item", itemId: j.id, text: j.name, price: l.price || j.purchasePrice } : { mode: "none", itemId: null });
              }}
            >
              <option value="">{tm("freeLine")}</option>
              {s.jobItems.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.name}
                </option>
              ))}
            </select>
          )}
          {jobBill && l.mode === "item" && <div className="text-xs text-muted-foreground">{tm("perM2Hint")}</div>}
          {!jobBill && (
          <select
            data-f="lineItem"
            className={fieldCls}
            value={l.mode === "item" ? (l.itemId ?? "") : `__${l.mode}__`}
            disabled={locked}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "__new__" || v === "__none__") setLine(i, { mode: v === "__new__" ? "new" : "none", itemId: null });
              else setLine(i, { mode: "item", itemId: v || null });
            }}
          >
            <option value="">{tm("chooseItem")}</option>
            {purchase && <option value="__new__">{tm("newItem")}</option>}
            {purchase && <option value="__none__">{tm("notStock")}</option>}
            {purchase
              ? items.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.name}
                  </option>
                ))
              : split.mine.map((it) => (
                  <option key={it.id} value={it.id}>
                    {label(it)}
                  </option>
                ))}
            {!purchase && split.others.length > 0 && (
              <optgroup label={tm("otherProfiles")}>
                {split.others.map((it) => (
                  <option key={it.id} value={it.id}>
                    {label(it)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          )}
          {(() => {
            const it = s.inventory.find((x) => x.id === l.itemId);
            if (!it) return null;
            // Bars: reserved whole; bought at length × price per metre.
            if (!purchase && it.unit === BAR && l.qty > 0 && !Number.isInteger(l.qty))
              return (
                <div className="text-xs text-muted-foreground" data-rounded={i}>
                  {fill(tm("roundedBars"), { n: wholeFor(it, l.qty) })}
                </div>
              );
            if (purchase && isBar(it))
              return (
                <div className="flex flex-wrap items-center gap-2 text-xs" data-ppm-line={i}>
                  <span className="text-muted-foreground">{tm("ppmLabel")}</span>
                  <input
                    data-f="ppm"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    className={`${fieldCls} h-7 w-24`}
                    value={l.price ? Math.round((l.price / barMetres(it)) * 100) / 100 : ""}
                    disabled={locked}
                    onChange={(e) => setLine(i, { price: Math.round(numIn(e.target.value) * barMetres(it) * 100) / 100 })}
                  />
                  <span className="text-muted-foreground">{fill(tm("perBar"), { len: barMetres(it), p: fmtMoney(l.price || 0) })}</span>
                </div>
              );
            return null;
          })()}
          {!purchase && l.itemId && otherProfile(s.inventory.find((it) => it.id === l.itemId), profiles) && (
            <div className="text-xs text-amber-700 dark:text-amber-400" data-profile-warn={i}>
              {fill(tm("profileMismatch"), { job: [...profiles].join(" / "), item: s.inventory.find((it) => it.id === l.itemId)?.profile ?? "" })}
            </div>
          )}
          {purchase && l.mode !== "item" && (
            <input data-f="lineText" className={fieldCls} dir="auto" placeholder={tm("itemName")} value={l.text} disabled={locked} onChange={(e) => setLine(i, { text: e.target.value })} />
          )}
          <div className="grid grid-cols-3 gap-2">
            <input data-f="qty" aria-label={tm("qty")} placeholder={tm("qty")} type="text" inputMode="decimal" dir="ltr" className={fieldCls} value={l.qty || ""} disabled={locked} onChange={(e) => setLine(i, { qty: numIn(e.target.value) })} />
            {purchase ? (
              <input data-f="price" aria-label={tm("price")} placeholder={tm("price")} type="text" inputMode="decimal" dir="ltr" className={fieldCls} value={l.price || ""} disabled={locked} onChange={(e) => setLine(i, { price: numIn(e.target.value) })} />
            ) : (
              <div className="flex items-center text-xs" data-plan={i}>
                {issue ? (
                  iplan[i]?.line.itemId ? (
                    <span className={iplan[i].short > 0 ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}>
                      {fill(tm("issueFree"), { free: iplan[i].free })}
                      {iplan[i].short > 0 ? ` · ${tm("short")} ${iplan[i].short}` : ""}
                    </span>
                  ) : (
                    "—"
                  )
                ) : plan[i]?.line.itemId ? (
                  <span className={plan[i].short > 0 ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}>
                    {fill(tm(plan[i].short > 0 ? "planShort" : "planOk"), { free: plan[i].free, reserve: plan[i].reserve, short: plan[i].short })}
                  </span>
                ) : (
                  "—"
                )}
              </div>
            )}
            <button type="button" className="text-xs text-muted-foreground underline" disabled={locked} onClick={() => set({ lines: d.lines.filter((_, j) => j !== i) })}>
              {tm("removeLine")}
            </button>
          </div>
        </div>
      ))}
      <button type="button" className="text-xs text-primary underline" disabled={locked} onClick={() => set({ lines: [...d.lines, { mode: jobBill ? "none" : "item", itemId: null, text: "", qty: 1, price: 0 }] })}>
        + {tm("addLine")}
      </button>
      {purchase && d.lines.length > 0 && (
        <div className="flex justify-between text-sm font-semibold" data-total>
          <span>{tm("total")}</span>
          <span dir="ltr">{fmtMoney(purchaseTotal(d))}</span>
        </div>
      )}
      {purchase && !d.lines.length && (
        <Field label={tm("invoiceTotal")}>
          <input data-f="amount" type="text" inputMode="decimal" dir="ltr" className={fieldCls} value={d.amount ? String(d.amount) : ""} disabled={locked} onChange={(e) => set({ amount: numIn(e.target.value) })} />
        </Field>
      )}
    </div>
  );
}

// ---------- answers ----------

function PositionCard({ p, tm }: { p: Position; tm: (k: MoneyTKey) => string }) {
  const show = (x: Section) => p.sections.includes(x);
  const all = p.sections.length >= 4;
  const row = (label: string, value: number, strong = false, key?: string) => (
    <div data-pos={key} className={`flex items-baseline justify-between gap-3 ${strong ? "font-bold" : ""}`}>
      <span>{label}</span>
      <span dir="ltr" className="whitespace-nowrap">
        {fmtMoney(value)}
      </span>
    </div>
  );
  const list = (items: { name: string; amount: number }[]) => (
    <div className="mt-1 space-y-0.5 ps-3 text-xs text-muted-foreground">
      {items.map((x, i) => (
        <div key={i} className="flex justify-between gap-3">
          <span className="truncate">{x.name}</span>
          <span dir="ltr">{fmtMoney(x.amount)}</span>
        </div>
      ))}
    </div>
  );
  const onlyLiq = p.sections.length === 1 && p.sections[0] === "liq";
  return (
    <div className="space-y-3 whitespace-normal">
      {!onlyLiq && <div className="font-semibold">{tm("posTitle")}</div>}
      {show("cash") && (
        <div>
          {row(tm("cash"), p.cash, true, "cash")}
          {list(p.accounts.map((a) => ({ name: a.custody ? `${a.name} (${tm("custodyTag")})` : a.name, amount: a.balance })))}
        </div>
      )}
      {show("recv") && (
        <div>
          {row(`${tm("recv")} · ${fill(tm("customersN"), { n: p.recvCount })}`, p.recv, true, "recv")}
          {list(p.recvTop)}
          {p.late30 > 0.005 ? (
            <div className="mt-2 rounded-md bg-destructive/10 p-2 text-destructive" data-pos-late>
              {row(`${tm("late30")} · ${fill(tm("customersN"), { n: p.late30Count })}`, p.late30, true, "late30")}
              <div className="mt-1 space-y-0.5 ps-3 text-xs">
                {p.lateTop.map((x, i) => (
                  <div key={i} className="flex justify-between gap-3">
                    <span className="truncate">
                      {x.name} · {fill(tm("lateDays"), { n: x.days })}
                    </span>
                    <span dir="ltr">{fmtMoney(x.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            p.recv > 0.005 && <p className="mt-1 text-xs text-success" data-pos-late="none">{tm("noLate30")}</p>
          )}
        </div>
      )}
      {show("pay") && (
        <div>
          {row(`${tm("pay")} · ${fill(tm("suppliersN"), { n: p.payCount })}`, p.pay, true, "pay")}
          {list(p.payTop)}
        </div>
      )}
      {show("adv") && row(tm("adv"), p.advances, false, "adv")}
      {all && row(tm("unpaidSalaries"), p.unpaidSalaries, false, "sal")}
      {all && <div className="border-t border-border pt-2">{row(tm("net"), p.cash + p.recv - p.pay - p.unpaidSalaries, true, "net")}</div>}
      {p.liq && (
        <div className={onlyLiq ? "" : "border-t border-border pt-2"}>
          <LiquidityCard liq={p.liq} tm={tm} compact />
        </div>
      )}
      {p.pendingRequests > 0 && <p className={warnCls}>{fill(tm("pendingReq"), { n: p.pendingRequests })}</p>}
      <p className="text-[11px] text-muted-foreground">
        {tm("localNote")} {fmtDate(p.at)}
      </p>
    </div>
  );
}

function CustodyCard({ snap, tm }: { snap: CustodySnap; tm: (k: MoneyTKey) => string }) {
  if (!snap.length) return <p>{tm("noCustodyYet")}</p>;
  return (
    <div className="space-y-3 whitespace-normal" data-custody-card>
      {snap.map((c) => (
        <div key={c.person}>
          <div className="flex justify-between font-semibold">
            <span>{fill(tm("custodyOf"), { name: c.person })}</span>
            <span dir="ltr">{fmtMoney(c.balance)}</span>
          </div>
          <div className="mt-1 space-y-0.5 ps-3 text-xs text-muted-foreground">
            {c.moves.map((m, i) => (
              <div key={i} className="flex justify-between gap-3">
                <span className="truncate">
                  {fmtDate(m.date)} · {m.label === "in" ? tm("custodyIn") : m.label === "back" ? tm("custodyReturned") : m.label}
                </span>
                <span dir="ltr" className={m.amount < 0 ? "" : "text-emerald-700 dark:text-emerald-400"}>
                  {m.amount > 0 ? "+" : ""}
                  {fmtMoney(m.amount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ProductionCard({ r, prev, tm }: { r: ProductionReport; prev: ProductionReport; tm: (k: MoneyTKey) => string }) {
  const t = useT();
  const diff = (a: number, b: number) => (b > 0 ? ` (${a >= b ? "+" : ""}${Math.round(((a - b) / b) * 100)}%)` : "");
  const row = (label: string, v: string, key: string) => (
    <div data-prod={key} className="flex justify-between gap-3">
      <span>{label}</span>
      <span dir="ltr">{v}</span>
    </div>
  );
  return (
    <div className="space-y-1.5 whitespace-normal" data-production-card>
      <div className="font-semibold">{fill(tm("prodTitle"), { month: r.month })}</div>
      {row(tm("prodArea"), `${r.area} m²${diff(r.area, prev.area)}`, "area")}
      {row(tm("prodWindows"), `${r.windows}${diff(r.windows, prev.windows)}`, "windows")}
      {row(tm("prodJobs"), String(r.jobs), "jobs")}
      {r.byType.length > 0 && (
        <div className="space-y-0.5 ps-3 text-xs text-muted-foreground">
          {r.byType.map((t) => (
            <div key={t.type} className="flex justify-between gap-3">
              <span>{t.type}</span>
              <span dir="ltr">
                {t.windows} · {t.area} m²
              </span>
            </div>
          ))}
        </div>
      )}
      {r.others.area > 0 && row(t("oiForOthers"), `${r.others.windows} · ${r.others.area} m²`, "others")}
      {row(tm("prodPerDay"), `${r.areaPerDay} m² / ${fill(tm("daysN"), { n: r.days })}`, "perDay")}
      {r.staffDays > 0 && row(r.fromAttendance ? tm("prodPerStaffAtt") : tm("prodPerStaff"), `${r.areaPerStaffDay} m²`, "perStaff")}
      <p className="pt-1 text-[11px] text-muted-foreground">
        {fill(tm("prodPrev"), { month: prev.month, area: prev.area, windows: prev.windows })}
        {r.untyped > 0 && ` ${fill(tm("prodUntyped"), { n: r.untyped })}`} {tm("prodNote")}
      </p>
    </div>
  );
}

function ShortagesCard({ s, tm }: { s: AppState; tm: (k: MoneyTKey) => string }) {
  const rows = shortages(s);
  const toBuy = rows.filter((r) => r.toBuy > 0);
  if (!toBuy.length) return <p data-shortages-empty>{tm("noShortages")}</p>;
  const groups = new Map<string, typeof toBuy>();
  for (const r of toBuy) {
    const k = r.supplierId ?? "";
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const custName = (orderId: string) => {
    const o = s.orders.find((x) => x.id === orderId);
    return o ? (s.customers.find((c) => c.id === o.customerId)?.name ?? o.number) : "—";
  };
  return (
    <div className="space-y-3 whitespace-normal" data-shortages>
      <div className="font-semibold">{tm("shortTitle")}</div>
      {[...groups.entries()].map(([sup, list]) => {
        const supName = s.suppliers.find((x) => x.id === sup)?.name ?? "";
        const txt = orderText(s, list, supName);
        return (
          <div key={sup} className="rounded-md border border-border p-2">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="font-medium">{supName || tm("noSupplier")}</span>
              <span className="flex gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2"
                  onClick={() => {
                    void navigator.clipboard?.writeText(txt).then(() => toast.success(tm("copied")));
                  }}
                >
                  <Copy className="h-3.5 w-3.5 me-1" /> {tm("copy")}
                </Button>
                <a className="inline-flex h-7 items-center rounded-md border border-border px-2 text-xs" href={`https://wa.me/?text=${encodeURIComponent(txt)}`} target="_blank" rel="noreferrer">
                  WhatsApp
                </a>
              </span>
            </div>
            {list.map((r) => (
              <div key={r.item.id} className="text-xs" data-short-item={r.item.name}>
                <div className="flex justify-between gap-2 font-semibold">
                  <span>{r.item.name}</span>
                  <span>{fmtQty(r.item, r.toBuy)}</span>
                </div>
                <div className="ps-3 text-muted-foreground">
                  {r.waiting.map((w) => `${custName(w.orderId)} (${w.short})`).join("، ")}
                  {r.belowMin > 0 && ` ${fill(tm("belowMin"), { n: r.belowMin })}`}
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function WaitingCard({ s, tm }: { s: AppState; tm: (k: MoneyTKey) => string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const list = waitingWithStock(s);
  if (!list.length) return <p data-waiting-empty>{tm("noWaiting")}</p>;
  const reserve = async (orderId: string, itemId: string, requested: number, id: string) => {
    setBusy(id);
    try {
      await reserveMaterial(orderId, itemId, requested);
      await refreshAll();
      toast.success(tm("done"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-2 whitespace-normal" data-waiting>
      <div className="font-semibold">{tm("waitTitle")}</div>
      {list.map(({ reservation: r, free }) => {
        const o = s.orders.find((x) => x.id === r.orderId);
        const item = s.inventory.find((i) => i.id === r.itemId);
        return (
          <div key={r.id} className="flex items-center justify-between gap-2 text-xs" data-wait={item?.name}>
            <span>
              {o ? orderLabel(s, o) : "—"} · {item?.name}: {tm("short")} {Math.round((r.requested - r.reserved) * 1000) / 1000}، {tm("freeNow")} {free}
            </span>
            <Button size="sm" variant="outline" className="h-7 px-2" disabled={busy === r.id} onClick={() => reserve(r.orderId, r.itemId, r.requested, r.id)}>
              {tm("reserveNow")}
            </Button>
          </div>
        );
      })}
    </div>
  );
}
