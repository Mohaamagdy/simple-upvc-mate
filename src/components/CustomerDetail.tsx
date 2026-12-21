import { useMemo, useState } from "react";
import { dueBadges, lateParts } from "@/lib/aging";
import { quoteConfig } from "@/lib/quote";
import { Trash2 } from "lucide-react";
import { ReferrerTag } from "@/components/ReferrerPicker";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { assignCustomer, deleteActivity, logActivity, updateCustomerCrm } from "@/lib/db";
import { ALL_STAGES, localDay } from "@/lib/crm";
import { confirmDialog } from "@/lib/confirm";
import { addDaysISO, fmtCount, fmtDate, fmtMoney, todayISO } from "@/lib/format";
import type { ActivityType, CustomerStage, NextActionType } from "@/lib/types";
import { StatusBadge } from "@/components/StatusBadge";
import { AdvancesCard } from "@/components/AdvancePayments";
import { PartyReceipts } from "@/components/PartyReceipts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ACTIVITY_TYPES: ActivityType[] = ["call", "whatsapp", "visit", "inspection", "quote_sent", "measure", "note"];
const NEXT_TYPES: NextActionType[] = ["call", "whatsapp", "visit", "inspection", "quote_sent", "measure"];
export const LOST_REASONS = ["price", "competitor", "postponed", "notSerious", "other"] as const;
const NONE = "__none__";

const QUICK_DAYS: { days: number; key: TKey }[] = [
  { days: 1, key: "tomorrow" },
  { days: 2, key: "inTwoDays" },
  { days: 7, key: "inAWeek" },
];

/** Today + n days, as the local YYYY-MM-DD the date input uses. */
function inDays(n: number): string {
  return addDaysISO(todayISO(), n);
}

/** "الخميس 3 ديسمبر 2026" / "Thursday 3 December 2026". */
function spellDate(day: string, lang: "ar" | "en"): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export const stageKey = (s: CustomerStage) => `stage_${s}` as TKey;
export const actKey = (a: ActivityType) => `act_${a}` as TKey;

export function StageBadge({ stage }: { stage: CustomerStage }) {
  const t = useT();
  const tone: Record<CustomerStage, string> = {
    lead: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
    inspection: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
    quoted: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200",
    negotiating: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
    won: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200",
    lost: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-200",
  };
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone[stage]}`}>
      {t(stageKey(stage))}
    </span>
  );
}

/**
 * Everything about one customer: where the deal stands, who owns it, what's
 * planned next, and what has happened so far.
 */
export function CustomerDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const customer = useStore((s) => s.customers.find((c) => c.id === id) ?? null);
  const allActivities = useStore((s) => s.activities);
  const allOrders = useStore((s) => s.orders);
  const users = useStore((s) => s.users);

  const activities = useMemo(
    () => allActivities.filter((a) => a.customerId === id),
    [allActivities, id],
  );
  const orders = useMemo(() => allOrders.filter((o) => o.customerId === id), [allOrders, id]);
  // Overdue on this customer's jobs (money users only: sales do not load payments).
  const company = useStore((s) => s.company);
  const isMoneyUser = isPartner || profile?.role === "accountant";
  const late = useMemo(() => {
    if (!isMoneyUser) return null;
    const split = quoteConfig(company).defaultSplit;
    return dueBadges(orders.flatMap((o) => lateParts(o, split)));
  }, [isMoneyUser, orders, company]);
  const assignable = useMemo(
    // Deactivated logins can't take new customers (0031).
    () => users.filter((u) => u.active && (u.role === "sales" || u.role === "partner")),
    [users],
  );

  // log-activity form
  const [type, setType] = useState<ActivityType>("call");
  const [note, setNote] = useState("");
  const [nextType, setNextType] = useState<NextActionType | typeof NONE>("call");
  const [nextDate, setNextDate] = useState("");
  // lost form
  const [losing, setLosing] = useState(false);
  const [reason, setReason] = useState<(typeof LOST_REASONS)[number] | "">("");
  const [reasonNote, setReasonNote] = useState("");
  const [busy, setBusy] = useState(false);

  if (!customer) return null;
  const stage = customer.stage ?? "lead";
  const nameOf = (uid?: string | null) => users.find((u) => u.id === uid)?.name;

  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast.success(ok);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const changeStage = (s: CustomerStage) => {
    if (s === "lost") {
      setLosing(true);
      return;
    }
    return run(() => updateCustomerCrm(customer.id, { stage: s }), t("save"));
  };

  const confirmLost = () => {
    if (!reason) {
      toast.error(t("lostReasonRequired"));
      return;
    }
    const text = t(`reason_${reason}` as TKey) + (reasonNote.trim() ? ` — ${reasonNote.trim()}` : "");
    return run(async () => {
      await updateCustomerCrm(customer.id, {
        stage: "lost",
        lostReason: text,
        nextActionType: null,
        nextActionDate: null,
      });
      setLosing(false);
    }, t("save"));
  };

  const submitActivity = () => {
    // A follow-up in the past is always a typo (03/12 read as March 12, etc.).
    if (nextType !== NONE && nextDate && nextDate < localDay()) {
      toast.error(t("nextActionInPast"));
      return;
    }
    const next =
      nextType !== NONE && nextDate ? { type: nextType, date: nextDate } : null;
    return run(async () => {
      await logActivity({ customerId: customer.id, type, note: note.trim(), next });
      setNote("");
      setNextDate("");
    }, t("activityLogged"));
  };

  const removeActivity = async (aid: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    return run(() => deleteActivity(aid));
  };

  const overdue = customer.nextActionDate && customer.nextActionDate < localDay();

  return (
    <>
    <Dialog open={!!id} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {customer.customerNo && (
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground" dir="ltr">
                #{customer.customerNo}
              </span>
            )}
            {customer.name} <StageBadge stage={stage} /> <ReferrerTag referrerId={customer.referrerId} />
          </DialogTitle>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {[customer.mobile, customer.address].filter(Boolean).join(" • ")}
            </p>
            {(late?.late || late?.dueToday) && (
              <div className="flex flex-wrap gap-1.5">
                {late.dueToday && (
                  <span className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground" data-customer-due-today>
                    {t("dueToday")}: {late.dueToday.milestones.map((m) => t(`milestone_${m}` as TKey)).join(" + ")} {fmtMoney(late.dueToday.amount)}
                  </span>
                )}
                {late.late && (
                  <span
                    className={`rounded-md px-2 py-0.5 text-xs ${late.late.days > 30 ? "bg-destructive/10 text-destructive" : "bg-amber-500/10 text-amber-700 dark:text-amber-400"}`}
                    data-customer-late
                  >
                    {t("customerLate")} {fmtMoney(late.late.amount)} · {t("oldestSince")} {fmtCount(late.late.days, lang)} {t("daysUnit")}
                  </span>
                )}
              </div>
            )}

          </div>
        </DialogHeader>

        {/* ---- stage, owner, next action ---- */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label>{t("stage")}</Label>
            <Select value={stage} onValueChange={(v) => changeStage(v as CustomerStage)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {ALL_STAGES.map((s) => (
                  <SelectItem key={s} value={s}>{t(stageKey(s))}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>{t("assignedTo")}</Label>
            {isPartner ? (
              <Select
                value={customer.assignedTo ?? NONE}
                onValueChange={(v) =>
                  void run(() => assignCustomer(customer.id, v === NONE ? null : v), t("save"))
                }
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t("unassigned")}</SelectItem>
                  {assignable.map((u) => (
                    <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="mt-2 text-sm font-medium">{nameOf(customer.assignedTo) ?? t("unassigned")}</div>
            )}
          </div>
          <div>
            <Label>{t("nextAction")}</Label>
            <div className={`mt-2 text-sm font-medium ${overdue ? "text-destructive" : ""}`}>
              {customer.nextActionType && customer.nextActionDate
                ? `${t(actKey(customer.nextActionType))} — ${fmtDate(customer.nextActionDate)}`
                : t("noNextAction")}
            </div>
          </div>
        </div>

        {stage === "lost" && customer.lostReason && !losing && (
          <p className="mt-2 rounded-md bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">
            {t("lostReason")}: {customer.lostReason}
          </p>
        )}

        {losing && (
          <div className="mt-3 rounded-lg border border-red-200 p-3 dark:border-red-900">
            <Label>{t("lostReason")}</Label>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {LOST_REASONS.map((r) => (
                <Button
                  key={r}
                  size="sm"
                  variant={reason === r ? "default" : "outline"}
                  onClick={() => setReason(r)}
                >
                  {t(`reason_${r}` as TKey)}
                </Button>
              ))}
            </div>
            <Input
              className="mt-2"
              value={reasonNote}
              onChange={(e) => setReasonNote(e.target.value)}
              placeholder={t("notes")}
            />
            <div className="mt-2 flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setLosing(false)}>{t("cancel")}</Button>
              <Button size="sm" variant="destructive" disabled={busy} onClick={confirmLost}>{t("save")}</Button>
            </div>
          </div>
        )}

        {/* ---- log what happened + plan what's next ---- */}
        <div className="mt-4 rounded-lg border p-3">
          <h3 className="mb-2 text-sm font-semibold">{t("logActivity")}</h3>
          <div className="flex flex-wrap gap-1.5">
            {ACTIVITY_TYPES.map((a) => (
              <Button key={a} size="sm" variant={type === a ? "default" : "outline"} onClick={() => setType(a)}>
                {t(actKey(a))}
              </Button>
            ))}
          </div>
          <Textarea
            className="mt-2"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("whatHappened")}
          />
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div>
              <Label>{t("nextAction")}</Label>
              <Select value={nextType} onValueChange={(v) => setNextType(v as NextActionType | typeof NONE)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t("noNextAction")}</SelectItem>
                  {NEXT_TYPES.map((a) => (
                    <SelectItem key={a} value={a}>{t(actKey(a))}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{t("nextActionDate")}</Label>
              <Input
                type="date"
                value={nextDate}
                min={localDay()}
                disabled={nextType === NONE}
                onChange={(e) => setNextDate(e.target.value)}
              />
              {nextType !== NONE && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {QUICK_DAYS.map((q) => (
                    <Button
                      key={q.days}
                      type="button"
                      size="sm"
                      variant={nextDate === inDays(q.days) ? "default" : "outline"}
                      className="h-7 px-2 text-xs"
                      onClick={() => setNextDate(inDays(q.days))}
                    >
                      {t(q.key)}
                    </Button>
                  ))}
                </div>
              )}
              {/* Spelled out, so a day/month mix-up is visible before saving. */}
              {nextType !== NONE && nextDate && (
                <div className={`mt-1 text-xs font-medium ${nextDate < localDay() ? "text-destructive" : "text-primary"}`}>
                  {spellDate(nextDate, lang)}
                </div>
              )}
            </div>
          </div>
          <div className="mt-3 flex justify-end">
            <Button size="sm" disabled={busy} onClick={submitActivity}>{t("logActivity")}</Button>
          </div>
        </div>

        {/* ---- timeline ---- */}
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-semibold">{t("activityLog")}</h3>
          {activities.length === 0 ? (
            <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
              {t("noActivitiesYet")}
            </div>
          ) : (
            <ul className="space-y-2">
              {activities.map((a) => (
                <li key={a.id} className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">{t(actKey(a.type))}</span>
                      <span>{fmtDate(a.at)}</span>
                      {nameOf(a.createdBy) && <span>· {nameOf(a.createdBy)}</span>}
                    </div>
                    {a.note && <div className="mt-1 whitespace-pre-wrap">{a.note}</div>}
                  </div>
                  {isPartner && (
                    <Button size="icon" variant="ghost" onClick={() => removeActivity(a.id)} aria-label={t("delete")}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* ---- advances (0072): money paid before there is a job ---- */}
        {isMoneyUser && (
          <div className="mt-4">
            <AdvancesCard party="customer" partyId={customer.id} />
          </div>
        )}

        {/* ---- every receipt, read-only (0074) ---- */}
        {isMoneyUser && (
          <div className="mt-4">
            <PartyReceipts party="customer" partyId={customer.id} />
          </div>
        )}

        {/* ---- this customer's orders ---- */}
        {orders.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-sm font-semibold">{t("customerOrders")}</h3>
            <ul className="space-y-1.5">
              {orders.map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                  <span className="font-medium">{o.number}</span>
                  <StatusBadge status={o.status} />
                  <span className="text-muted-foreground">{fmtMoney(o.total)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
    </>
  );
}
