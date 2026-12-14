import { createFileRoute } from "@tanstack/react-router";
import { PurchaseInvoiceForm } from "@/components/PurchaseInvoice";

/** A new supplier invoice, as a table on a full page (?supplier= picks the supplier). */
export const Route = createFileRoute("/bills_/new")({
  validateSearch: (s: Record<string, unknown>): { supplier?: string } =>
    typeof s.supplier === "string" && s.supplier ? { supplier: s.supplier } : {},
  component: NewBillPage,
});

function NewBillPage() {
  const { supplier } = Route.useSearch();
  return <PurchaseInvoiceForm initialSupplier={supplier} />;
}
