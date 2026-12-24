import { useState } from "react";
import { BadgeCheck, CheckCircle2, Eye, FileDown, Lock, LockOpen, PenLine, Printer, Share2, TriangleAlert, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WindowDrawing, WindowShapeDialog } from "@/components/WindowShapeDialog";
import { DrawingsApprovalStatus, SendApprovalButton } from "@/components/DrawingsApproval";
import { confirmDrawings, reopenDrawings, setLineShapes, updateOrder } from "@/lib/db";
import { useAuth } from "@/lib/auth";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney } from "@/lib/format";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { QUOTE_T, type QuoteTKey } from "@/lib/i18n-quote";
import { printDrawings } from "@/lib/print-docs";
import { downloadPdf, drawingsPdfJob, sharePdfWhatsApp } from "@/lib/pdf-docs";
import { useStore } from "@/lib/store";
import type { Order, UserRole } from "@/lib/types";
import { drawClearanceOf, fromNotes, parseShapeFixes, shapeProblems, withClearance, type ShapeFixes, type WindowShape } from "@/lib/window-shape";
import { quoteConfig } from "@/lib/quote";
import { withShapes } from "@/lib/quote-options";

/** Any job with lines gets a drawings sheet, quotations too (print before approval). */
export const hasDrawings = (o: Pick<Order, "status" | "quote">) =>
  !!o.quote?.lines?.length && !["rejected", "cancelled"].includes(o.status);

/** Who may change the drawings (0059): sales until production starts, partners / the accountant always. */
/** Once a job enters production it is frozen; only a partner may still correct it (matches the database's job_started). */
export const jobStarted = (status: Order["status"]) =>
  status === "in_production" || status === "ready_for_installation" || status === "installing" || status === "completed" || status === "cancelled";
export const jobLockedFor = (o: Pick<Order, "status">, role: UserRole | undefined) => jobStarted(o.status) && role !== "partner";

/** Who may draw / change the drawings before they are confirmed (0059/0061), and so confirm them (0062). */
const mayDraw = (o: Pick<Order, "status">, role: UserRole | undefined) =>
  !jobLockedFor(o, role) &&
  (role === "partner" || role === "accountant" || (role === "sales" && (o.status === "quotation" || o.status === "approved")));

/** Confirmed drawings are locked for everyone (0068); a partner reopens them first, which cancels the confirmation. */
export const canEditDrawings = (o: Pick<Order, "status" | "drawingsConfirmedAt">, role: UserRole | undefined) =>
  mayDraw(o, role) && !o.drawingsConfirmedAt;

/** A partner may reopen confirmed drawings for editing (0068). */
export const canReopenDrawings = (o: Pick<Order, "status" | "quote" | "drawingsConfirmedAt">, role: UserRole | undefined) =>
  role === "partner" && hasDrawings(o) && !!o.drawingsConfirmedAt;

/** Whoever may draw may confirm, once; the database checks it again (confirm_drawings). */
export const canConfirmDrawings = (o: Pick<Order, "status" | "quote" | "drawingsConfirmedAt">, role: UserRole | undefined) =>
  hasDrawings(o) && !o.drawingsConfirmedAt && mayDraw(o, role);

/**
 * Review every Poz's drawing before printing the drawings sheet: lines with
 * missing details are flagged (they still print, with the type's usual shape).
 * `canEdit`: see canEditDrawings (the database checks it again). Only the
 * shapes are saved, with one exception: on an open quotation, Georgian decor
 * is priced by the crossings in the drawing, so its count and the total follow.
 */
export function DrawingsSheet({ order, open, onClose, canEdit }: { order: Order; open: boolean; onClose: () => void; canEdit: boolean }) {
  const s = useStore((st) => st);
  const t = useT();
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [fixText, setFixText] = useState("");
  const [fix, setFix] = useState<ShapeFixes | null>(null);
  const { profile } = useAuth();
  const canConfirm = canConfirmDrawings(order, profile?.role);
  const canReopen = canReopenDrawings(order, profile?.role);
  const confirmed = !!order.drawingsConfirmedAt;
  const lines = order.quote?.lines ?? [];
  const issues = lines.map((l) => shapeProblems(l));
  // The cards show the drawings file's sizes: after the manufacturing clearance.
  const clearance = drawClearanceOf(quoteConfig(s.company));
  const flagged = issues.filter((p) => p.length).length;

  const saveShapes = async (shapes: { i: number; shape: WindowShape | null }[], done: string) => {
    const moved = order.quote ? withShapes(order.quote, shapes) : null;
    // The price of a contract is agreed: only its drawings change.
    if (moved && order.status === "quotation") {
      await updateOrder(order.id, moved);
      toast.success(`${done} · ${tq("decorRepriced")} ${fmtMoney(moved.total)}`);
      return;
    }
    await setLineShapes(order.id, shapes);
    toast.success(done);
    if (moved) toast.info(tq("decorKept"));
  };

  const saveShape = async (i: number, shape: WindowShape | undefined) => {
    if (!order.quote) return;
    setSaving(true);
    try {
      await saveShapes([{ i, shape: shape ?? null }], tq("shapeSaved"));
      setEditIdx(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const confirm = async () => {
    if (!(await confirmDialog(tq("drawingsConfirmAsk")))) return;
    setSaving(true);
    try {
      await confirmDrawings(order.id);
      toast.success(tq("drawingsConfirmedMsg"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  // Partner: unlock confirmed drawings. The confirmation is cancelled; the customer's old approval stays on record.
  const reopen = async () => {
    if (!(await confirmDialog(tq("drawingsReopenAsk")))) return;
    setSaving(true);
    try {
      await reopenDrawings(order.id);
      toast.success(tq("drawingsReopened"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const saveFixes = async () => {
    if (!fix?.fixes.length) return;
    setSaving(true);
    try {
      await saveShapes(fix.fixes.map((f) => ({ i: f.idx, shape: f.after })), tq("fixSaved"));
      setFix(null);
      setFixText("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
        {/* Header and buttons stay put, only the drawings scroll: Close is always in reach on a phone. */}
        <DialogContent className="flex max-h-[92dvh] max-w-5xl flex-col gap-0 overflow-hidden p-0 sm:p-0" data-drawings-review>
          <DialogHeader className="border-b px-4 pb-3 pt-4 sm:px-6">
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
              {!canEdit && (
                <span className="ms-2 text-muted-foreground">
                  · {confirmed && !jobStarted(order.status) ? tq("drawingsConfirmedViewOnly") : tq("drawingsViewOnly")}
                </span>
              )}
            </DialogDescription>
            <div data-drawings-confirmed={confirmed ? "yes" : "no"} className={`flex items-center gap-1.5 text-sm font-medium ${confirmed ? "text-emerald-700" : "text-amber-700"}`}>
              {confirmed ? <BadgeCheck className="h-4 w-4" /> : <Lock className="h-4 w-4 opacity-60" />}
              {confirmed ? `${tq("drawingsConfirmedOn")} · ${fmtDate(order.drawingsConfirmedAt as string)}` : tq("drawingsNotConfirmedYet")}
            </div>
            <DrawingsApprovalStatus order={order} />
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 sm:px-6">
          {canEdit && (
            <div className="rounded-lg border bg-muted/30 p-2 space-y-2" data-drawings-fix>
              <div className="flex items-center gap-1.5 text-sm font-medium">
                <Wand2 className="h-4 w-4" /> {tq("fixTitle")}
              </div>
              <p className="text-xs text-muted-foreground">{tq("fixHint")}</p>
              <Textarea
                dir="rtl"
                rows={2}
                value={fixText}
                data-drawings-fix-text
                onChange={(e) => {
                  setFixText(e.target.value);
                  setFix(null);
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" data-drawings-fix-preview disabled={!fixText.trim()} onClick={() => setFix(parseShapeFixes(fixText, lines))}>
                  <Eye className="h-4 w-4 me-1" /> {tq("fixPreview")}
                </Button>
                {fix && fix.fixes.length > 0 && (
                  <Button size="sm" data-drawings-fix-save disabled={saving} onClick={() => saveFixes()}>
                    {tq("fixSave")} ({fix.fixes.length})
                  </Button>
                )}
              </div>
              {fix && (
                <div className="space-y-2" data-drawings-fix-result>
                  {!fix.fixes.length && !fix.missing.length && !fix.unread.length && <p className="text-xs text-amber-800">{tq("fixNone")}</p>}
                  {fix.missing.length > 0 && (
                    <p className="text-xs text-amber-800" data-fix-missing>
                      {tq("fixMissing")}: {fix.missing.join("، ")}
                    </p>
                  )}
                  {fix.unread.length > 0 && (
                    <p className="text-xs text-amber-800" data-fix-unread>
                      {tq("fixUnread")} Poz {fix.unread.join("، ")}
                    </p>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    {fix.fixes.map((f) => (
                      <div key={f.idx} className="rounded border bg-background p-2" data-fix-poz={f.poz}>
                        <div className="text-xs">
                          <b>Poz {f.poz}</b> · <span className="text-muted-foreground">{f.phrase}</span>
                        </div>
                        <div className="mt-1 grid grid-cols-2 gap-1 text-center text-[11px] text-muted-foreground">
                          <div>
                            {tq("fixBefore")}
                            <div className="flex justify-center rounded bg-white p-1">
                              <WindowDrawing line={lines[f.idx]} boxW={130} boxH={130} />
                            </div>
                          </div>
                          <div>
                            {tq("fixAfter")}
                            <div className="flex justify-center rounded bg-white p-1 ring-1 ring-emerald-400" data-fix-after>
                              <WindowDrawing line={{ ...lines[f.idx], shape: f.after }} boxW={130} boxH={130} />
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {lines.map((l, i) => (
              <div key={i} data-drawing-card={l.poz} className={`rounded-lg border p-2 flex flex-col gap-2 ${issues[i].length ? "border-amber-400" : ""}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <b>Poz {l.poz}</b>
                  <span className="truncate text-sm text-amber-700">{l.location}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  {l.type} · {withClearance(l, clearance).width} × {withClearance(l, clearance).height} · {l.count}
                </div>
                <div className="flex justify-center rounded bg-white p-1">
                  <WindowDrawing line={withClearance(l, clearance)} boxW={240} boxH={240} />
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
          </div>
          {/* Phone: two rows (print + confirm, then three small ones); the X closes. Wider screens: one row as before. */}
          <div className="flex flex-col gap-2 border-t px-3 py-2.5 sm:flex-row sm:flex-wrap sm:justify-end sm:px-6 sm:py-3" data-drawings-actions>
            <Button variant="outline" className="hidden sm:order-1 sm:inline-flex" onClick={onClose}>
              {t("close")}
            </Button>
            <div className="grid grid-cols-2 gap-2 sm:contents">
              <Button
                data-drawings-print
                className={`sm:order-5 ${canReopen || canConfirm ? "" : "col-span-2"}`}
                onClick={() => {
                  if (!printDrawings(s, order, (k) => t(k as TKey), lang)) toast.error(t("popupBlocked"));
                }}
              >
                <Printer className="h-4 w-4 me-1" /> {tq("drawingsPrint")}
              </Button>
              {canReopen && (
                <Button variant="outline" className="sm:order-2" data-drawings-reopen disabled={saving} onClick={() => reopen()}>
                  <LockOpen className="h-4 w-4 me-1" /> {tq("drawingsReopen")}
                </Button>
              )}
              {canConfirm && (
                <Button variant="secondary" className="sm:order-4" data-drawings-confirm disabled={saving} onClick={() => confirm()}>
                  <BadgeCheck className="h-4 w-4 me-1" /> {tq("drawingsConfirm")}
                </Button>
              )}
            </div>
            <div className={`grid gap-2 sm:contents ${canConfirm ? "grid-cols-3" : "grid-cols-2"}`}>
              <Button
                variant="outline"
                className="px-1.5 text-[13px] sm:order-7 sm:px-4 sm:text-sm"
                data-drawings-whatsapp
                onClick={() => sharePdfWhatsApp(drawingsPdfJob(s, order, (k) => t(k as TKey), lang))}
              >
                <Share2 className="h-4 w-4 me-1" />
                <span className="sm:hidden">{tq("pdfWhatsAppShort")}</span>
                <span className="hidden sm:inline">{tq("pdfWhatsApp")}</span>
              </Button>
              <Button
                variant="outline"
                className="px-1.5 text-[13px] sm:order-6 sm:px-4 sm:text-sm"
                data-drawings-pdf
                onClick={() => downloadPdf(drawingsPdfJob(s, order, (k) => t(k as TKey), lang))}
              >
                <FileDown className="h-4 w-4 me-1" />
                <span className="sm:hidden">{tq("pdfShort")}</span>
                <span className="hidden sm:inline">{tq("pdfDownload")}</span>
              </Button>
              {canConfirm && <SendApprovalButton order={order} short className="min-w-0 space-y-1 sm:order-3" />}
            </div>
          </div>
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
