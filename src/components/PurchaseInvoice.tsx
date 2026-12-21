import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, FileText, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { getState, useStore } from "@/lib/store";
import {
  addInventoryItemReturning,
  addPurchase,
  addPurchaseAttachment,
  addSupplierPayment,
  refreshAll,
  updatePendingPurchase,
} from "@/lib/db";
import { useLang, useT } from "@/lib/i18n";
import { QUOTE_T } from "@/lib/i18n-quote";
import { useAuth } from "@/lib/auth";
import { canUseAi } from "@/lib/quote-ai";
import { fileForAi, isMetreUnit, matchSupplier, readInvoice, rowsFromInvoice } from "@/lib/invoice-ai";
import { AI_ERR } from "@/components/QuoteAiImport";
import { fmtMoney, todayISO } from "@/lib/format";
import { BAR, GENERAL, UNITS, barMetres, isBar, metresAsBars, suggestCode, unitFor } from "@/lib/stock";
import { OVERHEAD, PENDING, STOCK, blankRow, effective, invoiceTotals, searchItems, type LineRow } from "@/lib/purchase-invoice";
import type { InventoryItem, PurchaseItem } from "@/lib/types";
import { AccountSelect } from "@/components/AccountSelect";
import { jobChoices } from "@/components/PurchaseLines";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Link, useNavigate } from "@tanstack/react-router";
import { PageHeader, Section } from "@/components/ui-bits";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = ["pdf", "xls", "xlsx", "jpg", "jpeg", "png", "webp"];
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const isSupported = (file: File) => {
  const ext = file.name.split(".").pop()?.toLowerCase();
  return ext !== undefined && ACCEPTED_EXTENSIONS.includes(ext);
};
const fileSize = (size: number) => `${(size / 1024 / 1024).toFixed(size < 1024 * 1024 ? 1 : 2)} MB`;

const LAST_SUPPLIER = "purchase.lastSupplier";

/** Focus a cell once it is on screen (a new line renders a moment later). */
const focusCell = (id: string, tries = 10) =>
  setTimeout(() => {
    const el = document.querySelector<HTMLInputElement>(`[data-cell="${id}"]`);
    if (!el) return void (tries > 0 && focusCell(id, tries - 1));
    el.focus();
    el.select?.();
  }, 16);

const selectCls = "block h-9 w-full rounded-md border border-input bg-field focus:bg-card px-2 text-sm";
/** The invoice table's columns (md and up). */
export const LINE_GRID = "md:grid-cols-[2.75rem_minmax(14rem,1fr)_10rem_6rem_5rem_7.5rem_8rem_2.75rem]";
/** One grid cell: a line between columns, room to breathe. */
const cell = "md:flex md:min-h-12 md:items-center md:border-s md:border-border md:px-1.5 md:py-1.5 md:first:border-s-0";
/** A field inside a grid cell: no box of its own until it has focus, like a spreadsheet. */
export const inCell = "md:h-9 md:border-transparent md:bg-transparent md:shadow-none md:hover:border-input md:focus-visible:border-primary md:focus-visible:ring-primary/40";


/** Search the stock by code or name; the last choice adds what was typed as a new item. */
function ItemCell({
  row,
  idx,
  items,
  onPick,
  onText,
  onNew,
}: {
  row: LineRow;
  idx: number;
  items: InventoryItem[];
  onPick: (id: string) => void;
  onText: (text: string) => void;
  onNew: (name: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const picked = items.find((i) => i.id === row.itemId);
  const matches = useMemo(() => searchItems(items, row.text), [items, row.text]);
  const canNew = row.text.trim().length > 0;
  const options = matches.length + (canNew ? 1 : 0);

  const choose = (n: number) => {
    setOpen(false);
    if (n < matches.length) onPick(matches[n].id);
    else if (canNew) onNew(row.text.trim());
  };

  return (
    <div className="relative">
      <Input
        value={open || !picked ? row.text : `${picked.itemCode ? `${picked.itemCode} · ` : ""}${picked.name}`}
        data-cell={`${idx}-item`}
        placeholder={t("searchCodeOrName")}
        className={`${inCell} ${picked ? "" : "border-dashed md:border-transparent"}`}
        onFocus={() => {
          setOpen(true);
          setHi(0);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onChange={(e) => {
          onText(e.target.value);
          setOpen(true);
          setHi(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setHi((h) => Math.min(options - 1, h + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHi((h) => Math.max(0, h - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (open && options > 0) choose(hi);
            else if (picked) focusCell(`${idx}-qty`);
          } else if (e.key === "Escape" && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      {open && options > 0 && (
        <ul className="absolute z-50 mt-1 max-h-64 w-full min-w-[16rem] overflow-y-auto rounded-md border bg-popover p-1 text-sm shadow-md" data-item-menu>
          {matches.map((i, n) => (
            <li
              key={i.id}
              data-item-option={i.name}
              className={`cursor-pointer rounded px-2 py-1.5 ${n === hi ? "bg-accent" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(n);
              }}
            >
              {i.itemCode && <span className="me-2 font-mono text-xs text-muted-foreground">{i.itemCode}</span>}
              {i.name}
              {i.unit && <span className="ms-2 text-xs text-muted-foreground">{i.unit}</span>}
            </li>
          ))}
          {canNew && (
            <li
              data-item-new
              className={`cursor-pointer rounded px-2 py-1.5 text-primary ${hi === matches.length ? "bg-accent" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(matches.length);
              }}
            >
              <Plus className="me-1 inline h-3.5 w-3.5" />
              {t("newItemNamed").replace("{name}", row.text.trim())}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** A saved invoice line back as a table row, to edit an invoice that waits for approval. */
function rowFromItem(it: PurchaseItem, inventory: InventoryItem[]): LineRow {
  const base = blankRow(STOCK);
  if (it.orderId) return { ...base, dest: it.orderId, text: it.description ?? "", quantity: it.quantity, price: it.price };
  if ((it.jobNote ?? "").trim()) return { ...base, dest: PENDING, jobNote: it.jobNote ?? "", text: it.description ?? "", quantity: it.quantity, price: it.price };
  if ((it.expenseCategory ?? "").trim())
    return { ...base, dest: OVERHEAD, category: it.expenseCategory ?? "", text: it.description ?? "", quantity: it.quantity, price: it.price };
  const item = inventory.find((i) => i.id === it.itemId);
  if (item && isBar(item)) {
    const len = barMetres(item);
    return { ...base, itemId: it.itemId ?? "", text: item.name, quantity: it.quantity, price: 0, inM: false, len, ppm: len > 0 ? it.price / len : 0 };
  }
  return { ...base, itemId: it.itemId ?? "", text: item?.name ?? "", quantity: it.quantity, price: it.price };
}

/**
 * A supplier invoice as a table: every line goes to stock (the usual case),
 * a registered job, or a job not registered yet. Discount and 14% VAT (tax
 * invoice only) sit under the table; the supplier is remembered.
 */
export function PurchaseInvoiceForm({ initialSupplier, editId }: { initialSupplier?: string; editId?: string }) {
  const t = useT();
  const navigate = useNavigate();
  const suppliers = useStore((s) => s.suppliers);
  const expenseCategories = useStore((s) => s.expenseCategories);
  const inventory = useStore((s) => s.inventory);
  // Glass types and other per-job items (0064): a job line named after one updates its price.
  const jobItems = useStore((s) => s.jobItems);
  const categories = useStore((s) => s.inventoryCategories);
  const accounts = useStore((s) => s.accounts);
  const orders = useStore((s) => s.orders);
  const customers = useStore((s) => s.customers);
  const jobs = useMemo(() => jobChoices(orders, customers), [orders, customers]);

  const [supplierId, setSupplierId] = useState("");
  const [date, setDate] = useState(todayISO());
  const [invoiceNo, setInvoiceNo] = useState("");
  const [rows, setRows] = useState<LineRow[]>([blankRow()]);
  const [discount, setDiscount] = useState(0);
  const [taxInvoice, setTaxInvoice] = useState(false);
  const [manualTotal, setManualTotal] = useState(0);
  const [paid, setPaid] = useState(0);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  // Editing an invoice that waits for approval (0075): it is written again as a whole.
  const editing = useStore((s) => (editId ? (s.pendingPurchases.find((p) => p.id === editId) ?? null) : null));
  const [loadedEdit, setLoadedEdit] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const lang = useLang();
  const { profile } = useAuth();
  const [reading, setReading] = useState(false);
  /** What the photo said, kept to check the table against it. */
  const [read, setRead] = useState<{ supplier: string; supplierFound: boolean; lines: number; matched: number; total: number } | null>(null);

  const itemOf = (id: string) => inventory.find((i) => i.id === id);

  // The invoice being edited fills the form once.
  useEffect(() => {
    if (!editing || loadedEdit) return;
    setLoadedEdit(true);
    setSupplierId(editing.supplierId);
    setDate(editing.date);
    setInvoiceNo(editing.invoiceNo ?? "");
    setNotes(editing.notes ?? "");
    setDiscount(editing.discount ?? 0);
    setTaxInvoice((editing.vat ?? 0) > 0);
    setManualTotal(editing.items.length ? 0 : editing.total);
    setRows([...editing.items.map((it) => rowFromItem(it, inventory)), blankRow(STOCK)]);
  }, [editing, loadedEdit, inventory]);

  // The supplier asked for in the link, else the last one used (the store may still be loading).
  useEffect(() => {
    if (editId || supplierId || suppliers.length === 0) return;
    const last = typeof localStorage !== "undefined" ? localStorage.getItem(LAST_SUPPLIER) : null;
    const pick = [initialSupplier, last].find((x) => x && suppliers.some((s) => s.id === x)) ?? suppliers.find((s) => s.kind !== "service")?.id ?? "";
    chooseSupplier(pick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suppliers, initialSupplier]);

  const isService = suppliers.find((s) => s.id === supplierId)?.kind === "service";
  /** A service supplier sells no goods: its lines are job costs or overhead, never stock. */
  /** Most trips are no one's job: overhead first, a job only when chosen. */
  const defaultDest = isService ? OVERHEAD : STOCK;
  const chooseSupplier = (id: string) => {
    setSupplierId(id);
    const service = suppliers.find((s) => s.id === id)?.kind === "service";
    if (service) setRows((cur) => cur.map((r) => (r.dest === STOCK ? { ...r, dest: OVERHEAD, itemId: "", newItem: undefined } : r)));
    // Back to a goods supplier: lines nothing was typed in go back to stock.
    else setRows((cur) => cur.map((r) => ((r.dest === PENDING || r.dest === OVERHEAD) && !r.jobNote.trim() && !r.text.trim() && !r.category ? { ...r, dest: STOCK } : r)));
  };

  /** A line counts once it says something. */
  const used = (r: LineRow) => r.quantity > 0 && (r.dest === STOCK ? !!r.itemId : !!(r.text.trim() || r.jobNote.trim() || r.category) || r.price > 0);
  const usedRows = rows.filter(used);
  const sub = usedRows.reduce((a, r) => {
    const e = effective(r, itemOf(r.itemId));
    return a + e.quantity * e.price;
  }, 0);
  const totals = invoiceTotals(sub, discount, taxInvoice);
  const total = usedRows.length > 0 ? totals.total : manualTotal;
  /** For checking the photo: lines read but not yet given an item still count. */
  const unpicked = rows.filter((r) => r.ai && !used(r) && r.text.trim()).reduce((a, r) => a + r.quantity * r.price, 0);
  const readCheck = invoiceTotals(sub + unpicked, discount, taxInvoice).total;

  const setRow = (idx: number, patch: Partial<LineRow>) => setRows((cur) => cur.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  const addRow = (focus = true) => {
    setRows((cur) => [...cur, blankRow(defaultDest)]);
    if (focus) focusCell(`${rows.length}-item`);
  };
  /** Enter on the last cell of a line: the next line (a new one at the end). */
  const nextLine = (idx: number) => {
    if (idx === rows.length - 1) addRow(false);
    focusCell(`${idx + 1}-item`);
  };

  /** Read the invoice photo(s) / PDF and fill the table; nothing is saved until «حفظ». */
  const readPhotos = async (list: FileList | null) => {
    const picked = Array.from(list ?? []).slice(0, 4);
    if (photoRef.current) photoRef.current.value = "";
    if (picked.length === 0) return;
    if (picked.some((f) => !PHOTO_TYPES.includes(f.type))) return void toast.error(t("photoTypes"));
    setReading(true);
    try {
      const res = await readInvoice(await Promise.all(picked.map(fileForAi)));
      if ("error" in res) return void toast.error(QUOTE_T[lang][AI_ERR[res.error] ?? "aiErrFailed"]);
      if (res.lines.length === 0 && !res.total) return void toast.error(t("photoNothingRead"));
      const sup = matchSupplier(res.supplier, suppliers);
      if (sup) chooseSupplier(sup.id);
      if (res.invoiceNo && !invoiceNo.trim()) setInvoiceNo(res.invoiceNo);
      if (res.date) setDate(res.date);
      const got = rowsFromInvoice(res, inventory);
      // The lines typed before stay; empty ones make room for what was read.
      setRows((cur) => [...cur.filter((r) => r.itemId || r.text.trim() || r.price > 0 || r.jobNote.trim()), ...got, blankRow(STOCK)]);
      if (got.length === 0 && res.total) setManualTotal(res.total);
      setDiscount(res.discount);
      setTaxInvoice(res.vat > 0);
      setFiles((cur) => [...cur, ...picked.filter((f) => f.size <= MAX_FILE_SIZE)]);
      setRead({
        supplier: res.supplier,
        supplierFound: !!sup,
        lines: got.length,
        matched: got.filter((r) => r.ai && (r.ai.how === "code" || r.ai.how === "name")).length,
        total: res.total,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(false);
    }
  };

  const saveNewItem = async (idx: number) => {
    const r = rows[idx];
    const n = r.newItem;
    if (!n || !n.name.trim()) return;
    try {
      const codes = getState().inventory.map((i) => i.itemCode);
      const id = await addInventoryItemReturning({
        name: n.name.trim(),
        category: n.category,
        quantity: 0,
        purchasePrice: 0,
        minStock: 0,
        itemCode: suggestCode(codes, GENERAL, n.category),
        profile: GENERAL,
        unit: n.unit,
        length: n.unit === BAR && n.length > 0 ? n.length : undefined,
      });
      await refreshAll();
      // A bar is priced per metre: carry the line's price over.
      const bar = n.unit === BAR && n.length > 0;
      const perM = bar && r.ai && isMetreUnit(r.ai.unit);
      setRow(idx, {
        itemId: id,
        text: "",
        newItem: undefined,
        ...(bar && r.ppm == null && r.price > 0 ? (perM ? { inM: true, ppm: r.price } : { inM: false, ppm: Math.round((r.price / (n.length / 1000)) * 100) / 100 }) : {}),
      });
      focusCell(`${idx}-qty`);
      toast.success(t("itemAdded"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const selected = Array.from(list);
    if (selected.some((f) => !isSupported(f))) return void toast.error(t("onlyPhotoPdfXls"));
    if (selected.some((f) => f.size > MAX_FILE_SIZE)) return void toast.error(t("max10mb"));
    setFiles((cur) => [...cur, ...selected]);
    if (inputRef.current) inputRef.current.value = "";
  };

  const submit = async () => {
    if (!supplierId || total <= 0) return void toast.error(t("chooseSupplierAndTotal"));
    if (paid > 0 && !accountId && accounts.length > 0) return void toast.error(t("chooseAccount"));
    const half = rows.find((r) => r.dest === STOCK && !r.itemId && (r.text.trim() || r.price > 0));
    if (half) return void toast.error(t("lineNeedsItem"));
    if (usedRows.some((r) => r.dest === PENDING && !r.jobNote.trim())) return void toast.error(t("pendingNeedsName"));
    if (usedRows.some((r) => r.dest === OVERHEAD && !r.category)) return void toast.error(t("serviceLineNeedsDest"));
    if (usedRows.some((r) => r.dest !== STOCK && r.dest !== PENDING && r.dest !== OVERHEAD && !r.text.trim())) return void toast.error(t("jobLineNeedsDescription"));

    const items: PurchaseItem[] = usedRows.map((r) => {
      const e = effective(r, itemOf(r.itemId));
      if (r.dest === STOCK) return { itemId: r.itemId, quantity: e.quantity, price: e.price };
      if (r.dest === PENDING)
        return { itemId: null, jobNote: r.jobNote.trim(), description: r.text.trim() || r.jobNote.trim(), quantity: r.quantity, price: r.price };
      if (r.dest === OVERHEAD)
        return { itemId: null, expenseCategory: r.category, description: r.text.trim() || r.category, quantity: r.quantity, price: r.price };
      return { itemId: null, orderId: r.dest, refItemId: jobItems.find((j) => j.name === r.text.trim())?.id ?? null, description: r.text.trim(), quantity: r.quantity, price: r.price };
    });
    // Bars of another length than the item's usual one (6.5 m): noted on the invoice.
    const odd = usedRows
      .map((r) => ({ r, item: itemOf(r.itemId) }))
      .filter(({ r, item }) => r.dest === STOCK && isBar(item) && r.len != null && r.len !== barMetres(item!))
      .map(({ r, item }) => `${item!.name}: ${effective(r, item).quantity} ${BAR} × ${r.len} م`);
    const allNotes = [notes.trim(), ...odd].filter(Boolean).join("\n");

    setBusy(true);
    if (editId) {
      try {
        await updatePendingPurchase(editId, {
          supplierId,
          date,
          total,
          notes: allNotes,
          invoiceNo,
          discount: items.length ? totals.discount : 0,
          vat: items.length ? totals.vat : 0,
          items,
        });
        toast.success(t("apSavedPending"));
        void navigate({ to: "/bills/$id", params: { id: editId } });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      const purchaseId = await addPurchase({
        supplierId,
        date,
        total,
        notes: allNotes,
        invoiceNo,
        discount: items.length ? totals.discount : 0,
        vat: items.length ? totals.vat : 0,
        items,
      });
      try {
        localStorage.setItem(LAST_SUPPLIER, supplierId);
      } catch {
        /* private mode */
      }
      if (paid > 0) await addSupplierPayment({ purchaseId, amount: paid, date, note: "", accountId });
      for (const f of files) await addPurchaseAttachment(purchaseId, f);
      toast.success(getState().twoStage ? t("apSavedPending") : t("save"));
      void navigate({ to: "/bills/$id", params: { id: purchaseId } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl pb-24" data-purchase-invoice>
      <datalist id="purchase-job-items">
        {jobItems.map((j) => (
          <option key={j.id} value={j.name} />
        ))}
      </datalist>
      <PageHeader
        title={editId ? t("apEditBill") : t("addPurchase")}
        action={
          <Button variant="outline" asChild>
            <Link to="/bills">{t("backToBills")}</Link>
          </Button>
        }
      />
        <div className="space-y-4">
          <Section
            title={t("invoiceDetails")}
            data-sec="details"
            action={
              canUseAi(profile) && (
                <>
                  <input
                    ref={photoRef}
                    className="hidden"
                    type="file"
                    accept="image/*,application/pdf"
                    multiple
                    data-photo-input
                    onChange={(e) => void readPhotos(e.target.files)}
                  />
                  <Button type="button" size="sm" variant="outline" disabled={reading} data-read-photo title={t("readFromPhotoHint")} onClick={() => photoRef.current?.click()}>
                    {reading ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <Camera className="me-1 h-4 w-4" />}
                    {reading ? t("photoReading") : t("readFromPhoto")}
                  </Button>
                </>
              )
            }
          >
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label>{t("supplier")}</Label>
              <select className={`mt-1 ${selectCls}`} value={supplierId} data-f="supplier" onChange={(e) => chooseSupplier(e.target.value)}>
                <option value="">{t("supplier")}</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.kind === "service" ? ` (${t("serviceTag")})` : ""}
                  </option>
                ))}
              </select>
              {isService && <p className="mt-1 text-xs text-muted-foreground" data-service-hint>{t("kindServiceHint")}</p>}
            </div>
            <div>
              <Label>{t("date")}</Label>
              <Input type="date" className="mt-1" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div>
              <Label>{t("supplierInvoiceNo")}</Label>
              <Input className="mt-1" value={invoiceNo} data-f="invoiceNo" placeholder={t("optional")} onChange={(e) => setInvoiceNo(e.target.value)} />
            </div>
          </div>

          {canUseAi(profile) && !read && <p className="mt-3 text-xs text-muted-foreground">{t("readFromPhotoHint")}</p>}

          {read && (
            <div className="mt-3 space-y-1 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm" data-read-summary>
              <div>
                {t("photoReadSummary")
                  .replace("{n}", String(read.lines))
                  .replace("{m}", String(read.matched))
                  .replace("{k}", String(read.lines - read.matched))}
              </div>
              {read.supplier && !read.supplierFound && (
                <div className="text-warning" data-read-supplier>
                  {t("photoSupplierUnknown").replace("{name}", read.supplier)}
                </div>
              )}
              {read.total > 0 && usedRows.length > 0 && Math.abs(read.total - readCheck) > 1 && (
                <div className="text-destructive" data-read-mismatch>
                  {t("photoTotalDiffers").replace("{printed}", fmtMoney(read.total)).replace("{table}", fmtMoney(readCheck))}
                </div>
              )}
              {read.total > 0 && Math.abs(read.total - readCheck) <= 1 && (
                <div className="text-success" data-read-match>
                  {t("photoTotalMatches")}
                </div>
              )}
            </div>
          )}
          </Section>

          {/* The invoice table: a grid, like the spreadsheet it replaces. */}
          <Section title={t("invoiceLines")} flush data-sec="lines">
            <div className={`hidden border-b bg-muted text-xs font-semibold text-muted-foreground md:grid ${LINE_GRID}`} data-grid-head>
              {["#", t("itemCol"), t("chargeTo"), t("quantity"), t("unitCol"), t("price"), t("lineTotal"), ""].map((h, i) => (
                <span key={i} className={`px-3 py-2.5 md:border-s md:first:border-s-0 ${i === 0 ? "text-center" : ""}`}>
                  {h}
                </span>
              ))}
            </div>
            <div className="divide-y max-md:space-y-2 max-md:divide-y-0 max-md:p-2">
              {rows.map((r, idx) => {
                const item = r.dest === STOCK ? itemOf(r.itemId) : undefined;
                const bar = isBar(item);
                const len = bar ? (r.len ?? barMetres(item!)) : 0;
                const eff = effective(r, item);
                const asBars = bar && r.inM ? metresAsBars(r.quantity, len) : null;
                const lineTotal = eff.quantity * eff.price;
                return (
                  <div
                    key={r.key}
                    className={`max-md:rounded-lg max-md:border max-md:p-3 ${r.ai && r.dest === STOCK && (!r.itemId || r.ai.how === "guess") ? "bg-warning/10" : "md:even:bg-muted/25"}`}
                    data-pline={idx}
                    data-ai-match={r.ai?.how}
                  >
                    <div className={`grid grid-cols-2 gap-2 md:gap-0 ${LINE_GRID}`}>
                      <span className={`${cell} hidden justify-center text-sm font-semibold text-muted-foreground md:flex`}>{idx + 1}</span>
                      <div className={`${cell} col-span-2 md:col-span-1 [&>div]:w-full`}>
                        {r.dest === STOCK ? (
                          <ItemCell
                            row={r}
                            idx={idx}
                            items={inventory}
                            onPick={(id) => {
                              const it = itemOf(id);
                              setRow(idx, { itemId: id, text: "", newItem: undefined, ...(r.price === 0 && it && !isBar(it) && it.purchasePrice > 0 ? { price: it.purchasePrice } : {}) });
                              focusCell(`${idx}-qty`);
                            }}
                            onText={(text) => setRow(idx, { text, itemId: "" })}
                            onNew={(name) => {
                              const cat = categories[0] ?? "";
                              const u = unitFor(cat);
                              // The unit printed on the invoice wins over the category's usual one.
                              const printed = r.ai ? UNITS.find((x) => x === r.ai!.unit.trim()) : undefined;
                              const unit = printed ?? (r.ai?.unit && !isMetreUnit(r.ai.unit) ? "قطعة" : u.unit);
                              setRow(idx, { newItem: { name, category: cat, unit, length: unit === BAR ? (u.length ?? 6000) : 0 } });
                            }}
                          />
                        ) : (
                          <Input
                            value={r.text}
                            className={inCell}
                            data-cell={`${idx}-item`}
                            list={r.dest !== PENDING && r.dest !== OVERHEAD ? "purchase-job-items" : undefined}
                            placeholder={t("jobLinePlaceholder")}
                            onChange={(e) => {
                              const text = e.target.value;
                              const j = jobItems.find((x) => x.name === text.trim());
                              setRow(idx, { text, ...(j && r.price === 0 && j.purchasePrice > 0 ? { price: j.purchasePrice } : {}) });
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                focusCell(`${idx}-qty`);
                              }
                            }}
                          />
                        )}
                      </div>
                      <div className={cell}>
                      <select
                        className={`${selectCls} ${inCell}`}
                        value={r.dest}
                        data-f="dest"
                        aria-label={t("chargeTo")}
                        onChange={(e) => setRow(idx, { dest: e.target.value })}
                      >
                        {!isService && <option value={STOCK}>{t("destStock")}</option>}
                        <option value={PENDING}>{t("destPendingJob")}</option>
                        <option value={OVERHEAD}>{t("destOverhead")}</option>
                        {jobs.length > 0 && (
                          <optgroup label={t("destJob")}>
                            {jobs.map((j) => (
                              <option key={j.id} value={j.id}>
                                {j.label}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                      </div>
                      <div className={cell}>
                      <Input
                        type="number"
                        min="0"
                        step="any"
                        className={`tabular-nums ${inCell}`}
                        data-cell={`${idx}-qty`}
                        data-f="qty"
                        value={r.quantity || ""}
                        aria-label={t("quantity")}
                        placeholder={t("quantity")}
                        onChange={(e) => setRow(idx, { quantity: Number(e.target.value) })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            focusCell(`${idx}-price`);
                          }
                        }}
                      />
                      </div>
                      <span className={`${cell} self-center text-sm text-muted-foreground md:px-3`} data-unit>
                        {bar ? (r.inM ? t("metresWord") : BAR) : (item?.unit ?? "")}
                      </span>
                      <div className={cell}>
                      <Input
                        type="number"
                        min="0"
                        step="any"
                        className={`tabular-nums ${inCell}`}
                        data-cell={`${idx}-price`}
                        data-f={bar ? "ppm" : "price"}
                        value={(bar ? r.ppm : r.price) || ""}
                        placeholder={bar ? t("pricePerMetre") : t("price")}
                        aria-label={bar ? t("pricePerMetre") : t("price")}
                        onChange={(e) => setRow(idx, bar ? { ppm: Number(e.target.value) } : { price: Number(e.target.value) })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            nextLine(idx);
                          }
                        }}
                      />
                      </div>
                      <span className={`${cell} self-center text-sm font-semibold tabular-nums md:px-3`} data-line-total>
                        {fmtMoney(lineTotal)}
                      </span>
                      <div className={`${cell} justify-center`}>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("delete")}
                        onClick={() => setRows((cur) => (cur.length > 1 ? cur.filter((_, i) => i !== idx) : [blankRow(defaultDest)]))}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                      </div>
                    </div>

                    {/* What belongs to this line but not in a column. */}
                    <div className="space-y-2 empty:hidden max-md:mt-2 md:border-t md:border-dashed md:px-3 md:py-2 md:ps-14">

                    {r.ai && (r.ai.how === "guess" || r.ai.how === "none" || !r.itemId) && (
                      <div className="text-xs text-muted-foreground" data-ai-printed>
                        {r.ai.how === "guess" && r.itemId ? t("photoGuessCheck") : t("photoNoMatch")} — {t("photoPrinted")}:{" "}
                        <bdi>{[r.ai.code, r.ai.name, r.ai.unit].filter(Boolean).join(" · ")}</bdi>
                      </div>
                    )}

                    {r.dest === PENDING && (
                      <div >
                        <Input
                          value={r.jobNote}
                          data-f="jobNote"
                          className="max-w-sm"
                          placeholder={t("pendingJobPh")}
                          onChange={(e) => setRow(idx, { jobNote: e.target.value })}
                        />
                      </div>
                    )}

                    {r.dest === OVERHEAD && (
                      <div >
                        <select
                          className={`${selectCls} max-w-sm`}
                          value={r.category}
                          data-f="category"
                          onChange={(e) => setRow(idx, { category: e.target.value })}
                        >
                          <option value="">{t("chooseExpenseItem")}</option>
                          {expenseCategories.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {r.newItem && (
                      <div className="flex flex-wrap items-end gap-2 rounded-md border border-dashed p-2" data-new-item>
                        <div className="min-w-[10rem] flex-1">
                          <Label className="text-xs">{t("itemName")}</Label>
                          <Input value={r.newItem.name} data-f="newName" onChange={(e) => setRow(idx, { newItem: { ...r.newItem!, name: e.target.value } })} />
                        </div>
                        <div>
                          <Label className="text-xs">{t("category")}</Label>
                          <select
                            className={selectCls}
                            value={r.newItem.category}
                            data-f="newCategory"
                            onChange={(e) => {
                              const u = unitFor(e.target.value);
                              setRow(idx, { newItem: { ...r.newItem!, category: e.target.value, unit: u.unit, length: u.length ?? r.newItem!.length } });
                            }}
                          >
                            {categories.length === 0 && <option value="">—</option>}
                            {categories.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <Label className="text-xs">{t("unitCol")}</Label>
                          <select className={selectCls} value={r.newItem.unit} data-f="newUnit" onChange={(e) => setRow(idx, { newItem: { ...r.newItem!, unit: e.target.value } })}>
                            {UNITS.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </select>
                        </div>
                        {r.newItem.unit === BAR && (
                          <div className="w-24">
                            <Label className="text-xs">{t("barLengthMm")}</Label>
                            <Input type="number" value={r.newItem.length || ""} data-f="newLength" onChange={(e) => setRow(idx, { newItem: { ...r.newItem!, length: Number(e.target.value) } })} />
                          </div>
                        )}
                        <Button size="sm" data-new-item-save onClick={() => saveNewItem(idx)}>
                          {t("addToStock")}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRow(idx, { newItem: undefined })}>
                          {t("cancel")}
                        </Button>
                      </div>
                    )}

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
                              onClick={() => setRow(idx, { inM: m })}
                            >
                              {m ? t("metresWord") : BAR}
                            </button>
                          ))}
                        </div>
                        <span className="text-muted-foreground">{t("barLenM")}</span>
                        <Input type="number" step="0.5" data-f="len" className="h-7 w-20" value={len} onChange={(e) => setRow(idx, { len: Number(e.target.value) })} />
                        <span className="text-muted-foreground" data-bar-total>
                          {t("barLineTotal")
                            .replace("{bars}", String(Math.round(eff.quantity * 1000) / 1000))
                            .replace("{len}", String(len))
                            .replace("{ppm}", fmtMoney(r.ppm ?? 0))
                            .replace("{total}", fmtMoney(lineTotal))}
                        </span>
                        {asBars && !asBars.whole && r.quantity > 0 && (
                          <span className="w-full text-warning" data-not-whole>
                            {t("notWholeBars").replace("{m}", String(r.quantity)).replace("{a}", String(asBars.lower)).replace("{b}", String(asBars.upper))}
                          </span>
                        )}
                      </div>
                    )}
                    </div>
                  </div>
                );
              })}
              {/* A short invoice still looks like a table. */}
              {rows.length < 3 &&
                Array.from({ length: 3 - rows.length }, (_, i) => (
                  <div key={`filler-${i}`} aria-hidden className={`hidden ${LINE_GRID} md:grid md:even:bg-muted/25`} data-filler-row>
                    {Array.from({ length: 8 }, (_, c) => (
                      <span key={c} className={`${cell} justify-center text-sm text-muted-foreground/40`}>
                        {c === 0 ? rows.length + i + 1 : ""}
                      </span>
                    ))}
                  </div>
                ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-b-lg border-t bg-muted/20 px-3 py-2">
              <Button size="sm" variant="outline" data-add-line onClick={() => addRow()}>
                <Plus className="me-1 h-3.5 w-3.5" /> {t("addItem")}
              </Button>
              <span className="text-xs text-muted-foreground">{t("enterForNextLine")}</span>
            </div>
          </Section>

          {/* Under the table: payment and notes, and the invoice summary. */}
          <div className="grid items-start gap-4 md:grid-cols-2">
            <Section title={t("paymentAndNotes")} data-sec="payment">
            <div className="space-y-3">
              {!editId && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>{t("paid")}</Label>
                  <Input type="number" min="0" step="0.01" value={paid || ""} onChange={(e) => setPaid(Number(e.target.value))} />
                </div>
                <AccountSelect label={t("paidFrom")} value={accountId} onChange={setAccountId} />
              </div>
              )}
              <div>
                <Label>{t("notes")}</Label>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>
            </div>
            </Section>
            <div className="order-first md:order-none">
            <Section title={t("invoiceSummary")} data-sec="summary">
            <div className="divide-y text-sm [&>*]:py-2.5 [&>*:first-child]:pt-0" data-invoice-totals>
              {usedRows.length > 0 ? (
                <>
                  <div className="flex items-center justify-between">
                    <span>{t("subtotal")}</span>
                    <span className="tabular-nums" data-subtotal>{fmtMoney(totals.sub)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="pi-discount">{t("discount")}</Label>
                    <Input
                      id="pi-discount"
                      type="number"
                      min="0"
                      step="0.01"
                      className="h-8 w-32"
                      data-f="discount"
                      value={discount || ""}
                      onChange={(e) => setDiscount(Number(e.target.value))}
                    />
                  </div>
                  <label className="flex cursor-pointer items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <input type="checkbox" checked={taxInvoice} data-f="taxInvoice" onChange={(e) => setTaxInvoice(e.target.checked)} />
                      {t("taxInvoice")}
                    </span>
                    <span className="tabular-nums" data-vat>{taxInvoice ? fmtMoney(totals.vat) : "—"}</span>
                  </label>
                </>
              ) : (
                <div>
                  <Label>{t("totalAmount")}</Label>
                  <Input type="number" min="0" step="0.01" data-f="total" value={manualTotal || ""} onChange={(e) => setManualTotal(Number(e.target.value))} />
                  <p className="mt-1 text-xs text-muted-foreground">{t("totalWithoutLinesHint")}</p>
                </div>
              )}
              <div className="flex items-center justify-between !border-t-2 !border-foreground/20 !pt-3 text-xl font-bold">
                <span>{t("total")}</span>
                <span className="tabular-nums" data-total>{fmtMoney(total)}</span>
              </div>
            </div>
            </Section>
            </div>
          </div>

          {/* The supplier's own file, when there is one (an edited invoice keeps its files on its page). */}
          {!editId && (
          <Section
            title={t("breakdown")}
            hint={t("breakdownHint")}
            data-sec="files"
            action={
              <>
                <input ref={inputRef} className="hidden" type="file" accept=".pdf,.xls,.xlsx,image/*" multiple onChange={(e) => addFiles(e.target.files)} />
                <Button type="button" variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
                  <Upload className="me-1 h-4 w-4" /> {t("attach")}
                </Button>
              </>
            }
          >
            {files.length === 0 ? (
              <p className="text-center text-xs text-muted-foreground">{t("noFilesYet")}</p>
            ) : (
              <ul className="space-y-2">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-3 rounded-md bg-muted/50 px-3 py-2 text-sm">
                    <span className="min-w-0 truncate">
                      <FileText className="me-2 inline h-4 w-4" />
                      {f.name} <span className="text-muted-foreground">· {fileSize(f.size)}</span>
                    </span>
                    <Button type="button" size="icon" variant="ghost" onClick={() => setFiles(files.filter((_, x) => x !== i))}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          )}
        </div>
        <div className="sticky bottom-0 z-10 -mx-4 mt-4 flex items-center justify-between gap-3 border-t-2 border-border bg-card px-4 py-3 shadow-[0_-6px_16px_-8px_rgba(0,0,0,0.15)]">
          <div className="text-sm">
            {t("total")}: <span className="text-xl font-bold tabular-nums">{fmtMoney(total)}</span>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" asChild>
              <Link to="/bills">{t("cancel")}</Link>
            </Button>
            <Button disabled={busy} data-purchase-save onClick={submit}>
              {t("save")}
            </Button>
          </div>
        </div>
    </div>
  );
}
