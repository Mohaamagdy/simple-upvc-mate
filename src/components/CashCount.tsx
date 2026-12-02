import { useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { addCashCount, deleteCashCount } from "@/lib/db";
import { accountBalances } from "@/lib/treasury";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import type { Account } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** Positive = more than expected, negative = shortage. */
const diffTone = (d: number) =>
  Math.abs(d) < 0.005 ? "text-success" : d < 0 ? "text-destructive" : "text-amber-600";

/**
 * Count one account: type what is really there. The difference from the
 * recorded balance is shown live and must be explained before saving.
 */
export function CashCountDialog({ account, onClose }: { account: Account | null; onClose: () => void }) {
  const t = useT();
  const s = useStore((x) => x);
  const expected = useMemo(
    () => (account ? (accountBalances(s).get(account.id)?.balance ?? 0) : 0),
    [s, account],
  );
  const [counted, setCounted] = useState<string>("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(todayISO());
  const [busy, setBusy] = useState(false);

  if (!account) return null;
  const countedNum = counted === "" ? null : Number(counted);
  const diff = countedNum === null ? null : countedNum - expected;
  const hasDiff = diff !== null && Math.abs(diff) >= 0.005;

  const save = async () => {
    if (countedNum === null || !Number.isFinite(countedNum) || countedNum < 0) {
      toast.error(t("countedRequired"));
      return;
    }
    if (hasDiff && !note.trim()) {
      toast.error(t("explainDifference"));
      return;
    }
    setBusy(true);
    try {
      await addCashCount({ accountId: account.id, counted: countedNum, note: note.trim(), date });
      toast.success(t("countSaved"));
      setCounted("");
      setNote("");
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!account} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("cashCount")} — {account.name}
          </DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">{t("cashCountHint")}</p>

        <div className="mt-2 grid grid-cols-2 gap-3">
          <div className="rounded-lg border p-3">
            <div className="text-xs text-muted-foreground">{t("expectedBalance")}</div>
            <div className="mt-1 text-lg font-bold">{fmtMoney(expected)}</div>
          </div>
          <div className="rounded-lg border p-3">
            <div className="text-xs text-muted-foreground">{t("difference")}</div>
            <div className={`mt-1 text-lg font-bold ${diff === null ? "text-muted-foreground" : diffTone(diff)}`}>
              {diff === null ? "—" : `${diff > 0 ? "+" : ""}${fmtMoney(diff)}`}
            </div>
          </div>
        </div>

        <div className="mt-3 grid gap-3">
          <div>
            <Label>{t("countedAmount")}</Label>
            <Input
              type="number"
              inputMode="decimal"
              autoFocus
              value={counted}
              onChange={(e) => setCounted(e.target.value)}
            />
          </div>
          <div>
            <Label>{t("date")}</Label>
            <Input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <Label>
              {t("notes")}
              {hasDiff && <span className="text-destructive"> *</span>}
            </Label>
            <Textarea
              rows={2}
              value={note}
              placeholder={hasDiff ? t("explainDifference") : ""}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button disabled={busy} onClick={() => void save()}>{t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Last count of an account, for its card. */
export function LastCount({ accountId }: { accountId: string }) {
  const t = useT();
  const last = useStore((s) => s.cashCounts.find((c) => c.accountId === accountId));
  if (!last) return <span className="text-amber-600">{t("neverCounted")}</span>;
  const d = last.counted - last.systemBalance;
  return (
    <span>
      {t("lastCount")}: {fmtDate(last.date)} ·{" "}
      <span className={diffTone(d)}>
        {Math.abs(d) < 0.005 ? t("matched") : `${d > 0 ? "+" : ""}${fmtMoney(d)}`}
      </span>
    </span>
  );
}

/** Every count, newest first. Partners may delete one (it's audited). */
export function CashCountHistory() {
  const t = useT();
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const counts = useStore((s) => s.cashCounts);
  const accounts = useStore((s) => s.accounts);
  const users = useStore((s) => s.users);

  if (counts.length === 0) return null;

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteCashCount(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <h2 className="mt-6 mb-3 font-semibold">{t("cashCounts")}</h2>
      <div className="card-surface overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="p-3 text-start">{t("date")}</th>
              <th className="p-3 text-start">{t("account")}</th>
              <th className="p-3 text-start">{t("expectedBalance")}</th>
              <th className="p-3 text-start">{t("countedAmount")}</th>
              <th className="p-3 text-start">{t("difference")}</th>
              <th className="p-3 text-start">{t("notes")}</th>
              <th className="p-3 text-start">{t("recordedBy")}</th>
              {isPartner && <th className="p-3" />}
            </tr>
          </thead>
          <tbody>
            {counts.map((c) => {
              const d = c.counted - c.systemBalance;
              return (
                <tr key={c.id} className="border-t border-border">
                  <td className="p-3">{fmtDate(c.date)}</td>
                  <td className="p-3">{accounts.find((a) => a.id === c.accountId)?.name ?? "—"}</td>
                  <td className="p-3 text-muted-foreground">{fmtMoney(c.systemBalance)}</td>
                  <td className="p-3">{fmtMoney(c.counted)}</td>
                  <td className={`p-3 font-semibold ${diffTone(d)}`}>
                    {Math.abs(d) < 0.005 ? t("matched") : `${d > 0 ? "+" : ""}${fmtMoney(d)}`}
                  </td>
                  <td className="p-3 text-xs">{c.note || "—"}</td>
                  <td className="p-3 text-xs text-muted-foreground">
                    {users.find((u) => u.id === c.countedBy)?.name ?? "—"}
                  </td>
                  {isPartner && (
                    <td className="p-3">
                      <Button size="icon" variant="ghost" onClick={() => void remove(c.id)} aria-label={t("delete")}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
