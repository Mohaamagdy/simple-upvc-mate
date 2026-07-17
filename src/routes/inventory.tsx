import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ClipboardCheck, Plus, Trash2, AlertTriangle } from "lucide-react";
import { useStore } from "@/lib/store";
import {
  addInventoryItem,
  addStocktake,
  updateInventoryItem,
  deleteInventoryItem,
} from "@/lib/db";
import { useT } from "@/lib/i18n";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { summariseStocktake } from "@/lib/production";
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
  const stocktakes = useStore((s) => s.stocktakes);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string>("all");
  const [open, setOpen] = useState(false);
  const [countOpen, setCountOpen] = useState(false);
  const [editing, setEditing] = useState<InventoryItem | null>(null);

  const history = useMemo(
    () =>
      [...stocktakes]
        .sort((a, b) => (a.date < b.date ? 1 : -1))
        .slice(0, 5)
        .map(summariseStocktake),
    [stocktakes],
  );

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
    if (!(await confirmDialog(t("areYouSure")))) return;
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
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => setCountOpen(true)}
              disabled={items.length === 0}
            >
              <ClipboardCheck className="h-4 w-4 me-1" /> {t("stocktake")}
            </Button>
            <Button
              onClick={() => {
                setEditing(null);
                setOpen(true);
              }}
            >
              <Plus className="h-4 w-4 me-1" /> {t("addInventoryItem")}
            </Button>
          </div>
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
                <th className="text-start p-3">{t("itemCode")}</th>
                <th className="text-start p-3">{t("brand")}</th>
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
                    <td className="p-3 text-muted-foreground">
                      {i.itemCode || "—"}
                    </td>
                    <td className="p-3 text-muted-foreground">
                      {i.brand || "—"}
                    </td>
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
      <StocktakeDialog open={countOpen} setOpen={setCountOpen} />

      {history.length > 0 && (
        <div className="mt-6">
          <h2 className="mb-3 font-semibold">{t("stocktakeHistory")}</h2>
          <div className="card-surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground bg-muted/50">
                <tr>
                  <th className="text-start p-3">{t("date")}</th>
                  <th className="text-start p-3">{t("itemsCounted")}</th>
                  <th className="text-start p-3">{t("itemsWrong")}</th>
                  <th className="text-start p-3">{t("stockVariance")}</th>
                  <th className="text-start p-3">{t("notes")}</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.stocktake.id} className="border-t border-border">
                    <td className="p-3 text-muted-foreground">
                      {fmtDate(h.stocktake.date)}
                    </td>
                    <td className="p-3">{h.itemsCounted}</td>
                    <td className="p-3">{h.itemsWrong}</td>
                    <td
                      className={`p-3 font-semibold ${
                        h.valueDiff < 0 ? "text-destructive" : "text-success"
                      }`}
                    >
                      {h.valueDiff >= 0 ? "+" : "−"}
                      {fmtMoney(Math.abs(h.valueDiff))}
                    </td>
                    <td className="p-3 text-muted-foreground">{h.stocktake.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Count the shelves. Whatever is physically there wins — the app is corrected
 * to match, and the difference is kept (and priced) instead of disappearing.
 * Leave a row blank to say "I didn't count this one": it is left untouched.
 */
function StocktakeDialog({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const t = useT();
  const items = useStore((s) => s.inventory);
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState("");
  const [counts, setCounts] = useState<Record<string, string>>({});

  const counted = items
    .map((i) => ({ item: i, raw: counts[i.id] }))
    .filter((x) => x.raw !== undefined && x.raw !== "" && !isNaN(Number(x.raw)))
    .map((x) => ({ item: x.item, countedQty: Number(x.raw) }));

  const variance = counted.reduce(
    (a, c) => a + (c.countedQty - c.item.quantity) * c.item.purchasePrice,
    0,
  );

  const submit = async () => {
    if (counted.length === 0) {
      toast.error(t("nothingCounted"));
      return;
    }
    try {
      await addStocktake({
        date,
        note,
        lines: counted.map((c) => ({
          itemId: c.item.id,
          countedQty: c.countedQty,
        })),
      });
      setCounts({});
      setNote("");
      setOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("stocktake")}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{t("stocktakeHint")}</p>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>{t("date")}</Label>
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div>
            <Label>{t("notes")}</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>

        <div className="card-surface overflow-x-auto mt-2">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground bg-muted/50">
              <tr>
                <th className="text-start p-3">{t("itemName")}</th>
                <th className="text-start p-3">{t("systemQty")}</th>
                <th className="text-start p-3">{t("countedQty")}</th>
                <th className="text-start p-3">{t("difference")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const raw = counts[i.id];
                const has = raw !== undefined && raw !== "" && !isNaN(Number(raw));
                const diff = has ? Number(raw) - i.quantity : 0;
                return (
                  <tr key={i.id} className="border-t border-border">
                    <td className="p-3 font-medium">{i.name}</td>
                    <td className="p-3 text-muted-foreground">{i.quantity}</td>
                    <td className="p-3">
                      <Input
                        type="number"
                        step="0.001"
                        className="h-8 w-28"
                        value={raw ?? ""}
                        onChange={(e) =>
                          setCounts({ ...counts, [i.id]: e.target.value })
                        }
                      />
                    </td>
                    <td
                      className={`p-3 font-medium ${
                        !has
                          ? "text-muted-foreground"
                          : diff < 0
                            ? "text-destructive"
                            : diff > 0
                              ? "text-success"
                              : ""
                      }`}
                    >
                      {has ? (diff > 0 ? `+${diff}` : diff) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="card-surface p-3">
          <div className="text-xs text-muted-foreground">
            {t("stockVariance")} · {counted.length} {t("itemsCounted")}
          </div>
          <div
            className={`mt-1 text-lg font-bold ${
              variance < 0 ? "text-destructive" : "text-success"
            }`}
          >
            {variance >= 0 ? "+" : "−"}
            {fmtMoney(Math.abs(variance))}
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
    itemCode: "",
    brand: "",
    length: undefined,
    width: undefined,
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
        itemCode: "",
        brand: "",
        length: undefined,
        width: undefined,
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
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label>{t("itemCode")}</Label>
              <Input
                value={form.itemCode ?? ""}
                onChange={(e) => setForm({ ...form, itemCode: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("brand")}</Label>
              <Input
                value={form.brand ?? ""}
                onChange={(e) => setForm({ ...form, brand: e.target.value })}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label>{t("length")}</Label>
              <Input
                type="number"
                value={form.length ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    length:
                      e.target.value === "" ? undefined : Number(e.target.value),
                  })
                }
              />
            </div>
            <div>
              <Label>{t("width")}</Label>
              <Input
                type="number"
                value={form.width ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    width:
                      e.target.value === "" ? undefined : Number(e.target.value),
                  })
                }
              />
            </div>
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
