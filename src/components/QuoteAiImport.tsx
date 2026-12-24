import { useEffect, useRef, useState } from "react";
import { Camera, ClipboardPaste, Loader2, Mic, Sparkles, Square, Trash2, UserCheck, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { useLang, useT } from "@/lib/i18n";
import { EXTRA_KEY, HANDLE_KEY, MESH_KEY, QUOTE_T, TURN_KEY, type QuoteTKey } from "@/lib/i18n-quote";
import { HANDLE_TYPES, MESH_TYPES, TURN_TYPES, areaByHand, isMeshExtra, isTiltTurnType, profilesOf } from "@/lib/quote";
import {
  aiLists,
  allGlassColors,
  draftPriced,
  draftSpec,
  findSerial,
  hasDigits,
  isLooseDraft,
  normalizeMobile,
  priceFromTotal,
  profileColorsOf,
  readQuoteLines,
  MAX_BOT_IMAGES,
  shrinkImage,
  clipboardImage,
  pastedImage,
  toDrafts,
  toHeader,
  type AiError,
  type DraftHeader,
  type DraftLine,
} from "@/lib/quote-ai";
import type { Customer, HandleType, QuoteConfig, QuoteExtraItem } from "@/lib/types";
import { CustomerPicker } from "@/components/CustomerPicker";
import { SizeInput } from "@/components/SizeInput";
import { ReferrerPicker } from "@/components/ReferrerPicker";
import { addCustomer, setCustomerReferrer } from "@/lib/db";
import { sameNameCustomers, sameNameList } from "@/lib/crm";
import { fmtSeconds, useRecorder, type RecorderError, type Voice } from "@/lib/voice";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

/**
 * Art Bot pieces. "From message / photo" (a dialog inside the quotation
 * editor) and the Art Bot page share them: the lines review, the customer part
 * and the error messages. The edge function reads the sizes; only "Add" (or
 * "Make quotation") puts anything in a quotation, where lines are priced from
 * the price lists like any typed line.
 */

type Opt = { value: string; label: string };

/** Who the quotation is for, as chosen on the review screen. */
/** `referrerId`: undefined = not touched, null = a direct customer (0045). */
export type AiCustomerChoice =
  | { id: string; referrerId?: string | null }
  | { name: string; mobile: string; address: string; referrerId?: string | null };
/** existingId: picked from the list (or by its serial); otherwise the mobile decides. */
export type CustomerInput = { name: string; mobile: string; address: string; existingId?: string; referrerId?: string | null };
export const EMPTY_CUSTOMER: CustomerInput = { name: "", mobile: "", address: "" };

export const AI_ERR: Record<AiError, QuoteTKey> = {
  no_key: "aiErrNoKey",
  rate_limit: "aiErrLimit",
  busy: "aiErrBusy",
  not_allowed: "aiErrAllowed",
  not_signed_in: "aiErrAllowed",
  bad_input: "aiNeedInput",
  ai_error: "aiErrFailed",
  network: "aiErrNetwork",
};

const fill = (str: string, vars: Record<string, string | number>) =>
  str.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

const box = "h-9 w-full min-w-0 rounded-md border border-input bg-field focus:bg-card px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";
const label = (s: string) => <span className="mb-0.5 block text-[11px] text-muted-foreground">{s}</span>;

export const MIC_ERR: Record<RecorderError, QuoteTKey> = { denied: "micDenied", unsupported: "micUnsupported", failed: "micFailed" };

/** Tap to record, tap to stop (the button turns red and shows the time). */
export function VoiceButton({
  onVoice,
  disabled,
  className = "",
  onRecording,
}: {
  onVoice: (v: Voice) => void;
  disabled?: boolean;
  className?: string;
  /** Recording (or turning the recording into a file) started / ended. */
  onRecording?: (on: boolean) => void;
}) {
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const r = useRecorder(onVoice, (e) => toast.error(tq(MIC_ERR[e])));
  const busy = r.recording || r.converting;
  const told = useRef(onRecording);
  told.current = onRecording;
  useEffect(() => told.current?.(busy), [busy]);
  return (
    <Button
      type="button"
      variant={r.recording ? "destructive" : "outline"}
      data-voice={r.recording ? "recording" : "idle"}
      className={`gap-1 ${className}`}
      aria-label={tq(r.recording ? "voiceStop" : "voice")}
      onClick={r.toggle}
      disabled={(disabled && !r.recording) || r.converting}
    >
      {r.converting ? (
        <Loader2 className="h-5 w-5 animate-spin" />
      ) : r.recording ? (
        <>
          <Square className="h-4 w-4 fill-current" />
          <span className="tabular-nums text-xs">{fmtSeconds(r.seconds)}</span>
        </>
      ) : (
        <Mic className="h-5 w-5" />
      )}
    </Button>
  );
}

/** A recorded voice note waiting to be sent. */
export function VoiceChip({ voice, onRemove, disabled }: { voice: Voice; onRemove: () => void; disabled?: boolean }) {
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  return (
    <span data-voice-chip className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-3 py-1 text-sm">
      {tq("voiceMsg")} <bdi className="tabular-nums">{fmtSeconds(voice.seconds)}</bdi>
      <button type="button" aria-label={tq("voiceRemove")} className="rounded-full p-0.5 hover:bg-background" onClick={onRemove} disabled={disabled}>
        <X className="h-4 w-4" />
      </button>
    </span>
  );
}

/**
 * A mobile (typed by hand) picks a known customer; a new customer needs a name
 * and may have no mobile (one who came through an office, or would not give a
 * number). `required`: an empty customer part is a problem too (Art Bot);
 * otherwise it means "keep the customer already chosen". `sameName`: saved
 * customers with that name, when no mobile tells a repeat apart.
 */
export function customerChoice(cust: CustomerInput, customers: Customer[], required = false) {
  const picked = cust.existingId ? customers.find((c) => c.id === cust.existingId) : undefined;
  const ref = cust.referrerId !== undefined ? { referrerId: cust.referrerId } : {};
  if (picked) return { existing: picked, choice: { id: picked.id, ...ref } as AiCustomerChoice, problem: null as QuoteTKey | null, sameName: [] as Customer[] };
  const mobile = normalizeMobile(cust.mobile);
  const validMobile = /^01[0-25]\d{8}$/.test(mobile);
  const existing = validMobile ? customers.find((c) => normalizeMobile(c.mobile) === mobile) : undefined;
  let problem: QuoteTKey | null = null;
  let choice: AiCustomerChoice | null = null;
  let sameName: Customer[] = [];
  if (!cust.mobile.trim()) {
    if (cust.name.trim()) {
      choice = { name: cust.name.trim(), mobile: "", address: cust.address.trim(), ...ref };
      sameName = sameNameCustomers(cust.name, customers);
    } else if (required) problem = "aiNeedName";
  } else if (!validMobile) problem = "aiBadMobile";
  else if (existing) choice = { id: existing.id, ...ref };
  else if (!cust.name.trim()) problem = "aiNeedName";
  else choice = { name: cust.name.trim(), mobile, address: cust.address.trim(), ...ref };
  return { existing, choice, problem, sameName };
}

/** The customer part of a review: mobile, then name and address for a new customer. */
export function AiCustomerBox({
  cust,
  onChange,
  customers,
  required = false,
}: {
  cust: CustomerInput;
  onChange: (c: CustomerInput) => void;
  customers: Customer[];
  required?: boolean;
}) {
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const t = useT();
  const { existing, choice, problem, sameName } = customerChoice(cust, customers, required);
  const picked = !!cust.existingId && !!existing;
  return (
    <div data-ai-customer className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-2">
      <div className="text-sm font-semibold">{tq("aiCustomer")}</div>
      <p className="text-xs text-muted-foreground">{tq(required ? "botCustomerHint" : "aiCustomerHint")}</p>
      <label className="block min-w-0" data-ai-pick>
        {label(tq("pickCustomer"))}
        <CustomerPicker
          customers={customers}
          value={cust.existingId ?? ""}
          onChange={(id) => onChange({ ...EMPTY_CUSTOMER, existingId: id })}
          placeholder={tq("pickCustomerPh")}
          searchLabel={tq("searchCustomer")}
          emptyLabel={tq("noCustomer")}
          allowAdd
          className="h-9"
        />
      </label>
      {picked ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p data-ai-cust-status="existing" className="flex items-center gap-1 text-sm text-emerald-700 dark:text-emerald-400">
            <UserCheck className="h-4 w-4" /> {tq("aiExisting")}: {existing.customerNo ? `#${existing.customerNo} ` : ""}
            {existing.name}
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(EMPTY_CUSTOMER)}>
            {tq("changeCustomer")}
          </Button>
        </div>
      ) : (
        <>
      <div className="pt-1 text-xs font-medium text-muted-foreground">{tq("orNewCustomer")}</div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="min-w-0">
          {label(tq("aiMobile"))}
          <input
            className={box}
            type="tel"
            inputMode="tel"
            dir="ltr"
            placeholder="01xxxxxxxxx"
            value={cust.mobile}
            onChange={(e) => onChange({ ...cust, mobile: e.target.value })}
          />
        </label>
        {!existing && (
          <>
            <label className="min-w-0">
              {label(tq("aiName"))}
              <input className={box} value={cust.name} onChange={(e) => onChange({ ...cust, name: e.target.value })} />
            </label>
            <label className="min-w-0">
              {label(tq("aiAddress"))}
              <input className={box} value={cust.address} onChange={(e) => onChange({ ...cust, address: e.target.value })} />
            </label>
          </>
        )}
      </div>
      {existing ? (
        <p data-ai-cust-status="existing" className="flex items-center gap-1 text-sm text-emerald-700 dark:text-emerald-400">
          <UserCheck className="h-4 w-4" /> {tq("aiExisting")}: {existing.customerNo ? `#${existing.customerNo} ` : ""}
          {existing.name}
        </p>
      ) : choice ? (
        <>
          <p data-ai-cust-status="new" className="flex items-center gap-1 text-sm text-primary">
            <UserPlus className="h-4 w-4" /> {tq(cust.mobile.trim() ? "aiNewCustomer" : "aiNewCustomerNoMobile")}
          </p>
          {sameName.length > 0 && (
            <p data-ai-same-name className="text-xs text-amber-700 dark:text-amber-400">
              {t("sameNameCustomer").replace("{list}", sameNameList(sameName))}
            </p>
          )}
        </>
      ) : problem ? (
        <p data-ai-cust-status="problem" className="text-sm text-destructive">
          {tq(problem)}
        </p>
      ) : null}
        </>
      )}
      {(existing || choice) && (
        <div data-ai-referrer>
          <ReferrerPicker
            value={cust.referrerId !== undefined ? cust.referrerId : (existing?.referrerId ?? null)}
            onChange={(referrerId) => onChange({ ...cust, referrerId })}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The customer a choice stands for: a new one is added (with its engineer /
 * office), an existing one gets its engineer / office set if it was changed.
 * A refused change (a sales user on someone else's customer) only warns.
 */
export async function customerFromChoice(choice: AiCustomerChoice, customers: Customer[]): Promise<string> {
  if (!("id" in choice)) {
    return addCustomer({ name: choice.name, mobile: choice.mobile, address: choice.address, notes: "", referrerId: choice.referrerId ?? null });
  }
  const c = customers.find((x) => x.id === choice.id);
  if (choice.referrerId !== undefined && (c?.referrerId ?? null) !== choice.referrerId) {
    try {
      await setCustomerReferrer(choice.id, choice.referrerId);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  return choice.id;
}

/** The draft's profile and colour (from the top of the message), for every line without its own. */
export function AiHeaderBox({ header, onChange, cfg }: { header: DraftHeader; onChange: (h: DraftHeader) => void; cfg: QuoteConfig }) {
  const t = useT();
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const colors = profileColorsOf(cfg, header.profile);
  return (
    <div data-ai-header className="space-y-2 rounded-lg border border-border bg-muted/40 p-2">
      <div className="text-sm font-semibold">{tq("profileHeader")}</div>
      <p className="text-xs text-muted-foreground">{tq("profileHeaderHint")}</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="min-w-0">
          {label(t("profile"))}
          <select
            className={box}
            value={header.profile}
            onChange={(e) => {
              const profile = e.target.value;
              const cs = profileColorsOf(cfg, profile);
              onChange({ ...header, profile, profileColor: cs.includes(header.profileColor) ? header.profileColor : (cs[0] ?? "") });
            }}
          >
            {profilesOf(cfg).map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0">
          {label(t("profileColor"))}
          <select className={box} value={header.profileColor} onChange={(e) => onChange({ ...header, profileColor: e.target.value })}>
            {colors.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
      </div>
      <AiItemsBox items={header.items ?? []} onChange={(items) => onChange({ ...header, items })} />
      {(header.transport || header.discount) && (
        <p data-ai-money className="text-xs text-muted-foreground">
          {header.transport ? `${tq("aiTransport")}: ${header.transport}` : ""}
          {header.transport && header.discount ? " · " : ""}
          {header.discount ? `${tq("discount")}: ${header.discount}${header.discountType === "pct" ? "%" : ""}` : ""}
        </p>
      )}
    </div>
  );
}

/** Items no window carries (a sheet's row «عدد 5 أكرة جامبو»): quantity and unit price, or taken off. */
export function AiItemsBox({ items, onChange }: { items: QuoteExtraItem[]; onChange: (items: QuoteExtraItem[]) => void }) {
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  if (!items.length) return null;
  const patch = (i: number, p: Partial<QuoteExtraItem>) => onChange(items.map((x, idx) => (idx === i ? { ...x, ...p } : x)));
  return (
    <div data-ai-items className="space-y-1.5 rounded-lg border border-amber-300 bg-amber-50/60 p-2 dark:bg-amber-950/20">
      <div className="text-sm font-semibold">{tq("aiItemsTitle")}</div>
      {items.map((x, i) => (
        <div key={i} className="flex items-end gap-2" data-ai-item={x.kind}>
          <span className="min-w-0 flex-1 pb-2 text-sm">{tq(EXTRA_KEY[x.kind])}</span>
          <label className="w-20">
            {label(tq(x.kind === "jumbo" || x.kind === "superJumbo" ? "unitPiece" : "unitM2"))}
            <input className={box} type="number" inputMode="decimal" min={0} value={x.qty || ""} onChange={(e) => patch(i, { qty: Number(e.target.value) || 0 })} />
          </label>
          <label className="w-24">
            {label(tq("extraUnitPrice"))}
            <input className={box} type="number" inputMode="decimal" min={0} value={x.unitPrice || ""} onChange={(e) => patch(i, { unitPrice: Number(e.target.value) || 0 })} />
          </label>
          <span className="w-20 pb-2 text-end text-sm font-semibold tabular-nums">{Math.round(x.qty * x.unitPrice * 100) / 100}</span>
          <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-destructive" aria-label={tq("extraItemRemove")} onClick={() => onChange(items.filter((_, idx) => idx !== i))}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
    </div>
  );
}

/** A line is complete when it has sizes, a type, the glass and its colour (a panel has none); blackout on its own needs only sizes. */
export const draftMissing = (d: DraftLine) =>
  !(d.width > 0 && d.height > 0) || (!isLooseDraft(d) && (!d.type || !d.glass || (d.glass !== "panel" && !d.glassColor)));
/** The type list's choice meaning "no window: blackout on its own" (shown once the mesh is blackout). */
const NO_WINDOW = "__no_window__";

/**
 * Editable draft lines: yellow = needs checking. Usual specs are already
 * filled from the price lists' per-type rules; what is still empty is for the
 * sales person. With `header`, a line can take a different profile/colour.
 */
export function AiLinesEditor({
  drafts,
  onChange,
  cfg,
  header,
}: {
  drafts: DraftLine[];
  onChange: (d: DraftLine[]) => void;
  cfg: QuoteConfig;
  header?: DraftHeader;
}) {
  const t = useT();
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const glassColors = allGlassColors(cfg);
  const metres = !!cfg.sizesInMetres;
  const patch = (i: number, p: Partial<DraftLine>) =>
    onChange(
      drafts.map((d, idx) => {
        if (idx !== i) return d;
        const n = { ...d, ...p };
        if (n.glass === "single" || n.glass === "panel") n.georgian = false;
        if (n.glass === "panel") n.glassColor = "";
        // Another mesh is never sold without its window; and a price read for one mesh is not another's.
        if ("mesh" in p && p.mesh !== d.mesh && (d.mesh === "blackout" || d.mesh === "plisseBlackout" || p.mesh === "blackout" || p.mesh === "plisseBlackout")) {
          n.plissePrice = undefined;
          if (n.mesh !== "blackout") n.noWindow = undefined;
        }
        // Filled in by hand: no longer needs checking once complete.
        if (d.unsure && !draftMissing(n) && ("type" in p || "noWindow" in p || "glass" in p || "glassColor" in p)) n.unsure = false;
        return n;
      }),
    );
  /** Changing the type fills that type's usual specs where still empty. */
  const setType = (i: number, type: string) => {
    const d = drafts[i];
    if (type === NO_WINDOW)
      return patch(i, { type: "", noWindow: true, price: undefined, rowTotal: undefined, area: undefined, handle: "none", handleCount: undefined, turn: "none", tiltTurnPrice: undefined, handlePrice: undefined, turnPrice: undefined });
    const rule = cfg.typeDefaults[type] ?? {};
    const glass = d.glass || rule.glass || "";
    // m² by hand only on a sash-in-sash window, while no factor is set.
    const area = areaByHand(cfg, type) ? d.area : undefined;
    // A price that gives the row's written total follows the m² this type is billed on.
    const fromTotal = d.rowTotal && d.price === priceFromTotal(cfg, d, d.rowTotal) ? priceFromTotal(cfg, { ...d, type, area }, d.rowTotal) : undefined;
    patch(i, {
      type,
      noWindow: undefined,
      ...(fromTotal ? { price: fromTotal } : {}),
      glass,
      glassColor: glass === "panel" ? "" : d.glassColor || (rule.glassColor && glassColors.includes(rule.glassColor) ? rule.glassColor : ""),
      area,
      mesh: d.mesh === "none" && rule.mesh ? rule.mesh : d.mesh,
      turn: d.turn === "none" && rule.turn ? rule.turn : d.turn,
    });
  };
  const sel = (value: string, options: Opt[], on: (v: string) => void, placeholder = true) => (
    <select className={`${box} ${placeholder && !value ? "text-muted-foreground" : ""}`} value={value} onChange={(e) => on(e.target.value)}>
      {placeholder && !value && (
        <option value="" disabled>
          {tq("choose")}
        </option>
      )}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  const numIn = (value: number, on: (n: number) => void, min = 0) => (
    <input
      className={box}
      type="number"
      inputMode="numeric"
      step={1}
      min={min}
      value={value || ""}
      onChange={(e) => on(e.target.value === "" ? 0 : Number(e.target.value))}
    />
  );
  // Prices written in a message: each line shows its price per m² (empty = still to type).
  const priced = drafts.some(draftPriced);
  const moneyIn = (value: number | undefined, on: (n: number | undefined) => void, attr: string) => (
    <input
      className={`${box} ${priced && attr === "price" && !(Number(value) > 0) ? "border-amber-500 ring-1 ring-amber-500" : ""}`}
      data-ai-money-in={attr}
      type="number"
      inputMode="decimal"
      step="any"
      min={0}
      value={value ?? ""}
      onChange={(e) => on(e.target.value === "" ? undefined : Number(e.target.value))}
    />
  );
  return (
    <>
      {drafts.map((d, i) => {
        const own = !!(header && (d.profile || d.profileColor));
        const handle = d.handle ?? "none";
        const loose = isLooseDraft(d);
        const sash = !!d.type && areaByHand(cfg, d.type);
        const spec = header ? draftSpec(d, header) : null;
        return (
          <div
            key={i}
            data-ai-line={i}
            data-unsure={d.unsure || undefined}
            className={`space-y-2 rounded-lg border p-2 ${d.unsure ? "border-amber-400 bg-amber-50 dark:bg-amber-950/30" : "border-border bg-background"}`}
          >
            <div className="flex items-center gap-2">
              <span className="w-6 shrink-0 text-center font-semibold">{i + 1}</span>
              <input className={box} value={d.location} placeholder={t("location")} onChange={(e) => patch(i, { location: e.target.value })} />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-9 w-9 shrink-0 text-destructive"
                aria-label={t("delete")}
                onClick={() => onChange(drafts.filter((_, idx) => idx !== i))}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="min-w-0">
                {label(metres ? tq("widthMetres") : t("widthM"))}
                <SizeInput className={box} mm={d.width} metres={metres} onMm={(n) => patch(i, { width: n })} />
              </label>
              <label className="min-w-0">
                {label(metres ? tq("heightMetres") : t("heightM"))}
                <SizeInput className={box} mm={d.height} metres={metres} onMm={(n) => patch(i, { height: n })} />
              </label>
              <label className="min-w-0">
                {label(t("count"))}
                {numIn(d.count, (n) => patch(i, { count: n }), 1)}
              </label>
            </div>
            {(d.written || d.note) && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {d.written && (
                  <span>
                    {tq("aiWas")}: <bdi>{d.written}</bdi>
                  </span>
                )}
                {d.written && d.note && " · "}
                {d.note}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <label className="min-w-0">
                {label(t("windowType"))}
                {sel(
                  loose ? NO_WINDOW : d.type,
                  [...cfg.types.map((x) => ({ value: x, label: x })), ...(d.mesh === "blackout" ? [{ value: NO_WINDOW, label: tq("noWindowType") }] : [])],
                  (v) => setType(i, v),
                )}
              </label>
              {!loose && <label className="min-w-0">
                {label(t("glass"))}
                {sel(
                  d.glass,
                  [
                    { value: "double", label: t("glassDouble") },
                    { value: "single", label: t("glassSingle") },
                    { value: "panel", label: t("glassPanel") },
                  ],
                  (v) => patch(i, { glass: v as DraftLine["glass"] }),
                )}
              </label>}
              {!loose && <label className="min-w-0">
                {label(t("glassColor"))}
                {d.glass === "panel" ? (
                  <span className={`${box} flex items-center text-muted-foreground`}>—</span>
                ) : (
                  sel(d.glassColor, glassColors.map((x) => ({ value: x, label: x })), (v) => patch(i, { glassColor: v }))
                )}
              </label>}
              <label className="min-w-0">
                {label(t("mesh"))}
                {sel(
                  d.mesh,
                  MESH_TYPES.map((m) => ({ value: m, label: tq(MESH_KEY[m]) })),
                  (v) => patch(i, { mesh: v as DraftLine["mesh"] }),
                  false,
                )}
              </label>
              {!loose && <label className="min-w-0" data-ai-turn>
                {label(tq("turn"))}
                {sel(
                  d.turn,
                  TURN_TYPES.map((m) => ({ value: m, label: tq(TURN_KEY[m]) })),
                  (v) => patch(i, { turn: v as DraftLine["turn"] }),
                  false,
                )}
              </label>}
              {!loose && <label className="min-w-0" data-ai-handle>
                {label(tq("handle"))}
                {sel(
                  handle,
                  HANDLE_TYPES.map((m) => ({ value: m, label: tq(HANDLE_KEY[m]) })),
                  (v) => patch(i, { handle: v as HandleType, handleCount: v === "none" ? undefined : (d.handleCount ?? 1) }),
                  false,
                )}
              </label>}
              {handle !== "none" && (
                <label className="min-w-0" data-ai-handle-count>
                  {label(tq("handlesPerWindow"))}
                  {numIn(d.handleCount ?? 1, (n) => patch(i, { handleCount: Math.max(1, n) }), 1)}
                </label>
              )}
              {!loose && d.glass !== "single" && d.glass !== "panel" && (
                <label className="min-w-0" data-ai-georgian>
                  {label(t("georgian"))}
                  {sel(
                    d.georgian ? "yes" : "no",
                    [
                      { value: "no", label: tq("aiNo") },
                      { value: "yes", label: tq("aiYes") },
                    ],
                    (v) => patch(i, { georgian: v === "yes" }),
                    false,
                  )}
                </label>
              )}
            </div>
            {header && spec && (
              <div className="space-y-2">
                <label className="flex w-fit items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    data-ai-own-profile
                    checked={own}
                    onChange={(e) =>
                      patch(i, e.target.checked ? { profile: header.profile, profileColor: header.profileColor } : { profile: "", profileColor: "" })
                    }
                  />
                  {tq("differentProfile")}
                  {!own && <span className="text-muted-foreground">({header.profile} · {header.profileColor})</span>}
                </label>
                {own && (
                  <div className="grid grid-cols-2 gap-2">
                    {sel(
                      spec.profile,
                      profilesOf(cfg).map((x) => ({ value: x, label: x })),
                      (profile) => {
                        const cs = profileColorsOf(cfg, profile);
                        patch(i, { profile, profileColor: cs.includes(spec.profileColor) ? spec.profileColor : (cs[0] ?? "") });
                      },
                      false,
                    )}
                    {sel(
                      spec.profileColor,
                      profileColorsOf(cfg, spec.profile).map((x) => ({ value: x, label: x })),
                      (profileColor) => patch(i, { profile: spec.profile, profileColor }),
                      false,
                    )}
                  </div>
                )}
              </div>
            )}
            {priced && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-ai-prices>
                {!loose && (
                  <label className="min-w-0">
                    {label(t("pricePerM2"))}
                    {moneyIn(d.price, (n) => patch(i, { price: n }), "price")}
                  </label>
                )}
                {sash && (
                  <label className="min-w-0">
                    {label(tq("aiAreaByHand"))}
                    {moneyIn(d.area, (n) => patch(i, { area: n && n > 0 ? n : undefined }), "area")}
                  </label>
                )}
                {priced && isMeshExtra(d.mesh) && (
                  <label className="min-w-0">
                    {label(tq(EXTRA_KEY[d.mesh]))}
                    {moneyIn(d.plissePrice, (n) => patch(i, { plissePrice: n }), "plisse")}
                  </label>
                )}
                {priced && !!d.type && isTiltTurnType(cfg, d.type) && (
                  <label className="min-w-0">
                    {label(tq("tiltTurn"))}
                    {moneyIn(d.tiltTurnPrice, (n) => patch(i, { tiltTurnPrice: n }), "tiltTurn")}
                  </label>
                )}
                {priced && handle !== "none" && (
                  <label className="min-w-0">
                    {label(tq(HANDLE_KEY[handle]))}
                    {moneyIn(d.handlePrice, (n) => patch(i, { handlePrice: n }), "handle")}
                  </label>
                )}
                {priced && d.turn !== "none" && (
                  <label className="min-w-0">
                    {label(tq("turn"))}
                    {moneyIn(d.turnPrice, (n) => patch(i, { turnPrice: n }), "turn")}
                  </label>
                )}
              </div>
            )}
            <input
              className={box}
              data-ai-notes
              value={d.notes}
              placeholder={tq("lineNotes")}
              onChange={(e) => patch(i, { notes: e.target.value })}
            />
          </div>
        );
      })}
    </>
  );
}

/** "From message / photo" inside the quotation editor. */
export function QuoteAiImport({
  open,
  onOpenChange,
  cfg,
  groups,
  defaultGroup,
  customers,
  customerChosen = false,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  cfg: QuoteConfig;
  /** The quotation's groups, when it has more than one (mix). */
  groups: Opt[];
  defaultGroup: number;
  /** Given on a new quotation: the customer can be picked/added from here too. */
  customers?: Customer[];
  /**
   * The quotation already has its customer: a name read from the message is not
   * put in the new-customer fields (a customer may have no mobile now, so a name
   * alone would add a new customer in place of the chosen one).
   */
  customerChosen?: boolean;
  /** Resolves false to keep the dialog open (e.g. the customer could not be saved). */
  onAdd: (lines: DraftLine[], group: number, customer: AiCustomerChoice | null, items: QuoteExtraItem[]) => boolean | Promise<boolean>;
}) {
  const t = useT();
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [images, setImages] = useState<{ data: string; mimeType: string; preview: string }[]>([]);
  const [voice, setVoice] = useState<Voice | null>(null);
  const [heard, setHeard] = useState("");
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<DraftLine[] | null>(null);
  const [items, setItems] = useState<QuoteExtraItem[]>([]);
  const [group, setGroup] = useState(String(defaultGroup));
  const [cust, setCust] = useState<CustomerInput>(EMPTY_CUSTOMER);

  const reset = () => {
    setText("");
    setImages([]);
    setVoice(null);
    setHeard("");
    setDrafts(null);
    setItems([]);
    setBusy(false);
    setCust(EMPTY_CUSTOMER);
  };
  const close = (v: boolean) => {
    if (!v) reset();
    else setGroup(String(defaultGroup));
    onOpenChange(v);
  };

  /** Pictures of the same order, up to MAX_BOT_IMAGES in one read. */
  const pickFile = async (...files: (File | null | undefined)[]) => {
    const all = files.filter((f): f is File => !!f);
    const room = Math.max(0, MAX_BOT_IMAGES - images.length);
    if (all.length > room) toast.error(fill(tq("botMaxPhotos"), { n: MAX_BOT_IMAGES }));
    try {
      const pics = await Promise.all(all.slice(0, room).map((f) => shrinkImage(f)));
      if (pics.length) setImages((xs) => [...xs, ...pics].slice(0, MAX_BOT_IMAGES));
    } catch {
      toast.error(tq("aiErrFailed"));
    }
  };
  const pasteFromClipboard = async () => {
    const got = await clipboardImage();
    if (got === "none") toast.error(tq("pasteNoImage"));
    else if (got === "blocked") toast.error(tq("pasteBlocked"));
    else await pickFile(got);
  };

  const read = async () => {
    if (!text.trim() && !images.length && !voice) return toast.error(tq("aiNeedInput"));
    // A customer serial (#101) picks that customer (new quotations) and is not sent.
    const serial = customers ? findSerial(text) : null;
    const sent = serial ? serial.rest : text.trim();
    const byNo = serial && customers?.find((c) => c.customerNo === serial.no);
    if (serial) {
      if (byNo) setCust({ ...EMPTY_CUSTOMER, existingId: byNo.id });
      else toast.error(fill(tq("botNoSerial"), { no: serial.no }));
    }
    if (!images.length && !voice && !hasDigits(sent)) return toast.error(tq("botNoDigits"));
    setBusy(true);
    const res = await readQuoteLines({
      text: sent,
      images: images.map((x) => ({ data: x.data, mimeType: x.mimeType })),
      audio: voice ? { data: voice.data, mimeType: voice.mimeType } : undefined,
      ...aiLists(cfg),
    });
    setBusy(false);
    if ("error" in res) return toast.error(tq(AI_ERR[res.error] ?? "aiErrFailed"));
    // Lines go into a group that already has its profile: no per-line profile here.
    const d = toDrafts(res.lines, cfg, toHeader(res.header, cfg), res.prices).map((x) => ({ ...x, profile: "", profileColor: "" }));
    if (!d.length && !res.items.length) return toast.error(tq("aiNoLines"));
    setHeard(res.heard);
    setDrafts(d);
    setItems(res.items);
    const saidNo = !byNo && res.customer.customerNo ? customers?.find((c) => c.customerNo === res.customer.customerNo) : undefined;
    if (saidNo) setCust({ ...EMPTY_CUSTOMER, existingId: saidNo.id });
    else if (customers && !byNo && !customerChosen)
      setCust((c) => (c.existingId ? c : { ...c, name: c.name || res.customer.name, address: c.address || res.customer.address }));
  };

  const { choice, problem } = customers ? customerChoice(cust, customers) : { choice: null, problem: null };

  const add = async () => {
    if (!drafts || (!drafts.length && !items.length) || problem) return;
    if (drafts.some(draftMissing)) return toast.error(tq("aiFillMissing"));
    setBusy(true);
    const ok = await onAdd(drafts, Number(group), choice, items.filter((x) => x.qty > 0));
    setBusy(false);
    if (!ok) return;
    toast.success(tq("aiAdded"));
    close(false);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto p-4 sm:p-6">
        <DialogHeader className="pr-8">
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" /> {tq("aiTitle")}
          </DialogTitle>
          <DialogDescription>{drafts ? tq("aiReview") : tq("aiHint")}</DialogDescription>
        </DialogHeader>

        {!drafts ? (
          <div className="space-y-3">
            <Textarea
              rows={5}
              dir="auto"
              value={text}
              placeholder={tq("aiTextPh")}
              onPaste={(e) => {
                const file = pastedImage(e.clipboardData);
                if (!file) return;
                e.preventDefault();
                void pickFile(file);
              }}
              onChange={(e) => setText(e.target.value)}
              disabled={busy}
            />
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
            <div className="flex flex-wrap items-center gap-2">
              <VoiceButton onVoice={setVoice} disabled={busy} />
              {voice && <VoiceChip voice={voice} onRemove={() => setVoice(null)} disabled={busy} />}
            </div>
            {voice && <p className="text-xs text-muted-foreground">{tq("voiceHint")}</p>}
            {images.length > 0 && (
              <div className="flex flex-wrap gap-2" data-ai-photos>
                {images.map((x, i) => (
                  <div key={i} className="relative inline-block">
                    <img src={x.preview} alt="" className="max-h-32 rounded-md border border-border" />
                    <button
                      type="button"
                      aria-label={tq("aiRemovePhoto")}
                      className="absolute end-1 top-1 rounded-full bg-background/90 p-1 shadow"
                      onClick={() => setImages((xs) => xs.filter((_, idx) => idx !== i))}
                      disabled={busy}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {images.length < MAX_BOT_IMAGES && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => fileRef.current?.click()} disabled={busy}>
                  <Camera className="h-4 w-4 me-1" /> {tq("aiPhoto")}
                </Button>
                <Button type="button" variant="outline" data-paste-photo onClick={() => void pasteFromClipboard()} disabled={busy}>
                  <ClipboardPaste className="h-4 w-4 me-1" /> {tq("pastePhoto")}
                </Button>
              </div>
            )}
            <p className="text-xs text-muted-foreground">{tq("aiPrivacy")}</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => close(false)} disabled={busy}>
                {t("cancel")}
              </Button>
              <Button type="button" onClick={() => read()} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 me-1 animate-spin" /> : <Sparkles className="h-4 w-4 me-1" />}
                {busy ? tq("aiReading") : tq("aiRead")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {customers && <AiCustomerBox cust={cust} onChange={setCust} customers={customers} />}
            {heard && (
              <p data-voice-heard className="whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-sm" dir="auto">
                <span className="text-xs text-muted-foreground">{tq("voiceHeard")}: </span>
                {heard}
              </p>
            )}
            <AiLinesEditor drafts={drafts} onChange={setDrafts} cfg={cfg} />
            <AiItemsBox items={items} onChange={setItems} />
            <div className="flex flex-wrap items-end justify-between gap-2">
              {groups.length > 1 ? (
                <label className="min-w-[180px]">
                  {label(tq("aiAddTo"))}
                  <select className={box} value={group} onChange={(e) => setGroup(e.target.value)}>
                    {groups.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => setDrafts(null)} disabled={busy}>
                  {tq("aiBack")}
                </Button>
                <Button type="button" onClick={() => add()} disabled={!drafts.length || !!problem || busy}>
                  {busy && <Loader2 className="h-4 w-4 me-1 animate-spin" />}
                  {tq("aiAdd")} ({drafts.length})
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
