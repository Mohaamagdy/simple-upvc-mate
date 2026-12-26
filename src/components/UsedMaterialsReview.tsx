import { useEffect, useMemo, useState } from "react";
import { ClipboardCheck, Loader2, PackagePlus } from "lucide-react";
import { toast } from "sonner";
import { getState, useStore } from "@/lib/store";
import { useLang } from "@/lib/i18n";
import { FLOOR_T, fill, type FloorKey } from "@/lib/i18n-floor";
import { addInventoryItemsBulk, approveUsedMaterials, dismissUsedMaterials, getAttachmentUrl } from "@/lib/db";
import { newStockItem, stockCode } from "@/lib/bom";
import { fmtDate, fmtMoney } from "@/lib/format";
import { byCodeName, fmtQty, forJob, jobProfiles } from "@/lib/stock";
import { issueRows, itemOfLine, planDiff, readQty, unitsDiffer } from "@/lib/used-materials";
import type { InventoryItem, MaterialListLine, Order, UsedLine, UsedMaterials } from "@/lib/types";
import { openStored } from "@/components/SupervisorFloor";
import { confirmDialog } from "@/lib/confirm";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const useF = () => {
  const lang = useLang();
  return (k: FloorKey, v: Record<string, string | number> = {}) => fill(FLOOR_T[lang][k], v);
};

/** On the production page: jobs whose confirmed materials wait for the office. */
export function UsedWaiting() {
  const f = useF();
  const used = useStore((x) => x.usedMaterials);
  const orders = useStore((x) => x.orders);
  const customers = useStore((x) => x.customers);
  const [open, setOpen] = useState<string | null>(null);
  const waiting = used.filter((u) => u.status === "pending");
  const opened = used.find((u) => u.id === open);
  if (!waiting.length && !opened) return null;
  return (
    <section className="mt-6" data-used-waiting>
      {waiting.length > 0 && <h2 className="mb-3 font-semibold">{f("waiting")}</h2>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {waiting.map((u) => {
          const o = orders.find((x) => x.id === u.orderId);
          return (
            <div key={u.id} className="card-surface border-warning/50 p-4">
              <div className="font-semibold">{customers.find((c) => c.id === o?.customerId)?.name ?? "—"}</div>
              <div className="text-sm text-muted-foreground">{f("waitingFor", { name: o?.number ?? "", n: u.lines.length, date: fmtDate(u.confirmedAt) })}</div>
              <Button className="mt-3 w-full" onClick={() => setOpen(u.id)} data-used-review={o?.number}>
                <ClipboardCheck /> {f("review")}
              </Button>
            </div>
          );
        })}
      </div>
      {opened && <UsedMaterialsReview used={opened} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** On the job card: the same, for this job. */
export function UsedForOrder({ orderId }: { orderId: string }) {
  const f = useF();
  const used = useStore((x) => x.usedMaterials);
  const [open, setOpen] = useState<string | null>(null);
  const waiting = used.filter((u) => u.orderId === orderId && u.status === "pending");
  const opened = used.find((u) => u.id === open);
  if (!waiting.length && !opened) return null;
  return (
    <>
      {waiting.map((u) => (
        <div key={u.id} className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/50 bg-warning/10 p-2.5 text-sm" data-used-pending>
          <span>
            {f("waiting")} · {fmtDate(u.confirmedAt)}
          </span>
          <Button size="sm" onClick={() => setOpen(u.id)}>
            <ClipboardCheck /> {f("review")}
          </Button>
        </div>
      ))}
      {opened && <UsedMaterialsReview used={opened} onClose={() => setOpen(null)} />}
    </>
  );
}

interface Row {
  line: UsedLine;
  /** Chosen here; null = what the line points to. */
  itemId: string | null;
  qty: string;
  price: string;
}

/** Two lines can need the same new item (same code and colour): it is added once. */
const missingKey = (l: UsedLine) => stockCode(l.code, l.color);

/**
 * The office's approval (0081): the paper's photo beside the quantities the
 * supervisor confirmed, corrected here if needed, then off the stock and onto
 * the job in one step. Nothing has moved before it.
 */
export function UsedMaterialsReview({ used, onClose }: { used: UsedMaterials; onClose: () => void }) {
  const f = useF();
  const order = useStore((x) => x.orders.find((o) => o.id === used.orderId)) as Order | undefined;
  const customer = useStore((x) => x.customers.find((c) => c.id === order?.customerId)?.name) ?? "—";
  const who = useStore((x) => x.users.find((u) => u.id === used.confirmedBy)?.name) ?? "—";
  const inventory = useStore((x) => x.inventory);
  const materials = useStore((x) => x.orderMaterials);
  const [rows, setRows] = useState<Row[]>(() => used.lines.map((line) => ({ line, itemId: null, qty: String(line.qty), price: "" })));
  const [busy, setBusy] = useState(false);
  const [photos, setPhotos] = useState<{ id: string; url: string }[]>([]);

  const papers = useMemo(() => (order?.attachments ?? []).filter((a) => a.kind === "used_materials"), [order?.attachments]);
  const paperIds = papers.map((a) => a.id).join();
  useEffect(() => {
    let live = true;
    Promise.all(papers.map(async (a) => ({ id: a.id, url: await getAttachmentUrl(a) })))
      .then((p) => live && setPhotos(p))
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperIds]);

  // Glass and the like, bought per job, never sit on the shelf: not offered here.
  const items = useMemo(() => {
    const stock = inventory.filter((i) => !i.perJob);
    const { mine, others } = forJob(stock, jobProfiles(order));
    return [...mine, ...others.sort(byCodeName)];
  }, [inventory, order]);

  const view = rows.map((r) => {
    const item = (r.itemId ? inventory.find((i) => i.id === r.itemId) : null) ?? itemOfLine(r.line, order, inventory);
    const qty = readQty(r.qty);
    return { ...r, item: item && !item.perJob ? item : null, q: qty, typed: readQty(r.price) ?? 0 };
  });
  const issue = issueRows(view.map((r) => ({ item: r.item, qty: r.q ?? 0 })));
  const priceOf = (item: InventoryItem) => (item.purchasePrice > 0 ? item.purchasePrice : (view.find((r) => r.item?.id === item.id && r.typed > 0)?.typed ?? 0));
  const total = issue.reduce((a, r) => a + r.quantity * priceOf(r.item), 0);
  const unpriced = issue.filter((r) => !(priceOf(r.item) > 0)).length;
  const badQty = view.filter((r) => r.q === null);
  const unlinked = view.filter((r) => !r.item && (r.q ?? 0) > 0);
  const addable = unlinked.filter((r) => r.line.source === "file" && r.line.code && r.line.section);
  const short = issue.filter((r) => r.item.counted && r.quantity > r.item.quantity);
  const before = materials.filter((m) => m.orderId === used.orderId).length;
  const names = (l: string[]) => l.slice(0, 3).join("، ") + (l.length > 3 ? " …" : "");
  const stop = badQty.length ? f("needQty", { items: names(badQty.map((r) => r.line.name)) }) : unlinked.length ? f("needItem", { items: names(unlinked.map((r) => r.line.name)) }) : short.length ? f("short", { items: names(short.map((r) => r.item.name)) }) : "";

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const approve = () =>
    run(async () => {
      await approveUsedMaterials(
        used.id,
        issue.map((r) => ({ itemId: r.item.id, quantity: r.quantity, unitCost: priceOf(r.item) || undefined })),
      );
      toast.success(f("approved"));
      onClose();
    });
  const dismiss = async () => {
    if (!(await confirmDialog(f("dismissAsk")))) return;
    await run(async () => {
      await dismissUsedMaterials(used.id);
      toast.success(f("dismissed"));
      onClose();
    });
  };
  const addMissing = () =>
    run(async () => {
      const profile = [...jobProfiles(order)][0] ?? "";
      const fresh = new Map(addable.map((r) => [missingKey(r.line), r.line]));
      const had = getState().inventory.length;
      await addInventoryItemsBulk([...fresh.values()].map((l) => newStockItem(l as MaterialListLine, profile)));
      toast.success(f("added", { n: getState().inventory.length - had }));
    });
  const set = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const field = "h-10 rounded-md border border-input bg-field px-2 text-sm focus:bg-card";

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="flex max-h-[92dvh] max-w-4xl flex-col gap-0 overflow-hidden p-0 sm:p-0" data-used-dialog>
        <DialogHeader className="border-b px-4 pb-3 pt-4 sm:px-6">
          <DialogTitle>{f("reviewTitle", { name: customer })}</DialogTitle>
          <DialogDescription>
            <bdi>{order?.number}</bdi> · {f("confirmedBy", { who, date: fmtDate(used.confirmedAt) })}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 sm:px-6">
          {before > 0 && (
            <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200" data-used-already>
              {f("already", { n: before })}
            </p>
          )}
          <div className="flex gap-2 overflow-x-auto">
            {photos.map((p) => (
              <button key={p.id} type="button" className="shrink-0" onClick={() => openStored(papers.find((a) => a.id === p.id)!)} aria-label={f("paper")}>
                <img src={p.url} alt={f("paper")} className="h-40 rounded-lg border object-contain" data-used-photo />
              </button>
            ))}
          </div>
          <div className="divide-y rounded-lg border">
            {view.map((r, i) => {
              const diff = planDiff({ plan: r.line.plan, qty: r.qty });
              const needs = !r.item && (r.q ?? 0) > 0;
              return (
                <div key={i} className="grid gap-2 p-2.5 text-sm sm:grid-cols-[1fr_auto_auto] sm:items-center" data-used-line={i}>
                  <div className="min-w-0">
                    <div className="font-medium">
                      {r.line.name}
                      {r.line.color && <span className="font-normal text-muted-foreground"> · {r.line.color}</span>}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {r.line.plan === null ? f("notInFile") : f("inFile", { n: r.line.plan, unit: r.line.unit })}
                      {r.line.plan !== null && r.q !== null && (
                        <span className={`ms-2 font-semibold ${diff > 0 ? "text-destructive" : diff < 0 ? "text-info" : "text-success"}`} data-used-diff>
                          {diff ? f(diff > 0 ? "more" : "less", { n: Math.abs(diff) }) : f("asFile")}
                        </span>
                      )}
                      {r.item?.counted && <span className="ms-2">{f("onHand", { q: fmtQty(r.item, r.item.quantity) })}</span>}
                    </div>
                    {r.item && unitsDiffer(r.line.unit, r.item.unit ?? "") && (
                      <div className="text-xs font-semibold text-amber-700 dark:text-amber-400" data-used-unit>
                        {f("unitDiffers", { a: r.line.unit, b: r.item.unit ?? "" })}
                      </div>
                    )}
                    {(needs || r.itemId || (r.item && r.line.source !== "file")) && (
                      <select
                        className={`${field} mt-1.5 w-full max-w-md ${needs ? "border-amber-500" : ""}`}
                        aria-label={`${f("chooseItem")} ${r.line.name}`}
                        value={r.item?.id ?? ""}
                        onChange={(e) => set(i, { itemId: e.target.value || null })}
                        data-used-select={i}
                      >
                        <option value="">{f("chooseItem")}</option>
                        {items.map((x) => (
                          <option key={x.id} value={x.id}>
                            {[x.name, x.itemCode].filter(Boolean).join(" · ")}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <label className="flex items-center gap-1.5">
                    <span className="text-xs text-muted-foreground sm:hidden">{f("colUsed")}</span>
                    <input className={`${field} w-20 text-center font-semibold`} inputMode="decimal" aria-label={f("qtyOf", { name: r.line.name })} value={r.qty} onChange={(e) => set(i, { qty: e.target.value })} data-used-office-qty={i} />
                    <span className="w-12 text-xs text-muted-foreground">{r.item?.unit || r.line.unit}</span>
                  </label>
                  <div className="sm:w-28 sm:text-end">
                    {!r.item || !(r.q ?? 0) ? (
                      <span className="text-muted-foreground">—</span>
                    ) : r.item.purchasePrice > 0 ? (
                      <span>{fmtMoney((r.q ?? 0) * r.item.purchasePrice)}</span>
                    ) : (
                      <input className={`${field} w-28 border-amber-500`} inputMode="decimal" placeholder={f("typePrice")} aria-label={`${f("typePrice")} ${r.line.name}`} value={r.price} onChange={(e) => set(i, { price: e.target.value })} data-used-price={i} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {addable.length > 0 && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void addMissing()} data-used-addmissing>
              <PackagePlus /> {f("addMissing", { n: new Set(addable.map((r) => missingKey(r.line))).size })}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">{f("priceNote")}</p>
        </div>
        <div className="space-y-2 border-t px-4 py-3 sm:px-6">
          <div className="text-sm">
            {f("total")}: <span className="font-semibold">{fmtMoney(total)}</span>
            {unpriced > 0 && <span className="ms-2 text-xs text-amber-700 dark:text-amber-400">{f("unpriced", { n: unpriced })}</span>}
          </div>
          {stop && (
            <p className="text-sm font-semibold text-amber-700 dark:text-amber-400" data-used-stop>
              {stop}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => void dismiss()} data-used-dismiss>
              {f("dismiss")}
            </Button>
            <Button disabled={busy || !!stop || !issue.length} onClick={() => void approve()} data-used-approve>
              {busy && <Loader2 className="animate-spin" />} {f("approve")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
