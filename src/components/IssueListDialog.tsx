import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { issueMaterialList } from "@/lib/db";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { fmtQty, wholeFor } from "@/lib/stock";
import { USED_ISSUE_NOTE } from "@/lib/used-materials";
import type { InventoryItem, Order } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** The note on materials issued from a job's file: how the job card tells the file was issued already. */
export const FILE_ISSUE_NOTE = "من ملف الخامات";

type Row = { item: InventoryItem; qty: number; price: number; hadPrice: boolean };

/** The job's materials file, grouped by warehouse item, quantities in the item's unit (bars whole). */
export function fileRows(order: Pick<Order, "materialList">, inventory: InventoryItem[]): { rows: Row[]; missing: number } {
  const byItem = new Map<string, number>();
  let missing = 0;
  for (const l of order.materialList?.lines ?? []) {
    const item = l.itemId ? inventory.find((i) => i.id === l.itemId) : undefined;
    if (!item) {
      missing++;
      continue;
    }
    byItem.set(item.id, (byItem.get(item.id) ?? 0) + l.qty);
  }
  const rows: Row[] = [];
  for (const [id, q] of byItem) {
    const item = inventory.find((i) => i.id === id)!;
    rows.push({ item, qty: Math.round(wholeFor(item, q) * 1000) / 1000, price: item.purchasePrice, hadPrice: item.purchasePrice > 0 });
  }
  return { rows, missing };
}

/**
 * Issue the job's materials file in one press (0071), after production: the
 * file's quantities filled in, editable when more or less was used; a price
 * typed for an item that has none. Uncounted items are issued below zero.
 */
export function IssueListDialog({ order, open, onClose }: { order: Order; open: boolean; onClose: () => void }) {
  const t = useT();
  const inventory = useStore((x) => x.inventory);
  const materials = useStore((x) => x.orderMaterials);
  const [rows, setRows] = useState<Row[]>([]);
  const [missing, setMissing] = useState(0);
  const [busy, setBusy] = useState(false);
  const earlier = useMemo(
    () => materials.filter((m) => m.orderId === order.id && (m.note === FILE_ISSUE_NOTE || m.note === USED_ISSUE_NOTE)).sort((a, b) => (a.date < b.date ? -1 : 1)),
    [materials, order.id],
  );

  useEffect(() => {
    if (!open) return;
    const r = fileRows(order, inventory);
    setRows(r.rows);
    setMissing(r.missing);
    // Only when it opens: later store refreshes must not wipe what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const total = rows.reduce((a, r) => a + r.qty * r.price, 0);
  const noPrice = rows.filter((r) => r.qty > 0 && !(r.price > 0)).length;
  const short = rows.filter((r) => r.item.counted && r.qty > r.item.quantity);

  const save = async () => {
    if (short.length) {
      toast.error(t("issueFileShort").replace("{items}", short.map((r) => r.item.name).slice(0, 3).join("، ")));
      return;
    }
    const lines = rows.filter((r) => r.qty > 0);
    if (!lines.length) return toast.error(t("chooseMaterialQty"));
    setBusy(true);
    try {
      await issueMaterialList(
        order.id,
        todayISO(),
        FILE_ISSUE_NOTE,
        lines.map((r) => ({ itemId: r.item.id, quantity: r.qty, unitCost: r.price > 0 ? r.price : undefined })),
      );
      toast.success(t("issueFileDone").replace("{n}", String(lines.length)));
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const set = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const num = "h-8 w-20 rounded-md border border-input bg-field focus:bg-card px-2 text-sm tabular-nums";

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="flex max-h-[92dvh] max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:p-0" data-issue-file>
        <DialogHeader className="border-b px-4 pb-3 pt-4 sm:px-6">
          <DialogTitle>{t("issueFileTitle")}</DialogTitle>
          <DialogDescription>{t("issueFileHint")}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-6">
          {earlier.length > 0 && (
            <p className="mb-2 rounded-md bg-amber-50 p-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200" data-issue-file-earlier>
              {t("issueFileEarlier").replace("{date}", fmtDate(earlier[earlier.length - 1].date))}
            </p>
          )}
          {missing > 0 && <p className="mb-2 text-xs text-muted-foreground">{t("issueFileMissing").replace("{n}", String(missing))}</p>}
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="p-2 text-start">{t("material")}</th>
                <th className="p-2 text-start">{t("quantity")}</th>
                <th className="p-2 text-start">{t("price")}</th>
                <th className="p-2 text-start">{t("total")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.item.id} className="border-t border-border" data-issue-row={r.item.itemCode ?? r.item.name}>
                  <td className="p-2">
                    <div className="font-medium">{r.item.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.item.itemCode ?? ""}
                      {!r.item.counted && <span className="ms-1 rounded bg-muted px-1">{t("notCounted")}</span>}
                      {r.item.counted && r.qty > r.item.quantity && (
                        <span className="ms-1 text-destructive">
                          {t("onHand")}: {fmtQty(r.item, r.item.quantity)}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="p-2 whitespace-nowrap">
                    <input
                      className={num}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step={r.item.unit === "عود" ? 1 : 0.01}
                      value={r.qty || ""}
                      onChange={(e) => set(i, { qty: Number(e.target.value) || 0 })}
                    />{" "}
                    <span className="text-xs text-muted-foreground">{r.item.unit}</span>
                  </td>
                  <td className="p-2">
                    {r.hadPrice ? (
                      fmtMoney(r.price)
                    ) : (
                      <input
                        className={`${num} border-amber-500`}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        placeholder={t("typePrice")}
                        value={r.price || ""}
                        onChange={(e) => set(i, { price: Number(e.target.value) || 0 })}
                      />
                    )}
                  </td>
                  <td className="p-2 whitespace-nowrap">{r.price > 0 ? fmtMoney(r.qty * r.price) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <DialogFooter className="flex-wrap items-center gap-2 border-t px-4 py-3 sm:justify-between sm:px-6">
          <div className="text-sm">
            {t("total")}: <span className="font-semibold">{fmtMoney(total)}</span>
            {noPrice > 0 && <span className="ms-2 text-xs text-amber-700 dark:text-amber-400">{t("issueFileNoPrice").replace("{n}", String(noPrice))}</span>}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button onClick={() => save()} disabled={busy || !rows.length} data-issue-file-save>
              {busy && <Loader2 className="me-1 h-4 w-4 animate-spin" />}
              {t("issueFileSave")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
