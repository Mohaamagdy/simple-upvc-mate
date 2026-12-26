import { ReferrerPicker, ReferrerTag } from "@/components/ReferrerPicker";
import { CustomerPicker } from "@/components/CustomerPicker";
import { hasQuoteItems, quoteConfig } from "@/lib/quote";
import { jobOperatingCost, operatingRate } from "@/lib/operating-cost";
import { PendingForOrder } from "@/components/PurchaseLines";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Bot, Check, Download, Eye, FileDown, FileText, ListChecks, PencilRuler, Plus, Printer, ScanText, Share2, Trash2, Upload, X } from "lucide-react";
import { BomReader } from "@/components/BomReader";
import { FILE_ISSUE_NOTE, IssueListDialog } from "@/components/IssueListDialog";
import { UsedForOrder } from "@/components/UsedMaterialsReview";
import { USED_ISSUE_NOTE } from "@/lib/used-materials";
import { JobCloseBox } from "@/components/JobCloseCard";
import { ApprovalBadge, DrawingsApprovalStatus, approvalState } from "@/components/DrawingsApproval";
import { printAttachment } from "@/lib/print-file";
import { useStore } from "@/lib/store";
import { NO_FILTERS, hasDates, hasFilters, listTotals, matchesFilters, monthRange, orderItemCount, sortJobs, sortQuotes, type ListFilters } from "@/lib/order-filters";
import { useKeepView, useKeptView, useShown, type Shown } from "@/lib/list-view";
import { ShowMore } from "@/components/ShowMore";
import { referrerLabel } from "@/lib/referrers";
import { sameNameCustomers, sameNameList } from "@/lib/crm";
import {
  addOrder,
  addCustomer,
  addOrderAttachment,
  addOrderMaterial,
  deleteOrderAttachment,
  deleteOrderMaterial,
  addPayment as savePayment,
  requestPayment,
  deletePayment,
  removeCustomerAllocation,
  deleteOrder,
  getAttachmentUrl,
  rejectQuotation,
  reopenQuotation,
  setCustomerReferrer,
  setOrderStatus,
  updateOrder,
} from "@/lib/db";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { printQuotation, receiptHtml } from "@/lib/print-docs";
import { ViewDocButton } from "@/components/DocViewer";
import { QuotationBuilder } from "@/components/QuotationBuilder";
import { ApproveOptionDialog, OptionChips } from "@/components/QuoteOptions";
import { optionSummaries } from "@/lib/quote-options";
import { DrawingsSheet, canEditDrawings, hasDrawings, jobLockedFor } from "@/components/DrawingsSheet";
import { QUOTE_T } from "@/lib/i18n-quote";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { downloadPdf, quotePdfJob, sharePdfWhatsApp } from "@/lib/pdf-docs";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { orderCost } from "@/lib/finance";
import { customerAdvanceLeft } from "@/lib/prepayments";
import { ApplyAdvanceDialog } from "@/components/AdvancePayments";
import { fmtDuration, productionTime, isDelayed, isOpenJob } from "@/lib/production";
import { AccountSelect } from "@/components/AccountSelect";
import { PaymentRequestRow } from "@/components/PaymentRequests";
import { PaymentFilesButton, ProofPicker, attachProof } from "@/components/AttachmentsPanel";
import { LOST_REASONS } from "@/components/CustomerDetail";
import { useAuth } from "@/lib/auth";
import { canUseAi } from "@/lib/quote-ai";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, PageHeader } from "@/components/ui-bits";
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
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BAR, fmtQty, forJob, jobProfiles, otherProfile } from "@/lib/stock";
import { toast } from "sonner";
import type { Order, OrderAttachment, OrderStatus } from "@/lib/types";

// Remembers the account the accountant last took a payment into, so the next
// payment — even on a different order — defaults to it instead of blank.
let lastPaymentAccount: string | null = null;

/**
 * The life of a job. Each status can only move forward to the ones listed here
 * — which is what stops a quotation nobody signed from being counted as a sale.
 */
const NEXT_STATUS: Record<OrderStatus, { to: OrderStatus; key: TransitionKey }[]> = {
  // Rejecting needs a reason, so it has its own button (reject_quotation, 0030).
  quotation: [{ to: "approved", key: "approveOrder" }],
  rejected: [],
  approved: [
    { to: "in_production", key: "startProduction" },
    { to: "cancelled", key: "cancelOrder" },
  ],
  in_production: [{ to: "ready_for_installation", key: "finishProduction" }],
  ready_for_installation: [{ to: "installing", key: "startInstallation" }],
  installing: [{ to: "completed", key: "finishInstallation" }],
  completed: [],
  cancelled: [],
};

type TransitionKey =
  | "approveOrder"
  | "startProduction"
  | "finishProduction"
  | "startInstallation"
  | "finishInstallation"
  | "cancelOrder";

// Attachments live in the shared cloud storage bucket.
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = ["pdf", "xls", "xlsx"];

type DraftAttachment = {
  file: File;
  name: string;
  size: number;
  type: string;
  kind: OrderAttachment["kind"];
};

function isSupported(file: File) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  return extension !== undefined && ACCEPTED_EXTENSIONS.includes(extension);
}

function fileSize(size: number) {
  return `${(size / 1024 / 1024).toFixed(size < 1024 * 1024 ? 1 : 2)} MB`;
}

/** Statuses that are still a quotation, not a job. */
const QUOTE_STATUSES: OrderStatus[] = ["quotation", "rejected"];
const JOB_STATUSES: OrderStatus[] = [
  "approved",
  "in_production",
  "ready_for_installation",
  "installing",
  "completed",
  "cancelled",
];
export const isQuote = (o: Order) => QUOTE_STATUSES.includes(o.status);

/** What the status box can hold; "open" is every contract still owed work. */
type StatusChoice = OrderStatus | "all" | "open";
interface BookView {
  picked: StatusChoice | null;
  onlyChanges: boolean;
  lf: ListFilters;
  shown: Shown;
}

/** Whole days since a yyyy-mm-dd date, in local time. */
function ageDays(iso: string) {
  const d = new Date(iso.slice(0, 10) + "T00:00:00");
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((now.getTime() - d.getTime()) / 86400000));
}

/**
 * One screen, two pages: "quotations" (open + rejected offers) and "orders"
 * (approved onwards). Same table underneath — approving a quotation simply
 * moves it from one page to the other, keeping its number.
 */
export function OrderBook({ mode, search }: { mode: "quotations" | "orders"; search?: string }) {
  const t = useT();
  const orders = useStore((s) => s.orders);
  const customers = useStore((s) => s.customers);
  const { profile } = useAuth();
  const lang = useLang();
  const isSales = profile?.role === "sales";
  const quotes = mode === "quotations";
  const statuses = quotes ? QUOTE_STATUSES : JOB_STATUSES;
  const [open, setOpen] = useState(false);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [legacyOpen, setLegacyOpen] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);
  const navigate = useNavigate();
  // A quotation opens as its own page (where it is edited, with its log); a job opens its card.
  const openView = (id: string) => (quotes ? void navigate({ to: "/quotations/$id", params: { id } }) : setViewId(id));
  const [drawingsId, setDrawingsId] = useState<string | null>(null);
  const drawingsOrder = orders.find((o) => o.id === drawingsId) ?? null;
  // Back from a record: the list as it was left.
  const kept = useKeptView<BookView>(mode, profile?.id);
  // Null until the user picks one.
  const [picked, setPicked] = useState<StatusChoice | null>(kept.picked ?? null);
  // Quotations whose customer asked for a change in the drawings (0067).
  const shares = useStore((s) => s.drawingShares);
  const [onlyChanges, setOnlyChanges] = useState(kept.onlyChanges ?? false);
  // Dates, search, office and owner (status stays above, on its own).
  const [lf, setLf] = useState<ListFilters>(kept.lf ?? { ...NO_FILTERS, search: search ?? "" });
  // Contracts open on the open jobs. A search, a date or an office covers the finished
  // ones too, and the status box says so, unless the user picked a status himself.
  const filter: StatusChoice = picked ?? (quotes ? "quotation" : hasFilters(lf) ? "all" : "open");
  const setF = (patch: Partial<ListFilters>) => setLf((cur) => ({ ...cur, ...patch }));
  const referrers = useStore((s) => s.referrers);
  const users = useStore((s) => s.users);
  const officeOptions = useMemo(() => {
    const used = new Set(customers.map((c) => c.referrerId).filter(Boolean));
    return referrers
      .filter((r) => r.active || used.has(r.id))
      .map((r) => ({ id: r.id, label: referrerLabel(r, lang) }))
      .sort((a, b) => a.label.localeCompare(b.label, "ar"));
  }, [referrers, customers, lang]);
  const ownerOptions = useMemo(() => {
    const used = new Set(customers.map((c) => c.assignedTo).filter(Boolean));
    return users.filter((u) => u.active || used.has(u.id)).sort((a, b) => a.name.localeCompare(b.name, "ar"));
  }, [users, customers]);
  const changesCount = useMemo(
    () => (quotes ? orders.filter((o) => approvalState(o, shares) === "changes").length : 0),
    [orders, shares, quotes],
  );

  // The header's "New quotation" button links here with #new.
  const location = useRouterState({ select: (s) => s.location });
  useEffect(() => {
    if (quotes && location.hash === "new") setBuilderOpen(true);
  }, [location, quotes]);

  const sortedOrders = useMemo(() => {
    const list = orders
      .filter((o) => statuses.includes(o.status))
      .filter((o) =>
        onlyChanges ? approvalState(o, shares) === "changes" : filter === "all" || (filter === "open" ? isOpenJob(o) : o.status === filter),
      )
      .filter((o) => !hasFilters(lf) || matchesFilters(o, customers.find((c) => c.id === o.customerId), lf));
    return quotes ? sortQuotes(list) : sortJobs(list);
  }, [orders, filter, statuses, quotes, onlyChanges, shares, lf, customers]);
  // Only the first rows are drawn; the filters, the count and the totals cover them all.
  const { shown, more } = useShown(JSON.stringify([filter, onlyChanges, lf]), kept.shown);
  const rows = sortedOrders.slice(0, shown.n);
  useKeepView<BookView>(mode, profile?.id, { picked, onlyChanges, lf, shown });
  // The totals line shows once a date range is set, over what the filters left.
  const totals = useMemo(() => (hasDates(lf) ? listTotals(sortedOrders) : null), [lf, sortedOrders]);
  const filtered = hasFilters(lf) || onlyChanges || filter !== (quotes ? "quotation" : "all");
  const customerName = (customerId: string) =>
    customers.find((customer) => customer.id === customerId)?.name ?? "—";

  const [approvingId, setApprovingId] = useState<string | null>(null);
  const approvingOrder = orders.find((o) => o.id === approvingId && o.status === "quotation") ?? null;
  const approve = async (order: Order) => {
    // More than one option: ask which one the customer took.
    if (order.quote?.options?.length) return setApprovingId(order.id);
    if (!(await confirmDialog(t("confirmApprove")))) return;
    try {
      await setOrderStatus(order.id, "approved");
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      <PageHeader
        title={t(quotes ? "quotations" : "orders")}
        action={
          quotes ? (
            <div className="flex flex-wrap gap-2">
              {canUseAi(profile) && (
                <Button variant="outline" asChild>
                  <Link to="/art-bot">
                    <Bot className="h-4 w-4 me-1" /> {QUOTE_T[lang].botOpen}
                  </Link>
                </Button>
              )}
              <Button variant="outline" onClick={() => setOpen(true)} disabled={customers.length === 0}>
                <Upload className="h-4 w-4 me-1" /> {t("quoteFromFile")}
              </Button>
              <Button onClick={() => setBuilderOpen(true)} disabled={customers.length === 0}>
                <Plus className="h-4 w-4 me-1" /> {t("newQuotation")}
              </Button>
            </div>
          ) : !isSales ? (
            <Button data-legacy-open variant="outline" onClick={() => setLegacyOpen(true)} disabled={customers.length === 0}>
              <Plus className="h-4 w-4 me-1" /> {t("existingJob")}
            </Button>
          ) : undefined
        }
      />

      <p className="mb-4 text-sm text-muted-foreground">
        {t(quotes ? "quotationsIntro" : "ordersIntroSold")}
      </p>

      <div className="mb-3 flex flex-wrap items-center gap-2">
      <div className="w-56">
        <Select
          value={filter}
          onValueChange={(v) => setPicked(v as StatusChoice)}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {!quotes && <SelectItem value="open">{t("openJobs")}</SelectItem>}
            <SelectItem value="all">{t("all")}</SelectItem>
            {statuses.map((st) => (
              <SelectItem key={st} value={st}>
                {t(st === "quotation" ? "openQuotations" : st)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {quotes && (changesCount > 0 || onlyChanges) && (
        <Button
          size="sm"
          variant={onlyChanges ? "default" : "outline"}
          data-filter-changes
          className={onlyChanges ? "" : "border-amber-400 text-amber-800 dark:text-amber-300"}
          onClick={() => setOnlyChanges((v) => !v)}
        >
          {QUOTE_T[lang].filterChanges} ({changesCount})
        </Button>
      )}
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-2" data-list-filters>
        <Input
          className="w-full sm:w-72"
          value={lf.search}
          onChange={(e) => setF({ search: e.target.value })}
          placeholder={QUOTE_T[lang].listSearch}
          data-list-search
        />
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          {QUOTE_T[lang].listFrom}
          <Input type="date" className="w-36" value={lf.from} max={lf.to || undefined} onChange={(e) => setF({ from: e.target.value })} data-list-from />
        </label>
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          {QUOTE_T[lang].listTo}
          <Input type="date" className="w-36" value={lf.to} min={lf.from || undefined} onChange={(e) => setF({ to: e.target.value })} data-list-to />
        </label>
        <Button size="sm" variant="outline" onClick={() => setF(monthRange(todayISO(), 0))} data-list-this-month>
          {QUOTE_T[lang].listThisMonth}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setF(monthRange(todayISO(), 1))} data-list-last-month>
          {QUOTE_T[lang].listLastMonth}
        </Button>
        <div className="w-52">
          <Select value={lf.referrer || "all"} onValueChange={(v) => setF({ referrer: v === "all" ? "" : v })}>
            <SelectTrigger data-list-office>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{QUOTE_T[lang].listAllOffices}</SelectItem>
              <SelectItem value="none">{QUOTE_T[lang].listNoOffice}</SelectItem>
              {officeOptions.map((r) => (
                <SelectItem key={r.id} value={r.id}>{r.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {!isSales && ownerOptions.length > 1 && (
          <div className="w-44">
            <Select value={lf.owner || "all"} onValueChange={(v) => setF({ owner: v === "all" ? "" : v })}>
              <SelectTrigger data-list-owner>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{QUOTE_T[lang].listAllOwners}</SelectItem>
                {ownerOptions.map((u) => (
                  <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {(hasFilters(lf) || onlyChanges) && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setLf(NO_FILTERS);
              setOnlyChanges(false);
            }}
            data-list-clear
          >
            <X className="h-4 w-4 me-1" /> {QUOTE_T[lang].listClear}
          </Button>
        )}
      </div>

      {quotes && customers.length === 0 && (
        <div className="card-surface mb-4 p-3 text-sm text-muted-foreground">
          {t("addCustomerFirst")}
        </div>
      )}

      {sortedOrders.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{filtered && orders.some((o) => statuses.includes(o.status)) ? QUOTE_T[lang].listNoMatch : t(quotes ? "noQuotationsYet" : "noOrdersYet")}</EmptyState>
        </div>
      ) : (
        <>
        {/* Phones: one card per job, the buttons under it. */}
        <div className="space-y-2 sm:hidden" data-order-cards>
          {rows.map((order) => {
            const customer = customers.find((item) => item.id === order.customerId);
            const age = ageDays(order.date);
            return (
              <div key={order.id} data-order-row={order.number} className="card-surface p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold">
                      {order.number}
                      <ApprovalBadge order={order} />
                      {!quotes && isDelayed(order) && (
                        <span className="ms-2 rounded bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive">{t("delayed")}</span>
                      )}
                    </div>
                    <div className="truncate text-sm">
                      {customerName(order.customerId)}
                      {customer?.customerNo ? <span className="ms-1 text-xs text-muted-foreground">#{customer.customerNo}</span> : null}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {fmtDate(order.date)}
                      {quotes && order.status === "quotation" && (
                        <span className={age > 14 ? "font-medium text-amber-600" : ""}> · {age === 0 ? t("todayShort") : `${age} ${t("daysShort")}`}</span>
                      )}
                      {!quotes && order.expectedDate && (
                        <span className={isDelayed(order) ? "font-medium text-destructive" : ""}> · {t("expectedDate")}: {fmtDate(order.expectedDate)}</span>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-end">
                    <StatusBadge status={order.status} />
                    <div className="mt-1 font-semibold tabular-nums">{fmtMoney(order.total)}</div>
                  </div>
                </div>
                <OptionChips order={order} />
                <div className="mt-2 flex flex-wrap justify-end gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => openView(order.id)}>
                    <Eye className="h-4 w-4 me-1" /> {t("view")}
                  </Button>
                  <QuoteDocButtons order={order} onDrawings={() => setDrawingsId(order.id)} look="short" />
                  {order.status === "quotation" && (
                    <Button size="sm" onClick={() => approve(order)}>{t("approveOrder")}</Button>
                  )}
                </div>
              </div>
            );
          })}
          {totals && (
            <div className="card-surface grid grid-cols-2 gap-x-3 gap-y-1 bg-muted/40 p-3 text-sm" data-list-totals-card>
              <div className="col-span-2 font-semibold">{QUOTE_T[lang].listTotal}</div>
              <div className="text-muted-foreground">{QUOTE_T[lang].listCount}</div>
              <div className="text-end tabular-nums">{totals.count}</div>
              <div className="text-muted-foreground">{t("items")}</div>
              <div className="text-end tabular-nums">{totals.items}</div>
              <div className="text-muted-foreground">{t("area")}</div>
              <div className="text-end tabular-nums">{totals.area} m²</div>
              <div className="text-muted-foreground">{t("amount")}</div>
              <div className="text-end font-semibold tabular-nums">{fmtMoney(totals.amount)}</div>
            </div>
          )}
        </div>
        <div className="card-surface hidden overflow-x-auto sm:block">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("orderNumber")}</th>
                <th className="p-3 text-start">{t("customer")}</th>
                <th className="p-3 text-start">{t("mobile")}</th>
                <th className="p-3 text-start">{t("date")}</th>
                {quotes && <th className="p-3 text-start">{t("quoteAge")}</th>}
                <th className="p-3 text-start">{t("items")}</th>
                <th className="p-3 text-start">{t("area")}</th>
                <th className="p-3 text-start">{t("amount")}</th>
                <th className="p-3 text-start">{t("status")}</th>
                <th className="p-3 text-start" />
              </tr>
            </thead>
            <tbody>
              {rows.map((order) => {
                const customer = customers.find((item) => item.id === order.customerId);
                const age = ageDays(order.date);
                return (
                  <tr key={order.id} className="border-t border-border">
                    <td className="p-3 font-semibold">
                      {order.number}
                      <ApprovalBadge order={order} />
                      {!quotes && isDelayed(order) && (
                        <span className="ms-2 rounded bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive">
                          {t("delayed")}
                        </span>
                      )}
                    </td>
                    <td className="p-3">
                      {customerName(order.customerId)}
                      {customer?.customerNo ? (
                        <span className="ms-1 text-xs text-muted-foreground">#{customer.customerNo}</span>
                      ) : null}
                      <ReferrerTag referrerId={customer?.referrerId} className="ms-1" />
                    </td>
                    <td className="p-3 text-muted-foreground">{customer?.mobile || "—"}</td>
                    <td className="p-3 text-muted-foreground">
                      {fmtDate(order.date)}
                      {!quotes && order.expectedDate && (
                        <span className={`block text-xs ${isDelayed(order) ? "font-medium text-destructive" : ""}`}>
                          {t("expectedDate")}: {fmtDate(order.expectedDate)}
                        </span>
                      )}
                    </td>
                    {quotes && (
                      <td className={`p-3 ${order.status === "quotation" && age > 14 ? "font-medium text-amber-600" : "text-muted-foreground"}`}>
                        {order.status === "quotation" ? (age === 0 ? t("todayShort") : `${age} ${t("daysShort")}`) : "—"}
                      </td>
                    )}
                    <td className="p-3">{orderItemCount(order)}</td>
                    <td className="p-3">{order.totalArea ?? 0} m²</td>
                    <td className="p-3 font-medium">
                      {fmtMoney(order.total)}
                      <OptionChips order={order} />
                    </td>
                    <td className="p-3">
                      <StatusBadge status={order.status} />
                      {order.status === "rejected" && order.rejectionReason && (
                        <div className="mt-1 max-w-48 text-xs text-muted-foreground">{order.rejectionReason}</div>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="outline" onClick={() => openView(order.id)}>
                          <Eye className="h-4 w-4 me-1" /> {t("view")}
                        </Button>
                        <QuoteDocButtons order={order} onDrawings={() => setDrawingsId(order.id)} look="icon" />
                        {order.status === "quotation" && (
                          <Button size="sm" onClick={() => approve(order)}>
                            {t("approveOrder")}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {totals && (
              <tfoot data-list-totals>
                <tr className="border-t-2 bg-muted/50 font-semibold">
                  <td className="p-3" colSpan={quotes ? 5 : 4}>
                    {QUOTE_T[lang].listTotal} <span className="ms-2 text-xs font-normal text-muted-foreground">{QUOTE_T[lang].listCount}: {totals.count}</span>
                  </td>
                  <td className="p-3 tabular-nums">{totals.items}</td>
                  <td className="p-3 tabular-nums">{totals.area} m²</td>
                  <td className="p-3 tabular-nums">{fmtMoney(totals.amount)}</td>
                  <td className="p-3" colSpan={2} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <ShowMore shown={rows.length} total={sortedOrders.length} onMore={more} />
        </>
      )}

      {drawingsOrder && (
        <DrawingsSheet
          order={drawingsOrder}
          open
          onClose={() => setDrawingsId(null)}
          canEdit={canEditDrawings(drawingsOrder, profile?.role)}
        />
      )}
      {approvingOrder && <ApproveOptionDialog order={approvingOrder} onClose={() => setApprovingId(null)} />}
      {quotes && <NewDocumentSetDialog open={open} setOpen={setOpen} />}
      {quotes && (
        <QuotationBuilder open={builderOpen} setOpen={setBuilderOpen} onSaved={openView} />
      )}
      {!quotes && !isSales && <NewDocumentSetDialog open={legacyOpen} setOpen={setLegacyOpen} legacy />}
      {!quotes && <DocumentSetDetail id={viewId} onClose={() => setViewId(null)} />}
    </div>
  );
}

/** The stages a pre-system job can already be in (0032). */
const LEGACY_STAGES: OrderStatus[] = ["approved", "in_production", "ready_for_installation", "installing", "completed"];

/**
 * New quotation — or, with `legacy`, a job that was already contracted before
 * the system went live: entered straight at its current stage, with what the
 * customer paid before go-live (which must not hit the treasury again).
 */
function NewDocumentSetDialog({
  open,
  setOpen,
  legacy = false,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  legacy?: boolean;
}) {
  const t = useT();
  const [stage, setStage] = useState<OrderStatus>("approved");
  const [openingPaid, setOpeningPaid] = useState(0);
  const [openingCost, setOpeningCost] = useState(0);
  const [readyDate, setReadyDate] = useState("");
  const [installedDate, setInstalledDate] = useState("");
  const company = useStore((s) => s.company);
  const defaultSplit = useMemo(() => quoteConfig(company).defaultSplit, [company]);
  const [split, setSplit] = useState<[number, number, number]>([...defaultSplit] as [number, number, number]);
  const customers = useStore((s) => s.customers);
  const [customerId, setCustomerId] = useState("");
  const selectedCustomer = customers.find((c) => c.id === customerId);
  const lang = useLang();
  const [date, setDate] = useState(todayISO());
  const [expectedDate, setExpectedDate] = useState("");
  const [itemCount, setItemCount] = useState(0);
  const [totalArea, setTotalArea] = useState(0);
  const [totalAmount, setTotalAmount] = useState(0);
  const [materialBudget, setMaterialBudget] = useState(0);
  const [notes, setNotes] = useState("");
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [kind, setKind] = useState<OrderAttachment["kind"]>("quotation");
  const inputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setStage("approved");
    setOpeningPaid(0);
    setOpeningCost(0);
    setReadyDate("");
    setInstalledDate("");
    setSplit([...defaultSplit] as [number, number, number]);
    setCustomerId(legacy ? "" : customers[0]?.id ?? "");
    setDate(todayISO());
    setExpectedDate("");
    setItemCount(0);
    setTotalArea(0);
    setTotalAmount(0);
    setMaterialBudget(0);
    setNotes("");
    setAttachments([]);
    setKind("quotation");
  };

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) reset();
  };

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    const selected = Array.from(files);
    if (selected.some((file) => !isSupported(file))) {
      toast.error(t("onlyPdfXls"));
      return;
    }
    if (selected.some((file) => file.size > MAX_FILE_SIZE)) {
      toast.error(t("max10mb"));
      return;
    }
    setAttachments((current) => [
      ...current,
      ...selected.map((file) => ({
        file,
        name: file.name,
        size: file.size,
        type: file.type,
        kind,
      })),
    ]);
    if (inputRef.current) inputRef.current.value = "";
  };

  const submit = async () => {
    if (!customerId) {
      toast.error(t("chooseCustomerFirst"));
      return;
    }
    if ([itemCount, totalArea, totalAmount, openingPaid, openingCost, ...split].some((value) => !Number.isFinite(value) || value < 0)) {
      toast.error(t("totalsNonNegative"));
      return;
    }
    const stageAt = LEGACY_STAGES.indexOf(stage);
    const pastReady = stageAt >= LEGACY_STAGES.indexOf("ready_for_installation");
    const done = stage === "completed";
    if (legacy) {
      if (!(totalAmount > 0)) return void toast.error(t("legacyTotalRequired"));
      if (openingPaid > totalAmount + 0.005) return void toast.error(t("legacyPaidOverTotal"));
      if (!pastReady && (!(itemCount > 0) || !(totalArea > 0))) return void toast.error(t("legacyCountAreaRequired"));
      if (pastReady && !readyDate) return void toast.error(t("legacyReadyRequired"));
      if (done && !installedDate) return void toast.error(t("legacyInstalledRequired"));
      const today = todayISO();
      const chain = [date, pastReady ? readyDate : "", done ? installedDate : ""].filter(Boolean);
      if (chain.some((d, i) => d > today || (i > 0 && d < chain[i - 1]))) return void toast.error(t("legacyDatesOrder"));
      if (Math.abs(split[0] + split[1] + split[2] - 100) > 0.01) return void toast.error(t("legacySplitBad"));
    }
    /** Cairo noon of a picked day, so the day never slips across midnight. */
    const atDay = (d: string) => `${d}T12:00:00+02:00`;
    const now = new Date().toISOString();
    const history: { status: OrderStatus; at: string }[] = [];
    if (legacy) {
      history.push({ status: "approved", at: atDay(date) });
      if (stage === "in_production") history.push({ status: "in_production", at: now });
      if (pastReady) history.push({ status: "ready_for_installation", at: atDay(readyDate) });
      if (stage === "installing") history.push({ status: "installing", at: now });
      if (done) history.push({ status: "completed", at: atDay(installedDate) });
    }
    try {
      const orderId = await addOrder({
        ...(legacy
          ? {
              openingPaid,
              openingCost,
              paySplit: split,
              history,
              ...(done ? { installedAt: atDay(installedDate) } : {}),
            }
          : {}),
        customerId,
        date,
        expectedDate: expectedDate || null,
        itemCount,
        totalArea,
        total: totalAmount,
        materialBudget,
        status: legacy ? stage : "quotation",
        notes,
      });
      for (const draft of attachments) {
        await addOrderAttachment(orderId, draft.file, draft.kind);
      }
      setOpen(false);
      reset();
      toast.success(t("orderSaved"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t(legacy ? "existingJob" : "addQuotation")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {legacy && (
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
              <p className="mb-3 text-xs text-muted-foreground">{t("existingJobHint")}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>{t("currentStage")}</Label>
                  <Select value={stage} onValueChange={(v) => setStage(v as OrderStatus)}>
                    <SelectTrigger data-legacy="stage"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {LEGACY_STAGES.map((st) => (
                        <SelectItem key={st} value={st}>{t(st)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>{t("contractDate")}</Label>
                  <Input data-legacy="date" type="date" value={date} max={todayISO()} onChange={(event) => setDate(event.target.value)} />
                </div>
                {LEGACY_STAGES.indexOf(stage) >= LEGACY_STAGES.indexOf("ready_for_installation") && (
                  <div>
                    <Label>{t("readyDate")}</Label>
                    <Input data-legacy="ready" type="date" value={readyDate} max={todayISO()} onChange={(event) => setReadyDate(event.target.value)} />
                  </div>
                )}
                {stage === "completed" && (
                  <div>
                    <Label>{t("installedDate")}</Label>
                    <Input data-legacy="installed" type="date" value={installedDate} max={todayISO()} onChange={(event) => setInstalledDate(event.target.value)} />
                  </div>
                )}
                <div>
                  <Label>{t("openingPaid")}</Label>
                  <Input data-legacy="paid" type="number" min="0" step="0.01" value={openingPaid} onChange={(event) => setOpeningPaid(Number(event.target.value))} />
                  <p className="mt-1 text-xs text-muted-foreground">{t("openingPaidHint")}</p>
                </div>
                <div>
                  <Label>{t("openingCost")}</Label>
                  <Input data-legacy="cost" type="number" min="0" step="0.01" value={openingCost} onChange={(event) => setOpeningCost(Number(event.target.value))} />
                  <p className="mt-1 text-xs text-muted-foreground">{t("openingCostHint")}</p>
                </div>
              </div>
              <div className="mt-3">
                <Label>{t("legacySplit")}</Label>
                <div className="mt-1 grid grid-cols-3 gap-2">
                  {(["payAdvance", "payBeforeInstall", "payAfterInstall"] as const).map((k, i) => (
                    <div key={k}>
                      <span className="text-xs text-muted-foreground">{t(k)}</span>
                      <Input
                        data-legacy={`split${i}`}
                        type="number"
                        min="0"
                        max="100"
                        value={split[i]}
                        onChange={(event) => {
                          const v = Number(event.target.value);
                          setSplit((cur) => cur.map((x, j) => (j === i ? v : x)) as [number, number, number]);
                        }}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="flex items-center justify-between gap-2">
                <Label>{t("customer")}</Label>
                <QuickAddCustomer onCreated={setCustomerId} />
              </div>
              {legacy ? (
                <CustomerPicker
                  customers={customers}
                  value={customerId}
                  onChange={setCustomerId}
                  placeholder={t("chooseCustomer")}
                  searchLabel={QUOTE_T[lang].searchCustomer}
                  emptyLabel={QUOTE_T[lang].noCustomer}
                />
              ) : (
                <Select value={customerId} onValueChange={setCustomerId}>
                  <SelectTrigger><SelectValue placeholder={t("chooseCustomer")} /></SelectTrigger>
                  <SelectContent>
                    {customers.map((customer) => (
                      <SelectItem key={customer.id} value={customer.id}>{customer.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            {legacy ? (
              <div data-legacy-referrer>
                {selectedCustomer ? (
                  <ReferrerPicker
                    value={selectedCustomer.referrerId ?? null}
                    onChange={async (referrerId) => {
                      try {
                        await setCustomerReferrer(selectedCustomer.id, referrerId);
                      } catch (e) {
                        toast.error((e as Error).message);
                      }
                    }}
                  />
                ) : (
                  <>
                    <Label>{t("referredBy")}</Label>
                    <select disabled className="mt-1 block h-9 w-full rounded-md border border-input bg-muted/40 px-2 text-sm text-muted-foreground">
                      <option>{t("chooseCustomerFirst")}</option>
                    </select>
                  </>
                )}
              </div>
            ) : (
              <div>
                <Label>{t("date")}</Label>
                <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
              </div>
            )}
            <div>
              <Label>{t("expectedDate")}</Label>
              <Input type="date" value={expectedDate} onChange={(event) => setExpectedDate(event.target.value)} />
            </div>
          </div>

          <div className="rounded-lg border bg-muted/20 p-4">
            <div className="mb-3">
              <h2 className="font-semibold">{t("orderTotals")}</h2>
              <p className="text-xs text-muted-foreground">
                {t("orderTotalsHint")}
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label>{t("numItems")}</Label>
                <Input type="number" min="0" value={itemCount} onChange={(event) => setItemCount(Number(event.target.value))} />
              </div>
              <div>
                <Label>{t("totalAreaField")}</Label>
                <Input type="number" min="0" step="0.01" value={totalArea} onChange={(event) => setTotalArea(Number(event.target.value))} />
              </div>
              <div>
                <Label>{t("totalAmount")}</Label>
                <Input type="number" min="0" step="0.01" value={totalAmount} onChange={(event) => setTotalAmount(Number(event.target.value))} />
              </div>
            </div>
            <div className="mt-3">
              <Label>{t("expectedMaterialCost")}</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={materialBudget}
                onChange={(event) => setMaterialBudget(Number(event.target.value))}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {t("expectedMaterialCostHint")}
              </p>
            </div>
          </div>

          <DocumentUploader
            attachments={attachments}
            kind={kind}
            inputRef={inputRef}
            onKindChange={setKind}
            onFiles={addFiles}
            onRemove={(index) => setAttachments((current) => current.filter((_, itemIndex) => itemIndex !== index))}
          />

          <div>
            <Label>{t("notes")}</Label>
            <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>{t("cancel")}</Button>
          <Button data-legacy-save={legacy ? "" : undefined} onClick={submit}>{t("saveOrder")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const KIND_LABEL: Record<OrderAttachment["kind"], TKey> = {
  quotation: "quotation",
  drawing: "drawingKind",
  materials: "materialsFile",
  cutting: "cuttingFile",
  glass: "glassFile",
  used_materials: "usedPaper",
};

/** Print the quotation (prices per line / average) and open the drawings sheet. */
function QuoteDocButtons({ order, onDrawings, look = "full" }: { order: Order; onDrawings: () => void; look?: "full" | "short" | "icon" }) {
  const t = useT();
  const lang = useLang();
  const s = useStore((st) => st);
  const navigate = useNavigate();
  const path = useRouterState({ select: (st) => st.location.pathname });
  // While it is a quotation any of its options may be printed, or all of them; an order prints the approved one.
  const options = order.status === "quotation" ? optionSummaries(order.quote, QUOTE_T[lang].mix) : [];
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const pick = picked === "all" || options.some((o) => o.id === picked) ? picked : undefined;
  if (!order.quote) return null;
  // Once it is an order, its quotation is read only: open its page to see the lines (not on that page itself).
  const showLines = order.status !== "quotation" && hasQuoteItems(order.quote) && path !== `/quotations/${order.id}`;
  return (
    <>
      {showLines && (
        <Button
          size="sm"
          variant="outline"
          data-quote-lines-open
          aria-label={QUOTE_T[lang].quoteLinesView}
          title={QUOTE_T[lang].quoteLinesView}
          onClick={() => navigate({ to: "/quotations/$id", params: { id: order.id } })}
        >
          <ListChecks className={`h-4 w-4 ${look === "icon" ? "" : "me-1"}`} />
          {look !== "icon" && QUOTE_T[lang].quoteLinesView}
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" data-print-quote aria-label={t("printQuotation")} title={t("printQuotation")}>
            <Printer className={`h-4 w-4 ${look === "icon" ? "" : "me-1"}`} />
            {look !== "icon" && (look === "short" ? QUOTE_T[lang].quoteShort : t("printQuotation"))}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          {options.length > 0 && (
            <div data-print-options>
              <DropdownMenuLabel>{QUOTE_T[lang].optionPrintWhich}</DropdownMenuLabel>
              {[
                ...options.map((o) => ({ id: o.id, name: o.name, gap: o.gap, on: pick ? pick === o.id : o.main })),
                { id: "all", name: QUOTE_T[lang].optionAll, gap: options.some((o) => o.gap), on: pick === "all" },
              ].map((o) => (
                <DropdownMenuItem
                  key={o.id}
                  data-print-option={o.id}
                  data-on={o.on ? "yes" : undefined}
                  disabled={o.gap}
                  className={o.on ? "font-semibold" : ""}
                  // The menu stays open: this only says what the buttons below print.
                  onSelect={(e) => {
                    e.preventDefault();
                    setPicked(o.id);
                  }}
                >
                  <Check className={`me-2 h-4 w-4 ${o.on ? "" : "opacity-0"}`} />
                  {o.name}
                  {o.gap && <span className="ms-2 text-xs text-destructive">{QUOTE_T[lang].optionGap}</span>}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
            </div>
          )}
          {(["lines", "average"] as const).map((mode, i) => {
            const tq = QUOTE_T[lang];
            const tt = (k: string) => t(k as TKey);
            return (
              <div key={mode} data-quote-mode={mode}>
                {i > 0 && <DropdownMenuSeparator />}
                <DropdownMenuLabel title={tq[mode === "lines" ? "printLines" : "printAverage"]}>
                  {tq[mode === "lines" ? "printByLines" : "printByAverage"]}
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onSelect={() => {
                    if (!printQuotation(s, order, tt, lang, mode, pick)) toast.error(t("popupBlocked"));
                  }}
                >
                  <Printer className="me-2 h-4 w-4" />
                  {tq.printNow}
                </DropdownMenuItem>
                <DropdownMenuItem data-pdf-download onSelect={() => void downloadPdf(quotePdfJob(s, order, tt, lang, mode, pick))}>
                  <FileDown className="me-2 h-4 w-4" />
                  {tq.pdfDownload}
                </DropdownMenuItem>
                <DropdownMenuItem data-pdf-whatsapp onSelect={() => void sharePdfWhatsApp(quotePdfJob(s, order, tt, lang, mode, pick))}>
                  <Share2 className="me-2 h-4 w-4" />
                  {tq.pdfWhatsApp}
                </DropdownMenuItem>
              </div>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {hasDrawings(order) && (
        <Button size="sm" variant="outline" data-drawings-btn onClick={onDrawings} aria-label={QUOTE_T[lang].drawings} title={QUOTE_T[lang].drawings}>
          <PencilRuler className={`h-4 w-4 ${look === "icon" ? "" : "me-1"}`} />
          {look !== "icon" && QUOTE_T[lang].drawings}
        </Button>
      )}
    </>
  );
}

function DocumentUploader({
  attachments,
  kind,
  inputRef,
  onKindChange,
  onFiles,
  onRemove,
}: {
  attachments: DraftAttachment[];
  kind: OrderAttachment["kind"];
  inputRef: RefObject<HTMLInputElement | null>;
  onKindChange: (kind: OrderAttachment["kind"]) => void;
  onFiles: (files: FileList | null) => void;
  onRemove: (index: number) => void;
}) {
  const t = useT();
  const kindLabel = (k: OrderAttachment["kind"]) => t(KIND_LABEL[k]);
  return (
    <div className="rounded-lg border border-dashed border-border p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Label>{t("documentType")}</Label>
          <Select
            value={kind}
            onValueChange={(value) =>
              onKindChange(value as OrderAttachment["kind"])
            }
          >
            <SelectTrigger className="mt-1 w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="quotation">{t("quotation")}</SelectItem>
              <SelectItem value="drawing">{t("drawingKind")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <input
            ref={inputRef}
            className="hidden"
            type="file"
            accept=".pdf,.xls,.xlsx,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            multiple
            onChange={(event) => void onFiles(event.target.files)}
          />
          <Button type="button" variant="outline" onClick={() => inputRef.current?.click()}>
            <Upload className="me-1 h-4 w-4" /> {t("attach")}
          </Button>
        </div>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{t("breakdownHint")}</p>
      {attachments.length > 0 && (
        <ul className="mt-3 space-y-2">
          {attachments.map((attachment, index) => (
            <li key={`${attachment.name}-${index}`} className="flex items-center justify-between gap-3 rounded-md bg-muted/50 px-3 py-2 text-sm">
              <span className="min-w-0 truncate"><FileText className="me-2 inline h-4 w-4" />{attachment.name} <span className="text-muted-foreground">· {kindLabel(attachment.kind)} · {fileSize(attachment.size)}</span></span>
              <Button type="button" size="icon" variant="ghost" onClick={() => onRemove(index)} aria-label={`${t("delete")} ${attachment.name}`}><Trash2 className="h-4 w-4 text-destructive" /></Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The card as a dialog, or (on a quotation's own page) as a panel in the page. */
function CardShell({ inline, onClose, children }: { inline: boolean; onClose: () => void; children: ReactNode }) {
  if (inline) {
    return (
      <div data-order-card data-inline className="card-surface flex flex-col gap-0 overflow-hidden p-0">
        {children}
      </div>
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-order-card
        className="flex max-h-[92dvh] max-w-3xl flex-col gap-0 overflow-hidden p-0 max-sm:left-0 max-sm:top-0 max-sm:w-full max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0 [&>button:last-child]:hidden"
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}

/**
 * A quotation's or job's steps, money, files and actions. `inline`: inside the
 * quotation's own page, which shows the lines, the customer and the log itself.
 */
export function DocumentSetDetail({ id, onClose, inline = false }: { id: string | null; onClose: () => void; inline?: boolean }) {
  const t = useT();
  const lang = useLang();
  const s = useStore((state) => state);
  const order = s.orders.find((item) => item.id === id) ?? null;
  const customer = s.customers.find((item) => item.id === order?.customerId);
  const accounts = s.accounts;
  const allPayments = s.payments;
  const allRequests = s.paymentRequests;
  const inventory = s.inventory;
  // This job's profiles (from its quotation): their items and general ones first (0042).
  const jobProfs = useMemo(() => jobProfiles(order), [order]);
  const pick = useMemo(() => forJob(inventory, jobProfs), [inventory, jobProfs]);
  const { profile } = useAuth();
  // Sales: records payments for confirmation, edits only while a quotation,
  // never sees materials/costs (the database would refuse those anyway).
  const isSales = profile?.role === "sales";
  const orderPayments = useMemo(
    () => allPayments.filter((p) => p.orderId === id),
    [allPayments, id],
  );
  // Parts of the customer's advances applied to this job (0072), and what is left of them.
  const orderAllocs = useMemo(() => (s.paymentAllocations ?? []).filter((a) => a.orderId === id), [s.paymentAllocations, id]);
  const advanceLeft = useMemo(
    () => (isSales || !order ? 0 : customerAdvanceLeft(s, order.customerId)),
    [s, isSales, order],
  );
  const [applyAdvance, setApplyAdvance] = useState(false);
  const orderRequests = useMemo(
    () =>
      allRequests
        .filter((p) => p.orderId === id)
        // pending first, then rejected, newest first within each
        .sort((a, b) =>
          a.status === b.status ? (a.date < b.date ? 1 : -1) : a.status === "pending" ? -1 : 1,
        ),
    [allRequests, id],
  );
  const cost = useMemo(
    () => (id ? orderCost(s, id) : null),
    [s, id],
  );
  // Its share of the workshop's running cost (wages, rent, depreciation) by m².
  const opInfo = useMemo(() => operatingRate(s), [s]);
  // Which kind the next picked file is (materials / cutting / glass button).
  const uploadKind = useRef<OrderAttachment["kind"]>("materials");
  // Production started: files, drawings and order details are frozen (partners may still correct).
  const locked = !!order && jobLockedFor(order, profile?.role);
  // Closed (0066): its cost is frozen for everyone but a partner.
  const costClosed = !!order?.closedAt && profile?.role !== "partner";
  // The last day its materials were issued to it in one press: its file (0071) or the supervisor's count (0081).
  const fileIssuedOn = useMemo(
    () =>
      id
        ? s.orderMaterials
            .filter((m) => m.orderId === id && (m.note === FILE_ISSUE_NOTE || m.note === USED_ISSUE_NOTE))
            .reduce<string | null>((d, m) => (!d || m.date > d ? m.date : d), null)
        : null,
    [s.orderMaterials, id],
  );
  const [showPayForm, setShowPayForm] = useState(false);
  const [showMatForm, setShowMatForm] = useState(false);
  const [showCostDetails, setShowCostDetails] = useState(false);
  // The materials file reader: a file to read, or null for the saved list; undefined = closed.
  const [bom, setBom] = useState<{ file?: File; attachment?: OrderAttachment } | null | undefined>(undefined);
  const [issueFile, setIssueFile] = useState(false);
  const [showTimeline, setShowTimeline] = useState(false);
  const [payAmount, setPayAmount] = useState(0);
  const [payDate, setPayDate] = useState(todayISO());
  const [payNote, setPayNote] = useState("");
  const [payProof, setPayProof] = useState<File[]>([]);
  const [payAccount, setPayAccount] = useState<string | null>(lastPaymentAccount);
  const [matItem, setMatItem] = useState("");
  const [matQty, setMatQty] = useState(0);
  const [matNote, setMatNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [drawingsOpen, setDrawingsOpen] = useState(false);
  const [showDeposit, setShowDeposit] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [rejectReason, setRejectReason] = useState<(typeof LOST_REASONS)[number] | "">("");
  const [rejectNote, setRejectNote] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  if (!order || !cost) return null;
  // A quotation (open or rejected) has no costs, materials or production yet.
  const quote = isQuote(order);
  const showPayments =
    !quote || (order.openingPaid ?? 0) > 0 || orderPayments.length > 0 || orderAllocs.length > 0 || orderRequests.length > 0 || (order.status === "quotation" && showDeposit);

  const confirmReject = async () => {
    if (!rejectReason) {
      toast.error(t("lostReasonRequired"));
      return;
    }
    const text = t(`reason_${rejectReason}` as TKey) + (rejectNote.trim() ? ` — ${rejectNote.trim()}` : "");
    try {
      await rejectQuotation(order.id, text);
      setRejecting(false);
      setRejectReason("");
      setRejectNote("");
      toast.success(t("quotationRejectedMsg"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const reopen = async () => {
    try {
      await reopenQuotation(order.id);
      toast.success(t("quotationReopenedMsg"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };
  const attachments = order.attachments ?? [];
  const kindLabel = (k: OrderAttachment["kind"]) => t(KIND_LABEL[k]);
  const openingPaid = order.openingPaid ?? 0;
  const paidTotal = orderPayments.reduce((sum, p) => sum + p.amount, 0) + orderAllocs.reduce((sum, a) => sum + a.amount, 0) + openingPaid;
  const remaining = order.total - paidTotal;

  const addPayment = async () => {
    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      toast.error(t("amountPositive"));
      return;
    }
    if (isSales) {
      // No account: the accountant decides where it landed when confirming.
      try {
        const reqId = await requestPayment({
          orderId: order.id,
          amount: payAmount,
          date: payDate,
          note: payNote,
        });
        await attachProof({ paymentId: reqId }, payProof, t);
        setPayProof([]);
        setPayAmount(0);
        setPayNote("");
        setPayDate(todayISO());
        toast.success(t("paymentSentForReview"));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    // Money must land somewhere: cash, wallet or bank.
    if (!payAccount && accounts.length > 0) {
      toast.error(t("chooseAccount"));
      return;
    }
    try {
      const payId = await savePayment({
        orderId: order.id,
        amount: payAmount,
        date: payDate,
        note: payNote,
        accountId: payAccount,
      });
      await attachProof({ paymentId: payId }, payProof, t);
      setPayProof([]);
      setPayAmount(0);
      setPayNote("");
      setPayDate(todayISO());
      lastPaymentAccount = payAccount;
      toast.success(t("paymentRecorded"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const undoAllocation = async (allocationId: string) => {
    if (!(await confirmDialog(t("removeAllocationConfirm")))) return;
    try {
      await removeCustomerAllocation(allocationId);
      toast.success(t("allocationRemoved"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const removePayment = async (paymentId: string) => {
    try {
      await deletePayment(paymentId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const issueMaterial = async () => {
    const item = inventory.find((i) => i.id === matItem);
    if (!item || matQty <= 0) {
      toast.error(t("chooseMaterialQty"));
      return;
    }
    if (item.unit === BAR && !Number.isInteger(matQty)) {
      toast.error(t("wholeBarsOnly"));
      return;
    }
    // Only a counted item has a balance to check (0071).
    if (item.counted && matQty > item.quantity) {
      toast.error(t("notEnoughStock"));
      return;
    }
    try {
      await addOrderMaterial({
        orderId: order.id,
        itemId: matItem,
        quantity: matQty,
        date: todayISO(),
        note: matNote,
      });
      setMatQty(0);
      setMatNote("");
      toast.success(t("materialIssued"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const removeMaterial = async (materialId: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteOrderMaterial(materialId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  /**
   * Moving a job to `approved` is the moment it becomes revenue, a receivable,
   * and part of the cash forecast. It is a real commitment, so it is confirmed.
   */
  const moveTo = async (next: OrderStatus) => {
    if (next === "approved" && order.quote?.options?.length) return setApproving(true);
    if (next === "approved" && !(await confirmDialog(t("confirmApprove")))) return;
    if (next === "cancelled" && !(await confirmDialog(t("areYouSure")))) return;
    try {
      await setOrderStatus(order.id, next);
      toast.success(t(next));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const removeOrder = async () => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteOrder(order.id);
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    const selected = Array.from(files);
    if (selected.some((file) => !isSupported(file)) || selected.some((file) => file.size > MAX_FILE_SIZE)) {
      toast.error(t("onlyPdfXls"));
      return;
    }
    try {
      for (const file of selected) {
        await addOrderAttachment(order.id, file, uploadKind.current);
      }
      // A materials PDF is read right away, from the file in hand (0065).
      const pdf = selected.filter((f) => /\.pdf$/i.test(f.name)).pop();
      if (uploadKind.current === "materials" && pdf && !isSales) setBom({ file: pdf });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const removeAttachment = async (attachment: OrderAttachment) => {
    try {
      await deleteOrderAttachment(attachment);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const openAttachment = async (attachment: OrderAttachment, download = false) => {
    try {
      const url = await getAttachmentUrl(attachment, download);
      window.open(url, "_blank", "noopener");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const itemsCount = order.itemCount ?? order.items.reduce((count, item) => count + item.quantity, 0);
  const area = order.totalArea ?? 0;
  const jobFiles = attachments.filter((a) => a.kind === "materials" || a.kind === "cutting" || a.kind === "glass");
  const otherFiles = attachments.filter((a) => a.kind !== "materials" && a.kind !== "cutting" && a.kind !== "glass");
  const fileRow = (attachment: OrderAttachment) => (
    <li key={attachment.id} data-file={attachment.kind} className="flex items-center justify-between gap-2 rounded-lg border p-2.5">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium"><FileText className="me-1.5 inline h-4 w-4" />{attachment.name}</div>
        <div className="mt-0.5 text-xs text-muted-foreground">{kindLabel(attachment.kind)} · {fileSize(attachment.size)} · {fmtDate(attachment.uploadedAt)}</div>
      </div>
      <div className="flex shrink-0 gap-1">
        {attachment.kind === "materials" && /\.pdf$/i.test(attachment.name) && !isSales && !locked && (
          <Button size="icon" variant="outline" data-bom-read onClick={() => setBom({ attachment })} aria-label={`${t("bomRead")} ${attachment.name}`} title={t("bomRead")}><ScanText className="h-4 w-4" /></Button>
        )}
        {attachment.kind === "cutting" && (
          <Button size="icon" variant="outline" data-print-file onClick={() => printAttachment(attachment).catch((e) => toast.error(e instanceof Error ? e.message : String(e)))} aria-label={`${t("printFile")} ${attachment.name}`} title={t("printFile")}><Printer className="h-4 w-4" /></Button>
        )}
        <Button size="icon" variant="outline" onClick={() => openAttachment(attachment)} aria-label={`${t("openFile")} ${attachment.name}`}><Eye className="h-4 w-4" /></Button>
        <Button size="icon" variant="outline" onClick={() => openAttachment(attachment, true)} aria-label={`${t("download")} ${attachment.name}`}><Download className="h-4 w-4" /></Button>
        {!locked && (
          <Button size="icon" variant="ghost" onClick={() => removeAttachment(attachment)} aria-label={`${t("delete")} ${attachment.name}`}><Trash2 className="h-4 w-4 text-destructive" /></Button>
        )}
      </div>
    </li>
  );
  const stat = (label: string, value: string, cls = "") => (
    <div className="rounded-lg border bg-background p-2.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`mt-0.5 font-bold tabular-nums ${cls}`}>{value}</div>
    </div>
  );

  return (
    <>
    {drawingsOpen && (
      <DrawingsSheet
        order={order}
        open={drawingsOpen}
        onClose={() => setDrawingsOpen(false)}
        canEdit={canEditDrawings(order, profile?.role)}
      />
    )}
    {bom !== undefined && <BomReader order={order} source={bom} onClose={() => setBom(undefined)} />}
    <ApplyAdvanceDialog party="customer" partyId={order.customerId} targetId={order.id} open={applyAdvance} onClose={() => setApplyAdvance(false)} />
    <IssueListDialog order={order} open={issueFile} onClose={() => setIssueFile(false)} />
    {approving && order.status === "quotation" && <ApproveOptionDialog order={order} onClose={() => setApproving(false)} />}
    <CardShell inline={inline} onClose={onClose}>
        {/* ---- header: who, when, where it stands; always visible ---- */}
        {!inline && (
        <div className="flex items-start gap-3 border-b bg-background px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle className="text-lg">{order.number}</DialogTitle>
              <StatusBadge status={order.status} />
            </div>
            <div className="mt-1 text-sm">
              <span className="font-medium">{customer?.name ?? "—"}</span>
              {customer?.customerNo ? <span className="ms-1 text-xs text-muted-foreground">#{customer.customerNo}</span> : null}
              <ReferrerTag referrerId={customer?.referrerId} className="ms-1" />
            </div>
            {customer?.mobile && <div className="text-sm text-muted-foreground"><span dir="ltr">{customer.mobile}</span></div>}
            <div className="mt-0.5 text-xs text-muted-foreground">
              {fmtDate(order.date)}
              {order.expectedDate && <> · {t("expectedDate")}: {fmtDate(order.expectedDate)}</>}
              {customer?.address && <> · {customer.address}</>}
            </div>
          </div>
          <Button data-card-close size="icon" variant="ghost" className="h-10 w-10 shrink-0" onClick={onClose} aria-label={t("close")}>
            <X className="h-6 w-6" />
          </Button>
        </div>
        )}

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* ---- next step ---- */}
          {(order.status === "quotation" || order.status === "rejected" || (!isSales && NEXT_STATUS[order.status].length > 0)) && (
            <div className="flex flex-wrap gap-2" data-card-steps>
              {/* Sales may only approve a quotation (0077); every later stage is refused to them. */}
              {NEXT_STATUS[order.status].filter((step) => !isSales || step.to === "approved").map((step) => (
                <Button key={step.to} size="sm" variant={step.to === "cancelled" ? "outline" : "default"} onClick={() => moveTo(step.to)}>
                  {t(step.key)}
                </Button>
              ))}
              {order.status === "quotation" && !rejecting && (
                <Button size="sm" variant="outline" onClick={() => setRejecting(true)}>{t("rejectQuotation")}</Button>
              )}
              {order.status === "rejected" && (
                <Button size="sm" variant="outline" onClick={() => reopen()}>{t("reopenQuotation")}</Button>
              )}
            </div>
          )}
          {order.status === "rejected" && order.rejectionReason && (
            <p className="text-sm">
              <span className="text-muted-foreground">{t("rejectionReason")}: </span>
              <span className="font-medium text-destructive">{order.rejectionReason}</span>
            </p>
          )}
          {rejecting && (
            <div className="rounded-lg border border-destructive/30 p-3">
              <Label>{t("rejectionReason")}</Label>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {LOST_REASONS.map((r) => (
                  <Button key={r} size="sm" variant={rejectReason === r ? "default" : "outline"} onClick={() => setRejectReason(r)}>
                    {t(`reason_${r}` as TKey)}
                  </Button>
                ))}
              </div>
              <Input className="mt-2" value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} placeholder={t("notes")} />
              <p className="mt-2 text-xs text-muted-foreground">{t("rejectHint")}</p>
              <div className="mt-2 flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>{t("cancel")}</Button>
                <Button size="sm" variant="destructive" onClick={() => confirmReject()}>{t("rejectQuotation")}</Button>
              </div>
            </div>
          )}

          {/* ---- the numbers, once ---- */}
          <div data-card-summary>
            <div className={`grid gap-2 text-sm ${showPayments ? "grid-cols-3" : "grid-cols-1 sm:grid-cols-3"}`}>
              {stat(t("total"), fmtMoney(order.total))}
              {showPayments && stat(t("paid"), fmtMoney(paidTotal), "text-green-600")}
              {showPayments && stat(t("remaining"), fmtMoney(remaining), remaining > 0 ? "text-orange-600" : "text-green-600")}
            </div>
            {(itemsCount > 0 || area > 0) && (
              <div className="mt-1.5 text-xs text-muted-foreground" data-card-size>
                {itemsCount > 0 && <>{itemsCount} {t("itemsShort")}</>}
                {itemsCount > 0 && area > 0 && " · "}
                {area > 0 && <>{area} m²</>}
              </div>
            )}
            {order.notes && <p className="mt-2 text-sm text-muted-foreground">{order.notes}</p>}
          </div>

          {(order.productionStartedAt || order.installedAt) && (
            <div className="grid grid-cols-3 gap-2 text-sm">
              {stat(t("productionTime"), fmtDuration(productionTime(order)))}
              {stat(t("endedAt"), order.productionEndedAt ? fmtDate(order.productionEndedAt) : "—")}
              {stat(t("installedAt"), order.installedAt ? fmtDate(order.installedAt) : "—")}
            </div>
          )}

          {/* ---- payments ---- */}
          {!showPayments && order.status === "quotation" ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => { setShowDeposit(true); setShowPayForm(true); }}>
                <Plus className="h-4 w-4 me-1" /> {t("recordDeposit")}
              </Button>
              {advanceLeft > 0.005 && (
                <Button size="sm" variant="outline" data-apply-advance onClick={() => setApplyAdvance(true)}>
                  {t("applyAdvance")} · {fmtMoney(advanceLeft)}
                </Button>
              )}
            </div>
          ) : showPayments && (
            <section data-card-payments>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="font-semibold">{t("payments")}</h2>
                <div className="flex flex-wrap gap-1.5">
                  {advanceLeft > 0.005 && remaining > 0.005 && (
                    <Button size="sm" variant="outline" data-apply-advance onClick={() => setApplyAdvance(true)}>
                      {t("applyAdvance")} · {fmtMoney(advanceLeft)}
                    </Button>
                  )}
                  {!showPayForm && (
                    <Button size="sm" variant="outline" data-pay-open onClick={() => setShowPayForm(true)}>
                      <Plus className="h-4 w-4 me-1" /> {t("showForm")}
                    </Button>
                  )}
                </div>
              </div>
              {openingPaid > 0 && (
                <div className="mb-2 flex items-center justify-between rounded-lg border border-dashed p-2.5 text-sm">
                  <span className="text-muted-foreground">{t("openingPaid")}</span>
                  <span className="font-medium">{fmtMoney(openingPaid)}</span>
                </div>
              )}
              {showPayForm && (
                <div className="mb-3 rounded-lg border p-3" data-pay-form>
                  <div className="grid gap-2 sm:grid-cols-4">
                    <div>
                      <Label>{t("amount")}</Label>
                      <Input type="number" min="0" step="0.01" value={payAmount} onChange={(e) => setPayAmount(Number(e.target.value))} />
                    </div>
                    <div>
                      <Label>{t("date")}</Label>
                      <Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
                    </div>
                    {!isSales && (
                      <div>
                        <AccountSelect label={t("receivedIn")} value={payAccount} onChange={setPayAccount} />
                      </div>
                    )}
                    <div className={isSales ? "sm:col-span-2" : ""}>
                      <Label>{t("notes")}</Label>
                      <Input value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder={t("notePlaceholder")} />
                    </div>
                  </div>
                  <div className="mt-3">
                    <ProofPicker files={payProof} onChange={setPayProof} />
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <p className="text-xs text-muted-foreground">{isSales ? t("paymentPendingNote") : ""}</p>
                    <div className="flex gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setShowPayForm(false)}>{t("cancel")}</Button>
                      <Button size="sm" onClick={addPayment}>
                        <Plus className="h-4 w-4 me-1" /> {isSales ? t("recordPaymentForReview") : t("addPayment")}
                      </Button>
                    </div>
                  </div>
                </div>
              )}
              {orderRequests.length > 0 && (
                <ul className="mb-2 space-y-2">
                  {orderRequests.map((p) => <PaymentRequestRow key={p.id} payment={p} />)}
                </ul>
              )}
              {orderAllocs.length > 0 && (
                <ul className="mb-2 space-y-2" data-order-allocations>
                  {orderAllocs.map((a) => {
                    const adv = allPayments.find((p) => p.id === a.paymentId);
                    return (
                      <li key={a.id} className="flex items-center justify-between gap-3 rounded-lg border border-dashed p-2.5 text-sm">
                        <div className="min-w-0">
                          <div className="font-medium">{fmtMoney(a.amount)}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {fmtDate(a.date)} · {t("fromAdvance")}
                            {adv?.receiptNo ? ` · ${t("receiptNo")} ${adv.receiptNo}` : ""}
                          </div>
                        </div>
                        {adv?.receiptNo && (
                          <ViewDocButton title={`${t("receiptNo")} ${adv.receiptNo}`} html={() => receiptHtml(s, adv, (k) => t(k as TKey), lang)} />
                        )}
                        {!isSales && (
                          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => undoAllocation(a.id)}>
                            {t("cancel")}
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {orderPayments.length === 0 ? (
                orderRequests.length === 0 && orderAllocs.length === 0 && <div className="rounded-lg border border-dashed p-3 text-center text-sm text-muted-foreground">{t("noPaymentsYet")}</div>
              ) : (
                <ul className="space-y-2">
                  {orderPayments.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 rounded-lg border p-2.5 text-sm">
                      <div className="min-w-0">
                        <div className="font-medium">{fmtMoney(p.amount)}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {fmtDate(p.date)} · {p.accountId ? (accounts.find((a) => a.id === p.accountId)?.name ?? "—") : t("noAccount")}
                          {p.note ? ` · ${p.note}` : ""}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <PaymentFilesButton target={{ paymentId: p.id }} />
                        {p.receiptNo && (
                          <ViewDocButton title={`${t("receiptNo")} ${p.receiptNo}`} html={() => receiptHtml(s, p, (k) => t(k as TKey), lang)} />
                        )}
                        {!isSales && (
                          <Button size="icon" variant="ghost" onClick={() => removePayment(p.id)} aria-label={t("delete")}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* ---- materials and cost (jobs only, never sales) ---- */}
          {!isSales && !quote && (
            <section data-card-materials>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="font-semibold">{t("materialsUsed")}</h2>
                {!showMatForm && inventory.length > 0 && !costClosed && (
                  <Button size="sm" variant="outline" data-mat-open onClick={() => setShowMatForm(true)}>
                    <Plus className="h-4 w-4 me-1" /> {t("issueMaterialOpen")}
                  </Button>
                )}
              </div>
              <UsedForOrder orderId={order.id} />
              <PendingForOrder orderId={order.id} customerName={customer?.name ?? ""} />
              <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                {stat(t("jobTotalCost"), fmtMoney(cost.spent))}
                {stat(t("expected"), cost.budget > 0 ? fmtMoney(cost.budget) : "—")}
                {stat(t("grossProfit"), fmtMoney(cost.grossProfit), cost.grossProfit >= 0 ? "text-success" : "text-destructive")}
                {stat(t("margin"), cost.spent === 0 ? t("noCostsYet") : `${(cost.grossMargin * 100).toFixed(0)}%`, cost.spent === 0 ? "text-sm font-medium text-muted-foreground" : "")}
              </div>
              {order.materialList?.lines.length ? (
                <div className="mt-2 rounded-lg border p-2.5 text-sm" data-expected-file>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      <ListChecks className="me-1 inline h-3.5 w-3.5" />
                      {t("bomListSummary").replace("{file}", order.materialList.fileName).replace("{n}", String(order.materialList.lines.length))}
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" data-bom-open onClick={() => setBom(null)}>{t("bomOpenList")}</Button>
                      {!costClosed && (
                        <Button size="sm" variant={fileIssuedOn ? "ghost" : "outline"} className="h-7 px-2 text-xs" data-issue-file-open onClick={() => setIssueFile(true)}>
                          {t(fileIssuedOn ? "issueFileAgain" : "issueFileOpen")}
                        </Button>
                      )}
                    </div>
                  </div>
                  {fileIssuedOn && (
                    <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400" data-issue-file-done>
                      {t("issueFileIssuedOn").replace("{date}", fmtDate(fileIssuedOn))}
                    </p>
                  )}
                  {cost.expected?.fromFile && (() => {
                    const e = cost.expected;
                    const materialSpent = cost.materialsCost + cost.directPurchasesCost - cost.serviceCost + cost.openingCost;
                    const diff = materialSpent - e.total;
                    return (
                      <>
                        <div className="mt-1.5 grid grid-cols-3 gap-2 text-xs">
                          <div><div className="text-muted-foreground">{t("expectedMaterialsFile")}</div><div className="font-semibold">{fmtMoney(e.materials)}</div></div>
                          <div><div className="text-muted-foreground">{t("expectedGlassEst")} · {e.glassArea} {t("m2Unit")}</div><div className="font-semibold">{fmtMoney(e.glass)}</div></div>
                          <div><div className="text-muted-foreground">{t("expectedVsActual")}</div><div className={`font-semibold ${diff > 0.005 ? "text-destructive" : "text-success"}`}>{materialSpent > 0 ? `${diff > 0 ? "+" : ""}${fmtMoney(diff)}` : "—"}</div></div>
                        </div>
                        {e.unpriced + e.missing > 0 && (
                          <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">{t("expectedPartial").replace("{n}", String(e.unpriced + e.missing))}</p>
                        )}
                      </>
                    );
                  })()}
                </div>
              ) : null}
              {(() => {
                const op = jobOperatingCost(s, order, opInfo, cost.grossProfit);
                if (!op) return null;
                const lab = op.labor;
                return (
                  <div className={`mt-2 grid gap-2 text-sm ${lab ? "grid-cols-3" : "grid-cols-2"}`} data-order-op>
                    {lab && (
                      <div className="rounded-lg border p-2.5" data-order-labor>
                        <div className="text-xs text-muted-foreground">
                          {t("jobLabor")} · {lab.area.toFixed(1)} {t("m2Unit")} × {fmtMoney(lab.rate)}
                        </div>
                        <div className="font-semibold">
                          {fmtMoney(lab.amount)}
                          {!lab.final && <span className="ms-1 text-[11px] font-normal text-muted-foreground">({t("jobLaborEstShort")})</span>}
                        </div>
                      </div>
                    )}
                    {op.overheadRate != null && (
                      <div className="rounded-lg border p-2.5">
                        <div className="text-xs text-muted-foreground">
                          {op.overheadHasWages ? t("jobOperating") : t("jobOverhead")} · {op.area.toFixed(1)} {t("m2Unit")} × {fmtMoney(op.overheadRate)}
                        </div>
                        <div className="font-semibold">{fmtMoney(op.overhead)}</div>
                      </div>
                    )}
                    <div className="rounded-lg border p-2.5">
                      <div className="text-xs text-muted-foreground">{t("jobNetProfit")}</div>
                      <div className={`font-semibold ${op.netProfit < 0 ? "text-destructive" : "text-success"}`}>
                        {fmtMoney(op.netProfit)} · {(op.netMargin * 100).toFixed(0)}%
                      </div>
                    </div>
                  </div>
                );
              })()}
              <JobCloseBox order={order} />
              {cost.overBudget && (
                <div className="card-surface mt-2 border-warning/40 p-3 text-sm">
                  {t("overBudgetMsg")} ({fmtMoney(cost.materialsCost + cost.directPurchasesCost - cost.serviceCost)} {t("vs")} {fmtMoney(cost.budget)}).
                </div>
              )}
              <button type="button" data-cost-details className="mt-2 text-xs text-primary underline-offset-2 hover:underline" onClick={() => setShowCostDetails((v) => !v)}>
                {t("costDetails")} {showCostDetails ? "▲" : "▼"}
              </button>
              {showCostDetails && (
                <div className="mt-2 space-y-2">
                  {(order.openingCost ?? 0) > 0 && (
                    <div data-opening-cost className="flex items-center justify-between rounded-lg border border-dashed p-2.5 text-sm">
                      <span className="text-muted-foreground">{t("openingCost")}</span>
                      <span className="font-semibold">{fmtMoney(order.openingCost ?? 0)}</span>
                    </div>
                  )}
                  {/* Where the cost came from (0023). */}
                  <div className="grid gap-2 text-sm sm:grid-cols-3">
                    <div className="rounded-lg border p-2.5">
                      <div className="text-xs text-muted-foreground">{t("costFromStock")}</div>
                      <div className="font-semibold">{fmtMoney(cost.materialsCost)}</div>
                    </div>
                    <div className="rounded-lg border p-2.5">
                      <div className="text-xs text-muted-foreground">{t("costDirectPurchases")}</div>
                      <div className="font-semibold">{fmtMoney(cost.directPurchasesCost)}</div>
                      {cost.directPurchases.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                          {cost.directPurchases.map((l, i) => (
                            <li key={`${l.purchaseId}-${i}`}>
                              {l.description} · {l.quantity} × {fmtMoney(l.price)} · {s.suppliers.find((x) => x.id === l.supplierId)?.name ?? ""} · {fmtDate(l.date)}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="rounded-lg border p-2.5">
                      <div className="text-xs text-muted-foreground">{t("costJobExpenses")}</div>
                      <div className="font-semibold">{fmtMoney(cost.expensesCost)}</div>
                      {cost.expenses.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                          {cost.expenses.map((e) => (
                            <li key={e.id}>{e.category}{e.description ? ` — ${e.description}` : ""} · {fmtMoney(e.amount)} · {fmtDate(e.date)}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {inventory.length === 0 ? (
                <div className="mt-2 rounded-lg border border-dashed p-3 text-center text-sm text-muted-foreground">{t("addItemsFirst")}</div>
              ) : showMatForm && (
                <div className="mt-3 rounded-lg border p-3" data-mat-form>
                  <div className="grid gap-2 sm:grid-cols-4">
                    <div className="sm:col-span-2">
                      <Label>{t("material")}</Label>
                      <Select value={matItem} onValueChange={setMatItem}>
                        <SelectTrigger>
                          <SelectValue placeholder={t("chooseMaterial")} />
                        </SelectTrigger>
                        <SelectContent>
                          {pick.mine.map((i) => (
                            <SelectItem key={i.id} value={i.id}>
                              {i.itemCode ? `${i.itemCode} — ` : ""}{i.name} · {i.profile || t("generalShort")} — {fmtQty(i, i.quantity)} @ {fmtMoney(i.purchasePrice)}
                            </SelectItem>
                          ))}
                          {pick.others.length > 0 && (
                            <SelectGroup>
                              <SelectLabel>{t("otherProfiles")}</SelectLabel>
                              {pick.others.map((i) => (
                                <SelectItem key={i.id} value={i.id}>
                                  {i.itemCode ? `${i.itemCode} — ` : ""}{i.name} · {i.profile} — {fmtQty(i, i.quantity)} @ {fmtMoney(i.purchasePrice)}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          )}
                        </SelectContent>
                      </Select>
                      {otherProfile(inventory.find((i) => i.id === matItem), jobProfs) && (
                        <div className="mt-1 text-xs text-amber-700 dark:text-amber-400" data-profile-warn>
                          {t("profileMismatch")
                            .replace("{job}", [...jobProfs].join(" / "))
                            .replace("{item}", inventory.find((i) => i.id === matItem)?.profile ?? "")}
                        </div>
                      )}
                    </div>
                    <div>
                      <Label>
                        {t("quantity")}
                        {inventory.find((i) => i.id === matItem)?.unit ? ` (${inventory.find((i) => i.id === matItem)?.unit})` : ""}
                      </Label>
                      <Input
                        type="number"
                        min="0"
                        data-f="matQty"
                        step={inventory.find((i) => i.id === matItem)?.unit === BAR ? 1 : 0.001}
                        value={matQty}
                        onChange={(e) => setMatQty(Number(e.target.value))}
                      />
                    </div>
                    <div>
                      <Label>{t("notes")}</Label>
                      <Input value={matNote} onChange={(e) => setMatNote(e.target.value)} />
                    </div>
                  </div>
                  <div className="mt-3 flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setShowMatForm(false)}>{t("cancel")}</Button>
                    <Button size="sm" onClick={issueMaterial}>
                      <Plus className="h-4 w-4 me-1" /> {t("issueToOrder")}
                    </Button>
                  </div>
                </div>
              )}

              {cost.materials.length === 0 ? (
                <div className="mt-2 rounded-lg border border-dashed p-3 text-center text-sm text-muted-foreground">{t("noMaterialYet")}</div>
              ) : (
                <ul className="mt-2 space-y-2">
                  {cost.materials.map((m) => {
                    const item = inventory.find((i) => i.id === m.itemId);
                    return (
                      <li key={m.id} className="flex items-center justify-between gap-3 rounded-lg border p-2.5 text-sm">
                        <div className="min-w-0">
                          <div className="font-medium">{item?.name ?? "—"} · {fmtQty(item, m.quantity)}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {fmtDate(m.date)} · {fmtMoney(m.unitCost)} {t("each")} · {fmtMoney(m.quantity * m.unitCost)}
                            {m.note ? ` · ${m.note}` : ""}
                          </div>
                        </div>
                        {!costClosed && <Button size="icon" variant="ghost" onClick={() => removeMaterial(m.id)} aria-label={t("returnToStock")}>
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {/* ---- files: a job's materials / cutting / glass files; a quotation uploaded as a file ---- */}
          {(!quote || otherFiles.length > 0) && (
            <section data-card-files>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">{quote ? t("attachedDocuments") : t("jobFiles")}</h2>
                {!quote && !locked && (
                  <div className="flex flex-wrap gap-2">
                    <input
                      ref={inputRef}
                      className="hidden"
                      type="file"
                      data-file-input
                      accept=".pdf,.xls,.xlsx,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                      multiple
                      onChange={(event) => void addFiles(event.target.files)}
                    />
                    {(["materials", "cutting", "glass"] as const).map((k) => (
                      <Button
                        key={k}
                        size="sm"
                        variant="outline"
                        data-attach={k}
                        onClick={() => {
                          uploadKind.current = k;
                          inputRef.current?.click();
                        }}
                      >
                        <Upload className="h-4 w-4 me-1" /> {t(k === "materials" ? "attachMaterials" : k === "cutting" ? "attachCutting" : "attachGlass")}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
              {[...jobFiles, ...otherFiles].length === 0 ? (
                <div className="rounded-lg border border-dashed p-3 text-center text-sm text-muted-foreground">{t("noJobFiles")}</div>
              ) : (
                <ul className="space-y-2">{[...jobFiles, ...otherFiles].map(fileRow)}</ul>
              )}
            </section>
          )}

          {!inline && order.statusHistory.length > 0 && (
            <section>
              <button type="button" data-timeline-toggle className="text-xs text-primary underline-offset-2 hover:underline" onClick={() => setShowTimeline((v) => !v)}>
                {t("timelineShow")} ({order.statusHistory.length}) {showTimeline ? "▲" : "▼"}
              </button>
              {showTimeline && (
                <ul className="mt-2 space-y-1 text-xs">
                  {[...order.statusHistory]
                    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
                    .map((h, i) => (
                      <li key={`${h.at}-${i}`} className="flex items-center gap-2">
                        <StatusBadge status={h.status} />
                        <span className="text-muted-foreground">{fmtDate(h.at)}</span>
                      </li>
                    ))}
                </ul>
              )}
            </section>
          )}
        </div>

        {/* ---- actions; always visible ---- */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-background px-4 py-3">
          {!isSales ? (
            <Button variant="ghost" size="sm" onClick={() => removeOrder()}>
              <Trash2 className="h-4 w-4 me-1 text-destructive" /> {t("delete")}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex flex-wrap gap-2">
            {/* Jobs keep the print buttons here too; quotations have them on the list. */}
            {(!quote || inline) && <QuoteDocButtons order={order} onDrawings={() => setDrawingsOpen(true)} />}
            {(!quote || inline) && <DrawingsApprovalStatus order={order} />}
            {/* On its page an app quotation is edited in the page itself. */}
            {order.status !== "rejected" && (!isSales || order.status === "quotation") && !(inline && order.quote && order.status === "quotation") && (
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}>{t("edit")}</Button>
            )}
          </div>
        </div>
        {/* A quotation built in the app is edited line by line while it is still a quotation. */}
        {order.quote && order.status === "quotation" ? (
          <QuotationBuilder open={editing} setOpen={setEditing} order={order} />
        ) : (
          <EditOrderDialog order={order} open={editing} setOpen={setEditing} locked={locked} />
        )}
    </CardShell>
    </>
  );
}

function EditOrderDialog({
  order,
  open,
  setOpen,
  locked = false,
}: {
  order: Order;
  open: boolean;
  setOpen: (v: boolean) => void;
  /** Production started and the user is not a partner: only the expected date can change. */
  locked?: boolean;
}) {
  const t = useT();
  const customers = useStore((s) => s.customers);
  const [customerId, setCustomerId] = useState(order.customerId);
  const [date, setDate] = useState(order.date);
  const [expectedDate, setExpectedDate] = useState(order.expectedDate ?? "");
  const [itemCount, setItemCount] = useState(order.itemCount ?? 0);
  const [totalArea, setTotalArea] = useState(order.totalArea ?? 0);
  const [totalAmount, setTotalAmount] = useState(order.total);
  const [materialBudget, setMaterialBudget] = useState(order.materialBudget ?? 0);
  const [notes, setNotes] = useState(order.notes ?? "");
  const [openingPaid, setOpeningPaid] = useState(order.openingPaid ?? 0);
  const [openingCost, setOpeningCost] = useState(order.openingCost ?? 0);
  const { profile } = useAuth();
  const isMoney = profile?.role === "partner" || profile?.role === "accountant";
  // A confirmed quotation (now an order) keeps its customer and figures (0062 QUOTE_LOCKED).
  const quoteFrozen = hasQuoteItems(order.quote) && order.status !== "quotation";

  // Re-sync the form whenever a different order is opened for editing.
  useMemo(() => {
    setCustomerId(order.customerId);
    setDate(order.date);
    setExpectedDate(order.expectedDate ?? "");
    setItemCount(order.itemCount ?? 0);
    setTotalArea(order.totalArea ?? 0);
    setTotalAmount(order.total);
    setMaterialBudget(order.materialBudget ?? 0);
    setNotes(order.notes ?? "");
    setOpeningPaid(order.openingPaid ?? 0);
    setOpeningCost(order.openingCost ?? 0);
  }, [order, open]);

  const submit = async () => {
    if (locked) {
      try {
        await updateOrder(order.id, { expectedDate: expectedDate || null });
        setOpen(false);
        toast.success(t("orderSaved"));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    if (!customerId) {
      toast.error(t("chooseCustomerFirst"));
      return;
    }
    if ([itemCount, totalArea, totalAmount, openingPaid, openingCost].some((v) => !Number.isFinite(v) || v < 0)) {
      toast.error(t("totalsNonNegative"));
      return;
    }
    if (openingPaid > totalAmount + 0.005) {
      toast.error(t("legacyPaidOverTotal"));
      return;
    }
    try {
      await updateOrder(order.id, {
        ...(quoteFrozen ? {} : { customerId, itemCount, totalArea, total: totalAmount }),
        date,
        expectedDate: expectedDate || null,
        materialBudget,
        notes,
        ...(isMoney && openingPaid !== (order.openingPaid ?? 0) ? { openingPaid } : {}),
        ...(isMoney && openingCost !== (order.openingCost ?? 0) ? { openingCost } : {}),
      });
      setOpen(false);
      toast.success(t("orderSaved"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("edit")} · {order.number}</DialogTitle>
        </DialogHeader>
        {locked ? (
          <div className="space-y-3" data-edit-locked>
            <p className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900">{t("jobLockedNote")}</p>
            <div>
              <Label>{t("expectedDate")}</Label>
              <Input type="date" data-edit="expectedDate" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
            </div>
          </div>
        ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="flex items-center justify-between gap-2">
                <Label>{t("customer")}</Label>
                <QuickAddCustomer onCreated={setCustomerId} />
              </div>
              <Select value={customerId} onValueChange={setCustomerId} disabled={quoteFrozen}>
                <SelectTrigger><SelectValue placeholder={t("chooseCustomer")} /></SelectTrigger>
                <SelectContent>
                  {customers.map((customer) => (
                    <SelectItem key={customer.id} value={customer.id}>{customer.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{t("date")}</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div>
              <Label>{t("expectedDate")}</Label>
              <Input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label>{t("numItems")}</Label>
              <Input type="number" min="0" disabled={quoteFrozen} value={itemCount} onChange={(e) => setItemCount(Number(e.target.value))} />
            </div>
            <div>
              <Label>{t("totalAreaField")}</Label>
              <Input type="number" min="0" step="0.01" disabled={quoteFrozen} value={totalArea} onChange={(e) => setTotalArea(Number(e.target.value))} />
            </div>
            <div>
              <Label>{t("totalAmount")}</Label>
              <Input type="number" min="0" step="0.01" disabled={quoteFrozen} value={totalAmount} onChange={(e) => setTotalAmount(Number(e.target.value))} />
            </div>
          </div>
          {isMoney && (order.status !== "quotation" || (order.openingPaid ?? 0) > 0) && (
            <div>
              <Label>{t("openingPaid")}</Label>
              <Input type="number" min="0" step="0.01" value={openingPaid} onChange={(e) => setOpeningPaid(Number(e.target.value))} />
              <p className="mt-1 text-xs text-muted-foreground">{t("openingPaidHint")}</p>
            </div>
          )}
          {isMoney && (order.status !== "quotation" || (order.openingCost ?? 0) > 0) && (
            <div>
              <Label>{t("openingCost")}</Label>
              <Input data-edit="openingCost" type="number" min="0" step="0.01" value={openingCost} onChange={(e) => setOpeningCost(Number(e.target.value))} />
              <p className="mt-1 text-xs text-muted-foreground">{t("openingCostHint")}</p>
            </div>
          )}
          <div>
            <Label>{t("expectedMaterialCost")}</Label>
            <Input type="number" min="0" step="0.01" value={materialBudget} disabled={!!order.materialList?.lines.length} onChange={(e) => setMaterialBudget(Number(e.target.value))} />
            {!!order.materialList?.lines.length && <p className="mt-1 text-xs text-muted-foreground" data-budget-from-file>{t("budgetFromFile")}</p>}
          </div>
          <div>
            <Label>{t("notes")}</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>{t("cancel")}</Button>
          <Button onClick={submit}>{t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Quick "add customer" from inside the order dialog, so a walk-in inquiry
 * doesn't force the user to leave, create the customer elsewhere, and come
 * back. The new customer is created and immediately selected on the order.
 */
function QuickAddCustomer({ onCreated }: { onCreated: (id: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [address, setAddress] = useState("");
  const customers = useStore((x) => x.customers);
  const sameName = useMemo(() => (mobile.trim() ? [] : sameNameCustomers(name, customers)), [name, mobile, customers]);

  const submit = async () => {
    if (!name.trim()) {
      toast.error(t("name"));
      return;
    }
    try {
      const id = await addCustomer({ name: name.trim(), mobile, address, notes: "" });
      onCreated(id);
      setName("");
      setMobile("");
      setAddress("");
      setOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4 me-1" /> {t("addCustomer")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("addCustomer")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("name")}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <Label>{`${t("mobile")} (${t("optional")})`}</Label>
              <Input value={mobile} type="tel" inputMode="tel" dir="ltr" onChange={(e) => setMobile(e.target.value)} />
              {sameName.length > 0 && (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400" data-same-name>
                  {t("sameNameCustomer").replace("{list}", sameNameList(sameName))}
                </p>
              )}
            </div>
            <div>
              <Label>{t("address")}</Label>
              <Input value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>{t("cancel")}</Button>
            <Button onClick={submit}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
