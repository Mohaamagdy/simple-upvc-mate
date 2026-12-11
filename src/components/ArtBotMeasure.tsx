/**
 * Art Bot: the answer to an opening photo — the photo with what was found
 * drawn on it, the approximate size, its reference and confidence, and the
 * "record as a trial" button (phase A of measuring from photos).
 */
import { FlaskConical, Loader2 } from "lucide-react";
import { useState } from "react";
import { useLang } from "@/lib/i18n";
import { MEASURE_T, type MeasureTKey } from "@/lib/i18n-measure";
import type { Box, MeasureFail, Measured, OpeningAi } from "@/lib/measure";
import { Button } from "@/components/ui/button";

export interface OpeningMsg {
  ai: OpeningAi;
  m?: Measured;
  fail?: MeasureFail;
  priceM2: number;
  trial?: "saved";
}

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));

export function useTm() {
  const lang = useLang();
  return (k: MeasureTKey) => MEASURE_T[lang][k];
}

/** "ورقة A4" / "16 صف طوب (طوب أحمر مصمت)". */
export function refLabel(tm: (k: MeasureTKey) => string, ref: string, brickKind: string, courses?: number) {
  if (ref === "brick") {
    const kind = tm(`brick_${brickKind || "unknown"}` as MeasureTKey);
    return courses ? `${fill(tm("ref_brick"), { n: courses })} (${kind})` : kind;
  }
  return tm(`ref_${ref}` as MeasureTKey);
}

function Overlay({ src, ai }: { src: string; ai: OpeningAi }) {
  const rect = (b: Box, color: string) =>
    b && b.length === 4 && b[2] > b[0] && b[3] > b[1] ? (
      <rect
        x={b[1] / 10}
        y={b[0] / 10}
        width={(b[3] - b[1]) / 10}
        height={(b[2] - b[0]) / 10}
        fill="none"
        stroke={color}
        vectorEffect="non-scaling-stroke"
        style={{ strokeWidth: 3 }}
      />
    ) : null;
  return (
    <div className="relative mb-2 inline-block max-w-full" data-opening-photo>
      <img src={src} alt="" className="block max-h-72 max-w-full rounded-lg" />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
        {rect(ai.opening.box, "#22c55e")}
        {rect(ai.reference.kind === "brick" ? ai.reference.coursesBox : ai.reference.box, "#f97316")}
      </svg>
    </div>
  );
}

export function OpeningResult({
  o,
  preview,
  canTrial,
  onTrial,
}: {
  o: OpeningMsg;
  preview?: string;
  canTrial: boolean;
  onTrial: () => Promise<void>;
}) {
  const tm = useTm();
  const [busy, setBusy] = useState(false);
  const m = o.m;
  return (
    <div className="whitespace-normal" data-opening={m ? m.confidence : "fail"}>
      {preview && <Overlay src={preview} ai={o.ai} />}
      {!m ? (
        <p className="text-destructive" data-opening-fail={o.fail}>{tm(`fail_${o.fail ?? "no_opening"}` as MeasureTKey)}</p>
      ) : (
        <div className="space-y-1">
          <div className="font-semibold" data-opening-size>
            {fill(tm("result"), { w: Math.round(m.widthMm / 10), h: Math.round(m.heightMm / 10) })}
          </div>
          <div className="text-xs text-muted-foreground">
            {fill(tm("byRef"), { ref: refLabel(tm, m.reference, m.brickKind, o.ai.reference.courses) })}
          </div>
          <div className={`text-xs ${m.confidence === "low" ? "text-destructive" : m.confidence === "medium" ? "text-amber-600" : "text-emerald-600"}`}>
            {tm(`conf_${m.confidence}` as MeasureTKey)}
            {m.reasons.length > 0 && ` — ${m.reasons.map((r) => tm(r as MeasureTKey)).join("، ")}`}
          </div>
          {o.ai.note && <div className="text-xs text-muted-foreground">{o.ai.note}</div>}
          <div className="text-xs">{tm("added")}</div>
          {o.trial === "saved" ? (
            <div className="pt-1 text-xs text-emerald-700" data-trial-saved>{tm("trialSaved")}</div>
          ) : (
            canTrial && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2"
                  data-trial-btn
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onTrial();
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {busy ? <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" /> : <FlaskConical className="me-1 h-3.5 w-3.5" />}
                  {tm("trialBtn")}
                </Button>
                <span className="text-[11px] text-muted-foreground">{tm("trialHint")}</span>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
