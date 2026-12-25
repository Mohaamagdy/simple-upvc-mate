import {
  allGlassColors,
  draftMissing,
  isLooseDraft,
  latinDigits,
  patchDraft,
  profileColorsOf,
  setDraftType,
  toHeader,
  toMm,
  type AiUnit,
  type DraftHeader,
  type DraftLine,
} from "./quote-ai";
import { MESH_TYPES, TURN_TYPES, isMeshExtra, isSashType, isTiltTurnType, profilesOf } from "./quote";
import { SASH_RANGE, familyOf } from "./window-shape";
import { HANDLE_KEY, MESH_KEY, QUOTE_T, TURN_KEY, type QuoteTKey } from "./i18n-quote";
import type { HandleType, MeshType, QuoteConfig, TurnType } from "./types";

/**
 * A message sent after Art Bot's answer that talks about the draft's lines:
 * «الأول مفصلي قلاب، التاني جرار بسلك», «الـ 120×150 ضلفة داخل ضلفة», «كله دبل
 * ما عدا الأخير», «التاني خليه مفصلي بدل جرار», «شيل الأخير».
 *
 * Read here, word by word, with no AI. A message is acted on only when every
 * word in it is understood; otherwise it goes to the AI together with the
 * draft's lines ("unclear"), and what can mean two things is asked ("ask").
 * A message that is not about the draft ("none") is read as a new order, as
 * always. Only what was said changes on a line.
 */

/** What a message says about a line. A size is in millimetres. */
export interface Spec {
  type?: string;
  width?: number;
  height?: number;
  /** The new size could be cm or mm: the line is marked for checking. */
  doubtful?: boolean;
  count?: number;
  glass?: "single" | "double" | "panel";
  glassColor?: string;
  /** "plain": «سلك» with no kind said. */
  mesh?: MeshType | "plain";
  georgian?: boolean;
  turn?: TurnType;
  handle?: HandleType;
  handleCount?: number;
  /** Price per m². */
  price?: number;
  profile?: string;
  profileColor?: string;
  location?: string;
  /** Shape phrases by what they say; "" takes the phrase off. */
  notes?: Partial<Record<NoteKind, string>>;
  /** Words with no field of their own, added to the notes (from the AI). */
  extra?: string;
  /** What is still to be asked about the line, said in the review. */
  doubt?: string;
}

export interface Op {
  lines: number[];
  spec: Spec;
  remove?: boolean;
}

export type Ask =
  /** Which line is meant: several share the size, none has it, or none was named. */
  | { q: "which"; why: "size" | "noSize" | "none" | "range"; key: string; lines: number[]; all: boolean; size?: string }
  /** The size is on the draft already: a change to it, or another window? */
  | { q: "mode" }
  /** «خلي التاني 150»: the width, the height, the count or the price? */
  | { q: "dim"; value: string; options: Dim[] }
  /** Descriptions with no numbers, and not as many as the lines. */
  | { q: "count"; said: number; have: number };
export type Dim = "width" | "height" | "count" | "price";
/** Answers to earlier questions about the same message. */
export interface Hints {
  which?: Record<string, number[]>;
  mode?: "edit" | "new";
  dim?: Dim;
  inOrder?: boolean;
}

export type EditRead = { kind: "none" } | { kind: "unclear" } | { kind: "ask"; ask: Ask } | { kind: "edit"; ops: Op[]; header?: Partial<DraftHeader> };

// ---------- words ----------

const fold = (s: string) =>
  latinDigits(s)
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .toLowerCase();

/** One spelling for the whole message, its line breaks and commas kept as "¶" and "|". */
function tidy(text: string): string {
  return fold(text)
    .split(/\r?\n/)
    .map((l) =>
      l
        // «1- مفصلي», «2) جرار»: the line's number.
        .replace(/^\s*(\d{1,2})\s*(?:[-–.):/]\s*(?=[^\d\s])|[-–):]\s+(?=\d)|\.\s+(?=\d))/, "§$1 ")
        .replace(/[×✕*]/g, "x")
        // «120/150», «120-150»: a size too.
        .replace(/(?<![\d.])(\d{2,4}|\d\.\d+)\s*[-–/\\]\s*(\d{2,4}|\d\.\d+)(?![\d.])/g, "$1 x $2")
        .replace(/٫/g, ".")
        .replace(/(\d),(\d{1,2})(?!\d)/g, "$1.$2")
        .replace(/(\d),(\d{3})(?!\d)/g, "$1$2")
        .replace(/[،,؛;]|\.(?!\d)/g, " | ")
        .replace(/[^\p{L}\p{N}\s|§.]/gu, " ")
        .replace(/[ \t]+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join(" ¶ ");
}

export type NoteKind = "fan" | "hinge" | "above" | "below" | "sashes" | "side" | "inner" | "straight" | "bar" | "out" | "georgian";
/** Where each phrase sits in a line's notes. */
const NOTE_RE: Record<NoteKind, RegExp> = {
  fan: /شفاط/,
  hinge: /مفصل/,
  above: /ثابت\s*(?:من\s*)?فوق|فوقه?\s*ثابت/,
  below: /ثابت\s*(?:من\s*)?تحت|تحته?\s*ثابت/,
  side: /(?:جمب|جنب)\s*بعض/,
  inner: /صغير|ضلفه كامله|تلت/,
  sashes: /ضلفتين|\d\s*ضلف|ضلفه واحده/,
  straight: /عدل/,
  bar: /فاصل\s*(?:ال)?زجاج|عرضيه/,
  out: /يفتح|لبره/,
  georgian: /جورجي/,
};
const NOTE_KINDS = Object.keys(NOTE_RE) as NoteKind[];
const kindOfNote = (part: string) => NOTE_KINDS.find((k) => NOTE_RE[k].test(fold(part)));

type Target =
  | { k: "at"; list: number[] }
  | { k: "first" | "last"; n: number }
  | { k: "all" | "rest" | "both" }
  | { k: "size"; w: number; h: number; def: boolean; doubtful: boolean; said: string }
  | { k: "type"; type: string }
  | { k: "room"; room: string };

type Tok =
  | { t: "sep"; nl: boolean }
  | { t: "target"; v: Target; to?: boolean; weak?: boolean }
  | { t: "spec"; v: Spec; def?: boolean }
  | { t: "num"; n: number; unit: AiUnit }
  /** «ارتفاع التاني 90»: the number comes later. */
  | { t: "dim"; v: Dim }
  | { t: "except" | "remove" | "without" | "nor" | "no" | "old" | "from" | "verb" | "them" | "add" | "fill" }
  | { t: "word"; w: string };

const COUNT_WORDS: Record<string, number> = { واحد: 1, واحده: 1, اتنين: 2, اثنين: 2, تلاته: 3, ثلاثه: 3, تلات: 3, اربعه: 4, اربع: 4, خمسه: 5, خمس: 5, سته: 6, ست: 6, سبعه: 7, سبع: 7, تمانيه: 8, تمن: 8, تسعه: 9, عشره: 10 };
const COUNT = `\\d{1,3}|${Object.keys(COUNT_WORDS).join("|")}`;
const countOf = (w: string) => (/^\d+$/.test(w) ? Number(w) : (COUNT_WORDS[w] ?? 0));

const ORDINALS: [string, number][] = [
  ["اول|اولاني|اولانيه", 1],
  ["تاني|تانيه|ثاني|ثانيه", 2],
  ["تالت|تالته|ثالث|ثالثه", 3],
  ["رابع|رابعه", 4],
  ["خامس|خامسه", 5],
  ["سادس|سادسه|ساتت", 6],
  ["سابع|سابعه", 7],
  ["تامن|تامنه|ثامن|ثامنه", 8],
  ["تاسع|تاسعه", 9],
  ["عاشر|عاشره", 10],
];
const ORD = ORDINALS.map(([w]) => w).join("|");
const ordOf = (w: string) => ORDINALS.find(([x]) => x.split("|").includes(w))?.[1] ?? 0;
/** A room as customers write it; its spelling on the draft stays as it was. */
const ROOMS = "صاله|مطبخ|حمام|بلكونه|ريسبشن|رسيبشن|ليفنج|ليفينج|سفره|مكتب|سلم|منور|روف|تراس|جراج|مدخل|صالون|انتريه|اوضه(?: ال)?(?: ?(?:نوم|اطفال|معيشه|سفره|ماستر|بنات|ولاد))?|غرفه(?: ال)?(?: ?(?:نوم|اطفال|معيشه|سفره|ماستر))?";

const NUM = "\\d+(?:\\.\\d+)?";
const UNIT = "مم|ملي|مللي|mm|سم|سنتي|سنتيمتر|cm|متر|م|m";
const unitOf = (u?: string): AiUnit => (!u ? "" : /^(مم|ملي|مللي|mm)$/.test(u) ? "mm" : /^(سم|سنتي|سنتيمتر|cm)$/.test(u) ? "cm" : "m");
const END = "(?![\\p{L}\\p{N}])";
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
const VERB_IN = "(?:\\s*(?:يبقي|تبقي|بقي|بقت|خليه|خليها|ل|الي|ب))?";

type Rule = [RegExp, (m: RegExpMatchArray, p: string) => Tok];

/** The words this company's settings know, longest first. */
function rulesFor(cfg: QuoteConfig, drafts: DraftLine[]): Rule[] {
  // «والتاني», «بسلك», «للكل», «الأخير»: what is stuck on a word.
  const rule = (src: string, make: Rule[1]): Rule => [new RegExp(`((?:و|ف)?\\s*(?:بال|لل|ال|ب|ل)?)(?:${src})${END}`, "uy"), (m, p) => make(m, p)];
  const spec = (v: Spec): Tok => ({ t: "spec", v });
  const note = (k: NoteKind, text: string, more: Spec = {}): Tok => spec({ notes: { [k]: text }, ...more });
  const longest = (names: string[]) => [...new Set(names)].filter((x) => x.trim()).sort((a, b) => b.length - a.length);
  const to = (p: string) => /ل/.test(p.replace("ال", ""));
  const target = (v: Target, p: string, weak = false): Tok => ({ t: "target", v, to: to(p) || undefined, weak: weak || undefined });
  const mm = (n: string, u?: string) => toMm(Number(n), unitOf(u));
  const profileColors = [...new Set(cfg.priceLists.flatMap((l) => l.profileColors.map((c) => c.name)))];
  const both = new Set(profileColors.map(fold));
  const sash = cfg.types.find((x) => isSashType(cfg, x));
  const tilt = cfg.types.find((x) => isTiltTurnType(cfg, x));
  const plain = (re: RegExp) => cfg.types.find((x) => fold(x) !== "" && re.test(fold(x)) && !isSashType(cfg, x) && !isTiltTurnType(cfg, x));
  const typeRule = (src: string, type: string | undefined): Rule[] => (type ? [rule(src, (_, p) => ({ t: "spec", v: { type }, def: /ال|لل/.test(p) || undefined }))] : []);
  const size = (m: RegExpMatchArray, p: string): Tok => {
    const unit = m[3] ? unitOf(m[3]) : unitOf(m[5]);
    const [w, h] = [toMm(Number(m[2]), unit), toMm(Number(m[4]), m[5] ? unitOf(m[5]) : unit)];
    return target({ k: "size", w: w.mm, h: h.mm, def: /ال|لل/.test(p), doubtful: w.doubtful || h.doubtful, said: `${m[2]}×${m[4]}` }, p);
  };
  const dim = (k: "width" | "height") => (m: RegExpMatchArray) => {
    const v = mm(m[2], m[3]);
    return spec({ [k]: v.mm, ...(v.doubtful ? { doubtful: true } : {}) });
  };
  const side = (w?: string) => (!w ? "" : /يمين/.test(w) ? "يمين" : "شمال");

  return [
    [/¶/y, () => ({ t: "sep", nl: true })],
    [/\|/y, () => ({ t: "sep", nl: false })],
    [/§(\d+)/y, (m) => target({ k: "at", list: [Number(m[1]) - 1] }, "", true)],
    // Shape phrases first: they hold numbers and words that mean other things alone.
    rule("(?:بدون|من غير)\\s+جورجي\\S*", () => spec({ georgian: false, notes: { georgian: "" } })),
    rule("جورجي\\S*(?:\\s+(\\d)\\s*(?:في|x)\\s*(\\d))?", (m) => spec({ georgian: true, ...(m[2] ? { notes: { georgian: `جورجيا ${m[2]} في ${m[3]}` } } : {}) })),
    rule("شفاط((?:\\s+(?:مربع|مدور|داير|دايري|في|من|علي|(?:ال)?فوق|(?:ال)?تحت|(?:ال|ع ?ال)?يمين|(?:ال|ع ?ال)?شمال|\\d{2}|سم))*)", (m) => {
      const w = m[2] ?? "";
      const n = w.match(/\d{2}/)?.[0];
      const shape = /مدور|داير/.test(w) ? "مدور" : /مربع/.test(w) || n ? "مربع" : "";
      const text = ["شفاط", shape, shape === "مربع" ? n : "", /فوق/.test(w) ? "فوق" : /تحت/.test(w) ? "تحت" : "", side(w.match(/يمين|شمال/)?.[0])].filter(Boolean).join(" ");
      return note("fan", text, /فوق|تحت/.test(w) && /يمين|شمال/.test(w) ? {} : { doubt: "الشفاط فوق ولا تحت؟ يمين ولا شمال؟" });
    }),
    rule("مفصلات(?:ه|ها)?\\s*(?:علي\\s+|ع\\s+|من\\s+)?(?:ال|عال)?(يمين|شمال|يسار)", (m) => note("hinge", `مفصلات ${side(m[2])}`)),
    rule(`ثابت\\s+(?:من\\s+)?(فوق|تحت)(?:\\s+(?:ب?ارتفاع\\S*\\s+)?(${NUM})\\s*(?:سم)?)?(?:\\s+مقسوم\\s*(?:علي\\s+|ل)?([23]))?`, (m) =>
      note(m[2] === "فوق" ? "above" : "below", ["ثابت", m[2], m[3], m[4] ? `مقسوم ${m[4]}` : ""].filter(Boolean).join(" "), m[3] ? {} : { doubt: "الثابت ارتفاعه كام؟" }),
    ),
    rule(`(?:ضلفه\\s+)?(?:ال)?صغيره\\s*(?:ارتفاع\\S*\\s+)?(${NUM})\\s*(?:سم)?`, (m) => note("inner", `الضلفة الصغيرة ${m[2]}`)),
    rule("ضلفه\\s+كامله", () => note("inner", "ضلفة كاملة")),
    rule("تلت\\s+و?\\s*(?:ال)?تلتين", () => note("inner", "تلت وتلتين")),
    rule("تلتين\\s+و?\\s*(?:ال)?تلت", () => note("inner", "تلتين وتلت")),
    ...(sash ? typeRule("ضلفه?\\S*\\s+(?:داخل|جوه|جوا|في)\\s+(?:ال)?ضلفه?\\S*", sash) : []),
    rule("(?:ارتفاع\\s+|طول\\s+)?(?:ال)?عدل\\s*(?:تحت الدوران\\s*)?(\\d+(?:\\.\\d+)?)\\s*(?:سم)?", (m) => note("straight", `ارتفاع العدل ${m[2]}`)),
    rule("(?:فاصل\\s+(?:ال)?زجاج|عرضيه)\\s*(\\d+)\\s*(?:سم)?", (m) => note("bar", `فاصل زجاج ${m[2]}`)),
    rule("(?:ب?يفتح|تفتح|بتفتح|فتح)\\S*\\s+(?:ل ?بره|لبرا|بره|للخارج)", () => note("out", "بيفتح لبره")),
    rule("ضلفتين", () => note("sashes", "ضلفتين")),
    rule("([234]|تلات|ثلاث|اربع)\\s*ضلف", (m) => note("sashes", `${countOf(m[2]) || m[2]} ضلف`)),
    rule("ضلفه\\s+واحده", () => note("sashes", "")),
    rule("(?:جمب|جنب)\\s+بعض", () => note("side", "جمب بعض")),
    rule("فوق\\s+بعض", () => note("side", "")),
    // Meshes. «سلك بليسيه» before «سلك».
    rule("(?:سلك\\s+)?بليسي?ه\\s*(?:و|مع|x)?\\s*(?:ال)?بلاك\\s*اوت", () => spec({ mesh: "plisseBlackout" })),
    rule("بلاك\\s*اوت", () => spec({ mesh: "blackout" })),
    rule("(?:سلك\\s+)?بليسي?ه\\s+(?:ب ?)?(?:2\\s*يد|اتنين\\s+يد|يدين|بيدين|ايدين)", () => spec({ mesh: "plisse2" })),
    rule("(?:سلك\\s+)?بليسي?ه\\s+(?:ب ?)?(?:1\\s*يد|يد\\s+واحده|واحد\\s+يد|بيد|يد)", () => spec({ mesh: "plisse" })),
    rule("(?:سلك\\s+)?بليسي?ه", () => spec({ mesh: "plisse", doubt: PLISSE_DOUBT })),
    rule("(?:سلك|شبك|ناموسيه)\\s+(?:ال)?ثابت|ثابت\\s+سلك", () => spec({ mesh: "fixed" })),
    rule("(?:سلك|شبك|ناموسيه)\\s+(?:ال)?(?:جرار|سحاب|متحرك)", () => spec({ mesh: "sliding" })),
    rule("سلك|شبك|ناموسيه|سلوك", () => spec({ mesh: "plain" })),
    rule("دوران\\s+(?:ال)?ثابت", () => spec({ turn: "fixed" })),
    rule("دوران\\s+(?:ال)?متحرك", () => spec({ turn: "moving" })),
    rule("دوران", () => spec({ turn: "fixed", doubt: TURN_DOUBT })),
    rule("(?:([1-9]|اتنين|تلاته)\\s+)?(?:(?:اوكر|اكر|مقبض|مقابض|يد)\\S*\\s+)?(سوبر\\s+)?جامبو", (m) => {
      const n = m[2] ? countOf(m[2]) : /(?:اوكر|اكر)تين|مقبضين/.test(m[0]) ? 2 : 0;
      return spec({ handle: m[3] ? "superJumbo" : "jumbo", ...(n ? { handleCount: n } : {}) });
    }),
    rule("(?:اوكر|اكر|مقبض)\\S*\\s+(?:ال)?عادي\\S*", () => spec({ handle: "none" })),
    rule("(?:زجاج\\s+|ازاز\\s+)?(?:دبل|دابل|دوبل|double)(?:\\s*(?:جلاس|glass|زجاج))?", () => spec({ glass: "double" })),
    rule("(?:زجاج\\s+|ازاز\\s+)?(?:سنجل|سينجل|single)(?:\\s*(?:جلاس|glass|زجاج))?", () => spec({ glass: "single" })),
    rule("بانل|بانوه|بانيه|صاج|حشو", () => spec({ glass: "panel" })),
    ...longest(allGlassColors(cfg)).map((c) => rule(`${both.has(fold(c)) ? "(?:زجاج|ازاز)" : "(?:(?:زجاج|ازاز)(?:ه|ها)?\\s+)?"}\\s*(?:ال)?${esc(fold(c))}`, () => spec({ glassColor: c }))),
    // A size, then everything else with a number in it.
    [new RegExp(`((?:و|ف)?\\s*(?:بال|لل|ال|ل|ب)?\\s*)(?:مقاس\\s+)?(${NUM})\\s*(${UNIT})?\\s*(?:x|في)\\s*(${NUM})\\s*(?:(${UNIT})${END})?`, "uy"), size],
    rule(`عرض(?:ه|ها)?${VERB_IN}\\s*(${NUM})\\s*(?:(${UNIT})${END})?`, dim("width")),
    rule(`(?:ارتفاع|طول)(?:ه|ها)?${VERB_IN}\\s*(${NUM})\\s*(?:(${UNIT})${END})?`, dim("height")),
    rule("(عرض|ارتفاع|طول)(?:ه|ها)?", (m) => ({ t: "dim", v: m[2] === "عرض" ? "width" : "height" })),
    rule("سعر\\s+(?:ال)?متر", () => ({ t: "dim", v: "price" })),
    rule(`عدد(?:ه|ها|هم)?${VERB_IN}\\s*(${COUNT})`, (m) => spec({ count: countOf(m[2]) })),
    rule(`(?:سعر\\s+)?(?:ال)?متر${VERB_IN}\\s*(\\d{3,}(?:\\.\\d+)?)\\s*(?:جنيه|ج)?`, (m) => spec({ price: Number(m[2]) })),
    // Which line.
    rule(`من\\s+(?:رقم\\s+)?(?:ال)?(\\d{1,2}|${ORD})\\s+(?:الي\\s+|لحد\\s+|لغايه\\s+|ل ?)(?:رقم\\s+)?(?:ل|ال)?(\\d{1,2}|${ORD})`, (m) => {
      const [a, b] = [m[2], m[3]].map((x) => (/^\d/.test(x) ? Number(x) : ordOf(x)));
      return target({ k: "at", list: Array.from({ length: Math.max(0, Math.min(200, b - a + 1)) }, (_, i) => a - 1 + i) }, "");
    }),
    [
      new RegExp(`((?:و|ف)?\\s*ل?)(اول|اخر)\\s+(?:(\\d{1,2}|${Object.keys(COUNT_WORDS).join("|")})(?:\\s+(?:شباك|شبابيك|بنود|سطور))?(?!\\s*(?:x|\\.))|(شباكين|بندين|سطرين))${END}`, "uy"),
      (m, p) => target({ k: m[2] === "اول" ? "first" : "last", n: m[4] ? 2 : countOf(m[3]) }, p),
    ],
    rule("اخر\\s+(?:شباك|بند|سطر)|(?:شباك\\s+|بند\\s+|سطر\\s+)?(?:ال)?(?:اخير|اخيره|اخراني|اخرانيه)", (_, p) => target({ k: "last", n: 1 }, p)),
    [new RegExp(`((?:و|ف)?\\s*(?:بال|لل|ال|ل)\\s*)(?:شباك\\s+(?:ال)?|بند\\s+(?:ال)?|سطر\\s+(?:ال)?|باب\\s+(?:ال)?)?(${ORD})${END}`, "uy"), (m, p) => target({ k: "at", list: [ordOf(m[2]) - 1] }, p)],
    [new RegExp(`((?:و|ف)?\\s*)(${ORD})\\s+(?:شباك|بند|سطر|واحد|واحده)${END}`, "uy"), (m, p) => target({ k: "at", list: [ordOf(m[2]) - 1] }, p)],
    // «رقم 2 و 3»
    rule("(?:شبابيك|شباك|بنود|ارقام|رقم)\\s*(\\d{1,2}(?:(?:\\s+و?\\s*|و\\s*)\\d{1,2}){1,7})(?!\\d|\\s*(?:x|في\\s|\\.\\d))", (m, p) => target({ k: "at", list: m[2].match(/\d+/g)!.map((n) => Number(n) - 1) }, p)),
    rule(`(?:شباك|بند|سطر|رقم|نمره)\\s*(?:رقم|نمره)?\\s*(\\d{1,2})(?!\\d|\\s*(?:x|في|${UNIT})${END})(?!\\.\\d)`, (m, p) => target({ k: "at", list: [Number(m[2]) - 1] }, p)),
    rule("(?:كل|جميع)\\s+(?:ال)?(?:شبابيك|بنود|سطور|مقاسات)|كل|كله|كلها|كلهم|جميع|شبابيك\\s+كلها|كلو", (_, p) => target({ k: "all" }, p)),
    rule("باقي(?:\\s+(?:ال)?(?:شبابيك|بنود|سطور))?|باقيين", (_, p) => target({ k: "rest" }, p)),
    rule("اتنين", (_, p) => (/ال|لل/.test(p) ? target({ k: "both" }, p) : { t: "word", w: "اتنين" })),
    // Window types, then the profile and its colours.
    ...(tilt ? typeRule("مفصل\\S*\\s*(?:و\\s*)?(?:ال)?قلاب|قلاب\\s*(?:و\\s*)?(?:ال)?مفصل\\S*", tilt) : []),
    ...longest(cfg.types).flatMap((x) => typeRule(esc(fold(x)), x)),
    ...typeRule("جراره|سحاب|سلايد|سلايدنج", plain(/جرار|سحاب/)),
    ...typeRule("مفصلي|مفصله", plain(/مفصل/)),
    ...typeRule("قلابه", plain(/قلاب/)),
    ...longest(profilesOf(cfg)).map((x) => rule(`(?:قطاع\\s+)?${esc(fold(x))}`, () => spec({ profile: x }))),
    // «زجاج أبيض» when white is not one of our glass colours: not the profile's white.
    rule(`(?:زجاج|ازاز)(?:ه|ها)?\\s+(?:ال)?(?:${longest(profileColors).map((x) => esc(fold(x))).join("|") || "§§"})`, (m) => ({ t: "word", w: m[0].trim() })),
    ...longest(profileColors).map((x) => rule(esc(fold(x)), () => spec({ profileColor: x }))),
    rule(ROOMS, (m) => {
      const room = m[0].trim().replace(/^(?:و|ف)?\s*(?:بال|لل|ال|ب(?!لكون)|ل(?!يف))?/, "");
      return drafts.some((d) => roomOf(d).includes(room)) ? target({ k: "room", room }, "") : spec({ location: room });
    }),
    // The rest of the sentence.
    rule("ما\\s*عدا|عدا|الا|باستثناء|بخلاف", () => ({ t: "except" })),
    rule("من\\s+غير|بدون|بلاش|من\\s+دون|مفيش|مفيهوش|مفيهاش|ملوش|مالوش|ملهاش|مالهاش", () => ({ t: "without" })),
    rule("شيل|شيله|شيلها|شيلهم|شيلي|شيلولي|الغي|الغيه|الغيها|احذف|احذفه|امسح|امسحه|نشيل", () => ({ t: "remove" })),
    rule("بدل(?:\\s+(?:من|ما\\s+(?:هو|هي)))?|مكان|مش|وليس", () => ({ t: "old" })),
    rule("من", () => ({ t: "from" })),
    [new RegExp(`ولا${END}`, "uy"), () => ({ t: "nor" })],
    [new RegExp(`(?:لا|لاء|لاه)${END}`, "uy"), () => ({ t: "no" })],
    rule("خليهم|يبقوا|تبقوا|دول|كانوا", () => ({ t: "them" })),
    rule("خلي|خليه|خليها|خلوه|خل|يبقي|تبقي|بقي|بقت|غيره|غيرها|غيري|عدل|عدله|عدلها|عدلي|حوله|حولها|حول|اغير|نغير|هغير|اخلي|نخلي|يكون|تكون|هيبقي|هيكون|هتبقي|اعمله|اعملها", () => ({ t: "verb" })),
    rule("ضيف|ضيفي|زود|زودي|زوده|زودلي|ضيفلي|حط|حطي|حطله|كمان|برضه|اضافه", () => ({ t: "add" })),
    rule(
      "عايز|عايزه|عاوز|عاوزه|عايزين|محتاج|محتاجين|ده|دي|دا|هو|هي|هم|هيكون|فيه|فيها|فيهم|ليه|ليها|له|لها|يا|باشمهندس|بشمهندس|هندسه|نوع|نوعه|نوعها|مقاس|مقاسه|مقاسها|مقاسات|توصيف|مواصفات|زجاج|زجاجه|زجاجها|ازاز|جلاس|لون|لونه|لونها|قطاع|قطاعه|بتاع|بتاعه|بتاعت|بتاعته|مع|علي|عليه|عليها|عليهم|ع|في|و|ب|ل|لو سمحت|سمحت|تمام|طيب|اه|ايوه|بس|فقط|شباك|شبابيك|الي|واحد|كده|اللي|انا|قصدي|اقصد|معلش|عندي|نفس|نفسه|زي ما هو|زي ما هي|زي ماهو|يا ريت|ياريت|سعر",
      () => ({ t: "fill" }),
    ),
    [new RegExp(`((?:و|ف)?\\s*(?:ب|ل)?\\s*)(${NUM})\\s*(?:(${UNIT})${END})?`, "uy"), (m) => ({ t: "num", n: Number(m[2]), unit: unitOf(m[3]) })],
    [/[^\s|¶]+/y, (m) => ({ t: "word", w: m[0] })],
  ];
}

const PLISSE_DOUBT = "البليسيه 1 يد ولا 2 يد؟";
const TURN_DOUBT = "الدوران ثابت ولا متحرك؟";
const MESH_DOUBT = "نوع السلك إيه؟";
const roomOf = (d: DraftLine) => fold(d.location).replace(/(^|\s)ال/g, "$1");

function lex(text: string, cfg: QuoteConfig, drafts: DraftLine[]): Tok[] {
  const s = tidy(text);
  const rules = rulesFor(cfg, drafts);
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === " ") {
      i++;
      continue;
    }
    for (const [re, make] of rules) {
      re.lastIndex = i;
      const m = re.exec(s);
      if (!m || !m[0]) continue;
      out.push(make(m, m[1] ?? ""));
      i += m[0].length;
      break;
    }
  }
  // «لا، التاني جرار» opens an answer; «لا سلك» takes something off, so it is left to the AI.
  for (const [at, x] of out.entries()) {
    if (x.t !== "no") continue;
    const next = out[at + 1];
    const opens = out.slice(0, at).every((y) => y.t === "sep" || y.t === "fill");
    out[at] = opens && !(next?.t === "spec" && without(next.v)) ? { t: "fill" } : { t: "word", w: "لا" };
  }
  // «غير»: «غير التاني لمفصلي» changes it; «كله دبل غير الأخير» leaves it out.
  return out.map((x, at) => {
    if (x.t !== "word" || !/^[وف]?غير$/.test(x.w)) return x;
    const before = out.slice(0, at).filter((y) => y.t !== "sep" && y.t !== "fill");
    const after = out.slice(at + 1).filter((y) => y.t !== "fill");
    const rest = after.slice(after.findIndex((y) => y.t !== "target") >>> 0);
    return before.length && after[0]?.t === "target" && (!rest.length || rest[0].t === "sep") ? { t: "except" } : { t: "verb" };
  });
}

// ---------- sentences ----------

interface Clause {
  targets: Target[];
  except: Target[];
  spec: Spec;
  remove: boolean;
  /** Anything said about the lines yet? */
  has: boolean;
  /** «دبل للأول»: the lines came after what is said about them. */
  trailing: boolean;
  num?: { n: number; unit: AiUnit };
  dim?: Dim;
  /** Said to be left behind («مش جرار»): what must be said instead. */
  swapped?: (keyof Spec)[];
  old?: { n?: number; size?: Extract<Target, { k: "size" }>; type?: string };
  verb: boolean;
  them: boolean;
  every?: boolean;
  weak: boolean;
}
const blank = (): Clause => ({ targets: [], except: [], spec: {}, remove: false, has: false, trailing: false, verb: false, them: false, weak: false });

/** Adds what is said to a clause; false when it contradicts what it already says. */
function merge(a: Spec, b: Spec): boolean {
  let ok = true;
  for (const [k, v] of Object.entries(b) as [keyof Spec, never][]) {
    if (k === "notes") {
      for (const [n, t] of Object.entries(b.notes!)) {
        if (a.notes?.[n as NoteKind] !== undefined && a.notes[n as NoteKind] !== t) ok = false;
        a.notes = { ...a.notes, [n]: t };
      }
    } else if (k === "doubt") a.doubt = [a.doubt, v].filter(Boolean).join(" · ");
    else if (k === "mesh" && a.mesh === "plain") a.mesh = v;
    else if (k === "mesh" && a.mesh && (v as string) === "plain") continue;
    else {
      if (a[k] !== undefined && a[k] !== v) ok = false;
      a[k] = v;
    }
  }
  return ok;
}

/** «شيل السلك», «من غير جورجيا»: what the words after it lose. Null when that can't be taken off. */
function without(s: Spec): Spec | null {
  if (s.mesh) return { mesh: "none" };
  if (s.turn) return { turn: "none", notes: { straight: "" } };
  if (s.handle) return { handle: "none" };
  if (s.georgian) return { georgian: false, notes: { georgian: "" } };
  if (s.notes) return { notes: Object.fromEntries(Object.keys(s.notes).map((k) => [k, ""])) };
  return null;
}

/** The message as clauses, or null when two things in it contradict each other. */
function parse(toks: Tok[], drafts: DraftLine[]): Clause[] | null {
  const out: Clause[] = [];
  let c = blank();
  const push = () => {
    if (c.targets.length || c.has || c.remove || c.num) out.push(c);
    c = blank();
  };
  let pending: "old" | "without" | "remove" | null = null;
  let excepting = false;
  let sep = false;
  let verbNow = false;
  /** Is the next thing said (past fillers) about a line, rather than another line or the end? */
  const specNext = (i: number) => {
    for (const x of toks.slice(i + 1)) {
      if (x.t === "fill" || x.t === "from" || x.t === "dim" || x.t === "verb" || x.t === "add" || x.t === "them") continue;
      return x.t === "spec" || x.t === "num" || x.t === "without" || x.t === "remove";
    }
    return false;
  };
  let ok = true;
  /** Something was just taken off («من غير سلك»): «ولا جورجيا» goes with it. */
  let off = false;
  const say = (s: Spec) => {
    if (excepting && c.has) {
      // «كله دبل ما عدا الأخير سنجل»: the last one gets its own.
      const mine = c.except.slice();
      push();
      c.targets = mine;
    } else if (c.trailing) push();
    excepting = false;
    c.has = true;
    ok = merge(c.spec, s) && ok;
  };
  for (const [i, x] of toks.entries()) {
    switch (x.t) {
      case "sep":
        sep = true;
        if (pending === "remove" && c.targets.length) push();
        pending = null;
        continue;
      case "fill":
        continue;
      case "from": {
        // «من جرار لمفصلي»
        const [a, b] = [toks[i + 1], toks[i + 2]];
        if (a?.t === "spec" && b?.t === "spec" && Object.keys(a.v)[0] === Object.keys(b.v)[0]) pending = "old";
        continue;
      }
      case "nor":
        if (!off) return null;
        pending = "without";
        continue;
      case "dim":
        if (c.dim && c.dim !== x.v) return null;
        c.dim = x.v;
        continue;
      case "verb":
      case "add":
        // «شيل التاني وخلي الأول ثابت»
        if (c.remove && c.targets.length) {
          push();
          pending = null;
        }
        c.verb = c.verb || x.t === "verb";
        verbNow = x.t === "verb";
        continue;
      case "them":
        c.them = true;
        c.verb = true;
        verbNow = true;
        continue;
      case "except":
        excepting = true;
        continue;
      case "old":
        pending = "old";
        continue;
      case "without":
        pending = "without";
        continue;
      case "remove":
        if (c.has || c.remove) push();
        pending = "remove";
        c.remove = true;
        continue;
      case "num":
        if (pending === "old") c.old = { ...c.old, n: x.n };
        else if (c.num) return null;
        else {
          if (c.trailing) push();
          c.num = { n: x.n, unit: x.unit };
          c.has = true;
        }
        pending = null;
        break;
      case "spec": {
        const next = toks[i + 1];
        if (pending === "old") {
          if (x.v.type) c.old = { ...c.old, type: x.v.type };
          c.swapped = [...(c.swapped ?? []), ...(Object.keys(x.v) as (keyof Spec)[]).filter((k) => k !== "doubt")];
        } else if (pending) {
          const less = without(x.v);
          if (!less) return null;
          c.remove = false;
          say(less);
          off = true;
          if (next?.t === "spec" && without(next.v)) {
            // «شيل السلك والجورجيا» takes both off; «من غير سلك وجورجيا» can mean either.
            if (pending === "without") return null;
            c.remove = true;
            break;
          }
          pending = null;
          break;
        } else if (x.def && x.v.type && !c.targets.length && !c.has && specNext(next?.t === "target" && next.v.k === "all" ? i + 1 : i) && drafts.some((d) => d.type === x.v.type)) {
          // «الجرار كله بسلك», «خلي الجرار مفصلي»
          c.targets.push({ k: "type", type: x.v.type });
        } else {
          say(x.v);
          off = false;
        }
        pending = null;
        break;
      }
      case "target": {
        const v = x.v;
        if (pending === "old") {
          if (v.k === "size") c.old = { ...c.old, size: v };
          pending = null;
          break;
        }
        // «كل الجرار», «الجرار كله»: every line of that type, not every line.
        if (v.k === "all") {
          const next = toks[i + 1];
          if (next?.t === "spec" && next.def && next.v.type && drafts.some((d) => d.type === next.v.type) && specNext(i + 1)) break;
          // «الأول والتاني كل واحد عدد 2», «الـ 120×150 كلهم جرار»
          if (c.targets.length && !c.has) {
            c.every = true;
            break;
          }
        }
        if (excepting && !(sep && specNext(i))) {
          c.except.push(v);
          break;
        }
        excepting = false;
        const value =
          v.k === "size" &&
          !v.def &&
          c.targets.length > 0 &&
          !c.trailing &&
          c.spec.width === undefined &&
          !(sep && specNext(i)) &&
          (c.targets.some((y) => y.k !== "size") || verbNow || (!sep && !c.has));
        if (value && v.k === "size") {
          say({ width: v.w, height: v.h, ...(v.doubtful ? { doubtful: true } : {}) });
          break;
        }
        if (c.remove && c.targets.length && specNext(i)) {
          push();
          pending = null;
          c.targets.push(v);
        } else if (!c.has) c.targets.push(v);
        else if (!c.targets.length && (x.to || !specNext(i))) {
          c.targets.push(v);
          c.trailing = true;
        } else if (c.trailing && !specNext(i)) c.targets.push(v);
        else {
          const verb = c.verb && !c.targets.length && !c.has;
          push();
          c.targets.push(v);
          c.verb = verb;
        }
        c.weak = c.weak || !!x.weak;
        break;
      }
      case "word":
        continue;
    }
    sep = false;
    verbNow = false;
  }
  push();
  // «التاني مش جرار» and nothing instead: not something to act on.
  if (out.some((y) => y.swapped?.some((k) => y.spec[k] === undefined && !(k === "georgian" && y.spec.notes)))) return null;
  return ok ? out : null;
}

// ---------- which lines ----------

const near = (a: number, b: number) => Math.abs(a - b) <= 1;
const sameSize = (d: DraftLine, t: { w: number; h: number }) => near(d.width, t.w) && near(d.height, t.h);

/** Lines named in a clause; "out" when a number is past the end of the draft. */
function linesOf(t: Target, drafts: DraftLine[]): number[] | "out" {
  const all = drafts.map((_, i) => i);
  switch (t.k) {
    case "at":
      return t.list.length && t.list.every((i) => i >= 0 && i < drafts.length) ? t.list : "out";
    case "first":
      return t.n > 0 && t.n <= drafts.length ? all.slice(0, t.n) : "out";
    case "last":
      return t.n > 0 && t.n <= drafts.length ? all.slice(-t.n) : "out";
    case "both":
      return drafts.length === 2 ? all : "out";
    case "all":
    case "rest":
      return all;
    case "size":
      return all.filter((i) => sameSize(drafts[i], t));
    case "type":
      return all.filter((i) => drafts[i].type === t.type);
    case "room":
      return all.filter((i) => roomOf(drafts[i]).includes(t.room));
  }
}

const HEADER_ONLY: (keyof Spec)[] = ["profile", "profileColor"];
const onlyHeader = (s: Spec) => Object.keys(s).length > 0 && Object.keys(s).every((k) => HEADER_ONLY.includes(k as keyof Spec));

/**
 * What a message says about the draft. `hints`: answers to the questions it
 * already raised. Give it only a draft that has lines.
 */
export function readEdit(text: string, drafts: DraftLine[], cfg: QuoteConfig, hints: Hints = {}): EditRead {
  if (!drafts.length || hints.mode === "new") return { kind: "none" };
  const toks = lex(text, cfg, drafts);
  const words = toks.filter((x) => x.t === "word");
  const sizes = toks.flatMap((x) => (x.t === "target" && x.v.k === "size" ? [x.v] : []));
  const matched = sizes.filter((v) => drafts.some((d) => sameSize(d, v)));
  const strongTarget = toks.some((x) => x.t === "target" && x.v.k !== "size" && !x.weak);
  const verb = toks.some((x) => x.t === "verb" || x.t === "them" || x.t === "remove" || x.t === "old" || x.t === "except") || sizes.some((v) => v.def);
  const strong = strongTarget || verb;
  const said = toks.some((x) => x.t === "spec" || x.t === "remove" || x.t === "num") || (sizes.length > 0 && strong);
  // «ضيف شباك 120×150», «وكمان 100×80»: another window.
  const adds = toks.some((x) => x.t === "add") && !strong;
  if (!said && !(strongTarget && words.length)) return { kind: "none" };
  // Sizes that are not on the draft and nothing pointing at one of its lines: a new order.
  const points = sizes.some((v) => v.def) || toks.some((x) => x.t === "verb" || x.t === "them" || x.t === "remove" || (x.t === "target" && !x.weak && /^(at|first|last)$/.test(x.v.k)));
  if (sizes.length && !matched.length && !points) return { kind: "none" };
  if (sizes.length && adds) return { kind: "none" };
  // Numbers that name no line («عرض 120 ارتفاع 150 جرار»): sizes written another way.
  const measured = toks.some((x) => x.t === "spec" && x.v.width !== undefined) && toks.some((x) => x.t === "spec" && x.v.height !== undefined);
  // «عرض 83 ارتفاع 183 قلاب حمام» is another window too, whatever room the draft has; «الحمام عرض 80 ارتفاع 90» is a change.
  if (measured && !points && !verb && !sizes.length && toks.findIndex((x) => x.t === "spec" && (x.v.width ?? x.v.height) !== undefined) < (toks.findIndex((x) => x.t === "target") >>> 0)) return { kind: "none" };
  if (!strong && !sizes.length && (measured || toks.some((x) => x.t === "num"))) return { kind: "none" };
  // Rows that are no window («عدد 5 أكرة جامبو»), transport, a discount: read as always.
  if (!sizes.length && !strong && words.length && /\d/.test(latinDigits(text)) && !toks.some((x) => x.t === "spec" && !x.v.handle)) return { kind: "none" };
  if (!strong && !sizes.length && toks.some((x) => x.t === "spec" && x.v.handleCount) && toks.every((x) => x.t !== "spec" || x.v.handle || x.v.price)) return { kind: "none" };
  if (sizes.length && !strong && !toks.some((x) => x.t === "spec")) return { kind: "none" };

  // The same size again, or some sizes that are here and some that are not: which is it?
  if (sizes.length && !strong && hints.mode !== "edit") {
    const typed = toks.some((x) => x.t === "spec" && (x.v.type || x.v.count));
    if (matched.length < sizes.length || (typed && matched.some((v) => drafts.some((d) => sameSize(d, v) && (d.type || isLooseDraft(d)))))) return { kind: "ask", ask: { q: "mode" } };
  }
  if (words.length) return { kind: "unclear" };
  if (hints.mode === "edit" && matched.length < sizes.length) return { kind: "unclear" };

  // «مفصلي قلاب / جرار بسلك / ثابت»: one description after another, in the draft's order.
  if (!toks.some((x) => x.t === "target" || x.t === "remove" || x.t === "old" || x.t === "except")) {
    const segs: Tok[][] = [[]];
    for (const x of toks) x.t === "sep" ? segs.push([]) : segs[segs.length - 1].push(x);
    const full = segs.filter((g) => g.some((x) => x.t !== "fill"));
    const types = full.every((g) => g.some((x) => x.t === "spec" && x.v.type));
    const rows = toks.every((x) => x.t !== "sep" || x.nl) && full.length === drafts.length;
    if (full.length > 1 && (types || rows)) {
      if (full.length !== drafts.length && !(hints.inOrder && full.length < drafts.length)) return { kind: "ask", ask: { q: "count", said: full.length, have: drafts.length } };
      const ops: Op[] = [];
      for (const [i, g] of full.entries()) {
        const cs = parse(g, drafts);
        if (!cs || cs.length !== 1 || cs[0].num) return { kind: "unclear" };
        ops.push({ lines: [i], spec: cs[0].spec });
      }
      return { kind: "edit", ops };
    }
  }

  const clauses = parse(toks, drafts);
  if (!clauses?.length) return { kind: "unclear" };
  // «110×90 بدل 100×80»: the first is the new size, the second says which line.
  for (const c of clauses) {
    const [t] = c.targets;
    if (!c.old?.size || c.targets.length !== 1 || t.k !== "size" || c.spec.width !== undefined) continue;
    c.targets = [c.old.size];
    c.spec = { ...c.spec, width: t.w, height: t.h, ...(t.doubtful ? { doubtful: true } : {}) };
    c.has = true;
  }
  // «الأول جرار، دبل»; «سلك للأول وجورجيا»: with no line of its own, it goes on the line before.
  for (const [i, c] of clauses.entries()) {
    if (!c.targets.length && !c.old?.size && !c.old?.type && !c.them && i && !onlyHeader(c.spec)) {
      c.targets = clauses[i - 1].targets;
      c.except = clauses[i - 1].except;
    }
  }
  const ops: Op[] = [];
  let header: Partial<DraftHeader> | undefined;
  const taken = new Set<number>();
  const later: { op: Op; c: Clause }[] = [];
  // The same size said as many times as the draft has it: in their order.
  const used = new Map<string, number>();
  const times = (v: Extract<Target, { k: "size" }>) => clauses.filter((c) => c.targets.some((t) => t.k === "size" && near(t.w, v.w) && near(t.h, v.h))).length;

  for (const [ci, c] of clauses.entries()) {
    if (!c.has && !c.remove) return { kind: "unclear" };
    let lines: number[] = [];
    let targets = c.targets;
    if (!targets.length && c.old?.size) targets = [c.old.size];
    if (!targets.length && c.old?.type) targets = [{ k: "type", type: c.old.type }];
    const key = String(ci);
    if (hints.which?.[key]) lines = hints.which[key];
    else if (!targets.length) {
      if (onlyHeader(c.spec) || drafts.length === 1 || c.them) lines = drafts.map((_, i) => i);
      else return { kind: "ask", ask: { q: "which", why: "none", key, lines: lines.length ? lines : drafts.map((_, i) => i), all: !c.remove } };
    } else {
      for (const t of targets) {
        const got = linesOf(t, drafts);
        if (got === "out") return { kind: "ask", ask: { q: "which", why: "range", key, lines: drafts.map((_, i) => i), all: false } };
        if (t.k === "size") {
          if (!got.length) return { kind: "ask", ask: { q: "which", why: "noSize", key, lines: drafts.map((_, i) => i), all: false, size: t.said } };
          if (got.length > 1) {
            const k = `${t.w}x${t.h}`;
            if (c.every) {
              lines.push(...got);
              continue;
            }
            if (times(t) !== got.length) return { kind: "ask", ask: { q: "which", why: "size", key, lines: got, all: true, size: t.said } };
            const n = used.get(k) ?? 0;
            used.set(k, n + 1);
            lines.push(got[n]);
            continue;
          }
        }
        lines.push(...got);
      }
      // «مفصلي بدل جرار» with no line named, and several are sliding.
      if (!c.targets.length && c.old?.type && lines.length > 1) return { kind: "ask", ask: { q: "which", why: "none", key, lines, all: true } };
      if (!lines.length) return { kind: "ask", ask: { q: "which", why: "none", key, lines: drafts.map((_, i) => i), all: false } };
    }
    for (const t of c.except) {
      const off = linesOf(t, drafts);
      if (off === "out" || !off.length) return { kind: "unclear" };
      lines = lines.filter((i) => !off.includes(i));
    }
    lines = [...new Set(lines)].sort((a, b) => a - b);
    if (!lines.length) return { kind: "unclear" };
    const spec = { ...c.spec };
    if (c.dim && !c.num) return { kind: "unclear" };
    if (c.num) {
      const v = toMm(c.num.n, c.num.unit);
      const old = c.old?.n !== undefined ? toMm(c.old.n, c.num.unit) : null;
      const d = drafts[lines[0]];
      const was = old && lines.length === 1 ? [near(d.width, old.mm), near(d.height, old.mm)] : [false, false];
      const pick: Dim | undefined = c.dim ?? hints.dim ?? (was[0] !== was[1] ? (was[0] ? "width" : "height") : undefined);
      const small = Number.isInteger(c.num.n) && c.num.n <= 20 && !c.num.unit;
      if (!pick) {
        const options: Dim[] = ["width", "height", ...(small ? (["count"] as const) : []), ...(c.num.n >= 1000 && !c.num.unit ? (["price"] as const) : [])];
        return { kind: "ask", ask: { q: "dim", value: String(c.num.n), options } };
      }
      if (pick === "count") spec.count = Math.max(1, Math.round(c.num.n));
      else if (pick === "price") spec.price = c.num.n;
      else Object.assign(spec, { [pick]: v.mm, ...(v.doubtful ? { doubtful: true } : {}) });
    }
    const whole = !c.except.length && (targets.some((t) => t.k === "all") || !targets.length || lines.length === drafts.length);
    // The profile and its colour for the whole order are the draft's own.
    if ((spec.profile || spec.profileColor) && whole) {
      header = { ...header, ...(spec.profile ? { profile: spec.profile } : {}), ...(spec.profileColor ? { profileColor: spec.profileColor } : {}) };
      delete spec.profile;
      delete spec.profileColor;
    }
    // Blackout sold alone has no glass, type or handle: «كله دبل» passes it by.
    if (targets.some((t) => t.k === "all" || t.k === "rest") || c.them) {
      const windows = lines.filter((i) => !isLooseDraft(drafts[i]));
      if (windows.length && !c.remove && spec.count === undefined) lines = windows;
    }
    const op: Op = { lines, spec, ...(c.remove && !c.has ? { remove: true } : {}) };
    if (targets.some((t) => t.k === "rest")) later.push({ op, c });
    else for (const i of lines) taken.add(i);
    if (Object.keys(spec).length || op.remove) ops.push(op);
  }
  // «والباقي ثابت»: the lines nothing else in the message names.
  for (const { op } of later) op.lines = op.lines.filter((i) => !taken.has(i));
  const real = ops.filter((o) => o.lines.length);
  if (!real.length && !header) return { kind: "unclear" };
  // Taking every line off is «مسودة جديدة», not a change.
  if (new Set(real.filter((o) => o.remove).flatMap((o) => o.lines)).size === drafts.length && drafts.length > 1) return { kind: "ask", ask: { q: "which", why: "none", key: "0", lines: drafts.map((_, i) => i), all: false } };
  return { kind: "edit", ops: real, ...(header ? { header } : {}) };
}

/** A change to a line with no draft open («خلي التاني مفصلي» after the quotation was made). */
export function editWithNoDraft(text: string, cfg: QuoteConfig): boolean {
  const toks = lex(text, cfg, []);
  const points = toks.some((x) => x.t === "target" && x.v.k !== "size" && !x.weak && x.v.k !== "all");
  return points && !toks.some((x) => x.t === "word" || (x.t === "target" && x.v.k === "size")) && toks.some((x) => x.t === "spec" || x.t === "remove" || x.t === "num" || x.t === "verb");
}

/** The answer to a question, typed: which lines, or which of the choices. Null when it is not an answer. */
export function readAnswer(ask: Ask, text: string, drafts: DraftLine[], cfg: QuoteConfig): Hints | null {
  const t = tidy(text).replace(/[|¶]/g, " ").trim();
  if (ask.q === "mode") {
    if (/^(لا )?(تعديل|عدل|عدله|عدلها|عدلهم|عدل الموجود|الموجود|الموجودين|نفسه|نفسهم|نفس الشباك|نفس الشبابيك)$/.test(t)) return { mode: "edit" };
    if (/^(لا )?(جديد|جديده|جداد|شباك جديد|شبابيك جديده|بنود جديده|زود|زوده|زودها|زودهم|ضيفه|ضيفها|ضيفهم)$/.test(t)) return { mode: "new" };
    return null;
  }
  if (ask.q === "dim") {
    const said: [Dim, RegExp][] = [["width", /^(ال)?عرض$/], ["height", /^(ال)?(ارتفاع|طول)$/], ["count", /^(ال)?عدد$/], ["price", /^(سعر (ال)?متر|(ال)?سعر|(ال)?متر)$/]];
    const d = said.find(([k, re]) => ask.options.includes(k) && re.test(t));
    return d ? { dim: d[0] } : null;
  }
  if (ask.q === "count") return /^(ايوه|اه|بالترتيب|ايوه بالترتيب|اول \S+|نعم)$/.test(t) && ask.said < ask.have ? { inOrder: true } : null;
  const lines = /^\d{1,2}(\s+(و\s*)?\d{1,2})*$/.test(t) ? t.match(/\d+/g)!.map((n) => Number(n) - 1) : null;
  if (lines) return lines.every((i) => i >= 0 && i < drafts.length) ? { which: { [ask.key]: lines } } : null;
  const toks = lex(text, cfg, drafts).filter((x) => x.t !== "fill" && x.t !== "sep");
  if (!toks.length || !toks.every((x): x is Extract<Tok, { t: "target" }> => x.t === "target")) return null;
  const got = toks.map((x) => (x.v.k === "all" || (x.v.k === "both" && ask.lines.length === 2) ? ask.lines : linesOf(x.v, drafts)));
  if (got.some((g) => g === "out" || !g.length)) return null;
  return { which: { [ask.key]: [...new Set((got as number[][]).flat())] } };
}

// ---------- the change itself ----------

const NOTE_SEP = "، ";
/** Puts a phrase in the notes in place of the one that says the same thing, or takes it off. */
function setNote(notes: string, kind: NoteKind, text: string): string {
  const parts = notes.split(/[،,\n]/).map((x) => x.trim()).filter(Boolean);
  const at = parts.findIndex((p) => kindOfNote(p) === kind);
  const rest = parts.filter((p) => kindOfNote(p) !== kind);
  if (text) rest.splice(at < 0 ? rest.length : at, 0, text);
  return rest.join(NOTE_SEP);
}
/** Shape phrases that mean nothing on the new type come off (the rest of the notes stays). */
function notesForType(notes: string, type: string): string {
  const fam = familyOf(type);
  if (fam === "custom") return notes;
  const hinged = fam === "casement" || fam === "tiltTurn" || fam === "sashInSash";
  const keeps: Partial<Record<NoteKind, boolean>> = { inner: fam === "sashInSash", bar: fam === "sliding", hinge: hinged, out: hinged, side: fam === "tilt" };
  return notes
    .split(/[،,\n]/)
    .map((x) => x.trim())
    .filter((p) => {
      const k = p ? kindOfNote(p) : undefined;
      if (!p || !k) return !!p;
      if (k === "sashes") {
        const n = /ضلفتين/.test(fold(p)) ? 2 : Number(fold(p).match(/\d/)?.[0] ?? 1);
        return n >= SASH_RANGE[fam][0] && n <= SASH_RANGE[fam][1];
      }
      return keeps[k] ?? true;
    })
    .join(NOTE_SEP);
}

const FROM_TOTAL = "سعر المتر محسوب من إجمالي البند";
/** Words of a line's "check this" note that an answer about the same thing settles. */
const SETTLES: [RegExp, (s: Spec) => boolean][] = [
  [/يد|بليسيه|سلك/, (s) => s.mesh !== undefined],
  [/دوران/, (s) => s.turn !== undefined],
  [/شفاط/, (s) => s.notes?.fan !== undefined],
  [/مفصلات/, (s) => s.notes?.hinge !== undefined],
  [/ثابت/, (s) => s.notes?.above !== undefined || s.notes?.below !== undefined],
  [/زجاج/, (s) => s.glass !== undefined || s.glassColor !== undefined],
  [/نوع/, (s) => s.type !== undefined],
  [/مقاس|عرض|ارتفاع|رقم/, (s) => s.width !== undefined || s.height !== undefined],
  [/عدد/, (s) => s.count !== undefined],
];

/** One line with what was said about it. The rest of the line stays as it is. */
export function applySpec(d: DraftLine, s: Spec, cfg: QuoteConfig, header: DraftHeader): DraftLine {
  let n = d;
  const doubts = s.doubt ? s.doubt.split(" · ") : [];
  if (s.type && s.type !== n.type) {
    n = setDraftType(n, s.type, cfg);
    n = { ...n, notes: notesForType(n.notes, s.type) };
    // The window changed but its mesh was not mentioned: a sliding mesh on it is worth a look.
    if (n.mesh === "sliding" && s.mesh === undefined && familyOf(s.type) !== "sliding" && d.type) doubts.push("السلك لسه جرار، يفضل كده؟");
  }
  const loose = isLooseDraft(n);
  const p: Partial<DraftLine> = {};
  if (s.width !== undefined) p.width = s.width;
  if (s.height !== undefined) p.height = s.height;
  if (s.width !== undefined || s.height !== undefined) p.written = undefined;
  if (s.count !== undefined) p.count = Math.max(1, Math.round(s.count));
  if (s.location !== undefined) p.location = s.location;
  if (s.price !== undefined) {
    p[loose ? "plissePrice" : "price"] = s.price;
    p.rowTotal = undefined;
  }
  if (!loose) {
    if (s.glass) p.glass = s.glass;
    if (s.glassColor) p.glassColor = s.glassColor;
    // A colour said for a panel means glass: which one is not said, so it is asked for.
    if (s.glassColor && !s.glass && n.glass === "panel") p.glass = "";
    if (s.georgian !== undefined) p.georgian = s.georgian;
    if (s.turn !== undefined && !(s.doubt?.includes(TURN_DOUBT) && n.turn !== "none")) {
      p.turn = s.turn;
      if (s.turn !== n.turn) p.turnPrice = undefined;
    }
    if (s.handle !== undefined) {
      p.handle = s.handle;
      p.handleCount = s.handle === "none" ? undefined : Math.max(1, Math.round(s.handleCount ?? n.handleCount ?? 1));
      if (s.handle !== (n.handle ?? "none")) p.handlePrice = undefined;
    }
  }
  if (s.mesh !== undefined) {
    const usual = n.type ? cfg.typeDefaults[n.type]?.mesh : undefined;
    let mesh: MeshType;
    if (s.mesh !== "plain") mesh = s.mesh === "plisse" && s.doubt?.includes(PLISSE_DOUBT) && n.mesh === "plisse2" ? "plisse2" : s.mesh;
    else if (n.mesh !== "none") mesh = n.mesh;
    else if (usual && usual !== "none") mesh = usual;
    else if (familyOf(n.type) === "sliding") mesh = "sliding";
    else {
      mesh = "fixed";
      doubts.push(MESH_DOUBT);
    }
    p.mesh = mesh;
    // A price read for one mesh is not another's.
    if (mesh !== n.mesh && !loose) p.plissePrice = undefined;
  }
  if (s.profile || s.profileColor) {
    const profile = s.profile || n.profile || header.profile;
    const colors = profileColorsOf(cfg, profile);
    const color = [s.profileColor, n.profileColor, header.profileColor].find((x) => !!x && colors.includes(x)) ?? colors[0] ?? "";
    if (s.profileColor && color !== s.profileColor) doubts.push(`لون ${s.profileColor} مش موجود في ${profile}`);
    const same = profile === header.profile && color === header.profileColor;
    p.profile = same ? "" : profile;
    p.profileColor = same ? "" : color;
  }
  let notes = n.notes;
  for (const [k, v] of Object.entries(s.notes ?? {})) notes = setNote(notes, k as NoteKind, v ?? "");
  if (s.extra && !fold(notes).includes(fold(s.extra))) notes = [notes, s.extra].filter(Boolean).join(NOTE_SEP);
  if (notes !== n.notes) p.notes = notes;

  const wasMissing = draftMissing(d);
  n = patchDraft(n, p);
  if (s.georgian && !n.georgian) doubts.push("الجورجيا مابتركبش غير على زجاج دبل");
  if (s.doubt?.includes(PLISSE_DOUBT) && n.mesh === "plisse2") doubts.splice(doubts.indexOf(PLISSE_DOUBT), 1);
  if (s.doubt?.includes(TURN_DOUBT) && d.turn !== "none") doubts.splice(doubts.indexOf(TURN_DOUBT), 1);

  // What the line still has to be checked for: what this message left open, a
  // size that can be cm or mm, and an older note it did not answer.
  const old = d.note.split(" · ").map((x) => x.trim()).filter(Boolean);
  const kept = old.filter((x) => x === FROM_TOTAL || !(wasMissing && !draftMissing(n) && !SETTLES.slice(0, 5).some(([re]) => re.test(fold(x)))) );
  const open = kept.filter((x) => x === FROM_TOTAL || !SETTLES.some(([re, by]) => re.test(fold(x)) && by(s)));
  const sizeSaid = s.width !== undefined || s.height !== undefined;
  const sizeDoubt = sizeSaid ? !!s.doubtful : !!d.unsure && doubtfulSize(d);
  n = { ...n, note: [...new Set([...open.filter((x) => x !== FROM_TOTAL || n.price !== undefined), ...doubts])].join(" · ") };
  const asks = open.some((x) => x !== FROM_TOTAL) || doubts.length > 0;
  return { ...n, unsure: draftMissing(n) || sizeDoubt || asks || (!!d.unsure && !wasMissing && !sizeSaid && !d.note && !s.type) };
}

/** The size as written could be read two ways (toMm marks 300–600). */
const doubtfulSize = (d: DraftLine) => {
  const w = d.written?.split("×").map(Number);
  return w ? w.some((x) => x > 300 && x <= 400) : [d.width, d.height].some((x) => x > 400 && x <= 600);
};

/** The whole draft after a message. `from[i]`: which old line the new line i was. */
export function applyOps(drafts: DraftLine[], header: DraftHeader | null, cfg: QuoteConfig, ops: Op[], head?: Partial<DraftHeader>): { drafts: DraftLine[]; header: DraftHeader; from: number[] } {
  let h = header ?? toHeader(null, cfg);
  let lines = drafts;
  if (head?.profile || head?.profileColor) {
    const profile = head.profile || h.profile;
    const colors = profileColorsOf(cfg, profile);
    const color = [head.profileColor, h.profileColor].find((x) => !!x && colors.includes(x)) ?? colors[0] ?? "";
    h = { ...h, profile, profileColor: color };
    // Said for all of them: a line's own profile and colour go too.
    lines = lines.map((d) => (d.profile || d.profileColor ? { ...d, profile: "", profileColor: "" } : d));
  }
  const gone = new Set<number>();
  for (const op of ops) {
    if (op.remove) op.lines.forEach((i) => gone.add(i));
    else lines = lines.map((d, i) => (op.lines.includes(i) ? applySpec(d, op.spec, cfg, h) : d));
  }
  const from = lines.map((_, i) => i).filter((i) => !gone.has(i));
  return { drafts: from.map((i) => lines[i]), header: h, from };
}

// ---------- the AI's reading of an unclear one ----------

/** The draft's lines as the AI is shown them: sizes and specs, nothing about the customer. */
export const draftForAi = (drafts: DraftLine[]) =>
  drafts.slice(0, 100).map((d, i) => ({
    line: i + 1,
    location: d.location,
    type: isLooseDraft(d) ? "blackout only" : d.type,
    width: d.width,
    height: d.height,
    count: d.count,
    glass: d.glass,
    glassColor: d.glassColor,
    mesh: d.mesh,
    georgian: d.georgian,
    turn: d.turn,
    handle: d.handle ?? "none",
    notes: d.notes,
  }));

/** The AI's changes, checked against our own lists; a line number that is not on the draft is dropped. */
export function opsFromAi(raw: unknown[], drafts: DraftLine[], cfg: QuoteConfig): Op[] {
  const own = (v: unknown, list: string[]) => list.find((x) => fold(x) === fold(String(v ?? "").trim())) ?? "";
  const ops: Op[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    const i = Math.round(Number(r?.line)) - 1;
    if (!(i >= 0 && i < drafts.length)) continue;
    if (r.remove === true) {
      ops.push({ lines: [i], spec: {}, remove: true });
      continue;
    }
    const s: Spec = {};
    const unit = (["mm", "cm", "m"] as const).find((u) => u === r.unit) ?? "";
    for (const k of ["width", "height"] as const) {
      const v = toMm(Number(r[k]), unit);
      if (!v.mm) continue;
      s[k] = v.mm;
      if (v.doubtful) s.doubtful = true;
    }
    const type = r.sashInSash === "yes" ? cfg.types.find((x) => isSashType(cfg, x)) : own(r.type, cfg.types);
    if (type) s.type = type;
    if (Number(r.count) > 0) s.count = Math.round(Number(r.count));
    if (r.glass === "single" || r.glass === "double" || r.glass === "panel") s.glass = r.glass;
    const color = own(r.glassColor, allGlassColors(cfg));
    if (color) s.glassColor = color;
    const mesh = MESH_TYPES.find((m) => m === r.mesh);
    if (mesh) s.mesh = mesh;
    if (r.georgian === "yes" || r.georgian === "no") s.georgian = r.georgian === "yes";
    const turn = TURN_TYPES.find((m) => m === r.turn);
    if (turn) s.turn = turn;
    if (r.handle === "none" || r.handle === "jumbo" || r.handle === "superJumbo") s.handle = r.handle;
    if (Number(r.handleCount) > 0) s.handleCount = Math.round(Number(r.handleCount));
    if (Number(r.priceM2) > 0) s.price = Number(r.priceM2);
    const profile = own(r.profile, profilesOf(cfg));
    if (profile) s.profile = profile;
    const pc = own(r.profileColor, [...new Set(cfg.priceLists.flatMap((l) => l.profileColors.map((c) => c.name)))]);
    if (pc) s.profileColor = pc;
    if (String(r.location ?? "").trim()) s.location = String(r.location).trim().slice(0, 60);
    for (const part of String(r.notes ?? "").split(/[،,\n]/).map((x) => x.trim()).filter(Boolean)) {
      const k = kindOfNote(part);
      if (k) s.notes = { ...s.notes, [k]: part };
      else s.extra = [s.extra, part].filter(Boolean).join(NOTE_SEP);
    }
    if (r.unsure === true) s.doubt = String(r.note ?? "").trim() || "راجع السطر ده";
    if (Object.keys(s).some((k) => k !== "doubt")) ops.push({ lines: [i], spec: s });
  }
  return ops;
}

// ---------- what changed ----------

export type ChangeKey = "type" | "size" | "count" | "glass" | "mesh" | "georgian" | "turn" | "handle" | "price" | "meshPrice" | "location" | "notes" | "profile";
export interface Change {
  key: ChangeKey;
  from: string;
  to: string;
}
const m2 = (mm: number) => (mm / 1000).toFixed(mm % 10 ? 3 : 2);
/** «1.20×1.50» (or in mm, as the quotation shows it), kept left to right inside Arabic text. */
export const sizeText = (d: Pick<DraftLine, "width" | "height">, metres = true) =>
  `\u2066${metres ? `${m2(d.width)}×${m2(d.height)}` : `${d.width}×${d.height}`}\u2069`;

/** Every field of a line that is not what it was, side effects of the change included. */
export function changesOf(a: DraftLine, b: DraftLine, tq: (k: QuoteTKey) => string, metres = true): Change[] {
  const handle = (d: DraftLine) => `${tq(HANDLE_KEY[d.handle ?? "none"])}${(d.handle ?? "none") !== "none" && (d.handleCount ?? 1) > 1 ? ` (${d.handleCount})` : ""}`;
  const glass = { "": "", single: tq("edSingle"), double: tq("edDouble"), panel: tq("edPanel") };
  const rows: [ChangeKey, (d: DraftLine) => string][] = [
    ["type", (d) => d.type],
    ["size", (d) => sizeText(d, metres)],
    ["count", (d) => String(d.count)],
    ["glass", (d) => [glass[d.glass], d.glassColor].filter(Boolean).join(" ")],
    ["mesh", (d) => tq(MESH_KEY[d.mesh])],
    ["georgian", (d) => tq(d.georgian ? "aiYes" : "aiNo")],
    ["turn", (d) => tq(TURN_KEY[d.turn])],
    ["handle", handle],
    ["price", (d) => (d.price === undefined ? "" : String(d.price))],
    ["meshPrice", (d) => (isMeshExtra(d.mesh) && d.plissePrice !== undefined ? String(d.plissePrice) : "")],
    ["location", (d) => d.location],
    ["profile", (d) => [d.profile, d.profileColor].filter(Boolean).join(" · ")],
    ["notes", (d) => d.notes],
  ];
  return rows.flatMap(([key, f]) => (f(a) === f(b) ? [] : [{ key, from: f(a), to: f(b) || tq(key === "profile" ? "sameAsHeader" : "edNothing") }]));
}

const LABEL = {
  type: "edType",
  size: "edSize",
  count: "edCount",
  glass: "edGlass",
  mesh: "edMesh",
  georgian: "edGeorgian",
  turn: "edTurn",
  handle: "edHandle",
  price: "edPrice",
  meshPrice: "edMeshPrice",
  location: "edLocation",
  notes: "edNotes",
  profile: "edProfile",
} as const satisfies Record<ChangeKey, QuoteTKey>;

/**
 * The bot's words on a change: every line that changed with its old and new
 * values (lines that changed the same way share a row), what was taken off,
 * and what is left to check. "" when nothing changed.
 */
export function describeEdit(
  was: { drafts: DraftLine[]; header: DraftHeader },
  now: { drafts: DraftLine[]; header: DraftHeader; from: number[] },
  lang: "ar" | "en",
  metres: boolean,
): string {
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const arrow = lang === "ar" ? "←" : "→";
  const step = (from: string, to: string) => (from ? `${from} ${arrow} ${to}` : to);
  const rows = new Map<string, number[]>();
  const add = (text: string, i: number) => rows.set(text, [...(rows.get(text) ?? []), i]);
  now.drafts.forEach((d, i) => {
    const old = was.drafts[now.from[i]];
    const text = changesOf(old, d, tq, metres).map((c) => `${tq(LABEL[c.key])}: ${step(c.from, c.to)}`).join(lang === "ar" ? "، " : ", ");
    if (text) add(text, i);
  });
  const name = (list: number[]) =>
    list.length > 1 && list.length === now.drafts.length
      ? tq("edAll")
      : list.length === 1
        ? `${list[0] + 1} (${sizeText(now.drafts[list[0]], metres)})`
        : list.map((i) => i + 1).join(lang === "ar" ? "، " : ", ");
  const out: string[] = [];
  const head = (h: DraftHeader) => `${h.profile} · ${h.profileColor}`;
  if (head(was.header) !== head(now.header)) out.push(`• ${tq("edProfile")}: ${step(head(was.header), head(now.header))}`);
  for (const [text, list] of rows) out.push(`• ${name(list)}: ${text}`);
  was.drafts.forEach((d, i) => {
    if (!now.from.includes(i)) out.push(`• ${tq("edRemoved").replace("{n}", String(i + 1)).replace("{size}", sizeText(d, metres))}`);
  });
  const checks = new Map<string, number[]>();
  now.drafts.forEach((d, i) => {
    const old = was.drafts[now.from[i]];
    for (const x of d.note.split(" · ")) if (x && !old.note.includes(x)) checks.set(x, [...(checks.get(x) ?? []), i]);
  });
  for (const [x, list] of checks) out.push(`⚠ ${name(list)}: ${x}`);
  return out.join("\n");
}
