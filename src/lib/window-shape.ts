import type { QuoteLine } from "./types";

/**
 * The shape of a window on a quotation line, for its drawing (0059).
 *
 * Every field is optional. A line with no shape is drawn from its notes
 * (see notesShape), else with its type's
 * usual shape (sliding = two equal sashes, casement = one sash, tilt = one
 * sash, fixed = one pane). The quotation price never reads the shape.
 *
 * Seen from inside the room. Sizes in mm.
 */
export interface WindowShape {
  /** Sliding 2–4, casement 1–2, tilt / fixed 1–3. */
  sashes?: number;
  /** One width per sash when they are not equal; must add up to the width. */
  widths?: number[];
  /** Casement, one sash: the hinge side. Two sashes hinge on the outer sides. */
  hinge?: "left" | "right";
  /** Casement opening out (the usual is in). */
  opensOut?: boolean;
  /** A fixed pane above / below the opening part. */
  above?: FixedPanel;
  below?: FixedPanel;
  /** With a دوران: the straight height (العدل); the arch rises from it to the full height. */
  straight?: number;
  /**
   * Casements: a fixed column on one side with the fan in it (like a tilt's
   * fixed pane turned on its side). The sashes share the rest of the width.
   */
  side?: SidePanel;
  /** Old form of a round fan (saved briefly): read as a fixed pane with the fan in it. */
  roundFan?: { size: number; v: "top" | "bottom"; side: "left" | "right" | "center" };
}

/** Where a round fan hole sits in a pane's glass. */
export interface RoundFan {
  size: number;
  side: "left" | "right" | "center";
}

export interface FixedPanel {
  h: number;
  /** Split into this many equal panes (1–2). */
  split?: number;
  /**
   * An extractor fan (شفاط), size in cm. Square (20, 25, 30): its own cell
   * on one side. Round (usually 15): a hole in the middle of the fixed glass.
   */
  fan?: { size: number; side: "left" | "right" | "center"; round?: boolean };
}

export interface SidePanel {
  at: "left" | "right";
  /** Column width, mm (square fan: its cell; round: fan + 10 cm). */
  w: number;
  /** Square: a cell at the top / bottom, fixed glass under / over it. Round: a hole in the middle of the fixed (or of its top / bottom cell). */
  fan?: { size: number; round?: boolean; v?: "top" | "bottom" | "center" };
}

/** A round fan's fixed pane: the fan + 10 cm (15 cm fan → 25 cm pane). */
export const roundPanelH = (size: number) => size * 10 + 100;

export type ShapeFamily = "sliding" | "casement" | "tilt" | "fixed" | "custom";

/** The drawing family of a window type, by its name. */
export function familyOf(type: string): ShapeFamily {
  const t = type.trim();
  if (/جرار|سحاب|سلايد|sliding/i.test(t)) return "sliding";
  if (/قلاب|tilt/i.test(t)) return "tilt";
  if (/مفصل|باب|ضلف\S*\s+(?:داخل|جوه|جوا|في)|casement|door/i.test(t)) return "casement";
  if (/ثابت|fixed/i.test(t)) return "fixed";
  return "custom";
}

export const SASH_RANGE: Record<ShapeFamily, [number, number]> = {
  sliding: [2, 4],
  casement: [1, 2],
  tilt: [1, 3],
  fixed: [1, 3],
  custom: [1, 1],
};

/** What a drawn pane is. */
export interface Pane {
  kind: "fixed" | "slide" | "casement" | "tilt" | "fan";
  hinge?: "left" | "right";
  fan?: number;
  /** A round fan hole in this pane's glass. */
  hole?: RoundFan;
}
export interface DrawRow {
  h: number;
  sliding?: boolean;
  /** `stack`: the column is split top to bottom (a side column with a fan cell). */
  cols: { w: number; pane: Pane; stack?: { h: number; pane: Pane }[] }[];
}
/** What the drawing needs: the frame, rows top to bottom, and an arch on top. */
export interface WindowLayout {
  W: number;
  H: number;
  rows: DrawRow[];
  arch?: { rise: number; kind: "fixed" | "moving" };
  family: ShapeFamily;
  opensOut?: boolean;
}

/** Problems with a line's shape, as i18n keys (see QUOTE_T). Blocking ones make a wrong drawing. */
export type ShapeProblem =
  | "shapeCustom"
  | "shapeHingeUnset"
  | "shapeWidthsSum"
  | "shapePanelsTooTall"
  | "shapeStraightMissing"
  | "shapeStraightTooBig"
  | "shapeMovingTurnCasementOnly"
  | "shapeTurnWithAbove"
  | "shapeNoSize"
  | "shapeNotesUnread"
  | "shapeSideTooWide";

type LineLike = Pick<QuoteLine, "type" | "width" | "height"> & Partial<Pick<QuoteLine, "turn" | "shape" | "notes">>;

const clampInt = (n: unknown, lo: number, hi: number, dflt: number) => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) && v >= lo && v <= hi ? v : dflt;
};

/** The size of a fan's cell: a 20 cm fan sits in a 265 mm pane, 25 in 315... */
export const fanCellWidth = (size: number) => size * 10 + 65;

/** Everything wrong or missing in a line's shape, for the review before printing. */
export function shapeProblems(l: LineLike): ShapeProblem[] {
  const out: ShapeProblem[] = [];
  const fam = familyOf(l.type);
  const sh = shapeOf(l);
  if (!(l.width > 0) || !(l.height > 0)) return ["shapeNoSize"];
  if (fam === "custom") out.push("shapeCustom");
  const n = clampInt(sh.sashes, ...SASH_RANGE[fam], defaultSashes(fam));
  if (fam === "casement" && n === 1 && !sh.hinge) out.push("shapeHingeUnset");
  const sideW = fam === "casement" && sh.side && Number(sh.side.w) > 0 ? Number(sh.side.w) : 0;
  if (sideW && sideW > l.width - 200) out.push("shapeSideTooWide");
  const avail = sideW && sideW <= l.width - 200 ? l.width - sideW : l.width;
  if (sh.widths?.length && (sh.widths.length !== n || Math.abs(sh.widths.reduce((a, b) => a + (Number(b) || 0), 0) - avail) > 1)) out.push("shapeWidthsSum");
  const turn = l.turn && l.turn !== "none" ? l.turn : null;
  let straight = l.height;
  if (turn) {
    if (!(Number(sh.straight) > 0)) out.push("shapeStraightMissing");
    else if (Number(sh.straight) >= l.height) out.push("shapeStraightTooBig");
    else straight = Number(sh.straight);
    if (turn === "moving" && fam !== "casement") out.push("shapeMovingTurnCasementOnly");
    if (sh.above) out.push("shapeTurnWithAbove");
  }
  const panels = (sh.above?.h ?? 0) + (sh.below?.h ?? 0);
  if (panels > 0 && panels >= straight - 150) out.push("shapePanelsTooTall");
  if (!l.shape && l.notes && SHAPE_WORDS.test(l.notes) && !notesFound(l)) out.push("shapeNotesUnread");
  return out;
}

const defaultSashes = (fam: ShapeFamily) => (fam === "sliding" ? 2 : 1);

/** Split `total` into `n` parts: the given widths when they fit, else equal. */
function splitWidths(total: number, n: number, widths?: number[]): number[] {
  if (widths && widths.length === n && Math.abs(widths.reduce((a, b) => a + (Number(b) || 0), 0) - total) <= 1 && widths.every((w) => Number(w) > 0)) {
    return widths.map(Number);
  }
  const each = Math.round((total / n) * 10) / 10;
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? Math.round((total - each * (n - 1)) * 10) / 10 : each));
}

function panelRow(W: number, p: FixedPanel): DrawRow {
  const fan = p.fan && Number(p.fan.size) > 0 ? p.fan : undefined;
  if (fan?.round) {
    return { h: p.h, cols: [{ w: W, pane: { kind: "fixed", hole: { size: Number(fan.size), side: fan.side ?? "center" } } }] };
  }
  if (fan) {
    const fw = Math.min(fanCellWidth(Number(fan.size)), W * 0.6);
    const rest = Math.round((W - fw) * 10) / 10;
    const fanCol = { w: fw, pane: { kind: "fan" as const, fan: Number(fan.size) } };
    const fixedCol = { w: rest, pane: { kind: "fixed" as const } };
    return { h: p.h, cols: fan.side === "left" ? [fanCol, fixedCol] : [fixedCol, fanCol] };
  }
  const n = clampInt(p.split, 1, 2, 1);
  return { h: p.h, cols: splitWidths(W, n).map((w) => ({ w, pane: { kind: "fixed" as const } })) };
}

/** A casement's side column: the fan cell and the fixed glass, top to bottom. */
function sideColumn(sp: SidePanel, h: number): DrawRow["cols"][number] {
  const w = Number(sp.w);
  const f = sp.fan && Number(sp.fan.size) > 0 ? sp.fan : undefined;
  if (!f) return { w, pane: { kind: "fixed" } };
  const size = Number(f.size);
  const v = f.v ?? (f.round ? "center" : "top");
  if (f.round && v === "center") return { w, pane: { kind: "fixed", hole: { size, side: "center" } } };
  const cellH = Math.min(f.round ? roundPanelH(size) : fanCellWidth(size), h - 150);
  if (cellH < 100) return { w, pane: { kind: "fixed" } };
  const cell = { h: cellH, pane: f.round ? ({ kind: "fixed", hole: { size, side: "center" } } as Pane) : ({ kind: "fan", fan: size } as Pane) };
  const rest = { h: Math.round((h - cellH) * 10) / 10, pane: { kind: "fixed" } as Pane };
  return { w, pane: { kind: "fixed" }, stack: v === "bottom" ? [rest, cell] : [cell, rest] };
}

/**
 * The drawing of a line. Anything inconsistent falls back to something safe
 * (equal sashes, no arch) — shapeProblems says what to fix.
 */
export function layoutOf(l: LineLike): WindowLayout {
  const fam = familyOf(l.type);
  const sh = shapeOf(l);
  const W = Math.max(1, Number(l.width) || 0), H = Math.max(1, Number(l.height) || 0);
  const turn = l.turn && l.turn !== "none" ? l.turn : null;
  const straightOk = turn && Number(sh.straight) > 0 && Number(sh.straight) < H;
  const rise = straightOk ? H - Number(sh.straight) : 0;
  const arch = rise ? { rise, kind: turn === "moving" && fam === "casement" ? ("moving" as const) : ("fixed" as const) } : undefined;
  const straight = H - rise;

  if (fam === "custom") return { W, H, family: fam, rows: [{ h: straight, cols: [{ w: W, pane: { kind: "fixed" } }] }], arch };

  const above = sh.above && Number(sh.above.h) > 0 && !arch ? sh.above : undefined;
  const below = sh.below && Number(sh.below.h) > 0 ? sh.below : undefined;
  let mainH = straight - (above?.h ?? 0) - (below?.h ?? 0);
  const usePanels = mainH >= 150;
  if (!usePanels) mainH = straight;

  const n = clampInt(sh.sashes, ...SASH_RANGE[fam], defaultSashes(fam));
  const side = fam === "casement" && sh.side && Number(sh.side.w) > 0 && Number(sh.side.w) <= W - 200 ? sh.side : undefined;
  const widths = splitWidths(W - (side ? Number(side.w) : 0), n, sh.widths);
  const main: DrawRow =
    fam === "sliding"
      ? { h: mainH, sliding: true, cols: widths.map((w) => ({ w, pane: { kind: "slide" } })) }
      : {
          h: mainH,
          cols: widths.map((w, i) => {
            if (fam === "casement") {
              const hinge = n === 1 ? (sh.hinge ?? "right") : i === 0 ? "left" : i === n - 1 ? "right" : sh.hinge ?? "right";
              return { w, pane: { kind: "casement", hinge } };
            }
            return { w, pane: { kind: fam === "tilt" ? "tilt" : "fixed" } };
          }),
        };
  if (side) {
    const col = sideColumn(side, mainH);
    if (side.at === "left") main.cols.unshift(col);
    else main.cols.push(col);
  }
  const rows: DrawRow[] = [];
  if (usePanels && above) rows.push(panelRow(W, above));
  rows.push(main);
  if (usePanels && below) rows.push(panelRow(W, below));
  return { W, H, rows, arch, family: fam, opensOut: !!sh.opensOut };
}

/** The straight height printed under the full height (العدل), when the line has a دوران. */
export function straightOf(l: LineLike): number | null {
  const s = Number(shapeOf(l).straight);
  return l.turn && l.turn !== "none" && s > 0 && s < l.height ? s : null;
}

/** A shape with nothing in it is stored as no shape. */
export function cleanShape(sh: WindowShape | undefined): WindowShape | undefined {
  if (!sh) return undefined;
  const out: WindowShape = {};
  if (sh.sashes) out.sashes = sh.sashes;
  if (sh.widths?.length) out.widths = sh.widths.map(Number);
  if (sh.hinge) out.hinge = sh.hinge;
  if (sh.opensOut) out.opensOut = true;
  if (sh.above && Number(sh.above.h) > 0) out.above = sh.above;
  if (sh.below && Number(sh.below.h) > 0) out.below = sh.below;
  if (Number(sh.straight) > 0) out.straight = Number(sh.straight);
  if (sh.side && Number(sh.side.w) > 0) out.side = sh.side;
  return Object.keys(out).length ? out : undefined;
}

// ---------------------------------------------------------------------------
// The line's notes (e.g. «فتحة شفاط مربع 25 فوق يمين»): read with fixed rules,
// no AI. What the shape editor set always wins over what the notes say.
// ---------------------------------------------------------------------------

/** Words in notes that talk about the shape. */
const SHAPE_WORDS = /شفاط|مفصل|عدل|ثابت\s*(?:فوق|تحت)|ضلف|يفتح|بيفتح/;

const toLatin = (t: string) => t.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
/** A size from notes: small numbers are cm (60 → 600 mm). */
const mmOf = (n: number) => (n > 0 && n < 400 ? n * 10 : n);
const SIDE = (w?: string) => (w ? (/يمين/.test(w) ? "right" : "left") : undefined);

/** The shape the notes describe (only what they say). */
export function notesShape(notes: string | undefined, height = 0, type = ""): WindowShape {
  const out: WindowShape = {};
  if (!notes) return out;
  const t = toLatin(notes).replace(/[أإآ]/g, "ا");
  // Fan: «شفاط مربع 25 فوق يمين» = a fixed pane with the fan in it; «شفاط مدور 20» = a hole in the glass.
  const fm = t.match(/شفاط([^\n،,.؛]{0,40})/);
  if (fm) {
    const seg = fm[1];
    let size = Number(seg.match(/(\d{2})/)?.[1] ?? 0);
    // Round when it says so, or a 15 / no size (the round fan is 15 cm); square otherwise.
    const round = /مدور|دائر|داير/.test(seg) || (!/مربع/.test(seg) && (!size || size < 20));
    if (round && !size) size = 15;
    if (!round && !size) size = 20;
    const bottom = /تحت/.test(seg);
    const written = SIDE(seg.match(/يمين|شمال|يسار/)?.[0]) as "left" | "right" | undefined;
    const vert = /تحت/.test(seg) ? "bottom" : /فوق/.test(seg) ? "top" : undefined;
    if (size >= 10 && size <= 60 && familyOf(type) === "casement") {
      // Casement: a fixed column on the written side (right if none), the fan at its top / bottom.
      out.side = { at: written ?? "right", w: round ? roundPanelH(size) : fanCellWidth(size), fan: { size, round: round || undefined, v: vert ?? (round ? "center" : "top") } };
    } else if (size >= 10 && size <= 60) {
      {
        // Round: a fixed pane (fan + 10 cm) with the hole in its middle. Square: its own cell on the side.
        const panel: FixedPanel = round
          ? { h: roundPanelH(size), fan: { size, side: written ?? "center", round: true } }
          : { h: fanCellWidth(size), fan: { size, side: written ?? "right" } };
        if (bottom) out.below = panel;
        else out.above = panel;
      }
    }
  }
  const hinge = t.match(/مفصل\S*\s*(?:على\s*|ع\s*)?(?:ال)?(يمين|شمال|يسار)/);
  if (hinge) out.hinge = SIDE(hinge[1]) as "left" | "right";
  const straight = t.match(/عدل\S*\s*(\d+(?:\.\d+)?)/);
  if (straight) {
    const v = mmOf(Number(straight[1]));
    if (v > 0 && (!height || v < height)) out.straight = v;
  }
  for (const m of t.matchAll(/ثابت\s*(فوق|تحت)\s*(\d+)/g)) {
    const p: FixedPanel = { h: mmOf(Number(m[2])) };
    if (m[1] === "فوق" && !out.above) out.above = p;
    if (m[1] === "تحت" && !out.below) out.below = p;
  }
  if (/(?:يفتح|بيفتح|فتح)\s*(?:ل|لل)?(?:بر|برا|بره|برة|خارج)/.test(t)) out.opensOut = true;
  const words: Record<string, number> = { ضلفتين: 2, "2 ضلف": 2, "3 ضلف": 3, "4 ضلف": 4, "تلات ضلف": 3, "ثلاث ضلف": 3, "اربع ضلف": 4, "اربعه ضلف": 4 };
  for (const [w, n] of Object.entries(words)) if (t.includes(w)) out.sashes = n;
  return out;
}

const notesFound = (l: LineLike) => Object.keys(notesShape(l.notes, l.height, l.type)).length > 0;

/**
 * The shape to draw: what the shape editor saved, else what the notes say.
 * (The editor opens with the notes' shape, so saving it keeps them.)
 */
export function shapeOf(l: LineLike): WindowShape {
  const sh = l.shape ?? notesShape(l.notes, l.height, l.type);
  // Old form: a round fan on its own → the fixed pane it sits in.
  if (sh.roundFan && Number(sh.roundFan.size) > 0) {
    const { roundFan: rf, ...rest } = sh;
    const panel: FixedPanel = { h: roundPanelH(Number(rf.size)), fan: { size: Number(rf.size), side: "center", round: true } };
    return rf.v === "bottom" ? { ...rest, below: rest.below ?? panel } : { ...rest, above: rest.above ?? panel };
  }
  return sh;
}

/** The drawing came from the notes (shown in the review, to check). */
export const fromNotes = (l: LineLike) => !l.shape && notesFound(l);
