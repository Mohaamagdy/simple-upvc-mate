import { useRef, useState } from "react";
import { Camera, Loader2, Sparkles, Trash2, UserCheck, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { useLang, useT } from "@/lib/i18n";
import { MESH_KEY, QUOTE_T, type QuoteTKey } from "@/lib/i18n-quote";
import { MESH_TYPES } from "@/lib/quote";
import { normalizeMobile, readQuoteLines, shrinkImage, toDrafts, type AiError, type DraftLine } from "@/lib/quote-ai";
import type { Customer } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

/**
 * "From message / photo": paste a WhatsApp message or photograph a hand-written
 * sheet, the edge function reads the sizes, and the lines are shown here for
 * review. Only "Add" puts them in the quotation, where they are priced from the
 * price lists like any typed line.
 */

type Opt = { value: string; label: string };

/** Who the quotation is for, as chosen on the review screen (new quotations only). */
export type AiCustomerChoice = { id: string } | { name: string; mobile: string; address: string };

const ERR: Record<AiError, QuoteTKey> = {
  no_key: "aiErrNoKey",
  rate_limit: "aiErrLimit",
  not_allowed: "aiErrAllowed",
  not_signed_in: "aiErrAllowed",
  bad_input: "aiNeedInput",
  ai_error: "aiErrFailed",
  network: "aiErrFailed",
};

const box = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

export function QuoteAiImport({
  open,
  onOpenChange,
  types,
  glassColors,
  groups,
  defaultGroup,
  customers,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  types: string[];
  glassColors: string[];
  /** The quotation's groups, when it has more than one (mix). */
  groups: Opt[];
  defaultGroup: number;
  /** Given on a new quotation: the customer can be picked/added from here too. */
  customers?: Customer[];
  /** Resolves false to keep the dialog open (e.g. the customer could not be saved). */
  onAdd: (lines: DraftLine[], group: number, customer: AiCustomerChoice | null) => boolean | Promise<boolean>;
}) {
  const t = useT();
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [image, setImage] = useState<{ data: string; mimeType: string; preview: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<DraftLine[] | null>(null);
  const [group, setGroup] = useState(String(defaultGroup));
  const [cust, setCust] = useState({ name: "", mobile: "", address: "" });

  const reset = () => {
    setText("");
    setImage(null);
    setDrafts(null);
    setBusy(false);
    setCust({ name: "", mobile: "", address: "" });
  };
  const close = (v: boolean) => {
    if (!v) reset();
    else setGroup(String(defaultGroup));
    onOpenChange(v);
  };

  const pickFile = async (file?: File) => {
    if (!file) return;
    try {
      setImage(await shrinkImage(file));
    } catch {
      toast.error(tq("aiErrFailed"));
    }
  };

  const read = async () => {
    if (!text.trim() && !image) return toast.error(tq("aiNeedInput"));
    setBusy(true);
    const res = await readQuoteLines({
      text: text.trim(),
      image: image ? { data: image.data, mimeType: image.mimeType } : undefined,
      types,
      glassColors,
    });
    setBusy(false);
    if ("error" in res) return toast.error(tq(ERR[res.error] ?? "aiErrFailed"));
    const d = toDrafts(res.lines, types, glassColors);
    if (!d.length) return toast.error(tq("aiNoLines"));
    setDrafts(d);
    if (customers) setCust((c) => ({ ...c, name: c.name || res.customer.name, address: c.address || res.customer.address }));
  };

  // The customer part: the mobile (typed by hand) decides existing or new.
  const mobile = normalizeMobile(cust.mobile);
  const validMobile = /^01[0-25]\d{8}$/.test(mobile);
  const existing = validMobile ? customers?.find((c) => normalizeMobile(c.mobile) === mobile) : undefined;
  let custProblem: QuoteTKey | null = null;
  let choice: AiCustomerChoice | null = null;
  if (customers) {
    if (!cust.mobile.trim()) custProblem = cust.name.trim() ? "aiNeedMobile" : null;
    else if (!validMobile) custProblem = "aiBadMobile";
    else if (existing) choice = { id: existing.id };
    else if (!cust.name.trim()) custProblem = "aiNeedName";
    else choice = { name: cust.name.trim(), mobile, address: cust.address.trim() };
  }

  const patch = (i: number, p: Partial<DraftLine>) =>
    setDrafts((ds) => ds && ds.map((d, idx) => (idx === i ? { ...d, ...p } : d)));

  const add = async () => {
    if (!drafts?.length || custProblem) return;
    setBusy(true);
    const ok = await onAdd(drafts, Number(group), choice);
    setBusy(false);
    if (!ok) return;
    toast.success(tq("aiAdded"));
    close(false);
  };

  const same: Opt = { value: "", label: tq("aiSame") };
  const sel = (value: string, options: Opt[], on: (v: string) => void) => (
    <select className={box} value={value} onChange={(e) => on(e.target.value)}>
      {[same, ...options].map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  const label = (s: string) => <span className="mb-0.5 block text-[11px] text-muted-foreground">{s}</span>;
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

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto p-4 sm:p-6">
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
              onChange={(e) => setText(e.target.value)}
              disabled={busy}
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                void pickFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {image ? (
              <div className="relative inline-block">
                <img src={image.preview} alt="" className="max-h-48 rounded-md border border-border" />
                <button
                  type="button"
                  aria-label={tq("aiRemovePhoto")}
                  className="absolute end-1 top-1 rounded-full bg-background/90 p-1 shadow"
                  onClick={() => setImage(null)}
                  disabled={busy}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <Button type="button" variant="outline" onClick={() => fileRef.current?.click()} disabled={busy}>
                <Camera className="h-4 w-4 me-1" /> {tq("aiPhoto")}
              </Button>
            )}
            <p className="text-xs text-muted-foreground">{tq("aiPrivacy")}</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => close(false)} disabled={busy}>
                {t("cancel")}
              </Button>
              <Button type="button" onClick={() => void read()} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 me-1 animate-spin" /> : <Sparkles className="h-4 w-4 me-1" />}
                {busy ? tq("aiReading") : tq("aiRead")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {customers && (
              <div data-ai-customer className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-2">
                <div className="text-sm font-semibold">{tq("aiCustomer")}</div>
                <p className="text-xs text-muted-foreground">{tq("aiCustomerHint")}</p>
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
                      onChange={(e) => setCust({ ...cust, mobile: e.target.value })}
                    />
                  </label>
                  {!existing && (
                    <>
                      <label className="min-w-0">
                        {label(tq("aiName"))}
                        <input className={box} value={cust.name} onChange={(e) => setCust({ ...cust, name: e.target.value })} />
                      </label>
                      <label className="min-w-0">
                        {label(tq("aiAddress"))}
                        <input className={box} value={cust.address} onChange={(e) => setCust({ ...cust, address: e.target.value })} />
                      </label>
                    </>
                  )}
                </div>
                {existing ? (
                  <p data-ai-cust-status="existing" className="flex items-center gap-1 text-sm text-emerald-700 dark:text-emerald-400">
                    <UserCheck className="h-4 w-4" /> {tq("aiExisting")}: {existing.customerNo ? `#${existing.customerNo} ` : ""}{existing.name}
                  </p>
                ) : choice ? (
                  <p data-ai-cust-status="new" className="flex items-center gap-1 text-sm text-primary">
                    <UserPlus className="h-4 w-4" /> {tq("aiNewCustomer")}
                  </p>
                ) : custProblem ? (
                  <p data-ai-cust-status="problem" className="text-sm text-destructive">{tq(custProblem)}</p>
                ) : null}
              </div>
            )}
            {drafts.map((d, i) => (
              <div
                key={i}
                data-ai-line={i}
                data-unsure={d.unsure || undefined}
                className={`space-y-2 rounded-lg border p-2 ${d.unsure ? "border-amber-400 bg-amber-50 dark:bg-amber-950/30" : "border-border"}`}
              >
                <div className="flex items-center gap-2">
                  <span className="w-6 shrink-0 text-center font-semibold">{i + 1}</span>
                  <input
                    className={box}
                    value={d.location}
                    placeholder={t("location")}
                    onChange={(e) => patch(i, { location: e.target.value })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 shrink-0 text-destructive"
                    onClick={() => setDrafts((ds) => ds && ds.filter((_, idx) => idx !== i))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="min-w-0">
                    {label(t("widthM"))}
                    {numIn(d.width, (n) => patch(i, { width: n }))}
                  </label>
                  <label className="min-w-0">
                    {label(t("heightM"))}
                    {numIn(d.height, (n) => patch(i, { height: n }))}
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
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  <label className="min-w-0">
                    {label(t("windowType"))}
                    {sel(d.type, types.map((x) => ({ value: x, label: x })), (v) => patch(i, { type: v }))}
                  </label>
                  <label className="min-w-0">
                    {label(t("glass"))}
                    {sel(
                      d.glass,
                      [
                        { value: "double", label: t("glassDouble") },
                        { value: "single", label: t("glassSingle") },
                      ],
                      (v) => patch(i, { glass: v as DraftLine["glass"] }),
                    )}
                  </label>
                  <label className="min-w-0">
                    {label(t("glassColor"))}
                    {sel(d.glassColor, glassColors.map((x) => ({ value: x, label: x })), (v) => patch(i, { glassColor: v }))}
                  </label>
                  <label className="min-w-0">
                    {label(t("mesh"))}
                    {sel(
                      d.mesh,
                      MESH_TYPES.map((m) => ({ value: m, label: tq(MESH_KEY[m]) })),
                      (v) => patch(i, { mesh: v as DraftLine["mesh"] }),
                    )}
                  </label>
                  <label className="min-w-0">
                    {label(t("georgian"))}
                    {sel(
                      d.georgian === null ? "" : d.georgian ? "yes" : "no",
                      [
                        { value: "yes", label: tq("aiYes") },
                        { value: "no", label: tq("aiNo") },
                      ],
                      (v) => patch(i, { georgian: v === "" ? null : v === "yes" }),
                    )}
                  </label>
                </div>
              </div>
            ))}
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
                <Button type="button" onClick={() => void add()} disabled={!drafts.length || !!custProblem || busy}>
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
