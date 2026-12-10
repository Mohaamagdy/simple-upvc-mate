import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { updateCompany } from "@/lib/db";
import { useT } from "@/lib/i18n";
import { quoteConfig } from "@/lib/quote";
import type { PricedOption, QuoteConfig } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/* Lists are edited as plain text — one item per line, "name = price" when priced. */
const listToText = (l: string[]) => l.join("\n");
const textToList = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const pricedToText = (l: PricedOption[]) => l.map((o) => `${o.name} = ${o.price}`).join("\n");
function textToPriced(s: string): PricedOption[] | null {
  const out: PricedOption[] = [];
  for (const raw of textToList(s)) {
    const m = raw.match(/^(.+?)\s*=\s*([\d.]+)$/);
    if (!m) return null;
    out.push({ name: m[1].trim(), price: Number(m[2]) });
  }
  return out;
}

/** Quotation price list, option lists, sales discount cap and printed texts (0034). */
export function QuoteSettingsCard() {
  const t = useT();
  const company = useStore((s) => s.company);
  const cfg = useMemo(() => quoteConfig(company), [company]);

  const [f, setF] = useState(() => toForm(cfg));
  useEffect(() => setF(toForm(cfg)), [cfg]);

  const save = async () => {
    const profileColors = textToPriced(f.profileColors);
    const glassColors = textToPriced(f.glassColors);
    if (!profileColors || !glassColors) return toast.error(t("pricedListFormat"));
    const split = [num(f.split0), num(f.split1), num(f.split2)] as [number, number, number];
    if (Math.abs(split[0] + split[1] + split[2] - 100) > 0.001) return toast.error(t("splitMust100"));
    const next: QuoteConfig = {
      profiles: textToList(f.profiles),
      profileColors,
      glassColors,
      georgianPrice: num(f.georgianPrice),
      meshPrice: num(f.meshPrice),
      types: textToList(f.types),
      lockTypes: textToList(f.lockTypes),
      maxDiscountPct: num(f.maxDiscountPct),
      validityDays: Math.max(0, Math.round(num(f.validityDays))),
      defaultSplit: split,
      terms: f.terms.trim(),
      notes: f.notes.trim(),
    };
    try {
      await updateCompany({ quoteConfig: next });
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const area = (k: keyof typeof f, label: string, rows = 4, hint?: string) => (
    <div>
      <Label>{label}</Label>
      <Textarea rows={rows} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
  const field = (k: keyof typeof f, label: string) => (
    <div>
      <Label>{label}</Label>
      <Input type="number" min={0} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </div>
  );

  return (
    <div className="card-surface space-y-3 p-4 lg:col-span-2">
      <div>
        <h2 className="font-semibold">{t("quoteSettings")}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{t("quoteSettingsHint")}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {area("profileColors", t("profileColorPrices"), 4, t("pricedListHint"))}
        {area("glassColors", t("glassColorPrices"), 4, t("pricedListHint"))}
        <div className="grid grid-cols-2 gap-2 content-start">
          {field("meshPrice", t("meshPrice"))}
          {field("georgianPrice", t("georgianPrice"))}
          {field("maxDiscountPct", t("maxDiscountPct"))}
          {field("validityDays", t("validityDays"))}
        </div>
        {area("types", t("windowTypes"), 4, t("onePerLine"))}
        {area("lockTypes", t("lockTypes"), 4, t("onePerLine"))}
        {area("profiles", t("profiles"), 4, t("onePerLine"))}
      </div>
      <div>
        <Label>{t("defaultSplit")}</Label>
        <div className="grid max-w-md grid-cols-3 gap-2">
          {field("split0", `${t("payAdvance")} %`)}
          {field("split1", `${t("payBeforeInstall")} %`)}
          {field("split2", `${t("payAfterInstall")} %`)}
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {area("terms", t("contractTerms"), 7)}
        {area("notes", t("specNotes"), 7)}
      </div>
      <Button onClick={save}>{t("save")}</Button>
    </div>
  );
}

const num = (v: string) => (v === "" ? 0 : Number(v));

function toForm(c: QuoteConfig) {
  return {
    profiles: listToText(c.profiles),
    profileColors: pricedToText(c.profileColors),
    glassColors: pricedToText(c.glassColors),
    georgianPrice: String(c.georgianPrice),
    meshPrice: String(c.meshPrice),
    types: listToText(c.types),
    lockTypes: listToText(c.lockTypes),
    maxDiscountPct: String(c.maxDiscountPct),
    validityDays: String(c.validityDays),
    split0: String(c.defaultSplit[0]),
    split1: String(c.defaultSplit[1]),
    split2: String(c.defaultSplit[2]),
    terms: c.terms,
    notes: c.notes,
  };
}
