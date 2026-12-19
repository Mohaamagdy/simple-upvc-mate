/**
 * Art Bot's sales cards: the follow-up to confirm ("كلمت أحمد، أكلمه
 * الخميس") and the list of what is due today / tomorrow. Nothing is saved
 * until the sales person presses save on a card.
 */
import { useMemo, useState } from "react";
import { CalendarClock, Check, MessageCircle, Phone } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { SALES_T, type SalesTKey } from "@/lib/i18n-sales";
import { logActivity, updateCustomerCrm } from "@/lib/db";
import { localDay } from "@/lib/crm";
import { fmtDate } from "@/lib/format";
import { waLink } from "@/lib/money-extras";
import { LOST_REASONS, addDays, agendaOf, type ActionDraft } from "@/lib/sales-bot";
import type { ActivityType, Customer, NextActionType } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const ACTS: ActivityType[] = ["call", "whatsapp", "visit", "inspection", "quote_sent", "measure", "note"];
const NEXTS: NextActionType[] = ["call", "whatsapp", "visit", "inspection", "quote_sent", "measure"];

const fill = (s: string, vars: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

function useTs() {
  const lang = useLang();
  return (k: SalesTKey) => SALES_T[lang][k];
}

const label = (c: Customer) => (c.customerNo ? `#${c.customerNo} ${c.name}` : c.name);

function Chip({ on, onClick, children, data }: { on: boolean; onClick: () => void; children: React.ReactNode; data?: string }) {
  return (
    <button
      type="button"
      data-chip={data}
      onClick={onClick}
      className={`rounded-full border px-2.5 py-1 text-xs ${
        on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted"
      }`}
    >
      {children}
    </button>
  );
}

/** Quick dates for a next step or a postponement. */
function DateChips({ value, onPick }: { value: string | null; onPick: (d: string) => void }) {
  const ts = useTs();
  const today = localDay();
  const opts: [SalesTKey, string][] = [
    ["tomorrow", addDays(today, 1)],
    ["in3", addDays(today, 3)],
    ["nextWeek", addDays(today, 7)],
  ];
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {opts.map(([k, d]) => (
        <Chip key={k} data={`date-${k}`} on={value === d} onClick={() => onPick(d)}>
          {ts(k)}
        </Chip>
      ))}
      <input
        type="date"
        data-date-input
        min={today}
        value={value ?? ""}
        onChange={(e) => e.target.value && onPick(e.target.value)}
        className="h-7 rounded-md border border-input bg-field focus:bg-card px-2 text-xs"
        aria-label={ts("pickDate")}
      />
    </div>
  );
}

export type ActionStatus = "open" | "saved" | "cancelled";

/** The follow-up to confirm. On save it writes the activity, the next step and the stage. */
export function ActionCard({
  draft,
  status,
  title,
  onChange,
  onSaved,
  onCancel,
}: {
  draft: ActionDraft;
  status: ActionStatus;
  title?: string;
  onChange: (d: ActionDraft) => void;
  onSaved: (summary: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const ts = useTs();
  const customers = useStore((s) => s.customers);
  const [busy, setBusy] = useState(false);
  const d = draft;
  const set = (p: Partial<ActionDraft>) => onChange({ ...d, ...p });
  const cust = customers.find((c) => c.id === d.customerId);
  const sorted = useMemo(() => [...customers].sort((a, b) => a.name.localeCompare(b.name, "ar")), [customers]);
  const locked = status !== "open";

  const save = async () => {
    if (!cust) return toast.error(ts("needCustomer"));
    if (d.stage === "lost" && !d.lostReason) return toast.error(ts("needReason"));
    const next = d.stage === "lost" || !d.nextType ? null : d.nextType;
    if (next && !d.nextDate) return toast.error(ts("needDate"));
    if (next && d.nextDate! < localDay()) return toast.error(ts("pastDate"));
    if (!d.type && !next && !d.stage) return toast.error(ts("needSomething"));
    setBusy(true);
    try {
      const nextAct = next ? { type: next, date: d.nextDate! } : null;
      if (d.type) await logActivity({ customerId: cust.id, type: d.type, note: d.note.trim(), next: nextAct });
      else if (nextAct) await updateCustomerCrm(cust.id, { nextActionType: nextAct.type, nextActionDate: nextAct.date });
      if (d.stage === "won") await updateCustomerCrm(cust.id, { stage: "won" });
      if (d.stage === "lost") {
        const why = t(`reason_${d.lostReason}` as TKey) + (d.note.trim() ? ` — ${d.note.trim().slice(0, 200)}` : "");
        await updateCustomerCrm(cust.id, { stage: "lost", lostReason: why, nextActionType: null, nextActionDate: null });
      }
      const lines: string[] = [];
      if (d.type) lines.push(fill(ts("savedLine"), { name: cust.name, what: t(`act_${d.type}` as TKey) }));
      else lines.push(`${ts("saved")} — ${cust.name}`);
      if (nextAct) lines.push(fill(ts("nextLine"), { what: t(`act_${nextAct.type}` as TKey), date: fmtDate(nextAct.date) }));
      else if (d.stage !== "lost" && d.stage !== "won") lines.push(ts("noNextLine"));
      if (d.stage) lines.push(fill(ts("stageLine"), { stage: t(`stage_${d.stage}` as TKey) }));
      onSaved(lines.join("\n"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const section = "space-y-1";
  const head = "text-xs font-medium text-muted-foreground";
  return (
    <div className="w-full space-y-3 whitespace-normal" data-sales-card data-status={status}>
      <div className="font-semibold">{title ?? ts("cardTitle")}</div>

      <div className={section}>
        <div className={head}>{ts("customer")}</div>
        {cust ? (
          <div className="flex items-center justify-between gap-2">
            <span data-sales-customer className="font-medium">{label(cust)}</span>
            {!locked && (
              <button type="button" className="text-xs text-primary underline" onClick={() => set({ customerId: null, ambiguous: [] })}>
                {t("edit")}
              </button>
            )}
          </div>
        ) : d.ambiguous.length > 0 && !locked ? (
          <div className="space-y-1">
            <div className="text-xs">{ts("whichCustomer")}</div>
            <div className="flex flex-wrap gap-1.5">
              {d.ambiguous.map((id) => {
                const c = customers.find((x) => x.id === id);
                return c ? (
                  <Chip key={id} data="pick-customer" on={false} onClick={() => set({ customerId: id, ambiguous: [] })}>
                    {label(c)}
                  </Chip>
                ) : null;
              })}
            </div>
          </div>
        ) : (
          <select
            data-sales-customer-select
            disabled={locked}
            className="h-9 w-full rounded-md border border-input bg-field focus:bg-card px-2 text-sm"
            value=""
            onChange={(e) => set({ customerId: e.target.value || null, ambiguous: [] })}
          >
            <option value="">{ts("chooseCustomer")}</option>
            {sorted.map((c) => (
              <option key={c.id} value={c.id}>
                {label(c)}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className={section}>
        <div className={head}>{ts("happened")}</div>
        <div className="flex flex-wrap gap-1.5">
          {ACTS.map((a) => (
            <Chip key={a} data={`act-${a}`} on={d.type === a} onClick={() => !locked && set({ type: a })}>
              {t(`act_${a}` as TKey)}
            </Chip>
          ))}
          <Chip data="act-none" on={!d.type} onClick={() => !locked && set({ type: null })}>
            {ts("nothingHappened")}
          </Chip>
        </div>
        <Input
          data-sales-note
          disabled={locked}
          value={d.note}
          onChange={(e) => set({ note: e.target.value })}
          placeholder={ts("note")}
          className="h-8 text-sm"
        />
      </div>

      {d.stage !== "lost" && (
        <div className={section}>
          <div className={head}>{ts("next")}</div>
          <div className="flex flex-wrap gap-1.5">
            {NEXTS.map((a) => (
              <Chip key={a} data={`next-${a}`} on={d.nextType === a} onClick={() => !locked && set({ nextType: a })}>
                {t(`act_${a}` as TKey)}
              </Chip>
            ))}
            <Chip data="next-none" on={!d.nextType} onClick={() => !locked && set({ nextType: null, nextDate: null })}>
              {ts("noNext")}
            </Chip>
          </div>
          {d.nextType && (
            <div className="space-y-1">
              <div className="text-xs">
                {ts("nextDate")} {d.nextDate && <b data-sales-next-date>{fmtDate(d.nextDate)}</b>}
              </div>
              {!locked && <DateChips value={d.nextDate} onPick={(x) => set({ nextDate: x })} />}
            </div>
          )}
        </div>
      )}

      <div className={section}>
        <div className={head}>{ts("stage")}</div>
        <select
          data-sales-stage
          disabled={locked}
          className="h-8 w-full rounded-md border border-input bg-field focus:bg-card px-2 text-sm"
          value={d.stage ?? ""}
          onChange={(e) => {
            const v = (e.target.value || null) as ActionDraft["stage"];
            set({ stage: v, lostReason: v === "lost" ? d.lostReason || "" : "" });
          }}
        >
          <option value="">{ts("stageKeep")}</option>
          <option value="won">{t("stage_won")}</option>
          <option value="lost">{t("stage_lost")}</option>
        </select>
        {d.stage === "lost" && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {LOST_REASONS.map((r) => (
              <Chip key={r} data={`reason-${r}`} on={d.lostReason === r} onClick={() => !locked && set({ lostReason: r })}>
                {t(`reason_${r}` as TKey)}
              </Chip>
            ))}
          </div>
        )}
      </div>

      {status === "open" ? (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
            {ts("cancel")}
          </Button>
          <Button size="sm" data-sales-save onClick={() => void save()} disabled={busy}>
            <Check className="me-1 h-4 w-4" /> {ts("save")}
          </Button>
        </div>
      ) : (
        <div className="text-xs text-muted-foreground" data-sales-closed>
          {status === "saved" ? ts("saved") : ts("cancelled")}
        </div>
      )}
    </div>
  );
}

/** What is due: overdue + today (with new uncontacted customers), or tomorrow. */
export function AgendaCard({
  day,
  me,
  onDone,
}: {
  day: "today" | "tomorrow";
  me: string;
  onDone: (c: Customer) => void;
}) {
  const t = useT();
  const ts = useTs();
  const customers = useStore((s) => s.customers);
  const activities = useStore((s) => s.activities);
  const [postponing, setPostponing] = useState<string | null>(null);
  const today = localDay();
  const date = day === "today" ? today : addDays(today, 1);
  const { due, fresh } = useMemo(
    () => agendaOf(customers, new Set(activities.map((a) => a.customerId)), me, date, day === "today"),
    [customers, activities, me, date, day],
  );

  const postpone = async (c: Customer, d: string) => {
    try {
      await updateCustomerCrm(c.id, { nextActionType: c.nextActionType ?? "call", nextActionDate: d });
      setPostponing(null);
      toast.success(fill(ts("postponed"), { date: fmtDate(d) }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const row = (c: Customer, sub: React.ReactNode, overdue = false) => (
    <div key={c.id} className="space-y-1 border-t border-border py-1.5 first:border-t-0" data-agenda-row={c.id}>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="min-w-0">
          <div className="font-medium">{label(c)}</div>
          <div className={`text-xs ${overdue ? "text-destructive" : "text-muted-foreground"}`}>{sub}</div>
        </div>
        <div className="ms-auto flex shrink-0 gap-1">
          {c.mobile && (
            <a
              href={`tel:${c.mobile}`}
              aria-label={ts("callBtn")}
              title={ts("callBtn")}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border hover:bg-muted"
            >
              <Phone className="h-3.5 w-3.5" />
            </a>
          )}
          {c.mobile && (
            <a
              href={waLink(c.mobile, "")}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={ts("waBtn")}
              title={ts("waBtn")}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border hover:bg-muted"
            >
              <MessageCircle className="h-3.5 w-3.5" />
            </a>
          )}
          <Button size="sm" variant="outline" className="h-7 px-2" data-agenda-done onClick={() => onDone(c)}>
            <Check className="me-1 h-3.5 w-3.5" />
            {ts("done")}
          </Button>
          {c.nextActionDate && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2"
              data-agenda-postpone
              onClick={() => setPostponing(postponing === c.id ? null : c.id)}
            >
              <CalendarClock className="h-3.5 w-3.5" />
              <span className="sr-only sm:not-sr-only sm:ms-1">{ts("postpone")}</span>
            </Button>
          )}
        </div>
      </div>
      {postponing === c.id && <DateChips value={null} onPick={(d) => void postpone(c, d)} />}
    </div>
  );

  return (
    <div className="w-full space-y-2 whitespace-normal" data-agenda={day}>
      <div className="font-semibold">{day === "today" ? ts("briefTitle") : ts("tomorrowTitle")}</div>
      {!due.length && !fresh.length && <p data-agenda-empty>{day === "today" ? ts("briefEmpty") : ts("tomorrowEmpty")}</p>}
      {due.length > 0 && (
        <div>
          {due.map(({ customer: c, overdue }) =>
            row(
              c,
              <>
                {overdue ? `${ts("overdue")} · ${fill(ts("since"), { date: fmtDate(c.nextActionDate!) })}` : day === "today" ? ts("today") : fmtDate(c.nextActionDate!)}
                {c.nextActionType ? ` · ${t(`act_${c.nextActionType}` as TKey)}` : ""}
              </>,
              overdue,
            ),
          )}
        </div>
      )}
      {fresh.length > 0 && (
        <div>
          <div className="pt-1 text-xs font-medium text-muted-foreground">{ts("freshTitle")}</div>
          {fresh.map((c) => row(c, t(`stage_${c.stage ?? "lead"}` as TKey)))}
        </div>
      )}
    </div>
  );
}
