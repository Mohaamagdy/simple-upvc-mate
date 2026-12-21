import type { PaymentLogRaw } from "./db";
import { fmtDate, fmtMoney } from "./format";
import type { TKey } from "./i18n";

/** One line of a payment's log: what happened, who did it (null = the system) and when. */
export type PaymentLogEvent = { key: string; at: string; by: string | null; text: string };

/** Postgres and PostgREST spell times differently ("2026-12-20 20:23:58+02" / ISO); both sort by the instant. */
const when = (at: string) => {
  if (!at) return 0;
  const iso = at.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
};

const fill = (s: string, v: Record<string, string>) =>
  s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");

/**
 * A payment's log in words, oldest first. Built from the rows any money user
 * reads (recorded, confirmed, deductions, files); when `raw.audit` has rows
 * (partners) it adds edits to the payment and deductions or files taken off.
 */
export function buildPaymentLog(
  raw: PaymentLogRaw,
  kind: "in" | "out",
  ctx: {
    t: (k: TKey) => string;
    /** The payment's amount now. */
    amount: number;
    /** Job / bill name from its id. */
    ref: (id: unknown) => string;
    accountName: (id: string | null) => string;
  },
): PaymentLogEvent[] {
  const { t, ref } = ctx;
  const out: PaymentLogEvent[] = [];
  const seen = new Set<string>();
  const payTable = kind === "in" ? "payments" : "supplier_payments";
  const allocTable = kind === "in" ? "payment_allocations" : "supplier_payment_allocations";
  const targetCol = kind === "in" ? "order_id" : "purchase_id";

  // The amount it was recorded with: the first edit's "before", else today's.
  const firstAmountEdit = raw.audit.find(
    (e) =>
      e.table_name === payTable &&
      String(e.action).toUpperCase() === "UPDATE" &&
      Number(e.old_row?.amount) !== Number(e.new_row?.amount),
  );
  const recordedAmount = firstAmountEdit ? Number(firstAmountEdit.old_row?.amount) : ctx.amount;

  if (raw.row?.created_at) {
    out.push({
      key: "created",
      at: raw.row.created_at,
      by: raw.row.created_by,
      text: fill(t("pvRecorded"), { amount: fmtMoney(recordedAmount) }),
    });
  }
  if (raw.row?.reviewed_at && raw.row.status && raw.row.status !== "pending") {
    out.push({
      key: "reviewed",
      at: raw.row.reviewed_at,
      by: raw.row.reviewed_by ?? null,
      text: raw.row.status === "rejected" ? t("pvRejected") : t("pvConfirmed"),
    });
  }
  for (const a of raw.allocations) {
    seen.add(`alloc:${a.id}`);
    out.push({
      key: `alloc:${a.id}`,
      at: a.created_at ?? a.date,
      by: a.created_by,
      text: fill(t("pvApplied"), { amount: fmtMoney(a.amount), ref: ref(a.target) }),
    });
  }
  for (const f of raw.files) {
    seen.add(`file:${f.id}`);
    out.push({
      key: `file:${f.id}`,
      at: f.uploaded_at ?? "",
      by: f.uploaded_by,
      text: fill(t("pvFileAdded"), { name: f.name }),
    });
  }

  const fields: [string, TKey][] = [
    ["amount", "amount"],
    ["date", "date"],
    ["note", "notes"],
    ["account_id", kind === "in" ? "receivedIn" : "paidFrom"],
    [targetCol, kind === "in" ? "order" : "pvBill"],
  ];
  const show = (col: string, v: unknown) => {
    if (v === null || v === undefined || v === "") return "—";
    if (col === "amount") return fmtMoney(Number(v));
    if (col === "date") return fmtDate(String(v));
    if (col === "account_id") return ctx.accountName(String(v));
    if (col === targetCol) return ref(v);
    return String(v);
  };

  for (const e of raw.audit) {
    const o = e.old_row ?? {};
    const n = e.new_row ?? {};
    const act = String(e.action).toUpperCase(); // audit_log writes insert / update / delete
    if (e.table_name === payTable) {
      if (act !== "UPDATE") continue; // the recording itself is listed above
      for (const [col, label] of fields) {
        if (JSON.stringify(o[col] ?? null) === JSON.stringify(n[col] ?? null)) continue;
        out.push({
          key: `a${e.id}:${col}`,
          at: e.at,
          by: e.actor,
          text: fill(t("pvEdited"), {
            field: t(label),
            from: show(col, o[col]),
            to: show(col, n[col]),
          }),
        });
      }
    } else if (e.table_name === allocTable) {
      const row = act === "DELETE" ? o : n;
      const target = ref(row[targetCol]);
      if (act === "INSERT") {
        // Listed above from the row itself, unless it was given back since.
        if (seen.has(`alloc:${String(e.row_id)}`)) continue;
        out.push({
          key: `a${e.id}`,
          at: e.at,
          by: e.actor,
          text: fill(t("pvApplied"), { amount: fmtMoney(Number(n.amount)), ref: target }),
        });
      } else if (act === "DELETE") {
        out.push({
          key: `a${e.id}`,
          at: e.at,
          by: e.actor,
          text: fill(t("pvUnapplied"), { amount: fmtMoney(Number(o.amount)), ref: target }),
        });
      } else if (Number(o.amount) !== Number(n.amount)) {
        out.push({
          key: `a${e.id}`,
          at: e.at,
          by: e.actor,
          text: fill(t("pvAllocChanged"), {
            ref: target,
            from: fmtMoney(Number(o.amount)),
            to: fmtMoney(Number(n.amount)),
          }),
        });
      }
    } else if (e.table_name === "payment_attachments") {
      if (act === "INSERT" && !seen.has(`file:${String(e.row_id)}`)) {
        out.push({
          key: `a${e.id}`,
          at: e.at,
          by: e.actor,
          text: fill(t("pvFileAdded"), { name: String(n.name ?? "") }),
        });
      } else if (act === "DELETE") {
        out.push({
          key: `a${e.id}`,
          at: e.at,
          by: e.actor,
          text: fill(t("pvFileRemoved"), { name: String(o.name ?? "") }),
        });
      }
    }
  }
  return out.sort((a, b) => when(a.at) - when(b.at));
}
