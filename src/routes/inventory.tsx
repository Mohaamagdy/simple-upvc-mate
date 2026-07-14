import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Plus, Trash2, AlertTriangle } from "lucide-react";
import { useStore } from "@/lib/store";
import { addInventoryItem, updateInventoryItem, deleteInventoryItem } from "@/lib/db";
import { useT } from "@/lib/i18n";
import { fmtMoney } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/ui-bits";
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
import type { InventoryItem } from "@/lib/types";

export const Route = createFileRoute("/inventory")({
  component: Inventory,
});

function Inventory() {
  const t = useT();
  const items = useStore((s) => s.inventory);
  const cats = useStore((s) => s.inventoryCategories);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string>("all");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<InventoryItem | null>(null);

  const filtered = useMemo(
    () =>
      items.filter(
        (i) =>
          (cat === "all" || i.category === cat) &&
          i.name.toLowerCase().includes(q.toLowerCase()),
      ),
    [items, q, cat],
  );

  const lowCount = items.filter((i) => i.quantity <= i.minStock).length;

  const remove = async (id: string) => {
    if (!confirm(t("areYouSure"))) return;
    try {
      await deleteInventoryItem(id);
      toast.success(t("delete"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      <PageHeader
        title={t("inventory")}
        action={
          <Button
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus className="h-4 w-4 me-1" /> {t("addInventoryItem")}
          </Button>
        }
      />

      {lowCount > 0 && (
        <div className="mb-4 card-surface p-3 border-warning/40 bg-warning/10 flex items-center gap-2 text-sm">
          <AlertTriangle className="h-4 w-4 text-warning" />
          {lowCount} {t("lowStock")}
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-3">
        <Input
          placeholder={t("search")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-sm"
        />
        <Select value={cat} onValueChange={setCat}>
          <SelectTrigger className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("all")}</SelectItem>
            {cats.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
                <th className="text-start p-3">{t("itemName")}</th>
                <th className="text-start p-3">{t("category")}</th>
                <th className="text-start p-3">{t("quantity")}</th>
                <th className="text-start p-3">{t("purchasePrice")}</th>
                <th className="text-start p-3">{t("minStock")}</th>
                <th className="text-start p-3">{t("actions")}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((i) => {
                const low = i.quantity <= i.minStock;
                return (
                  <tr key={i.id} className="border-t border-border">
                    <td className="p-3 font-medium">{i.name}</td>
                    <td className="p-3 text-muted-foreground">{i.category}</td>
                    <td className="p-3">
                      <span
                        className={
                          low ? "text-destructive font-semibold" : "font-medium"
                        }
                      >
                        {i.quantity}
                      </span>
                    </td>
                    <td className="p-3">{fmtMoney(i.purchasePrice)}</td>
                    <td className="p-3 text-muted-foreground">{i.minStock}</td>
                    <td className="p-3">
                      <div className="flex gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditing(i);
                            setOpen(true);
                          }}
                        >
                          {t("edit")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => remove(i.id)}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ItemDialog open={open} setOpen={setOpen} editing={editing} />
    </div>
  );
}

function ItemDialog({
  open,
  setOpen,
  editing,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  editing: InventoryItem | null;
}) {
  const t = useT();
  const cats = useStore((s) => s.inventoryCategories);
  const [form, setForm] = useState<Omit<InventoryItem, "id">>({
    name: "",
    category: cats[0] ?? "",
    quantity: 0,
    purchasePrice: 0,
    minStock: 0,
  });

  useMemo(() => {
    if (editing) {
      const { id, ...rest } = editing;
      setForm(rest);
    } else {
      setForm({
        name: "",
        category: cats[0] ?? "",
        quantity: 0,
        purchasePrice: 0,
        minStock: 0,
      });
    }
  }, [editing, open]);

  const submit = async () => {
    if (!form.name.trim()) return;
    try {
      if (editing) {
        await updateInventoryItem(editing.id, form);
      } else {
        await addInventoryItem(form);
      }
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
          <DialogTitle>
            {editing ? t("edit") : t("addInventoryItem")}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>{t("itemName")}</Label>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div>
            <Label>{t("category")}</Label>
            <Select
              value={form.category}
              onValueChange={(v) => setForm({ ...form, category: v })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {cats.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <Label>{t("quantity")}</Label>
              <Input
                type="number"
                value={form.quantity}
                onChange={(e) =>
                  setForm({ ...form, quantity: Number(e.target.value) })
                }
              />
            </div>
            <div>
              <Label>{t("purchasePrice")}</Label>
              <Input
                type="number"
                value={form.purchasePrice}
                onChange={(e) =>
                  setForm({ ...form, purchasePrice: Number(e.target.value) })
                }
              />
            </div>
            <div>
              <Label>{t("minStock")}</Label>
              <Input
                type="number"
                value={form.minStock}
                onChange={(e) =>
                  setForm({ ...form, minStock: Number(e.target.value) })
                }
              />
            </div>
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
