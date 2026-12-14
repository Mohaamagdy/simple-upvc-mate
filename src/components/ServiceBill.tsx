import { useMemo, useState } from "react";
import { Eye, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { addPurchase, addSupplierPayment, deletePurchase } from "@/lib/db";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import type { PurchaseItem } from "@/lib/types";
import { AccountSelect } from "@/components/AccountSelect";
import { PurchaseDetail } from "@/components/PurchaseDetail";
import { jobChoices, useLineDestination } from "@/components/PurchaseLines";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Where a service line goes: a registered job, a job not in the system yet, or overhead. */
type Dest = "job" | "pending" | "overhead";

interface Row {
  description: string;
  amount: number;
  dest: Dest;
  orderId: string;
  jobNote: string;
  category: string;
}

const blank = (dest: Dest = "pending"): Row => ({ description: "", amount: 0, dest, orderId: "", jobNote: "", category: "" });

const selectCls = "mt-1 block h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

/** A bill from a service supplier (transport, installers…): no goods, every line is a cost. */
export function ServiceBillDialog({ supplierId, open, onClose }: { supplierId: string; open: boolean; onClose: () => void }) {
  const t = useT();
  const orders = useStore((s) => s.orders);
  const customers = useStore((s) => s.customers);
  const categories = useStore((s) => s.expenseCategories);
  const accounts = useStore((s) => s.accounts);
  const supplier = useStore((s) => s.suppliers.find((x) => x.id === supplierId));
  const jobs = useMemo(() => jobChoices(orders, customers), [orders, customers]);

  const [date, setDate] = useState(todayISO());
  const [invoiceNo, setInvoiceNo] = useState("");
  const [notes, setNotes] = useState("");
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [paid, setPaid] = useState(0);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setDate(todayISO());
    setInvoiceNo("");
    setNotes("");
    setRows([blank()]);
    setPaid(0);
  };

  const total = rows.reduce((a, r) => a + (r.amount > 0 ? r.amount : 0), 0);
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, x) => (x === i ? { ...r, ...patch } : r)));

  const submit = async () => {
    const used = rows.filter((r) => r.amount > 0);
    if (used.length === 0) {
      toast.error(t("serviceBillNeedsLine"));
      return;
    }
    for (const r of used) {
      if ((r.dest === "job" && !r.orderId) || (r.dest === "pending" && !r.jobNote.trim()) || (r.dest === "overhead" && !r.category)) {
        toast.error(t("serviceLineNeedsDest"));
        return;
      }
    }
    if (paid > 0 && !accountId && accounts.length > 0) {
      toast.error(t("chooseAccount"));
      return;
    }
    const items: PurchaseItem[] = used.map((r) => {
      const description =
        r.description.trim() ||
        (r.dest === "job" ? jobs.find((j) => j.id === r.orderId)?.label ?? "" : r.dest === "pending" ? r.jobNote.trim() : r.category);
      return {
        itemId: null,
        quantity: 1,
        price: r.amount,
        description,
        orderId: r.dest === "job" ? r.orderId : null,
        jobNote: r.dest === "pending" ? r.jobNote.trim() : "",
        expenseCategory: r.dest === "overhead" ? r.category : "",
      };
    });
    setBusy(true);
    try {
      const id = await addPurchase({ supplierId, date, total, notes: notes.trim(), invoiceNo, items });
      if (paid > 0) await addSupplierPayment({ purchaseId: id, amount: paid, date, note: "", accountId });
      toast.success(t("save"));
      reset();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" data-service-bill>
        <DialogHeader>
          <DialogTitle>
            {t("newServiceBill")} — {supplier?.name ?? ""}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>{t("date")}</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div>
              <Label>{t("supplierInvoiceNo")}</Label>
              <Input value={invoiceNo} data-f="invoiceNo" onChange={(e) => setInvoiceNo(e.target.value)} />
            </div>
          </div>

          <div className="space-y-2">
            {rows.map((r, i) => (
              <div key={i} className="rounded-lg border p-3" data-service-row={i}>
                <div className="grid gap-2 sm:grid-cols-[1fr_8rem]">
                  <div>
                    <Label>{t("description")}</Label>
                    <Input
                      value={r.description}
                      data-f="desc"
                      placeholder={t("serviceDescPh")}
                      onChange={(e) => set(i, { description: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label>{t("amount")}</Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={r.amount || ""}
                      data-f="amount"
                      onChange={(e) => set(i, { amount: Number(e.target.value) })}
                    />
                  </div>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-[10rem_1fr]">
                  <div>
                    <Label>{t("chargeTo")}</Label>
                    <select className={selectCls} value={r.dest} data-f="dest" onChange={(e) => set(i, { dest: e.target.value as Dest })}>
                      <option value="job">{t("destJob")}</option>
                      <option value="pending">{t("destPendingJob")}</option>
                      <option value="overhead">{t("destOverhead")}</option>
                    </select>
                  </div>
                  <div>
                    {r.dest === "job" && (
                      <>
                        <Label>{t("job")}</Label>
                        <select className={selectCls} value={r.orderId} data-f="order" onChange={(e) => set(i, { orderId: e.target.value })}>
                          <option value="">{t("chooseJob")}</option>
                          {jobs.map((j) => (
                            <option key={j.id} value={j.id}>
                              {j.label}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                    {r.dest === "pending" && (
                      <>
                        <Label>{t("pendingJobName")}</Label>
                        <Input
                          value={r.jobNote}
                          data-f="jobNote"
                          placeholder={t("pendingJobPh")}
                          onChange={(e) => set(i, { jobNote: e.target.value })}
                        />
                      </>
                    )}
                    {r.dest === "overhead" && (
                      <>
                        <Label>{t("expenseItem")}</Label>
                        <select className={selectCls} value={r.category} data-f="category" onChange={(e) => set(i, { category: e.target.value })}>
                          <option value="">{t("chooseExpenseItem")}</option>
                          {categories.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                  </div>
                </div>
                {rows.length > 1 && (
                  <div className="mt-2 flex justify-end">
                    <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, x) => x !== i))}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                )}
              </div>
            ))}
            <Button size="sm" variant="outline" data-add-service-row onClick={() => setRows([...rows, blank(rows[rows.length - 1]?.dest)])}>
              <Plus className="me-1 h-4 w-4" /> {t("addLine")}
            </Button>
          </div>

          <div className="flex items-center justify-between rounded-lg bg-muted/50 p-3 text-sm">
            <span>{t("total")}</span>
            <span className="text-lg font-bold" data-service-total>
              {fmtMoney(total)}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>{t("paidNow")}</Label>
              <Input type="number" min="0" step="0.01" value={paid || ""} onChange={(e) => setPaid(Number(e.target.value))} />
            </div>
            {paid > 0 && <AccountSelect label={t("paidFrom")} value={accountId} onChange={setAccountId} />}
          </div>
          <div>
            <Label>{t("notes")}</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button disabled={busy} data-service-save onClick={submit}>
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A service supplier's bills: open one to pay it or link its waiting lines. */
export function ServiceBillsDialog({ supplierId, onClose }: { supplierId: string | null; onClose: () => void }) {
  const t = useT();
  const purchases = useStore((s) => s.purchases);
  const supplier = useStore((s) => s.suppliers.find((x) => x.id === supplierId));
  const dest = useLineDestination();
  const [viewId, setViewId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const bills = useMemo(
    () => purchases.filter((p) => p.supplierId === supplierId && !p.isOpening).sort((a, b) => (a.date < b.date ? 1 : -1)),
    [purchases, supplierId],
  );

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deletePurchase(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  if (!supplierId) return null;
  return (
    <>
      <Dialog open={!viewId && !adding} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" data-service-bills>
          <DialogHeader>
            <DialogTitle>
              {t("serviceBills")} — {supplier?.name ?? ""}
            </DialogTitle>
          </DialogHeader>
          <div className="flex justify-end">
            <Button size="sm" data-new-service-bill onClick={() => setAdding(true)}>
              <Plus className="me-1 h-4 w-4" /> {t("newServiceBill")}
            </Button>
          </div>
          {bills.length === 0 ? (
            <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{t("empty")}</div>
          ) : (
            <ul className="space-y-2">
              {bills.map((b) => (
                <li key={b.id} className="rounded-lg border p-3 text-sm" data-service-bill-row={b.id}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium">
                        {fmtDate(b.date)}
                        {b.invoiceNo && <span className="ms-2 text-xs text-muted-foreground" dir="auto">{t("invoiceNoShort")} {b.invoiceNo}</span>}
                      </div>
                      <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                        {b.items.map((it, i) => (
                          <li key={it.id ?? i}>
                            {dest(it)} · {fmtMoney(it.quantity * it.price)}
                          </li>
                        ))}
                        {b.items.length === 0 && b.notes && <li>{b.notes}</li>}
                      </ul>
                    </div>
                    <div className="text-end">
                      <div className="font-semibold">{fmtMoney(b.total)}</div>
                      <div className={`text-xs ${b.total - b.paid > 0.005 ? "text-destructive" : "text-success"}`}>
                        {t("remaining")}: {fmtMoney(b.total - b.paid)}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex justify-end gap-1">
                    <Button size="sm" variant="outline" data-view-bill={b.id} onClick={() => setViewId(b.id)}>
                      <Eye className="me-1 h-4 w-4" /> {t("view")}
                    </Button>
                    <Button size="icon" variant="ghost" onClick={() => remove(b.id)}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
      <ServiceBillDialog supplierId={supplierId} open={adding} onClose={() => setAdding(false)} />
      <PurchaseDetail id={viewId} onClose={() => setViewId(null)} />
    </>
  );
}
