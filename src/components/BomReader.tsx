import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { getState, useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { addInventoryItemsBulk, getAttachmentUrl, saveMaterialList } from "@/lib/db";
import { glassEstimate, listCost, matchStock, newStockItem, readBomPdf, stockCode, type BomSection } from "@/lib/bom";
import { fmtMoney } from "@/lib/format";
import type { MaterialList, MaterialListLine, Order, OrderAttachment } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const SECTION_ORDER: BomSection[] = ["profiles", "reinforcement", "accessories", "gaskets"];

/**
 * A job's materials file, read and checked before it becomes the job's list
 * (0065). Each line is matched to a warehouse item by the program's code;
 * lines nobody stocks can be added to the warehouse at balance 0. Saving
 * reserves what is free and the expected cost follows warehouse prices.
 */
export function BomReader({
  order,
  source,
  onClose,
}: {
  order: Order;
  /** A file just picked, a saved attachment to read, or null to show the saved list. */
  source: { file?: File; attachment?: OrderAttachment } | null;
  onClose: () => void;
}) {
  const t = useT();
  const inventory = useStore((s) => s.inventory);
  const jobItems = useStore((s) => s.jobItems);
  const [lines, setLines] = useState<MaterialListLine[] | null>(source ? null : (order.materialList?.lines ?? []));
  const [fileName] = useState(source?.file?.name ?? source?.attachment?.name ?? order.materialList?.fileName ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Read the file once; match each line to the warehouse.
  useEffect(() => {
    if (!source) return;
    let live = true;
    (async () => {
      try {
        let data: ArrayBuffer;
        if (source.file) data = await source.file.arrayBuffer();
        else {
          const url = await getAttachmentUrl(source.attachment!);
          const res = await fetch(url);
          if (!res.ok) throw new Error(t("bomDownloadFailed"));
          data = await res.arrayBuffer();
        }
        const read = await readBomPdf(data);
        if (!live) return;
        if (!read.length) {
          setError(t("bomNotMaterials"));
          return;
        }
        const items = getState().inventory;
        setLines(read.map((l) => ({ ...l, itemId: matchStock(l, items)?.id ?? null })));
      } catch (e) {
        if (live) setError(`${t("bomReadFailed")}${e instanceof Error && e.message ? ` (${e.message})` : ""}`);
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const byId = useMemo(() => new Map(inventory.map((i) => [i.id, i])), [inventory]);
  // A saved line whose item was deleted counts as not in the warehouse.
  const rows = useMemo(() => (lines ?? []).map((l) => (l.itemId && !byId.has(l.itemId) ? { ...l, itemId: null } : l)), [lines, byId]);
  const missing = rows.filter((l) => !l.itemId);
  const list: MaterialList = { fileName, readAt: new Date().toISOString(), lines: rows };
  const mat = listCost({ inventory }, list);
  const glass = glassEstimate({ jobItems }, order);
  const sorted = useMemo(() => [...inventory].sort((a, b) => (a.itemCode ?? a.name).localeCompare(b.itemCode ?? b.name)), [inventory]);
  const profile = order.quote?.profile && order.quote.profile !== "*" ? order.quote.profile : "";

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

  const addMissing = () =>
    run(async () => {
      // Two lines can need the same new item (same code and colour): add it once.
      const seen = new Set<string>();
      const fresh = missing.filter((l) => {
        const k = stockCode(l.code, l.color);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      await addInventoryItemsBulk(fresh.map((l) => newStockItem(l, profile)));
      const items = getState().inventory;
      setLines(rows.map((l) => (l.itemId ? l : { ...l, itemId: matchStock(l, items)?.id ?? null })));
      toast.success(t("bomAdded").replace("{n}", String(fresh.length)));
    });

  const save = () =>
    run(async () => {
      await saveMaterialList(order.id, list, order.materialList);
      toast.success(t("bomSaved"));
      onClose();
    });

  const setItem = (idx: number, itemId: string) =>
    setLines(rows.map((l, i) => (i === idx ? { ...l, itemId: itemId || null } : l)));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[92dvh] max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:p-0" data-bom-reader>
        <DialogHeader className="border-b px-4 py-3">
          <DialogTitle>{t("bomTitle")}</DialogTitle>
          <DialogDescription>{fileName}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {error ? (
            <p className="rounded-lg border border-dashed p-4 text-center text-sm text-destructive" data-bom-error>{error}</p>
          ) : !lines ? (
            <p className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> {t("bomReading")}
            </p>
          ) : (
            <>
              <div className="mb-3 grid grid-cols-3 gap-2 text-sm" data-bom-totals>
                <div className="rounded-lg border p-2.5">
                  <div className="text-xs text-muted-foreground">{t("bomMaterials")}</div>
                  <div className="font-semibold">{fmtMoney(mat.cost)}</div>
                </div>
                <div className="rounded-lg border p-2.5">
                  <div className="text-xs text-muted-foreground">{t("bomGlass")} · {glass.area} {t("m2Unit")}</div>
                  <div className="font-semibold">{fmtMoney(glass.cost)}</div>
                </div>
                <div className="rounded-lg border p-2.5">
                  <div className="text-xs text-muted-foreground">{t("bomExpected")}</div>
                  <div className="font-semibold">{fmtMoney(mat.cost + glass.cost)}</div>
                </div>
              </div>
              {(mat.unpriced > 0 || glass.unpriced > 0 || missing.length > 0) && (
                <p className="mb-3 text-xs text-amber-700 dark:text-amber-400" data-bom-warn>
                  {[
                    missing.length ? t("bomMissingN").replace("{n}", String(missing.length)) : "",
                    mat.unpriced ? t("bomUnpricedN").replace("{n}", String(mat.unpriced)) : "",
                    glass.unpriced ? t("bomGlassUnpriced") : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              {SECTION_ORDER.map((sec) => {
                const secRows = rows.map((l, i) => ({ l, i })).filter(({ l }) => l.section === sec);
                if (!secRows.length) return null;
                return (
                  <div key={sec} className="mb-4" data-bom-section={sec}>
                    <h3 className="mb-1 text-sm font-semibold">{t(`bom_${sec}` as "bom_profiles")}</h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="text-muted-foreground">
                          <tr>
                            <th className="p-1 text-start">{t("itemCode")}</th>
                            <th className="p-1 text-start">{t("bomLine")}</th>
                            <th className="p-1 text-end">{t("quantity")}</th>
                            <th className="p-1 text-start">{t("bomStockItem")}</th>
                            <th className="p-1 text-end">{t("bomLineCost")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {secRows.map(({ l, i }) => {
                            const item = l.itemId ? byId.get(l.itemId) : null;
                            return (
                              <tr key={i} className="border-t border-border align-top" data-bom-row={l.code}>
                                <td className="p-1 font-mono" dir="ltr">{l.code}{l.color ? ` ${l.color}` : ""}</td>
                                <td className="p-1">{l.name}</td>
                                <td className="whitespace-nowrap p-1 text-end">{l.qty} {l.unit}</td>
                                <td className="p-1">
                                  <select
                                    className={`w-full max-w-[12rem] rounded border bg-background p-1 ${item ? "" : "border-amber-500"}`}
                                    value={l.itemId ?? ""}
                                    onChange={(e) => setItem(i, e.target.value)}
                                    data-bom-pick
                                  >
                                    <option value="">{t("bomNotInStock")}</option>
                                    {sorted.map((it) => (
                                      <option key={it.id} value={it.id}>
                                        {it.itemCode ? `${it.itemCode} — ` : ""}{it.name}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="whitespace-nowrap p-1 text-end">
                                  {!item ? "—" : item.purchasePrice > 0 ? fmtMoney(l.qty * item.purchasePrice) : t("bomNoPrice")}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
              <p className="text-[11px] text-muted-foreground">{t("bomHint")}</p>
            </>
          )}
        </div>
        <DialogFooter className="flex-row flex-wrap justify-end gap-2 border-t px-4 py-3">
          <Button variant="ghost" onClick={onClose}>{t("close")}</Button>
          {lines && !error && missing.length > 0 && (
            <Button variant="outline" disabled={busy} onClick={() => void addMissing()} data-bom-add>
              {t("bomAddMissing").replace("{n}", String(missing.length))}
            </Button>
          )}
          {lines && !error && (
            <Button disabled={busy || !rows.length} onClick={() => void save()} data-bom-save>
              {busy && <Loader2 className="me-1 h-4 w-4 animate-spin" />}
              {t("bomSave")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
