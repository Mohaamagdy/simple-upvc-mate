import { useState } from "react";
import { CheckCircle2, PenLine, Printer, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WindowDrawing, WindowShapeDialog } from "@/components/WindowShapeDialog";
import { updateOrder } from "@/lib/db";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { QUOTE_T, type QuoteTKey } from "@/lib/i18n-quote";
import { printDrawings } from "@/lib/print-docs";
import { useStore } from "@/lib/store";
import type { Order } from "@/lib/types";
import { fromNotes, shapeProblems, type WindowShape } from "@/lib/window-shape";

/** Orders past approval get a drawings sheet (0059). */
export const hasDrawings = (o: Pick<Order, "status" | "quote">) =>
  !!o.quote?.lines?.length && !["quotation", "rejected", "cancelled"].includes(o.status);

/**
 * Review every Poz's drawing before printing the drawings sheet: lines with
 * missing details are flagged (they still print, with the type's usual shape).
 * `canEdit`: after approval only partners / the accountant may change the
 * quotation (the database refuses sales).
 */
export function DrawingsSheet({ order, open, onClose, canEdit }: { order: Order; open: boolean; onClose: () => void; canEdit: boolean }) {
  const s = useStore((st) => st);
  const t = useT();
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const lines = order.quote?.lines ?? [];
  const issues = lines.map((l) => shapeProblems(l));
  const flagged = issues.filter((p) => p.length).length;

  const saveShape = async (i: number, shape: WindowShape | undefined) => {
    if (!order.quote) return;
    setSaving(true);
    try {
      await updateOrder(order.id, { quote: { ...order.quote, lines: order.quote.lines.map((l, k) => (k === i ? { ...l, shape } : l)) } });
      toast.success(tq("shapeSaved"));
      setEditIdx(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto" data-drawings-review>
          <DialogHeader>
            <DialogTitle>
              {tq("drawingsReview")} · {order.number}
            </DialogTitle>
            <DialogDescription className="flex items-center gap-1.5" data-drawings-summary>
              {flagged ? (
                <>
                  <TriangleAlert className="h-4 w-4 text-amber-600" /> {tq("drawingsIssues")}: {flagged}
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" /> {tq("drawingsAllOk")}
                </>
              )}
              {!canEdit && <span className="ms-2 text-muted-foreground">· {tq("drawingsViewOnly")}</span>}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {lines.map((l, i) => (
              <div key={i} data-drawing-card={l.poz} className={`rounded-lg border p-2 flex flex-col gap-2 ${issues[i].length ? "border-amber-400" : ""}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <b>Poz {l.poz}</b>
                  <span className="truncate text-sm text-amber-700">{l.location}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  {l.type} · {l.width} × {l.height} · {l.count}
                </div>
                <div className="flex justify-center rounded bg-white p-1">
                  <WindowDrawing line={l} boxW={240} boxH={240} />
                </div>
                {fromNotes(l) && (
                  <div className="text-xs text-sky-800 bg-sky-50 rounded px-1.5 py-1" data-drawing-from-notes>
                    {tq("shapeFromNotes")}: {l.notes}
                  </div>
                )}
                {issues[i].length > 0 && (
                  <ul className="text-xs text-amber-900 space-y-0.5" data-drawing-issues>
                    {issues[i].map((p) => (
                      <li key={p} className="flex gap-1">
                        <TriangleAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        {tq(p)}
                      </li>
                    ))}
                  </ul>
                )}
                {canEdit && (
                  <Button size="sm" variant="outline" className="mt-auto" data-drawing-edit={l.poz} onClick={() => setEditIdx(i)}>
                    <PenLine className="h-4 w-4 me-1" /> {tq("shapeBtn")}
                  </Button>
                )}
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {t("close")}
            </Button>
            <Button
              data-drawings-print
              onClick={() => {
                if (!printDrawings(s, order, (k) => t(k as TKey), lang)) toast.error(t("popupBlocked"));
              }}
            >
              <Printer className="h-4 w-4 me-1" /> {tq("drawingsPrint")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <WindowShapeDialog
        line={editIdx !== null ? (lines[editIdx] ?? null) : null}
        open={editIdx !== null}
        onClose={() => setEditIdx(null)}
        onSave={(shape) => editIdx !== null && void saveShape(editIdx, shape)}
      />
    </>
  );
}
