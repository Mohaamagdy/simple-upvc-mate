import { useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { addInventoryItem, deleteInventoryItem, updateInventoryItem } from "@/lib/db";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Items ordered per job (glass types): no balance, so they sit apart from the
 * stock list. Each price is per unit (m²) and follows the last bill recorded
 * on a job (0064); it can also be set by hand until the first bill comes.
 */
export function JobItemsCard() {
  const t = useT();
  const items = useStore((s) => s.jobItems);
  const purchases = useStore((s) => s.purchases);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("م²");
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);

  // Last bill date per item.
  const lastBill = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of purchases)
      for (const it of p.items)
        if (it.refItemId && (m.get(it.refItemId) ?? "") < p.date) m.set(it.refItemId, p.date);
    return m;
  }, [purchases]);

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const add = () =>
    run(async () => {
      const n = name.trim();
      if (!n) return;
      if (items.some((i) => i.name === n)) throw new Error(t("jobItemExists"));
      await addInventoryItem({ name: n, category: "زجاج", quantity: 0, purchasePrice: Number(price) || 0, minStock: 0, unit: unit.trim() || "م²", profile: "", perJob: true });
      setName("");
      setPrice("");
    });

  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name, "ar"));
  return (
    <div className="mt-8" data-job-items>
      <h2 className="font-semibold">{t("jobItems")}</h2>
      <p className="mb-3 text-xs text-muted-foreground">{t("jobItemsHint")}</p>
      <div className="card-surface overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="p-3 text-start">{t("jobItemName")}</th>
              <th className="p-3 text-start">{t("jobItemLastPrice")}</th>
              <th className="p-3 text-start">{t("jobItemLastBill")}</th>
              <th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 && (
              <tr>
                <td colSpan={4} className="p-3 text-center text-muted-foreground">
                  {t("jobItemNone")}
                </td>
              </tr>
            )}
            {sorted.map((i) => (
              <tr key={i.id} className="border-t border-border" data-job-item={i.id}>
                <td className="p-3 font-medium">{i.name}</td>
                <td className="p-3">
                  <div className="flex items-center gap-1">
                    <Input
                      key={i.purchasePrice}
                      type="number"
                      min="0"
                      step="0.01"
                      dir="ltr"
                      className="h-8 w-28"
                      defaultValue={i.purchasePrice || ""}
                      disabled={busy}
                      onBlur={(e) => {
                        const v = Number(e.target.value) || 0;
                        if (Math.abs(v - i.purchasePrice) > 0.004) void run(() => updateInventoryItem(i.id, { purchasePrice: v }));
                      }}
                    />
                    <span className="text-xs text-muted-foreground">/ {i.unit || "م²"}</span>
                  </div>
                </td>
                <td className="p-3 text-muted-foreground">{lastBill.get(i.id) ? fmtDate(lastBill.get(i.id)!) : "—"}</td>
                <td className="p-3 text-end">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("delete")}
                    disabled={busy}
                    onClick={async () => {
                      if (await confirmDialog(t("areYouSure"))) void run(() => deleteInventoryItem(i.id));
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap items-center gap-2 border-t border-border p-3">
          <Input className="h-9 w-48" placeholder={t("jobItemName")} value={name} onChange={(e) => setName(e.target.value)} />
          <Input className="h-9 w-20" value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="unit" />
          <Input className="h-9 w-28" type="number" min="0" step="0.01" dir="ltr" placeholder={t("jobItemLastPrice")} value={price} onChange={(e) => setPrice(e.target.value)} />
          <Button size="sm" disabled={busy || !name.trim()} onClick={add} data-job-item-add>
            {t("jobItemAdd")}
          </Button>
        </div>
      </div>
    </div>
  );
}
