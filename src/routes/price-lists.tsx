import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Copy, Plus, Star, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { renameStockProfile, updateCompany } from "@/lib/db";
import { renamedProfiles } from "@/lib/stock";
import { useLang, useT } from "@/lib/i18n";
import { MESH_KEY, QUOTE_T, TURN_KEY, type QuoteTKey } from "@/lib/i18n-quote";
import { MESH_TYPES, SASH_TYPE_NAME, TILT_TURN_TYPE_NAME, TURN_TYPES, profilesOf, quoteConfig } from "@/lib/quote";
import { drawClearanceOf } from "@/lib/window-shape";
import type { MeshType, PriceList, PricedOption, QuoteConfig, TurnType, TypeDefaults } from "@/lib/types";
import { PageHeader } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { profileLogo } from "@/lib/print-docs";

/**
 * Quotation price lists (0035): one or more per profile, one of them the
 * profile's default, plus the general quotation settings that used to sit in
 * Settings. Everything is saved in company_settings.quote_config.
 */
export const Route = createFileRoute("/price-lists")({
  component: PriceListsPage,
});

const num = (v: string) => (v === "" ? 0 : Number(v));
const textToList = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now()));

/**
 * Editable "name — price — more prices" rows: profile colours (per m², per m²
 * as a sash inside a sash, extra per m² as a panel instead of glass) and glass colours
 * (single, double).
 */
function PricedRows<R extends PricedOption>({
  label,
  rows,
  onChange,
  tq,
  two,
}: {
  label: string;
  rows: R[];
  onChange: (rows: R[]) => void;
  tq: (k: QuoteTKey) => string;
  two: { first: string; more: { field: "double" | "sash" | "panel"; label: string }[] };
}) {
  const set = (i: number, patch: Record<string, unknown>) => onChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  // Shrink to the card (no sideways scroll, even on a phone): the name takes a
  // little more room than each price.
  const price = "h-8 min-w-0 flex-1 px-2";
  const valueOf = (r: R, field: string) => Number((r as unknown as Record<string, unknown>)[field]) || 0;
  const glass = two.more.some((m) => m.field === "double");
  return (
    <div data-priced={glass ? "glass" : "profile"} className="min-w-0">
      <Label>{label}</Label>
      {rows.length > 0 && (
        <div className="mt-1 flex gap-1 text-xs text-muted-foreground">
          <span className="min-w-0 flex-[1.4] truncate">{tq("name")}</span>
          <span className="min-w-0 flex-1 truncate" title={two.first}>{two.first}</span>
          {two.more.map((m) => (
            <span key={m.field} className="min-w-0 flex-1 truncate" title={m.label}>{m.label}</span>
          ))}
          <span className="w-8 shrink-0" />
        </div>
      )}
      <div className="mt-1 space-y-1">
        {rows.map((r, i) => (
          <div key={i} className="flex gap-1">
            <Input className="h-8 min-w-0 flex-[1.4] px-2" placeholder={tq("name")} value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
            <Input
              className={price}
              type="number"
              min={0}
              data-p={glass ? "single" : "price"}
              placeholder={two.first}
              aria-label={`${r.name} ${two.first}`}
              value={r.price || ""}
              onChange={(e) => set(i, { price: num(e.target.value) })}
            />
            {two.more.map((m) => (
              <Input
                key={m.field}
                className={price}
                type="number"
                min={0}
                data-p={m.field}
                placeholder={m.label}
                aria-label={`${r.name} ${m.label}`}
                value={valueOf(r, m.field) || ""}
                onChange={(e) => set(i, { [m.field]: num(e.target.value) })}
              />
            ))}
            <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={() => onChange(rows.filter((_, idx) => idx !== i))}>
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 text-xs"
          onClick={() => onChange([...rows, { name: "", price: 0, ...Object.fromEntries(two.more.map((m) => [m.field, 0])) } as unknown as R])}
        >
          <Plus className="h-3.5 w-3.5 me-1" /> {tq("addRow")}
        </Button>
      </div>
    </div>
  );
}

function PriceListsPage() {
  const t = useT();
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const company = useStore((s) => s.company);
  const cfg = useMemo(() => quoteConfig(company), [company]);

  const [lists, setLists] = useState<PriceList[]>(cfg.priceLists);
  const [g, setG] = useState(() => toForm(cfg));
  const [typeDefs, setTypeDefs] = useState<Record<string, TypeDefaults>>(cfg.typeDefaults);
  const [logos, setLogos] = useState<Record<string, string>>(cfg.profileLogos ?? {});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setLists(cfg.priceLists);
    setG(toForm(cfg));
    setTypeDefs(cfg.typeDefaults);
    setLogos(cfg.profileLogos ?? {});
  }, [cfg]);
  const uploadLogo = async (profile: string, file: File | undefined) => {
    if (!file) return;
    try {
      const url = await shrinkLogo(file);
      setLogos((m) => ({ ...m, [profile]: url }));
    } catch {
      toast.error(tq("profileLogoUpload"));
    }
  };
  const patchType = (type: string, patch: TypeDefaults) =>
    setTypeDefs((d) => ({ ...d, [type]: { ...d[type], ...patch } }));

  const allGlass = [...new Set(lists.flatMap((l) => l.glassColors.map((c) => c.name.trim()).filter(Boolean)))];
  const patchList = (id: string, patch: Partial<PriceList>) =>
    setLists((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  /** One default per profile. */
  const makeDefault = (pl: PriceList) =>
    setLists((ls) => ls.map((l) => (l.profile === pl.profile ? { ...l, isDefault: l.id === pl.id } : l)));
  const copyList = (pl: PriceList) =>
    setLists((ls) => [...ls, { ...structuredClone(pl), id: newId(), name: `${pl.name} (2)`, isDefault: false }]);
  const addList = () => {
    const base = lists[lists.length - 1];
    setLists((ls) => [
      ...ls,
      {
        id: newId(),
        name: "",
        profile: "",
        isDefault: false,
        profileColors: base ? structuredClone(base.profileColors) : [],
        glassColors: base ? structuredClone(base.glassColors) : [],
        georgianPrice: base?.georgianPrice ?? 0,
        georgianDecorPrice: base?.georgianDecorPrice ?? 0,
        tiltTurnPrice: base?.tiltTurnPrice ?? 0,
        plissePrice: base?.plissePrice ?? 0,
        plisse2Price: base?.plisse2Price ?? 0,
        plisseBlackoutPrice: base?.plisseBlackoutPrice ?? 0,
        blackoutPrice: base?.blackoutPrice ?? 0,
        jumboPrice: base?.jumboPrice ?? 0,
        superJumboPrice: base?.superJumboPrice ?? 0,
        turnFixedPrice: base?.turnFixedPrice ?? 0,
        turnMovingPrice: base?.turnMovingPrice ?? 0,
      },
    ]);
  };

  const save = async () => {
    if (lists.length === 0) return toast.error(tq("needOneList"));
    const clean = lists.map((l) => ({
      ...l,
      name: l.name.trim(),
      profile: l.profile.trim(),
      profileColors: l.profileColors.map((c) => ({ ...c, name: c.name.trim() })),
      glassColors: l.glassColors.map((c) => ({ ...c, name: c.name.trim() })),
    }));
    if (clean.some((l) => !l.name || !l.profile || [...l.profileColors, ...l.glassColors].some((c) => !c.name)))
      return toast.error(tq("listNeedsNames"));
    // Every profile keeps exactly one default: the marked one, else its first list.
    const priceLists = clean.map((l) => {
      const mine = clean.filter((x) => x.profile === l.profile);
      const def = mine.find((x) => x.isDefault) ?? mine[0];
      return { ...l, isDefault: l.id === def.id };
    });
    const split = [num(g.split0), num(g.split1), num(g.split2)] as [number, number, number];
    if (split.some((p) => p < 0) || Math.abs(split[0] + split[1] + split[2] - 100) > 0.001) return toast.error(t("splitMust100"));
    const sashAreaFactor = num(g.sashAreaFactor);
    if (sashAreaFactor !== 0 && !(sashAreaFactor >= 1 && sashAreaFactor <= 3)) return toast.error(tq("sashAreaFactorBad"));
    const types = textToList(g.types);
    const typeDefaults = Object.fromEntries(types.filter((x) => typeDefs[x]).map((x) => [x, typeDefs[x]]));
    const names = new Set(priceLists.map((l) => l.profile));
    const profileLogos = Object.fromEntries(Object.entries(logos).filter(([k, v]) => names.has(k) && v));
    const next: QuoteConfig = {
      // Keep what this page does not edit (e.g. the operating rate set on reports).
      ...((company.quoteConfig ?? {}) as Partial<QuoteConfig>),
      priceLists,
      profileLogos,
      types,
      typeDefaults,
      maxDiscountPct: num(g.maxDiscountPct),
      validityDays: Math.max(0, Math.round(num(g.validityDays))),
      manualByDefault: g.manualByDefault === "1",
      sizesInMetres: g.sizesInMetres === "1",
      drawClearanceMm: Math.max(0, Math.min(50, num(g.drawClearanceMm))),
      sashAreaFactor: sashAreaFactor || undefined,
      defaultSplit: split,
      terms: g.terms.trim(),
      notes: g.notes.trim(),
    };
    setSaving(true);
    try {
      await updateCompany({ quoteConfig: next });
      // A profile renamed here: its stock items keep following it (0042).
      for (const [from, to] of renamedProfiles(cfg.priceLists, priceLists)) await renameStockProfile(from, to);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const profiles = profilesOf({ ...cfg, priceLists: lists });
  const area = (k: keyof typeof g, label: string, rows = 4, hint?: string) => (
    <div>
      <Label>{label}</Label>
      <Textarea rows={rows} value={g[k]} onChange={(e) => setG({ ...g, [k]: e.target.value })} />
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
  const field = (k: keyof typeof g, label: string) => (
    <div>
      <Label>{label}</Label>
      <Input type="number" min={0} value={g[k]} onChange={(e) => setG({ ...g, [k]: e.target.value })} />
    </div>
  );

  return (
    <div>
      <PageHeader
        title={t("priceLists")}
        subtitle={tq("priceListsHint")}
        action={
          <div className="flex gap-2">
            <Button variant="outline" onClick={addList}>
              <Plus className="h-4 w-4 me-1" /> {tq("newList")}
            </Button>
            <Button onClick={save} disabled={saving}>{t("save")}</Button>
          </div>
        }
      />

      <datalist id="profiles-list">
        {profiles.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {lists.map((pl) => (
          <div key={pl.id} className="card-surface space-y-3 p-4">
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <div>
                <Label>{t("profile")}</Label>
                <Input list="profiles-list" value={pl.profile} onChange={(e) => patchList(pl.id, { profile: e.target.value })} />
              </div>
              <div>
                <Label>{tq("listName")}</Label>
                <Input value={pl.name} onChange={(e) => patchList(pl.id, { name: e.target.value })} />
              </div>
              <div className="flex items-end gap-1">
                <Button
                  type="button"
                  variant={pl.isDefault ? "default" : "outline"}
                  size="sm"
                  className="h-10"
                  onClick={() => makeDefault(pl)}
                  title={tq("isDefault")}
                >
                  <Star className={`h-4 w-4 me-1 ${pl.isDefault ? "fill-current" : ""}`} /> {tq("isDefault")}
                </Button>
                <Button type="button" size="icon" variant="ghost" className="h-10 w-10" onClick={() => copyList(pl)} title={tq("copyList")} aria-label={tq("copyList")}>
                  <Copy className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="h-10 w-10"
                  onClick={() => setLists((ls) => ls.filter((l) => l.id !== pl.id))}
                  title={tq("deleteList")}
                  aria-label={tq("deleteList")}
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
            </div>
            {/* Profile colours above glass colours: side by side they did not fit. */}
            <div className="space-y-3">
              <PricedRows
                label={t("profileColorPrices")}
                rows={pl.profileColors}
                onChange={(rows) => patchList(pl.id, { profileColors: rows })}
                tq={tq}
                two={{ first: tq("perM2"), more: [{ field: "sash", label: tq("sashInSash") }, { field: "panel", label: tq("panelPrice") }] }}
              />
              <PricedRows
                label={t("glassColorPrices")}
                rows={pl.glassColors}
                onChange={(rows) => patchList(pl.id, { glassColors: rows })}
                tq={tq}
                two={{ first: t("glassSingle"), more: [{ field: "double", label: t("glassDouble") }] }}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label>{tq("plissePrice")}</Label>
                <Input data-p="plisse" type="number" min={0} value={pl.plissePrice || ""} onChange={(e) => patchList(pl.id, { plissePrice: num(e.target.value) })} />
              </div>
              <div>
                <Label>{tq("plisse2Price")}</Label>
                <Input data-p="plisse2" type="number" min={0} value={pl.plisse2Price || ""} onChange={(e) => patchList(pl.id, { plisse2Price: num(e.target.value) })} />
              </div>
              <div>
                <Label>{tq("plisseBlackoutPrice")}</Label>
                <Input data-p="plisseBlackout" type="number" min={0} value={pl.plisseBlackoutPrice || ""} onChange={(e) => patchList(pl.id, { plisseBlackoutPrice: num(e.target.value) })} />
              </div>
              <div>
                <Label>{tq("blackoutPrice")}</Label>
                <Input data-p="blackout" type="number" min={0} value={pl.blackoutPrice || ""} onChange={(e) => patchList(pl.id, { blackoutPrice: num(e.target.value) })} />
              </div>
              <div>
                <Label>{tq("jumboPrice")}</Label>
                <Input data-p="jumbo" type="number" min={0} value={pl.jumboPrice || ""} onChange={(e) => patchList(pl.id, { jumboPrice: num(e.target.value) })} />
              </div>
              <div>
                <Label>{tq("superJumboPrice")}</Label>
                <Input data-p="superJumbo" type="number" min={0} value={pl.superJumboPrice || ""} onChange={(e) => patchList(pl.id, { superJumboPrice: num(e.target.value) })} />
              </div>
              <div>
                <Label>{tq("turnFixedPrice")}</Label>
                <Input data-p="turnFixed" type="number" min={0} value={pl.turnFixedPrice || ""} onChange={(e) => patchList(pl.id, { turnFixedPrice: num(e.target.value) })} />
              </div>
              <div>
                <Label>{tq("turnMovingPrice")}</Label>
                <Input data-p="turnMoving" type="number" min={0} value={pl.turnMovingPrice || ""} onChange={(e) => patchList(pl.id, { turnMovingPrice: num(e.target.value) })} />
              </div>
              <div>
                <Label>{t("georgianPrice")}</Label>
                <Input type="number" min={0} value={pl.georgianPrice || ""} onChange={(e) => patchList(pl.id, { georgianPrice: num(e.target.value) })} />
              </div>
              <div>
                <Label>{tq("georgianDecorPrice")}</Label>
                <Input data-p="georgianDecor" type="number" min={0} value={pl.georgianDecorPrice || ""} onChange={(e) => patchList(pl.id, { georgianDecorPrice: num(e.target.value) })} />
              </div>
              <div>
                <Label>{tq("tiltTurnPrice")}</Label>
                <Input data-p="tiltTurn" type="number" min={0} value={pl.tiltTurnPrice || ""} onChange={(e) => patchList(pl.id, { tiltTurnPrice: num(e.target.value) })} />
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="card-surface mt-4 space-y-2 p-4" data-profile-logos>
        <h2 className="font-semibold">{tq("profileLogos")}</h2>
        <p className="text-xs text-muted-foreground">{tq("profileLogoHint")}</p>
        <div className="flex flex-wrap gap-3">
          {profiles.filter(Boolean).map((p) => {
            const src = profileLogo({ profileLogos: logos }, p);
            return (
              <div key={p} data-logo-profile={p} className="flex items-center gap-2 rounded-md border p-2">
                <span className="text-sm font-medium">{p}</span>
                {src ? <img src={src} alt={p} className="h-8 max-w-[120px] object-contain" /> : <span className="text-xs text-muted-foreground">—</span>}
                <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs hover:bg-muted">
                  <Upload className="h-3.5 w-3.5" /> {tq("profileLogoUpload")}
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void uploadLogo(p, e.target.files?.[0])} />
                </label>
                {logos[p] && (
                  <Button size="sm" variant="ghost" onClick={() => setLogos((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== p)))}>
                    {tq("profileLogoRemove")}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="card-surface mt-4 space-y-3 p-4">
        <h2 className="font-semibold">{tq("generalQuote")}</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {area("types", t("windowTypes"), 4, t("onePerLine"))}
          <div className="grid grid-cols-2 gap-2 content-start">
            {field("maxDiscountPct", t("maxDiscountPct"))}
            {field("validityDays", t("validityDays"))}
            <div className="col-span-2" data-draw-clearance>
              {field("drawClearanceMm", tq("drawClearanceMm"))}
              <p className="mt-1 text-xs text-muted-foreground">{tq("drawClearanceHint")}</p>
            </div>
            <div className="col-span-2" data-sash-factor>
              <Label>{tq("sashAreaFactor")}</Label>
              <Input
                type="number"
                inputMode="decimal"
                min={1}
                max={3}
                step="any"
                aria-label={tq("sashAreaFactor")}
                value={g.sashAreaFactor}
                onChange={(e) => setG({ ...g, sashAreaFactor: e.target.value })}
              />
              <p className="mt-1 text-xs text-muted-foreground">{tq("sashAreaFactorHint")}</p>
            </div>
            <label className="col-span-2 flex items-center gap-2 text-sm" data-manual-default>
              <input
                type="checkbox"
                className="h-4 w-4 accent-[color:var(--brand-gold)]"
                checked={g.manualByDefault === "1"}
                onChange={(e) => setG({ ...g, manualByDefault: e.target.checked ? "1" : "" })}
              />
              {tq("manualByDefault")}
            </label>
            <label className="col-span-2 flex items-center gap-2 text-sm" data-sizes-metres>
              <input
                type="checkbox"
                className="h-4 w-4 accent-[color:var(--brand-gold)]"
                checked={g.sizesInMetres === "1"}
                onChange={(e) => setG({ ...g, sizesInMetres: e.target.checked ? "1" : "" })}
              />
              {tq("sizesInMetres")}
            </label>
          </div>
        </div>
        <div data-type-defaults>
          <Label>{tq("typeDefaults")}</Label>
          <p className="mb-2 text-xs text-muted-foreground">{tq("typeDefaultsHint")}</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="p-1 text-start">{t("windowType")}</th>
                  <th className="p-1 text-start">{t("glass")}</th>
                  <th className="p-1 text-start">{t("glassColor")}</th>
                  <th className="p-1 text-start">{t("mesh")}</th>
                  <th className="p-1 text-start">{tq("turn")}</th>
                  <th className="p-1 text-center">{tq("sashInSash")}</th>
                  <th className="p-1 text-center">{tq("tiltTurn")}</th>
                </tr>
              </thead>
              <tbody>
                {textToList(g.types).map((type) => {
                  const d = typeDefs[type] ?? {};
                  const pick = "h-9 w-full rounded-md border border-input bg-field focus:bg-card px-2 text-sm";
                  const none = <option value="">{tq("asWritten")}</option>;
                  return (
                    <tr key={type} className="border-t border-border">
                      <td className="p-1 font-medium">{type}</td>
                      <td className="p-1">
                        <select className={pick} value={d.glass ?? ""} onChange={(e) => patchType(type, { glass: e.target.value as TypeDefaults["glass"] })}>
                          {none}
                          <option value="single">{t("glassSingle")}</option>
                          <option value="double">{t("glassDouble")}</option>
                        </select>
                      </td>
                      <td className="p-1">
                        <select className={pick} value={d.glassColor ?? ""} onChange={(e) => patchType(type, { glassColor: e.target.value })}>
                          {none}
                          {allGlass.map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-1">
                        <select className={pick} value={d.mesh ?? ""} onChange={(e) => patchType(type, { mesh: e.target.value as MeshType | "" })}>
                          {none}
                          {MESH_TYPES.map((m) => (
                            <option key={m} value={m}>{tq(MESH_KEY[m])}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-1">
                        <select className={pick} data-td-turn={type} value={d.turn ?? ""} onChange={(e) => patchType(type, { turn: e.target.value as TurnType | "" })}>
                          {none}
                          {TURN_TYPES.map((m) => (
                            <option key={m} value={m}>{tq(TURN_KEY[m])}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-1 text-center">
                        <input
                          type="checkbox"
                          data-td-sash={type}
                          className="h-4 w-4 accent-[color:var(--brand-gold)]"
                          checked={d.sashInSash ?? SASH_TYPE_NAME.test(type)}
                          onChange={(e) => patchType(type, { sashInSash: e.target.checked === SASH_TYPE_NAME.test(type) ? undefined : e.target.checked })}
                        />
                      </td>
                      <td className="p-1 text-center">
                        <input
                          type="checkbox"
                          data-td-tilt-turn={type}
                          className="h-4 w-4 accent-[color:var(--brand-gold)]"
                          checked={d.tiltTurn ?? TILT_TURN_TYPE_NAME.test(type)}
                          onChange={(e) => patchType(type, { tiltTurn: e.target.checked === TILT_TURN_TYPE_NAME.test(type) ? undefined : e.target.checked })}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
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
        <Button onClick={save} disabled={saving}>{t("save")}</Button>
      </div>
    </div>
  );
}

/** A logo small enough to live in the settings row: at most 360×120 px. */
async function shrinkLogo(file: File): Promise<string> {
  const src = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });
  const k = Math.min(1, 360 / img.width, 120 / img.height);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * k));
  c.height = Math.max(1, Math.round(img.height * k));
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  const png = c.toDataURL("image/png");
  return png.length < 120_000 ? png : c.toDataURL("image/jpeg", 0.85);
}

function toForm(c: QuoteConfig) {
  return {
    types: c.types.join("\n"),
    maxDiscountPct: String(c.maxDiscountPct),
    validityDays: String(c.validityDays),
    manualByDefault: c.manualByDefault ? "1" : "",
    sizesInMetres: c.sizesInMetres ? "1" : "",
    drawClearanceMm: String(drawClearanceOf(c)),
    sashAreaFactor: c.sashAreaFactor ? String(c.sashAreaFactor) : "",
    split0: String(c.defaultSplit[0]),
    split1: String(c.defaultSplit[1]),
    split2: String(c.defaultSplit[2]),
    terms: c.terms,
    notes: c.notes,
  };
}
