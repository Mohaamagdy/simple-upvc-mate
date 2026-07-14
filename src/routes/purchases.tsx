import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useStore } from "@/lib/store";
import { addPurchase, addSupplierPayment, deletePurchase } from "@/lib/db";
import { useT } from "@/lib/i18n";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { AccountSelect } from "@/components/AccountSelect";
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

export const Route = createFileRoute("/purchases")({
  component: Purchases,
});

interface Row {
  itemId: string;
  quantity: number;
  price: number;
}

function Purchases() {
  const t = useT();
  const purchases = useStore((s) => s.purchases);
  const suppliers = useStore((s) => s.suppliers);
  const inventory = useStore((s) => s.inventory);
  const accounts = useStore((s) => s.accounts);
  const [open, setOpen] = useState(false);

  const emptyForm = {
    supplierId: suppliers[0]?.id ?? "",
    date: todayISO(),
    paid: 0,
    notes: "",
    accountId: null as string | null,
  };
  const [form, setForm] = useState(emptyForm);
  const [rows, setRows] = useState<Row[]>([
    { itemId: inventory[0]?.id ?? "", quantity: 1, price: 0 },
  ]);

  const total = useMemo(
    () => rows.reduce((a, r) => a + r.quantity * r.price, 0),
    [rows],
  );

  const supplierName = (id: string) =>
    suppliers.find((s) => s.id === id)?.name ?? "-";

  const submit = async () => {
    if (!form.supplierId || rows.length === 0 || inventory.length === 0) {
      toast.error("Missing data");
      return;
    }
    // If we are paying now, the money has to come out of a real account.
    if (form.paid > 0 && !form.accountId && accounts.length > 0) {
      toast.error(t("chooseAccount"));
      return;
    }
    try {
      const purchaseId = await addPurchase({
        supplierId: form.supplierId,
        date: form.date,
        total,
        notes: form.notes,
        items: rows,
      });
      if (form.paid > 0) {
        await addSupplierPayment({
          purchaseId,
          amount: form.paid,
          date: form.date,
          note: "",
          accountId: form.accountId,
        });
      }
      setOpen(false);
      setForm(emptyForm);
      setRows([{ itemId: inventory[0]?.id ?? "", quantity: 1, price: 0 }]);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const remove = async (id: string) => {
    if (!confirm(t("areYouSure"))) return;
    try {
      await deletePurchase(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      <PageHeader
        title={t("purchases")}
        action={
          <Button
            onClick={() => setOpen(true)}
            disabled={suppliers.length === 0 || inventory.length === 0}
          >
            <Plus className="h-4 w-4 me-1" /> {t("addPurchase")}
          </Button>
        }
      />
      {suppliers.length === 0 || inventory.length === 0 ? (
        <div className="card-surface p-4 text-sm text-muted-foreground">
          {t("addSupplier")} / {t("addInventoryItem")}
        </div>
      ) : null}

      {purchases.length === 0 ? (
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
                <th className="text-start p-3"></th>
              </tr>
            </thead>
            <tbody>
              {[...purchases]
                .sort((a, b) => (a.date < b.date ? 1 : -1))
                .map((p) => (
                  <tr key={p.id} className="border-t border-border">
                    <td className="p-3 text-muted-foreground">{fmtDate(p.date)}</td>
                    <td className="p-3">{supplierName(p.supplierId)}</td>
                    <td className="p-3 font-medium">{fmtMoney(p.total)}</td>
                    <td className="p-3 text-success">{fmtMoney(p.paid)}</td>
                    <td className="p-3 text-destructive">
                      {fmtMoney(p.total - p.paid)}
                    </td>
                    <td className="p-3">
                      <Button variant="ghost" size="icon" onClick={() => remove(p.id)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("addPurchase")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{t("supplier")}</Label>
                <Select
                  value={form.supplierId}
                  onValueChange={(v) => setForm({ ...form, supplierId: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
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
                  value={form.date}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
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
                    setRows([
                      ...rows,
                      { itemId: inventory[0]?.id ?? "", quantity: 1, price: 0 },
                    ])
                  }
                >
                  <Plus className="h-3 w-3 me-1" /> {t("addItem")}
                </Button>
              </div>
              <div className="space-y-2">
                {rows.map((r, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_80px_100px_auto] gap-2">
                    <Select
                      value={r.itemId}
                      onValueChange={(v) => {
                        const cp = [...rows];
                        cp[idx] = { ...r, itemId: v };
                        setRows(cp);
                      }}
                    >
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
                    <Input
                      type="number"
                      value={r.quantity}
                      onChange={(e) => {
                        const cp = [...rows];
                        cp[idx] = { ...r, quantity: Number(e.target.value) };
                        setRows(cp);
                      }}
                    />
                    <Input
                      type="number"
                      value={r.price}
                      placeholder={t("price")}
                      onChange={(e) => {
                        const cp = [...rows];
                        cp[idx] = { ...r, price: Number(e.target.value) };
                        setRows(cp);
                      }}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setRows(rows.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>{t("total")}</Label>
                <Input value={fmtMoney(total)} disabled />
              </div>
              <div>
                <Label>{t("paid")}</Label>
                <Input
                  type="number"
                  value={form.paid}
                  onChange={(e) =>
                    setForm({ ...form, paid: Number(e.target.value) })
                  }
                />
              </div>
              <AccountSelect
                label={t("paidFrom")}
                value={form.accountId}
                onChange={(accountId) => setForm({ ...form, accountId })}
              />
            </div>
            <div>
              <Label>{t("notes")}</Label>
              <Textarea
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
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
    </div>
  );
}
