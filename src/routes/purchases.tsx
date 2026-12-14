import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { Download, Eye, FileText, Plus, Printer, Trash2, Upload } from "lucide-react";
import { getState, useStore } from "@/lib/store";
import {
  addPurchase,
  addPurchaseAttachment,
  addSupplierPayment,
  deletePurchase,
  deletePurchaseAttachment,
  deleteSupplierPayment,
  getAttachmentUrl,
} from "@/lib/db";
import { useLang, useT } from "@/lib/i18n";
import { printHtml, supplierVoucherHtml } from "@/lib/print-vouchers";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { AccountSelect } from "@/components/AccountSelect";
import { BAR, barMetres, isBar, metresAsBars } from "@/lib/stock";
import { PageHeader, EmptyState } from "@/components/ui-bits";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import type { PurchaseAttachment } from "@/lib/types";

export const Route = createFileRoute("/purchases")({
  component: Purchases,
});

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = ["pdf", "xls", "xlsx"];

const isSupported = (file: File) => {
  const ext = file.name.split(".").pop()?.toLowerCase();
  return ext !== undefined && ACCEPTED_EXTENSIONS.includes(ext);
};

const fileSize = (size: number) =>
  `${(size / 1024 / 1024).toFixed(size < 1024 * 1024 ? 1 : 2)} MB`;

/**
 * One invoice line. `dest` is STOCK (an inventory item, raises the quantity)
 * or an order id (bought for that job: free description, never enters stock).
 */
const STOCK = "__stock__";
interface LineRow {
  dest: string;
  itemId: string;
  description: string;
  quantity: number;
  price: number;
  /**
   * Bars (0043): the quantity may be typed in metres (inM), the bar length of
   * this invoice (len, m — 6.5 m bars happen) and the price per metre (ppm).
   * The line then holds bars at len × ppm each.
   */
  inM?: boolean;
  len?: number;
  ppm?: number;
}

type StockItem = ReturnType<typeof getState>["inventory"][number];

/** What a line puts on the invoice: bars at their length × price per metre, else as typed. */
function effective(r: LineRow, item: StockItem | undefined): { quantity: number; price: number; bar: boolean } {
  if (r.dest !== STOCK || !isBar(item)) return { quantity: r.quantity, price: r.price, bar: false };
  const len = r.len ?? barMetres(item!);
  const bars = r.inM ? (len > 0 ? r.quantity / len : 0) : r.quantity;
  // Not rounded to 3 places: 40 m of 6 m bars must still come to 40 × the price per metre.
  return { quantity: Math.round(bars * 1e6) / 1e6, price: Math.round(len * (r.ppm ?? 0) * 100) / 100, bar: true };
}

function Purchases() {
  const t = useT();
  const purchases = useStore((s) => s.purchases);
  const suppliers = useStore((s) => s.suppliers);
  const [open, setOpen] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);

  const supplierName = (id: string) =>
    suppliers.find((s) => s.id === id)?.name ?? "—";

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deletePurchase(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const sorted = useMemo(
    () => [...purchases].sort((a, b) => (a.date < b.date ? 1 : -1)),
    [purchases],
  );

  return (
    <div>
      <PageHeader
        title={t("purchases")}
        action={
          <Button onClick={() => setOpen(true)} disabled={suppliers.length === 0}>
            <Plus className="h-4 w-4 me-1" /> {t("addPurchase")}
          </Button>
        }
      />

      <p className="mb-4 text-sm text-muted-foreground">
        {t("purchaseHint")}
      </p>

      {suppliers.length === 0 && (
        <div className="card-surface p-4 text-sm text-muted-foreground">
          {t("addSupplier")}
        </div>
      )}

      {sorted.length === 0 ? (
        <div className="card-surface mt-3">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto mt-3">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground bg-muted/50">
              <tr>
                <th className="text-start p-3">{t("date")}</th>
                <th className="text-start p-3">{t("supplier")}</th>
                <th className="text-start p-3">{t("total")}</th>
                <th className="text-start p-3">{t("paid")}</th>
                <th className="text-start p-3">{t("remaining")}</th>
                <th className="text-start p-3">{t("breakdown")}</th>
                <th className="text-start p-3"></th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((p) => (
                <tr key={p.id} className="border-t border-border">
                  <td className="p-3 text-muted-foreground">
                    {fmtDate(p.date)}
                    {p.invoiceNo && <div className="text-[11px]" dir="auto">{t("invoiceNoShort")} {p.invoiceNo}</div>}
                  </td>
                  <td className="p-3">
                    {supplierName(p.supplierId)}
                    {p.isOpening && (
                      <span className="ms-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                        {t("openingBalanceTag")}
                      </span>
                    )}
                  </td>
                  <td className="p-3 font-medium">{fmtMoney(p.total)}</td>
                  <td className="p-3 text-success">{fmtMoney(p.paid)}</td>
                  <td className="p-3 text-destructive">
                    {fmtMoney(p.total - p.paid)}
                  </td>
                  <td className="p-3">
                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                      <FileText className="h-3.5 w-3.5" />{" "}
                      {(p.attachments ?? []).length}
                    </span>
                  </td>
                  <td className="p-3">
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" onClick={() => setViewId(p.id)}>
                        <Eye className="h-4 w-4 me-1" /> {t("view")}
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => remove(p.id)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <NewPurchaseDialog open={open} setOpen={setOpen} />
      <PurchaseDetail id={viewId} onClose={() => setViewId(null)} />
    </div>
  );
}

function NewPurchaseDialog({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const t = useT();
  const suppliers = useStore((s) => s.suppliers);
  const inventory = useStore((s) => s.inventory);
  const accounts = useStore((s) => s.accounts);
  const allOrders = useStore((s) => s.orders);
  const customers = useStore((s) => s.customers);
  // Jobs a purchase line can be charged to: everything not cancelled, newest first.
  const jobOptions = useMemo(
    () =>
      allOrders
        .filter((o) => o.status !== "cancelled" && o.status !== "rejected")
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .map((o) => ({
          id: o.id,
          label: `${o.number} — ${customers.find((c) => c.id === o.customerId)?.name ?? ""}`,
        })),
    [allOrders, customers],
  );

  const [supplierId, setSupplierId] = useState("");
  const [date, setDate] = useState(todayISO());
  const [total, setTotal] = useState(0);
  const [paid, setPaid] = useState(0);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [rows, setRows] = useState<LineRow[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  const itemOf = (id: string) => inventory.find((i) => i.id === id);
  const linesTotal = useMemo(
    () =>
      rows.reduce((a, r) => {
        const e = effective(r, inventory.find((i) => i.id === r.itemId));
        return a + e.quantity * e.price;
      }, 0),
    [rows, inventory],
  );

  const reset = () => {
    setSupplierId(suppliers[0]?.id ?? "");
    setDate(todayISO());
    setTotal(0);
    setPaid(0);
    setNotes("");
    setInvoiceNo("");
    setRows([]);
    setFiles([]);
  };

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) reset();
  };

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const selected = Array.from(list);
    if (selected.some((f) => !isSupported(f))) {
      toast.error(t("onlyPdfXls"));
      return;
    }
    if (selected.some((f) => f.size > MAX_FILE_SIZE)) {
      toast.error(t("max10mb"));
      return;
    }
    setFiles((cur) => [...cur, ...selected]);
    if (inputRef.current) inputRef.current.value = "";
  };

  const submit = async () => {
    if (!supplierId || total <= 0) {
      toast.error(t("chooseSupplierAndTotal"));
      return;
    }
    if (paid > 0 && !accountId && accounts.length > 0) {
      toast.error(t("chooseAccount"));
      return;
    }
    if (rows.some((r) => r.dest !== STOCK && r.quantity > 0 && !r.description.trim())) {
      toast.error(t("jobLineNeedsDescription"));
      return;
    }
    const items = rows
      .filter((r) => r.quantity > 0 && (r.dest === STOCK ? !!r.itemId : true))
      .map((r) => {
        const e = effective(r, itemOf(r.itemId));
        return r.dest === STOCK
          ? { itemId: r.itemId, quantity: e.quantity, price: e.price }
          : { itemId: null, orderId: r.dest, description: r.description.trim(), quantity: r.quantity, price: r.price };
      });
    // Bars of another length than the item's usual one (6.5 m): noted on the invoice.
    const odd = rows
      .map((r) => ({ r, item: itemOf(r.itemId) }))
      .filter(({ r, item }) => r.dest === STOCK && isBar(item) && r.len != null && r.len !== barMetres(item!))
      .map(({ r, item }) => `${item!.name}: ${effective(r, item).quantity} ${BAR} × ${r.len} م`);
    const allNotes = [notes.trim(), ...odd].filter(Boolean).join("\n");
    try {
      const purchaseId = await addPurchase({
        supplierId,
        date,
        total,
        notes: allNotes,
        invoiceNo,
        items,
      });
      if (paid > 0) {
        await addSupplierPayment({
          purchaseId,
          amount: paid,
          date,
          note: "",
          accountId,
        });
      }
      for (const f of files) {
        await addPurchaseAttachment(purchaseId, f);
      }
      setOpen(false);
      reset();
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("addPurchase")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>{t("supplier")}</Label>
              <Select value={supplierId} onValueChange={setSupplierId}>
                <SelectTrigger>
                  <SelectValue placeholder={t("supplier")} />
                </SelectTrigger>
                <SelectContent>
                  {suppliers.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
          <div>
            <Label>{t("supplierInvoiceNo")}</Label>
            <Input
              value={invoiceNo}
              data-f="invoiceNo"
              placeholder={t("optional")}
              onChange={(e) => setInvoiceNo(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <Label>{t("totalAmount")}</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={total}
                onChange={(e) => setTotal(Number(e.target.value))}
              />
            </div>
            <div>
              <Label>{t("paid")}</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={paid}
                onChange={(e) => setPaid(Number(e.target.value))}
              />
            </div>
            <AccountSelect
              label={t("paidFrom")}
              value={accountId}
              onChange={setAccountId}
            />
          </div>

          {/* The detailed breakdown stays in the supplier's own file. */}
          <div className="rounded-lg border border-dashed border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <Label>{t("breakdown")}</Label>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("breakdownHint")}
                </p>
              </div>
              <div>
                <input
                  ref={inputRef}
                  className="hidden"
                  type="file"
                  accept=".pdf,.xls,.xlsx"
                  multiple
                  onChange={(e) => addFiles(e.target.files)}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => inputRef.current?.click()}
                >
                  <Upload className="me-1 h-4 w-4" /> {t("attach")}
                </Button>
              </div>
            </div>
            {files.length > 0 && (
              <ul className="mt-3 space-y-2">
                {files.map((f, i) => (
                  <li
                    key={`${f.name}-${i}`}
                    className="flex items-center justify-between gap-3 rounded-md bg-muted/50 px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 truncate">
                      <FileText className="me-2 inline h-4 w-4" />
                      {f.name}{" "}
                      <span className="text-muted-foreground">
                        · {fileSize(f.size)}
                      </span>
                    </span>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() => setFiles(files.filter((_, x) => x !== i))}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Invoice lines: each one is for STOCK or for a specific JOB (0023). */}
          <div className="rounded-lg border p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div>
                <Label>{t("invoiceLines")}</Label>
                <p className="mt-1 text-xs text-muted-foreground">{t("invoiceLinesHint")}</p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setRows([
                    ...rows,
                    {
                      dest: inventory.length > 0 ? STOCK : (jobOptions[0]?.id ?? STOCK),
                      itemId: inventory[0]?.id ?? "",
                      description: "",
                      quantity: 1,
                      price: 0,
                    },
                  ])
                }
              >
                <Plus className="h-3 w-3 me-1" /> {t("addItem")}
              </Button>
            </div>
            <div className="space-y-2">
              {rows.map((r, idx) => {
                const set = (patch: Partial<LineRow>) => {
                  const cp = [...rows];
                  cp[idx] = { ...r, ...patch };
                  setRows(cp);
                };
                const item = r.dest === STOCK ? itemOf(r.itemId) : undefined;
                const bar = isBar(item);
                const len = bar ? (r.len ?? barMetres(item!)) : 0;
                const eff = effective(r, item);
                const asBars = bar && r.inM ? metresAsBars(r.quantity, len) : null;
                return (
                  <div key={idx} className="space-y-1 rounded-md border p-2 sm:border-0 sm:p-0" data-pline={idx}>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-[170px_1fr_70px_90px_auto]">
                    <Select value={r.dest} onValueChange={(v) => set({ dest: v })}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {inventory.length > 0 && <SelectItem value={STOCK}>{t("forStock")}</SelectItem>}
                        {jobOptions.map((o) => (
                          <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {r.dest === STOCK ? (
                      <Select value={r.itemId} onValueChange={(v) => set({ itemId: v })}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {inventory.map((i) => (
                            <SelectItem key={i.id} value={i.id}>
                              {i.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        value={r.description}
                        placeholder={t("jobLinePlaceholder")}
                        onChange={(e) => set({ description: e.target.value })}
                      />
                    )}
                    <Input
                      type="number"
                      data-f="qty"
                      value={r.quantity}
                      placeholder={t("quantity")}
                      onChange={(e) => set({ quantity: Number(e.target.value) })}
                    />
                    {bar ? (
                      <Input
                        type="number"
                        data-f="ppm"
                        value={r.ppm ?? ""}
                        placeholder={t("pricePerMetre")}
                        aria-label={t("pricePerMetre")}
                        onChange={(e) => set({ ppm: Number(e.target.value) })}
                      />
                    ) : (
                      <Input
                        type="number"
                        value={r.price}
                        placeholder={t("price")}
                        onChange={(e) => set({ price: Number(e.target.value) })}
                      />
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setRows(rows.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                  {bar && (
                    <div className="flex flex-wrap items-center gap-2 text-xs" data-bar-line>
                      <span className="text-muted-foreground">{t("qtyIn")}</span>
                      <div className="flex overflow-hidden rounded-md border">
                        {[false, true].map((m) => (
                          <button
                            key={String(m)}
                            type="button"
                            data-qty-mode={m ? "m" : "bars"}
                            className={`px-2 py-1 ${!!r.inM === m ? "bg-primary text-primary-foreground" : "bg-background"}`}
                            onClick={() => set({ inM: m })}
                          >
                            {m ? t("metresWord") : BAR}
                          </button>
                        ))}
                      </div>
                      <span className="text-muted-foreground">{t("barLenM")}</span>
                      <Input
                        type="number"
                        step="0.5"
                        data-f="len"
                        className="h-7 w-20"
                        value={len}
                        onChange={(e) => set({ len: Number(e.target.value) })}
                      />
                      <span className="text-muted-foreground" data-bar-total>
                        {t("barLineTotal")
                          .replace("{bars}", String(Math.round(eff.quantity * 1000) / 1000))
                          .replace("{len}", String(len))
                          .replace("{ppm}", fmtMoney(r.ppm ?? 0))
                          .replace("{total}", fmtMoney(eff.quantity * eff.price))}
                      </span>
                      {asBars && !asBars.whole && r.quantity > 0 && (
                        <span className="w-full text-warning" data-not-whole>
                          {t("notWholeBars")
                            .replace("{m}", String(r.quantity))
                            .replace("{a}", String(asBars.lower))
                            .replace("{b}", String(asBars.upper))}
                        </span>
                      )}
                    </div>
                  )}
                  </div>
                );
              })}
            </div>
            {rows.length > 0 && Math.abs(linesTotal - total) > 0.009 && (
              <p className="mt-2 text-xs text-warning">
                {t("linesDifferFromTotal")}: {fmtMoney(linesTotal)} /{" "}
                {fmtMoney(total)}
              </p>
            )}
          </div>

          <div>
            <Label>{t("notes")}</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
          <Button onClick={submit}>{t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PurchaseDetail({
  id,
  onClose,
}: {
  id: string | null;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const purchases = useStore((s) => s.purchases);
  const suppliers = useStore((s) => s.suppliers);
  const accounts = useStore((s) => s.accounts);
  const allPayments = useStore((s) => s.supplierPayments);
  const purchase = purchases.find((p) => p.id === id) ?? null;

  const payments = useMemo(
    () => allPayments.filter((p) => p.purchaseId === id),
    [allPayments, id],
  );

  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(todayISO());
  const [accountId, setAccountId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  if (!purchase) return null;

  const attachments = purchase.attachments ?? [];
  const remaining = purchase.total - purchase.paid;

  const pay = async () => {
    if (amount <= 0) {
      toast.error(t("amount"));
      return;
    }
    if (!accountId && accounts.length > 0) {
      toast.error(t("chooseAccount"));
      return;
    }
    try {
      await addSupplierPayment({
        purchaseId: purchase.id,
        amount,
        date,
        note: "",
        accountId,
      });
      setAmount(0);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const addFiles = async (list: FileList | null) => {
    if (!list) return;
    const selected = Array.from(list);
    if (selected.some((f) => !isSupported(f) || f.size > MAX_FILE_SIZE)) {
      toast.error(t("onlyPdfXls"));
      return;
    }
    try {
      for (const f of selected) await addPurchaseAttachment(purchase.id, f);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const openFile = async (att: PurchaseAttachment, download = false) => {
    try {
      const url = await getAttachmentUrl(att, download);
      window.open(url, "_blank", "noopener");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {suppliers.find((s) => s.id === purchase.supplierId)?.name ?? "—"} ·{" "}
            {fmtDate(purchase.date)}
          </DialogTitle>
        </DialogHeader>

        <div className="grid grid-cols-3 gap-3 text-sm">
          <div className="card-surface p-3">
            <div className="text-xs text-muted-foreground">{t("total")}</div>
            <div className="mt-1 text-lg font-bold">{fmtMoney(purchase.total)}</div>
          </div>
          <div className="card-surface p-3">
            <div className="text-xs text-muted-foreground">{t("paid")}</div>
            <div className="mt-1 text-lg font-bold text-success">
              {fmtMoney(purchase.paid)}
            </div>
          </div>
          <div className="card-surface p-3">
            <div className="text-xs text-muted-foreground">{t("remaining")}</div>
            <div
              className={`mt-1 text-lg font-bold ${
                remaining > 0 ? "text-destructive" : "text-success"
              }`}
            >
              {fmtMoney(remaining)}
            </div>
          </div>
        </div>

        <div className="mt-4">
          <h2 className="mb-2 font-semibold">{t("payments")}</h2>
          <div className="rounded-lg border p-3 mb-3">
            <div className="grid gap-2 sm:grid-cols-3">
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
              <AccountSelect
                label={t("paidFrom")}
                value={accountId}
                onChange={setAccountId}
              />
            </div>
            <div className="mt-3 flex justify-end">
              <Button size="sm" onClick={pay}>
                <Plus className="h-4 w-4 me-1" /> {t("addPayment")}
              </Button>
            </div>
          </div>

          {payments.length === 0 ? (
            <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
              {t("empty")}
            </div>
          ) : (
            <ul className="space-y-2">
              {payments.map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
                >
                  <div className="min-w-0">
                    <div className="font-medium">{fmtMoney(p.amount)}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {fmtDate(p.date)} ·{" "}
                      {p.accountId
                        ? (accounts.find((a) => a.id === p.accountId)?.name ?? "—")
                        : t("noAccount")}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center">
                    {p.voucherNo ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        data-print-supplier={p.voucherNo}
                        title={`${t("print")} ${p.voucherNo}`}
                        aria-label={t("print")}
                        onClick={() =>
                          printHtml(supplierVoucherHtml(getState(), p.voucherNo!, lang))
                        }
                      >
                        <Printer className="h-4 w-4" />
                      </Button>
                    ) : null}
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => void deleteSupplierPayment(p.id)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold">{t("breakdown")}</h2>
            <div>
              <input
                ref={inputRef}
                className="hidden"
                type="file"
                accept=".pdf,.xls,.xlsx"
                multiple
                onChange={(e) => void addFiles(e.target.files)}
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => inputRef.current?.click()}
              >
                <Upload className="h-4 w-4 me-1" /> {t("attach")}
              </Button>
            </div>
          </div>
          {attachments.length === 0 ? (
            <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
              {t("empty")}
            </div>
          ) : (
            <ul className="space-y-2">
              {attachments.map((a) => (
                <li
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">
                      <FileText className="me-2 inline h-4 w-4" />
                      {a.name}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {fileSize(a.size)} · {fmtDate(a.uploadedAt)}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button size="icon" variant="outline" onClick={() => void openFile(a)}>
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={() => void openFile(a, true)}
                    >
                      <Download className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => void deletePurchaseAttachment(a)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
