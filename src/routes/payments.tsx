import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState, type KeyboardEvent, type SyntheticEvent } from "react";
import { ArrowDownLeft, ArrowUpRight, MessageCircle, Plus, Printer, Trash2 } from "lucide-react";
import { useStore } from "@/lib/store";
import {
  addPayment,
  addSupplierPayment,
  deletePayment,
  deleteSupplierPayment,
} from "@/lib/db";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { printReceipt } from "@/lib/print-docs";
import { printHtml, supplierVoucherHtml } from "@/lib/print-vouchers";
import { shareOf, waLink, type PrintRef } from "@/lib/money-extras";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { isSold } from "@/lib/finance";
import { AccountSelect } from "@/components/AccountSelect";
import { PaymentRequestRow } from "@/components/PaymentRequests";
import { PaymentFilesButton, ProofPicker, attachProof } from "@/components/AttachmentsPanel";
import { PaymentViewDialog, type PaymentViewRef } from "@/components/PaymentView";
import { PendingSupplierPayments } from "@/components/PendingApprovals";
import { PageHeader, StatCard, EmptyState, MobileStats } from "@/components/ui-bits";
import { RowMenu } from "@/components/RowMenu";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";

export const Route = createFileRoute("/payments")({
  component: Payments,
});

/**
 * One place for the accountant to log every movement of money with a customer
 * or a supplier. The same records power the treasury, so nothing is entered
 * twice: a collection here IS money arriving in an account.
 */
function Payments() {
  const t = useT();
  const lang = useLang();
  const s = useStore((x) => x);
  const wa = (ref: PrintRef) => {
    const sh = shareOf(s, ref, lang);
    if (sh) window.open(waLink(sh.phone, sh.text), "_blank", "noopener");
  };
  const [collectOpen, setCollectOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  // Pressing a row opens that payment read-only, with its log and files.
  const [view, setView] = useState<PaymentViewRef | null>(null);
  const rowProps = (ref: PaymentViewRef) => ({
    className: "border-t border-border cursor-pointer hover:bg-muted/40",
    tabIndex: 0,
    title: t("pvOpen"),
    "data-payment-row": ref.id,
    onClick: () => setView(ref),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === "Enter" && e.target === e.currentTarget) setView(ref);
    },
  });
  // The buttons on a row (and the dialogs they open) keep their own job.
  const stop = (e: SyntheticEvent) => e.stopPropagation();

  const customerName = (orderId: string | null, customerId?: string | null) => {
    if (!orderId) {
      // An advance (0072): on the customer, no job yet.
      const c = s.customers.find((x) => x.id === customerId);
      return `${c?.name ?? "—"} · ${t("advancePayment")}`;
    }
    const order = s.orders.find((o) => o.id === orderId);
    if (!order) return "—";
    const c = s.customers.find((x) => x.id === order.customerId);
    return `${c?.name ?? "—"} · ${order.number}`;
  };

  const supplierName = (purchaseId: string | null, supplierId?: string | null) => {
    if (!purchaseId) {
      const name = s.suppliers.find((x) => x.id === supplierId)?.name ?? "—";
      return `${name} · ${t("advancePayment")}`;
    }
    const p = s.purchases.find((x) => x.id === purchaseId);
    if (!p) return "—";
    return s.suppliers.find((x) => x.id === p.supplierId)?.name ?? "—";
  };

  const accountName = (id?: string | null) =>
    id ? (s.accounts.find((a) => a.id === id)?.name ?? "—") : t("noAccount");

  const collections = useMemo(
    () => [...s.payments].sort((a, b) => (a.date < b.date ? 1 : -1)),
    [s.payments],
  );
  const pendingRequests = useMemo(
    () =>
      s.paymentRequests
        .filter((p) => p.status === "pending")
        .sort((a, b) => (a.date < b.date ? -1 : 1)), // oldest waiting first
    [s.paymentRequests],
  );
  const paidOut = useMemo(
    () => [...s.supplierPayments].sort((a, b) => (a.date < b.date ? 1 : -1)),
    [s.supplierPayments],
  );

  const totalIn = collections.reduce((a, p) => a + p.amount, 0);
  const totalOut = paidOut.reduce((a, p) => a + p.amount, 0);

  // Only approved jobs owe us money — a quotation nobody signed does not.
  const owedByCustomers = s.orders
    .filter(isSold)
    .reduce((a, o) => a + Math.max(0, o.total - o.paid), 0);
  const owedToSuppliers = s.purchases.reduce(
    (a, p) => a + Math.max(0, p.total - p.paid),
    0,
  );

  return (
    <div>
      <PageHeader
        title={t("payments")}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setPayOpen(true)}>
              <ArrowUpRight className="h-4 w-4 me-1" /> {t("addSupplierPayment")}
            </Button>
            <Button onClick={() => setCollectOpen(true)}>
              <ArrowDownLeft className="h-4 w-4 me-1" /> {t("addCollection")}
            </Button>
          </div>
        }
      />

      <MobileStats
        items={[
          { label: t("totalCollections"), value: fmtMoney(totalIn), tone: "success" },
          { label: t("supplierPayments"), value: fmtMoney(totalOut), tone: "warning" },
          { label: t("receivables"), value: fmtMoney(owedByCustomers) },
          { label: t("payables"), value: fmtMoney(owedToSuppliers), tone: "destructive" },
        ]}
      />
      <div className="hidden md:grid md:grid-cols-4 gap-3">
        <StatCard label={t("totalCollections")} value={fmtMoney(totalIn)} tone="success" />
        <StatCard label={t("supplierPayments")} value={fmtMoney(totalOut)} tone="warning" />
        <StatCard
          label={t("receivables")}
          value={fmtMoney(owedByCustomers)}
          tone="info"
        />
        <StatCard
          label={t("payables")}
          value={fmtMoney(owedToSuppliers)}
          tone="destructive"
        />
      </div>

      {/* Sales-recorded payments wait here until someone confirms the money
          really arrived. Only pending ones; rejected stay on their order. */}
      {pendingRequests.length > 0 && (
        <>
          <h2 className="mt-6 mb-3 font-semibold flex items-center gap-2">
            {t("pendingPayments")}
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
              {pendingRequests.length}
            </span>
          </h2>
          <ul className="space-y-2">
            {pendingRequests.map((p) => (
              <PaymentRequestRow key={p.id} payment={p} showOrder onOpen={() => setView({ kind: "in", id: p.id })} />
            ))}
          </ul>
        </>
      )}

      <div className="mt-6">
        <PendingSupplierPayments onView={(id) => setView({ kind: "out", id })} />
      </div>

      <h2 className="mt-6 mb-3 font-semibold">{t("collections")}</h2>
      {collections.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
<>
        {/* Phones: one card per payment; tap opens it. */}
        <div className="flex flex-col gap-2 md:hidden" data-payment-cards="in">
          {collections.map((p) => (
            <div key={p.id} className="card-surface flex items-center gap-2 p-3">
              <button type="button" className="min-w-0 flex-1 text-start" onClick={() => setView({ kind: "in", id: p.id })} data-payment-card={p.id}>
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-semibold">{customerName(p.orderId, p.customerId)}</span>
                  <span className="shrink-0 font-bold text-success">+{fmtMoney(p.amount)}</span>
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {fmtDate(p.date)} · {accountName(p.accountId)}
                  {p.note ? ` · ${p.note}` : ""}
                </div>
              </button>
              {p.receiptNo && (
                <Button size="icon" variant="outline" className="h-11 w-11 shrink-0" aria-label={t("printReceipt")} onClick={() => printReceipt(s, p, (k) => t(k as TKey), lang)}>
                  <Printer className="h-4 w-4" />
                </Button>
              )}
              <RowMenu
                items={[
                  ...(p.receiptNo ? [{ label: "WhatsApp", icon: <MessageCircle className="me-2 h-4 w-4" />, onSelect: () => wa({ doc: "receipt", id: p.id }) }] : []),
                  { label: t("delete"), icon: <Trash2 className="me-2 h-4 w-4" />, onSelect: () => deletePayment(p.id), destructive: true },
                ]}
              />
            </div>
          ))}
        </div>
        <div className="card-surface hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("date")}</th>
                <th className="p-3 text-start">{t("customer")}</th>
                <th className="p-3 text-start">{t("receivedIn")}</th>
                <th className="p-3 text-start">{t("notes")}</th>
                <th className="p-3 text-start">{t("amount")}</th>
                <th className="p-3 text-start" />
              </tr>
            </thead>
            <tbody>
              {collections.map((p) => (
                <tr key={p.id} {...rowProps({ kind: "in", id: p.id })}>
                  <td className="p-3 text-muted-foreground">{fmtDate(p.date)}</td>
                  <td className="p-3 font-medium">{customerName(p.orderId, p.customerId)}</td>
                  <td className="p-3 text-muted-foreground">
                    {accountName(p.accountId)}
                  </td>
                  <td className="p-3 text-muted-foreground">{p.note}</td>
                  <td className="p-3 font-semibold text-success">
                    +{fmtMoney(p.amount)}
                  </td>
                  <td className="p-3" onClick={stop} onKeyDown={stop}>
                    <div className="flex items-center gap-1">
                      {p.receiptNo && (
                        <Button
                          size="icon"
                          variant="ghost"
                          title={`${t("printReceipt")} ${p.receiptNo}`}
                          aria-label={t("printReceipt")}
                          onClick={() => printReceipt(s, p, (k) => t(k as TKey), lang)}
                        >
                          <Printer className="h-4 w-4" />
                        </Button>
                      )}
                      {p.receiptNo && (
                        <Button size="icon" variant="ghost" title="WhatsApp" aria-label="WhatsApp" data-wa-receipt={p.receiptNo} onClick={() => wa({ doc: "receipt", id: p.id })}>
                          <MessageCircle className="h-4 w-4" />
                        </Button>
                      )}
                      <PaymentFilesButton target={{ paymentId: p.id }} />
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => deletePayment(p.id)}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}

      <h2 className="mt-6 mb-3 font-semibold">{t("supplierPayments")}</h2>
      {paidOut.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
<>
        {/* Phones: one card per payment; tap opens it. */}
        <div className="flex flex-col gap-2 md:hidden" data-payment-cards="out">
          {paidOut.map((p) => (
            <div key={p.id} className="card-surface flex items-center gap-2 p-3">
              <button type="button" className="min-w-0 flex-1 text-start" onClick={() => setView({ kind: "out", id: p.id })} data-payment-card={p.id}>
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-semibold">{supplierName(p.purchaseId, p.supplierId)}</span>
                  <span className="shrink-0 font-bold text-destructive">−{fmtMoney(p.amount)}</span>
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {fmtDate(p.date)} · {accountName(p.accountId)}
                  {p.note ? ` · ${p.note}` : ""}
                </div>
              </button>
              {p.voucherNo && (
                <Button size="icon" variant="outline" className="h-11 w-11 shrink-0" aria-label={t("print")} onClick={() => printHtml(supplierVoucherHtml(s, p.voucherNo!, lang))}>
                  <Printer className="h-4 w-4" />
                </Button>
              )}
              <RowMenu
                items={[
                  ...(p.voucherNo ? [{ label: "WhatsApp", icon: <MessageCircle className="me-2 h-4 w-4" />, onSelect: () => wa({ doc: "supplier", id: p.id }) }] : []),
                  { label: t("delete"), icon: <Trash2 className="me-2 h-4 w-4" />, onSelect: () => deleteSupplierPayment(p.id), destructive: true },
                ]}
              />
            </div>
          ))}
        </div>
        <div className="card-surface hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("date")}</th>
                <th className="p-3 text-start">{t("supplier")}</th>
                <th className="p-3 text-start">{t("paidFrom")}</th>
                <th className="p-3 text-start">{t("notes")}</th>
                <th className="p-3 text-start">{t("amount")}</th>
                <th className="p-3 text-start" />
              </tr>
            </thead>
            <tbody>
              {paidOut.map((p) => (
                <tr key={p.id} {...rowProps({ kind: "out", id: p.id })}>
                  <td className="p-3 text-muted-foreground">{fmtDate(p.date)}</td>
                  <td className="p-3 font-medium">{supplierName(p.purchaseId, p.supplierId)}</td>
                  <td className="p-3 text-muted-foreground">
                    {accountName(p.accountId)}
                  </td>
                  <td className="p-3 text-muted-foreground">{p.note}</td>
                  <td className="p-3 font-semibold text-destructive">
                    −{fmtMoney(p.amount)}
                  </td>
                  <td className="p-3 whitespace-nowrap" onClick={stop} onKeyDown={stop}>
                    {p.voucherNo ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        data-print-supplier={p.voucherNo}
                        title={`${t("print")} ${p.voucherNo}`}
                        aria-label={t("print")}
                        onClick={() => printHtml(supplierVoucherHtml(s, p.voucherNo!, lang))}
                      >
                        <Printer className="h-4 w-4" />
                      </Button>
                    ) : null}
                    {p.voucherNo ? (
                      <Button size="icon" variant="ghost" title="WhatsApp" aria-label="WhatsApp" data-wa-supplier={p.voucherNo} onClick={() => wa({ doc: "supplier", id: p.id })}>
                        <MessageCircle className="h-4 w-4" />
                      </Button>
                    ) : null}
                    <PaymentFilesButton target={{ supplierPaymentId: p.id }} />
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => deleteSupplierPayment(p.id)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}

      <CollectDialog open={collectOpen} setOpen={setCollectOpen} />
      <PaySupplierDialog open={payOpen} setOpen={setPayOpen} />
      <PaymentViewDialog target={view} onClose={() => setView(null)} />
    </div>
  );
}

function CollectDialog({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const t = useT();
  const s = useStore((x) => x);
  const [orderId, setOrderId] = useState("");
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(todayISO());
  const [accountId, setAccountId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [proof, setProof] = useState<File[]>([]);

  // Approved jobs, and open quotations (a deposit) after them (0074).
  const openOrders = useMemo(
    () =>
      s.orders
        .filter((o) => (isSold(o) || o.status === "quotation") && o.total - o.paid > 0)
        .sort((a, b) => (isSold(a) === isSold(b) ? 0 : isSold(a) ? -1 : 1))
        .map((o) => ({
          order: o,
          customer: s.customers.find((c) => c.id === o.customerId)?.name ?? "—",
          outstanding: o.total - o.paid,
        })),
    [s.orders, s.customers],
  );

  const selected = openOrders.find((o) => o.order.id === orderId);

  const submit = async () => {
    if (!orderId || amount <= 0) {
      toast.error(t("amount"));
      return;
    }
    if (!accountId && s.accounts.length > 0) {
      toast.error(t("chooseAccount"));
      return;
    }
    try {
      const id = await addPayment({ orderId, amount, date, note, accountId });
      await attachProof({ paymentId: id }, proof, t);
      setProof([]);
      setAmount(0);
      setNote("");
      setOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("addCollection")}</DialogTitle>
        </DialogHeader>
        {openOrders.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {t("noOpenOrders")}
          </p>
        ) : (
          <div className="space-y-3">
            <div>
              <Label>{t("order")}</Label>
              <Select value={orderId} onValueChange={setOrderId}>
                <SelectTrigger>
                  <SelectValue placeholder={t("customer")} />
                </SelectTrigger>
                <SelectContent>
                  {openOrders.map((o) => (
                    <SelectItem key={o.order.id} value={o.order.id}>
                      {o.customer} · {o.order.number}
                      {o.order.status === "quotation" ? ` (${t("quoteDeposit")})` : ""} · {fmtMoney(o.outstanding)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selected && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("outstanding")}: {fmtMoney(selected.outstanding)}
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{t("amount")}</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                />
              </div>
              <div>
                <Label>{t("date")}</Label>
                <Input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
            </div>
            <AccountSelect
              label={t("receivedIn")}
              value={accountId}
              onChange={setAccountId}
            />
            <div>
              <Label>{t("notes")}</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <ProofPicker files={proof} onChange={setProof} />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
          <Button onClick={submit} disabled={openOrders.length === 0}>
            <Plus className="h-4 w-4 me-1" /> {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PaySupplierDialog({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const t = useT();
  const s = useStore((x) => x);
  const [purchaseId, setPurchaseId] = useState("");
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(todayISO());
  const [accountId, setAccountId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [proof, setProof] = useState<File[]>([]);

  const openPurchases = useMemo(
    () =>
      s.purchases
        .filter((p) => p.total - p.paid > 0)
        .map((p) => ({
          purchase: p,
          supplier: s.suppliers.find((x) => x.id === p.supplierId)?.name ?? "—",
          outstanding: p.total - p.paid,
        })),
    [s.purchases, s.suppliers],
  );

  const selected = openPurchases.find((p) => p.purchase.id === purchaseId);

  const submit = async () => {
    if (!purchaseId || amount <= 0) {
      toast.error(t("amount"));
      return;
    }
    if (!accountId && s.accounts.length > 0) {
      toast.error(t("chooseAccount"));
      return;
    }
    try {
      const id = await addSupplierPayment({ purchaseId, amount, date, note, accountId });
      await attachProof({ supplierPaymentId: id }, proof, t);
      setProof([]);
      setAmount(0);
      setNote("");
      setOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("addSupplierPayment")}</DialogTitle>
        </DialogHeader>
        {openPurchases.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {t("noOpenPurchases")}
          </p>
        ) : (
          <div className="space-y-3">
            <div>
              <Label>{t("purchase")}</Label>
              <Select value={purchaseId} onValueChange={setPurchaseId}>
                <SelectTrigger>
                  <SelectValue placeholder={t("supplier")} />
                </SelectTrigger>
                <SelectContent>
                  {openPurchases.map((p) => (
                    <SelectItem key={p.purchase.id} value={p.purchase.id}>
                      {p.supplier} · {fmtDate(p.purchase.date)} ·{" "}
                      {fmtMoney(p.outstanding)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selected && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("outstanding")}: {fmtMoney(selected.outstanding)}
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{t("amount")}</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                />
              </div>
              <div>
                <Label>{t("date")}</Label>
                <Input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
            </div>
            <AccountSelect
              label={t("paidFrom")}
              value={accountId}
              onChange={setAccountId}
            />
            <div>
              <Label>{t("notes")}</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <ProofPicker files={proof} onChange={setProof} />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
          <Button onClick={submit} disabled={openPurchases.length === 0}>
            <Plus className="h-4 w-4 me-1" /> {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
