import { useEffect, useId, useMemo, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLang, useT } from "@/lib/i18n";
import { QUOTE_T, type QuoteTKey } from "@/lib/i18n-quote";
import type { QuoteLine } from "@/lib/types";
import {
  casementHinges,
  SASH_RANGE,
  cleanShape,
  fanCellWidth,
  familyOf,
  georgianCrossings,
  georgianOf,
  GEORGIAN_MAX,
  hasShape,
  innerPartH,
  innerPartOf,
  layoutOf,
  roundPanelH,
  shapeOf,
  shapeProblems,
  type FixedPanel,
  type InnerPart,
  type SidePanel,
  type WindowShape,
} from "@/lib/window-shape";
import { windowSvg } from "@/lib/window-svg";

/**
 * The window's drawing on a quotation line (0059): a thumbnail that opens the
 * shape editor, and the editor itself with a live preview. The shape is
 * optional and never changes the price, except the Georgian decor: its pieces
 * are the crossings in the drawing.
 */

const svgId = (raw: string) => "w" + raw.replace(/[^a-zA-Z0-9]/g, "");
const isFrosted = (l: Pick<QuoteLine, "glassColor">) => /مصنفر|frost/i.test(l.glassColor ?? "");

/** The drawing of a line, small (no sizes) or full. */
export function WindowDrawing({ line, compact, boxW, boxH }: { line: QuoteLine; compact?: boolean; boxW: number; boxH: number }) {
  const lang = useLang();
  const id = svgId(useId());
  const html = useMemo(
    () =>
      windowSvg(layoutOf(line), {
        boxW,
        boxH,
        id,
        compact,
        color: line.profileColor,
        frosted: isFrosted(line),
        panel: line.glass === "panel",
        fanWord: QUOTE_T[lang].fanWord,
        customWord: QUOTE_T[lang].customWord,
      }),
    [line, compact, boxW, boxH, id, lang],
  );
  return <span className="inline-block leading-none [&>svg]:max-w-full [&>svg]:h-auto" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Thumbnail button on a line; a dot when the drawing needs a look. */
export function WindowThumb({ line, onClick, size = 34 }: { line: QuoteLine; onClick: () => void; size?: number }) {
  const lang = useLang();
  const problems = line.width > 0 && line.height > 0 ? shapeProblems(line) : [];
  return (
    <button
      type="button"
      data-shape-thumb
      onClick={onClick}
      title={QUOTE_T[lang].shapeBtn}
      className="relative inline-flex items-center justify-center rounded border border-transparent hover:border-[color:var(--brand-gold)] p-0.5 align-middle"
      style={{ width: size + 6, height: size + 6 }}
    >
      {line.width > 0 && line.height > 0 ? <WindowDrawing line={line} compact boxW={size} boxH={size} /> : <span className="text-[10px] text-muted-foreground">{QUOTE_T[lang].shapeBtn}</span>}
      {problems.length > 0 && hasShape(line) && <span className="absolute -top-0.5 -end-0.5 h-2 w-2 rounded-full bg-amber-500" />}
    </button>
  );
}

const numIn = "h-9 w-24 rounded-md border border-input bg-field focus:bg-card px-2 text-sm tabular-nums";

/** Georgian bars: panes across and down in each sash, with − / +. Shown when the line has Georgian. */
function GeorgianEditor({ value, auto, onChange, tq }: { value: { across: number; down: number }; auto: boolean; onChange: (g: WindowShape["georgian"]) => void; tq: (k: QuoteTKey) => string }) {
  const step = (k: "across" | "down", d: number) => {
    const v = Math.min(GEORGIAN_MAX[k], Math.max(1, value[k] + d));
    onChange({ ...value, [k]: v });
  };
  const row = (k: "across" | "down", label: string) => (
    <div className="flex items-center gap-2 text-sm">
      <span className="w-20">{label}</span>
      <Button type="button" variant="outline" size="sm" className="h-9 w-9 px-0" data-georgian-minus={k} disabled={value[k] <= 1} onClick={() => step(k, -1)}>
        −
      </Button>
      <span className="w-8 text-center text-base font-semibold tabular-nums" data-georgian-value={k}>
        {value[k]}
      </span>
      <Button type="button" variant="outline" size="sm" className="h-9 w-9 px-0" data-georgian-plus={k} disabled={value[k] >= GEORGIAN_MAX[k]} onClick={() => step(k, 1)}>
        +
      </Button>
    </div>
  );
  return (
    <div className="space-y-2 rounded-md border p-2" data-shape-georgian>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{tq("georgianPanes")}</span>
        {auto ? (
          <span className="text-xs text-muted-foreground">{tq("georgianAuto")}</span>
        ) : (
          <button type="button" className="text-xs text-muted-foreground underline" data-georgian-reset onClick={() => onChange(undefined)}>
            {tq("georgianBackToAuto")}
          </button>
        )}
      </div>
      {row("across", tq("georgianAcross"))}
      {row("down", tq("georgianDown"))}
    </div>
  );
}

function Seg<T extends string | number>({ value, options, onChange, name }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; name: string }) {
  return (
    <div className="inline-flex rounded-md border border-input overflow-hidden" role="radiogroup">
      {options.map((o) => (
        <button
          key={String(o.v)}
          type="button"
          role="radio"
          aria-checked={value === o.v}
          data-seg={`${name}-${o.v}`}
          onClick={() => onChange(o.v)}
          className={`px-3 h-9 text-sm border-e last:border-e-0 ${value === o.v ? "bg-[color:var(--brand-navy,#1f2a44)] text-white" : "bg-card hover:bg-muted"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Casement: a fixed column on one side with the fan in it. */
function SideEditor({ side, onChange, tq }: { side?: SidePanel; onChange: (p?: SidePanel) => void; tq: (k: QuoteTKey) => string }) {
  const fan = side?.fan;
  const setFan = (round: boolean, size: number) =>
    onChange({ ...side!, w: round ? roundPanelH(size) : fanCellWidth(size), fan: { size, round: round || undefined, v: round ? "center" : "top" } });
  return (
    <div className="rounded-md border p-2 space-y-2">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          data-side
          className="h-4 w-4"
          checked={!!side}
          onChange={(e) => onChange(e.target.checked ? { at: "left", w: fanCellWidth(20), fan: { size: 20, v: "top" } } : undefined)}
        />
        {tq("shapeSide")}
      </label>
      {side && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Seg
            name="side-at"
            value={side.at}
            options={[
              { v: "right" as const, label: tq("hingeRight") },
              { v: "left" as const, label: tq("hingeLeft") },
            ]}
            onChange={(v) => onChange({ ...side, at: v })}
          />
          <label className="flex items-center gap-1">
            {tq("sheetWidth")}
            <input data-side-w className={`${numIn} w-20`} type="number" min={0} value={side.w || ""} onChange={(e) => onChange({ ...side, w: Number(e.target.value) || 0 })} />
          </label>
          <Seg
            name="side-kind"
            value={fan?.round ? "round" : "square"}
            options={[
              { v: "square", label: tq("fanSquare") },
              { v: "round", label: tq("fanRound") },
            ]}
            onChange={(v) => setFan(v === "round", v === "round" ? 15 : 20)}
          />
          <label className="flex items-center gap-1">
            {tq("shapeFanSize")}
            <input data-side-size className={`${numIn} w-16`} type="number" min={10} value={fan?.size || ""} onChange={(e) => setFan(!!fan?.round, Number(e.target.value) || 0)} />
          </label>
          <Seg
            name="side-v"
            value={fan?.v ?? "top"}
            options={[
              { v: "top" as const, label: tq("posTop") },
              ...(fan?.round ? [{ v: "center" as const, label: tq("posCenter") }] : []),
              { v: "bottom" as const, label: tq("posBottom") },
            ]}
            onChange={(v) => onChange({ ...side, fan: { ...(fan ?? { size: 20 }), v } })}
          />
        </div>
      )}
    </div>
  );
}

function PanelEditor({
  label,
  panel,
  onChange,
  tq,
  name,
  width,
  sashes,
}: {
  label: string;
  panel?: FixedPanel;
  onChange: (p?: FixedPanel) => void;
  tq: (k: QuoteTKey) => string;
  name: string;
  /** The window's width: typed part widths add up to it. */
  width: number;
  /** How many sashes stand next to the panel (more than one offers "on the sashes"). */
  sashes: number;
}) {
  const on = !!panel;
  const parts = panel ? Math.min(3, Math.max(1, panel.split ?? 1)) : 1;
  const splitValue: number | "match" = panel?.match ? "match" : parts;
  const pw = panel?.widths?.length === parts ? panel.widths : null;
  return (
    <div className="rounded-md border p-2 space-y-2">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" data-panel={name} className="h-4 w-4" checked={on} onChange={(e) => onChange(e.target.checked ? { h: 0 } : undefined)} />
        {label}
      </label>
      {on && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-1">
            {tq("shapePanelH")}
            <input data-panel-h={name} className={numIn} type="number" inputMode="numeric" min={0} value={panel.h || ""} onChange={(e) => onChange({ ...panel, h: Number(e.target.value) || 0 })} />
          </label>
          {!panel.fan && (
            <div className="flex basis-full flex-wrap items-center gap-2">
              <span>{tq("shapeSplit")}</span>
              <Seg
                name={`${name}-split`}
                value={splitValue}
                options={[
                  { v: 1 as number | "match", label: "1" },
                  { v: 2 as number | "match", label: "2" },
                  { v: 3 as number | "match", label: "3" },
                  ...(sashes > 1 ? [{ v: "match" as number | "match", label: tq("shapeSplitMatch") }] : []),
                ]}
                onChange={(v) =>
                  onChange(
                    v === "match"
                      ? { ...panel, split: undefined, widths: undefined, match: true }
                      : { ...panel, split: v === 1 ? undefined : v, widths: undefined, match: undefined },
                  )
                }
              />
            </div>
          )}
          {!panel.fan && !panel.match && parts > 1 && (
            <div className="flex basis-full flex-wrap items-center gap-2" data-panel-widths={name}>
              <span>{tq("shapePanelWidths")}</span>
              {Array.from({ length: parts }, (_, k) => (
                <input
                  key={k}
                  data-panel-w={`${name}-${k}`}
                  className={`${numIn} w-20`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  placeholder={String(Math.round((width / parts) * 10) / 10)}
                  value={pw ? pw[k] || "" : ""}
                  onChange={(e) => {
                    const base = pw ? [...pw] : Array.from({ length: parts }, () => 0);
                    base[k] = Number(e.target.value) || 0;
                    // The last one fills what is left, once the others are typed.
                    if (k < parts - 1) {
                      const rest = width - base.slice(0, parts - 1).reduce((a, b) => a + b, 0);
                      if (base.slice(0, parts - 1).every((w) => w > 0) && rest > 0) base[parts - 1] = Math.round(rest * 10) / 10;
                    }
                    onChange({ ...panel, widths: base });
                  }}
                />
              ))}
              <Button type="button" size="sm" variant="outline" onClick={() => onChange({ ...panel, widths: undefined })}>
                {tq("shapeEqual")}
              </Button>
            </div>
          )}
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              data-panel-fan={name}
              className="h-4 w-4"
              checked={!!panel.fan}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? { ...panel, split: undefined, widths: undefined, match: undefined, h: panel.h || roundPanelH(15), fan: { size: 15, side: "center", round: true } }
                    : { ...panel, fan: undefined },
                )
              }
            />
            {tq("shapeFan")}
          </label>
          {panel.fan && (
            <>
              <Seg
                name={`${name}-kind`}
                value={panel.fan.round ? "round" : "square"}
                options={[
                  { v: "round", label: tq("fanRound") },
                  { v: "square", label: tq("fanSquare") },
                ]}
                onChange={(v) => {
                  const round = v === "round";
                  const size = round ? 15 : 20;
                  // The usual pane for that fan: round 15 → 25 cm, square → its own cell.
                  onChange({ ...panel, h: round ? roundPanelH(size) : fanCellWidth(size), fan: { size, side: round ? "center" : "right", round: round || undefined } });
                }}
              />
              <label className="flex items-center gap-1">
                {tq("shapeFanSize")}
                <input className={`${numIn} w-16`} type="number" min={10} value={panel.fan.size || ""} onChange={(e) => onChange({ ...panel, fan: { ...panel.fan!, size: Number(e.target.value) || 0 } })} />
              </label>
              <Seg
                name={`${name}-fan`}
                value={panel.fan.side}
                options={[
                  ...(panel.fan.round ? [{ v: "center" as const, label: tq("posCenter") }] : []),
                  { v: "right" as const, label: tq("hingeRight") },
                  { v: "left" as const, label: tq("hingeLeft") },
                ]}
                onChange={(v) => onChange({ ...panel, fan: { ...panel.fan!, side: v } })}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Edit one line's shape. `onSave(undefined)` (or a shape that is not set) clears it. Read-only shows the drawing only. */
export function WindowShapeDialog({
  line,
  open,
  onClose,
  onSave,
  readOnly,
}: {
  line: QuoteLine | null;
  open: boolean;
  onClose: () => void;
  onSave: (shape: WindowShape | undefined) => void;
  readOnly?: boolean;
}) {
  const lang = useLang();
  const t = useT();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const [sh, setSh] = useState<WindowShape>({});
  useEffect(() => {
    // A line without a shape opens with what its notes say (saving keeps it).
    if (open && line) setSh(structuredClone(shapeOf(line)));
  }, [open, line]);
  if (!line) return null;
  const fam = familyOf(line.type);
  const [lo, hi] = SASH_RANGE[fam];
  const n = Math.min(hi, Math.max(lo, sh.sashes ?? (fam === "sliding" ? 2 : 1)));
  const draft: QuoteLine = { ...line, shape: cleanShape(sh) };
  const problems = shapeProblems(draft);
  const hasTurn = !!line.turn && line.turn !== "none";
  const set = (p: Partial<WindowShape>) => setSh((s) => ({ ...s, ...p }));
  const widths = sh.widths?.length === n ? sh.widths : null;
  const hinged = fam === "casement" || fam === "tiltTurn" || fam === "sashInSash";
  // Tilt sashes one above the other (the usual) share the opening's height.
  const stacked = fam === "tilt" && n > 1 && !sh.sideBySide;
  const openH = layoutOf(draft).rows.filter((r) => r.cols.some((c) => c.pane.kind !== "fixed" && c.pane.kind !== "fan")).reduce((a, r) => a + r.h, 0);
  const innerPart = innerPartOf(sh, openH);
  const heights = sh.heights?.length === n ? sh.heights : null;
  // Sashes (and a side column) a fixed panel can follow: none when tilt sashes are one above the other.
  const panelSashes = stacked ? 1 : n + (fam === "casement" && sh.side ? 1 : 0);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {/* Header and buttons stay put, only the middle scrolls: the close X and Save are always in reach on a phone. */}
      <DialogContent className="flex max-h-[92dvh] max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:p-0" data-shape-dialog>
        <DialogHeader className="border-b px-4 pb-3 pt-4 sm:px-6">
          <DialogTitle>
            {tq("shapeTitle")} — Poz {line.poz}
            {line.location ? ` · ${line.location}` : ""}
          </DialogTitle>
          <DialogDescription>
            {line.type} · {line.width} × {line.height} · {readOnly ? tq("drawingsViewOnly") : tq("shapeHint")}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-6">
        <div className="grid gap-4 md:grid-cols-[1fr_300px]">
          <div className="space-y-3 order-2 md:order-1">
            {!readOnly && fam !== "custom" && (
              <>
                {hi > lo && (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-sm w-28">{tq("shapeSashes")}</span>
                    <Seg
                      name="sashes"
                      value={n}
                      options={Array.from({ length: hi - lo + 1 }, (_, k) => ({ v: lo + k, label: String(lo + k) }))}
                      onChange={(v) => set({ sashes: v, widths: undefined, heights: undefined, hinges: undefined })}
                    />
                  </div>
                )}
                {fam === "tilt" && n > 1 && (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-sm w-28">{tq("shapeArrange")}</span>
                    <Seg
                      name="arrange"
                      value={sh.sideBySide ? "side" : "stacked"}
                      options={[
                        { v: "stacked", label: tq("arrangeStacked") },
                        { v: "side", label: tq("arrangeSide") },
                      ]}
                      onChange={(v) => set({ sideBySide: v === "side" || undefined, widths: undefined, heights: undefined })}
                    />
                  </div>
                )}
                {stacked && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm w-28">{tq("shapeHeights")}</span>
                    {Array.from({ length: n }, (_, k) => (
                      <input
                        key={k}
                        data-sash-h={k}
                        className={`${numIn} w-20`}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        placeholder={String(Math.round((openH / n) * 10) / 10)}
                        value={heights ? heights[k] || "" : ""}
                        onChange={(e) => {
                          const base = heights ? [...heights] : Array.from({ length: n }, () => 0);
                          base[k] = Number(e.target.value) || 0;
                          // The last one fills what is left, once the others are typed.
                          if (k < n - 1) {
                            const rest = openH - base.slice(0, n - 1).reduce((a, b) => a + b, 0);
                            if (base.slice(0, n - 1).every((h) => h > 0) && rest > 0) base[n - 1] = Math.round(rest * 10) / 10;
                          }
                          set({ heights: base });
                        }}
                      />
                    ))}
                    <Button type="button" size="sm" variant="outline" onClick={() => set({ heights: undefined })}>
                      {tq("shapeEqual")}
                    </Button>
                  </div>
                )}
                {n > 1 && !stacked && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm w-28">{tq("shapeWidths")}</span>
                    {Array.from({ length: n }, (_, k) => (
                      <input
                        key={k}
                        data-sash-w={k}
                        className={`${numIn} w-20`}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        placeholder={String(Math.round((line.width / n) * 10) / 10)}
                        value={widths ? widths[k] || "" : ""}
                        onChange={(e) => {
                          const base = widths ? [...widths] : Array.from({ length: n }, () => 0);
                          base[k] = Number(e.target.value) || 0;
                          // The last one fills what is left, once the others are typed.
                          if (k < n - 1 && n > 1) {
                            const rest = line.width - base.slice(0, n - 1).reduce((a, b) => a + b, 0);
                            if (base.slice(0, n - 1).every((w) => w > 0) && rest > 0) base[n - 1] = Math.round(rest * 10) / 10;
                          }
                          set({ widths: base });
                        }}
                      />
                    ))}
                    <Button type="button" size="sm" variant="outline" onClick={() => set({ widths: undefined })}>
                      {tq("shapeEqual")}
                    </Button>
                  </div>
                )}
                {hinged && n === 1 && (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-sm w-28">{tq("shapeHinge")}</span>
                    <Seg
                      name="hinge"
                      value={sh.hinge ?? ("" as "left" | "right")}
                      options={[
                        { v: "right", label: tq("hingeRight") },
                        { v: "left", label: tq("hingeLeft") },
                      ]}
                      onChange={(v) => set({ hinge: v })}
                    />
                  </div>
                )}
                {fam === "casement" && n > 1 && (
                  <div className="flex flex-wrap items-center gap-2" data-casement-hinges>
                    <span className="text-sm w-28">{tq("shapeHinge")}</span>
                    {casementHinges(n, sh).map((h, k, all) => (
                      <span key={k} className="inline-flex items-center gap-1">
                        <span className="text-xs font-semibold text-muted-foreground">{String.fromCharCode(65 + k)}</span>
                        <Seg
                          name={`hinge-${k}`}
                          value={h}
                          options={[
                            { v: "left" as const, label: tq("hingeLeft") },
                            { v: "right" as const, label: tq("hingeRight") },
                          ]}
                          onChange={(v) => set({ hinges: all.map((x, j) => (j === k ? v : x)) })}
                        />
                      </span>
                    ))}
                    <p className="basis-full text-xs text-muted-foreground">{tq("shapeHingesHint")}</p>
                  </div>
                )}
                {fam === "sliding" && (
                  <label className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="w-28">{tq("shapeBar")}</span>
                    <input
                      data-shape-bar
                      className={numIn}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      placeholder={tq("shapeBarPh")}
                      value={sh.bar || ""}
                      onChange={(e) => set({ bar: Number(e.target.value) || undefined })}
                    />
                    <span className="text-xs text-muted-foreground">{tq("shapeBarHint")}</span>
                  </label>
                )}
                {fam === "sashInSash" && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="w-28">{tq("shapeInner")}</span>
                    <Seg
                      name="inner"
                      value={sh.inner ? ("" as InnerPart) : innerPart}
                      options={[
                        { v: "full" as const, label: tq("innerFull") },
                        { v: "third" as const, label: tq("innerThird") },
                        { v: "twoThirds" as const, label: tq("innerTwoThirds") },
                      ]}
                      onChange={(v) => set({ innerPart: v, inner: undefined })}
                    />
                    <input
                      data-shape-inner
                      className={numIn}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      aria-label={tq("shapeInner")}
                      placeholder={String(innerPartH(innerPart, openH))}
                      value={sh.inner || ""}
                      onChange={(e) => set({ inner: Number(e.target.value) || undefined, innerPart: undefined })}
                    />
                    <span className="basis-full text-xs text-muted-foreground">{tq("shapeInnerHint")}</span>
                  </div>
                )}
                {fam === "casement" && <SideEditor side={sh.side} onChange={(p) => set({ side: p })} tq={tq} />}
                {fam === "casement" && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="h-4 w-4" checked={!!sh.opensOut} onChange={(e) => set({ opensOut: e.target.checked || undefined })} />
                    {tq("shapeOpensOut")}
                  </label>
                )}
                {line.georgian && (
                  <GeorgianEditor value={georgianOf(draft)} auto={!sh.georgian} onChange={(g) => set({ georgian: g })} tq={tq} />
                )}
                {line.georgianDecor && (
                  <p data-shape-crossings className="text-sm">
                    {tq("decorInDrawing")}: <b className="tabular-nums">{georgianCrossings(draft)}</b>
                  </p>
                )}
                {!hasTurn && (
                  <PanelEditor name="above" label={tq("shapeAbove")} panel={sh.above} onChange={(p) => set({ above: p })} tq={tq} width={line.width} sashes={panelSashes} />
                )}
                <PanelEditor name="below" label={tq("shapeBelow")} panel={sh.below} onChange={(p) => set({ below: p })} tq={tq} width={line.width} sashes={panelSashes} />
              </>
            )}
            {!readOnly && hasTurn && (
              <label className="flex flex-wrap items-center gap-2 text-sm">
                <span className="w-28">{tq("shapeStraight")}</span>
                <input data-shape-straight className={numIn} type="number" inputMode="numeric" min={0} value={sh.straight || ""} onChange={(e) => set({ straight: Number(e.target.value) || undefined })} />
              </label>
            )}
            {problems.length > 0 && (
              <ul className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 space-y-1" data-shape-problems>
                {problems.map((p) => (
                  <li key={p} className="flex items-start gap-1.5">
                    <TriangleAlert className="h-4 w-4 mt-0.5 shrink-0" />
                    {tq(p)}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="order-1 md:order-2 flex justify-center rounded-md border bg-white p-2 [&_svg]:max-h-[38vh] [&_svg]:w-auto md:[&_svg]:max-h-none" data-shape-preview>
            <WindowDrawing line={draft} boxW={290} boxH={400} />
          </div>
        </div>
        </div>
        {!readOnly && (
          <DialogFooter className="gap-2 border-t px-4 py-3 sm:justify-between sm:px-6">
            <Button type="button" variant="ghost" onClick={() => onSave(cleanShape({ innerByHeight: line.shape?.innerByHeight }))}>
              {tq("shapeClear")}
            </Button>
            <Button type="button" data-shape-save onClick={() => onSave(cleanShape(sh))}>
              {t("save")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
