import { createFileRoute, redirect } from "@tanstack/react-router";

/** Purchases became the bills page (فواتير الموردين); old links still land there. */
export const Route = createFileRoute("/purchases")({
  beforeLoad: () => {
    throw redirect({ to: "/bills" });
  },
});
