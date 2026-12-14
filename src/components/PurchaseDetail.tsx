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
} from "@/lib/db";
import { useLang, useT } from "@/lib/i18n";
import { printHtml, supplierVoucherHtml } from "@/lib/print-vouchers";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { AccountSelect } from "@/components/AccountSelect";
import { PurchaseLines } from "@/components/PurchaseLines";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Link, useNavigate } from "@tanstack/react-router";
import { PageHeader } from "@/components/ui-bits";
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
    <div className="mx-auto max-w-4xl" data-bill-page>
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

        <PurchaseLines purchase={purchase} />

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

    </div>
  );
}
