import { createFileRoute, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { PartyStatementPage, type StatementKind, type StatementSearch } from "@/components/PartyStatement";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown) => (typeof v === "string" && DAY.test(v) ? v : undefined);

/** كشف حساب for a customer or a supplier, with the period and the job in the URL. */
export const Route = createFileRoute("/statement/$kind/$id")({
  beforeLoad: ({ params }) => {
    if (params.kind !== "customer" && params.kind !== "supplier") throw notFound();
  },
  validateSearch: (s: Record<string, unknown>): StatementSearch => ({
    from: day(s.from),
    to: day(s.to),
    order: typeof s.order === "string" && s.order ? s.order : undefined,
  }),
  component: StatementRoute,
});

function StatementRoute() {
  const { kind, id } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const k = kind as StatementKind;
  const back = () => {
    if (window.history.length > 1) router.history.back();
    else void navigate({ to: k === "customer" ? "/customers" : "/suppliers" });
  };
  return (
    <PartyStatementPage
      key={`${k}-${id}`}
      kind={k}
      id={id}
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
      onBack={back}
    />
  );
}
