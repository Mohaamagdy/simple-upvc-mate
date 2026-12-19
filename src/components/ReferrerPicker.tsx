import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useLang, useT } from "@/lib/i18n";
import { addReferrer } from "@/lib/db";
import { referrerLabel } from "@/lib/referrers";
import type { Referrer } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const NEW = "__new__";

/**
 * "جاي عن طريق": no one (a direct customer), an engineer or an office from
 * the list, or a new one typed right here without leaving the form.
 */
export function ReferrerPicker({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const t = useT();
  const lang = useLang();
  const referrers = useStore((s) => s.referrers);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Referrer["kind"]>("engineer");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);

  // An inactive one stays visible on the customer it is already on.
  const list = referrers.filter((r) => r.active || r.id === value);

  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const id = await addReferrer({ name, kind, phones: phone.trim() ? [phone.trim()] : [], notes: "" });
      onChange(id);
      setAdding(false);
      setName("");
      setPhone("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <Label>{t("referredBy")}</Label>
      <select
        className="mt-1 block h-9 w-full rounded-md border border-input bg-field focus:bg-card px-2 text-sm"
        value={adding ? NEW : value ?? ""}
        data-f="referrer"
        onChange={(e) => {
          if (e.target.value === NEW) setAdding(true);
          else {
            setAdding(false);
            onChange(e.target.value || null);
          }
        }}
      >
        <option value="">{t("directCustomer")}</option>
        {list.map((r) => (
          <option key={r.id} value={r.id}>{referrerLabel(r, lang)}</option>
        ))}
        <option value={NEW}>+ {t("newReferrer")}</option>
      </select>
      {adding && (
        <div className="mt-2 space-y-2 rounded-md border border-border p-2" data-new-referrer>
          <div className="flex gap-2">
            {(["engineer", "office"] as const).map((k) => (
              <Button key={k} type="button" size="sm" variant={kind === k ? "default" : "outline"} onClick={() => setKind(k)} data-ref-kind={k}>
                {t(k === "engineer" ? "refEngineer" : "refOffice")}
              </Button>
            ))}
          </div>
          <Input placeholder={t("name")} value={name} data-f="refName" onChange={(e) => setName(e.target.value)} />
          <Input placeholder={`${t("mobile")} (${t("optional")})`} value={phone} onChange={(e) => setPhone(e.target.value)} />
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={save} disabled={busy || !name.trim()} data-ref-save>
              <Plus className="h-4 w-4 me-1" /> {t("add")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>{t("cancel")}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The small tag next to a customer's name. */
export function ReferrerTag({ referrerId, className = "" }: { referrerId?: string | null; className?: string }) {
  const lang = useLang();
  const r = useStore((s) => (referrerId ? s.referrers.find((x) => x.id === referrerId) : undefined));
  if (!r) return null;
  return (
    <span
      className={`inline-flex items-center rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200 ${className}`}
      data-referrer-tag={r.name}
    >
      {referrerLabel(r, lang)}
    </span>
  );
}
