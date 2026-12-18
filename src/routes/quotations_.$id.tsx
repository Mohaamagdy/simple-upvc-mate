import { createFileRoute } from "@tanstack/react-router";
import { QuotationPage } from "@/components/QuotationPage";

/**
 * A quotation's own page: edited here while it is a quotation built in the app
 * (0034), view only once it is an order (0062); its steps and its log below.
 */
export const Route = createFileRoute("/quotations_/$id")({
  component: QuotationViewPage,
});

function QuotationViewPage() {
  const { id } = Route.useParams();
  return <QuotationPage key={id} id={id} />;
}
