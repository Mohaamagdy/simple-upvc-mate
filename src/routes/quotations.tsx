import { createFileRoute } from "@tanstack/react-router";
import { OrderBook } from "@/components/OrderBook";

/** Open and rejected quotations. Approving one moves it to /orders. */
export const Route = createFileRoute("/quotations")({
  // ?q=<number>: opens on one document.
  validateSearch: (s: Record<string, unknown>): { q?: string } => (s.q ? { q: String(s.q) } : {}),
  component: Page,
});

function Page() {
  return <OrderBook mode="quotations" search={Route.useSearch().q} />;
}
