import { useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowRight, Lock } from "lucide-react";
import { DocumentSetDetail } from "@/components/OrderBook";
import { QuotationEditor } from "@/components/QuotationBuilder";
import { QuotationLog } from "@/components/QuotationLog";
import { StatusBadge } from "@/components/StatusBadge";
import { DrawingsSheet, canEditDrawings } from "@/components/DrawingsSheet";
import { WindowThumb } from "@/components/WindowShapeDialog";
import { PageHeader } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { fmtDate, fmtMoney } from "@/lib/format";
import { useLang, useT } from "@/lib/i18n";
import { EXTRA_KEY, QUOTE_T, type QuoteTKey } from "@/lib/i18n-quote";
import { fmtArea, hasQuoteItems, lineArea, lineTotal, looseText, quoteInMm, quoteTotals } from "@/lib/quote";
import { optionNames, unpackOptions } from "@/lib/quote-options";
import { useStore } from "@/lib/store";
import type { Order } from "@/lib/types";

/**
 * A quotation's own page ("عرض" on the list). While it is a quotation built in
 * the app it is the editor; once it is an order, rejected, or a file, it is
 * view only. Under it: its steps and money, then its log.
 */
export function QuotationPage({ id }: { id: string }) {
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const navigate = useNavigate();
  const router = useRouter();
  const order = useStore((s) => s.orders.find((o) => o.id === id) ?? null);
  const close = () => void navigate({ to: "/quotations" });
  // Opened from the orders list (its lines, read only): back returns there.
  const back = () => (typeof window !== "undefined" && window.history.length > 1 ? router.history.back() : close());

  // Not loaded yet (or gone): the editor shows "loading" with a way back.
  if (!order) return <QuotationEditor key={id} orderId={id} />;
  const editable = order.status === "quotation" && !!order.quote;
  return (
    <div className="space-y-6" data-quote-page>
      {editable ? <QuotationEditor key={id} orderId={id} /> : <QuoteView order={order} onBack={back} />}
      <section className="space-y-2">
        <h2 className="font-semibold">{tq("quotePanel")}</h2>
        <DocumentSetDetail id={id} onClose={close} inline />
      </section>
      <QuotationLog order={order} />
    </div>
  );
}

/** The quotation as it was confirmed (or rejected, or uploaded as a file): nothing on it changes here. */
function QuoteView({ order, onBack }: { order: Order; onBack: () => void }) {
  const t = useT();
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const { profile } = useAuth();
  const customer = useStore((s) => s.customers.find((c) => c.id === order.customerId));
  const [drawingsOpen, setDrawingsOpen] = useState(false);
  const main = order.quote && hasQuoteItems(order.quote) ? quoteInMm(order.quote) : null;
  // The options the customer did not take stay on record, to look at only.
  const options = main?.options?.length ? unpackOptions(main) : null;
  const names = options ? optionNames(options.items, tq("mix")) : {};
  const [shown, setShown] = useState<string | null>(null);
  const quote = options?.items.find((x) => x.id === shown)?.quote ?? main;
  const totals = quote ? quoteTotals(quote) : null;
  const note = order.status === "rejected" ? tq("quoteRejectedView") : !quote ? tq("quoteFileView") : tq("quoteNowOrder");

  return (
    <div data-quote-view>
      <PageHeader
        title={`${tq("quoteViewTitle")} · ${order.number}`}
        action={
          <Button variant="outline" onClick={onBack}>
            <ArrowRight className={`h-4 w-4 me-1 ${lang === "ar" ? "" : "rotate-180"}`} /> {t("back")}
          </Button>
        }
      />
      <div className="card-surface space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <StatusBadge status={order.status} />
          <span className="font-medium">{customer?.name ?? "—"}</span>
          <span className="text-muted-foreground">· {fmtDate(order.date)}</span>
        </div>
        <p className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900" data-quote-locked>
          <Lock className="h-4 w-4 shrink-0" /> {note}
        </p>
        {options && (
          <div className="flex flex-wrap gap-2" data-view-options>
            {options.items.map((x) => {
              const on = x.id === (shown ?? options.mainId);
              return (
                <button
                  key={x.id}
                  type="button"
                  data-view-option={x.id}
                  aria-pressed={on}
                  onClick={() => setShown(x.id)}
                  className={`rounded-lg border px-3 py-1.5 text-start text-sm ${on ? "border-primary bg-primary/10 font-semibold" : "border-border hover:bg-muted"}`}
                >
                  {names[x.id]} <span className="tabular-nums text-muted-foreground">{fmtMoney(quoteTotals(x.quote).grandTotal)}</span>
                  {order.status !== "rejected" && x.id !== options.mainId && (
                    <span className="block text-xs font-normal text-muted-foreground">{tq("optionNotChosen")}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}
        {quote && totals && (
          <>
            {quote.lines.length > 0 && <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th className="p-2 text-start">{t("poz")}</th>
                    <th className="p-2" />
                    <th className="p-2 text-start">{t("location")}</th>
                    <th className="p-2 text-start">{t("windowType")}</th>
                    <th className="p-2 text-start">mm</th>
                    <th className="p-2 text-start">{t("count")}</th>
                    <th className="p-2 text-start">m²</th>
                    <th className="p-2 text-start">{t("price")}</th>
                    <th className="p-2 text-start">{t("total")}</th>
                  </tr>
                </thead>
                <tbody>
                  {quote.lines.map((l) => (
                    <tr key={l.poz} className="border-b last:border-0" data-quote-line>
                      <td className="p-2 tabular-nums">{l.poz}</td>
                      <td className="p-1">
                        <WindowThumb line={l} size={28} onClick={() => setDrawingsOpen(true)} />
                      </td>
                      <td className="p-2">{l.location || "—"}</td>
                      <td className="p-2">{l.type}</td>
                      <td className="p-2 tabular-nums" dir="ltr">{l.width}×{l.height}</td>
                      <td className="p-2 tabular-nums">{l.count}</td>
                      <td className="p-2 tabular-nums">{fmtArea(lineArea(l))}</td>
                      <td className="p-2 tabular-nums">{fmtMoney(l.price)}</td>
                      <td className="p-2 tabular-nums font-medium">{fmtMoney(lineTotal(l))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>}
            <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 text-sm">
              <span>{totals.count} {t("itemsShort")} · {fmtArea(totals.area)} m²</span>
              {totals.extras.map((x) => (
                <span key={x.item !== undefined ? `item-${x.item}` : `${x.kind}-${x.unitPrice}`} data-quote-extra={x.kind}>
                  {tq(EXTRA_KEY[x.kind])}
                  {x.loose && ` ${[x.loose.location, looseText(tq("looseSize"), x.loose)].filter(Boolean).join(" — ")}`} ({x.unit === "m2" ? fmtArea(x.qty) : x.qty} {tq(x.unit === "m2" ? "unitM2" : "unitPiece")}): {fmtMoney(x.total)}
                </span>
              ))}
              {totals.discount > 0 && <span>{t("discount")}: {fmtMoney(totals.discount)}</span>}
              {(quote.transport || 0) > 0 && <span>{t("transportInstall")}: {fmtMoney(quote.transport)}</span>}
              <span className="font-bold">{t("total")}: {fmtMoney(totals.grandTotal)}</span>
            </div>
          </>
        )}
        {order.notes && <p className="text-sm text-muted-foreground">{order.notes}</p>}
      </div>
      {drawingsOpen && (
        <DrawingsSheet order={order} open onClose={() => setDrawingsOpen(false)} canEdit={canEditDrawings(order, profile?.role)} />
      )}
    </div>
  );
}
