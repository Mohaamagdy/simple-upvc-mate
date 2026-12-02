import { createFileRoute } from "@tanstack/react-router";
import { OrderBook } from "@/components/OrderBook";

/** Approved jobs onwards. Quotations live on /quotations. */
export const Route = createFileRoute("/orders")({
  component: () => <OrderBook mode="orders" />,
});
