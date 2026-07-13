import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useRef, useState, type RefObject } from "react";
import { Download, Eye, FileText, Plus, Trash2, Upload } from "lucide-react";
import { useStore, setState, uid } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui-bits";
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
import type { OrderAttachment } from "@/lib/types";

export const Route = createFileRoute("/orders")({
  component: OrdersPage,
});

// Attachments are persisted in localStorage in V1, where base64 expansion leaves
// limited reliable room for other workshop data.
const MAX_FILE_SIZE = 2 * 1024 * 1024;
const MAX_DOCUMENTS_SIZE = 3 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = ["pdf", "xls", "xlsx"];

type DraftAttachment = Omit<OrderAttachment, "id" | "uploadedAt">;

function isSupported(file: File) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  return extension !== undefined && ACCEPTED_EXTENSIONS.includes(extension);
}

function readAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function documentLabel(kind: OrderAttachment["kind"]) {
  return kind === "quotation" ? "Quotation" : "Drawing";
}

function fileSize(size: number) {
  return `${(size / 1024 / 1024).toFixed(size < 1024 * 1024 ? 1 : 2)} MB`;
}

function OrdersPage() {
  const t = useT();
  const orders = useStore((s) => s.orders);
  const customers = useStore((s) => s.customers);
  const [open, setOpen] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);

  const sortedOrders = useMemo(
    () => [...orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [orders],
  );
  const customerName = (customerId: string) =>
    customers.find((customer) => customer.id === customerId)?.name ?? "—";

  return (
    <div>
      <PageHeader
        title={t("orders")}
        action={
          <Button onClick={() => setOpen(true)} disabled={customers.length === 0}>
            <Plus className="h-4 w-4 me-1" /> New job
          </Button>
        }
      />

      <p className="mb-4 text-sm text-muted-foreground">
        One order represents one job. Keep its client details, quotation, and drawings
        together. PDF, XLS, and XLSX files are stored on this device for V1.
      </p>

      {customers.length === 0 && (
        <div className="card-surface mb-4 p-3 text-sm text-muted-foreground">
          Add a customer before creating a job.
        </div>
      )}

      {sortedOrders.length === 0 ? (
        <div className="card-surface">
          <EmptyState>No jobs yet.</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">Reference</th>
                <th className="p-3 text-start">Client</th>
                <th className="p-3 text-start">Mobile</th>
                <th className="p-3 text-start">Date</th>
                <th className="p-3 text-start">Items</th>
                <th className="p-3 text-start">Area</th>
                <th className="p-3 text-start">Amount</th>
                <th className="p-3 text-start">Documents</th>
                <th className="p-3 text-start" />
              </tr>
            </thead>
            <tbody>
              {sortedOrders.map((order) => {
                const customer = customers.find((item) => item.id === order.customerId);
                const attachments = order.attachments ?? [];
                return (
                  <tr key={order.id} className="border-t border-border">
                    <td className="p-3 font-semibold">{order.number}</td>
                    <td className="p-3">{customerName(order.customerId)}</td>
                    <td className="p-3 text-muted-foreground">{customer?.mobile || "—"}</td>
                    <td className="p-3 text-muted-foreground">{fmtDate(order.date)}</td>
                    <td className="p-3">{order.itemCount ?? order.items.reduce((count, item) => count + item.quantity, 0)}</td>
                    <td className="p-3">{order.totalArea ?? 0} m²</td>
                    <td className="p-3 font-medium">{fmtMoney(order.total)}</td>
                    <td className="p-3">
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <FileText className="h-3.5 w-3.5" /> {attachments.length}
                      </span>
                    </td>
                    <td className="p-3">
                      <Button size="sm" variant="outline" onClick={() => setViewId(order.id)}>
                        <Eye className="h-4 w-4 me-1" /> {t("view")}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <NewDocumentSetDialog open={open} setOpen={setOpen} />
      <DocumentSetDetail id={viewId} onClose={() => setViewId(null)} />
    </div>
  );
}

function NewDocumentSetDialog({ open, setOpen }: { open: boolean; setOpen: (open: boolean) => void }) {
  const customers = useStore((s) => s.customers);
  const [customerId, setCustomerId] = useState("");
  const [date, setDate] = useState(todayISO());
  const [itemCount, setItemCount] = useState(0);
  const [totalArea, setTotalArea] = useState(0);
  const [totalAmount, setTotalAmount] = useState(0);
  const [notes, setNotes] = useState("");
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [kind, setKind] = useState<OrderAttachment["kind"]>("quotation");
  const inputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setCustomerId(customers[0]?.id ?? "");
    setDate(todayISO());
    setItemCount(0);
    setTotalArea(0);
    setTotalAmount(0);
    setNotes("");
    setAttachments([]);
    setKind("quotation");
  };

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) reset();
  };

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    const selected = Array.from(files);
    if (selected.some((file) => !isSupported(file))) {
      toast.error("Only PDF, XLS, and XLSX documents can be attached.");
      return;
    }
    if (selected.some((file) => file.size > MAX_FILE_SIZE)) {
      toast.error("Each document must be 2 MB or smaller.");
      return;
    }
    const selectedSize = selected.reduce((total, file) => total + file.size, 0);
    const currentSize = attachments.reduce((total, file) => total + file.size, 0);
    if (currentSize + selectedSize > MAX_DOCUMENTS_SIZE) {
      toast.error("A document set can contain up to 3 MB of files.");
      return;
    }
    try {
      const next = await Promise.all(
        selected.map(async (file) => ({
          name: file.name,
          dataUrl: await readAsDataUrl(file),
          size: file.size,
          type: file.type,
          kind,
        })),
      );
      setAttachments((current) => [...current, ...next]);
    } catch {
      toast.error("The selected document could not be read.");
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const submit = () => {
    if (!customerId) {
      toast.error("Choose a client first.");
      return;
    }
    if ([itemCount, totalArea, totalAmount].some((value) => !Number.isFinite(value) || value < 0)) {
      toast.error("Job totals must be zero or greater.");
      return;
    }
    const now = new Date().toISOString();
    const id = uid();
    setState((state) => ({
      ...state,
      orders: [
        ...state.orders,
        {
          id,
          number: `DOC-${String(state.orders.length + 1).padStart(4, "0")}`,
          customerId,
          date,
          items: [],
          itemCount,
          totalArea,
          total: totalAmount,
          paid: 0,
          status: "quotation",
          notes,
          createdAt: now,
          statusHistory: [{ status: "quotation", at: now }],
          attachments: attachments.map((attachment) => ({
            ...attachment,
            id: uid(),
            uploadedAt: now,
          })),
        },
      ],
    }));
    setOpen(false);
    reset();
    toast.success("Job saved.");
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New job</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Client</Label>
              <Select value={customerId} onValueChange={setCustomerId}>
                <SelectTrigger><SelectValue placeholder="Choose client" /></SelectTrigger>
                <SelectContent>
                  {customers.map((customer) => (
                    <SelectItem key={customer.id} value={customer.id}>{customer.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Date</Label>
              <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </div>
          </div>

          <div className="rounded-lg border bg-muted/20 p-4">
            <div className="mb-3">
              <h2 className="font-semibold">Job totals</h2>
              <p className="text-xs text-muted-foreground">
                These figures apply to this one job and its attached quotation and drawings.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label>Total number of items</Label>
                <Input type="number" min="0" value={itemCount} onChange={(event) => setItemCount(Number(event.target.value))} />
              </div>
              <div>
                <Label>Total area (m²)</Label>
                <Input type="number" min="0" step="0.01" value={totalArea} onChange={(event) => setTotalArea(Number(event.target.value))} />
              </div>
              <div>
                <Label>Total amount</Label>
                <Input type="number" min="0" step="0.01" value={totalAmount} onChange={(event) => setTotalAmount(Number(event.target.value))} />
              </div>
            </div>
          </div>

          <DocumentUploader
            attachments={attachments}
            kind={kind}
            inputRef={inputRef}
            onKindChange={setKind}
            onFiles={addFiles}
            onRemove={(index) => setAttachments((current) => current.filter((_, itemIndex) => itemIndex !== index))}
          />

          <div>
            <Label>Notes</Label>
            <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={submit}>Save documents</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DocumentUploader({
  attachments,
  kind,
  inputRef,
  onKindChange,
  onFiles,
  onRemove,
}: {
  attachments: DraftAttachment[];
  kind: OrderAttachment["kind"];
  inputRef: RefObject<HTMLInputElement | null>;
  onKindChange: (kind: OrderAttachment["kind"]) => void;
  onFiles: (files: FileList | null) => void;
  onRemove: (index: number) => void;
}) {
  return (
    <div className="rounded-lg border border-dashed border-border p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Label>Document type</Label>
          <Select
            value={kind}
            onValueChange={(value) =>
              onKindChange(value as OrderAttachment["kind"])
            }
          >
            <SelectTrigger className="mt-1 w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="quotation">Quotation</SelectItem>
              <SelectItem value="drawing">Drawing</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <input
            ref={inputRef}
            className="hidden"
            type="file"
            accept=".pdf,.xls,.xlsx,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            multiple
            onChange={(event) => void onFiles(event.target.files)}
          />
          <Button type="button" variant="outline" onClick={() => inputRef.current?.click()}>
            <Upload className="me-1 h-4 w-4" /> Attach {documentLabel(kind)}
          </Button>
        </div>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">PDF, XLS, or XLSX. Up to 2 MB each and 3 MB per client document set.</p>
      {attachments.length > 0 && (
        <ul className="mt-3 space-y-2">
          {attachments.map((attachment, index) => (
            <li key={`${attachment.name}-${index}`} className="flex items-center justify-between gap-3 rounded-md bg-muted/50 px-3 py-2 text-sm">
              <span className="min-w-0 truncate"><FileText className="me-2 inline h-4 w-4" />{attachment.name} <span className="text-muted-foreground">· {documentLabel(attachment.kind)} · {fileSize(attachment.size)}</span></span>
              <Button type="button" size="icon" variant="ghost" onClick={() => onRemove(index)} aria-label={`Remove ${attachment.name}`}><Trash2 className="h-4 w-4 text-destructive" /></Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DocumentSetDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const order = useStore((state) => state.orders.find((item) => item.id === id) ?? null);
  const customer = useStore((state) => state.customers.find((item) => item.id === order?.customerId));
  const orderPayments = useStore((state) => state.payments.filter((p) => p.orderId === id));
  const [kind, setKind] = useState<OrderAttachment["kind"]>("quotation");
  const [payAmount, setPayAmount] = useState(0);
  const [payDate, setPayDate] = useState(todayISO());
  const [payNote, setPayNote] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  if (!order) return null;
  const attachments = order.attachments ?? [];
  const paidTotal = orderPayments.reduce((sum, p) => sum + p.amount, 0);
  const remaining = order.total - paidTotal;

  const addPayment = () => {
    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      toast.error("Enter an amount greater than zero.");
      return;
    }
    setState((state) => ({
      ...state,
      payments: [
        ...state.payments,
        { id: uid(), orderId: order.id, amount: payAmount, date: payDate, note: payNote },
      ],
      orders: state.orders.map((o) => o.id === order.id ? { ...o, paid: (o.paid || 0) + payAmount } : o),
    }));
    setPayAmount(0);
    setPayNote("");
    setPayDate(todayISO());
    toast.success("Payment recorded.");
  };

  const removePayment = (paymentId: string) => {
    const p = orderPayments.find((x) => x.id === paymentId);
    if (!p) return;
    setState((state) => ({
      ...state,
      payments: state.payments.filter((x) => x.id !== paymentId),
      orders: state.orders.map((o) => o.id === order.id ? { ...o, paid: Math.max(0, (o.paid || 0) - p.amount) } : o),
    }));
  };

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    const selected = Array.from(files);
    const totalSize = attachments.reduce((total, file) => total + file.size, 0) + selected.reduce((total, file) => total + file.size, 0);
    if (selected.some((file) => !isSupported(file)) || selected.some((file) => file.size > MAX_FILE_SIZE) || totalSize > MAX_DOCUMENTS_SIZE) {
      toast.error("Use PDF, XLS, or XLSX files up to 2 MB each (3 MB total). ");
      return;
    }
    try {
      const now = new Date().toISOString();
      const newAttachments = await Promise.all(selected.map(async (file) => ({ id: uid(), name: file.name, dataUrl: await readAsDataUrl(file), size: file.size, type: file.type, kind, uploadedAt: now })));
      setState((state) => ({ ...state, orders: state.orders.map((item) => item.id === order.id ? { ...item, attachments: [...(item.attachments ?? []), ...newAttachments] } : item) }));
    } catch {
      toast.error("The selected document could not be read.");
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const removeAttachment = (attachmentId: string) => {
    setState((state) => ({ ...state, orders: state.orders.map((item) => item.id === order.id ? { ...item, attachments: (item.attachments ?? []).filter((attachment) => attachment.id !== attachmentId) } : item) }));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{order.number}</DialogTitle></DialogHeader>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="card-surface p-3"><div className="text-xs text-muted-foreground">Client</div><div className="mt-1 font-semibold">{customer?.name ?? "—"}</div><div className="mt-1 text-muted-foreground">{customer?.mobile || "No mobile"}</div><div className="text-muted-foreground">{customer?.address}</div></div>
          <div className="card-surface p-3"><div className="text-xs text-muted-foreground">Job date</div><div className="mt-1 font-semibold">{fmtDate(order.date)}</div>{order.notes && <div className="mt-3 text-muted-foreground">{order.notes}</div>}</div>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-3 text-sm">
          <div className="card-surface p-3"><div className="text-xs text-muted-foreground">Total items</div><div className="mt-1 text-lg font-bold">{order.itemCount ?? order.items.reduce((count, item) => count + item.quantity, 0)}</div></div>
          <div className="card-surface p-3"><div className="text-xs text-muted-foreground">Total area</div><div className="mt-1 text-lg font-bold">{order.totalArea ?? 0} m²</div></div>
          <div className="card-surface p-3"><div className="text-xs text-muted-foreground">Total amount</div><div className="mt-1 text-lg font-bold">{fmtMoney(order.total)}</div></div>
        </div>

        <div className="mt-4">
          <h2 className="mb-2 font-semibold">Payments</h2>
          <div className="grid grid-cols-3 gap-3 text-sm mb-3">
            <div className="card-surface p-3"><div className="text-xs text-muted-foreground">Paid</div><div className="mt-1 text-lg font-bold text-green-600">{fmtMoney(paidTotal)}</div></div>
            <div className="card-surface p-3"><div className="text-xs text-muted-foreground">Remaining</div><div className={`mt-1 text-lg font-bold ${remaining > 0 ? "text-orange-600" : "text-green-600"}`}>{fmtMoney(remaining)}</div></div>
            <div className="card-surface p-3"><div className="text-xs text-muted-foreground">Total</div><div className="mt-1 text-lg font-bold">{fmtMoney(order.total)}</div></div>
          </div>

          <div className="rounded-lg border p-3 mb-3">
            <div className="grid gap-2 sm:grid-cols-4">
              <div className="sm:col-span-1">
                <Label>Amount</Label>
                <Input type="number" min="0" step="0.01" value={payAmount} onChange={(e) => setPayAmount(Number(e.target.value))} />
              </div>
              <div className="sm:col-span-1">
                <Label>Date</Label>
                <Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
              </div>
              <div className="sm:col-span-2">
                <Label>Note</Label>
                <Input value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder="Cash, transfer, etc." />
              </div>
            </div>
            <div className="mt-3 flex justify-end">
              <Button size="sm" onClick={addPayment}><Plus className="h-4 w-4 me-1" /> Record payment</Button>
            </div>
          </div>

          {orderPayments.length === 0 ? (
            <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">No payments recorded yet.</div>
          ) : (
            <ul className="space-y-2">
              {orderPayments.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{fmtMoney(p.amount)}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">{fmtDate(p.date)}{p.note ? ` · ${p.note}` : ""}</div>
                  </div>
                  <Button size="icon" variant="ghost" onClick={() => removePayment(p.id)} aria-label="Remove payment"><Trash2 className="h-4 w-4 text-destructive" /></Button>
                </li>
              ))}
            </ul>
          )}
        </div>


        <div className="mt-4">
          <h2 className="mb-2 font-semibold">Attached documents</h2>
          {attachments.length === 0 ? <div className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">No documents attached yet.</div> : <ul className="space-y-2">{attachments.map((attachment) => <li key={attachment.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"><div className="min-w-0"><div className="truncate font-medium"><FileText className="me-2 inline h-4 w-4" />{attachment.name}</div><div className="mt-1 text-xs text-muted-foreground">{documentLabel(attachment.kind)} · {fileSize(attachment.size)} · {fmtDate(attachment.uploadedAt)}</div></div><div className="flex gap-1"><Button asChild size="icon" variant="outline"><a href={attachment.dataUrl} target="_blank" rel="noreferrer" aria-label={`Open ${attachment.name}`}><Eye className="h-4 w-4" /></a></Button><Button asChild size="icon" variant="outline"><a href={attachment.dataUrl} download={attachment.name} aria-label={`Download ${attachment.name}`}><Download className="h-4 w-4" /></a></Button><Button size="icon" variant="ghost" onClick={() => removeAttachment(attachment.id)} aria-label={`Remove ${attachment.name}`}><Trash2 className="h-4 w-4 text-destructive" /></Button></div></li>)}</ul>}
        </div>

        <div className="mt-4"><DocumentUploader attachments={[]} kind={kind} inputRef={inputRef} onKindChange={setKind} onFiles={addFiles} onRemove={() => undefined} /></div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
