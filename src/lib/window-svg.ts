import { FRAME_MM, georgianDefault, MULLION_MM, OVERLAP_MM, SASH_MM, type Pane, type WindowLayout } from "./window-shape";

/**
 * Draws a window as an SVG string (0059): frame, sashes, opening marks,
 * handles, fixed panes, fan, arch and the sizes. Used by the drawing sheet,
 * the thumbnails on quotation lines and the shape editor. PURE.
 *
 * Opening marks (seen from inside):
 *   sliding   dashed arrow the way the sash moves; inner track drawn on top
 *   casement  dashed lines from the hinge-side corners to the handle side
 *   tilt      dashed lines from the bottom corners to the top (handle on top)
 *   tilt-turn casement lines and tilt lines together (handle on the side)
 *   sash in a sash  a casement with a small casement in its top part, each
 *             with its own lines and handle; fixed glass under the small one,
 *             or none when the small one is as tall as the big one
 *   fixed     a small dashed cross
 *
 * Georgian bars (جورجيه): a grid of thin profile bars across each glass,
 * as many panes as the line says (or worked out from the glass's size).
 */

/** Spelling-proof colour name: إ/أ/آ → ا, ى → ي, ة → ه, lower case. */
const normColor = (c: string) =>
  c.trim().toLowerCase().replace(/[إأآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");

/**
 * Profile colours the drawing knows, first match wins (golden oak before
 * wood, anthracite before grey). `tone` sets the line colour on top.
 */
const PROFILE_FILLS: { re: RegExp; fill: string; tone: "light" | "dark" | "deep" }[] = [
  { re: /اوف|off|كريم|cream|ivory|بيج|beige/, fill: "#E9DFC6", tone: "light" },
  { re: /جولدن|golden/, fill: "#A8682E", tone: "dark" },
  { re: /ماهوجن|mahogany/, fill: "#6A3424", tone: "dark" },
  { re: /بني|خشب|جوز|بلوط|oak|brown|wood|walnut/, fill: "#7A5536", tone: "dark" },
  { re: /انثراسيت|انتراسيت|anthracite/, fill: "#41464B", tone: "deep" },
  { re: /جراي|رمادي|رصاصي|فضي|grey|gray|silver/, fill: "#8A9096", tone: "dark" },
  { re: /اسود|black/, fill: "#262626", tone: "deep" },
];

function profileTone(color: string): { fill: string; tone: "light" | "dark" | "deep" } {
  const c = normColor(color);
  return PROFILE_FILLS.find((p) => p.re.test(c)) ?? { fill: "#FFFFFF", tone: "light" };
}

/** Frame colour from the profile colour's name (white when unknown). */
export function profileFill(color: string): string {
  return profileTone(color).fill;
}

export interface SvgOptions {
  /** Box the drawing must fit, in px. */
  boxW: number;
  boxH: number;
  /** Profile colour name (frame fill). */
  color?: string;
  /** Frosted glass (مصنفر): dotted. */
  frosted?: boolean;
  /** A solid panel instead of glass (بانل): the profile colour with faint lines across. */
  panel?: boolean;
  /** Thumbnail: no sizes, no letters. */
  compact?: boolean;
  /** Unique id prefix for clip paths (several drawings on one page). */
  id: string;
  /** Words printed in the drawing (a fan's label). */
  fanWord?: string;
  /** Written across a type we cannot draw (شكل خاص). */
  customWord?: string;
}

const f1 = (n: number) => n.toFixed(1);

export function windowSvg(win: WindowLayout, o: SvgOptions): string {
  const compact = !!o.compact;
  const padL = compact ? 2 : 58, padB = compact ? 2 : 46, padT = compact ? 2 : 22, padR = compact ? 2 : 6;
  const s = Math.min((o.boxW - padL - padR) / win.W, (o.boxH - padT - padB) / win.H);
  const ox = padL, oy = padT;
  const X = (mm: number) => ox + mm * s, Y = (mm: number) => oy + mm * s;
  const minF = compact ? 1.6 : 5;
  const F = Math.max(minF, FRAME_MM * s), S = Math.max(compact ? 1.4 : 4, SASH_MM * s), M = Math.max(minF, MULLION_MM * s);
  const { fill, tone } = profileTone(o.color ?? "");
  // Lines stay visible on a black or anthracite frame.
  const line = tone === "deep" ? "#9AA1A8" : tone === "dark" ? "#2b2b2b" : "#4B5563";
  const sw = compact ? 0.6 : 0.9;
  const glass = o.panel ? `url(#${o.id}pn)` : o.frosted ? `url(#${o.id}fr)` : `url(#${o.id}gl)`;
  const blue = "#2563EB";
  const dash = compact ? `stroke-dasharray="2 1.5"` : `stroke-dasharray="5 3"`;
  const out: string[] = [];
  let glassClip = "";
  const rect = (x: number, y: number, w: number, h: number, f: string, extra = "") =>
    out.push(`<rect x="${f1(x)}" y="${f1(y)}" width="${f1(Math.max(0, w))}" height="${f1(Math.max(0, h))}" fill="${f}" stroke="${line}" stroke-width="${sw}" ${extra}/>`);
  const ln = (x1: number, y1: number, x2: number, y2: number, st = line, extra = "") =>
    out.push(`<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${st}" stroke-width="${sw}" ${extra}/>`);
  /** A profile ring (sash) with mitred corners, then its glass. */
  const ring = (x: number, y: number, w: number, h: number, t: number) => {
    rect(x, y, w, h, fill);
    rect(x + t, y + t, w - 2 * t, h - 2 * t, glass, glassClip);
    ln(x, y, x + t, y + t); ln(x + w, y, x + w - t, y + t); ln(x, y + h, x + t, y + h - t); ln(x + w, y + h, x + w - t, y + h - t);
    return { gx: x + t, gy: y + t, gw: w - 2 * t, gh: h - 2 * t };
  };
  const handleV = (x: number, cy: number) => {
    if (compact) return;
    out.push(`<rect x="${f1(x - 2)}" y="${f1(cy - 9)}" width="4" height="18" rx="2" fill="#9CA3AF" stroke="#4B5563" stroke-width="0.6"/>`);
  };
  const handleH = (cx: number, y: number) => {
    if (compact) return;
    out.push(`<rect x="${f1(cx - 12)}" y="${f1(y - 2)}" width="24" height="4" rx="2" fill="#9CA3AF" stroke="#4B5563" stroke-width="0.6"/>`);
  };
  const oval = (x: number, cy: number) => {
    if (compact) return;
    out.push(`<ellipse cx="${f1(x)}" cy="${f1(cy)}" rx="3" ry="8" fill="#E5E7EB" stroke="#4B5563" stroke-width="0.7"/>`);
  };
  let letter = 0;
  const L = () => String.fromCharCode(65 + letter++);
  const label = (cx: number, y: number, t: string) => {
    if (compact) return;
    out.push(`<text x="${f1(cx)}" y="${f1(y)}" font-size="12" font-weight="700" text-anchor="middle" fill="#111827" font-family="Arial, sans-serif">${t}</text>`);
  };
  const cross = (cx: number, cy: number, r: number) => {
    ln(cx - r, cy, cx + r, cy, blue, dash);
    ln(cx, cy - r, cx, cy + r, blue, dash);
  };
  /** A round fan hole (شفاط مدور) in a fixed pane's glass: in its middle, or towards one side. */
  const hole = (gx: number, gy: number, gw: number, gh: number, h?: { size: number; side: "left" | "right" | "center" }) => {
    if (!h) return;
    const r = Math.min((h.size * 10 * s) / 2, gw * 0.4, gh * 0.4);
    const pad = Math.max(2, r * 0.5);
    const cx = h.side === "right" ? gx + gw - pad - r : h.side === "left" ? gx + pad + r : gx + gw / 2;
    const cy = gy + gh / 2;
    out.push(`<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r)}" fill="#fff" stroke="${blue}" stroke-width="${sw}"/>`);
    for (let k = 0; k < 3; k++) {
      const an = (k * 120 * Math.PI) / 180;
      out.push(`<path d="M${f1(cx)},${f1(cy)} q ${f1(r * 0.9 * Math.cos(an + 0.6))},${f1(r * 0.9 * Math.sin(an + 0.6))} ${f1(r * 0.85 * Math.cos(an))},${f1(r * 0.85 * Math.sin(an))}" fill="none" stroke="${blue}" stroke-width="${sw}"/>`);
    }
    // The label beside the hole, on the side with room.
    // Beside the hole when the pane is wide, under it when it is narrow.
    const wide = gw - 2 * r > 120;
    const lx = !wide ? cx : h.side === "right" ? cx - r - 4 : cx + r + 4;
    const ly = !wide ? Math.min(cy + r + 11, gy + gh - 3) : cy + 3;
    if (!compact) out.push(`<text x="${f1(lx)}" y="${f1(ly)}" font-size="9" text-anchor="${!wide ? "middle" : h.side === "right" ? "end" : "start"}" fill="${blue}" font-family="Cairo, Arial, sans-serif">${o.fanWord ?? "Fan"} ${Number(h.size)}</text>`);
  };
  /** Georgian bars across a glass: `c` panes across and down, else worked out from the glass's size. */
  const bars = (g: { gx: number; gy: number; gw: number; gh: number }, c?: { across: number; down: number }) => {
    if (!win.georgian || o.panel || g.gw <= 0 || g.gh <= 0) return;
    const n = c ?? georgianDefault(g.gw / s, g.gh / s);
    const b = Math.max(compact ? 0.6 : 1.6, 20 * s);
    for (let i = 1; i < n.across; i++) rect(g.gx + (g.gw * i) / n.across - b / 2, g.gy, b, g.gh, fill, glassClip);
    for (let j = 1; j < n.down; j++) rect(g.gx, g.gy + (g.gh * j) / n.down - b / 2, g.gw, b, fill, glassClip);
  };
  const arrow = (a: number, b: number, cy: number) => {
    ln(a, cy, b, cy, blue, dash);
    const d = b > a ? -1 : 1, k = compact ? 2.5 : 6, kk = compact ? 2 : 5;
    ln(b, cy, b + d * k, cy - kk, blue);
    ln(b, cy, b + d * k, cy + kk, blue);
  };

  // ---- frame (arched when the line has a دوران) ----
  const rise = win.arch?.rise ?? 0;
  const R = rise ? (win.W * win.W) / 4 / (2 * rise) + rise / 2 : 0;
  /** The region under the arch, `off` mm in from the outside. */
  const archPath = (off: number) => {
    const r = R - off, half = win.W / 2 - off;
    const yA = R - Math.sqrt(Math.max(0, r * r - half * half));
    return `M${f1(X(off))},${f1(Y(win.H - off))} L${f1(X(off))},${f1(Y(yA))} A${f1(r * s)},${f1(r * s)} 0 0 1 ${f1(X(win.W - off))},${f1(Y(yA))} L${f1(X(win.W - off))},${f1(Y(win.H - off))} Z`;
  };
  const arcOnly = (off: number) => {
    const r = R - off, half = win.W / 2 - off;
    const yA = R - Math.sqrt(Math.max(0, r * r - half * half));
    return `M${f1(X(off))},${f1(Y(yA))} A${f1(r * s)},${f1(r * s)} 0 0 1 ${f1(X(win.W - off))},${f1(Y(yA))}`;
  };
  const Fmm = F / s, Smm = S / s;
  const moving = win.arch?.kind === "moving";
  if (rise) {
    out.push(`<clipPath id="${o.id}cF"><path d="${archPath(Fmm)}"/></clipPath><clipPath id="${o.id}cS"><path d="${archPath(Fmm + Smm)}"/></clipPath>`);
    out.push(`<path d="${archPath(0)}" fill="${fill}" stroke="${line}" stroke-width="${sw}"/>`);
    out.push(`<path d="${archPath(Fmm)}" fill="${moving ? "#F9FAFB" : glass}" stroke="${line}" stroke-width="${sw}"/>`);
  } else {
    rect(X(0), Y(0), win.W * s, win.H * s, fill);
    rect(X(0) + F, Y(0) + F, win.W * s - 2 * F, win.H * s - 2 * F, "#F9FAFB");
    ln(X(0), Y(0), X(0) + F, Y(0) + F);
    ln(X(win.W), Y(0), X(win.W) - F, Y(0) + F);
  }
  ln(X(0), Y(win.H), X(0) + F, Y(win.H) - F);
  ln(X(win.W), Y(win.H), X(win.W) - F, Y(win.H) - F);

  if (rise && !moving) {
    const cx = X(win.W / 2);
    cross(cx, Y(rise * 0.6), compact ? 3 : 12);
    label(cx, Y(rise) - M / 2 - 4, L());
    rect(X(0) + F, Y(rise) - M / 2, win.W * s - 2 * F, M, fill);
  }

  // ---- rows, top to bottom ----
  let yAt = rise;
  win.rows.forEach((row, ri) => {
    const archRow = moving && ri === 0;
    if (archRow) {
      out.push(`<g clip-path="url(#${o.id}cF)">`);
      glassClip = `clip-path="url(#${o.id}cS)"`;
    }
    const top = ri === 0 ? (rise && !moving ? Y(rise) + M / 2 : Y(0) + F) : Y(yAt) + M / 2;
    const bot = ri === win.rows.length - 1 ? Y(win.H) - F : Y(yAt + row.h) - M / 2;
    if (ri > 0) rect(X(0) + F, Y(yAt) - M / 2, win.W * s - 2 * F, M, fill); // transom
    const left = X(0) + F, right = X(win.W) - F;
    const cy0 = (top + bot) / 2;

    if (row.sliding) {
      const n = row.cols.length, ov = OVERLAP_MM * s;
      let xAt = 0;
      const sashes = row.cols.map((c, i) => {
        const x1 = i === 0 ? left : X(xAt) - ov / 2;
        const x2 = i === n - 1 ? right : X(xAt + c.w) + ov / 2;
        xAt += c.w;
        return { x1, x2 };
      });
      // Outer track first, the inner (middle) sashes on top.
      const order = n === 3 ? [0, 2, 1] : n === 4 ? [0, 3, 1, 2] : sashes.map((_, i) => i);
      const dirs: ("r" | "l" | "both")[] =
        n === 3 ? ["r", "both", "l"] : n === 4 ? ["r", "l", "r", "l"] : sashes.map((_, i) => (i < n / 2 ? "r" : "l"));
      const letters = sashes.map(() => L());
      const a = compact ? 6 : 22;
      order.forEach((i) => {
        const { x1, x2 } = sashes[i];
        const g = ring(x1, top, x2 - x1, bot - top, S);
        bars(g, row.main ? win.georgian : undefined);
        if (row.bar) {
          // The glazing bar: across the glass only, inside the sash.
          const by = Y(yAt + row.bar);
          rect(g.gx, by - (M * 0.6) / 2, g.gw, M * 0.6, fill);
        }
        hole(g.gx, g.gy, g.gw, g.gh, row.cols[i].pane.hole);
        const mid = g.gx + g.gw / 2;
        if (dirs[i] === "r") arrow(mid - a, mid + a, cy0);
        else if (dirs[i] === "l") arrow(mid + a, mid - a, cy0);
        else {
          arrow(mid, mid + a, cy0);
          arrow(mid, mid - a, cy0);
        }
        label(mid, g.gy + g.gh - 6, letters[i]);
      });
      oval(sashes[0].x1 + S / 2, cy0);
      oval(sashes[n - 1].x2 - S / 2, cy0);
      if (n === 4) oval(sashes[2].x1 + S / 2, cy0);
    } else {
      let xAt = 0;
      row.cols.forEach((c, ci) => {
        // A casement pair closes on itself: no mullion between its two sashes.
        const meetsPrev = ci > 0 && !!c.pane.meets;
        const meetsNext = ci < row.cols.length - 1 && !!row.cols[ci + 1].pane.meets;
        const x1 = ci === 0 ? left : meetsPrev ? X(xAt) : X(xAt) + M / 2;
        const x2 = ci === row.cols.length - 1 ? right : meetsNext ? X(xAt + c.w) : X(xAt + c.w) - M / 2;
        if (ci > 0 && !meetsPrev) rect(X(xAt) - M / 2, top, M, bot - top, fill); // mullion
        xAt += c.w;
        const p = c.pane, w = x2 - x1, h = bot - top, cx = x1 + w / 2;
        /** A fixed pane (glass, cross, round hole) or a square fan cell. */
        const fixedPane = (p: Pane, x1: number, x2: number, top: number, bot: number, own = false) => {
          const w = x2 - x1, h = bot - top, cx = x1 + w / 2, cy = top + h / 2;
          rect(x1, top, w, h, glass, glassClip);
          if (p.kind === "fixed" && !p.hole && win.family !== "custom") bars({ gx: x1, gy: top, gw: w, gh: h }, own && row.main ? win.georgian : p.bars);
          hole(x1, top, w, h, p.hole);
          if (p.kind === "fixed" && win.family === "custom" && !compact)
            out.push(`<text x="${f1(cx)}" y="${f1(cy + 6)}" font-size="16" font-weight="700" text-anchor="middle" fill="#B45309" font-family="Cairo, Arial, sans-serif">${o.customWord ?? "?"}</text>`);
          else if (p.kind === "fixed" && win.family === "custom") out.push(`<text x="${f1(cx)}" y="${f1(cy + 4)}" font-size="11" font-weight="700" text-anchor="middle" fill="#B45309">?</text>`);
          else if (p.kind === "fixed" && !p.hole) cross(cx, cy, compact ? Math.min(3, w / 4) : Math.min(14, w / 4));
          else if (p.kind === "fan") {
            const r = Math.min(w, h) * 0.26;
            out.push(`<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r)}" fill="#fff" stroke="${blue}" stroke-width="${sw}"/>`);
            for (let k = 0; k < 3; k++) {
              const an = (k * 120 * Math.PI) / 180;
              out.push(
                `<path d="M${f1(cx)},${f1(cy)} q ${f1(r * 0.9 * Math.cos(an + 0.6))},${f1(r * 0.9 * Math.sin(an + 0.6))} ${f1(r * 0.85 * Math.cos(an))},${f1(r * 0.85 * Math.sin(an))}" fill="none" stroke="${blue}" stroke-width="${sw}"/>`,
              );
            }
            if (!compact) out.push(`<text x="${f1(x1 + 4)}" y="${f1(top + 11)}" font-size="9" fill="${blue}" font-family="Cairo, Arial, sans-serif">${o.fanWord ?? "Fan"} ${p.fan ?? ""}</text>`);
          }
          label(p.hole && p.hole.side !== "left" ? x1 + 12 : p.hole ? x2 - 12 : cx, top + h - 5, L());
        };
        if (c.stack) {
          // A side column split top to bottom: transoms between its cells.
          let yy = yAt;
          c.stack.forEach((cell, k) => {
            const t = k === 0 ? top : Y(yy) + M / 2;
            const b = k === c.stack!.length - 1 ? bot : Y(yy + cell.h) - M / 2;
            if (k > 0) rect(x1, Y(yy) - M / 2, x2 - x1, M, fill);
            fixedPane(cell.pane, x1, x2, t, b);
            yy += cell.h;
          });
        } else if (p.kind === "fixed" || p.kind === "fan") {
          fixedPane(p, x1, x2, top, bot, true);
        } else {
          const g = ring(x1, top, w, h, S);
          // A small sash as tall as the big one has the only glass: its bars are drawn with it.
          if (!p.innerFull) bars(g, row.main ? win.georgian : undefined);
          /** Hinge-side corners to the middle of the handle side; small hinge marks on the hinge side. */
          const sideLines = (gg: { gx: number; gy: number; gw: number; gh: number }, hr: boolean, st: string, hy1: number, hy2: number, hingeX: number) => {
            const hx = hr ? gg.gx + gg.gw : gg.gx, kx = hr ? gg.gx : gg.gx + gg.gw;
            ln(hx, gg.gy, kx, gg.gy + gg.gh / 2, blue, st);
            ln(hx, gg.gy + gg.gh, kx, gg.gy + gg.gh / 2, blue, st);
            if (!compact) out.push(`<rect x="${f1(hingeX - 2)}" y="${f1(hy1)}" width="4" height="10" fill="#9CA3AF"/><rect x="${f1(hingeX - 2)}" y="${f1(hy2 - 10)}" width="4" height="10" fill="#9CA3AF"/>`);
          };
          if (p.kind === "tiltTurn") {
            const hr = p.hinge !== "left";
            ln(g.gx, g.gy + g.gh, g.gx + g.gw / 2, g.gy, blue, dash);
            ln(g.gx + g.gw, g.gy + g.gh, g.gx + g.gw / 2, g.gy, blue, dash);
            sideLines(g, hr, dash, top + 8, bot - 8, hr ? x2 : x1);
            if (!p.noHandle) handleV(hr ? x1 + S / 2 : x2 - S / 2, g.gy + g.gh / 2);
          } else if (p.kind === "sashInSash") {
            const hr = p.hinge !== "left";
            // The small sash: from the glass top down to its bar (centred `inner` mm from the row's top),
            // or over the whole glass with no bar.
            const barY = Y(yAt + (p.inner ?? row.h * 0.66));
            const barT = p.innerFull ? g.gy + g.gh : Math.max(g.gy + 2 * S, barY - M / 2);
            if (!p.innerFull) rect(g.gx, barT, g.gw, M, fill); // the bar under the small sash
            const ig = ring(g.gx, g.gy, g.gw, barT - g.gy, S);
            if (p.innerFull) bars(ig, row.main ? win.georgian : undefined);
            sideLines(ig, hr, dash, g.gy + 6, barT - 6, hr ? g.gx + g.gw : g.gx);
            handleV(hr ? ig.gx - S / 2 : ig.gx + ig.gw + S / 2, ig.gy + ig.gh / 2);
            // The big sash, over the whole height.
            sideLines(g, hr, dash, top + 8, bot - 8, hr ? x2 : x1);
            handleV(hr ? x1 + S / 2 : x2 - S / 2, g.gy + g.gh / 2);
          } else if (p.kind === "casement") {
            const hr = p.hinge !== "left";
            const hingeX = hr ? g.gx + g.gw : g.gx, handleX = hr ? g.gx : g.gx + g.gw;
            const outDash = win.opensOut ? (compact ? `stroke-dasharray="0.8 1.6"` : `stroke-dasharray="1.5 3"`) : dash;
            ln(hingeX, g.gy, handleX, g.gy + g.gh / 2, blue, outDash);
            ln(hingeX, g.gy + g.gh, handleX, g.gy + g.gh / 2, blue, outDash);
            if (!p.noHandle) handleV(hr ? x1 + S / 2 : x2 - S / 2, g.gy + g.gh / 2);
            if (!compact) {
              const hx = hr ? x2 - 2 : x1 - 2;
              out.push(`<rect x="${f1(hx)}" y="${f1(top + 8)}" width="4" height="10" fill="#9CA3AF"/><rect x="${f1(hx)}" y="${f1(bot - 18)}" width="4" height="10" fill="#9CA3AF"/>`);
            }
          } else {
            ln(g.gx, g.gy + g.gh, g.gx + g.gw / 2, g.gy, blue, dash);
            ln(g.gx + g.gw, g.gy + g.gh, g.gx + g.gw / 2, g.gy, blue, dash);
            handleH(cx, top + S / 2);
          }
          hole(g.gx, g.gy, g.gw, g.gh, p.hole);
          label(cx, g.gy + g.gh - (p.innerFull ? S : 0) - 5, L());
        }
      });
    }
    yAt += row.h;
    if (archRow) {
      out.push(`</g>`);
      glassClip = "";
      out.push(`<path d="${arcOnly(Fmm)}" fill="none" stroke="${line}" stroke-width="${sw}"/><path d="${arcOnly(Fmm + Smm)}" fill="none" stroke="${line}" stroke-width="${sw}"/>`);
    }
  });

  // ---- sizes ----
  if (!compact) {
    const grey = "#6B7280";
    const n1 = (v: number) => String(Math.round(v * 10) / 10);
    const dim = (x1: number, y1: number, x2: number, y2: number, txt: string, vertical: boolean) => {
      ln(x1, y1, x2, y2, grey);
      if (vertical) {
        ln(x1 - 4, y1, x1 + 4, y1, grey);
        ln(x2 - 4, y2, x2 + 4, y2, grey);
      } else {
        ln(x1, y1 - 4, x1, y1 + 4, grey);
        ln(x2, y2 - 4, x2, y2 + 4, grey);
      }
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      out.push(
        vertical
          ? `<text transform="translate(${f1(mx - 4)},${f1(my)}) rotate(-90)" font-size="10" text-anchor="middle" fill="#111827" font-family="Arial, sans-serif">${txt}</text>`
          : `<text x="${f1(mx)}" y="${f1(my - 3)}" font-size="10" text-anchor="middle" fill="#111827" font-family="Arial, sans-serif">${txt}</text>`,
      );
    };
    const base = Y(win.H);
    const last = win.rows[win.rows.length - 1];
    const first = win.rows[0];
    const widthsOf = (r: typeof last) => r.cols.map((c) => c.w).join(",");
    if (last.cols.length > 1) {
      let a = 0;
      last.cols.forEach((c) => {
        dim(X(a), base + 16, X(a + c.w), base + 16, n1(c.w), false);
        a += c.w;
      });
    }
    // The top row's widths too, above the drawing, when they differ.
    const top = win.rows.find((r) => r.cols.length > 1 && widthsOf(r) !== widthsOf(last));
    if (top && top === first && !rise) {
      let a = 0;
      top.cols.forEach((c) => {
        dim(X(a), oy - 10, X(a + c.w), oy - 10, n1(c.w), false);
        a += c.w;
      });
    }
    dim(X(0), base + 34, X(win.W), base + 34, `W = ${n1(win.W)}`, false);
    const vparts = [
      ...(rise ? [rise] : []),
      ...win.rows.flatMap((r) => {
        const inner = r.cols.find((c) => c.pane.kind === "sashInSash")?.pane.inner ?? r.bar;
        return inner && inner < r.h ? [inner, Math.round((r.h - inner) * 10) / 10] : [r.h];
      }),
    ];
    if (vparts.length > 1) {
      let a = 0;
      vparts.forEach((h) => {
        dim(ox - 18, Y(a), ox - 18, Y(a + h), n1(h), true);
        a += h;
      });
    }
    dim(ox - 40, Y(0), ox - 40, Y(win.H), `H = ${n1(win.H)}`, true);
  }

  const totalW = ox + win.W * s + padR;
  const totalH = oy + win.H * s + padB;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${f1(totalW)}" height="${f1(totalH)}" viewBox="0 0 ${f1(totalW)} ${f1(totalH)}" direction="ltr"><defs><linearGradient id="${o.id}gl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#E3F6FB"/><stop offset="1" stop-color="#C9ECF5"/></linearGradient><pattern id="${o.id}fr" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#EEF1F4"/><circle cx="1.5" cy="1.5" r="0.8" fill="#CBD2D9"/><circle cx="4.5" cy="4.5" r="0.8" fill="#CBD2D9"/></pattern><pattern id="${o.id}pn" width="8" height="${compact ? 6 : 16}" patternUnits="userSpaceOnUse"><rect width="8" height="${compact ? 6 : 16}" fill="${fill}"/><line x1="0" y1="${compact ? 5.6 : 15.5}" x2="8" y2="${compact ? 5.6 : 15.5}" stroke="${line}" stroke-opacity="0.35" stroke-width="${compact ? 0.4 : 0.8}"/></pattern></defs>${out.join("")}</svg>`;
}
