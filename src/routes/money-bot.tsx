import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Check, Landmark, Loader2, RotateCcw, SendHorizontal, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { getState, useStore } from "@/lib/store";
import { useLang } from "@/lib/i18n";
import { MONEY_T, type MoneyTKey } from "@/lib/i18n-money";
import { QUOTE_T } from "@/lib/i18n-quote";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, monthISO } from "@/lib/format";
import { addAdvance, addExpense, addPayment, addSupplierPayment, advanceOrder } from "@/lib/db";
import { canUseAi, latinDigits } from "@/lib/quote-ai";
import {
  advanceInstallment,
  allocate,
  blankDraft,
  draftProblems,
  fromAi,
  openPurchases,
  orderLabel,
  owingOrders,
  parseMoney,
  position,
  readMoney,
  stageOrders,
  type MoneyDraft,
  type MoneyKind,
  type Parsed,
  type Position,
  type Section,
} from "@/lib/money-bot";
import { AI_ERR, VoiceButton } from "@/components/QuoteAiImport";
import { CustomerPicker } from "@/components/CustomerPicker";
import { Button } from "@/components/ui/button";
import { fmtSeconds, type Voice } from "@/lib/voice";
import type { AppState } from "@/lib/types";

/**
 * The money assistant: a chat where a partner or the accountant writes what
 * happened ("صرفنا 300 نقل", "حصلنا 5000 من أحمد") and gets a card to check
 * and confirm. Confirming records it through the same functions (and database
 * rules) as the expenses, payments, advances and production pages.
 *
 * Messages are understood here, without AI; only one the local reader could
 * not understand (or a voice note) goes to the money-from-text function, and
 * that sends no customer/supplier names. "وضعنا المالي" is computed here.
 * The chat stays on this device (localStorage, per user).
 */
export const Route = createFileRoute("/money-bot")({
  component: MoneyBotPage,
});

type Card = { draft: MoneyDraft; status: "open" | "done" | "cancelled"; ai?: boolean };
type Msg = { id: string; from: "me" | "bot"; text: string; error?: boolean; card?: Card; pos?: Position };

const KINDS: MoneyKind[] = ["expense", "supplier", "collect", "advance", "stage"];
const newId = () => Math.random().toString(36).slice(2);
const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
const nextMonth = () => {
  const d = new Date();
  return monthISO(new Date(d.getFullYear(), d.getMonth() + 1, 1));
};

function MoneyBotPage() {
  const lang = useLang();
  const tm = (k: MoneyTKey) => MONEY_T[lang][k];
  const { profile } = useAuth();
  const s = useStore((x) => x);
  const key = profile ? `moneybot:v1:${profile.id}` : "";
  const acctKey = profile ? `moneybot:acct:${profile.id}` : "";
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [loadedKey, setLoadedKey] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const allowed = profile?.role === "partner" || profile?.role === "accountant";
  const ai = canUseAi(profile);

  useEffect(() => {
    if (!key || loadedKey === key) return;
    try {
      setMsgs((JSON.parse(localStorage.getItem(key) ?? "null") as Msg[] | null) ?? []);
    } catch {
      /* start empty */
    }
    setLoadedKey(key);
  }, [key, loadedKey]);
  useEffect(() => {
    if (!key || loadedKey !== key) return;
    try {
      localStorage.setItem(key, JSON.stringify(msgs.slice(-80)));
    } catch {
      /* storage full: keep going */
    }
  }, [key, loadedKey, msgs]);

  const scrollDown = () => setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }), 50);

  if (!allowed) {
    return (
      <div className="card-surface mx-auto mt-10 max-w-md p-6 text-center text-muted-foreground">
        <Wallet className="mx-auto mb-2 h-8 w-8" />
        {tm("notAllowed")}
      </div>
    );
  }

  /** The account last used on this device, when the message named none. */
  const withAccount = (d: MoneyDraft): MoneyDraft => {
    if (d.accountId || d.kind === "stage") return d;
    const active = s.accounts.filter((a) => a.active);
    const last = acctKey ? localStorage.getItem(acctKey) : null;
    const id = active.find((a) => a.id === last)?.id ?? (active.length === 1 ? active[0].id : null);
    return { ...d, accountId: id };
  };

  const answer = (p: Parsed, viaAi = false): Msg => {
    if (p.type === "position") return { id: newId(), from: "bot", text: "", pos: position(s, p.sections) };
    if (p.type === "draft") return { id: newId(), from: "bot", text: `${tm("readyCard")}${viaAi ? ` ${tm("aiUsed")}` : ""}`, card: { draft: withAccount(p.draft), status: "open", ai: viaAi } };
    return { id: newId(), from: "bot", text: ai ? tm("notUnderstood") : `${tm("notUnderstood")}\n${tm("aiOffNote")}`, error: true };
  };

  const send = async (recorded?: Voice, typed?: string) => {
    const body = (typed ?? text).trim();
    if ((!body && !recorded) || busy) return;
    const voiceId = newId();
    const voiceLabel = recorded ? `${QUOTE_T[lang].voiceMsg} (${fmtSeconds(recorded.seconds)})` : "";
    setMsgs((m) => [
      ...m,
      ...(recorded ? [{ id: voiceId, from: "me" as const, text: voiceLabel }] : []),
      ...(body ? [{ id: newId(), from: "me" as const, text: body }] : []),
    ]);
    if (typed === undefined) {
      setText("");
      if (inputRef.current) inputRef.current.style.height = "";
    }
    scrollDown();

    // Typed: understood here first, free. Only what is not understood goes to the AI.
    if (!recorded) {
      const local = parseMoney(body, s);
      // No amount at all (a greeting, a question we don't know): not worth an AI call.
      if (local.type !== "unknown" || !ai || !(local.amount > 0)) {
        setMsgs((m) => [...m, answer(local)]);
        scrollDown();
        return;
      }
    }
    setBusy(true);
    const res = await readMoney({
      text: body,
      audio: recorded ? { data: recorded.data, mimeType: recorded.mimeType } : undefined,
      categories: s.expenseCategories,
    });
    setBusy(false);
    if ("error" in res) {
      if (res.error === "network" && !recorded && typed === undefined) setText((cur) => cur || body);
      setMsgs((m) => [...m, { id: newId(), from: "bot", text: QUOTE_T[lang][AI_ERR[res.error] ?? "aiErrFailed"], error: true }]);
      scrollDown();
      return;
    }
    if (recorded && res.heard) setMsgs((m) => m.map((x) => (x.id === voiceId ? { ...x, text: `${voiceLabel}\n«${res.heard}»` } : x)));
    // A voice note is read like typed text first (the names and amounts as heard).
    const said = [body, res.heard].filter(Boolean).join(" ");
    const local = recorded ? parseMoney(said, s) : ({ type: "unknown", amount: 0 } as Parsed);
    setMsgs((m) => [...m, answer(local.type !== "unknown" ? local : fromAi(res, said, s), true)]);
    scrollDown();
  };

  const setCard = (id: string, f: (c: Card) => Card) =>
    setMsgs((m) => m.map((x) => (x.id === id && x.card ? { ...x, card: f(x.card) } : x)));

  const commit = async (id: string, d: MoneyDraft) => {
    const st = getState();
    const name = (list: { id: string; name: string }[], x: string | null) => list.find((y) => y.id === x)?.name ?? "";
    let result = "";
    switch (d.kind) {
      case "expense":
        await addExpense({ date: d.date, category: d.category, amount: d.amount, description: d.note, accountId: d.accountId, orderId: d.orderId });
        result = fill(tm("r_expense"), { amount: fmtMoney(d.amount), category: d.category });
        break;
      case "supplier": {
        for (const part of allocate(st, d.supplierId!, d.amount).parts) {
          await addSupplierPayment({ purchaseId: part.purchaseId, amount: part.amount, date: d.date, note: d.note, accountId: d.accountId });
        }
        const left = openPurchases(getState(), d.supplierId!).reduce((a, p) => a + p.total - p.paid, 0);
        result = fill(tm("r_supplier"), { amount: fmtMoney(d.amount), name: name(st.suppliers, d.supplierId), left: fmtMoney(left) });
        break;
      }
      case "collect": {
        await addPayment({ orderId: d.orderId!, amount: d.amount, date: d.date, note: d.note, accountId: d.accountId });
        const o = getState().orders.find((x) => x.id === d.orderId);
        result = fill(tm("r_collect"), { amount: fmtMoney(d.amount), name: name(st.customers, d.customerId), left: fmtMoney(o ? o.total - o.paid : 0) });
        break;
      }
      case "advance":
        await addAdvance({
          date: d.date,
          employeeId: d.employeeId!,
          amount: d.amount,
          reason: d.note,
          repayMethod: "salary",
          installment: advanceInstallment(d),
          startMonth: nextMonth(),
          accountId: d.accountId,
          isOpening: false,
        });
        result = fill(tm("r_advance"), { amount: fmtMoney(d.amount), name: name(st.employees, d.employeeId), installment: fmtMoney(advanceInstallment(d)) });
        break;
      case "stage": {
        const o = st.orders.find((x) => x.id === d.orderId);
        await advanceOrder(d.orderId!, d.stage);
        result = fill(tm("r_stage"), { order: o ? orderLabel(st, o) : "", stage: tm(`st_${d.stage}`) });
        break;
      }
    }
    if (d.accountId && acctKey) localStorage.setItem(acctKey, d.accountId);
    setCard(id, (c) => ({ ...c, status: "done", draft: d }));
    setMsgs((m) => [...m, { id: newId(), from: "bot", text: `✓ ${result}` }]);
    scrollDown();
  };

  const reset = async () => {
    if (msgs.length && !(await confirmDialog(tm("confirmNew")))) return;
    setMsgs([]);
    setText("");
  };

  const botRow = (k: string, kind: string, content: ReactNode, error = false, wide = false) => (
    <div key={k} className="flex items-end justify-start gap-2">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Wallet className="h-4 w-4" />
      </span>
      <div
        data-bot-msg={kind}
        dir="auto"
        className={`${wide ? "w-full max-w-[92%] sm:max-w-md" : "max-w-[80%]"} whitespace-pre-wrap rounded-2xl rounded-es-sm px-3 py-2 text-sm shadow-sm ${
          error ? "border border-destructive/30 bg-red-50 text-destructive dark:bg-red-950/40" : "border border-border bg-card"
        }`}
      >
        {content}
      </div>
    </div>
  );

  const bubble = (m: Msg) => {
    if (m.from === "me")
      return (
        <div key={m.id} className="flex justify-end">
          <div data-bot-msg="me" dir="auto" className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-ee-sm bg-primary px-3 py-2 text-sm text-primary-foreground shadow-sm">
            {m.text}
          </div>
        </div>
      );
    if (m.pos) return botRow(m.id, "position", <PositionCard p={m.pos} tm={tm} />, false, true);
    if (m.card)
      return botRow(
        m.id,
        "card",
        <>
          {m.text && <p className="mb-2 text-muted-foreground">{m.text}</p>}
          <DraftCard
            card={m.card}
            s={s}
            tm={tm}
            onChange={(d) => setCard(m.id, (c) => ({ ...c, draft: d }))}
            onCancel={() => setCard(m.id, (c) => ({ ...c, status: "cancelled" }))}
            onConfirm={(d) => commit(m.id, d)}
          />
        </>,
        false,
        true,
      );
    return botRow(m.id, "bot", m.text, m.error);
  };

  return (
    <div className="mx-auto flex h-[calc(100dvh-104px)] max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:h-[calc(100dvh-128px)]">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Wallet className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold leading-tight">{tm("title")}</h1>
            <p className="truncate text-xs text-muted-foreground">{tm("subtitle")}</p>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={() => void reset()} disabled={busy}>
          <RotateCcw className="h-4 w-4 me-1" /> {tm("newChat")}
        </Button>
      </div>

      <div data-bot-scroll className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-muted/50 px-3 py-4">
        {botRow("welcome", "welcome", tm("welcome"))}
        {msgs.map(bubble)}
        {busy &&
          botRow(
            "busy",
            "busy",
            <span className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> {tm("thinking")}
            </span>,
          )}
        <div ref={endRef} />
      </div>

      <div className="shrink-0 border-t border-border bg-card px-3 py-2">
        <div className="mb-2 flex gap-2 overflow-x-auto">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 rounded-full"
            data-quick="position"
            disabled={busy}
            onClick={() => void send(undefined, tm("position"))}
          >
            <Landmark className="h-4 w-4 me-1" /> {tm("position")}
          </Button>
        </div>
        <div className="flex items-end gap-2">
          {ai && <VoiceButton onVoice={(v) => void send(v)} disabled={busy} className="h-11 min-w-11 shrink-0 rounded-full px-3" />}
          <textarea
            data-bot-input
            ref={inputRef}
            dir="auto"
            rows={1}
            value={text}
            placeholder={tm("placeholder")}
            onChange={(e) => {
              setText(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
                e.preventDefault();
                void send();
              }
            }}
            className="min-h-11 flex-1 resize-none rounded-2xl border border-input bg-background px-4 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-ring sm:text-sm"
          />
          <Button
            type="button"
            size="icon"
            className="h-11 w-11 shrink-0 rounded-full"
            aria-label={tm("send")}
            onClick={() => void send()}
            disabled={busy || !text.trim()}
          >
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <SendHorizontal className={`h-5 w-5 ${lang === "ar" ? "rotate-180" : ""}`} />}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---------- the confirmation card ----------

const fieldCls = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function DraftCard({
  card,
  s,
  tm,
  onChange,
  onCancel,
  onConfirm,
}: {
  card: Card;
  s: AppState;
  tm: (k: MoneyTKey) => string;
  onChange: (d: MoneyDraft) => void;
  onCancel: () => void;
  onConfirm: (d: MoneyDraft) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const d = card.draft;
  const set = (patch: Partial<MoneyDraft>) => onChange({ ...d, ...patch });
  const problems = useMemo(() => draftProblems(d, s), [d, s]);
  const locked = card.status !== "open" || saving;
  const name = (list: { id: string; name: string }[], id: string | null) => list.find((x) => x.id === id)?.name ?? "—";

  if (card.status !== "open") {
    const who =
      d.kind === "supplier" ? name(s.suppliers, d.supplierId) : d.kind === "advance" ? name(s.employees, d.employeeId) : d.kind === "expense" ? d.category : name(s.customers, d.customerId);
    return (
      <div data-money-card={card.status} className="flex items-center gap-2">
        {card.status === "done" ? <Check className="h-4 w-4 text-emerald-600" /> : <X className="h-4 w-4 text-muted-foreground" />}
        <span className={card.status === "cancelled" ? "text-muted-foreground line-through" : ""}>
          {tm(`k_${d.kind}`)} — {who}
          {d.kind !== "stage" && ` — ${fmtMoney(d.amount)}`}
        </span>
        <span className="ms-auto text-xs text-muted-foreground">{tm(card.status === "done" ? "done" : "cancelled")}</span>
      </div>
    );
  }

  const changeKind = (kind: MoneyKind) => {
    const b = blankDraft(kind, s);
    onChange({ ...b, amount: d.amount, date: d.date, accountId: d.accountId, note: d.note, customerId: d.customerId });
  };
  const pickCustomer = (customerId: string) => {
    const list = d.kind === "collect" ? owingOrders(s, customerId) : d.kind === "stage" ? stageOrders(s, customerId, d.stage) : [];
    set({ customerId, orderId: list[0]?.id ?? null, ambiguous: undefined });
  };
  const ordersFor =
    d.kind === "collect" && d.customerId
      ? owingOrders(s, d.customerId)
      : d.kind === "stage"
        ? stageOrders(s, d.customerId, d.stage)
        : d.kind === "expense"
          ? s.orders.filter((o) => ["approved", "in_production", "ready_for_installation", "installing"].includes(o.status))
          : [];
  const amb = d.ambiguous ?? [];
  const ambList = <T extends { id: string; name: string }>(list: T[]) => (amb.length ? list.filter((x) => amb.includes(x.id)) : list);
  const activeAccounts = s.accounts.filter((a) => a.active);
  const alloc = d.kind === "supplier" && d.supplierId ? allocate(s, d.supplierId, d.amount) : null;
  const owed = d.kind === "supplier" && d.supplierId ? openPurchases(s, d.supplierId).reduce((a, p) => a + p.total - p.paid, 0) : 0;
  const order = s.orders.find((o) => o.id === d.orderId);

  const confirm = async () => {
    if (problems.length) return;
    setSaving(true);
    try {
      await onConfirm(d);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-money-card="open" data-kind={d.kind} className="space-y-2.5 whitespace-normal">
      <Field label={tm("kind")}>
        <select data-f="kind" className={fieldCls} value={d.kind} disabled={locked} onChange={(e) => changeKind(e.target.value as MoneyKind)}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {tm(`k_${k}`)}
            </option>
          ))}
        </select>
      </Field>

      {amb.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-400">{tm("ambiguous")}</p>}

      {(d.kind === "collect" || d.kind === "stage") && (
        <Field label={tm("customer")}>
          <CustomerPicker
            customers={amb.length ? s.customers.filter((c) => amb.includes(c.id)) : s.customers}
            value={d.customerId ?? ""}
            onChange={pickCustomer}
            placeholder={tm("choose")}
            searchLabel={tm("customer")}
            emptyLabel="—"
            className="h-9"
          />
        </Field>
      )}

      {d.kind === "stage" && (
        <Field label={tm("stage")}>
          <select
            data-f="stage"
            className={fieldCls}
            value={d.stage}
            disabled={locked}
            onChange={(e) => {
              const stage = e.target.value as MoneyDraft["stage"];
              set({ stage, orderId: stageOrders(s, d.customerId, stage)[0]?.id ?? null });
            }}
          >
            <option value="in_production">{tm("st_in_production")}</option>
            <option value="ready_for_installation">{tm("st_ready_for_installation")}</option>
          </select>
        </Field>
      )}

      {(d.kind === "collect" || d.kind === "stage") && d.customerId && (
        ordersFor.length ? (
          <Field label={tm("order")}>
            <select data-f="order" className={fieldCls} value={d.orderId ?? ""} disabled={locked} onChange={(e) => set({ orderId: e.target.value || null })}>
              {!d.orderId && <option value="">{tm("choose")}</option>}
              {ordersFor.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.number}
                  {d.kind === "collect" ? ` — ${tm("outstanding")} ${fmtMoney(o.total - o.paid)}` : ` — ${fmtDate(o.date)}`}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <p className="text-xs text-amber-700 dark:text-amber-400">{tm(d.kind === "collect" ? "noOwing" : "noStageOrders")}</p>
        )
      )}

      {d.kind === "supplier" && (
        <Field label={tm("supplier")}>
          <select data-f="supplier" className={fieldCls} value={d.supplierId ?? ""} disabled={locked} onChange={(e) => set({ supplierId: e.target.value || null, ambiguous: undefined })}>
            {!d.supplierId && <option value="">{tm("choose")}</option>}
            {ambList(s.suppliers).map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Field>
      )}

      {d.kind === "advance" && (
        <Field label={tm("employee")}>
          <select data-f="employee" className={fieldCls} value={d.employeeId ?? ""} disabled={locked} onChange={(e) => set({ employeeId: e.target.value || null, ambiguous: undefined })}>
            {!d.employeeId && <option value="">{tm("choose")}</option>}
            {ambList(s.employees.filter((x) => x.active)).map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Field>
      )}

      {d.kind === "expense" && (
        <div className="grid grid-cols-2 gap-2">
          <Field label={tm("category")}>
            <select data-f="category" className={fieldCls} value={d.category} disabled={locked} onChange={(e) => set({ category: e.target.value })}>
              {s.expenseCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Field>
          <Field label={tm("job")}>
            <select data-f="job" className={fieldCls} value={d.orderId ?? ""} disabled={locked} onChange={(e) => set({ orderId: e.target.value || null })}>
              <option value="">{tm("noJob")}</option>
              {ordersFor.map((o) => (
                <option key={o.id} value={o.id}>
                  {orderLabel(s, o)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}

      {d.kind !== "stage" && (
        <div className="grid grid-cols-2 gap-2">
          <Field label={tm("amount")}>
            <input
              data-f="amount"
              type="text"
              inputMode="decimal"
              dir="ltr"
              className={fieldCls}
              value={d.amount ? String(d.amount) : ""}
              disabled={locked}
              onChange={(e) => set({ amount: Number(latinDigits(e.target.value).replace(/[^\d.]/g, "")) || 0 })}
            />
          </Field>
          <Field label={tm("date")}>
            <input data-f="date" type="date" className={fieldCls} value={d.date} disabled={locked} onChange={(e) => set({ date: e.target.value })} />
          </Field>
        </div>
      )}

      {d.kind === "advance" && (
        <div className="grid grid-cols-2 gap-2">
          <Field label={tm("months")}>
            <input
              data-f="months"
              type="number"
              min={1}
              className={fieldCls}
              value={d.months || ""}
              disabled={locked}
              onChange={(e) => set({ months: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
            />
          </Field>
          <Field label={tm("installment")}>
            <div className="flex h-9 items-center text-sm font-semibold">
              {fmtMoney(advanceInstallment(d))} <span className="ms-1 text-xs font-normal text-muted-foreground">({tm("startMonth")} {nextMonth()})</span>
            </div>
          </Field>
        </div>
      )}

      {d.kind === "collect" && order && (
        <p className="text-xs text-muted-foreground">
          {tm("outstanding")}: {fmtMoney(order.total - order.paid)}
        </p>
      )}

      {alloc && alloc.parts.length > 0 && (
        <div className="rounded-md bg-muted/60 p-2 text-xs">
          <div className="mb-1 text-muted-foreground">
            {tm("supplierOwed")}: {fmtMoney(owed)}. {tm("allocation")}
          </div>
          {alloc.parts.map((p) => (
            <div key={p.purchaseId} className="flex justify-between">
              <span>{fill(tm("invoice"), { date: fmtDate(p.date) })}</span>
              <span dir="ltr">{fmtMoney(p.amount)}</span>
            </div>
          ))}
        </div>
      )}

      {d.kind !== "stage" && (
        <Field label={tm("account")}>
          <select data-f="account" className={fieldCls} value={d.accountId ?? ""} disabled={locked} onChange={(e) => set({ accountId: e.target.value || null })}>
            {!d.accountId && <option value="">{tm("choose")}</option>}
            {activeAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
      )}

      {d.kind !== "stage" && (
        <Field label={tm("note")}>
          <input data-f="note" className={fieldCls} dir="auto" value={d.note} disabled={locked} onChange={(e) => set({ note: e.target.value })} />
        </Field>
      )}

      {problems.length > 0 && (
        <ul data-problems className="space-y-0.5 text-xs text-amber-700 dark:text-amber-400">
          {problems.map((p) => (
            <li key={p}>• {tm(`p_${p}`)}</li>
          ))}
        </ul>
      )}

      <div className="flex justify-end gap-2 pt-1">
        <Button variant="outline" size="sm" onClick={onCancel} disabled={locked}>
          {tm("cancel")}
        </Button>
        <Button size="sm" data-confirm onClick={() => void confirm()} disabled={locked || problems.length > 0}>
          {saving ? <Loader2 className="h-4 w-4 me-1 animate-spin" /> : <Check className="h-4 w-4 me-1" />}
          {saving ? tm("saving") : tm("confirm")}
        </Button>
      </div>
    </div>
  );
}

// ---------- the financial position ----------

function PositionCard({ p, tm }: { p: Position; tm: (k: MoneyTKey) => string }) {
  const show = (x: Section) => p.sections.includes(x);
  const all = p.sections.length === 4;
  const row = (label: string, value: number, strong = false, key?: string) => (
    <div data-pos={key} className={`flex items-baseline justify-between gap-3 ${strong ? "font-bold" : ""}`}>
      <span>{label}</span>
      <span dir="ltr" className="whitespace-nowrap">
        {fmtMoney(value)}
      </span>
    </div>
  );
  const list = (items: { name: string; amount: number }[]) => (
    <div className="mt-1 space-y-0.5 ps-3 text-xs text-muted-foreground">
      {items.map((x, i) => (
        <div key={i} className="flex justify-between gap-3">
          <span className="truncate">{x.name}</span>
          <span dir="ltr">{fmtMoney(x.amount)}</span>
        </div>
      ))}
    </div>
  );
  return (
    <div className="space-y-3 whitespace-normal">
      <div className="font-semibold">{tm("posTitle")}</div>
      {show("cash") && (
        <div>
          {row(tm("cash"), p.cash, true, "cash")}
          {list(p.accounts.map((a) => ({ name: a.name, amount: a.balance })))}
        </div>
      )}
      {show("recv") && (
        <div>
          {row(`${tm("recv")} · ${fill(tm("customersN"), { n: p.recvCount })}`, p.recv, true, "recv")}
          {list(p.recvTop)}
        </div>
      )}
      {show("pay") && (
        <div>
          {row(`${tm("pay")} · ${fill(tm("suppliersN"), { n: p.payCount })}`, p.pay, true, "pay")}
          {list(p.payTop)}
        </div>
      )}
      {show("adv") && row(tm("adv"), p.advances, false, "adv")}
      {all && row(tm("unpaidSalaries"), p.unpaidSalaries, false, "sal")}
      {all && <div className="border-t border-border pt-2">{row(tm("net"), p.cash + p.recv - p.pay - p.unpaidSalaries, true, "net")}</div>}
      {p.pendingRequests > 0 && <p className="text-xs text-amber-700 dark:text-amber-400">{fill(tm("pendingReq"), { n: p.pendingRequests })}</p>}
      <p className="text-[11px] text-muted-foreground">
        {tm("localNote")} {fmtDate(p.at.slice(0, 10))}
      </p>
    </div>
  );
}
