import { useMemo, useRef, useState } from "react";
import { Download, Eye, FileText, Plus, Printer, Trash2, Upload } from "lucide-react";
import { getState, useStore } from "@/lib/store";
import {
  addPurchaseAttachment,
  addSupplierPayment,
  deletePurchaseAttachment,
  deletePurchase,
  deleteSupplierPayment,
  getAttachmentUrl,
  removeSupplierAllocation,
} from "@/lib/db";
import { useLang, useT } from "@/lib/i18n";
import { printHtml, supplierVoucherHtml } from "@/lib/print-vouchers";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { AccountSelect } from "@/components/AccountSelect";
import { PurchaseLines } from "@/components/PurchaseLines";
import { ApplyAdvanceDialog } from "@/components/AdvancePayments";
import { supplierAdvanceLeft } from "@/lib/prepayments";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Link, useNavigate } from "@tanstack/react-router";
import { PageHeader, Section } from "@/components/ui-bits";
import { confirmDialog } from "@/lib/confirm";
import { toast } from "sonner";
import type { PurchaseAttachment } from "@/lib/types";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = ["pdf", "xls", "xlsx", "jpg", "jpeg", "png", "webp"];

const isSupported = (file: File) => {
  const ext = file.name.split(".").pop()?.toLowerCase();
  return ext !== undefined && ACCEPTED_EXTENSIONS.includes(ext);
};

const fileSize = (size: number) =>
  `${(size / 1024 / 1024).toFixed(size < 1024 * 1024 ? 1 : 2)} MB`;

/** One invoice: its lines, payments and attached breakdown files. */
export function BillView({ id }: { id: string }) {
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
  // Parts of advances to this supplier applied to this bill (0072), and what is left of them.
  const st = useStore((s) => s);
  const allocs = useMemo(() => (st.supplierPaymentAllocations ?? []).filter((a) => a.purchaseId === id), [st.supplierPaymentAllocations, id]);
  const advanceLeft = useMemo(() => (purchase ? supplierAdvanceLeft(st, purchase.supplierId) : 0), [st, purchase]);
  const [applying, setApplying] = useState(false);

  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(todayISO());
  const [accountId, setAccountId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const navigate = useNavigate();
  const supplier = suppliers.find((s) => s.id === purchase?.supplierId);

  if (!purchase)
    return (
      <div className="card-surface p-6 text-center text-sm text-muted-foreground" data-bill-missing>
        {t("billNotFound")}{" "}
        <Link to="/bills" className="text-primary underline">
          {t("backToBills")}
        </Link>
      </div>
    );

  const remove = async () => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deletePurchase(purchase.id);
      void navigate({ to: "/bills" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const undoAllocation = async (allocationId: string) => {
    if (!(await confirmDialog(t("removeAllocationConfirm")))) return;
    try {
      await removeSupplierAllocation(allocationId);
      toast.success(t("allocationRemoved"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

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
      toast.error(t("onlyPhotoPdfXls"));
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
    <div className="mx-auto max-w-5xl" data-bill-page>
      <PageHeader
        title={supplier?.name ?? "—"}
        subtitle={fmtDate(purchase.date)}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link to="/bills">{t("backToBills")}</Link>
            </Button>
            <Button variant="ghost" size="icon" aria-label={t("delete")} data-delete-bill onClick={remove}>
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          </div>
        }
      />
      <div className="mb-3 flex flex-wrap gap-2 text-sm text-muted-foreground">
        {purchase.invoiceNo && (
          <span dir="auto">
            {t("invoiceNoShort")} {purchase.invoiceNo}
          </span>
        )}
        {supplier?.kind === "service" && <span className="rounded bg-muted px-1.5 text-xs">{t("serviceTag")}</span>}
        {purchase.isOpening && <span className="rounded bg-muted px-1.5 text-xs">{t("openingBalanceTag")}</span>}
        {purchase.notes && <span className="whitespace-pre-line">{purchase.notes}</span>}
      </div>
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

        <div className="mt-4 space-y-4">
        <PurchaseLines purchase={purchase} />

        <Section title={t("payments")} flush data-sec="payments">
          {allocs.length > 0 && (
            <ul className="divide-y border-b text-sm" data-bill-allocations>
              {allocs.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="text-muted-foreground">
                    {fmtDate(a.date)} · {t("fromAdvance")}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="font-semibold tabular-nums text-success">{fmtMoney(a.amount)}</span>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => undoAllocation(a.id)}>
                      {t("cancel")}
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {payments.length === 0 ? (
            allocs.length === 0 && <div className="p-4 text-center text-sm text-muted-foreground">{t("empty")}</div>
          ) : (
            <ul className="divide-y text-sm">
              <li className="hidden grid-cols-[minmax(8rem,1fr)_minmax(8rem,1fr)_9rem_6rem] bg-muted text-xs font-semibold text-muted-foreground md:grid">
                {[t("date"), t("paidFrom"), t("amount"), ""].map((h, i) => (
                  <span key={i} className="px-3 py-2.5 md:border-s md:first:border-s-0">
                    {h}
                  </span>
                ))}
              </li>
              {payments.map((p) => (
                <li
                  key={p.id}
                  className="grid grid-cols-[1fr_auto] items-center gap-x-3 px-3 py-2 md:grid-cols-[minmax(8rem,1fr)_minmax(8rem,1fr)_9rem_6rem] md:gap-0 md:px-0 md:py-0 md:even:bg-muted/25"
                >
                  <span className="tabular-nums md:border-s md:px-3 md:py-3 md:first:border-s-0">{fmtDate(p.date)}</span>
                  <span className="text-xs text-muted-foreground max-md:col-start-1 max-md:row-start-2 md:border-s md:px-3 md:py-3 md:text-sm">
                    {p.accountId ? (accounts.find((a) => a.id === p.accountId)?.name ?? "—") : t("noAccount")}
                  </span>
                  <span className="font-semibold tabular-nums text-success max-md:col-start-2 max-md:row-start-1 md:border-s md:px-3 md:py-3">{fmtMoney(p.amount)}</span>
                  <div className="flex shrink-0 items-center justify-center max-md:col-start-2 max-md:row-start-2 md:border-s md:py-1.5">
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
                      onClick={() => deleteSupplierPayment(p.id)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {/* A new payment. */}
          <div className="rounded-b-lg border-t bg-muted/20 p-4" data-add-payment>
            {advanceLeft > 0.005 && remaining > 0.005 && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed bg-card p-2.5 text-sm">
                <span className="text-muted-foreground">{t("advanceAvailable")}: {fmtMoney(advanceLeft)}</span>
                <Button size="sm" variant="outline" data-apply-advance onClick={() => setApplying(true)}>
                  {t("applyAdvance")}
                </Button>
              </div>
            )}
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
          <ApplyAdvanceDialog party="supplier" partyId={purchase.supplierId} targetId={purchase.id} open={applying} onClose={() => setApplying(false)} />
        </Section>

        <Section
          title={t("breakdown")}
          data-sec="files"
          action={
            <div>
              <input
                ref={inputRef}
                className="hidden"
                type="file"
                accept=".pdf,.xls,.xlsx,image/*"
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
          }
        >
          {attachments.length === 0 ? (
            <div className="text-center text-sm text-muted-foreground">{t("noFilesYet")}</div>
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
                      {fileSize(a.size)}
                      {a.uploadedAt ? ` · ${fmtDate(a.uploadedAt)}` : ""}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button size="icon" variant="outline" onClick={() => openFile(a)}>
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={() => openFile(a, true)}
                    >
                      <Download className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => deletePurchaseAttachment(a)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
        </div>
    </div>
  );
}
