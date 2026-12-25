import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Bot, Camera, ClipboardList, ClipboardPaste, Ruler, FileText, FilePlus2, Loader2, RotateCcw, SendHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { useStore } from "@/lib/store";
import { useLang } from "@/lib/i18n";
import { QUOTE_T, type QuoteTKey } from "@/lib/i18n-quote";
import { quoteConfig } from "@/lib/quote";
import { confirmDialog } from "@/lib/confirm";
import {
  aiLists,
  canUseAi,
  findSerial,
  draftMissing,
  hasDigits,
  latinDigits,
  draftPriced,
  maskPhones,
  moneyOf,
  readQuoteLines,
  setHandoff,
  shrinkImage,
  MAX_BOT_IMAGES,
  clipboardImage,
  pastedImage,
  toDrafts,
  toHeader,
  type DraftHeader,
  type DraftLine,
} from "@/lib/quote-ai";
import {
  AI_ERR,
  AiCustomerBox,
  AiHeaderBox,
  AiLinesEditor,
  EMPTY_CUSTOMER,
  VoiceButton,
  customerChoice,
  customerFromChoice,
  type CustomerInput,
} from "@/components/QuoteAiImport";
import { Button } from "@/components/ui/button";
import { BOT_COLUMN, BOT_FRAME, BotEmpty, BotHelp, parseExamples } from "@/components/BotChrome";
import { salesSuggestions } from "@/lib/bot-suggestions";
import { fmtSeconds, type Voice } from "@/lib/voice";
import { ActionCard, AgendaCard, type ActionStatus } from "@/components/ArtBotSales";
import { agendaOf, parseSales, type ActionDraft, type SalesParsed } from "@/lib/sales-bot";
import { SALES_T } from "@/lib/i18n-sales";
import { localDay } from "@/lib/crm";
import type { Customer } from "@/lib/types";
import { OpeningResult, refLabel, type OpeningMsg } from "@/components/ArtBotMeasure";
import { MEASURE_T } from "@/lib/i18n-measure";
import { MAX_TRIALS, addTrial, computeOpening, imageSize, readOpening, trialThumb } from "@/lib/measure";
import { defaultListFor, listPricePerM2 } from "@/lib/quote";
import { applyOps, describeEdit, draftForAi, editWithNoDraft, opsFromAi, readAnswer, readEdit, sizeText, type Ask, type EditRead, type Hints } from "@/lib/quote-edit";
import { RETRYABLE, settle, useGather, withRetry } from "@/lib/bot-flow";

/**
 * Art Bot: a WhatsApp-like page where a quotation starts. The sales person
 * pastes the customer's message(s) or photographs the measurements sheet; each
 * one is read by the quote-from-text edge function and its lines are added to
 * one draft, reviewed under the chat. A message about the lines already there
 * («التاني مفصلي قلاب», «كله دبل ما عدا الأخير») changes them instead
 * (quote-edit: understood here; only an unclear one goes to the AI, with the
 * draft's lines and never the chat). "Make quotation" adds the customer if
 * new and opens the quotation editor with the lines in it (priced from the
 * price lists there; nothing is saved until "Save").
 *
 * The chat and the draft stay on this device only (localStorage, per user):
 * nothing of it is stored in the database. Photos are not kept.
 */
export const Route = createFileRoute("/art-bot")({
  // ?customer=<id>: opened from a customer's card, with that customer chosen.
  validateSearch: (s: Record<string, unknown>): { customer?: string } =>
    typeof s.customer === "string" && s.customer ? { customer: s.customer } : {},
  component: ArtBotPage,
});

type Msg = {
  id: string;
  from: "me" | "bot";
  text: string;
  error?: boolean;
  preview?: string;
  /** More pictures sent with it (one order on several pages). */
  previews?: string[];
  /** A follow-up to confirm (sales side). */
  action?: ActionDraft;
  status?: ActionStatus;
  title?: string;
  /** What is due, shown live from the data. */
  agenda?: "today" | "tomorrow";
  /** The answer to an opening photo. */
  opening?: OpeningMsg;
  /** A failed read that can be sent again (while its message is still kept in memory). */
  retry?: boolean;
  /** A question about a change to the draft: the message it is about, and the draft it was asked on. */
  ask?: { ask: Ask; text: string; hints: Hints; sig: string; done?: boolean };
};
type Pic = { data: string; mimeType: string; preview: string };
/** A photo to send; a sheet can carry up to MAX_BOT_IMAGES − 1 more pictures of the same order. */
type Shot = Pic & { mode: "sheet" | "opening"; more?: Pic[] };
/** One message as sent: typed text, a voice note, a measurements-sheet photo, or several of them at once. */
type Item = {
  body: string;
  clip?: Voice;
  shot?: Shot | null;
  voiceId: string;
  voiceLabel: string;
  /** The answer to a question about this message. */
  hints?: Hints;
  /** About the draft but not clear here: read by the AI with the draft's lines. */
  follow?: boolean;
};
type Saved = { msgs: Msg[]; drafts: DraftLine[]; cust: CustomerInput; header?: DraftHeader | null; batch?: string };

/** Lines offered as buttons in a question, at most (any line can be typed). */
const MAX_CHOICES = 8;
/** What a question about the draft was asked on: another draft since means asking again. */
const sigOf = (drafts: DraftLine[]) => drafts.map((d) => `${d.width}x${d.height} ${d.type}`).join("|");

const newId = () => Math.random().toString(36).slice(2);
const fill = (s: string, vars: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

function ArtBotPage() {
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const navigate = useNavigate();
  const { customer: fromCustomer } = Route.useSearch();
  const { profile } = useAuth();
  const company = useStore((s) => s.company);
  const customers = useStore((s) => s.customers);
  const activities = useStore((s) => s.activities);
  const dataLoaded = useStore((s) => s.dataLoaded);
  const cfg = useMemo(() => quoteConfig(company), [company]);

  const key = profile ? `artbot:v1:${profile.id}` : "";
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [drafts, setDrafts] = useState<DraftLine[]>([]);
  const [cust, setCust] = useState<CustomerInput>(EMPTY_CUSTOMER);
  const [header, setHeader] = useState<DraftHeader | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [text, setText] = useState("");
  const [image, setImage] = useState<Shot | null>(null);
  // Which kind of photo the camera button is about to take.
  const photoMode = useRef<"sheet" | "opening">("sheet");
  const [picking, setPicking] = useState(false);
  // This draft's session id for measuring trials (at most 5 per session).
  const [batch, setBatch] = useState("");
  const [busy, setBusy] = useState(false);
  const [making, setMaking] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** Failed reads, by their error message, for the "send again" button. */
  const failed = useRef(new Map<string, Item>());
  // What queued messages read: the latest, even between two messages of one run.
  const headerRef = useRef(header);
  headerRef.current = header;
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const msgsRef = useRef(msgs);
  msgsRef.current = msgs;
  const custRef = useRef(cust);
  custRef.current = cust;
  const textRef = useRef(text);
  textRef.current = text;
  const recording = useRef(false);
  const runner = useRef<(batch: Item[]) => Promise<void>>(async () => {});
  const gather = useGather<Item>((b) => runner.current(b), () => !!textRef.current.trim() || recording.current);

  // This device's saved chat + draft for this user.
  useEffect(() => {
    if (!key || loadedKey === key) return;
    try {
      const s = JSON.parse(localStorage.getItem(key) ?? "null") as Saved | null;
      setMsgs(s?.msgs ?? []);
      setDrafts(s?.drafts ?? []);
      setCust(fromCustomer ? { ...EMPTY_CUSTOMER, existingId: fromCustomer } : (s?.cust ?? EMPTY_CUSTOMER));
      setHeader(s?.header ?? null);
      setBatch(s?.batch ?? "");
    } catch {
      /* start empty */
    }
    if (fromCustomer) void navigate({ to: "/art-bot", search: {}, replace: true });
    setLoadedKey(key);
  }, [key, loadedKey]);
  useEffect(() => {
    if (!key || loadedKey !== key) return;
    const saved: Saved = { msgs: msgs.map(({ preview: _p, previews: _ps, ...m }) => m), drafts, cust, header, batch };
    try {
      localStorage.setItem(key, JSON.stringify(saved));
    } catch {
      /* storage full: keep going */
    }
  }, [key, loadedKey, msgs, drafts, cust, header, batch]);

  // Once a day, on the first visit: what is due (only when something is).
  const briefKey = profile ? `artbot:brief:${profile.id}` : "";
  useEffect(() => {
    if (!briefKey || !profile || loadedKey !== key || !dataLoaded) return;
    const today = localDay();
    if (localStorage.getItem(briefKey) === today) return;
    localStorage.setItem(briefKey, today);
    const a = agendaOf(customers, new Set(activities.map((x) => x.customerId)), profile.id, today, true);
    if (!a.due.length && !a.fresh.length) return;
    setMsgs((m) => [...m, { id: newId(), from: "bot", text: "", agenda: "today" }]);
    scrollDown();
  }, [briefKey, key, loadedKey, dataLoaded]);

  const scrollDown = () => setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }), 50);

  if (!canUseAi(profile)) {
    return (
      <div className="card-surface mx-4 mt-10 max-w-md sm:mx-auto p-6 text-center text-muted-foreground">
        <Bot className="mx-auto mb-2 h-8 w-8" />
        {tq("botOff")}
      </div>
    );
  }

  /**
   * Sheet pictures add up to MAX_BOT_IMAGES in one message (read together);
   * an opening photo is one picture on its own.
   */
  const pickFile = async (...files: (File | null | undefined)[]) => {
    const mode = photoMode.current;
    const all = files.filter((f): f is File => !!f);
    if (!all.length) return;
    const keep = mode === "sheet" && image?.mode === "sheet" ? 1 + (image.more?.length ?? 0) : 0;
    const room = mode === "opening" ? 1 : Math.max(0, MAX_BOT_IMAGES - keep);
    if (mode === "sheet" && all.length > room) toast.error(fill(tq("botMaxPhotos"), { n: MAX_BOT_IMAGES }));
    try {
      const pics = await Promise.all(all.slice(0, room).map((f) => shrinkImage(f)));
      if (!pics.length) return;
      setImage((cur) => {
        if (mode === "opening") return { ...pics[0], mode };
        const list = [...(cur?.mode === "sheet" ? [cur, ...(cur.more ?? [])] : []), ...pics].slice(0, MAX_BOT_IMAGES);
        const [first, ...more] = list.map(({ data, mimeType, preview }) => ({ data, mimeType, preview }));
        return { ...first, mode, more };
      });
    } catch {
      toast.error(tq("aiErrFailed"));
    }
  };
  /** Take one picture off the message (the next one moves up). */
  const removePic = (i: number) =>
    setImage((cur) => {
      if (!cur) return null;
      const list = [cur, ...(cur.more ?? [])].filter((_, idx) => idx !== i);
      if (!list.length) return null;
      const [first, ...more] = list.map(({ data, mimeType, preview }) => ({ data, mimeType, preview }));
      return { ...first, mode: cur.mode, more };
    });
  /** A pasted picture is read as a sheet / quotation, not an opening to measure. */
  const pastePicture = async (file?: File | null) => {
    photoMode.current = "sheet";
    await pickFile(file);
  };
  const pasteFromClipboard = async () => {
    setPicking(false);
    const got = await clipboardImage();
    if (got === "none") toast.error(tq("pasteNoImage"));
    else if (got === "blocked") toast.error(tq("pasteBlocked"));
    else await pastePicture(got);
  };

  /** A sales follow-up or an agenda question becomes its card. */
  const showSales = (p: NonNullable<SalesParsed>) => {
    if (p.kind === "agenda") setMsgs((m) => [...m, { id: newId(), from: "bot", text: "", agenda: p.day }]);
    else setMsgs((m) => [...m, { id: newId(), from: "bot", text: "", action: p.draft, status: "open" }]);
    scrollDown();
  };
  const patchMsg = (id: string, p: Partial<Msg>) => setMsgs((m) => m.map((x) => (x.id === id ? { ...x, ...p } : x)));
  /** "Done" on a due customer: a card to say what happened and what next. */
  const doneWith = (c: Customer) => {
    setMsgs((m) => [
      ...m,
      {
        id: newId(),
        from: "bot",
        text: "",
        status: "open",
        title: SALES_T[lang].doneTitle.replace("{name}", c.name),
        action: {
          customerId: c.id,
          ambiguous: [],
          type: c.nextActionType ?? "call",
          note: "",
          nextType: null,
          nextDate: null,
          stage: null,
          lostReason: "",
        },
      },
    ]);
    scrollDown();
  };
  const askAgenda = () => {
    setMsgs((m) => [...m, { id: newId(), from: "me", text: SALES_T[lang].agendaBtn }, { id: newId(), from: "bot", text: "", agenda: "today" }]);
    scrollDown();
  };

  /** An opening photo: its approximate size becomes a draft line marked for checking. */
  const sendOpening = async (shot: NonNullable<typeof image>) => {
    const tm = MEASURE_T[lang];
    setMsgs((m) => [...m, { id: newId(), from: "me", text: tm.openingMsg, preview: shot.preview }]);
    setImage(null);
    scrollDown();
    setBusy(true);
    const [res, size] = await Promise.all([
      readOpening({ data: shot.data, mimeType: shot.mimeType }),
      imageSize(shot.preview).catch(() => ({ w: 0, h: 0 })),
    ]);
    setBusy(false);
    if ("error" in res) {
      if (res.error === "network") setImage((cur) => cur ?? shot);
      setMsgs((m) => [...m, { id: newId(), from: "bot", text: tq(AI_ERR[res.error] ?? "aiErrFailed"), error: true }]);
      scrollDown();
      return;
    }
    const got = size.w && size.h ? computeOpening(res, size.w, size.h) : ({ fail: "no_opening" } as const);
    const h = header ?? toHeader(null, cfg);
    let priceM2 = 0;
    let measured: OpeningMsg["m"];
    if (!("fail" in got)) {
      measured = got;
      const door = res.opening.kind === "door" || res.opening.kind === "balcony_door" ? cfg.types.find((t) => t.includes("باب")) ?? "" : "";
      const [line] = toDrafts(
        [{ type: door, width: got.widthMm, height: got.heightMm, unit: "mm", count: 1, glass: "unknown", mesh: "unknown", georgian: "unknown" }],
        cfg,
        h,
      );
      const ref = refLabel((k) => tm[k], got.reference, got.brickKind);
      const d = { ...line, unsure: true, note: tm.lineNote.replace("{ref}", ref) };
      const profile = d.profile || h.profile;
      priceM2 = listPricePerM2(cfg, {
        priceListId: defaultListFor(cfg, profile)?.id ?? "",
        profile,
        profileColor: d.profileColor || h.profileColor,
        glass: d.glass || "double",
        glassColor: d.glassColor,
        georgian: d.georgian,
        mesh: d.mesh,
        type: d.type,
      });
      if (!header) setHeader(h);
      setDrafts((x) => [...x, d]);
    }
    const o: OpeningMsg = { ai: res, m: measured, fail: "fail" in got ? got.fail : undefined, priceM2 };
    setMsgs((m) => [...m, { id: newId(), from: "bot", text: "", opening: o, preview: shot.preview, error: !measured }]);
    scrollDown();
  };

  /** Keep this opening as an accuracy trial (a small thumbnail until the real size is in). */
  const recordTrial = async (msg: Msg) => {
    const tm = MEASURE_T[lang];
    const o = msg.opening;
    if (!o?.m || !msg.preview) return;
    if (msgs.filter((x) => x.opening?.trial === "saved").length >= MAX_TRIALS) {
      toast.error(tm.trialLimit.replace("{n}", String(MAX_TRIALS)));
      return;
    }
    const b = batch || newId() + newId();
    if (!batch) setBatch(b);
    try {
      await addTrial({
        customerId: cust.existingId ?? null,
        batch: b,
        m: o.m,
        priceM2: o.priceM2,
        model: o.ai.model,
        thumb: await trialThumb(msg.preview, o.ai),
      });
      patchMsg(msg.id, { opening: { ...o, trial: "saved" } });
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      toast.error(/at most 5/.test(text) ? tm.trialLimit.replace("{n}", String(MAX_TRIALS)) : text);
    }
  };

  /** Sending only shows the message and queues it: the bot reads the queue a moment later (bot-flow). */
  const send = (recorded?: Voice) => {
    const body = text.trim();
    if (!body && !image && !recorded) return;
    if (image?.mode === "opening" && !recorded) return void sendOpening(image);
    const shot = image;
    const mine: Msg[] = [];
    const voiceLabel = recorded ? `${tq("voiceMsg")} (${fmtSeconds(recorded.seconds)})` : "";
    const voiceId = newId();
    if (recorded) mine.push({ id: voiceId, from: "me", text: voiceLabel });
    if (shot) mine.push({ id: newId(), from: "me", text: tq("botPhotoMsg"), preview: shot.preview, previews: shot.more?.map((x) => x.preview) });
    if (body) mine.push({ id: newId(), from: "me", text: body });
    setMsgs((m) => [...m, ...mine]);
    setText("");
    if (inputRef.current) inputRef.current.style.height = "";
    setImage(null);
    scrollDown();
    gather.push({ body, clip: recorded, shot, voiceId, voiceLabel });
  };

  const retry = (id: string) => {
    const item = failed.current.get(id);
    if (!item) return;
    failed.current.delete(id);
    setMsgs((m) => m.filter((x) => x.id !== id));
    gather.push(item, true);
  };

  const botSays = (m: Partial<Msg>) => {
    setMsgs((all) => [...all, { id: newId(), from: "bot", text: "", ...m }]);
    scrollDown();
  };
  /** Changes the draft and says what changed on each line. */
  const editDraft = (r: Extract<EditRead, { kind: "edit" }>): string => {
    const was = { drafts: draftsRef.current, header: headerRef.current ?? toHeader(null, cfg) };
    const now = applyOps(was.drafts, headerRef.current, cfg, r.ops, r.header);
    const said = describeEdit(was, now, lang, !!cfg.sizesInMetres);
    if (!said) return tq("edNoChange");
    draftsRef.current = now.drafts;
    setDrafts(now.drafts);
    if (r.header) {
      headerRef.current = now.header;
      setHeader(now.header);
    }
    return `${tq("edDone")}\n${said}`;
  };
  const askText = (a: Ask): string => {
    const n = draftsRef.current.length;
    if (a.q === "mode") return tq("edAskMode");
    if (a.q === "dim") return fill(tq("edAskDim"), { v: a.value });
    if (a.q === "count") return fill(tq(a.said < a.have ? "edAskCount" : "edAskMany"), { said: a.said, have: a.have });
    const size = `\u2066${a.size ?? ""}\u2069`;
    return fill(tq(a.why === "size" ? "edAskSize" : a.why === "noSize" ? "edAskNoSize" : a.why === "range" ? "edAskRange" : "edAskWhich"), { n: a.why === "size" ? a.lines.length : n, size });
  };
  /** The buttons under a question. */
  const choices = (a: Ask): { label: string; hints: Hints }[] => {
    if (a.q === "mode") return [{ label: tq("edModeEdit"), hints: { mode: "edit" } }, { label: tq("edModeNew"), hints: { mode: "new" } }];
    if (a.q === "count") return a.said < a.have ? [{ label: tq("edInOrder"), hints: { inOrder: true } }] : [];
    if (a.q === "dim") return a.options.map((dim) => ({ label: tq(({ width: "edWidth", height: "edHeight", count: "edCount", price: "edPrice" } as const)[dim]), hints: { dim } }));
    const line = (i: number) => {
      const d = drafts[i];
      const about = d ? [a.why === "size" ? "" : sizeText(d, !!cfg.sizesInMetres), d.type || d.location].filter(Boolean).join(" ") : "";
      return { label: `${fill(tq("edLine"), { n: i + 1 })}${about ? ` (${about})` : ""}`, hints: { which: { [a.key]: [i] } } };
    };
    return [
      ...(a.lines.length <= MAX_CHOICES ? a.lines.map(line) : []),
      ...(a.all ? [{ label: tq(a.why === "size" ? "edAllThese" : "edAll"), hints: { which: { [a.key]: a.lines } } }] : []),
      ...(a.why === "noSize" ? [{ label: tq("edModeNew"), hints: { mode: "new" as const } }] : []),
    ];
  };
  /** The message a question was about, to be read again with its answer. */
  const answered = (id: string, hints: Hints): Item | null => {
    const q = msgsRef.current.find((m) => m.id === id)?.ask;
    if (!q || q.done) return null;
    patchMsg(id, { ask: { ...q, done: true } });
    // The draft was changed by hand since: a line picked then may be another line now.
    const same = q.sig === sigOf(draftsRef.current);
    const all: Hints = same ? { ...q.hints, ...hints, which: { ...q.hints.which, ...hints.which } } : { mode: hints.mode ?? q.hints.mode };
    return { body: q.text, voiceId: "", voiceLabel: "", hints: all };
  };
  const answerAsk = (id: string, hints: Hints) => {
    const item = answered(id, hints);
    if (item) gather.push(item, true);
  };
  /** A message about the lines on the draft: done here, or asked. False = it is something else ("unclear": for the AI). */
  const followUp = (body: string, hints: Hints = {}): boolean | "unclear" => {
    if (!draftsRef.current.length) {
      if (!editWithNoDraft(body, cfg)) return false;
      botSays({ text: tq("edNoDraft"), error: true });
      return true;
    }
    const r = readEdit(body, draftsRef.current, cfg, hints);
    if (r.kind === "edit") botSays({ text: editDraft(r) });
    else if (r.kind === "ask") botSays({ text: askText(r.ask), ask: { ask: r.ask, text: body, hints, sig: sigOf(draftsRef.current) } });
    return r.kind === "unclear" ? "unclear" : r.kind !== "none";
  };
  /** Typed instead of pressed: the answer to the question just asked. */
  const typedAnswer = (body: string): Item | null => {
    const last = [...msgsRef.current].reverse().find((m) => m.from === "bot");
    const hints = last?.ask && !last.ask.done ? readAnswer(last.ask.ask, body, draftsRef.current, cfg) : null;
    return hints ? answered(last!.id, hints) : null;
  };

  /**
   * Everything sent in one go: a message about the draft's lines changes them;
   * a follow-up ("كلمت أحمد") is handled on its own;
   * the other texts are read together with the first voice note or photo
   * (one customer's message split in several), and any further voice note or
   * photo after it on its own.
   */
  runner.current = async (batch) => {
    const texts: string[] = [];
    const media: Item[] = [];
    // A photo is a new sheet: what is written with it is about the photo.
    const aboutDraft = !batch.some((it) => it.shot);
    const typed = batch.filter((it) => !it.clip && !it.shot && !it.hints);
    // «جرار», «ثابت», «قلاب» sent one after another: one description.
    if (aboutDraft && typed.length > 1 && typed.length === batch.length && draftsRef.current.length) {
      const all = typed.map((it) => it.body).join("\n");
      if (readEdit(all, draftsRef.current, cfg).kind === "edit" && followUp(all)) return;
    }
    for (const one of batch) {
      const it = (aboutDraft && !one.clip && !one.hints && typedAnswer(one.body)) || one;
      if (it.hints) {
        const done = followUp(it.body, it.hints);
        if (done !== true) await readItem({ ...it, follow: done === "unclear" });
      } else if (!it.clip && !it.shot) {
        const about = aboutDraft && followUp(it.body);
        if (about === true) {
          await settle();
          continue;
        }
        const p = parseSales(it.body, customers, custRef.current.existingId ?? null);
        if (p) showSales(p);
        else if (about === "unclear") await readItem({ ...it, follow: true });
        else texts.push(it.body);
      } else media.push(it);
    }
    const joined = (own: string) => [...texts, own].filter(Boolean).join("\n");
    const jobs: Item[] = media.length
      ? media.map((it, i) => (i ? it : { ...it, body: joined(it.body) }))
      : texts.length
        ? [{ body: texts.join("\n"), voiceId: "", voiceLabel: "" }]
        : [];
    for (const [i, job] of jobs.entries()) {
      if (i) await settle();
      await readItem(job);
    }
  };

  const readItem = async (item: Item) => {
    const { body, clip, shot, voiceId, voiceLabel } = item;
    // A customer serial (#101, عميل 101) picks that customer here, and is not sent.
    const serial = findSerial(body);
    const sent = serial ? serial.rest : body;
    let pickedNo = false;
    if (serial) {
      const c = customers.find((x) => x.customerNo === serial.no);
      if (c) {
        pickedNo = true;
        const picked = { ...EMPTY_CUSTOMER, existingId: c.id };
        custRef.current = picked;
        setCust(picked);
        setMsgs((m) => [...m, { id: newId(), from: "bot", text: fill(tq("botPicked"), { name: `#${serial.no} ${c.name}` }) }]);
      } else setMsgs((m) => [...m, { id: newId(), from: "bot", text: fill(tq("botNoSerial"), { no: serial.no }), error: true }]);
    }
    // What the draft's lines are, for a message about them that only the AI can read, or a voice note.
    const draft = (item.follow || clip) && !shot && draftsRef.current.length ? draftForAi(draftsRef.current) : undefined;
    const sentOn = sigOf(draftsRef.current);
    // No numbers, no photo, no voice: nothing to measure, so no AI call (saves tokens).
    if (!shot && !clip && !draft && !hasDigits(sent)) {
      if (!serial) setMsgs((m) => [...m, { id: newId(), from: "bot", text: tq("botNoDigits"), error: true }]);
      scrollDown();
      return;
    }
    setBusy(true);
    const res = await withRetry(() =>
      readQuoteLines({
        text: sent,
        images: shot ? [shot, ...(shot.more ?? [])].map((x) => ({ data: x.data, mimeType: x.mimeType })) : [],
        audio: clip ? { data: clip.data, mimeType: clip.mimeType } : undefined,
        ...aiLists(cfg),
        draft,
      }),
    );
    setBusy(false);
    const masked = !!body && maskPhones(body) !== latinDigits(body);
    if ("error" in res) {
      // Kept (voice note and photo included) for the "send again" button.
      const id = newId();
      const again = RETRYABLE.includes(res.error);
      if (again) failed.current.set(id, item);
      setMsgs((m) => [...m, { id, from: "bot", text: tq(AI_ERR[res.error] ?? "aiErrFailed"), error: true, retry: again || undefined }]);
      scrollDown();
      return;
    }
    // A voice note with no sizes may be a follow-up: read what was said.
    if (clip && !res.lines.length && res.heard) {
      const p = parseSales(res.heard, customers, custRef.current.existingId ?? null);
      if (p) {
        setMsgs((m) => m.map((x) => (x.id === voiceId ? { ...x, text: `${voiceLabel}\n«${res.heard}»` } : x)));
        return showSales(p);
      }
    }
    const about: string[] = [];
    if (draft) {
      // Said clearly: understood here, like the same words typed.
      if (clip && res.heard && !body && ["edit", "ask"].includes(readEdit(res.heard, draftsRef.current, cfg).kind)) {
        setMsgs((m) => m.map((x) => (x.id === voiceId ? { ...x, text: `${voiceLabel}\n«${res.heard}»` } : x)));
        followUp(res.heard);
        return;
      }
      // The lines were changed by hand while it was reading: its line numbers may be off.
      const ops = sentOn === sigOf(draftsRef.current) ? opsFromAi(res.edits, draftsRef.current, cfg) : [];
      // Taking every line off is «مسودة جديدة», never the AI's word.
      const left = draftsRef.current.length - new Set(ops.filter((o) => o.remove).flatMap((o) => o.lines)).size;
      // A profile or colour for the whole order, with no new windows, is the draft's.
      const { profile, profileColor } = res.header;
      const head = !res.lines.length && (profile || profileColor) ? { ...(aiLists(cfg).profiles.includes(profile) ? { profile } : {}), ...(aiLists(cfg).profileColors.includes(profileColor) ? { profileColor } : {}) } : {};
      if ((ops.length && left > 0) || Object.keys(head).length) about.push(`${tq("botEdAi")} ${editDraft({ kind: "edit", ops: left > 0 ? ops : [], ...(Object.keys(head).length ? { header: head } : {}) })}`);
      if (res.question) about.push(res.question);
    }
    // The first message with sizes sets the draft's profile/colour; a later
    // message that names another one keeps it on its own lines.
    const said = toHeader(res.header, cfg);
    const draftHeader = headerRef.current ?? said;
    const own = !!res.header.profile || !!res.header.profileColor;
    const d = toDrafts(res.lines, cfg, said, res.prices).map((x) => {
      const spec = { profile: x.profile || said.profile, profileColor: x.profileColor || said.profileColor };
      if (!x.profile && !x.profileColor && !own) return x;
      const same = spec.profile === draftHeader.profile && spec.profileColor === draftHeader.profileColor;
      return same ? { ...x, profile: "", profileColor: "" } : { ...x, ...spec };
    });
    // Transport / discount and rows no window carries (5 jumbo handles) go with the draft.
    const money = { ...moneyOf(res.prices), ...(res.items.length ? { items: [...(headerRef.current?.items ?? []), ...res.items] } : {}) };
    if (!headerRef.current && (d.length || res.items.length)) {
      headerRef.current = { ...draftHeader, ...money };
      setHeader(headerRef.current);
    } else if (headerRef.current && Object.keys(money).length) {
      headerRef.current = { ...headerRef.current, ...money };
      setHeader(headerRef.current);
    }
    // Show under the voice note what was understood from it.
    if (clip && res.heard) setMsgs((m) => m.map((x) => (x.id === voiceId ? { ...x, text: `${voiceLabel}\n«${res.heard}»` } : x)));
    const parts: string[] = about.map((x) => `${x}\n`);
    if (d.length) parts.push(fill(tq("botGot"), { n: d.length }));
    if (res.items.length) parts.push(fill(tq("botGotItems"), { n: res.items.length }));
    if (d.some(draftPriced)) parts.push(tq("botGotPrices"));
    if (item.follow && !d.length && money.transport) parts.push(`${tq("aiTransport")}: ${money.transport}.`);
    if (item.follow && !d.length && money.discount) parts.push(`${tq("discount")}: ${money.discount}${money.discountType === "pct" ? "%" : ""}.`);
    if (!d.length && !res.items.length && !parts.length) parts.push(tq(item.follow ? "edUnclear" : "aiNoLines"));
    // A serial said in a voice note.
    const saidNo = !pickedNo && res.customer.customerNo ? customers.find((x) => x.customerNo === res.customer.customerNo) : undefined;
    if (saidNo) {
      pickedNo = true;
      const picked = { ...EMPTY_CUSTOMER, existingId: saidNo.id };
      custRef.current = picked;
      setCust(picked);
      parts.push(fill(tq("botPicked"), { name: `#${saidNo.customerNo} ${saidNo.name}` }));
    } else if (!pickedNo && res.customer.customerNo) parts.push(fill(tq("botNoSerial"), { no: res.customer.customerNo }));
    if (res.customer.name && !pickedNo && !custRef.current.existingId) parts.push(fill(tq("botGotCustomer"), { name: res.customer.name }));
    if (masked) parts.push(tq("botMasked"));
    setMsgs((m) => [...m, { id: newId(), from: "bot", text: parts.join(" ").trim(), error: !d.length && !about.length && !res.customer.name }]);
    if (d.length) {
      draftsRef.current = [...draftsRef.current, ...d];
      setDrafts((x) => [...x, ...d]);
    }
    if (!pickedNo) setCust((c) => (c.existingId ? c : { ...c, name: c.name || res.customer.name, address: c.address || res.customer.address }));
    scrollDown();
  };

  const reset = async () => {
    if ((msgs.length || drafts.length) && !(await confirmDialog(tq("botConfirmNew")))) return;
    setMsgs([]);
    setDrafts([]);
    setCust(EMPTY_CUSTOMER);
    setHeader(null);
    setText("");
    setImage(null);
    setBatch("");
    failed.current.clear();
  };

  const { choice, problem } = customerChoice(cust, customers, true);
  const make = async () => {
    if (!drafts.length) return toast.error(tq("botNeedLines"));
    if (drafts.some(draftMissing)) return toast.error(tq("aiFillMissing"));
    if (problem || !choice) return toast.error(tq(problem ?? "aiNeedName"));
    setMaking(true);
    try {
      const customerId = await customerFromChoice(choice, customers);
      setHandoff({ customerId, drafts, header: header ?? toHeader(null, cfg) });
      setMsgs([]);
      setDrafts([]);
      setCust(EMPTY_CUSTOMER);
      setHeader(null);
      setBatch("");
      if (key) localStorage.removeItem(key);
      void navigate({ to: "/quotations/new" });
    } catch (e) {
      toast.error((e as Error).message);
      setMaking(false);
    }
  };

  /** The bot's side: its avatar, then a white bubble (red-tinted for a problem). */
  const botRow = (key: string, kind: string, content: ReactNode, error = false) => (
    <div key={key} className="flex items-end justify-start gap-2">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Bot className="h-4 w-4" />
      </span>
      <div
        data-bot-msg={kind}
        dir="auto"
        className={`${kind === "action" || kind === "agenda" || kind === "opening" ? "min-w-0 flex-1 sm:max-w-[32rem]" : "max-w-[80%]"} whitespace-pre-wrap rounded-2xl rounded-es-sm px-3 py-2 text-sm shadow-sm ${
          error ? "border border-destructive/30 bg-red-50 text-destructive dark:bg-red-950/40" : "border border-border bg-card"
        }`}
      >
        {content}
      </div>
    </div>
  );
  const bubble = (m: Msg) =>
    m.agenda && profile ? (
      botRow(m.id, "agenda", <AgendaCard day={m.agenda} me={profile.id} onDone={doneWith} />)
    ) : m.opening ? (
      botRow(
        m.id,
        "opening",
        <OpeningResult
          o={m.opening}
          preview={m.preview}
          canTrial={!!m.preview && !!m.opening.m}
          onTrial={() => recordTrial(m)}
        />,
        m.error,
      )
    ) : m.action ? (
      botRow(
        m.id,
        "action",
        <ActionCard
          draft={m.action}
          status={m.status ?? "open"}
          title={m.title}
          onChange={(d) => patchMsg(m.id, { action: d })}
          onSaved={(summary) => {
            setMsgs((all) => [
              ...all.map((x) => (x.id === m.id ? { ...x, status: "saved" as const } : x)),
              { id: newId(), from: "bot", text: summary },
            ]);
            scrollDown();
          }}
          onCancel={() => patchMsg(m.id, { status: "cancelled" })}
        />,
      )
    ) : m.from === "bot" && m.retry && failed.current.has(m.id) ? (
      botRow(
        m.id,
        "bot",
        <>
          {m.text}
          <div className="mt-2">
            <Button type="button" size="sm" variant="outline" data-retry onClick={() => retry(m.id)}>
              <RotateCcw className="h-4 w-4 me-1" /> {tq("botRetry")}
            </Button>
          </div>
        </>,
        true,
      )
    ) : m.ask && !m.ask.done ? (
      botRow(
        m.id,
        "ask",
        <>
          {m.text}
          <div className="mt-2 flex flex-wrap gap-2">
            {choices(m.ask.ask).map((c) => (
              <Button key={c.label} type="button" size="sm" variant="outline" data-ask={c.label} onClick={() => answerAsk(m.id, c.hints)}>
                {c.label}
              </Button>
            ))}
          </div>
        </>,
      )
    ) : m.from === "bot" ? (
      botRow(m.id, "bot", m.text, m.error)
    ) : (
      <div key={m.id} className="flex justify-end">
        <div
          data-bot-msg="me"
          dir="auto"
          className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-ee-sm bg-primary px-3 py-2 text-sm text-primary-foreground shadow-sm"
        >
          {m.preview && (
            <div className="mb-1 flex flex-wrap gap-1">
              {[m.preview, ...(m.previews ?? [])].map((p, i) => (
                <img key={i} src={p} alt="" className={`${m.previews?.length ? "max-h-32" : "max-h-48"} rounded-lg`} />
              ))}
            </div>
          )}
          {m.text}
        </div>
      </div>
    );

  const examples = parseExamples(tq("botExamples"));
  // The quick ones come from my customers whose step is due (the same list as «due today»).
  const live = salesSuggestions(customers, activities, profile?.id, localDay());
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

  return (
    // One chat filling the page under the top bar: header, scrolling
    // messages (and the draft), and the composer always at the bottom.
    <div className={BOT_FRAME} data-bot-page="art">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2 lg:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Bot className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold leading-tight">{QUOTE_T[lang].botOpen}</h1>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
        <BotHelp
          label={tq("botHelpTitle")}
          title={tq("botHelpTitle")}
          intro={`${tq("botHelpText")}\n${tq("aiPrivacy")} ${tq("voiceHint")}`}
          pickHint={tq("botHelpPick")}
          live={live}
          liveTitle={tq("botHelpNow")}
          formatsTitle={tq("botHelpFormats")}
          examples={examples}
          onPick={pickExample}
        />
        <Button variant="outline" size="sm" data-agenda-btn onClick={askAgenda} disabled={busy}>
          <ClipboardList className="h-4 w-4 sm:me-1" /> <span className="hidden sm:inline">{SALES_T[lang].agendaBtn}</span>
        </Button>
        <Button variant="outline" size="sm" onClick={() => reset()} disabled={busy || making}>
          <RotateCcw className="h-4 w-4 me-1" /> {tq("botNew")}
        </Button>
        </div>
      </div>

      <div data-bot-scroll className="min-h-0 flex-1 overflow-y-auto bg-muted/50 px-3 py-4">
        <div className={`${BOT_COLUMN} min-h-full space-y-3`}>
        {msgs.length === 0 && !busy && !drafts.length && !cust.name && !cust.mobile && !cust.existingId ? (
          <BotEmpty icon={<Bot className="h-7 w-7" />} text={tq("botWelcome")} examples={live} onPick={pickExample} />
        ) : null}
        {msgs.map(bubble)}
        {(busy || gather.waiting) &&
          botRow(
            "busy",
            "busy",
            <span className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> {tq("botReading")}
            </span>,
          )}

        {(drafts.length > 0 || cust.name || cust.mobile || cust.existingId) && (
          <div data-bot-draft className="mt-4 space-y-3 rounded-xl border border-border bg-card p-3 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">
                {tq("botDraft")} {drafts.length > 0 && <span className="text-muted-foreground">({drafts.length})</span>}
              </h2>
            </div>
            <AiCustomerBox cust={cust} onChange={setCust} customers={customers} required />
            {drafts.length > 0 && <p className="text-xs text-muted-foreground">{tq("aiReview")}</p>}
            {drafts.length > 0 && <AiHeaderBox header={header ?? toHeader(null, cfg)} onChange={setHeader} cfg={cfg} />}
            <AiLinesEditor drafts={drafts} onChange={setDrafts} cfg={cfg} header={header ?? toHeader(null, cfg)} />
            <div className="flex justify-end">
              <Button onClick={() => make()} disabled={making || busy || !drafts.length || !!problem}>
                {making ? <Loader2 className="h-4 w-4 me-1 animate-spin" /> : <FilePlus2 className="h-4 w-4 me-1" />}
                {tq("botMake")}
              </Button>
            </div>
          </div>
        )}
        <div ref={endRef} />
        </div>
      </div>

      {/* Composer: always at the bottom of the frame. */}
      <div className="shrink-0 border-t border-border bg-card px-3 py-2">
        <div className={BOT_COLUMN}>
        {image && (
          <div className="mb-2 flex flex-wrap gap-2" data-photo-mode={image.mode} data-photo-count={1 + (image.more?.length ?? 0)}>
            {[image, ...(image.more ?? [])].map((p, i) => (
              <div key={i} className="relative inline-block">
                <img src={p.preview} alt="" className="max-h-24 rounded-md border border-border" />
                {i === 0 && (
                  <span className="absolute bottom-1 start-1 rounded bg-background/90 px-1.5 text-[10px] shadow">
                    {image.mode === "opening" ? MEASURE_T[lang].pickOpening : MEASURE_T[lang].pickSheet}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={tq("aiRemovePhoto")}
                  className="absolute end-1 top-1 rounded-full bg-background/90 p-0.5 shadow"
                  onClick={() => removePic(i)}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              void pickFile(...Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <div className="relative shrink-0">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-11 w-11 rounded-full"
              aria-label={tq("botPhoto")}
              data-camera-btn
              onClick={() => setPicking((v) => !v)}
            >
              <Camera className="h-5 w-5" />
            </Button>
            {picking && (
              <div className="absolute bottom-12 start-0 z-20 w-72 space-y-1 rounded-xl border border-border bg-card p-1.5 shadow-lg" data-photo-picker>
                {(
                  [
                    ["sheet", FileText, MEASURE_T[lang].pickSheet, ""],
                    ["opening", Ruler, MEASURE_T[lang].pickOpening, MEASURE_T[lang].pickOpeningHint],
                  ] as const
                ).map(([mode, Icon, title, hint]) => (
                  <button
                    key={mode}
                    type="button"
                    data-pick={mode}
                    className="flex w-full items-start gap-2 rounded-lg px-2 py-2 text-start hover:bg-muted"
                    onClick={() => {
                      photoMode.current = mode;
                      setPicking(false);
                      // Several sheet pictures at once; one opening photo.
                      if (fileRef.current) fileRef.current.multiple = mode === "sheet";
                      fileRef.current?.click();
                    }}
                  >
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span>
                      <span className="block text-sm font-medium">{title}</span>
                      {hint && <span className="block text-[11px] leading-snug text-muted-foreground">{hint}</span>}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  data-pick="paste"
                  className="flex w-full items-start gap-2 rounded-lg px-2 py-2 text-start hover:bg-muted"
                  onClick={() => void pasteFromClipboard()}
                >
                  <ClipboardPaste className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span>
                    <span className="block text-sm font-medium">{tq("pastePhoto")}</span>
                    <span className="block text-[11px] leading-snug text-muted-foreground">{tq("pastePhotoHint")}</span>
                  </span>
                </button>
              </div>
            )}
          </div>
          <VoiceButton
            onVoice={(v) => send(v)}
            onRecording={(on) => {
              recording.current = on;
              if (on) gather.touch();
            }}
            className="h-11 min-w-11 shrink-0 rounded-full px-3"
          />
          <textarea
            data-bot-input
            ref={inputRef}
            dir="auto"
            rows={1}
            value={text}
            placeholder={tq("botPlaceholder")}
            onPaste={(e) => {
              const file = pastedImage(e.clipboardData);
              if (!file) return;
              e.preventDefault();
              void pastePicture(file);
            }}
            onChange={(e) => {
              setText(e.target.value);
              gather.touch();
              e.target.style.height = "auto";
              e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
            }}
            onKeyDown={(e) => {
              // Enter sends on a keyboard with Shift for a new line; phones keep Enter for new lines.
              if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
                e.preventDefault();
                send();
              }
            }}
            className="min-h-11 flex-1 resize-none rounded-2xl border border-input bg-field focus:bg-card px-4 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-ring sm:text-sm"
          />
          <Button
            type="button"
            size="icon"
            className="h-11 w-11 shrink-0 rounded-full"
            aria-label={tq("botSend")}
            onClick={() => send()}
            disabled={!text.trim() && !image}
          >
            <SendHorizontal className={`h-5 w-5 ${lang === "ar" ? "rotate-180" : ""}`} />
          </Button>
        </div>
        </div>
      </div>
    </div>
  );
}
