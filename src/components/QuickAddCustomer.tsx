import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { addCustomer } from "@/lib/db";
import { useT } from "@/lib/i18n";
import { latinDigits } from "@/lib/quote-ai";
import { waPhone } from "@/lib/money-extras";
import { sameNameCustomers, sameNameList } from "@/lib/crm";
import type { Customer } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** One Egyptian number however it was written: 010…, +20 10…, ٠١٠…, with spaces. */
export function mobileKey(mobile: string | null | undefined): string | null {
  return waPhone(latinDigits(mobile ?? ""));
}

/** What the search box held, split into a name or a mobile for the new customer. */
export function prefillFrom(search: string): { name: string; mobile: string } {
  const q = search.trim().replace(/^#/, "");
  const digits = latinDigits(q).replace(/[\s+\-()]/g, "");
  if (/^\d{6,}$/.test(digits)) return { name: "", mobile: q };
  if (/^\d+$/.test(digits)) return { name: "", mobile: "" }; // a customer number, not a name
  return { name: q, mobile: "" };
}

/**
 * A new customer from where a customer is picked (a quotation): name, mobile,
 * address. A mobile that already belongs to a customer offers that customer
 * instead of a second record; a repeated name with no mobile only warns.
 * The customer's engineer / office is set where it always is, on the quotation.
 */
export function QuickAddCustomer({
  open,
  onClose,
  search,
  customers,
  onPicked,
}: {
  open: boolean;
  onClose: () => void;
  /** What was typed in the picker's search. */
  search: string;
  customers: Customer[];
  /** The new customer, or an existing one chosen instead. */
  onPicked: (id: string) => void;
}) {
  const t = useT();
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const p = prefillFrom(search);
    setName(p.name);
    setMobile(p.mobile);
    setAddress("");
  }, [open, search]);

  const key = mobileKey(mobile);
  const taken = useMemo(
    () => (key ? (customers.find((c) => mobileKey(c.mobile) === key) ?? null) : null),
    [key, customers],
  );
  const sameName = useMemo(
    () => (mobile.trim() ? [] : sameNameCustomers(name, customers)),
    [name, mobile, customers],
  );
  const who = (c: Customer) => `${c.customerNo ? `#${c.customerNo} ` : ""}${c.name}`;

  const pick = (id: string) => {
    onPicked(id);
    onClose();
  };

  const save = async () => {
    if (!name.trim()) return void toast.error(t("name"));
    if (taken) return;
    setBusy(true);
    try {
      const id = await addCustomer({
        name: name.trim(),
        mobile: mobile.trim(),
        address: address.trim(),
        notes: "",
        referrerId: null,
      });
      toast.success(t("qcAdded"));
      pick(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md" data-quick-add-customer>
        <DialogHeader>
          <DialogTitle>{t("qcAdd")}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div>
            <Label htmlFor="qc-name">{t("name")}</Label>
            <Input id="qc-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
            {sameName.length > 0 && (
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-400" data-same-name>
                {t("sameNameCustomer").replace("{list}", sameNameList(sameName))}
              </p>
            )}
          </div>
          <div>
            <Label htmlFor="qc-mobile">{`${t("mobile")} (${t("optional")})`}</Label>
            <Input
              id="qc-mobile"
              value={mobile}
              type="tel"
              inputMode="tel"
              dir="ltr"
              onChange={(e) => setMobile(e.target.value)}
            />
            {taken && (
              <div
                className="mt-2 flex items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950/30"
                data-mobile-taken
              >
                <span>{t("qcMobileTaken").replace("{who}", who(taken))}</span>
                <Button type="button" size="sm" onClick={() => pick(taken.id)}>
                  {t("qcPick")}
                </Button>
              </div>
            )}
          </div>
          <div>
            <Label htmlFor="qc-address">{`${t("address")} (${t("optional")})`}</Label>
            <Input id="qc-address" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={busy || !!taken || !name.trim()}>
              {t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
