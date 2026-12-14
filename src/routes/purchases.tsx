import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Eye, FileText, Plus, Trash2 } from "lucide-react";
import { useStore } from "@/lib/store";
import { deletePurchase } from "@/lib/db";
import { useT } from "@/lib/i18n";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { PurchaseDetail } from "@/components/PurchaseDetail";
import { NewPurchaseDialog } from "@/components/PurchaseInvoice";

export const Route = createFileRoute("/purchases")({
  component: Purchases,
});

function Purchases() {
  const t = useT();
  const purchases = useStore((s) => s.purchases);
  const suppliers = useStore((s) => s.suppliers);
  const [open, setOpen] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);

  const supplierName = (id: string) =>
    suppliers.find((s) => s.id === id)?.name ?? "—";

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deletePurchase(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  // Service suppliers' bills (transport…) are costs, not purchases: they live on the supplier.
  const sorted = useMemo(() => {
    const service = new Set(suppliers.filter((x) => x.kind === "service").map((x) => x.id));
    return purchases.filter((p) => !service.has(p.supplierId)).sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [purchases, suppliers]);

  return (
    <div>
      <PageHeader
        title={t("purchases")}
        action={
          <Button onClick={() => setOpen(true)} disabled={suppliers.length === 0}>
            <Plus className="h-4 w-4 me-1" /> {t("addPurchase")}
          </Button>
        }
      />

      <p className="mb-4 text-sm text-muted-foreground">
        {t("purchaseHint")}
      </p>

      {suppliers.length === 0 && (
        <div className="card-surface p-4 text-sm text-muted-foreground">
          {t("addSupplier")}
        </div>
      )}

      {sorted.length === 0 ? (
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
                <th className="text-start p-3">{t("breakdown")}</th>
                <th className="text-start p-3"></th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((p) => (
                <tr key={p.id} className="border-t border-border">
                  <td className="p-3 text-muted-foreground">
                    {fmtDate(p.date)}
                    {p.invoiceNo && <div className="text-[11px]" dir="auto">{t("invoiceNoShort")} {p.invoiceNo}</div>}
                  </td>
                  <td className="p-3">
                    {supplierName(p.supplierId)}
                    {p.isOpening && (
                      <span className="ms-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                        {t("openingBalanceTag")}
                      </span>
                    )}
                  </td>
                  <td className="p-3 font-medium">{fmtMoney(p.total)}</td>
                  <td className="p-3 text-success">{fmtMoney(p.paid)}</td>
                  <td className="p-3 text-destructive">
                    {fmtMoney(p.total - p.paid)}
                  </td>
                  <td className="p-3">
                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                      <FileText className="h-3.5 w-3.5" />{" "}
                      {(p.attachments ?? []).length}
                    </span>
                  </td>
                  <td className="p-3">
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" onClick={() => setViewId(p.id)}>
                        <Eye className="h-4 w-4 me-1" /> {t("view")}
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => remove(p.id)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <NewPurchaseDialog open={open} setOpen={setOpen} />
      <PurchaseDetail id={viewId} onClose={() => setViewId(null)} />
    </div>
  );
}
