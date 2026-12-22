import { createFileRoute } from "@tanstack/react-router";
import { ApprovePage } from "./approve.$token";

/** The short customer link to the drawings (0076): the same page as /approve/$token. */
export const Route = createFileRoute("/a/$token")({
  component: ApprovePage,
});
