import { createFileRoute } from "@tanstack/react-router";
import { PurchaseInvoiceForm } from "@/components/PurchaseInvoice";

/** A new supplier invoice, as a table on a full page (?supplier= picks the supplier). */
export const Route = createFileRoute("/bills_/new")({
  validateSearch: (s: Record<string, unknown>): { supplier?: string; edit?: string } => ({
    ...(typeof s.supplier === "string" && s.supplier ? { supplier: s.supplier } : {}),
    // ?edit= an invoice that waits for approval (0075).
    ...(typeof s.edit === "string" && s.edit ? { edit: s.edit } : {}),
  }),
  component: NewBillPage,
});

function NewBillPage() {
  const { supplier, edit } = Route.useSearch();
  return <PurchaseInvoiceForm key={edit ?? "new"} initialSupplier={supplier} editId={edit} />;
}
