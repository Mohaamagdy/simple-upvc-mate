import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { fetchOrderLog } from "@/lib/db";
import { fmtDate, fmtMoney } from "@/lib/format";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { QUOTE_T, type QuoteTKey } from "@/lib/i18n-quote";
import { quoteInMm, quoteTotals } from "@/lib/quote";
import { FIRST_OPTION, optionNames, unpackOptions } from "@/lib/quote-options";
import { useStore } from "@/lib/store";
import type { Order, OrderLogEntry, Quote, QuoteLine } from "@/lib/types";

const ROLE: Record<string, { ar: string; en: string }> = {
  partner: { ar: "الشريك", en: "Partner" },
  accountant: { ar: "المحاسب", en: "Accountant" },
  technician: { ar: "الفني", en: "Technician" },
  sales: { ar: "المبيعات", en: "Sales" },
};

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));
const num = (v: unknown) => Number(v) || 0;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const asQuote = (v: unknown): Quote | null =>
  v && typeof v === "object" && Array.isArray((v as Quote).lines) ? quoteInMm(v as Quote) : null;

/**
 * What one change did, in words: read from the order row before and after
 * (audit_log via order_log, 0062). Anything it cannot name is "changed the quotation".
 */
function describe(
  e: OrderLogEntry,
  tq: (k: QuoteTKey) => string,
  t: (k: TKey) => string,
  customerName: (id: unknown) => string,
): string[] {
  const fill = (k: QuoteTKey, v: Record<string, string | number> = {}) =>
    Object.entries(v).reduce((s, [key, val]) => s.split(`{${key}}`).join(String(val)), tq(k));
  if (e.action === "insert") return [tq("logCreated")];
  if (e.action === "delete") return [tq("logDeleted")];
  const o: Row = e.oldRow ?? {};
  const n: Row = e.newRow ?? {};
  const out: string[] = [];
  if (o.status !== n.status) out.push(fill("logStatus", { a: t(str(o.status) as TKey), b: t(str(n.status) as TKey) }));
  if (!o.drawings_confirmed_at && n.drawings_confirmed_at) out.push(tq("logDrawingsConfirmed"));
  if (o.drawings_confirmed_at && !n.drawings_confirmed_at)
    // Same quotation: a partner reopened them (0068); otherwise a size or type changed.
    out.push(same(o.quote, n.quote) ? tq("logDrawingsReopened") : tq("logDrawingsUnconfirmed"));
  if (o.customer_id !== n.customer_id) out.push(fill("logCustomer", { a: customerName(o.customer_id), b: customerName(n.customer_id) }));
  if (num(o.total) !== num(n.total)) out.push(fill("logTotal", { a: fmtMoney(num(o.total)), b: fmtMoney(num(n.total)) }));
  if (o.date !== n.date) out.push(fill("logDate", { a: o.date ? fmtDate(String(o.date)) : "—", b: n.date ? fmtDate(String(n.date)) : "—" }));
  if (o.expected_date !== n.expected_date)
    out.push(fill("logExpected", { a: o.expected_date ? fmtDate(String(o.expected_date)) : "—", b: n.expected_date ? fmtDate(String(n.expected_date)) : "—" }));
  if (str(o.notes) !== str(n.notes)) out.push(tq("logNotes"));
  if (n.rejection_reason && o.rejection_reason !== n.rejection_reason) out.push(fill("logReason", { a: str(n.rejection_reason) }));

  let qa = asQuote(o.quote);
  let qb = asQuote(n.quote);
  if (qa?.lines.length && qb?.lines.length && (qa.options || qb.options)) {
    // Options of one job: say what happened to each, then compare the main one with itself before.
    const a = unpackOptions(qa);
    const b = unpackOptions(qb);
    const na = optionNames(a.items, tq("mix"));
    const nb = optionNames(b.items, tq("mix"));
    for (const x of b.items) if (!na[x.id]) out.push(fill("logOptionAdded", { a: nb[x.id] }));
    for (const x of a.items) if (!nb[x.id]) out.push(fill("logOptionRemoved", { a: na[x.id] }));
    if ((qa.optionId ?? FIRST_OPTION) !== (qb.optionId ?? FIRST_OPTION)) out.push(fill("logOptionMain", { a: nb[b.mainId] }));
    // A line's key says nothing to a reader (a quotation gets them with its first copy).
    const bare = (q: Quote) => ({ ...q, lines: q.lines.map((l) => ({ ...l, key: undefined })) });
    for (const x of b.items) {
      const was = a.items.find((y) => y.id === x.id)?.quote;
      if (!was || x.id === b.mainId || same(bare(was), bare(x.quote))) continue;
      const [ta, tb] = [quoteTotals(was).grandTotal, quoteTotals(x.quote).grandTotal];
      out.push(ta !== tb ? fill("logOptionTotal", { n: nb[x.id], a: fmtMoney(ta), b: fmtMoney(tb) }) : fill("logOptionChanged", { a: nb[x.id] }));
    }
    const main = b.items.find((x) => x.id === b.mainId)!.quote;
    qb = bare(main);
    qa = bare(a.items.find((x) => x.id === b.mainId)?.quote ?? main);
  }
  if (!same(qa, qb)) {
    const before = qa?.lines ?? [];
    const after = qb?.lines ?? [];
    const byPoz = (ls: QuoteLine[]) => new Map(ls.map((l) => [l.poz, l]));
    const ma = byPoz(before);
    const mb = byPoz(after);
    const size = (l: QuoteLine) => `${num(l.width)}×${num(l.height)}`;
    for (const l of after) if (!ma.has(l.poz)) out.push(fill("logLineAdded", { n: l.poz }));
    for (const l of before) if (!mb.has(l.poz)) out.push(fill("logLineRemoved", { n: l.poz }));
    for (const b of after) {
      const a = ma.get(b.poz);
      if (!a || same(a, b)) continue;
      const known = new Set(["width", "height", "type", "count", "price", "location", "shape"]);
      if (size(a) !== size(b)) out.push(fill("logLineSize", { n: b.poz, a: size(a), b: size(b) }));
      if (a.type !== b.type) out.push(fill("logLineType", { n: b.poz, a: str(a.type), b: str(b.type) }));
      if (num(a.count) !== num(b.count)) out.push(fill("logLineCount", { n: b.poz, a: num(a.count), b: num(b.count) }));
      if (num(a.price) !== num(b.price)) out.push(fill("logLinePrice", { n: b.poz, a: fmtMoney(num(a.price)), b: fmtMoney(num(b.price)) }));
      if (str(a.location) !== str(b.location)) out.push(fill("logLineLocation", { n: b.poz, a: str(a.location), b: str(b.location) }));
      if (!same(a.shape, b.shape)) out.push(fill("logLineShape", { n: b.poz }));
      // areaFactor 1 = no factor: written when an older quotation is saved again.
      const rest = (l: QuoteLine) => Object.fromEntries(Object.entries(l).filter(([k, v]) => !known.has(k) && !(k === "areaFactor" && v === 1)).sort());
      if (!same(rest(a), rest(b))) out.push(fill("logLineOther", { n: b.poz }));
    }
    const disc = (q: Quote | null) =>
      q && num(q.discount) > 0 ? (q.discountType === "amount" ? fmtMoney(num(q.discount)) : `${num(q.discount)}%`) : "0";
    if (disc(qa) !== disc(qb)) out.push(fill("logDiscount", { a: disc(qa), b: disc(qb) }));
    if (num(qa?.transport) !== num(qb?.transport)) out.push(fill("logTransport", { a: fmtMoney(num(qa?.transport)), b: fmtMoney(num(qb?.transport)) }));
    const head = (q: Quote | null) => (q ? { ...q, lines: undefined, discount: undefined, discountType: undefined, transport: undefined } : null);
    if (qa && qb && !same(head(qa), head(qb))) out.push(tq("logQuoteOther"));
  }
  return out.length ? out : [tq("logOther")];
}

/** The quotation's history at the bottom of its page: who did what, and when. Everyone who can open it sees it. */
export function QuotationLog({ order }: { order: Order }) {
  const t = useT();
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const customers = useStore((s) => s.customers);
  const [rows, setRows] = useState<OrderLogEntry[] | null>(null);
  const [error, setError] = useState("");

  // Again after every change to the order (the store hands a new object after a save).
  useEffect(() => {
    let live = true;
    fetchOrderLog(order.id)
      .then((r) => live && (setRows([...r].reverse()), setError("")))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [order]);

  const customerName = (id: unknown) => customers.find((c) => c.id === id)?.name ?? "—";
  const time = (at: string) =>
    new Date(at).toLocaleTimeString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { hour: "2-digit", minute: "2-digit" });

  return (
    <section data-quote-log className="card-surface p-4">
      <h2 className="flex items-center gap-2 font-semibold">
        <History className="h-4 w-4" /> {tq("logTitle")}
      </h2>
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
      {!rows && !error ? (
        <p className="mt-3 text-sm text-muted-foreground">{tq("logLoading")}…</p>
      ) : rows && rows.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{tq("logEmpty")}</p>
      ) : (
        <ol className="mt-3 space-y-3 border-s ps-4">
          {(rows ?? []).map((r) => (
            <li key={r.id} data-log-entry className="relative">
              <span className="absolute -start-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-primary" />
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-medium">
                  {r.actorName ?? (r.newRow?.drawings_confirmed_via === "customer" && !r.oldRow?.drawings_confirmed_at ? `${tq("logByCustomer")}${r.newRow?.drawings_customer_name ? ` · ${String(r.newRow.drawings_customer_name)}` : ""}` : tq("logSystem"))}
                </span>
                {r.actorRole && ROLE[r.actorRole] && <span className="text-xs text-muted-foreground">{ROLE[r.actorRole][lang]}</span>}
                <span className="text-xs text-muted-foreground">
                  {fmtDate(r.at)} {time(r.at)}
                </span>
              </div>
              <ul className="mt-0.5 space-y-0.5 text-sm text-muted-foreground">
                {describe(r, tq, t, customerName).map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
