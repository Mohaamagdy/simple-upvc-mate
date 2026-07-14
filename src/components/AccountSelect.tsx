import { useMemo } from "react";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const NONE = "__none__";

/**
 * "Which pot did this money come from / go into?"
 *
 * Note: the store selector returns the whole (stable) accounts array and the
 * filtering happens in useMemo — selecting `s.accounts.filter(...)` directly
 * returns a fresh array on every render and crashes the page with an infinite
 * re-render loop (learned the hard way on /orders).
 */
export function AccountSelect({
  value,
  onChange,
  label,
  allowNone = false,
  noneLabel,
}: {
  value: string | null;
  onChange: (accountId: string | null) => void;
  label?: string;
  /** Allow "not paid / not assigned yet" as an explicit choice. */
  allowNone?: boolean;
  noneLabel?: string;
}) {
  const t = useT();
  const accounts = useStore((s) => s.accounts);
  const active = useMemo(() => accounts.filter((a) => a.active), [accounts]);

  return (
    <div>
      <Label>{label ?? t("account")}</Label>
      <Select
        value={value ?? NONE}
        onValueChange={(v) => onChange(v === NONE ? null : v)}
      >
        <SelectTrigger>
          <SelectValue placeholder={t("chooseAccount")} />
        </SelectTrigger>
        <SelectContent>
          {allowNone && (
            <SelectItem value={NONE}>{noneLabel ?? t("noAccount")}</SelectItem>
          )}
          {active.map((a) => (
            <SelectItem key={a.id} value={a.id}>
              {a.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {active.length === 0 && (
        <p className="mt-1 text-xs text-muted-foreground">{t("noAccountsYet")}</p>
      )}
    </div>
  );
}
