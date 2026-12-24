import { createFileRoute } from "@tanstack/react-router";
import { OrderBook } from "@/components/OrderBook";

/** Approved jobs onwards. Quotations live on /quotations. */
export const Route = createFileRoute("/orders")({
  // ?q=<number>: opens on one document.
  validateSearch: (s: Record<string, unknown>): { q?: string } => (s.q ? { q: String(s.q) } : {}),
  component: Page,
});

function Page() {
  return <OrderBook mode="orders" search={Route.useSearch().q} />;
}
