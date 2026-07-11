import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Plus, Trash2, Eye } from "lucide-react";
import { useStore, setState, uid } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/ui-bits";
import { StatusBadge } from "@/components/StatusBadge";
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
import type { Order, OrderItem, OrderStatus } from "@/lib/types";

export const Route = createFileRoute("/orders")({
  component: OrdersPage,
});

const flow: Record<OrderStatus, { next?: OrderStatus; labelKey: string }> = {
  quotation: { next: "approved", labelKey: "approveOrder" },
  approved: { next: "in_production", labelKey: "startProduction" },
  in_production: { next: "ready_for_installation", labelKey: "finishProduction" },
  ready_for_installation: { next: "installing", labelKey: "startInstallation" },
  installing: { next: "completed", labelKey: "finishInstallation" },
  completed: { labelKey: "" },
  cancelled: { labelKey: "" },
};

function OrdersPage() {
  const t = useT();
  const orders = useStore((s) => s.orders);
  const customers = useStore((s) => s.customers);
  const [open, setOpen] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);
  const [filter, setFilter] = useState<OrderStatus | "all">("all");

  const filtered = useMemo(
    () =>
      [...orders]
        .filter((o) => filter === "all" || o.status === filter)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
    [orders, filter],
  );

  const custName = (id: string) =>
    customers.find((c) => c.id === id)?.name ?? "-";

  return (
    <div>
      <PageHeader
        title={t("orders")}
        action={
          <Button
            onClick={() => setOpen(true)}
            disabled={customers.length === 0}
          >
            <Plus className="h-4 w-4 me-1" /> {t("addOrder")}
          </Button>
        }
      />

      <div className="flex flex-wrap gap-2 mb-3">
        {(
          [
            "all",
            "quotation",
            "approved",
            "in_production",
            "ready_for_installation",
            "installing",
            "completed",
            "cancelled",
          ] as const
        ).map((f) => (
          <Button
            key={f}
            size="sm"
            variant={filter === f ? "default" : "outline"}
            onClick={() => setFilter(f as any)}
          >
            {f === "all" ? t("all") : t(f as any)}
          </Button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground bg-muted/50">
              <tr>
                <th className="text-start p-3">{t("orderNumber")}</th>
                <th className="text-start p-3">{t("customer")}</th>
                <th className="text-start p-3">{t("date")}</th>
                <th className="text-start p-3">{t("total")}</th>
                <th className="text-start p-3">{t("paid")}</th>
                <th className="text-start p-3">{t("remaining")}</th>
                <th className="text-start p-3">{t("status")}</th>
                <th className="text-start p-3"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((o) => (
                <tr key={o.id} className="border-t border-border">
                  <td className="p-3 font-semibold">{o.number}</td>
                  <td className="p-3">{custName(o.customerId)}</td>
                  <td className="p-3 text-muted-foreground">{fmtDate(o.date)}</td>
                  <td className="p-3">{fmtMoney(o.total)}</td>
                  <td className="p-3 text-success">{fmtMoney(o.paid)}</td>
                  <td className="p-3 text-destructive">
                    {fmtMoney(o.total - o.paid)}
                  </td>
                  <td className="p-3">
                    <StatusBadge status={o.status} />
                  </td>
                  <td className="p-3">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setViewId(o.id)}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <NewOrderDialog open={open} setOpen={setOpen} />
      <OrderDetail id={viewId} onClose={() => setViewId(null)} />
    </div>
  );
}

function NewOrderDialog({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const t = useT();
  const customers = useStore((s) => s.customers);
  const orders = useStore((s) => s.orders);
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? "");
  const [date, setDate] = useState(todayISO());
  const [paid, setPaid] = useState(0);
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<OrderItem[]>([
    { description: "", quantity: 1, price: 0 },
  ]);

  const total = items.reduce((a, i) => a + i.quantity * i.price, 0);

  const nextNumber = () => {
    const n = orders.length + 1;
    return `ORD-${String(n).padStart(4, "0")}`;
  };

  const submit = () => {
    if (!customerId || items.length === 0) {
      toast.error(t("customer"));
      return;
    }
    const now = new Date().toISOString();
    setState((s) => ({
      ...s,
      orders: [
        ...s.orders,
        {
          id: uid(),
          number: nextNumber(),
          customerId,
          date,
          items,
          total,
          paid,
          status: "quotation",
          notes,
          createdAt: now,
          statusHistory: [{ status: "quotation", at: now }],
        },
      ],
      payments:
        paid > 0
          ? [
              ...s.payments,
              {
                id: uid(),
                orderId: "temp",
                amount: paid,
                date,
                note: "دفعة أولى / Initial",
              },
            ]
          : s.payments,
    }));
    setOpen(false);
    setCustomerId(customers[0]?.id ?? "");
    setDate(todayISO());
    setPaid(0);
    setNotes("");
    setItems([{ description: "", quantity: 1, price: 0 }]);
    toast.success(t("save"));
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("addOrder")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>{t("customer")}</Label>
              <Select value={customerId} onValueChange={setCustomerId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {customers.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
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
            <div className="flex items-center justify-between mb-2">
              <Label>{t("items")}</Label>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setItems([...items, { description: "", quantity: 1, price: 0 }])
                }
              >
                <Plus className="h-3 w-3 me-1" /> {t("addItem")}
              </Button>
            </div>
            <div className="space-y-2">
              {items.map((it, i) => (
                <div key={i} className="grid grid-cols-[1fr_70px_100px_auto] gap-2">
                  <Input
                    placeholder={t("description")}
                    value={it.description}
                    onChange={(e) => {
                      const cp = [...items];
                      cp[i] = { ...it, description: e.target.value };
                      setItems(cp);
                    }}
                  />
                  <Input
                    type="number"
                    value={it.quantity}
                    onChange={(e) => {
                      const cp = [...items];
                      cp[i] = { ...it, quantity: Number(e.target.value) };
                      setItems(cp);
                    }}
                  />
                  <Input
                    type="number"
                    placeholder={t("price")}
                    value={it.price}
                    onChange={(e) => {
                      const cp = [...items];
                      cp[i] = { ...it, price: Number(e.target.value) };
                      setItems(cp);
                    }}
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setItems(items.filter((_, idx) => idx !== i))}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>{t("total")}</Label>
              <Input value={fmtMoney(total)} disabled />
            </div>
            <div>
              <Label>{t("paid")}</Label>
              <Input
                type="number"
                value={paid}
                onChange={(e) => setPaid(Number(e.target.value))}
              />
            </div>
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

function OrderDetail({
  id,
  onClose,
}: {
  id: string | null;
  onClose: () => void;
}) {
  const t = useT();
  const order = useStore((s) => s.orders.find((o) => o.id === id) ?? null);
  const customers = useStore((s) => s.customers);
  const inventory = useStore((s) => s.inventory);
  const payments = useStore((s) => s.payments.filter((p) => p.orderId === id));
  const [payAmount, setPayAmount] = useState(0);
  const [deductItem, setDeductItem] = useState<string>(inventory[0]?.id ?? "");
  const [deductQty, setDeductQty] = useState(1);

  if (!order) return null;
  const customer = customers.find((c) => c.id === order.customerId);
  const next = flow[order.status].next;
  const nextLabel = flow[order.status].labelKey;

  const advance = () => {
    if (!next) return;
    if (!confirm(t("areYouSure"))) return;
    setState((s) => ({
      ...s,
      orders: s.orders.map((o) =>
        o.id === order.id
          ? {
              ...o,
              status: next,
              statusHistory: [
                ...o.statusHistory,
                { status: next, at: new Date().toISOString() },
              ],
            }
          : o,
      ),
    }));
    toast.success(t(next as any));
  };

  const cancel = () => {
    if (!confirm(t("areYouSure"))) return;
    setState((s) => ({
      ...s,
      orders: s.orders.map((o) =>
        o.id === order.id
          ? {
              ...o,
              status: "cancelled",
              statusHistory: [
                ...o.statusHistory,
                { status: "cancelled", at: new Date().toISOString() },
              ],
            }
          : o,
      ),
    }));
  };

  const addPayment = () => {
    if (!payAmount) return;
    setState((s) => ({
      ...s,
      orders: s.orders.map((o) =>
        o.id === order.id ? { ...o, paid: o.paid + payAmount } : o,
      ),
      payments: [
        ...s.payments,
        {
          id: uid(),
          orderId: order.id,
          amount: payAmount,
          date: todayISO(),
          note: "",
        },
      ],
    }));
    setPayAmount(0);
    toast.success(t("addPayment"));
  };

  const doDeduct = () => {
    if (!deductItem || !deductQty) return;
    setState((s) => ({
      ...s,
      inventory: s.inventory.map((i) =>
        i.id === deductItem ? { ...i, quantity: i.quantity - deductQty } : i,
      ),
    }));
    toast.success(t("deductInventory"));
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            {order.number} <StatusBadge status={order.status} />
          </DialogTitle>
        </DialogHeader>

        <div className="grid md:grid-cols-3 gap-3 text-sm">
          <div className="card-surface p-3">
            <div className="text-xs text-muted-foreground">{t("customer")}</div>
            <div className="font-medium mt-1">{customer?.name}</div>
            <div className="text-xs text-muted-foreground">{customer?.mobile}</div>
          </div>
          <div className="card-surface p-3">
            <div className="text-xs text-muted-foreground">{t("date")}</div>
            <div className="font-medium mt-1">{fmtDate(order.date)}</div>
          </div>
          <div className="card-surface p-3">
            <div className="text-xs text-muted-foreground">{t("total")}</div>
            <div className="font-bold mt-1">{fmtMoney(order.total)}</div>
            <div className="text-xs mt-1">
              <span className="text-success">{fmtMoney(order.paid)}</span>
              {" / "}
              <span className="text-destructive">
                {fmtMoney(order.total - order.paid)}
              </span>
            </div>
          </div>
        </div>

        <div className="card-surface p-3 mt-3">
          <div className="font-semibold text-sm mb-2">{t("items")}</div>
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="text-start py-1">{t("description")}</th>
                <th className="text-start py-1">{t("quantity")}</th>
                <th className="text-start py-1">{t("price")}</th>
                <th className="text-start py-1">{t("total")}</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((it, i) => (
                <tr key={i} className="border-t border-border">
                  <td className="py-1">{it.description}</td>
                  <td className="py-1">{it.quantity}</td>
                  <td className="py-1">{fmtMoney(it.price)}</td>
                  <td className="py-1">{fmtMoney(it.quantity * it.price)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card-surface p-3 mt-3">
          <div className="font-semibold text-sm mb-2">{t("timeline")}</div>
          <ol className="space-y-1 text-xs">
            {order.statusHistory.map((h, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                <StatusBadge status={h.status} />
                <span className="text-muted-foreground">
                  {new Date(h.at).toLocaleString()}
                </span>
              </li>
            ))}
          </ol>
        </div>

        <div className="flex flex-wrap gap-2 mt-3">
          {next && order.status !== "cancelled" && order.status !== "completed" && (
            <Button onClick={advance}>{t(nextLabel as any)}</Button>
          )}
          {order.status !== "cancelled" && order.status !== "completed" && (
            <Button variant="destructive" onClick={cancel}>
              {t("cancelOrder")}
            </Button>
          )}
        </div>

        <div className="grid md:grid-cols-2 gap-3 mt-3">
          <div className="card-surface p-3">
            <div className="font-semibold text-sm mb-2">{t("addPayment")}</div>
            <div className="flex gap-2">
              <Input
                type="number"
                value={payAmount}
                onChange={(e) => setPayAmount(Number(e.target.value))}
                placeholder={t("amount")}
              />
              <Button onClick={addPayment}>{t("save")}</Button>
            </div>
            {payments.length > 0 && (
              <ul className="mt-3 text-xs space-y-1">
                {payments.map((p) => (
                  <li key={p.id} className="flex justify-between">
                    <span className="text-muted-foreground">{fmtDate(p.date)}</span>
                    <span className="text-success font-medium">
                      {fmtMoney(p.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card-surface p-3">
            <div className="font-semibold text-sm mb-2">{t("autoDeduct")}</div>
            {inventory.length === 0 ? (
              <div className="text-xs text-muted-foreground">{t("empty")}</div>
            ) : (
              <div className="grid grid-cols-[1fr_80px_auto] gap-2">
                <Select value={deductItem} onValueChange={setDeductItem}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {inventory.map((i) => (
                      <SelectItem key={i.id} value={i.id}>
                        {i.name} ({i.quantity})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="number"
                  value={deductQty}
                  onChange={(e) => setDeductQty(Number(e.target.value))}
                />
                <Button onClick={doDeduct}>{t("save")}</Button>
              </div>
            )}
          </div>
        </div>

        {order.notes && (
          <div className="mt-3 text-xs text-muted-foreground border-t border-border pt-2">
            {order.notes}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
