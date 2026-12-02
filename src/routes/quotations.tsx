import { createFileRoute } from "@tanstack/react-router";
import { OrderBook } from "@/components/OrderBook";

/** Open and rejected quotations. Approving one moves it to /orders. */
export const Route = createFileRoute("/quotations")({
  component: () => <OrderBook mode="quotations" />,
});
