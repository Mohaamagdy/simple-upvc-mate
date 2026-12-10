import { createFileRoute } from "@tanstack/react-router";
import { QuotationEditor } from "@/components/QuotationBuilder";

/** Edit a quotation built in the app, while it is still a quotation (0034). */
export const Route = createFileRoute("/quotations_/$id")({
  component: QuotationEditPage,
});

function QuotationEditPage() {
  const { id } = Route.useParams();
  return <QuotationEditor key={id} orderId={id} />;
}
