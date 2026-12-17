import { ReferrerPicker, ReferrerTag } from "@/components/ReferrerPicker";
import { CustomerPicker } from "@/components/CustomerPicker";
import { quoteConfig } from "@/lib/quote";
import { jobOperatingCost, operatingRate } from "@/lib/operating-cost";
import { PendingForOrder } from "@/components/PurchaseLines";
import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Bot, Download, Eye, FileText, Plus, Printer, Trash2, Upload } from "lucide-react";
import { useStore } from "@/lib/store";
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
  deleteOrder,
  getAttachmentUrl,
  rejectQuotation,
  reopenQuotation,
  setCustomerReferrer,
  setOrderStatus,
  updateOrder,
} from "@/lib/db";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { printQuotation, printReceipt } from "@/lib/print-docs";
import { QuotationBuilder } from "@/components/QuotationBuilder";
import { DrawingsSheet, hasDrawings } from "@/components/DrawingsSheet";
import { QUOTE_T } from "@/lib/i18n-quote";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { orderCost } from "@/lib/finance";
import { fmtDuration, productionTime, isDelayed, orderUrgency } from "@/lib/production";
import { AccountSelect } from "@/components/AccountSelect";
import { PaymentRequestRow } from "@/components/PaymentRequests";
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
export function OrderBook({ mode }: { mode: "quotations" | "orders" }) {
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
  const [filter, setFilter] = useState<OrderStatus | "all">(quotes ? "quotation" : "all");

  // The header's "New quotation" button links here with #new.
  const location = useRouterState({ select: (s) => s.location });
  useEffect(() => {
    if (quotes && location.hash === "new") setBuilderOpen(true);
  }, [location, quotes]);

  const sortedOrders = useMemo(
    () =>
      orders
        .filter((o) => statuses.includes(o.status))
        .filter((o) => filter === "all" || o.status === filter)
        .sort((a, b) => {
          if (quotes) return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
          const ua = orderUrgency(a);
          const ub = orderUrgency(b);
          if (ua !== ub) return ua - ub;
          if (a.expectedDate && b.expectedDate && a.expectedDate !== b.expectedDate)
            return a.expectedDate.localeCompare(b.expectedDate);
          return b.createdAt.localeCompare(a.createdAt);
        }),
    [orders, filter, statuses, quotes],
  );
  const customerName = (customerId: string) =>
    customers.find((customer) => customer.id === customerId)?.name ?? "—";

  const approve = async (order: Order) => {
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

      <div className="mb-3 w-56">
        <Select
          value={filter}
          onValueChange={(v) => setFilter(v as OrderStatus | "all")}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("all")}</SelectItem>
            {statuses.map((st) => (
              <SelectItem key={st} value={st}>
                {t(st === "quotation" ? "openQuotations" : st)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {quotes && customers.length === 0 && (
        <div className="card-surface mb-4 p-3 text-sm text-muted-foreground">
          {t("addCustomerFirst")}
        </div>
      )}

      {sortedOrders.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t(quotes ? "noQuotationsYet" : "noOrdersYet")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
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
                <th className="p-3 text-start">{t("documents")}</th>
                <th className="p-3 text-start" />
              </tr>
            </thead>
            <tbody>
              {sortedOrders.map((order) => {
                const customer = customers.find((item) => item.id === order.customerId);
                const attachments = order.attachments ?? [];
                const age = ageDays(order.date);
                return (
                  <tr key={order.id} className="border-t border-border">
                    <td className="p-3 font-semibold">
                      {order.number}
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
                    <td className="p-3">{order.itemCount ?? order.items.reduce((count, item) => count + item.quantity, 0)}</td>
                    <td className="p-3">{order.totalArea ?? 0} m²</td>
                    <td className="p-3 font-medium">{fmtMoney(order.total)}</td>
                    <td className="p-3">
                      <StatusBadge status={order.status} />
                      {order.status === "rejected" && order.rejectionReason && (
                        <div className="mt-1 max-w-48 text-xs text-muted-foreground">{order.rejectionReason}</div>
                      )}
                    </td>
                    <td className="p-3">
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <FileText className="h-3.5 w-3.5" /> {attachments.length}
                      </span>
                    </td>
                    <td className="p-3">
                      <div className="flex justify-end gap-1">
                        {!isSales && order.status === "quotation" && (
                          <Button size="sm" onClick={() => void approve(order)}>
                            {t("approveOrder")}
                          </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => setViewId(order.id)}>
                          <Eye className="h-4 w-4 me-1" /> {t("view")}
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {quotes && <NewDocumentSetDialog open={open} setOpen={setOpen} />}
      {quotes && (
        <QuotationBuilder open={builderOpen} setOpen={setBuilderOpen} onSaved={(id) => setViewId(id)} />
      )}
      {!quotes && !isSales && <NewDocumentSetDialog open={legacyOpen} setOpen={setLegacyOpen} legacy />}
      <DocumentSetDetail id={viewId} onClose={() => setViewId(null)} />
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
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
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
  const kindLabel = (k: OrderAttachment["kind"]) =>
    k === "quotation" ? t("quotation") : t("drawingKind");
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

function DocumentSetDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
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
  const opRate = useMemo(() => operatingRate(s).rate, [s]);
  const [kind, setKind] = useState<OrderAttachment["kind"]>("quotation");
  const [payAmount, setPayAmount] = useState(0);
  const [payDate, setPayDate] = useState(todayISO());
  const [payNote, setPayNote] = useState("");
  const [payAccount, setPayAccount] = useState<string | null>(lastPaymentAccount);
  const [matItem, setMatItem] = useState("");
  const [matQty, setMatQty] = useState(0);
  const [matNote, setMatNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [drawingsOpen, setDrawingsOpen] = useState(false);
  const [showDeposit, setShowDeposit] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState<(typeof LOST_REASONS)[number] | "">("");
  const [rejectNote, setRejectNote] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  if (!order || !cost) return null;
  // A quotation (open or rejected) has no costs, materials or production yet.
  const quote = isQuote(order);
  const showPayments =
    !quote || (order.openingPaid ?? 0) > 0 || orderPayments.length > 0 || orderRequests.length > 0 || (order.status === "quotation" && showDeposit);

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
  const kindLabel = (k: OrderAttachment["kind"]) =>
    k === "quotation" ? t("quotation") : t("drawingKind");
  const openingPaid = order.openingPaid ?? 0;
  const paidTotal = orderPayments.reduce((sum, p) => sum + p.amount, 0) + openingPaid;
  const remaining = order.total - paidTotal;

  const addPayment = async () => {
    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      toast.error(t("amountPositive"));
      return;
    }
    if (isSales) {
      // No account: the accountant decides where it landed when confirming.
      try {
        await requestPayment({
          orderId: order.id,
          amount: payAmount,
          date: payDate,
          note: payNote,
        });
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
      await savePayment({
        orderId: order.id,
        amount: payAmount,
        date: payDate,
        note: payNote,
        accountId: payAccount,
      });
      setPayAmount(0);
      setPayNote("");
      setPayDate(todayISO());
      lastPaymentAccount = payAccount;
      toast.success(t("paymentRecorded"));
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
    if (matQty > item.quantity) {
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
        await addOrderAttachment(order.id, file, kind);
      }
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

  return (
    <>
    {drawingsOpen && (
      <DrawingsSheet
        order={order}
        open={drawingsOpen}
        onClose={() => setDrawingsOpen(false)}
        canEdit={profile?.role === "partner" || profile?.role === "accountant"}
      />
    )}
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{order.number}</DialogTitle></DialogHeader>

        {/* ---- where this job stands, and what it can become next ---- */}
        <div className="card-surface p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{t("status")}</span>
              <StatusBadge status={order.status} />
            </div>
            <div className="flex flex-wrap gap-2">
              {/* Sales cannot move stages (advance_order_stage refuses them). */}
              {!isSales && NEXT_STATUS[order.status].map((step) => (
                <Button
                  key={step.to}
                  size="sm"
                  variant={step.to === "cancelled" ? "outline" : "default"}
                  onClick={() => void moveTo(step.to)}
                >
                  {t(step.key)}
                </Button>
              ))}
              {order.status === "quotation" && !rejecting && (
                <Button size="sm" variant="outline" onClick={() => setRejecting(true)}>
                  {t("rejectQuotation")}
                </Button>
              )}
              {order.status === "rejected" && (
                <Button size="sm" variant="outline" onClick={() => void reopen()}>
                  {t("reopenQuotation")}
                </Button>
              )}
              {NEXT_STATUS[order.status].length === 0 && order.status !== "rejected" && (
                <span className="text-xs text-muted-foreground">
                  {t(order.status)}
                </span>
              )}
            </div>
          </div>

          {order.status === "rejected" && order.rejectionReason && (
            <p className="mt-2 text-sm">
              <span className="text-muted-foreground">{t("rejectionReason")}: </span>
              <span className="font-medium text-destructive">{order.rejectionReason}</span>
            </p>
          )}

          {rejecting && (
            <div className="mt-3 rounded-lg border border-destructive/30 p-3">
              <Label>{t("rejectionReason")}</Label>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {LOST_REASONS.map((r) => (
                  <Button
                    key={r}
                    size="sm"
                    variant={rejectReason === r ? "default" : "outline"}
                    onClick={() => setRejectReason(r)}
                  >
                    {t(`reason_${r}` as TKey)}
                  </Button>
                ))}
              </div>
              <Input
                className="mt-2"
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
                placeholder={t("notes")}
              />
              <p className="mt-2 text-xs text-muted-foreground">{t("rejectHint")}</p>
              <div className="mt-2 flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>{t("cancel")}</Button>
                <Button size="sm" variant="destructive" onClick={() => void confirmReject()}>{t("rejectQuotation")}</Button>
              </div>
            </div>
          )}

          {order.status === "quotation" && (
            <p className="mt-2 text-xs text-muted-foreground">
              {t("quotationNotRevenue")}
            </p>
          )}

          {order.statusHistory.length > 0 && (
            <div className="mt-3 border-t border-border pt-3">
              <div className="text-xs text-muted-foreground mb-2">{t("timeline")}</div>
              <ul className="space-y-1 text-xs">
                {[...order.statusHistory]
                  .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
                  .map((h, i) => (
                    <li key={`${h.at}-${i}`} className="flex items-center gap-2">
                      <StatusBadge status={h.status} />
                      <span className="text-muted-foreground">{fmtDate(h.at)}</span>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </div>

        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="card-surface p-3"><div className="text-xs text-muted-foreground">{t("customer")}</div><div className="mt-1 font-semibold">{customer?.name ?? "—"} <ReferrerTag referrerId={customer?.referrerId} /></div><div className="mt-1 text-muted-foreground">{customer?.mobile || t("noMobile")}</div><div className="text-muted-foreground">{customer?.address}</div></div>
          <div className="card-surface p-3"><div className="text-xs text-muted-foreground">{t("orderDate")}</div><div className="mt-1 font-semibold">{fmtDate(order.date)}</div>{order.expectedDate && <div className="mt-1 text-xs text-muted-foreground">{t("expectedDate")}: {fmtDate(order.expectedDate)}</div>}{order.notes && <div className="mt-3 text-muted-foreground">{order.notes}</div>}</div>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-3 text-sm">
          <div className="card-surface p-3"><div className="text-xs text-muted-foreground">{t("items")}</div><div className="mt-1 text-lg font-bold">{order.itemCount ?? order.items.reduce((count, item) => count + item.quantity, 0)}</div></div>
          <div className="card-surface p-3"><div className="text-xs text-muted-foreground">{t("area")}</div><div className="mt-1 text-lg font-bold">{order.totalArea ?? 0} m²</div></div>
          <div className="card-surface p-3"><div className="text-xs text-muted-foreground">{t("totalAmount")}</div><div className="mt-1 text-lg font-bold">{fmtMoney(order.total)}</div></div>
        </div>

        {(order.productionStartedAt || order.installedAt) && (
          <div className="card-surface p-3 mt-3 grid gap-2 sm:grid-cols-3 text-sm">
            <div>
              <div className="text-xs text-muted-foreground">{t("productionTime")}</div>
              <div className="mt-1 font-semibold">
                {fmtDuration(productionTime(order))}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">{t("endedAt")}</div>
              <div className="mt-1 font-semibold">
                {order.productionEndedAt ? fmtDate(order.productionEndedAt) : "—"}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">{t("installedAt")}</div>
              <div className="mt-1 font-semibold">
                {order.installedAt ? fmtDate(order.installedAt) : "—"}
              </div>
            </div>
          </div>
        )}

        {!showPayments && order.status === "quotation" && (
          <div className="mt-4 flex justify-end">
            <Button size="sm" variant="outline" onClick={() => setShowDeposit(true)}>
              <Plus className="h-4 w-4 me-1" /> {t("recordDeposit")}
            </Button>
          </div>
        )}

        {showPayments && (
        <div className="mt-4">
          <h2 className="mb-2 font-semibold">{t("payments")}</h2>
          <div className="grid grid-cols-3 gap-3 text-sm mb-3">
            <div className="card-surface p-3"><div className="text-xs text-muted-foreground">{t("paid")}</div><div className="mt-1 text-lg font-bold text-green-600">{fmtMoney(paidTotal)}</div></div>
            <div className="card-surface p-3"><div className="text-xs text-muted-foreground">{t("remaining")}</div><div className={`mt-1 text-lg font-bold ${remaining > 0 ? "text-orange-600" : "text-green-600"}`}>{fmtMoney(remaining)}</div></div>
            <div className="card-surface p-3"><div className="text-xs text-muted-foreground">{t("total")}</div><div className="mt-1 text-lg font-bold">{fmtMoney(order.total)}</div></div>
          </div>

          {openingPaid > 0 && (
            <div className="mb-3 flex items-center justify-between rounded-lg border border-dashed p-3 text-sm">
              <span className="text-muted-foreground">{t("openingPaid")}</span>
              <span className="font-medium">{fmtMoney(openingPaid)}</span>
            </div>
          )}

          <div className="rounded-lg border p-3 mb-3">
            <div className="grid gap-2 sm:grid-cols-4">
              <div className="sm:col-span-1">
                <Label>{t("amount")}</Label>
                <Input type="number" min="0" step="0.01" value={payAmount} onChange={(e) => setPayAmount(Number(e.target.value))} />
              </div>
              <div className="sm:col-span-1">
                <Label>{t("date")}</Label>
                <Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
              </div>
              {!isSales && (
                <div className="sm:col-span-1">
                  <AccountSelect
                    label={t("receivedIn")}
                    value={payAccount}
                    onChange={setPayAccount}
                  />
                </div>
              )}
              <div className={isSales ? "sm:col-span-2" : "sm:col-span-1"}>
                <Label>{t("notes")}</Label>
                <Input value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder={t("notePlaceholder")} />
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                {isSales ? t("paymentPendingNote") : ""}
              </p>
              <Button size="sm" onClick={addPayment}>
                <Plus className="h-4 w-4 me-1" /> {isSales ? t("recordPaymentForReview") : t("addPayment")}
              </Button>
            </div>
          </div>

          {orderRequests.length > 0 && (
            <ul className="space-y-2 mb-3">
              {orderRequests.map((p) => (
                <PaymentRequestRow key={p.id} payment={p} />
              ))}
            </ul>
          )}

          {orderPayments.length === 0 ? (
            <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{t("noPaymentsYet")}</div>
          ) : (
            <ul className="space-y-2">
              {orderPayments.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{fmtMoney(p.amount)}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {fmtDate(p.date)}
                      {" · "}
                      {p.accountId
                        ? (accounts.find((a) => a.id === p.accountId)?.name ?? "—")
                        : t("noAccount")}
                      {p.note ? ` · ${p.note}` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {p.receiptNo && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => printReceipt(s, p, (k) => t(k as TKey), lang)}
                      >
                        <Printer className="h-3.5 w-3.5 me-1" /> {t("receiptNo")} {p.receiptNo}
                      </Button>
                    )}
                    {!isSales && (
                      <Button size="icon" variant="ghost" onClick={() => removePayment(p.id)} aria-label={t("delete")}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        )}

        {!isSales && !quote && (
        <div className="mt-4">
          <h2 className="mb-2 font-semibold">{t("materialsUsed")}</h2>
          <PendingForOrder
            orderId={order.id}
            customerName={s.customers.find((c) => c.id === order.customerId)?.name ?? ""}
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm mb-3">
            <div className="card-surface p-3">
              <div className="text-xs text-muted-foreground">{t("jobTotalCost")}</div>
              <div className="mt-1 text-lg font-bold">{fmtMoney(cost.spent)}</div>
            </div>
            <div className="card-surface p-3">
              <div className="text-xs text-muted-foreground">{t("expected")}</div>
              <div className="mt-1 text-lg font-bold">
                {cost.budget > 0 ? fmtMoney(cost.budget) : "—"}
              </div>
            </div>
            <div className="card-surface p-3">
              <div className="text-xs text-muted-foreground">{t("grossProfit")}</div>
              <div
                className={`mt-1 text-lg font-bold ${
                  cost.grossProfit >= 0 ? "text-success" : "text-destructive"
                }`}
              >
                {fmtMoney(cost.grossProfit)}
              </div>
            </div>
            <div className="card-surface p-3">
              <div className="text-xs text-muted-foreground">{t("margin")}</div>
              <div className="mt-1 text-lg font-bold">
                {cost.spent === 0 ? (
                  <span className="text-sm font-medium text-muted-foreground">{t("noCostsYet")}</span>
                ) : (
                  `${(cost.grossMargin * 100).toFixed(0)}%`
                )}
              </div>
            </div>
          </div>

          {(() => {
            const op = jobOperatingCost(order, opRate, cost.grossProfit);
            if (!op) return null;
            return (
              <div className="mb-3 grid grid-cols-2 gap-3 text-sm" data-order-op>
                <div className="rounded-lg border p-2.5">
                  <div className="text-xs text-muted-foreground">
                    {t("jobOperating")} · {op.area.toFixed(1)} {t("m2Unit")} × {fmtMoney(opRate ?? 0)}
                  </div>
                  <div className="font-semibold">{fmtMoney(op.operating)}</div>
                </div>
                <div className="rounded-lg border p-2.5">
                  <div className="text-xs text-muted-foreground">{t("jobNetProfit")}</div>
                  <div className={`font-semibold ${op.netProfit < 0 ? "text-destructive" : "text-success"}`}>
                    {fmtMoney(op.netProfit)} · {(op.netMargin * 100).toFixed(0)}%
                  </div>
                </div>
              </div>
            );
          })()}

          {(order.openingCost ?? 0) > 0 && (
            <div data-opening-cost className="mb-2 flex items-center justify-between rounded-lg border border-dashed p-2.5 text-sm">
              <span className="text-muted-foreground">{t("openingCost")}</span>
              <span className="font-semibold">{fmtMoney(order.openingCost ?? 0)}</span>
            </div>
          )}
          {/* Where the cost came from (0023). */}
          <div className="mb-3 grid gap-2 text-sm sm:grid-cols-3">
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
                      {l.description} · {l.quantity} × {fmtMoney(l.price)} ·{" "}
                      {s.suppliers.find((x) => x.id === l.supplierId)?.name ?? ""} · {fmtDate(l.date)}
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
                    <li key={e.id}>
                      {e.category}{e.description ? ` — ${e.description}` : ""} · {fmtMoney(e.amount)} · {fmtDate(e.date)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {cost.overBudget && (
            <div className="card-surface border-warning/40 p-3 mb-3 text-sm">
              {t("overBudgetMsg")}
              {" "}({fmtMoney(cost.materialsCost + cost.directPurchasesCost - cost.serviceCost)} {t("vs")} {fmtMoney(cost.budget)}).
            </div>
          )}

          {inventory.length === 0 ? (
            <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
              {t("addItemsFirst")}
            </div>
          ) : (
            <div className="rounded-lg border p-3 mb-3">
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
              <div className="mt-3 flex justify-end">
                <Button size="sm" onClick={issueMaterial}>
                  <Plus className="h-4 w-4 me-1" /> {t("issueToOrder")}
                </Button>
              </div>
            </div>
          )}

          {cost.materials.length === 0 ? (
            <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
              {t("noMaterialYet")}
            </div>
          ) : (
            <ul className="space-y-2">
              {cost.materials.map((m) => {
                const item = inventory.find((i) => i.id === m.itemId);
                return (
                  <li key={m.id} className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                    <div className="min-w-0">
                      <div className="font-medium">
                        {item?.name ?? "—"} · {fmtQty(item, m.quantity)}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {fmtDate(m.date)} · {fmtMoney(m.unitCost)} {t("each")} ·{" "}
                        {fmtMoney(m.quantity * m.unitCost)}
                        {m.note ? ` · ${m.note}` : ""}
                      </div>
                    </div>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => void removeMaterial(m.id)}
                      aria-label={t("returnToStock")}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        )}

        <div className="mt-4">
          <h2 className="mb-2 font-semibold">{t("attachedDocuments")}</h2>
          {attachments.length === 0 ? <div className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">{t("noDocumentsYet")}</div> : <ul className="space-y-2">{attachments.map((attachment) => <li key={attachment.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"><div className="min-w-0"><div className="truncate font-medium"><FileText className="me-2 inline h-4 w-4" />{attachment.name}</div><div className="mt-1 text-xs text-muted-foreground">{kindLabel(attachment.kind)} · {fileSize(attachment.size)} · {fmtDate(attachment.uploadedAt)}</div></div><div className="flex gap-1"><Button size="icon" variant="outline" onClick={() => void openAttachment(attachment)} aria-label={`${t("openFile")} ${attachment.name}`}><Eye className="h-4 w-4" /></Button><Button size="icon" variant="outline" onClick={() => void openAttachment(attachment, true)} aria-label={`${t("download")} ${attachment.name}`}><Download className="h-4 w-4" /></Button><Button size="icon" variant="ghost" onClick={() => void removeAttachment(attachment)} aria-label={`${t("delete")} ${attachment.name}`}><Trash2 className="h-4 w-4 text-destructive" /></Button></div></li>)}</ul>}
        </div>

        <div className="mt-4"><DocumentUploader attachments={[]} kind={kind} inputRef={inputRef} onKindChange={setKind} onFiles={addFiles} onRemove={() => undefined} /></div>
        <DialogFooter className="sm:justify-between">
          {!isSales ? (
            <Button variant="ghost" onClick={() => void removeOrder()}>
              <Trash2 className="h-4 w-4 me-1 text-destructive" /> {t("delete")}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex flex-wrap gap-2">
            {hasDrawings(order) && (
              <Button variant="outline" data-drawings-btn onClick={() => setDrawingsOpen(true)}>
                <Printer className="h-4 w-4 me-1" /> {QUOTE_T[lang].drawings}
              </Button>
            )}
            {order.quote && (
              // Prices on every line, or only the average price per m² under them.
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">
                    <Printer className="h-4 w-4 me-1" /> {t("printQuotation")}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {(["lines", "average"] as const).map((mode) => (
                    <DropdownMenuItem
                      key={mode}
                      onSelect={() => {
                        if (!printQuotation(s, order, (k) => t(k as TKey), lang, mode)) toast.error(t("popupBlocked"));
                      }}
                    >
                      {QUOTE_T[lang][mode === "lines" ? "printLines" : "printAverage"]}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {order.status !== "rejected" && (!isSales || order.status === "quotation") && (
              <Button variant="outline" onClick={() => setEditing(true)}>{t("edit")}</Button>
            )}
            <Button variant="outline" onClick={onClose}>{t("close")}</Button>
          </div>
        </DialogFooter>
        {/* A quotation built in the app is edited line by line while it is still a quotation. */}
        {order.quote && order.status === "quotation" ? (
          <QuotationBuilder open={editing} setOpen={setEditing} order={order} />
        ) : (
          <EditOrderDialog order={order} open={editing} setOpen={setEditing} />
        )}
      </DialogContent>
    </Dialog>
    </>
  );
}

function EditOrderDialog({
  order,
  open,
  setOpen,
}: {
  order: Order;
  open: boolean;
  setOpen: (v: boolean) => void;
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
        customerId,
        date,
        expectedDate: expectedDate || null,
        itemCount,
        totalArea,
        total: totalAmount,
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
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("edit")} · {order.number}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="flex items-center justify-between gap-2">
                <Label>{t("customer")}</Label>
                <QuickAddCustomer onCreated={setCustomerId} />
              </div>
              <Select value={customerId} onValueChange={setCustomerId}>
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
              <Input type="number" min="0" value={itemCount} onChange={(e) => setItemCount(Number(e.target.value))} />
            </div>
            <div>
              <Label>{t("totalAreaField")}</Label>
              <Input type="number" min="0" step="0.01" value={totalArea} onChange={(e) => setTotalArea(Number(e.target.value))} />
            </div>
            <div>
              <Label>{t("totalAmount")}</Label>
              <Input type="number" min="0" step="0.01" value={totalAmount} onChange={(e) => setTotalAmount(Number(e.target.value))} />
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
            <Input type="number" min="0" step="0.01" value={materialBudget} onChange={(e) => setMaterialBudget(Number(e.target.value))} />
          </div>
          <div>
            <Label>{t("notes")}</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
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
              <Label>{t("mobile")}</Label>
              <Input value={mobile} onChange={(e) => setMobile(e.target.value)} />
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
