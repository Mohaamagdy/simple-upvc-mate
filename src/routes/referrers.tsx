import { Link, createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Edit2, FileText, MessageCircle, Phone, Plus, Trash2, Users, X } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useLang, useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { addReferrer, deleteReferrer, updateReferrer } from "@/lib/db";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney } from "@/lib/format";
import { isSold, isPipeline } from "@/lib/finance";
import { referrerLabel, referrerStats } from "@/lib/referrers";
import { waLink } from "@/lib/money-extras";
import type { Referrer } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export const Route = createFileRoute("/referrers")({
  component: Referrers,
});

/**
 * Engineers and design offices (0045): who they are and how much work each
 * one brings — customers, sold jobs and their value, what is still owed, and
 * open quotations. No commission: they are quoted a lower price and resell.
 */
function Referrers() {
  const t = useT();
  const lang = useLang();
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const canEdit = isPartner || profile?.role === "accountant";
  const s = useStore((x) => x);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Referrer | null>(null);
  const [open, setOpen] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);

  const rows = useMemo(
    () =>
      s.referrers
        .filter((r) => matches(r, q))
        .map((r) => ({ r, st: referrerStats(s, r.id) }))
        .sort((a, b) => Number(b.r.active) - Number(a.r.active) || b.st.sold - a.st.sold || a.r.name.localeCompare(b.r.name)),
    [s, q],
  );

  const remove = async (r: Referrer) => {
    if (!(await confirmDialog(t("deleteReferrerConfirm")))) return;
    try {
      await deleteReferrer(r.id);
      toast.success(t("delete"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      <PageHeader
        title={t("referrers")}
        action={
          <Button onClick={() => { setEditing(null); setOpen(true); }} data-add-referrer>
            <Plus className="h-4 w-4 me-1" /> {t("add")}
          </Button>
        }
      />
      <p className="-mt-2 mb-3 text-xs text-muted-foreground">{t("referrersHint")}</p>
      <div className="mb-3">
        <Input placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
      </div>

      {rows.length === 0 ? (
        <div className="card-surface"><EmptyState>{t("empty")}</EmptyState></div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map(({ r, st }) => (
            <div
              key={r.id}
              className={`card-surface cursor-pointer p-4 transition-shadow hover:shadow-md ${r.active ? "" : "opacity-60"}`}
              data-referrer={r.name}
              onClick={() => setViewId(r.id)}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold truncate">{referrerLabel(r, lang)}</div>
                  <div className="text-xs text-muted-foreground">
                    {t(r.kind === "office" ? "refOffice" : "refEngineer")}
                    {!r.active ? ` • ${t("inactive")}` : ""}
                  </div>
                  <PhoneLinks phones={r.phones} />
                </div>
                <div className="flex shrink-0 gap-1" onClick={(e) => e.stopPropagation()}>
                  <Button variant="ghost" size="icon" asChild title={t("referrerStatement")} aria-label={t("referrerStatement")}>
                    <Link to="/referrers/$id" params={{ id: r.id }} data-referrer-statement={r.id}><FileText className="h-4 w-4" /></Link>
                  </Button>
                  <Button variant="ghost" size="icon" asChild title={t("customers")} aria-label={t("customers")}>
                    <Link to="/customers" search={{ ref: r.id }}><Users className="h-4 w-4" /></Link>
                  </Button>
                  {canEdit && (
                    <Button variant="ghost" size="icon" onClick={() => { setEditing(r); setOpen(true); }} aria-label={t("edit")}>
                      <Edit2 className="h-4 w-4" />
                    </Button>
                  )}
                  {isPartner && (
                    <Button variant="ghost" size="icon" onClick={() => remove(r)} aria-label={t("delete")}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  )}
                </div>
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2 text-xs" data-ref-stats>
                <Stat label={t("customers")} value={String(st.customers)} />
                <Stat label={t("soldJobs")} value={String(st.jobs)} />
                <Stat label={t("soldValue")} value={fmtMoney(st.sold)} />
                <Stat label={t("remaining")} value={fmtMoney(st.left)} tone={st.left > 0.005 ? "text-destructive" : ""} />
              </div>
              {st.openQuotes > 0 && (
                <div className="mt-2 text-xs text-muted-foreground">
                  {t("openQuotesValue")}: {st.openQuotes} — {fmtMoney(st.openQuotesValue)}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <ReferrerDialog open={open} setOpen={setOpen} editing={editing} />
      <ReferrerDetail id={viewId} onClose={() => setViewId(null)} />
    </div>
  );
}

/** Search by name or by any of the numbers (digits only, so spaces and dashes don't matter). */
function matches(r: Referrer, q: string) {
  const text = q.trim().toLowerCase();
  if (!text) return true;
  if (r.name.toLowerCase().includes(text)) return true;
  const digits = text.replace(/\D/g, "");
  return digits.length >= 3 && r.phones.some((p) => p.replace(/\D/g, "").includes(digits));
}

/** Each number with a call and a WhatsApp button. */
function PhoneLinks({ phones }: { phones: string[] }) {
  const t = useT();
  if (!phones.length) return null;
  return (
    <div className="mt-1 space-y-0.5" data-ref-phones onClick={(e) => e.stopPropagation()}>
      {phones.map((p) => (
        <div key={p} className="flex items-center gap-1 text-xs">
          <bdi dir="ltr" className="tabular-nums">{p}</bdi>
          <a href={`tel:${p.replace(/[^\d+]/g, "")}`} className="rounded p-1 text-muted-foreground hover:bg-muted" title={t("call")} aria-label={t("call")}>
            <Phone className="h-3.5 w-3.5" />
          </a>
          <a href={waLink(p, "")} target="_blank" rel="noopener noreferrer" className="rounded p-1 text-emerald-700 hover:bg-muted" title="WhatsApp" aria-label="WhatsApp">
            <MessageCircle className="h-3.5 w-3.5" />
          </a>
        </div>
      ))}
    </div>
  );
}

function Stat({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <div className="text-muted-foreground">{label}</div>
      <div className={`text-sm font-semibold ${tone}`}>{value}</div>
    </div>
  );
}

function ReferrerDialog({ open, setOpen, editing }: { open: boolean; setOpen: (v: boolean) => void; editing: Referrer | null }) {
  const t = useT();
  const [form, setForm] = useState({ name: "", kind: "engineer" as Referrer["kind"], phones: [""], notes: "", active: true });
  useMemo(() => {
    setForm(
      editing
        ? { name: editing.name, kind: editing.kind, phones: editing.phones.length ? [...editing.phones] : [""], notes: editing.notes, active: editing.active }
        : { name: "", kind: "engineer", phones: [""], notes: "", active: true },
    );
  }, [editing, open]);
  const setPhone = (i: number, v: string) => setForm({ ...form, phones: form.phones.map((p, j) => (j === i ? v : p)) });
  const dropPhone = (i: number) => {
    const phones = form.phones.filter((_, j) => j !== i);
    setForm({ ...form, phones: phones.length ? phones : [""] });
  };

  const submit = async () => {
    if (!form.name.trim()) {
      toast.error(t("name"));
      return;
    }
    try {
      if (editing) await updateReferrer(editing.id, form);
      else await addReferrer(form);
      setOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? t("edit") : t("newReferrer")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex gap-2">
            {(["engineer", "office"] as const).map((k) => (
              <Button key={k} type="button" size="sm" variant={form.kind === k ? "default" : "outline"} onClick={() => setForm({ ...form, kind: k })}>
                {t(k === "engineer" ? "refEngineer" : "refOffice")}
              </Button>
            ))}
          </div>
          <div>
            <Label>{t("name")}</Label>
            <Input value={form.name} data-f="refName" onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="space-y-2" data-ref-phone-list>
            <Label>{t("mobileNumbers")}</Label>
            {form.phones.map((p, i) => (
              <div key={i} className="flex items-center gap-1">
                <Input
                  value={p}
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  placeholder="01xxxxxxxxx"
                  data-ref-phone={i}
                  onChange={(e) => setPhone(i, e.target.value)}
                />
                {(form.phones.length > 1 || p) && (
                  <Button type="button" variant="ghost" size="icon" onClick={() => dropPhone(i)} aria-label={t("delete")}>
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" data-ref-add-phone onClick={() => setForm({ ...form, phones: [...form.phones, ""] })}>
              <Plus className="h-4 w-4 me-1" /> {t("addMobile")}
            </Button>
            {form.phones.length > 1 && <p className="text-xs text-muted-foreground">{t("firstMobileMain")}</p>}
          </div>
          <div>
            <Label>{t("notes")}</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          {editing && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
              {t("referrerActive")}
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>{t("cancel")}</Button>
          <Button onClick={submit} data-ref-submit>{t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One engineer / office: their customers and each customer's jobs. */
function ReferrerDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const s = useStore((x) => x);
  const r = s.referrers.find((x) => x.id === id) ?? null;
  const customers = useMemo(() => (id ? s.customers.filter((c) => c.referrerId === id) : []), [s.customers, id]);
  const st = id ? referrerStats(s, id) : null;

  return (
    <Dialog open={!!r} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl" data-referrer-detail>
        <DialogHeader>
          <DialogTitle>{referrerLabel(r, lang)}</DialogTitle>
        </DialogHeader>
        {r && st && (
          <>
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <Stat label={t("customers")} value={String(st.customers)} />
              <Stat label={t("soldValue")} value={fmtMoney(st.sold)} />
              <Stat label={t("paid")} value={fmtMoney(st.paid)} />
              <Stat label={t("remaining")} value={fmtMoney(st.left)} tone={st.left > 0.005 ? "text-destructive" : ""} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {r.notes ? <p className="text-xs text-muted-foreground">{r.notes}</p> : <span />}
              <Button size="sm" variant="outline" asChild>
                <Link to="/referrers/$id" params={{ id: r.id }} onClick={onClose} data-open-referrer-statement>
                  <FileText className="h-4 w-4 me-1" /> {t("referrerStatement")}
                </Link>
              </Button>
            </div>
            <div className="max-h-[55vh] overflow-auto rounded-md border border-border">
              {customers.length === 0 ? (
                <p className="p-4 text-center text-sm text-muted-foreground">{t("noReferredCustomers")}</p>
              ) : (
                <table className="w-full text-xs sm:text-sm">
                  <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                    <tr>
                      <th className="p-2 text-start">{t("customer")}</th>
                      <th className="p-2 text-start">{t("orderNumber")}</th>
                      <th className="p-2 text-start">{t("date")}</th>
                      <th className="p-2 text-start">{t("total")}</th>
                      <th className="p-2 text-start">{t("remaining")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {customers.flatMap((c) => {
                      const os = s.orders
                        .filter((o) => o.customerId === c.id && (isSold(o) || isPipeline(o)))
                        .sort((a, b) => (a.date < b.date ? 1 : -1));
                      if (os.length === 0)
                        return [
                          <tr key={c.id} className="border-t border-border" data-ref-customer={c.name}>
                            <td className="p-2 font-medium">{c.name}</td>
                            <td className="p-2 text-muted-foreground" colSpan={4}>—</td>
                          </tr>,
                        ];
                      return os.map((o, i) => (
                        <tr key={o.id} className="border-t border-border" data-ref-customer={i === 0 ? c.name : undefined}>
                          <td className="p-2 font-medium">{i === 0 ? c.name : ""}</td>
                          <td className="p-2">
                            {o.number}
                            {isPipeline(o) && <span className="ms-1 text-[11px] text-muted-foreground">({t("quotation")})</span>}
                          </td>
                          <td className="p-2 whitespace-nowrap">{fmtDate(o.date)}</td>
                          <td className="p-2 whitespace-nowrap">{fmtMoney(o.total)}</td>
                          <td className={`p-2 whitespace-nowrap ${isSold(o) && o.total - o.paid > 0.005 ? "text-destructive" : "text-muted-foreground"}`}>
                            {isSold(o) ? fmtMoney(o.total - o.paid) : "—"}
                          </td>
                        </tr>
                      ));
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
