import { createFileRoute } from "@tanstack/react-router";
import { QuotationEditor } from "@/components/QuotationBuilder";

/** A new quotation, built line by line on a full page (0034). */
export const Route = createFileRoute("/quotations_/new")({
  component: () => <QuotationEditor />,
});
