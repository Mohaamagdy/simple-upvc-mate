import { createFileRoute } from "@tanstack/react-router";
import { BillView } from "@/components/PurchaseDetail";

/** One supplier invoice: its lines, payments and attached files. */
export const Route = createFileRoute("/bills_/$id")({
  component: BillPage,
});

function BillPage() {
  const { id } = Route.useParams();
  return <BillView key={id} id={id} />;
}
