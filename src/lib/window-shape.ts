import type { QuoteLine } from "./types";

/**
 * The shape of a window on a quotation line, for its drawing (0059).
 *
 * Every field is optional. A line with no shape is drawn from its notes
 * (see notesShape), else with its type's
 * usual shape (sliding = two equal sashes, casement = one sash, tilt = one
 * sash, fixed = one pane; tilt-turn and sash-in-sash = one sash). The
 * quotation price reads the shape for one thing: how many pieces a Georgian
 * decor takes (georgianCrossings).
 *
 * Seen from inside the room. Sizes in mm.
 */
export interface WindowShape {
  /** Sliding 2–4, casement / tilt-turn / sash-in-sash 1–2, tilt / fixed 1–3. */
  sashes?: number;
  /** One width per sash when they are not equal; must add up to the width. */
  widths?: number[];
  /** Tilt, 2+ sashes: side by side (the usual is one above the other). */
  sideBySide?: boolean;
  /** Tilt one above the other: one height per sash, top to bottom; must add up to the opening's height. */
  heights?: number[];
  /** Sash in a sash: the small sash's height typed by hand, from the window's top to the middle of its bar. Wins over innerPart. */
  inner?: number;
  /** Sash in a sash: how much of the big sash the small one takes. Not set: see innerPartOf. */
  innerPart?: InnerPart;
  /**
   * Sash in a sash: with nothing chosen, the small sash goes by the height (full
   * up to INNER_FULL_MAX_MM, a third over that). Put on a line when it becomes
   * one (withInnerRule). Lines saved before Dec 24 2026 don't have it and stay
   * as they were drawn: two thirds, with only the words their notes were read
   * for. It sits here because the customer's page is sent `shape` and no other new field.
   */
  innerByHeight?: boolean;
  /** Nothing was saved in the shape editor (the shape only carries innerByHeight): the notes still say the shape. */
  unset?: boolean;
  /** Casement / tilt-turn / sash-in-sash, one sash: the hinge side. Two sashes hinge on the outer sides. */
  hinge?: "left" | "right";
  /**
   * Casement, 2–4 sashes: each sash's hinge side, left to right. Two neighbours
   * hinged away from each other close on each other (a pair); a mullion stands
   * between the groups. Not set: pairs from the left, a last odd sash alone.
   */
  hinges?: ("left" | "right")[];
  /** Sliding: a glazing bar inside every sash, this many mm from the sash row's top (it splits the glass only). */
  bar?: number;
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
  /**
   * Georgian bars (جورجيه), drawn only when the line has them: panes across and
   * down in every sash's glass. Not set: worked out from the sash's size
   * (see georgianDefault).
   */
  georgian?: { across?: number; down?: number };
  /** Old form of a round fan (saved briefly): read as a fixed pane with the fan in it. */
  roundFan?: { size: number; v: "top" | "bottom"; side: "left" | "right" | "center" };
}

/** The small sash of a sash in a sash: the whole sash, its top third, or its top two thirds. */
export type InnerPart = "full" | "third" | "twoThirds";

/** Where a round fan hole sits in a pane's glass. */
export interface RoundFan {
  size: number;
  side: "left" | "right" | "center";
}

export interface FixedPanel {
  h: number;
  /** Split side by side into this many panes (1–3), equal unless `widths` are typed. */
  split?: number;
  /** One width per pane, left to right, when they are not equal; must add up to the window's width. */
  widths?: number[];
  /** Split on the lines of the sashes next to it: one pane over / under each sash. */
  match?: boolean;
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

export type ShapeFamily = "sliding" | "casement" | "tilt" | "tiltTurn" | "sashInSash" | "fixed" | "custom";

/** «ضلفة داخل ضلفة» (also ضلفه جوه ضلفه...). */
const SASH_IN_SASH = /ضلف\S*\s+(?:داخل|جوه|جوا|في)\s+(?:ال)?ضلف|sash.?in.?sash/i;
/** «مفصلي قلاب» (also قلاب مفصلي, مفصلي وقلاب, tilt and turn). */
const TILT_TURN = /مفصل\S*\s*(?:و\s*)?قلاب|قلاب\S*\s*(?:و\s*)?مفصل|tilt.?(?:and.?|&.?)?turn/i;

/** The drawing family of a window type, by its name. */
export function familyOf(type: string): ShapeFamily {
  const t = type.trim();
  if (SASH_IN_SASH.test(t)) return "sashInSash";
  if (TILT_TURN.test(t)) return "tiltTurn";
  if (/جرار|سحاب|سلايد|sliding/i.test(t)) return "sliding";
  if (/قلاب|tilt/i.test(t)) return "tilt";
  if (/مفصل|باب|ضلف\S*\s+(?:داخل|جوه|جوا|في)|casement|door/i.test(t)) return "casement";
  if (/ثابت|fixed/i.test(t)) return "fixed";
  return "custom";
}

export const SASH_RANGE: Record<ShapeFamily, [number, number]> = {
  sliding: [2, 4],
  casement: [1, 4],
  tilt: [1, 3],
  tiltTurn: [1, 2],
  sashInSash: [1, 2],
  fixed: [1, 3],
  custom: [1, 1],
};

/** What a drawn pane is. */
export interface Pane {
  kind: "fixed" | "slide" | "casement" | "tilt" | "tiltTurn" | "sashInSash" | "fan";
  hinge?: "left" | "right";
  /** A sash with no handle of its own (the second sash of a pair that locks on the first). */
  noHandle?: boolean;
  /** Casement: this sash closes on the one before it (a pair), so no mullion between them. */
  meets?: boolean;
  /** Sash in a sash: the small sash's height, from the row's top to the middle of its bar (mm). */
  inner?: number;
  /** Sash in a sash: the small sash takes the whole sash (no bar, no fixed glass under it). */
  innerFull?: boolean;
  fan?: number;
  /** A round fan hole in this pane's glass. */
  hole?: RoundFan;
  /** Georgian panes of a fixed glass that does not follow the opening row (from its own size). */
  bars?: { across: number; down: number };
}
export interface DrawRow {
  h: number;
  sliding?: boolean;
  /** Sliding: a glazing bar in every sash, mm from the row's top. */
  bar?: number;
  /** The row of the opening sashes (not a fixed panel above / below). */
  main?: boolean;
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
  /** Georgian bars: panes across and down in each glass of the opening row; fixed panels above / below get their own from their size. */
  georgian?: { across: number; down: number };
}

/** Problems with a line's shape, as i18n keys (see QUOTE_T). Blocking ones make a wrong drawing. */
export type ShapeProblem =
  | "shapeCustom"
  | "shapeHingeUnset"
  | "shapeWidthsSum"
  | "shapeHeightsSum"
  | "shapeInnerTooBig"
  | "shapePanelsTooTall"
  | "shapeStraightMissing"
  | "shapeStraightTooBig"
  | "shapeMovingTurnCasementOnly"
  | "shapeTurnWithAbove"
  | "shapeNoSize"
  | "shapeNotesUnread"
  | "shapeSideTooWide"
  | "shapePanelWidthsSum"
  | "shapeBarOff"
  | "shapeFixedNoSize"
  | "shapeTooSmall";

type LineLike = Pick<QuoteLine, "type" | "width" | "height"> &
  Partial<Pick<QuoteLine, "turn" | "shape" | "notes" | "georgian" | "georgianDecor">> & {
    /** A line with decor after withClearance: the line as sold, which its Georgian panes are counted on. */
    sold?: LineLike;
  };

/** Georgian bars: the most panes across and down a glass can take. */
export const GEORGIAN_MAX = { across: 6, down: 8 } as const;

/**
 * Georgian panes for a glass of this size (mm): about 30 cm wide and 35 cm
 * tall each (a 1200 × 1200 sliding window: 2 × 3; 1200 × 1500: 2 × 4).
 */
export function georgianDefault(glassW: number, glassH: number): { across: number; down: number } {
  const c = (v: number, hi: number) => Math.min(hi, Math.max(1, Math.round(v)));
  return { across: c(glassW / 300, 4), down: c(glassH / 350, 6) };
}

/** Roughly what the frame and sash take off a sash's size to leave its glass (mm). */
const GLASS_OFF_W = 120, GLASS_OFF_H = 230;

/** A size under this (mm) is almost surely typed in cm (200 × 120 for 2 × 1.2 m). */
export const MIN_SIZE_MM = 300;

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
  if (l.width < MIN_SIZE_MM || l.height < MIN_SIZE_MM) out.push("shapeTooSmall");
  if (fam === "custom") out.push("shapeCustom");
  const n = clampInt(sh.sashes, ...SASH_RANGE[fam], defaultSashes(fam));
  if (HINGED.includes(fam) && n === 1 && !sh.hinge) out.push("shapeHingeUnset");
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
  const mainH = panels > 0 && panels < straight - 150 ? straight - panels : straight;
  if (fam === "tilt" && n > 1 && !sh.sideBySide && sh.heights?.length && (sh.heights.length !== n || Math.abs(sh.heights.reduce((a, b) => a + (Number(b) || 0), 0) - mainH) > 1))
    out.push("shapeHeightsSum");
  if (fam === "sashInSash" && Number(sh.inner) > 0 && (Number(sh.inner) < 200 || Number(sh.inner) > mainH - 150)) out.push("shapeInnerTooBig");
  if (fam === "sliding" && Number(sh.bar) > 0 && (Number(sh.bar) < 200 || Number(sh.bar) > mainH - 200)) out.push("shapeBarOff");
  for (const p of [sh.above, sh.below]) {
    if (!p || p.fan || p.match || !p.widths?.length) continue;
    const pn = clampInt(p.split, 1, 3, 1);
    if (p.widths.length !== pn || Math.abs(p.widths.reduce((a, b) => a + (Number(b) || 0), 0) - l.width) > 1 || p.widths.some((w) => !(Number(w) > 0)))
      if (!out.includes("shapePanelWidthsSum")) out.push("shapePanelWidthsSum");
  }
  if (!hasShape(l) && l.notes && (SHAPE_WORDS.test(l.notes) || (fam === "sashInSash" && innerPartIn(l.notes))) && !notesFound(l)) out.push("shapeNotesUnread");
  if (!hasShape(l) && fixedWithoutSize(l.notes, sh)) out.push("shapeFixedNoSize");
  return out;
}

const defaultSashes = (fam: ShapeFamily) => (fam === "sliding" ? 2 : 1);

/** Casement hinge sides, left to right: the saved ones, else pairs from the left and a last odd sash alone, hinged on the frame. */
export function casementHinges(n: number, sh: WindowShape): ("left" | "right")[] {
  if (sh.hinges?.length === n && sh.hinges.every((h) => h === "left" || h === "right")) return sh.hinges;
  if (n === 1) return [sh.hinge ?? "right"];
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? "right" : i % 2 === 0 ? "left" : "right"));
}

/** Families whose sashes hinge on a side. */
const HINGED: ShapeFamily[] = ["casement", "tiltTurn", "sashInSash"];

/** Sash in a sash: up to this height of the opening sash (without fixed panes and دوران) the small sash is as tall as the big one. */
const INNER_FULL_MAX_MM = 1600;

/** Which part of a big sash of height `h` the small sash takes when no height is typed: the one chosen, else the usual for the height. */
export const innerPartOf = (sh: WindowShape, h: number): InnerPart =>
  sh.innerPart ?? (sh.innerByHeight ? (h <= INNER_FULL_MAX_MM ? "full" : "third") : "twoThirds");

/** The small sash's height for a part of `h`, to the nearest 10 mm (full: the sash itself). */
export const innerPartH = (part: InnerPart, h: number) => (part === "full" ? h : Math.round((h * (part === "third" ? 1 : 2)) / 3 / 10) * 10);

/** A small sash's height typed by hand that fits in a big sash of height `h`. */
const innerFits = (inner: number | undefined, h: number) => Number(inner) >= 200 && Number(inner) <= h - 150;

/** Split `total` into `n` parts: the given widths when they fit, else equal. */
function splitWidths(total: number, n: number, widths?: number[]): number[] {
  if (widths && widths.length === n && Math.abs(widths.reduce((a, b) => a + (Number(b) || 0), 0) - total) <= 1 && widths.every((w) => Number(w) > 0)) {
    return widths.map(Number);
  }
  const each = Math.round((total / n) * 10) / 10;
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? Math.round((total - each * (n - 1)) * 10) / 10 : each));
}

/** The panes of a fixed panel without a fan: on the sashes' lines, typed widths, or equal. */
export function panelWidths(W: number, p: FixedPanel, sashWidths: number[]): number[] {
  if (p.match && sashWidths.length) return sashWidths;
  const n = clampInt(p.split, 1, 3, 1);
  return splitWidths(W, n, p.widths);
}

function panelRow(W: number, p: FixedPanel, sashWidths: number[]): DrawRow {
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
  return { h: p.h, cols: panelWidths(W, p, sashWidths).map((w) => ({ w, pane: { kind: "fixed" as const } })) };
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
  const typedInner = innerFits(sh.inner, mainH);
  const part = innerPartOf(sh, mainH);
  const innerFull = (fam === "sashInSash" && !typedInner && part === "full") || undefined;
  const inner = fam === "sashInSash" && !innerFull ? (typedInner ? Number(sh.inner) : Math.min(innerPartH(part, mainH), mainH - 150)) : undefined;
  const main: DrawRow =
    fam === "sliding"
      ? {
          h: mainH,
          sliding: true,
          bar: Number(sh.bar) >= 100 && Number(sh.bar) <= mainH - 100 ? Number(sh.bar) : undefined,
          cols: widths.map((w) => ({ w, pane: { kind: "slide" } })),
        }
      : {
          h: mainH,
          cols: widths.map((w, i) => {
            if (HINGED.includes(fam)) {
              const hinge =
                fam === "casement" ? casementHinges(n, sh)[i] : n === 1 ? (sh.hinge ?? "right") : i === 0 ? "left" : i === n - 1 ? "right" : sh.hinge ?? "right";
              const kind = fam === "casement" ? "casement" : fam === "tiltTurn" ? "tiltTurn" : "sashInSash";
              if (fam === "casement") {
                // Hinged away from its left neighbour (left then right): the two close on each other,
                // with no mullion between them and one handle, on the first.
                const hs = casementHinges(n, sh);
                const meets = i > 0 && hs[i - 1] === "left" && hinge === "right";
                return { w, pane: { kind, hinge, meets: meets || undefined, noHandle: meets || undefined } };
              }
              // A pair of tilt-turn sashes locks with one handle, on the first (left) sash.
              return { w, pane: { kind, hinge, inner, innerFull, noHandle: fam === "tiltTurn" && n > 1 && i > 0 ? true : undefined } };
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
  const stackedTilt = fam === "tilt" && n > 1 && !sh.sideBySide;
  // The lines a fixed panel can follow: the columns of the row next to it.
  const sashWidths = stackedTilt ? [W] : main.cols.map((c) => c.w);
  if (usePanels && above) rows.push(panelRow(W, above, sashWidths));
  main.main = true;
  if (stackedTilt) {
    // Tilt sashes one above the other (the usual): one row per sash, full width.
    for (const h of splitWidths(mainH, n, sh.heights)) rows.push({ h, main: true, cols: [{ w: W, pane: { kind: "tilt" } }] });
  } else rows.push(main);
  if (usePanels && below) rows.push(panelRow(W, below, sashWidths));
  const out: WindowLayout = { W, H, rows, arch, family: fam, opensOut: !!sh.opensOut };
  if (l.georgian) {
    out.georgian = l.sold ? georgianOf(l.sold) : georgianOf(l, out);
    const sold = l.sold ? georgianGlasses(layoutOf(l.sold)) : [];
    georgianGlasses(out).forEach((g, i) => {
      if (!g.main) g.pane.bars = sold[i]?.pane.bars ?? georgianDefault(g.w, g.h);
    });
  }
  return out;
}

/** Widths of the profiles in the drawing (mm): the frame, a sash, a mullion / transom, and how far sliding sashes overlap. */
export const FRAME_MM = 62, SASH_MM = 52, MULLION_MM = 70, OVERLAP_MM = 34;

/** A glass that takes Georgian bars, in mm from the window's top left corner. */
interface GeorgianGlass {
  pane: Pane;
  x: number;
  y: number;
  w: number;
  h: number;
  /** In the opening row: the panes chosen for the sashes. Otherwise its own (pane.bars). */
  main: boolean;
  /** Part of its height that something else is drawn over (the small sash of a sash in a sash, a glazing bar). */
  covered?: [number, number];
}

/** The glasses windowSvg draws Georgian bars on, where it draws them. Not under a fan, in a pane with a hole, in a fixed arch, or on a type with no drawing. */
function georgianGlasses(win: WindowLayout): GeorgianGlass[] {
  const out: GeorgianGlass[] = [];
  if (win.family === "custom") return out;
  const F = FRAME_MM, S = SASH_MM, M = MULLION_MM;
  const rise = win.arch?.kind === "fixed" ? win.arch.rise : 0;
  const add = (g: GeorgianGlass) => g.w > 0 && g.h > 0 && out.push(g);
  let yAt = win.arch?.rise ?? 0;
  win.rows.forEach((row, ri) => {
    const top = ri > 0 ? yAt + M / 2 : rise ? rise + M / 2 : F;
    const bot = ri === win.rows.length - 1 ? win.H - F : yAt + row.h - M / 2;
    const main = !!row.main;
    const n = row.cols.length;
    let xAt = 0;
    row.cols.forEach((c, ci) => {
      const p = c.pane;
      const gap = (meets: boolean) => (row.sliding ? -OVERLAP_MM / 2 : meets ? 0 : M / 2);
      const x1 = ci === 0 ? F : xAt + gap(!!p.meets);
      xAt += c.w;
      const x2 = ci === n - 1 ? win.W - F : xAt - gap(!!row.cols[ci + 1].pane.meets);
      if (c.stack) {
        let yy = yAt;
        c.stack.forEach((cell, k) => {
          const t = k === 0 ? top : yy + M / 2;
          yy += cell.h;
          const b = k === c.stack!.length - 1 ? bot : yy - M / 2;
          if (cell.pane.kind === "fixed" && !cell.pane.hole) add({ pane: cell.pane, x: x1, y: t, w: x2 - x1, h: b - t, main: false });
        });
      } else if (p.kind === "fixed" || p.kind === "fan") {
        if (p.kind === "fixed" && !p.hole) add({ pane: p, x: x1, y: top, w: x2 - x1, h: bot - top, main });
      } else {
        // A small sash as tall as the big one: the only glass is the small sash's.
        const off = p.innerFull ? 2 * S : S;
        const y = top + off;
        let covered: [number, number] | undefined;
        if (row.sliding && row.bar) covered = [yAt + row.bar - M * 0.3, yAt + row.bar + M * 0.3];
        if (p.kind === "sashInSash" && !p.innerFull) covered = [y, Math.max(y + 2 * S, yAt + (p.inner ?? row.h * 0.66) - M / 2) + M];
        add({ pane: p, x: x1 + off, y, w: x2 - x1 - 2 * off, h: bot - top - 2 * off, main, covered });
      }
    });
    yAt += row.h;
  });
  return out;
}

/**
 * How many times the Georgian bars cross in one window's drawing: where the
 * decor pieces of a «شكل خاص» go. Only the crossings that show are counted.
 */
export function georgianCrossings(l: LineLike): number {
  if (!l.georgian || !(l.width > 0 && l.height > 0)) return 0;
  const win = layoutOf(l);
  /** A moving arch cuts the top of its sashes' glass: the arch inside the frame and the sash. */
  const rise = win.arch?.kind === "moving" ? win.arch.rise : 0;
  const R = rise ? (win.W * win.W) / 8 / rise + rise / 2 : 0;
  const r = R - FRAME_MM - SASH_MM;
  const cut = (x: number, y: number) => rise > 0 && y < R && (x - win.W / 2) ** 2 + (y - R) ** 2 > r * r;
  let n = 0;
  for (const g of georgianGlasses(win)) {
    const c = (g.main ? win.georgian : g.pane.bars) ?? { across: 1, down: 1 };
    for (let j = 1; j < c.down; j++) {
      const y = g.y + (g.h * j) / c.down;
      if (g.covered && y >= g.covered[0] && y <= g.covered[1]) continue;
      for (let i = 1; i < c.across; i++) if (!cut(g.x + (g.w * i) / c.across, y)) n++;
    }
  }
  return n;
}

/**
 * The Georgian panes of a line's opening sashes: the saved counts, else worked
 * out from its first sash's size. Fixed panels above / below get theirs from
 * their own size when drawn.
 */
export function georgianOf(l: LineLike, win: WindowLayout = layoutOfPlain(l)): { across: number; down: number } {
  const g = shapeOf(l).georgian;
  const mainRow = win.rows.find((r) => r.main) ?? win.rows[0];
  const col = mainRow?.cols.find((c) => c.pane.kind !== "fan") ?? mainRow?.cols[0];
  const small = col?.pane.innerFull ? 2 * SASH_MM : 0;
  const d = georgianDefault(Math.max(1, (col?.w ?? win.W) - GLASS_OFF_W - small), Math.max(1, (mainRow?.h ?? win.H) - GLASS_OFF_H - small));
  return {
    across: clampInt(g?.across, 1, GEORGIAN_MAX.across, d.across),
    down: clampInt(g?.down, 1, GEORGIAN_MAX.down, d.down),
  };
}

/** The layout without the Georgian part (so georgianOf can measure it). */
const layoutOfPlain = (l: LineLike) => layoutOf({ ...l, georgian: false });

/** The straight height printed under the full height (العدل), when the line has a دوران. */
export function straightOf(l: LineLike): number | null {
  const s = Number(shapeOf(l).straight);
  return l.turn && l.turn !== "none" && s > 0 && s < l.height ? s : null;
}

/** Clearance when the setting was never saved (Mego, Dec 22: half a cm). */
export const DEFAULT_DRAW_CLEARANCE_MM = 5;

/** The drawings file's clearance for this company, in mm (0 = none). */
export function drawClearanceOf(cfg: { drawClearanceMm?: number }): number {
  const v = cfg.drawClearanceMm;
  if (v === undefined || v === null || !Number.isFinite(Number(v))) return DEFAULT_DRAW_CLEARANCE_MM;
  return Math.max(0, Math.min(50, Number(v)));
}

/**
 * The line as the workshop cuts it, for the drawings file only: `mm` off the
 * whole width and the whole height (100 × 100 cm → 99.5 × 99.5 with 5 mm).
 * Sizes typed inside the window (a fixed pane, the straight height, the small
 * sash, a side column) keep their values; in a typed split the last part
 * takes the difference, so the parts still add up.
 */
export function withClearance<T extends LineLike>(l: T, mm: number): T {
  const c = Number(mm) || 0;
  const W = Number(l.width) || 0, H = Number(l.height) || 0;
  if (!(c > 0) || W <= c * 2 || H <= c * 2) return l;
  const sh = shapeOf(l);
  const lessLast = (a: number[] | undefined) =>
    a && a.length ? a.map((v, i) => (i === a.length - 1 ? Math.round((Number(v) - c) * 10) / 10 : Number(v))) : a;
  const shape: WindowShape = { ...sh };
  if (sh.widths?.length) shape.widths = lessLast(sh.widths);
  if (sh.heights?.length) shape.heights = lessLast(sh.heights);
  if (sh.above?.widths?.length) shape.above = { ...sh.above, widths: lessLast(sh.above.widths) };
  if (sh.below?.widths?.length) shape.below = { ...sh.below, widths: lessLast(sh.below.widths) };
  // The few mm taken off must not move a small sash from a third to full.
  if (sh.innerByHeight && !sh.innerPart && familyOf(l.type) === "sashInSash") shape.innerPart = innerPartOf(sh, openingH(l));
  // Decor is priced by the crossings: the few mm taken off must not change them.
  const sold = l.georgianDecor ? { sold: l } : {};
  return { ...l, ...sold, width: Math.round((W - c) * 10) / 10, height: Math.round((H - c) * 10) / 10, shape };
}

/** The height of the opening sashes: the window's without its fixed panes and دوران. */
const openingH = (l: LineLike): number => layoutOfPlain(l).rows.filter((r) => r.main).reduce((a, r) => a + r.h, 0);

/** A shape with nothing in it is stored as no shape (innerByHeight alone: as a shape that is not set). */
export function cleanShape(sh: WindowShape | undefined): WindowShape | undefined {
  if (!sh) return undefined;
  const out: WindowShape = {};
  if (sh.sashes) out.sashes = sh.sashes;
  if (sh.widths?.length) out.widths = sh.widths.map(Number);
  if (sh.sideBySide) out.sideBySide = true;
  if (sh.heights?.length) out.heights = sh.heights.map(Number);
  if (Number(sh.inner) > 0) out.inner = Number(sh.inner);
  else if (sh.innerPart) out.innerPart = sh.innerPart;
  if (sh.hinge) out.hinge = sh.hinge;
  if (sh.hinges?.length) out.hinges = sh.hinges;
  if (Number(sh.bar) > 0) out.bar = Number(sh.bar);
  if (sh.opensOut) out.opensOut = true;
  if (sh.above && Number(sh.above.h) > 0) out.above = sh.above;
  if (sh.below && Number(sh.below.h) > 0) out.below = sh.below;
  if (Number(sh.straight) > 0) out.straight = Number(sh.straight);
  if (sh.side && Number(sh.side.w) > 0) out.side = sh.side;
  const ga = Number(sh.georgian?.across), gd = Number(sh.georgian?.down);
  if (ga > 0 || gd > 0) out.georgian = { ...(ga > 0 ? { across: Math.round(ga) } : {}), ...(gd > 0 ? { down: Math.round(gd) } : {}) };
  const empty = !Object.keys(out).length;
  if (sh.innerByHeight) return { ...out, innerByHeight: true, ...(empty ? { unset: true } : {}) };
  return empty ? undefined : out;
}

/** An older sash-in-sash line drawn from its notes, whose new notes give its small sash another height. */
export function newInnerWords(l: LineLike, notes: string | undefined): boolean {
  if (l.shape || familyOf(l.type) !== "sashInSash") return false;
  const say = (n: string | undefined) => {
    const sh = notesShape(n, l.height, l.type);
    return sh.inner ?? sh.innerPart;
  };
  return say(notes) !== undefined && say(notes) !== say(l.notes);
}

/** Was a shape saved on this line (in the editor or by a correction)? */
export const hasShape = (l: Pick<LineLike, "shape">) => !!l.shape && !l.shape.unset;

/** For a line that just became a sash in a sash (a new row, another type): its small sash goes by the height. Any other type: without that mark. */
export function withInnerRule<T extends LineLike>(l: T): T {
  const on = familyOf(l.type) === "sashInSash";
  if (on === !!l.shape?.innerByHeight) return l;
  if (on) return { ...l, shape: l.shape ? { ...l.shape, innerByHeight: true } : { innerByHeight: true, unset: true } };
  const { innerByHeight: _mark, unset, ...rest } = l.shape!;
  return { ...l, shape: unset ? undefined : rest };
}

// ---------------------------------------------------------------------------
// The line's notes (e.g. «فتحة شفاط مربع 25 فوق يمين»): read with fixed rules,
// no AI. What the shape editor set always wins over what the notes say.
// ---------------------------------------------------------------------------

/** Words in notes that talk about the shape. */
const SHAPE_WORDS = /شفاط|مفصل|عدل|ثابت\s*(?:من\s*|في\s*)?(?:ال)?(?:فوق|تحت)|(?:فوق|تحت)\S*\s*ثابت|ضلف|يفتح|بيفتح|(?:جمب|جنب)\s*بعض|فاصل\s*(?:ال)?زجاج|عرضي[ةه]|جورجي\S*\s*\d/;

/** Words people put between the thing and its size: «العدل للدوران 180», «ثابت تحت ارتفاع 60». */
const FILLER = String.raw`(?:\s+(?:لل?دوران|للقوس|(?:تحت|بتاع)\s*(?:ال)?دوران|ارتفاع\S*|بارتفاع\S*|طول\S*|بطول\S*|مقاس\S*|بمقاس\S*))*`;
const STRAIGHT_RE = new RegExp(String.raw`عدل\S*${FILLER}\s*[:=]?\s*(\d+(?:\.\d+)?)`);
/** «ثابت تحت 60», «ثابت من فوق 50», «ثابت تحت ارتفاع 60»; «تحته ثابت 60», «من تحت ثابت 60». */
const FIXED_RE = new RegExp(
  String.raw`ثابت\s*(?:من\s*|في\s*)?(?:ال)?(فوق|تحت)\S*${FILLER}\s*[:=]?\s*(\d+)|(فوق|تحت)\S*\s*(?:فيه\s*|في\s*)?ثابت${FILLER}\s*[:=]?\s*(\d+)`,
  "g",
);
/** A fixed pane named with no size («ثابت من تحت»): its side. */
const FIXED_NAMED_RE = /ثابت\s*(?:من\s*|في\s*)?(?:ال)?(فوق|تحت)|(فوق|تحت)\S*\s*(?:فيه\s*|في\s*)?ثابت/g;

const toLatin = (t: string) => t.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
/** A size from notes: small numbers are cm (60 → 600 mm). */
const mmOf = (n: number) => (n > 0 && n < 400 ? n * 10 : n);
const SIDE = (w?: string) => (w ? (/يمين/.test(w) ? "right" : "left") : undefined);

/** Arabic letters (without «،» and the digits). */
const AR = "\\u0621-\\u064A";
/** «تلت», «ثلث» (not تلتين, nor «تلت ضلف» = three sashes) and «تلتين», «ثلثين», as whole words. */
const THIRD = String.raw`(?<![${AR}])[وب]?(?:ال)?(?:تلت|ثلث)(?![${AR}])(?!\s*ضلف)`;
const TWO_THIRDS = String.raw`(?<![${AR}])[وب]?(?:ال)?(?:تلتين|ثلثين|تلثين)(?![${AR}])`;
/** «التلت فوق»; not «... فوق ثابت 50», where the word belongs to the fixed pane. */
const PLACE = String.raw`\s*(?:من\s+|في\s+|يبقى\s+)?(?:ال)?(فوق|تحت)(?![${AR}])(?!\s*(?:فيه\s*|في\s*)?ثابت)`;
const SMALL_SASH = String.raw`(?:(?:ال)?(?:صغير[ةه]?|داخلي[ةه]|جواني[ةه])|(?:اللي\s*)?(?:جوه|جوا|جوة))`;
const INNER_FULL_RE = new RegExp(
  String.raw`ضلف[ةه](?:\s+${SMALL_SASH})?(?:\s+(?:تبقى|تكون|هتبقى))?\s+(?:(?:بال)?(?:طول|ارتفاع)\s+)?(?:(?:ال|بال)?كامل[ةه]?(?![${AR}])|(?:ب|بنفس\s+|نفس\s+|على\s+)(?:طول|ارتفاع)\s+(?:ال)?(?:ضلف[ةه]|شباك)(?![${AR}]))`,
);

/** «مش تلت وتلتين», «بدل ضلفة كاملة», «سلك ضلفة كاملة»: not what the small sash takes. */
const NOT_INNER_RE = new RegExp(
  String.raw`(?:(?<![${AR}])(?:مش|بلاش|بدل|بدون|من\s*غير)|سلك|بليسيه|زجاج|ازاز)\s+(?:على\s+)?(?:(?:ال)?ضلف[ةه](?:\s+${SMALL_SASH})?\s+(?:بال)?كامل\S*|${THIRD}(?:\s*${TWO_THIRDS})?|${TWO_THIRDS}(?:\s*${THIRD})?)`,
  "g",
);

/** How much of the big sash the words give the small one: «ضلفة كاملة», «تلت وتلتين» (top to bottom), «التلت فوق». */
export function innerPartIn(words: string): InnerPart | undefined {
  const t = toLatin(words)
    .replace(/[أإآ]/g, "ا")
    .replace(/(?<![\d/])1\s*\/\s*3(?![\d/])|⅓/g, " تلت ")
    .replace(/(?<![\d/])2\s*\/\s*3(?![\d/])|⅔/g, " تلتين ")
    .replace(NOT_INNER_RE, " ");
  const one = t.match(new RegExp(THIRD + PLACE)), two = t.match(new RegExp(TWO_THIRDS + PLACE));
  if (one) return one[1] === "فوق" ? "third" : "twoThirds";
  if (two) return two[1] === "فوق" ? "twoThirds" : "third";
  const a = t.search(new RegExp(THIRD)), b = t.search(new RegExp(TWO_THIRDS));
  if (a >= 0 && b >= 0) return a < b ? "third" : "twoThirds";
  // «الضلفة الصغيرة تلت الارتفاع»
  const small = t.match(new RegExp(String.raw`${SMALL_SASH}\s+(?:تبقى\s+)?(?:(${TWO_THIRDS})|(${THIRD}))`));
  if (small) return small[1] ? "twoThirds" : "third";
  return INNER_FULL_RE.test(t) ? "full" : undefined;
}

/**
 * The shape the notes describe (only what they say). `old`: a sash in a sash
 * saved before its small sash was read from these words (see innerByHeight).
 */
export function notesShape(notes: string | undefined, height = 0, type = "", old = false): WindowShape {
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
  const straight = t.match(STRAIGHT_RE);
  if (straight) {
    const v = mmOf(Number(straight[1]));
    if (v > 0 && (!height || v < height)) out.straight = v;
  }
  // «ثابت تحت 60», «ثابت من فوق 50», «وتحته ثابت 60».
  for (const m of t.matchAll(FIXED_RE)) {
    const where = m[1] ?? m[3];
    const p: FixedPanel = { h: mmOf(Number(m[2] ?? m[4])) };
    // «ثابت فوق 50 مقسوم 3»: split side by side into 2–3 panes.
    const rest = t.slice((m.index ?? 0) + m[0].length).split(/[،,.؛\n]/)[0];
    const split = Number(rest.match(/(?:مقسوم|متقسم|مقسم|قسم\S*)\s*(?:على\s*|ل\s*)?(\d)/)?.[1] ?? 0);
    if (split >= 2 && split <= 3) p.split = split;
    if (where === "فوق" && !out.above) out.above = p;
    if (where === "تحت" && !out.below) out.below = p;
  }
  if (/(?:يفتح|بيفتح|فتح)\s*(?:ل|لل)?(?:بر|برا|بره|برة|خارج)/.test(t)) out.opensOut = true;
  // Sliding: «فاصل زجاج 40» / «عرضية 40» = a glazing bar in every sash, the top part's height.
  if (familyOf(type) === "sliding") {
    const bar = t.match(/(?:فاصل\s*(?:ال)?زجاج|عرضي[ةه])\s*(?:على\s*|ارتفاع\S*\s*)?(\d+(?:\.\d+)?)/);
    if (bar) {
      const v = mmOf(Number(bar[1]));
      if (v > 0 && (!height || v < height)) out.bar = v;
    }
  }
  // «جورجيا 3 في 2» / «جورجيان 3×2»: panes across and down in every sash's glass.
  const geo = t.match(/جورجي\S*\s*(\d)\s*(?:في|x|×|\*)\s*(\d)/);
  if (geo) out.georgian = { across: Number(geo[1]), down: Number(geo[2]) };
  const words: Record<string, number> = { ضلفتين: 2, "2 ضلف": 2, "3 ضلف": 3, "4 ضلف": 4, "تلات ضلف": 3, "ثلاث ضلف": 3, "اربع ضلف": 4, "اربعه ضلف": 4 };
  for (const [w, n] of Object.entries(words)) if (t.includes(w)) out.sashes = n;
  // Tilt sashes: «جمب بعض» (side by side); «فوق بعض» is the usual.
  if (familyOf(type) === "tilt" && /(?:جمب|جنب|بجانب)\s*بعض/.test(t)) out.sideBySide = true;
  // Sash in a sash: «الضلفة الصغيرة 60» = the small sash's height (cm or mm), else «ضلفة كاملة», «تلت وتلتين»...
  if (familyOf(type) === "sashInSash") {
    const small =
      t.match(/صغير[ةه]?\s*(?:ارتفاع\S*\s*)?(\d+(?:\.\d+)?)/) ??
      (old ? null : t.match(new RegExp(String.raw`ضلف[ةه]\s+${SMALL_SASH}\s*(?:(?:ب|بال)?(?:ارتفاع|طول)\S*\s*)?[:=]?\s*(\d+(?:\.\d+)?)(?!\s*\/)`)));
    if (small) {
      const v = mmOf(Number(small[1]));
      if (v > 0 && (!height || v < height)) out.inner = v;
    }
    const part = old || out.inner ? undefined : innerPartIn(t);
    if (part) out.innerPart = part;
  }
  return out;
}

/** The notes name a fixed pane above/below but give no size for it. */
export function fixedWithoutSize(notes: string | undefined, sh: WindowShape): boolean {
  if (!notes) return false;
  const t = toLatin(notes).replace(/[أإآ]/g, "ا");
  for (const m of t.matchAll(FIXED_NAMED_RE)) {
    const where = m[1] ?? m[2];
    if (where === "فوق" ? !sh.above : !sh.below) return true;
  }
  return false;
}

/** What a line's own notes say. */
const ownNotes = (l: LineLike) => notesShape(l.notes, l.height, l.type, !l.shape?.innerByHeight);
const notesFound = (l: LineLike) => Object.keys(ownNotes(l)).length > 0;

/**
 * The shape to draw: what the shape editor saved, else what the notes say.
 * (The editor opens with the notes' shape, so saving it keeps them.)
 */
export function shapeOf(l: LineLike): WindowShape {
  const sh: WindowShape = l.shape && hasShape(l) ? l.shape : { ...ownNotes(l), ...(l.shape?.innerByHeight ? { innerByHeight: true } : {}) };
  // Old form: a round fan on its own → the fixed pane it sits in.
  if (sh.roundFan && Number(sh.roundFan.size) > 0) {
    const { roundFan: rf, ...rest } = sh;
    const panel: FixedPanel = { h: roundPanelH(Number(rf.size)), fan: { size: Number(rf.size), side: "center", round: true } };
    return rf.v === "bottom" ? { ...rest, below: rest.below ?? panel } : { ...rest, above: rest.above ?? panel };
  }
  return sh;
}

/** The drawing came from the notes (shown in the review, to check). */
export const fromNotes = (l: LineLike) => !hasShape(l) && notesFound(l);

// ---------------------------------------------------------------------------
// Corrections typed in the drawings review: «Poz 3 مفصلات شمال وتحته ثابت 60»,
// «Poz 2 و 4 شفاط مدور». Same fixed rules as the notes (no AI); only the
// lines named change, and only in what the words say.
// ---------------------------------------------------------------------------

export interface ShapeFix {
  idx: number;
  poz: string;
  phrase: string;
  before: WindowShape;
  after: WindowShape;
}

export interface ShapeFixes {
  fixes: ShapeFix[];
  /** Poz numbers with no such line. */
  missing: string[];
  /** Poz whose words say nothing about the shape. */
  unread: string[];
}

const NO_FAN = /(?:بدون|من\s*غير|شيل|مافيش|مفيش)\s*(?:ال)?شفاط/;
const NO_FIXED = /(?:بدون|من\s*غير|شيل|مافيش|مفيش)\s*(?:ال)?ثابت/;
const all = (r: RegExp) => new RegExp(r.source, "g");

/** One line's shape after the words of a correction. */
/** null: the words say nothing about the shape. An empty shape = the type's plain drawing (not the notes). */
export function applyShapeWords(l: LineLike, phrase: string): WindowShape | null {
  let t = toLatin(phrase).replace(/[أإآ]/g, "ا");
  const noFan = NO_FAN.test(t);
  const noFixed = NO_FIXED.test(t);
  t = t.replace(all(NO_FAN), " ").replace(all(NO_FIXED), " ");
  const said = notesShape(t, l.height, l.type);
  if (!noFan && !noFixed && !Object.keys(said).length) return null;
  const out: WindowShape = { ...shapeOf(l) };
  if (noFixed) {
    delete out.above;
    delete out.below;
    delete out.side;
  }
  if (noFan) {
    delete out.side;
    for (const k of ["above", "below"] as const) if (out[k]?.fan) delete out[k];
  }
  // A new fan replaces the old one wherever it was.
  if (said.side || said.above?.fan || said.below?.fan) {
    delete out.side;
    for (const k of ["above", "below"] as const) if (out[k]?.fan) delete out[k];
  }
  Object.assign(out, said);
  // A new height of the small sash replaces the part chosen before, and the other way round.
  if (said.inner) delete out.innerPart;
  if (said.innerPart) delete out.inner;
  // Widths no longer fit when the sashes or the side column change.
  if ((said.sashes && said.sashes !== shapeOf(l).sashes) || said.side || noFan || noFixed) delete out.widths;
  if ((said.sashes && said.sashes !== shapeOf(l).sashes) || noFixed || said.above || said.below) delete out.heights;
  const { unset: _none, ...kept } = cleanShape(out) ?? {};
  return kept;
}

export function parseShapeFixes(text: string, lines: (LineLike & { poz?: number | string })[]): ShapeFixes {
  const res: ShapeFixes = { fixes: [], missing: [], unread: [] };
  const t = toLatin(text);
  const re = /(?:poz|بوز|بوظ|بند)\s*(\d+(?:\s*(?:و|,|،|&|-)\s*\d+)*)([\s\S]*?)(?=(?:poz|بوز|بوظ|بند)\s*\d|$)/gi;
  for (const m of t.matchAll(re)) {
    const nums = m[1].match(/\d+/g) ?? [];
    const phrase = m[2].replace(/^[\s:،,.-]+|[\s،,.-]+$/g, "");
    for (const n of nums) {
      let idx = lines.findIndex((l) => String(l.poz ?? "") === n);
      if (idx < 0 && lines.every((l) => l.poz === undefined || l.poz === "")) idx = Number(n) - 1;
      if (idx < 0 || idx >= lines.length) {
        if (!res.missing.includes(n)) res.missing.push(n);
        continue;
      }
      // Two corrections to one Poz: the second builds on the first.
      const prev = res.fixes.find((f) => f.idx === idx);
      const line = prev ? { ...lines[idx], shape: prev.after } : lines[idx];
      const after = applyShapeWords(line, phrase);
      if (after === null) {
        if (!res.unread.includes(n)) res.unread.push(n);
        continue;
      }
      if (prev) {
        prev.after = after;
        prev.phrase += " · " + phrase;
      } else res.fixes.push({ idx, poz: n, phrase, before: shapeOf(lines[idx]), after });
    }
  }
  return res;
}
