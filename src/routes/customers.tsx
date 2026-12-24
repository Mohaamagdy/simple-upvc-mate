import { Link, createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Bot, FileText, Plus, Trash2, Edit2, MoreHorizontal } from "lucide-react";
import { canUseAi } from "@/lib/quote-ai";
import { useStore } from "@/lib/store";
import { addCustomer, updateCustomer, deleteCustomer, type NewCustomer } from "@/lib/db";
import { useLang, useT } from "@/lib/i18n";
import { isPipeline, isSold } from "@/lib/finance";
import { customerTotals } from "@/lib/statements";
import { lastMoves, sortCustomers, type CustomerSort } from "@/lib/customer-order";
import { useKeepView, useKeptView, useShown, type Shown } from "@/lib/list-view";
import { ShowMore } from "@/components/ShowMore";
import { referrerLabel } from "@/lib/referrers";
import { ReferrerPicker, ReferrerTag } from "@/components/ReferrerPicker";
import { useAuth } from "@/lib/auth";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney } from "@/lib/format";
import { ALL_STAGES, OPEN_STAGES, localDay, sameNameCustomers, sameNameList } from "@/lib/crm";
import { CustomerDetail, StageBadge, actKey, stageKey } from "@/components/CustomerDetail";
import { PageHeader, EmptyState } from "@/components/ui-bits";
import { BalanceCell } from "@/components/BalanceCell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import type { Customer, CustomerStage } from "@/lib/types";

export const Route = createFileRoute("/customers")({
  // ?ref=<referrer id>: the customers of one engineer / office.
  validateSearch: (s: Record<string, unknown>): { ref?: string } => (typeof s.ref === "string" && s.ref ? { ref: s.ref } : {}),
  component: Customers,
});

const ALL = "__all__";
const NONE = "__none__";

interface CustomersView {
  q: string;
  stage: string;
  owner: string;
  sort: CustomerSort;
  shown: Shown;
}

function Customers() {
  const t = useT();
  const lang = useLang();
  const { profile } = useAuth();
  const aiOn = canUseAi(profile);
  const isPartner = profile?.role === "partner";
  const isMoneyUser = isPartner || profile?.role === "accountant";
  const isSales = profile?.role === "sales";
  const customers = useStore((s) => s.customers);
  const orders = useStore((s) => s.orders);
  const payments = useStore((s) => s.payments);
  const users = useStore((s) => s.users);
  const referrers = useStore((s) => s.referrers);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const refFilter = search.ref ?? ALL;
  const setRefFilter = (v: string) => navigate({ search: v === ALL ? {} : { ref: v }, replace: true });
  // Back from a statement or the bot: the list as it was left.
  const kept = useKeptView<CustomersView>("customers", profile?.id);
  const [q, setQ] = useState(kept.q ?? "");
  const [stageFilter, setStageFilter] = useState<string>(kept.stage ?? ALL);
  const [ownerFilter, setOwnerFilter] = useState<string>(kept.owner ?? ALL);
  const [sort, setSort] = useState<CustomerSort>(kept.sort ?? "move");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);

  const nameOf = (uid?: string | null) => users.find((u) => u.id === uid)?.name;
  const today = localDay();

  const filtered = useMemo(
    () =>
      customers.filter(
        (c) =>
          [c.customerNo, c.name, c.mobile, c.address].join(" ").toLowerCase().includes(q.trim().toLowerCase()) &&
          (stageFilter === ALL || (c.stage ?? "lead") === stageFilter) &&
          (refFilter === ALL || (refFilter === NONE ? !c.referrerId : c.referrerId === refFilter)) &&
          (ownerFilter === ALL ||
            (ownerFilter === NONE ? !c.assignedTo : c.assignedTo === ownerFilter)),
      ),
    [customers, q, stageFilter, ownerFilter, refFilter],
  );

  // Card figures come from the statement itself (statements.ts), so a deposit
  // on an open quotation and an advance not yet applied to a job show here too.
  const all = useStore((x) => x);
  const money = useMemo(() => customerTotals(all), [all]);
  const moves = useMemo(() => lastMoves({ customers, orders, payments }), [customers, orders, payments]);
  const sorted = useMemo(
    () => sortCustomers(filtered, sort, moves, (id) => money.get(id)?.balance ?? 0),
    [filtered, sort, moves, money],
  );
  // Only the first cards are drawn; the search and the filters cover every customer.
  const { shown, more } = useShown(JSON.stringify([q, stageFilter, refFilter, ownerFilter, sort]), kept.shown);
  const cards = sorted.slice(0, shown.n);
  useKeepView<CustomersView>("customers", profile?.id, { q, stage: stageFilter, owner: ownerFilter, sort, shown });
  const stats = (id: string) => {
    const own = orders.filter((o) => o.customerId === id);
    const m = money.get(id) ?? { lines: 0, debit: 0, credit: 0, balance: 0 };
    return {
      contracts: own.filter(isSold).length,
      quotes: own.filter(isPipeline).length,
      lines: m.lines, total: m.debit, paid: m.credit, remaining: m.balance,
    };
  };

  // Sales delete only their own customer with nothing on it: no order or quotation
  // in any status and no payment. The database checks the same (0077), including
  // advances sales cannot see.
  const canDelete = (c: Customer) =>
    isPartner ||
    (isSales &&
      !!profile &&
      c.assignedTo === profile.id &&
      !orders.some((o) => o.customerId === c.id) &&
      !payments.some((p) => p.customerId === c.id));

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteCustomer(id);
      toast.success(t("delete"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };


  return (
    <div>
      <PageHeader
        title={t("customers")}
        action={
          <Button
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus className="h-4 w-4 me-1" /> {t("addCustomer")}
          </Button>
        }
      />

      {/* ---- filters ---- */}
      <div className="mb-3 flex flex-wrap gap-2">
        <Input
          placeholder={t("search")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-xs"
        />
        <div className="w-44">
          <Select value={stageFilter} onValueChange={setStageFilter}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("allStages")}</SelectItem>
              {ALL_STAGES.map((s) => (
                <SelectItem key={s} value={s}>{t(stageKey(s))}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {referrers.length > 0 && (
          <div className="w-48">
            <Select value={refFilter} onValueChange={setRefFilter}>
              <SelectTrigger data-filter-referrer><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t("allSources")}</SelectItem>
                <SelectItem value={NONE}>{t("directCustomer")}</SelectItem>
                {referrers.map((r) => (
                  <SelectItem key={r.id} value={r.id}>{referrerLabel(r, lang)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {isMoneyUser && (
          <div className="w-44">
            <Select value={ownerFilter} onValueChange={setOwnerFilter}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t("everyone")}</SelectItem>
                <SelectItem value={NONE}>{t("unassigned")}</SelectItem>
                {users
                  .filter((u) => u.role === "sales" || u.role === "partner")
                  .map((u) => (
                    <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {t("sortBy")}
          <div className="w-44">
            <Select value={sort} onValueChange={(v) => setSort(v as CustomerSort)}>
              <SelectTrigger className="text-foreground" aria-label={t("sortBy")} data-customer-sort><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="move">{t("sortMove")}</SelectItem>
                <SelectItem value="balance">{t("sortBalance")}</SelectItem>
                <SelectItem value="name">{t("sortName")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {cards.map((c) => {
            const st = stats(c.id);
            const quotesOnly = st.contracts === 0 && st.quotes > 0;
            const stage: CustomerStage = c.stage ?? "lead";
            const late = OPEN_STAGES.includes(stage) && !!c.nextActionDate && c.nextActionDate < today;
            return (
              <div
                key={c.id}
                className="card-surface min-w-0 cursor-pointer p-4 transition-shadow hover:shadow-md"
                onClick={() => setViewId(c.id)}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {c.customerNo && (
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground" dir="ltr">
                          #{c.customerNo}
                        </span>
                      )}
                      <span className="font-semibold truncate">{c.name}</span>
                      <StageBadge stage={stage} />
                      <ReferrerTag referrerId={c.referrerId} />
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      {[c.mobile, c.address].filter(Boolean).join(" • ")}
                    </div>
                  </div>
                  {/* Phones: edit and delete sit in a menu; statement and bot are labelled buttons below. */}
                  <div className="md:hidden shrink-0" onClick={(e) => e.stopPropagation()}>
                    <DropdownMenu modal={false}>
                      <DropdownMenuTrigger asChild>
                        <Button variant="outline" size="icon" className="h-11 w-11" aria-label={t("actions")} data-customer-menu={c.id}>
                          <MoreHorizontal className="h-5 w-5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                        <DropdownMenuItem
                          className="min-h-11"
                          onSelect={() => {
                            setEditing(c);
                            setOpen(true);
                          }}
                        >
                          <Edit2 className="h-4 w-4 me-2" /> {t("edit")}
                        </DropdownMenuItem>
                        {canDelete(c) && (
                          <DropdownMenuItem className="min-h-11 text-destructive" onSelect={() => remove(c.id)}>
                            <Trash2 className="h-4 w-4 me-2" /> {t("delete")}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <div className="hidden md:flex gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    {isMoneyUser && (
                      <Button variant="ghost" size="icon" asChild aria-label={t("printStatement")} title={t("printStatement")}>
                        <Link to="/statement/$kind/$id" params={{ kind: "customer", id: c.id }} data-open-statement={c.id}>
                          <FileText className="h-4 w-4" />
                        </Link>
                      </Button>
                    )}
                    {aiOn && (
                      <Button variant="ghost" size="icon" asChild aria-label={t("artBot")} title={t("artBot")}>
                        <Link to="/art-bot" search={{ customer: c.id }} data-art-bot={c.customerNo ?? c.id}>
                          <Bot className="h-4 w-4 text-primary" />
                        </Link>
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setEditing(c);
                        setOpen(true);
                      }}
                    >
                      <Edit2 className="h-4 w-4" />
                    </Button>
                    {canDelete(c) && (
                      <Button variant="ghost" size="icon" onClick={() => remove(c.id)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  {isMoneyUser && (
                    <span className="text-muted-foreground">
                      {t("assignedTo")}: <span className="text-foreground">{nameOf(c.assignedTo) ?? t("unassigned")}</span>
                    </span>
                  )}
                  {c.nextActionType && c.nextActionDate && OPEN_STAGES.includes(stage) && (
                    <span className={late ? "font-semibold text-destructive" : "text-muted-foreground"}>
                      {t(actKey(c.nextActionType))} — {fmtDate(c.nextActionDate)}
                    </span>
                  )}
                </div>

                {/* Open quotations only and no money yet: one line, not a row of zeros. */}
                {quotesOnly && st.lines === 0 && (
                  <div className="mt-3 text-xs text-muted-foreground" data-open-quotes={st.quotes}>
                    {t("openQuotes")}: <span className="font-semibold text-sm text-foreground">{st.quotes}</span>
                  </div>
                )}
                {(st.contracts > 0 || st.lines > 0) && (
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3 text-xs [&>div]:min-w-0">
                    {quotesOnly ? (
                      // A deposit on a quotation: what was paid, and no contract value yet.
                      <div data-open-quotes={st.quotes}>
                        <div className="text-muted-foreground">{t("openQuotes")}</div>
                        <div className="font-semibold text-sm">{st.quotes}</div>
                      </div>
                    ) : (
                      <>
                        <div data-contracts={st.contracts}>
                          <div className="text-muted-foreground">{t("totalOrders")}</div>
                          <div className="font-semibold text-sm">
                            {st.contracts}
                            {st.quotes > 0 && (
                              <span className="ms-2 inline-block text-xs font-normal text-muted-foreground" data-open-quotes={st.quotes}>
                                {t("openQuotes")}: {st.quotes}
                              </span>
                            )}
                          </div>
                        </div>
                        <div>
                          <div className="text-muted-foreground">{t("total")}</div>
                          <div className="font-semibold text-sm">{fmtMoney(st.total)}</div>
                        </div>
                      </>
                    )}
                    <div>
                      <div className="text-muted-foreground">{t("paid")}</div>
                      <div className="font-semibold text-sm text-success">{fmtMoney(st.paid)}</div>
                    </div>
                    <BalanceCell value={st.remaining} />
                  </div>
                )}
                {(isMoneyUser || aiOn) && (
                  <div
                    className={`mt-3 grid gap-2 md:hidden ${isMoneyUser && aiOn ? "grid-cols-2" : "grid-cols-1"}`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {isMoneyUser && (
                      <Button variant="secondary" className="h-11" asChild>
                        <Link to="/statement/$kind/$id" params={{ kind: "customer", id: c.id }}>
                          <FileText className="h-4 w-4 me-1.5" /> {t("printStatement")}
                        </Link>
                      </Button>
                    )}
                    {aiOn && (
                      <Button variant="secondary" className="h-11" asChild>
                        <Link to="/art-bot" search={{ customer: c.id }}>
                          <Bot className="h-4 w-4 me-1.5" /> {t("askBot")}
                        </Link>
                      </Button>
                    )}
                  </div>
                )}
                {c.notes && (
                  <div className="mt-3 text-xs text-muted-foreground border-t border-border pt-2 break-words">
                    {c.notes}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <ShowMore shown={cards.length} total={filtered.length} onMore={more} />
        </>
      )}

      <CustomerDialog open={open} setOpen={setOpen} editing={editing} />
      <CustomerDetail id={viewId} onClose={() => setViewId(null)} />
    </div>
  );
}

function CustomerDialog({
  open,
  setOpen,
  editing,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  editing: Customer | null;
}) {
  const t = useT();
  const [form, setForm] = useState<NewCustomer>({
    name: "",
    mobile: "",
    address: "",
    notes: "",
    referrerId: null,
  });

  useMemo(() => {
    if (editing)
      setForm({
        name: editing.name,
        mobile: editing.mobile,
        address: editing.address,
        notes: editing.notes,
        referrerId: editing.referrerId ?? null,
      });
    else setForm({ name: "", mobile: "", address: "", notes: "", referrerId: null });
  }, [editing, open]);

  const customers = useStore((x) => x.customers);
  // With no mobile there is nothing else to tell a repeat by: warn on the same name.
  const sameName = useMemo(
    () => (form.mobile.trim() ? [] : sameNameCustomers(form.name, customers, editing?.id)),
    [form.name, form.mobile, customers, editing],
  );

  const submit = async () => {
    if (!form.name.trim()) {
      toast.error(t("name"));
      return;
    }
    try {
      if (editing) {
        await updateCustomer(editing.id, form);
      } else {
        await addCustomer(form);
      }
      setOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? t("edit") : t("addCustomer")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>{t("name")}</Label>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div>
            <Label>{`${t("mobile")} (${t("optional")})`}</Label>
            <Input
              value={form.mobile}
              type="tel"
              inputMode="tel"
              dir="ltr"
              onChange={(e) => setForm({ ...form, mobile: e.target.value })}
            />
            {sameName.length > 0 && (
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-400" data-same-name>
                {t("sameNameCustomer").replace("{list}", sameNameList(sameName))}
              </p>
            )}
          </div>
          <div>
            <Label>{t("address")}</Label>
            <Input
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </div>
          <ReferrerPicker value={form.referrerId ?? null} onChange={(referrerId) => setForm({ ...form, referrerId })} />
          <div>
            <Label>{t("notes")}</Label>
            <Textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
          <Button onClick={submit}>{t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

