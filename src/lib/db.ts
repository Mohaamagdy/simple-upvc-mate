import { supabase } from "./supabase";
import { shrinkPhoto, uploadProblem, safeStorageName } from "./upload-file";
import { replaceState, getState } from "./store";
import { translateDbError } from "./i18n";
import { accountBalances } from "./treasury";
import { quoteInMm } from "./quote";
import { todayISO } from "./format";
import type {
  MaterialList,
  JobCloseSnapshot,
  QuoteLine,
  DrawingShare,
  DrawingsApprovalTrace,
  Referrer,
  Account,
  AccountTransfer,
  AttendanceDay,
  AppUser,
  CapitalMovement,
  PartnerSetup,
  SalesTarget,
  CashCount,
  Customer,
  CustomerActivity,
  CustomerStage,
  NextActionType,
  ActivityType,
  Supplier,
  Order,
  OrderMaterial,
  OrderStatus,
  OrderAttachment,
  Payment,
  PaymentAllocation,
  SupplierPaymentAllocation,
  PaymentAttachment,
  PaymentStatus,
  InventoryItem,
  Stocktake,
  StocktakeLine,
  Purchase,
  PurchaseItem,
  PurchaseAttachment,
  SupplierPayment,
  Expense,
  OtherIncome,
  OtherIncomeKind,
  Employee,
  PayrollEntry,
  EmployeeAdvance,
  FixedAsset,
  FixedObligation,
  MaterialReservation,
  AdvanceRepayment,
  CompanyInfo,
  QuoteConfig,
  Quote,
  UserRole,
  OrderLogEntry,
  FloorItem,
  FloorJob,
  UsedLine,
  UsedMaterials,
} from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */

// ---------- row -> app mappers (snake_case DB, camelCase app) ----------

const mapCustomer = (r: any): Customer => ({
  id: r.id,
  name: r.name,
  mobile: r.mobile,
  address: r.address,
  notes: r.notes,
  createdAt: r.created_at,
  customerNo: r.customer_no == null ? undefined : Number(r.customer_no),
  assignedTo: r.assigned_to ?? null,
  stage: (r.stage ?? "lead") as CustomerStage,
  lostReason: r.lost_reason ?? "",
  nextActionType: (r.next_action_type ?? null) as NextActionType | null,
  nextActionDate: r.next_action_date ?? null,
  stageChangedAt: r.stage_changed_at ?? null,
  referrerId: r.referrer_id ?? null,
});

const mapReferrer = (r: any): Referrer => ({
  id: r.id,
  name: r.name,
  kind: r.kind === "office" ? "office" : "engineer",
  phone: r.phone ?? "",
  phones: Array.isArray(r.phones) && r.phones.length ? r.phones : r.phone ? [r.phone] : [],
  notes: r.notes ?? "",
  active: r.active !== false,
  createdAt: r.created_at,
});

const mapCashCount = (r: any): CashCount => ({
  id: r.id,
  accountId: r.account_id,
  date: r.date,
  counted: Number(r.counted),
  systemBalance: Number(r.system_balance),
  note: r.note ?? "",
  countedBy: r.counted_by ?? null,
  createdAt: r.created_at,
});

const mapActivity = (r: any): CustomerActivity => ({
  id: r.id,
  customerId: r.customer_id,
  type: r.type as ActivityType,
  note: r.note ?? "",
  at: r.at,
  createdBy: r.created_by ?? null,
});

const mapSupplier = (r: any): Supplier => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  address: r.address,
  notes: r.notes,
  kind: r.kind === "service" ? "service" : "materials",
  createdAt: r.created_at,
});

const mapPayment = (r: any): Payment => ({
  id: r.id,
  orderId: r.order_id ?? null,
  customerId: r.customer_id ?? null,
  amount: Number(r.amount),
  date: r.date,
  note: r.note,
  accountId: r.account_id ?? null,
  status: (r.status ?? "confirmed") as PaymentStatus,
  createdBy: r.created_by ?? null,
  reviewedBy: r.reviewed_by ?? null,
  reviewedAt: r.reviewed_at ?? null,
  rejectionReason: r.rejection_reason ?? "",
  receiptNo: r.receipt_no == null ? null : Number(r.receipt_no),
  paidByReferrer: r.paid_by_referrer ?? null,
  createdAt: r.created_at ?? undefined,
});

const mapAccount = (r: any): Account => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  holder: r.holder,
  openingBalance: Number(r.opening_balance),
  openingDate: r.opening_date,
  active: r.active,
  notes: r.notes,
});

const mapTransfer = (r: any): AccountTransfer => ({
  id: r.id,
  fromAccountId: r.from_account_id,
  toAccountId: r.to_account_id,
  amount: Number(r.amount),
  fee: Number(r.fee),
  date: r.date,
  note: r.note,
  voucherNo: r.voucher_no == null ? null : Number(r.voucher_no),
});

const mapCapital = (r: any): CapitalMovement => ({
  id: r.id,
  accountId: r.account_id,
  partnerName: r.partner_name,
  direction: r.direction,
  amount: Number(r.amount),
  date: r.date,
  note: r.note,
});

/** No row yet = null. What the page wrote is read back field by field, so an odd row can't break a sum. */
const mapPartnerSetup = (r: any): PartnerSetup | null =>
  r
    ? {
        startMonth: String(r.start_month),
        partners: (Array.isArray(r.partners) ? r.partners : []).map((p: any) => ({
          id: String(p.id),
          name: String(p.name ?? "").trim(),
          share: Number(p.share) || 0,
          opening: Number(p.opening) || 0,
          aliases: Array.isArray(p.aliases) ? p.aliases.map(String) : [],
        })),
      }
    : null;

const mapSalesTarget = (r: any): SalesTarget => ({
  quarter: String(r.quarter),
  profit: Number(r.profit) || 0,
  margin: r.margin == null ? null : Number(r.margin),
  withRunning: r.with_running !== false,
  people: (Array.isArray(r.people) ? r.people : []).map((p: any) => ({ id: String(p.id), amount: Number(p.amount) || 0 })),
});

const mapAttachment = (r: any): OrderAttachment => ({
  id: r.id,
  name: r.name,
  dataUrl: "",
  storagePath: r.storage_path,
  size: r.size,
  type: r.mime_type,
  kind: r.kind,
  uploadedAt: r.uploaded_at,
});

const mapPurchaseAttachment = (r: any): PurchaseAttachment => ({
  id: r.id,
  name: r.name,
  storagePath: r.storage_path,
  size: r.size,
  type: r.mime_type,
  uploadedAt: r.uploaded_at,
});

const mapOrderMaterial = (r: any): OrderMaterial => ({
  id: r.id,
  orderId: r.order_id,
  itemId: r.item_id,
  quantity: Number(r.quantity),
  unitCost: Number(r.unit_cost),
  date: r.date,
  note: r.note,
});

const mapStocktakeLine = (r: any): StocktakeLine => ({
  id: r.id,
  itemId: r.item_id,
  systemQty: Number(r.system_qty),
  countedQty: Number(r.counted_qty),
  unitCost: Number(r.unit_cost),
  firstCount: !!r.first_count,
});

const mapInventory = (r: any): InventoryItem => ({
  id: r.id,
  name: r.name,
  category: r.category,
  quantity: Number(r.quantity),
  purchasePrice: Number(r.purchase_price),
  minStock: Number(r.min_stock),
  itemCode: r.item_code ?? undefined,
  brand: r.brand ?? undefined,
  length: r.length == null ? undefined : Number(r.length),
  width: r.width == null ? undefined : Number(r.width),
  profile: r.profile ?? "",
  unit: r.unit ?? "",
  perJob: !!r.per_job,
  counted: !!r.counted,
});

const mapSupplierPayment = (r: any): SupplierPayment => ({
  id: r.id,
  purchaseId: r.purchase_id ?? null,
  supplierId: r.supplier_id ?? null,
  amount: Number(r.amount),
  date: r.date,
  note: r.note,
  accountId: r.account_id ?? null,
  voucherNo: r.voucher_no == null ? null : Number(r.voucher_no),
  batchId: r.batch_id ?? null,
  status: r.status === "pending" ? "pending" : "confirmed",
  createdBy: r.created_by ?? null,
  approvedBy: r.approved_by ?? null,
  approvedAt: r.approved_at ?? null,
});

const mapAllocation = (r: any): PaymentAllocation => ({
  id: r.id,
  paymentId: r.payment_id,
  orderId: r.order_id,
  amount: Number(r.amount),
  date: r.date,
  note: r.note ?? "",
});

const mapPaymentAttachment = (r: any): PaymentAttachment => ({
  id: r.id,
  paymentId: r.payment_id ?? null,
  supplierPaymentId: r.supplier_payment_id ?? null,
  name: r.name,
  storagePath: r.storage_path,
  size: Number(r.size ?? 0),
  type: r.mime_type ?? "",
  uploadedAt: r.uploaded_at,
});

const mapSupplierAllocation = (r: any): SupplierPaymentAllocation => ({
  id: r.id,
  paymentId: r.payment_id,
  purchaseId: r.purchase_id,
  amount: Number(r.amount),
  date: r.date,
  note: r.note ?? "",
});

const mapExpense = (r: any): Expense => ({
  id: r.id,
  date: r.date,
  category: r.category,
  amount: Number(r.amount),
  description: r.description,
  accountId: r.account_id ?? null,
  orderId: r.order_id ?? null,
  obligationId: r.obligation_id ?? null,
  obligationMonth: r.obligation_month ?? null,
  voucherNo: r.voucher_no == null ? null : Number(r.voucher_no),
});

const mapOtherIncome = (r: any): OtherIncome => ({
  id: r.id,
  date: r.date,
  kind: r.kind === "other" || r.kind === "for_others" ? r.kind : "scrap",
  amount: Number(r.amount),
  tons: r.tons == null ? null : Number(r.tons),
  pricePerTon: r.price_per_ton == null ? null : Number(r.price_per_ton),
  area: r.area_m2 == null ? null : Number(r.area_m2),
  windows: r.window_count == null ? null : Number(r.window_count),
  madeOn: r.made_on ?? null,
  accountId: r.account_id,
  note: r.note ?? "",
  voucherNo: r.voucher_no == null ? null : Number(r.voucher_no),
});

const mapAttendanceDay = (r: any): AttendanceDay => ({
  id: r.id,
  employeeId: r.employee_id,
  month: r.month,
  date: r.date,
  dayType: r.day_type,
  inMin: r.in_min ?? null,
  outMin: r.out_min ?? null,
  lateMin: Number(r.late_min ?? 0),
  otMin: Number(r.ot_min ?? 0),
  status: r.status,
});

const mapFixedAsset = (r: any): FixedAsset => ({
  id: r.id,
  name: r.name,
  category: r.category,
  purchaseDate: r.purchase_date,
  cost: Number(r.cost),
  salvage: Number(r.salvage ?? 0),
  lifeMonths: Number(r.life_months),
  funding: r.funding,
  accountId: r.account_id ?? null,
  obligationId: r.obligation_id ?? null,
  downPayment: Number(r.down_payment ?? 0),
  supplierId: r.supplier_id ?? null,
  purchaseId: r.purchase_id ?? null,
  disposedAt: r.disposed_at ?? null,
  disposalAmount: r.disposal_amount != null ? Number(r.disposal_amount) : null,
  disposalAccountId: r.disposal_account_id ?? null,
  notes: r.notes ?? "",
});

const mapObligation = (r: any): FixedObligation => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  amount: Number(r.amount),
  dueDay: Number(r.due_day),
  startMonth: r.start_month,
  endMonth: r.end_month ?? null,
  category: r.category ?? "",
  accountId: r.account_id ?? null,
  active: r.active !== false,
  notes: r.notes ?? "",
});

const mapReservation = (r: any): MaterialReservation => ({
  id: r.id,
  orderId: r.order_id,
  itemId: r.item_id,
  requested: Number(r.requested),
  reserved: Number(r.reserved),
  note: r.note ?? "",
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapDrawingShare = (r: any): DrawingShare => ({
  id: r.id,
  orderId: r.order_id,
  createdBy: r.created_by ?? null,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  status: r.status,
  attempts: Number(r.attempts ?? 0),
  respondedAt: r.responded_at ?? null,
  customerName: r.customer_name ?? null,
  changeNote: r.change_note ?? null,
  userAgent: r.user_agent ?? null,
  ip: r.ip ?? null,
  staffUser: r.staff_user ?? null,
});

const mapUsedMaterials = (r: any): UsedMaterials => ({
  id: r.id,
  orderId: r.order_id,
  status: r.status,
  lines: (Array.isArray(r.lines) ? r.lines : []).map(
    (l: any): UsedLine => ({
      name: l.name ?? "",
      code: l.code ?? "",
      color: l.color ?? "",
      section: l.section ?? "",
      lengthMm: Number(l.lengthMm ?? 0),
      unit: l.unit ?? "",
      qty: Number(l.qty ?? 0),
      plan: l.plan == null ? null : Number(l.plan),
      itemId: l.itemId ?? null,
      source: l.source ?? "added",
    }),
  ),
  confirmedAt: r.confirmed_at,
  confirmedBy: r.confirmed_by ?? null,
  settledAt: r.settled_at ?? null,
  settledBy: r.settled_by ?? null,
});

const mapEmployee = (r: any): Employee => ({
  id: r.id,
  name: r.name,
  role: r.role,
  baseSalary: Number(r.base_salary),
  attendanceId: r.attendance_id ?? null,
  active: r.active ?? true,
  worksInProduction: !!r.works_in_production,
});

const mapPayroll = (r: any): PayrollEntry => ({
  id: r.id,
  employeeId: r.employee_id,
  month: r.month,
  salary: Number(r.salary),
  bonus: Number(r.bonus),
  deduction: Number(r.deduction),
  paidAt: r.paid_at ?? undefined,
  accountId: r.account_id ?? null,
  advanceDeduction: Number(r.advance_deduction ?? 0),
  voucherNo: r.voucher_no == null ? null : Number(r.voucher_no),
  fromAttendance: r.from_attendance === true,
  daysPresent: r.days_present ?? null,
  otMin: Number(r.ot_min ?? 0),
  otAmount: Number(r.ot_amount ?? 0),
  lateMin: Number(r.late_min ?? 0),
  lateAmount: Number(r.late_amount ?? 0),
  otherDeduction: Number(r.other_deduction ?? 0),
});

const mapAdvance = (r: any): EmployeeAdvance => ({
  id: r.id,
  advanceNo: Number(r.advance_no),
  date: r.date,
  employeeId: r.employee_id,
  amount: Number(r.amount),
  reason: r.reason ?? "",
  repayMethod: r.repay_method,
  installment: r.installment == null ? null : Number(r.installment),
  startMonth: r.start_month ?? null,
  accountId: r.account_id ?? null,
  isOpening: !!r.is_opening,
  createdBy: r.created_by ?? null,
});

const mapAdvanceRepayment = (r: any): AdvanceRepayment => ({
  id: r.id,
  advanceId: r.advance_id,
  date: r.date,
  amount: Number(r.amount),
  accountId: r.account_id,
  note: r.note ?? "",
});

// ---------- load everything from the shared database ----------

/** The role of whoever is signed in right now. Decides what we may even ask for. */
async function currentUserRole(): Promise<UserRole | null> {
  const { data: u } = await supabase.auth.getUser();
  if (!u?.user) return null;
  const { data } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", u.user.id)
    .single();
  return ((data as any)?.role as UserRole) ?? null;
}

// ---------- reading whole tables, past the 1000-row cap ----------

/**
 * Supabase returns at most 1000 rows per request. A plain `.select("*")`
 * silently stops there — and every balance, total and report built on it is
 * quietly wrong once a table grows past that (status history gets there after
 * ~170 orders). This reads a table in pages until it runs out.
 *
 * `id` is added as a tie-break so rows sharing a date can't slip between pages.
 */
const PAGE_SIZE = 1000;

/** First month of fingerprint days loaded: the last 13 months. */
function attendanceSince(): string {
  const d = new Date();
  d.setMonth(d.getMonth() - 12);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

async function selectAll(
  table: string,
  orderBy?: string,
  sinceMonth?: string,
): Promise<{ data: any[] | null; error: { message: string } | null }> {
  const rows: any[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    let q = supabase.from(table).select("*");
    if (sinceMonth) q = q.gte("month", sinceMonth);
    if (orderBy) q = q.order(orderBy);
    const { data, error } = await q.order("id").range(from, from + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return { data: rows, error: null };
  }
}

/** The function isn't in the database yet (its migration hasn't run there). */
const isMissingFunction = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "PGRST202" || e.code === "42883" || /could not find the function/i.test(e.message ?? ""));

/** A quotation of drawings only: the lines without a single price, for the sizes and the drawings sheet. */
function floorQuote(lines: any): Quote | null {
  if (!Array.isArray(lines) || !lines.length) return null;
  return quoteInMm({ profile: "", profileColor: "", priceListId: "", transport: 0, validUntil: "", lines: lines.map((l) => ({ ...l, price: 0, listPrice: 0, priceListId: "" })) } as unknown as Quote);
}

/**
 * The technician's world: jobs, and nothing else.
 *
 * They cannot read the money tables — the database refuses — so we must not
 * even ask, or every load would fail. They see jobs through the
 * `production_jobs` view, which contains no prices at all.
 */
async function refreshForTechnician(): Promise<void> {
  const [jobs, forOthers, comp, profs, floorJobs, floorStock, floorCompany] = await Promise.all([
    selectAll("production_jobs", "date"),
    // m² and windows made for others (0078), no money. An error (the function
    // not there yet) means none, never a broken load.
    supabase.rpc("made_for_others"),
    supabase.from("company_settings").select("*").limit(1),
    selectAll("profiles", "created_at"),
    // Sizes, drawings, the materials file's items and the paper's photo (0081), no price in any.
    supabase.rpc("floor_jobs"),
    supabase.rpc("floor_stock"),
    supabase.rpc("floor_company"),
  ]);

  // Before 0081 the three aren't there: the page stays as it was. Any other error is a real one.
  const noFloor = isMissingFunction(floorJobs.error);
  const firstError = [jobs, comp, profs, ...(noFloor ? [] : [floorJobs, floorStock, floorCompany])].find((r) => r.error)?.error;
  if (firstError) throw new Error(firstError.message);
  const floorRows = noFloor ? [] : ((floorJobs.data ?? []) as any[]);
  const floorOf = new Map(floorRows.map((r) => [r.id as string, r]));

  // Just enough of an Order for the production screen. The money fields are
  // zero because this user is never given them — not hidden, absent.
  const orders: Order[] = (jobs.data ?? []).map((r: any) => ({
    id: r.id,
    number: r.number,
    customerId: r.customer_id,
    date: r.date,
    expectedDate: floorOf.get(r.id)?.expected_date ?? r.expected_date ?? null,
    items: [],
    quote: floorQuote(floorOf.get(r.id)?.lines),
    itemCount: r.item_count ?? undefined,
    totalArea: r.total_area != null ? Number(r.total_area) : undefined,
    total: 0,
    paid: 0,
    materialBudget: 0,
    status: r.status as OrderStatus,
    notes: r.notes ?? "",
    createdAt: r.created_at,
    statusHistory: [],
    attachments: ((floorOf.get(r.id)?.files ?? []) as any[]).map(mapAttachment),
    productionStartedAt: r.production_started_at ?? null,
    productionEndedAt: r.production_ended_at ?? null,
    installationStartedAt: r.installation_started_at ?? null,
    installedAt: r.installed_at ?? null,
  }));

  const seen = new Set<string>();
  const customers: Customer[] = [];
  for (const r of (jobs.data ?? []) as any[]) {
    if (seen.has(r.customer_id)) continue;
    seen.add(r.customer_id);
    customers.push({
      id: r.customer_id,
      name: r.customer_name,
      mobile: r.customer_mobile ?? "",
      address: r.customer_address ?? "", // the installer needs to know where to go (0024)
      customerNo: r.customer_no == null ? undefined : Number(r.customer_no),
      notes: "",
      createdAt: r.created_at,
    });
  }

  // The name and what the drawings need; the row itself (with the price lists) is closed to him since 0081.
  const floorComp = noFloor ? null : (floorCompany.data as { name?: string; config?: Partial<QuoteConfig> } | null);
  const compRow = floorComp ? { name: floorComp.name ?? "", phone: "", address: "", currency: "", quote_config: floorComp.config ?? {} } : (comp.data ?? [])[0];

  replaceState({
    dataLoaded: true,
    customers,
    activities: [],
    orders,
    suppliers: [],
    orderMaterials: [],
    stocktakes: [],
    payments: [],
    paymentRequests: [],
    twoStage: false,
    pendingPurchases: [],
    pendingSupplierPayments: [],
    accounts: [],
    cashCounts: [],
    closedMonths: [],
    fixedAssets: [],
    transfers: [],
    capitalMovements: [],
    partnerSetup: undefined,
    partnerNames: [],
    salesTargets: undefined,
    myTargets: [],
    inventory: [],
    jobItems: [],
    purchases: [],
    supplierPayments: [],
    expenses: [],
    // Amounts are zero because this user is never given them, as on the jobs.
    otherIncome: (forOthers.error ? [] : (forOthers.data ?? [])).map((r: any) =>
      mapOtherIncome({ ...r, kind: "for_others", date: r.made_on, amount: 0, account_id: "" }),
    ),
    employees: [],
    payroll: [],
    advances: [],
    advanceRepayments: [],
    fixedObligations: [],
    referrers: [],
    materialReservations: [],
    drawingShares: [],
    usedMaterials: [],
    floor: noFloor
      ? undefined
      : {
          jobs: floorRows.map(
            (r): FloorJob => ({
              id: r.id,
              drawingsReady: r.drawings_ready !== false,
              extras: Array.isArray(r.extras) ? r.extras : [],
              plan: (Array.isArray(r.plan) ? r.plan : []).map((l: any) => ({ ...l, qty: Number(l.qty) || 0 })),
            }),
          ),
          stock: ((floorStock.data ?? []) as any[]).map((r): FloorItem => ({ id: r.id, name: r.name, code: r.code ?? "", unit: r.unit ?? "" })),
        },
    attendanceDays: [],
    users: (profs.data ?? []).map((r: any): AppUser => ({
      id: r.id,
      name: r.name,
      email: r.email ?? "",
      role: r.role,
      createdAt: r.created_at,
      active: r.active !== false,
      aiEnabled: r.ai_enabled !== false,
      productionOnly: r.production_only ?? undefined,
    })),
    ...(compRow
      ? {
          company: {
            name: compRow.name,
            phone: compRow.phone,
            address: compRow.address,
            currency: compRow.currency || "ج.م",
            quoteConfig: compRow.quote_config ?? {},
          },
        }
      : {}),
  });
}

export async function refreshAll(): Promise<void> {
  const role = await currentUserRole();
  if (role === "technician") return refreshForTechnician();

  const [
    cust, supp, ords, hist, atts, pays, inv,
    purch, pItems, sPays, exps, emps, roll, comp, cats,
    accs, trfs, caps, mats, pAtts, stks, stkLines, profs, acts, cnts,
    advs, advPays, obls, ress, attDays, refs, closed, assets, oinc, shares, allocs, sAllocs, payAtts, stageProbe, split, splitNames, targets, ownTargets, used,
  ] = await Promise.all([
    selectAll("customers", "created_at"),
    selectAll("suppliers", "created_at"),
    selectAll("orders", "created_at"),
    selectAll("order_status_history", "at"),
    selectAll("order_attachments", "uploaded_at"),
    selectAll("payments", "date"),
    selectAll("inventory_items", "name"),
    selectAll("purchases", "created_at"),
    selectAll("purchase_items"),
    selectAll("supplier_payments", "date"),
    selectAll("expenses", "date"),
    selectAll("employees", "name"),
    selectAll("payroll_entries", "month"),
    supabase.from("company_settings").select("*").limit(1),
    selectAll("categories"),
    selectAll("accounts", "created_at"),
    selectAll("account_transfers", "date"),
    selectAll("capital_movements", "date"),
    selectAll("order_materials", "date"),
    selectAll("purchase_attachments", "uploaded_at"),
    selectAll("stocktakes", "date"),
    selectAll("stocktake_lines"),
    selectAll("profiles", "created_at"),
    selectAll("customer_activities", "at"),
    selectAll("cash_counts", "date"),
    selectAll("employee_advances", "date"),
    selectAll("advance_repayments", "date"),
    selectAll("fixed_obligations", "created_at"),
    selectAll("material_reservations", "created_at"),
    // The fingerprint days of the last 13 months (older months keep their payroll totals).
    selectAll("attendance_days", "date", attendanceSince()),
    selectAll("referrers", "name"),
    selectAll("closed_months", "month"),
    selectAll("fixed_assets", "purchase_date"),
    selectAll("other_income", "date"),
    selectAll("drawing_shares", "created_at"),
    // Advances applied to jobs / invoices (0072). Read like drawing shares: an
    // error (the table not there yet) means none, never a broken load.
    selectAll("payment_allocations", "date"),
    selectAll("supplier_payment_allocations", "date"),
    // Proof files on payments (0073): tolerant the same way.
    selectAll("payment_attachments", "uploaded_at"),
    // Two stages (0075): the column is there once the database has it. Until
    // then everything is saved approved, as before.
    supabase.from("supplier_payments").select("status").limit(1),
    // The partners' split (0079): partners get the row, the accountant the names. Tolerant the same way.
    supabase.from("partner_setup").select("start_month, partners").limit(1),
    supabase.rpc("partner_names"),
    // The quarters' targets (0080): partners get the rows, a salesperson his own amounts. Tolerant the same way.
    supabase.from("sales_targets").select("quarter, profit, margin, with_running, people").order("quarter"),
    supabase.rpc("my_sales_targets"),
    // What the supervisor confirmed at the end of production (0081). Tolerant the same way.
    selectAll("used_materials", "confirmed_at"),
  ]);

  const all = [cust, supp, ords, hist, atts, pays, inv, purch, pItems, sPays, exps, emps, roll, comp, cats, accs, trfs, caps, mats, pAtts, stks, stkLines, profs, acts, cnts, advs, advPays, obls, ress, attDays, refs, closed, assets, oinc];
  const firstError = all.find((r) => r.error)?.error;
  if (firstError) throw new Error(firstError.message);

  // Only CONFIRMED money is real. Pending/rejected (recorded by sales) live in
  // paymentRequests and are never summed into paid, treasury or reports.
  const allPayments = (pays.data ?? []).map(mapPayment);
  const payments = allPayments.filter((p) => p.status === "confirmed");
  const paymentRequests = allPayments.filter((p) => p.status !== "confirmed");
  const paymentAllocations = (allocs.error ? [] : allocs.data ?? []).map(mapAllocation);
  const supplierPaymentAllocations = (sAllocs.error ? [] : sAllocs.data ?? []).map(mapSupplierAllocation);
  const paymentAttachments = (payAtts.error ? [] : payAtts.data ?? []).map(mapPaymentAttachment);
  // Paid on a job = its own payments + what was applied to it from an advance.
  const paidByOrder = new Map<string, number>();
  for (const p of payments) {
    if (p.orderId) paidByOrder.set(p.orderId, (paidByOrder.get(p.orderId) ?? 0) + p.amount);
  }
  for (const a of paymentAllocations) {
    paidByOrder.set(a.orderId, (paidByOrder.get(a.orderId) ?? 0) + a.amount);
  }

  const histByOrder = new Map<string, { status: OrderStatus; at: string }[]>();
  for (const h of hist.data ?? []) {
    const list = histByOrder.get(h.order_id) ?? [];
    list.push({ status: h.status as OrderStatus, at: h.at });
    histByOrder.set(h.order_id, list);
  }

  const attsByOrder = new Map<string, OrderAttachment[]>();
  for (const a of atts.data ?? []) {
    const list = attsByOrder.get(a.order_id) ?? [];
    list.push(mapAttachment(a));
    attsByOrder.set(a.order_id, list);
  }

  const orders: Order[] = (ords.data ?? []).map((r: any) => ({
    id: r.id,
    number: r.number,
    customerId: r.customer_id,
    date: r.date,
    expectedDate: r.expected_date ?? null,
    items: Array.isArray(r.items) ? r.items : [],
    quote: r.quote ? quoteInMm(r.quote) : null,
    itemCount: r.item_count ?? undefined,
    totalArea: r.total_area != null ? Number(r.total_area) : undefined,
    total: Number(r.total),
    paid: (paidByOrder.get(r.id) ?? 0) + Number(r.opening_paid ?? 0),
    openingPaid: Number(r.opening_paid ?? 0),
    openingCost: Number(r.opening_cost ?? 0),
    paySplit: Array.isArray(r.pay_split) && r.pay_split.length === 3 ? (r.pay_split.map(Number) as [number, number, number]) : null,
    materialBudget: r.material_budget != null ? Number(r.material_budget) : 0,
    status: r.status as OrderStatus,
    notes: r.notes,
    createdAt: r.created_at,
    statusHistory: histByOrder.get(r.id) ?? [],
    rejectionReason: r.rejection_reason ?? "",
    attachments: attsByOrder.get(r.id) ?? [],
    productionStartedAt: r.production_started_at ?? null,
    productionEndedAt: r.production_ended_at ?? null,
    installationStartedAt: r.installation_started_at ?? null,
    installedAt: r.installed_at ?? null,
    drawingsConfirmedAt: r.drawings_confirmed_at ?? null,
    drawingsConfirmedBy: r.drawings_confirmed_by ?? null,
    drawingsConfirmedVia: r.drawings_confirmed_via ?? null,
    drawingsCustomerName: r.drawings_customer_name ?? null,
    drawingsApproval: (r.drawings_approval as DrawingsApprovalTrace | null) ?? null,
    materialList: (r.material_list as MaterialList | null) ?? null,
    closedAt: r.closed_at ?? null,
    closedBy: r.closed_by ?? null,
    closeSnapshot: (r.close_snapshot as JobCloseSnapshot | null) ?? null,
  }));

  const twoStage = !stageProbe.error;
  // Only APPROVED invoices and payments are real (0075); the rest wait in their own lists.
  const allSupplierPayments = (sPays.data ?? []).map(mapSupplierPayment);
  const supplierPayments = allSupplierPayments.filter((p) => p.status !== "pending");
  const pendingSupplierPayments = allSupplierPayments.filter((p) => p.status === "pending");
  const paidByPurchase = new Map<string, number>();
  for (const sp of supplierPayments) {
    if (!sp.purchaseId) continue;
    paidByPurchase.set(
      sp.purchaseId,
      (paidByPurchase.get(sp.purchaseId) ?? 0) + sp.amount,
    );
  }
  for (const a of supplierPaymentAllocations) {
    paidByPurchase.set(a.purchaseId, (paidByPurchase.get(a.purchaseId) ?? 0) + a.amount);
  }

  const itemsByPurchase = new Map<string, PurchaseItem[]>();
  for (const pi of pItems.data ?? []) {
    const list = itemsByPurchase.get(pi.purchase_id) ?? [];
    list.push({
      id: pi.id,
      itemId: pi.item_id ?? null,
      orderId: pi.order_id ?? null,
      description: pi.description ?? "",
      jobNote: pi.job_note ?? "",
      expenseCategory: pi.expense_category ?? "",
      refItemId: pi.ref_item_id ?? null,
      quantity: Number(pi.quantity),
      price: Number(pi.price),
    });
    itemsByPurchase.set(pi.purchase_id, list);
  }

  const pAttsByPurchase = new Map<string, PurchaseAttachment[]>();
  for (const a of pAtts.data ?? []) {
    const list = pAttsByPurchase.get(a.purchase_id) ?? [];
    list.push(mapPurchaseAttachment(a));
    pAttsByPurchase.set(a.purchase_id, list);
  }

  const allPurchases: Purchase[] = (purch.data ?? []).map((r: any) => ({
    id: r.id,
    supplierId: r.supplier_id,
    date: r.date,
    items: itemsByPurchase.get(r.id) ?? [],
    total: Number(r.total),
    paid: paidByPurchase.get(r.id) ?? 0,
    isOpening: !!r.is_opening,
    notes: r.notes,
    invoiceNo: r.invoice_no ?? "",
    discount: Number(r.discount ?? 0),
    vat: Number(r.vat ?? 0),
    createdAt: r.created_at,
    attachments: pAttsByPurchase.get(r.id) ?? [],
    status: r.status === "pending" ? "pending" : "approved",
    approvedBy: r.approved_by ?? null,
    approvedAt: r.approved_at ?? null,
  }));
  const purchases = allPurchases.filter((p) => p.status !== "pending");
  const pendingPurchases = allPurchases.filter((p) => p.status === "pending");

  const catRows = cats.data ?? [];
  const expenseCategories = catRows
    .filter((c: any) => c.kind === "expense")
    .map((c: any) => c.name as string);
  const inventoryCategories = catRows
    .filter((c: any) => c.kind === "inventory")
    .map((c: any) => c.name as string);

  const compRow = (comp.data ?? [])[0];
  const company: CompanyInfo | undefined = compRow
    ? {
        name: compRow.name,
        phone: compRow.phone,
        address: compRow.address,
        currency: compRow.currency || "ج.م",
        quoteConfig: compRow.quote_config ?? {},
      }
    : undefined;

  const linesByStocktake = new Map<string, StocktakeLine[]>();
  for (const l of stkLines.data ?? []) {
    const list = linesByStocktake.get(l.stocktake_id) ?? [];
    list.push(mapStocktakeLine(l));
    linesByStocktake.set(l.stocktake_id, list);
  }
  const stocktakes: Stocktake[] = (stks.data ?? []).map((r: any) => ({
    id: r.id,
    date: r.date,
    note: r.note,
    lines: linesByStocktake.get(r.id) ?? [],
  }));

  const prev = getState();
  replaceState({
    dataLoaded: true,
    customers: (cust.data ?? []).map(mapCustomer),
    activities: (acts.data ?? []).map(mapActivity).reverse(), // newest first
    suppliers: (supp.data ?? []).map(mapSupplier),
    orders,
    orderMaterials: (mats.data ?? []).map(mapOrderMaterial),
    stocktakes,
    payments,
    paymentRequests,
    accounts: (accs.data ?? []).map(mapAccount),
    cashCounts: (cnts.data ?? []).map(mapCashCount).reverse(), // newest first
    fixedAssets: (assets.data ?? []).map(mapFixedAsset),
    closedMonths: (closed.data ?? []).map((r: any) => ({ month: r.month, closedAt: r.closed_at, closedBy: r.closed_by ?? null })),
    transfers: (trfs.data ?? []).map(mapTransfer),
    capitalMovements: (caps.data ?? []).map(mapCapital),
    partnerSetup: split.error ? undefined : mapPartnerSetup((split.data ?? [])[0]),
    partnerNames: splitNames.error ? [] : ((splitNames.data ?? []) as string[]).filter(Boolean),
    salesTargets: targets.error ? undefined : (targets.data ?? []).map(mapSalesTarget),
    myTargets: ownTargets.error ? [] : ((ownTargets.data ?? []) as any[]).map((r) => ({ quarter: String(r.quarter), amount: Number(r.amount) || 0 })),
    inventory: (inv.data ?? []).map(mapInventory).filter((i) => !i.perJob),
    jobItems: (inv.data ?? []).map(mapInventory).filter((i) => i.perJob),
    purchases,
    supplierPayments,
    twoStage,
    pendingPurchases,
    pendingSupplierPayments,
    paymentAllocations,
    supplierPaymentAllocations,
    paymentAttachments,
    expenses: (exps.data ?? []).map(mapExpense),
    otherIncome: (oinc.data ?? []).map(mapOtherIncome),
    employees: (emps.data ?? []).map(mapEmployee),
    payroll: (roll.data ?? []).map(mapPayroll),
    advances: (advs.data ?? []).map(mapAdvance),
    advanceRepayments: (advPays.data ?? []).map(mapAdvanceRepayment),
    fixedObligations: (obls.data ?? []).map(mapObligation),
    referrers: (refs.data ?? []).map(mapReferrer),
    materialReservations: (ress.data ?? []).map(mapReservation),
    // Optional (0067): an app published before its migration still loads.
    drawingShares: (shares.error ? [] : shares.data ?? []).map(mapDrawingShare).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
    usedMaterials: (used.error ? [] : used.data ?? []).map(mapUsedMaterials).reverse(),
    floor: undefined,
    attendanceDays: (attDays.data ?? []).map(mapAttendanceDay),
    expenseCategories:
      expenseCategories.length > 0 ? expenseCategories : prev.expenseCategories,
    inventoryCategories:
      inventoryCategories.length > 0
        ? inventoryCategories
        : prev.inventoryCategories,
    users: (profs.data ?? []).map((r: any): AppUser => ({
      id: r.id,
      name: r.name,
      email: r.email ?? "",
      role: r.role,
      createdAt: r.created_at,
      active: r.active !== false,
      aiEnabled: r.ai_enabled !== false,
      productionOnly: r.production_only ?? undefined,
    })),
    ...(company ? { company } : {}),
  });
}

// ---------- helpers ----------

function fail(error: { message: string } | null): void {
  if (error) throw new Error(translateDbError(error.message));
}

// ---------- customers ----------

export type NewCustomer = Pick<Customer, "name" | "mobile" | "address" | "notes" | "referrerId">;

export async function addCustomer(c: NewCustomer): Promise<string> {
  const { data, error } = await supabase.from("customers").insert({
    name: c.name, mobile: c.mobile, address: c.address, notes: c.notes,
    ...(c.referrerId ? { referrer_id: c.referrerId } : {}),
  }).select("id").single();
  fail(error);
  await refreshAll();
  return (data as { id: string }).id;
}

export async function updateCustomer(id: string, c: Partial<Customer>) {
  const { error } = await supabase.from("customers").update({
    name: c.name, mobile: c.mobile, address: c.address, notes: c.notes,
    // undefined = leave it; null = no engineer/office.
    ...(c.referrerId !== undefined ? { referrer_id: c.referrerId } : {}),
  }).eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- engineers & design offices (0045) ----------

/** Set which engineer / office a customer came through (null = direct). */
export async function setCustomerReferrer(customerId: string, referrerId: string | null) {
  const { error } = await supabase.from("customers").update({ referrer_id: referrerId }).eq("id", customerId);
  fail(error);
  await refreshAll();
}

/** Numbers trimmed, empty ones and repeats dropped (the database does the same, 0070). */
const tidyPhones = (phones: string[]) => [...new Set(phones.map((p) => p.trim()).filter(Boolean))];

export async function addReferrer(r: Pick<Referrer, "name" | "kind" | "phones" | "notes">): Promise<string> {
  const { data, error } = await supabase.from("referrers").insert({
    name: r.name.trim(), kind: r.kind, phones: tidyPhones(r.phones), notes: r.notes,
  }).select("id").single();
  fail(error);
  await refreshAll();
  return (data as { id: string }).id;
}

export async function updateReferrer(id: string, r: Partial<Pick<Referrer, "name" | "kind" | "phones" | "notes" | "active">>) {
  const patch: Record<string, unknown> = {};
  if (r.name !== undefined) patch.name = r.name.trim();
  if (r.kind !== undefined) patch.kind = r.kind;
  if (r.phones !== undefined) patch.phones = tidyPhones(r.phones);
  if (r.notes !== undefined) patch.notes = r.notes;
  if (r.active !== undefined) patch.active = r.active;
  const { error } = await supabase.from("referrers").update(patch).eq("id", id);
  fail(error);
  await refreshAll();
}

export async function deleteReferrer(id: string) {
  const { error } = await supabase.from("referrers").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

/**
 * Partners delete any customer; sales only their own customer with no order or
 * quotation (any status) and no payment (0077). The database decides: when it
 * refuses, RLS deletes nothing without an error, so an empty result is a refusal.
 */
export async function deleteCustomer(id: string) {
  const { data, error } = await supabase.from("customers").delete().eq("id", id).select("id");
  fail(error);
  if (!data || data.length === 0) throw new Error(translateDbError("CUSTOMER_NOT_EMPTY"));
  await refreshAll();
}

// ---------- cash counts (0025) ----------

/**
 * Record what was physically in an account. The expected balance is taken
 * from freshly reloaded data at the moment of saving, never from a screen
 * that may have been open for an hour.
 */
export async function addCashCount(c: { accountId: string; counted: number; note: string; date: string }) {
  await refreshAll();
  const expected = accountBalances(getState()).get(c.accountId)?.balance ?? 0;
  const { data: u } = await supabase.auth.getUser();
  const { error } = await supabase.from("cash_counts").insert({
    account_id: c.accountId,
    date: c.date,
    counted: c.counted,
    system_balance: Math.round(expected * 100) / 100,
    note: c.note,
    counted_by: u?.user?.id ?? null,
  });
  fail(error);
  await refreshAll();
}

export async function deleteCashCount(id: string) {
  const { error } = await supabase.from("cash_counts").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- fixed assets (0050) ----------

export type NewFixedAsset = Pick<
  FixedAsset,
  "name" | "category" | "purchaseDate" | "cost" | "salvage" | "lifeMonths" | "funding" | "accountId" | "obligationId" | "downPayment" | "supplierId" | "notes"
>;

const assetRow = (a: NewFixedAsset) => ({
  name: a.name.trim(),
  category: a.category,
  purchase_date: a.purchaseDate,
  cost: a.cost,
  salvage: a.salvage,
  life_months: a.lifeMonths,
  funding: a.funding,
  // Only what this way of paying uses (the database checks the same).
  account_id: a.funding === "account" || (a.funding === "installment" && a.downPayment) ? a.accountId : null,
  obligation_id: a.funding === "installment" ? a.obligationId : null,
  down_payment: a.funding === "installment" ? a.downPayment : 0,
  // On credit: the database makes and keeps the supplier's bill (0052).
  supplier_id: a.funding === "supplier" ? a.supplierId : null,
  notes: a.notes,
});

export async function addFixedAsset(a: NewFixedAsset) {
  const { error } = await supabase.from("fixed_assets").insert(assetRow(a));
  fail(error);
  await refreshAll();
}

export async function updateFixedAsset(id: string, a: NewFixedAsset) {
  const { error } = await supabase.from("fixed_assets").update(assetRow(a)).eq("id", id);
  fail(error);
  await refreshAll();
}

/** Sold or scrapped: the date, what came in (0 = scrapped) and into which account. */
export async function disposeFixedAsset(id: string, d: { date: string; amount: number; accountId: string | null }) {
  const { error } = await supabase
    .from("fixed_assets")
    .update({ disposed_at: d.date, disposal_amount: d.amount, disposal_account_id: d.amount > 0 ? d.accountId : null })
    .eq("id", id);
  fail(error);
  await refreshAll();
}

export async function undoAssetDisposal(id: string) {
  const { error } = await supabase
    .from("fixed_assets")
    .update({ disposed_at: null, disposal_amount: null, disposal_account_id: null })
    .eq("id", id);
  fail(error);
  await refreshAll();
}

export async function deleteFixedAsset(id: string) {
  const { error } = await supabase.from("fixed_assets").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- closed months (0049) ----------

/** Close a finished month: the database then refuses any change dated inside it. */
export async function closeMonth(month: string) {
  const { error } = await supabase.from("closed_months").insert({ month });
  fail(error);
  await refreshAll();
}

/** Reopen a closed month (partners only). */
export async function reopenMonth(month: string) {
  const { error } = await supabase.from("closed_months").delete().eq("month", month);
  fail(error);
  await refreshAll();
}

// ---------- CRM (0021) ----------

/** Stage, lost reason and the next action. The owner, partner or accountant. */
export async function updateCustomerCrm(
  id: string,
  c: {
    stage?: CustomerStage;
    lostReason?: string;
    nextActionType?: NextActionType | null;
    nextActionDate?: string | null;
  },
) {
  const patch: Record<string, unknown> = {};
  if (c.stage !== undefined) patch.stage = c.stage;
  if (c.lostReason !== undefined) patch.lost_reason = c.lostReason;
  if (c.nextActionType !== undefined) patch.next_action_type = c.nextActionType;
  if (c.nextActionDate !== undefined) patch.next_action_date = c.nextActionDate;
  const { error } = await supabase.from("customers").update(patch).eq("id", id);
  fail(error);
  await refreshAll();
}

/** Hand a customer to someone else. Partners only — the database enforces it. */
export async function assignCustomer(id: string, userId: string | null) {
  const { error } = await supabase.from("customers").update({ assigned_to: userId }).eq("id", id);
  fail(error);
  await refreshAll();
}

/**
 * Log what happened with a customer AND set what happens next, in one go.
 * `next` = null clears the next action (nothing planned).
 */
export async function logActivity(a: {
  customerId: string;
  type: ActivityType;
  note: string;
  next: { type: NextActionType; date: string } | null;
}) {
  const { data: u } = await supabase.auth.getUser();
  const { error } = await supabase.from("customer_activities").insert({
    customer_id: a.customerId,
    type: a.type,
    note: a.note,
    created_by: u?.user?.id ?? null,
  });
  fail(error);
  const { error: e2 } = await supabase
    .from("customers")
    .update({
      next_action_type: a.next?.type ?? null,
      next_action_date: a.next?.date ?? null,
    })
    .eq("id", a.customerId);
  fail(e2);
  await refreshAll();
}

export async function deleteActivity(id: string) {
  const { error } = await supabase.from("customer_activities").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- suppliers ----------

export async function addSupplier(s: Omit<Supplier, "id" | "createdAt">): Promise<string> {
  const { data, error } = await supabase.from("suppliers").insert({
    name: s.name, phone: s.phone, address: s.address, notes: s.notes,
    kind: s.kind ?? "materials",
  }).select("id").single();
  fail(error);
  await refreshAll();
  return (data as any).id as string;
}

/**
 * What we owed a supplier on go-live day (0032). Kept as one line-less
 * "opening" purchase so it can be paid off like any invoice, without ever
 * touching stock or job cost. 0 removes it (only if nothing was paid on it).
 */
export async function setSupplierOpening(supplierId: string, amount: number, date: string) {
  const existing = getState().purchases.find((p) => p.supplierId === supplierId && p.isOpening);
  if (existing) {
    if (amount < existing.paid) throw new Error(translateDbError("OPENING_BELOW_PAID"));
    if (amount === 0) {
      const { error } = await supabase.from("purchases").delete().eq("id", existing.id);
      fail(error);
    } else {
      const { error } = await supabase.from("purchases").update({ total: amount, date }).eq("id", existing.id);
      fail(error);
    }
  } else if (amount > 0) {
    const { error } = await supabase.from("purchases").insert({
      supplier_id: supplierId, date, total: amount, notes: "", is_opening: true,
    });
    fail(error);
  }
  await refreshAll();
}

export async function updateSupplier(id: string, s: Partial<Supplier>) {
  const { error } = await supabase.from("suppliers").update({
    name: s.name, phone: s.phone, address: s.address, notes: s.notes,
    ...(s.kind ? { kind: s.kind } : {}),
  }).eq("id", id);
  fail(error);
  await refreshAll();
}

export async function deleteSupplier(id: string) {
  const { error } = await supabase.from("suppliers").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- orders ----------

export interface NewOrder {
  number?: string;
  customerId: string;
  date: string;
  expectedDate?: string | null;
  itemCount?: number;
  totalArea?: number;
  total: number;
  materialBudget?: number;
  status: OrderStatus;
  notes: string;
  /** Money users only: paid before the system went live (0032). */
  openingPaid?: number;
  /** Money users only: spent on the job before the system went live (0057). */
  openingCost?: number;
  /** An existing job's agreed payment split (0058). */
  paySplit?: [number, number, number] | null;
  /** An existing job entered already installed: when it was. */
  installedAt?: string | null;
  /** An existing job: the stages it went through and when (else one row, now). */
  history?: { status: OrderStatus; at: string }[];
  items?: { description: string; quantity: number; price: number }[];
  /** Built in the app (0034). */
  quote?: Quote | null;
}

export async function addOrder(o: NewOrder): Promise<string> {
  // No number unless one was given: the database assigns the next DOC-#### across
  // ALL orders (0019). The browser can't — sales only sees their own orders.
  const { data, error } = await supabase.from("orders").insert({
    ...(o.number ? { number: o.number } : {}),
    customer_id: o.customerId,
    date: o.date,
    expected_date: o.expectedDate ?? null,
    item_count: o.itemCount ?? null,
    total_area: o.totalArea ?? null,
    total: o.total,
    material_budget: o.materialBudget ?? 0,
    status: o.status,
    notes: o.notes,
    items: o.items ?? [],
    ...(o.quote ? { quote: o.quote } : {}),
    ...(o.openingPaid ? { opening_paid: o.openingPaid } : {}),
    ...(o.openingCost ? { opening_cost: o.openingCost } : {}),
    ...(o.paySplit ? { pay_split: o.paySplit } : {}),
    ...(o.installedAt ? { installed_at: o.installedAt } : {}),
  }).select("id").single();
  fail(error);
  const id = (data as any).id as string;
  const history = o.history?.length ? o.history.map((h) => ({ order_id: id, status: h.status, at: h.at })) : [{ order_id: id, status: o.status }];
  await supabase.from("order_status_history").insert(history);
  await refreshAll();
  return id;
}

export async function updateOrder(id: string, o: Partial<NewOrder>) {
  const patch: Record<string, unknown> = {};
  if (o.number !== undefined) patch.number = o.number;
  if (o.customerId !== undefined) patch.customer_id = o.customerId;
  if (o.date !== undefined) patch.date = o.date;
  if (o.expectedDate !== undefined) patch.expected_date = o.expectedDate;
  if (o.itemCount !== undefined) patch.item_count = o.itemCount;
  if (o.totalArea !== undefined) patch.total_area = o.totalArea;
  if (o.total !== undefined) patch.total = o.total;
  if (o.materialBudget !== undefined) patch.material_budget = o.materialBudget;
  if (o.notes !== undefined) patch.notes = o.notes;
  if (o.items !== undefined) patch.items = o.items;
  if (o.quote !== undefined) patch.quote = o.quote;
  if (o.openingPaid !== undefined) patch.opening_paid = o.openingPaid;
  if (o.openingCost !== undefined) patch.opening_cost = o.openingCost;
  if (o.paySplit !== undefined) patch.pay_split = o.paySplit;
  const { error } = await supabase.from("orders").update(patch).eq("id", id);
  fail(error);
  await refreshAll();
}

export async function setOrderStatus(id: string, status: OrderStatus) {
  return advanceOrder(id, status);
}

/**
 * Move a job to its next stage and STAMP it.
 *
 * This goes through the `advance_order_stage` function in the database, which:
 *   - takes the timestamp from the DATABASE clock (not a browser's, not typed),
 *   - records who pressed the button,
 *   - refuses a technician anything except starting and ending production.
 *
 * The technician cannot UPDATE the orders table at all (RLS forbids it), so
 * this is also the only way they can move a job — they cannot edit its price
 * on the way past.
 */
export async function advanceOrder(id: string, status: OrderStatus) {
  const { error } = await supabase.rpc("advance_order_stage", {
    p_order: id,
    p_status: status,
  });
  fail(error);
  await refreshAll();
}

/** The customer said no. The reason is required and also becomes the CRM lost reason (0030). */
export async function rejectQuotation(id: string, reason: string) {
  const { error } = await supabase.rpc("reject_quotation", { p_order: id, p_reason: reason });
  fail(error);
  await refreshAll();
}

/**
 * Window drawings of some lines (0059): only `quote.lines[i].shape` changes.
 * Sales: their customers' jobs until production starts; partners and the
 * accountant: any time. `shape: null` = back to the usual / notes drawing.
 */
export async function setLineShapes(id: string, shapes: { i: number; shape: object | null }[]) {
  const { error } = await supabase.rpc("set_line_shapes", { p_order: id, p_shapes: shapes });
  fail(error);
  await refreshAll();
}

/**
 * Confirm a job's drawings (0062): from then on only a partner changes them,
 * and the job may enter production. Whoever may change the drawings may confirm.
 */
export async function confirmDrawings(id: string) {
  const { error } = await supabase.rpc("confirm_drawings", { p_order: id });
  fail(error);
  await refreshAll();
}

/** The change log of one quotation / order (0062), oldest first. */
export async function fetchOrderLog(id: string): Promise<OrderLogEntry[]> {
  const { data, error } = await supabase.rpc("order_log", { p_order: id });
  fail(error);
  return ((data ?? []) as any[]).map((r) => ({
    id: Number(r.id),
    at: r.at,
    actor: r.actor ?? null,
    actorName: r.actor_name ?? null,
    actorRole: r.actor_role ?? null,
    action: r.action,
    oldRow: r.old_row ?? null,
    newRow: r.new_row ?? null,
  }));
}

/** Bring a rejected quotation back to life (the customer came back). */
export async function reopenQuotation(id: string) {
  const { error } = await supabase.rpc("reopen_quotation", { p_order: id });
  fail(error);
  await refreshAll();
}

export async function deleteOrder(id: string) {
  const { error } = await supabase.from("orders").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- order attachments (files live in Storage) ----------

export async function addOrderAttachment(
  orderId: string,
  file: File,
  kind: OrderAttachment["kind"],
) {
  file = await shrinkPhoto(file);
  const path = `orders/${orderId}/${Date.now()}-${safeStorageName(file.name)}`;
  const up = await supabase.storage.from("attachments").upload(path, file);
  fail(up.error);
  const { data: u } = await supabase.auth.getUser();
  const { error } = await supabase.from("order_attachments").insert({
    order_id: orderId,
    name: file.name,
    storage_path: path,
    size: file.size,
    mime_type: file.type,
    kind,
    uploaded_by: u?.user?.id ?? null,
  });
  fail(error);
  await refreshAll();
}

export async function deleteOrderAttachment(att: OrderAttachment) {
  if (att.storagePath) {
    await supabase.storage.from("attachments").remove([att.storagePath]);
  }
  const { error } = await supabase
    .from("order_attachments").delete().eq("id", att.id);
  fail(error);
  await refreshAll();
}

/** Short-lived link for a stored file (1 hour). */
export async function getAttachmentUrl(
  att: { name: string; storagePath?: string; dataUrl?: string },
  download = false,
): Promise<string> {
  if (!att.storagePath) return att.dataUrl ?? "";
  const { data, error } = await supabase.storage
    .from("attachments")
    .createSignedUrl(
      att.storagePath,
      3600,
      download ? { download: att.name } : undefined,
    );
  fail(error);
  return data!.signedUrl;
}

// ---------- PHASE 2: materials issued to a job (the real COGS) ----------

/**
 * Issue material from the warehouse to a job. Two things happen at once:
 * the cost is attached to the job (at today's price, snapshotted forever) and
 * the stock goes down. That is what makes both profit and inventory honest.
 */
export async function addOrderMaterial(m: {
  orderId: string;
  itemId: string;
  quantity: number;
  unitCost?: number;
  date: string;
  note: string;
}) {
  // One database call: checks stock under lock, records the issue and takes
  // it off the shelf together (0018). Never "old quantity − x" from here.
  const { error } = await supabase.rpc("issue_material", {
    p_order: m.orderId,
    p_item: m.itemId,
    p_quantity: m.quantity,
    p_unit_cost: m.unitCost ?? null,
    p_date: m.date,
    p_note: m.note,
  });
  fail(error);
  await refreshAll();
}

/**
 * A job's materials file, issued in one go (0071): all lines or none. A price
 * typed for an item with none becomes its price.
 */
export async function issueMaterialList(orderId: string, date: string, note: string, lines: { itemId: string; quantity: number; unitCost?: number }[]) {
  const { error } = await supabase.rpc("issue_material_list", {
    p_order: orderId,
    p_date: date,
    p_note: note,
    p_lines: lines.map((l) => ({ item_id: l.itemId, quantity: l.quantity, unit_cost: l.unitCost ?? null })),
  });
  fail(error);
  await refreshAll();
}

// ---------- the supervisor's end of production (0081) ----------

export interface PaperPhoto {
  path: string;
  name: string;
  size: number;
  mime: string;
}

/** Store a photo of the paper; it joins the job only when production ends. */
export async function uploadPaperPhoto(orderId: string, file: File): Promise<PaperPhoto> {
  const small = await shrinkPhoto(file);
  // The name on disk is ours: phone cameras give odd ones, and the database expects "used-".
  const path = `orders/${orderId}/used-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
  const up = await supabase.storage.from("attachments").upload(path, small, { contentType: small.type || "image/jpeg" });
  fail(up.error);
  return { path, name: small.name || "photo.jpg", size: small.size, mime: small.type || "image/jpeg" };
}

/** A photo taken again: the one before it goes. A failure only leaves a small file behind. */
export async function dropPaperPhotos(photos: PaperPhoto[]) {
  if (photos.length) await supabase.storage.from("attachments").remove(photos.map((p) => p.path));
}

/** Photo, quantities and the end of production in one step, or none of it. */
export async function finishProduction(orderId: string, photos: PaperPhoto[], lines: UsedLine[]) {
  const { error } = await supabase.rpc("finish_production", { p_order: orderId, p_files: photos, p_lines: lines });
  fail(error);
  await refreshAll();
}

/** The office's approval: issued to the job, off the stock, all or nothing. */
export async function approveUsedMaterials(id: string, lines: { itemId: string; quantity: number; unitCost?: number }[]) {
  const { error } = await supabase.rpc("approve_used_materials", {
    p_id: id,
    p_lines: lines.map((l) => ({ item_id: l.itemId, quantity: l.quantity, unit_cost: l.unitCost ?? null })),
  });
  fail(error);
  await refreshAll();
}

/** Issued by hand already, or nothing to issue: it stops waiting and nothing moves. */
export async function dismissUsedMaterials(id: string) {
  const { error } = await supabase.rpc("dismiss_used_materials", { p_id: id });
  fail(error);
  await refreshAll();
}

/** Undo an issue: the material goes back on the shelf. */
export async function deleteOrderMaterial(id: string) {
  const { error } = await supabase.rpc("return_material", { p_material: id });
  fail(error);
  await refreshAll();
}

// ---------- PHASE 2: purchase attachments (the breakdown file) ----------
export async function addPurchaseAttachment(purchaseId: string, file: File) {
  file = await shrinkPhoto(file);
  if (uploadProblem(file, "doc")) throw new Error(DOC_TOO_BIG);
  const path = `purchases/${purchaseId}/${Date.now()}-${safeStorageName(file.name)}`;
  const up = await supabase.storage.from("attachments").upload(path, file);
  fail(up.error);
  const { data: u } = await supabase.auth.getUser();
  const { error } = await supabase.from("purchase_attachments").insert({
    purchase_id: purchaseId,
    name: file.name,
    storage_path: path,
    size: file.size,
    mime_type: file.type,
    uploaded_by: u?.user?.id ?? null,
  });
  fail(error);
  await refreshAll();
}

export async function deletePurchaseAttachment(att: PurchaseAttachment) {
  if (att.storagePath) {
    await supabase.storage.from("attachments").remove([att.storagePath]);
  }
  const { error } = await supabase
    .from("purchase_attachments").delete().eq("id", att.id);
  fail(error);
  await refreshAll();
}

// ---------- PHASE 3: stocktake ----------

/**
 * Count the shelves and make the app agree with them.
 *
 * The counted quantity WINS — it is the physical truth. What the app believed
 * (`system_qty`) is kept beside it, so the difference is never absorbed in
 * silence: it stays visible, priced, and reportable as a real loss or gain.
 * Only items that were actually counted are touched.
 */
export async function addStocktake(s: {
  date: string;
  note: string;
  lines: { itemId: string; countedQty: number }[];
}) {
  if (s.lines.length === 0) throw new Error("Nothing was counted");
  // The system quantity is read by the database at the moment of saving,
  // under lock — not from what this browser loaded earlier (0018).
  const { data, error } = await supabase.rpc("apply_stocktake", {
    p_date: s.date,
    p_note: s.note,
    p_lines: s.lines.map((l) => ({ item_id: l.itemId, counted_qty: l.countedQty })),
  });
  fail(error);
  await refreshAll();
  return data as string;
}

// ---------- payments (money in) ----------

export type NewPayment = Pick<Payment, "orderId" | "amount" | "date" | "note" | "accountId">;

/** A partner/accountant records money that really arrived: confirmed. */
export async function addPayment(p: NewPayment): Promise<string> {
  const { data, error } = await supabase.from("payments").insert({
    order_id: p.orderId, amount: p.amount, date: p.date, note: p.note,
    account_id: p.accountId ?? null,
    ...pendingIfTwoStage(),
  }).select("id").single();
  fail(error);
  await refreshAll();
  return data!.id as string;
}

/**
 * Sales records a payment the customer says they made. It lands as PENDING,
 * with no account, and counts nowhere until a partner/accountant confirms it.
 * The database refuses anything else from a sales user (0017).
 */
export async function requestPayment(p: Omit<NewPayment, "accountId">): Promise<string> {
  const { data, error } = await supabase.from("payments").insert({
    order_id: p.orderId, amount: p.amount, date: p.date, note: p.note,
    status: "pending", account_id: null,
  }).select("id").single();
  fail(error);
  await refreshAll();
  return data!.id as string;
}

/** Confirm (with the account it landed in) or reject (with a reason). */
export async function reviewPayment(
  id: string,
  decision: { approve: true; accountId: string } | { approve: false; reason: string },
) {
  const { error } = await supabase.rpc("review_payment", {
    p_payment: id,
    p_approve: decision.approve,
    p_account: decision.approve ? decision.accountId : null,
    p_reason: decision.approve ? "" : decision.reason,
  });
  fail(error);
  await refreshAll();
}

/**
 * An engineer / design office pays for several of its customers at once.
 * Each part lands on its own order (so each customer's statement stays
 * right), marked as paid by the office, all in one transaction (0063).
 */
export async function addReferrerPayment(p: {
  referrerId: string;
  date: string;
  accountId: string | null;
  note: string;
  splits: { orderId: string; amount: number }[];
}): Promise<number> {
  const { data, error } = await supabase.rpc("add_referrer_payment", {
    p_referrer: p.referrerId,
    p_date: p.date,
    p_account: p.accountId,
    p_note: p.note,
    p_splits: p.splits.filter((x) => x.amount > 0).map((x) => ({ order_id: x.orderId, amount: x.amount })),
    ...(getState().twoStage ? { p_pending: true } : {}),
  });
  fail(error);
  await refreshAll();
  return Number(data ?? 0);
}

export async function deletePayment(id: string) {
  await removePaymentFiles(getState().paymentAttachments.filter((a) => a.paymentId === id));
  const { error } = await supabase.from("payments").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- advances (0072) ----------

/** Money a customer paid before there is a job. It sits on the customer until applied. */
export async function addCustomerAdvance(p: { customerId: string; amount: number; date: string; note: string; accountId: string | null }): Promise<string> {
  const { data, error } = await supabase.from("payments").insert({
    customer_id: p.customerId, order_id: null, amount: p.amount, date: p.date, note: p.note,
    account_id: p.accountId ?? null,
    ...pendingIfTwoStage(),
  }).select("id").single();
  fail(error);
  await refreshAll();
  return data!.id as string;
}

/**
 * Apply a customer's advances to one of his jobs. No money moves. One insert,
 * so it's all or nothing; the parts come from spreadOverAdvances (oldest first).
 */
export async function applyCustomerAdvance(a: { orderId: string; date: string; note?: string; parts: { paymentId: string; amount: number }[] }) {
  const { error } = await supabase.from("payment_allocations").insert(
    a.parts.map((p) => ({ payment_id: p.paymentId, order_id: a.orderId, amount: p.amount, date: a.date, note: a.note ?? "" })),
  );
  fail(error);
  await refreshAll();
}

export async function removeCustomerAllocation(id: string) {
  const { error } = await supabase.from("payment_allocations").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

/** Money we paid a supplier before his invoice. */
export async function addSupplierAdvance(p: { supplierId: string; amount: number; date: string; note: string; accountId: string | null }): Promise<string> {
  const { data, error } = await supabase.from("supplier_payments").insert({
    supplier_id: p.supplierId, purchase_id: null, amount: p.amount, date: p.date, note: p.note,
    account_id: p.accountId ?? null,
    ...pendingIfTwoStage(),
  }).select("id").single();
  fail(error);
  await refreshAll();
  return data!.id as string;
}

export async function applySupplierAdvance(a: { purchaseId: string; date: string; note?: string; parts: { paymentId: string; amount: number }[] }) {
  const { error } = await supabase.from("supplier_payment_allocations").insert(
    a.parts.map((p) => ({ payment_id: p.paymentId, purchase_id: a.purchaseId, amount: p.amount, date: a.date, note: a.note ?? "" })),
  );
  fail(error);
  await refreshAll();
}

export async function removeSupplierAllocation(id: string) {
  const { error } = await supabase.from("supplier_payment_allocations").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- inventory ----------

export async function addInventoryItem(i: Omit<InventoryItem, "id">) {
  const { error } = await supabase.from("inventory_items").insert({
    name: i.name, category: i.category, quantity: i.quantity,
    purchase_price: i.purchasePrice, min_stock: i.minStock,
    item_code: i.itemCode?.trim() || null, brand: i.brand ?? null,
    length: i.length ?? null, width: i.width ?? null, profile: i.profile ?? "", unit: i.unit ?? "",
    per_job: !!i.perJob,
  });
  fail(error);
  await refreshAll();
}

/** Insert many inventory items in a single request (used by Excel bulk import). */
export async function addInventoryItemsBulk(items: Omit<InventoryItem, "id">[]) {
  if (items.length === 0) return;
  const rows = items.map((i) => ({
    name: i.name,
    category: i.category,
    quantity: i.quantity,
    purchase_price: i.purchasePrice,
    min_stock: i.minStock,
    item_code: i.itemCode?.trim() || null,
    brand: i.brand ?? null,
    length: i.length ?? null,
    width: i.width ?? null,
    profile: i.profile ?? "",
    unit: i.unit ?? "",
  }));
  const { error } = await supabase.from("inventory_items").insert(rows);
  fail(error);
  await refreshAll();
}

export async function updateInventoryItem(id: string, i: Partial<InventoryItem>) {
  const patch: Record<string, unknown> = {};
  if (i.name !== undefined) patch.name = i.name;
  if (i.category !== undefined) patch.category = i.category;
  if (i.quantity !== undefined) patch.quantity = i.quantity;
  if (i.purchasePrice !== undefined) patch.purchase_price = i.purchasePrice;
  if (i.minStock !== undefined) patch.min_stock = i.minStock;
  if (i.itemCode !== undefined) patch.item_code = i.itemCode?.trim() || null;
  if (i.profile !== undefined) patch.profile = i.profile;
  if (i.unit !== undefined) patch.unit = i.unit;
  if (i.brand !== undefined) patch.brand = i.brand || null;
  if (i.length !== undefined) patch.length = i.length;
  if (i.width !== undefined) patch.width = i.width;
  if (i.perJob !== undefined) patch.per_job = i.perJob;
  const { error } = await supabase.from("inventory_items").update(patch).eq("id", id);
  fail(error);
  await refreshAll();
}

/** A price list's profile was renamed: its stock items follow (0042). */
export async function renameStockProfile(from: string, to: string) {
  if (!from || from === to) return;
  const { error } = await supabase.from("inventory_items").update({ profile: to }).eq("profile", from);
  fail(error);
  await refreshAll();
}

export async function deleteInventoryItem(id: string) {
  const { error } = await supabase.from("inventory_items").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- purchases (stock in) ----------

export interface NewPurchase {
  supplierId: string;
  date: string;
  total: number;
  notes: string;
  /** The supplier's invoice number (0044). */
  invoiceNo?: string;
  /** On the whole invoice (0047). */
  discount?: number;
  vat?: number;
  /** Stock lines carry itemId; job lines carry orderId + description. */
  items: PurchaseItem[];
}

export async function addPurchase(p: NewPurchase): Promise<string> {
  // Purchase, its lines, discount/VAT and the stock increase happen in ONE transaction (0018, 0047).
  const { data, error } = await supabase.rpc("add_purchase", {
    p_supplier: p.supplierId,
    p_date: p.date,
    p_total: p.total,
    p_notes: p.notes,
    p_items: p.items.map((it) => ({
      item_id: it.orderId || it.jobNote || it.expenseCategory ? null : it.itemId,
      order_id: it.orderId ?? null,
      ref_item_id: it.orderId ? (it.refItemId ?? null) : null,
      description: it.description ?? "",
      job_note: it.orderId ? "" : (it.jobNote ?? "").trim(),
      expense_category: it.orderId || it.jobNote?.trim() ? "" : (it.expenseCategory ?? "").trim(),
      quantity: it.quantity,
      price: it.price,
    })),
    p_extra: {
      invoice_no: (p.invoiceNo ?? "").trim(),
      discount: p.discount ?? 0,
      vat: p.vat ?? 0,
      ...(getState().twoStage ? { pending: true } : {}),
    },
  });
  fail(error);
  await refreshAll();
  return data as string;
}

/** The lines of an invoice as add_purchase / update_pending_purchase take them. */
const purchaseItemsJson = (items: PurchaseItem[]) =>
  items.map((it) => ({
    item_id: it.orderId || it.jobNote || it.expenseCategory ? null : it.itemId,
    order_id: it.orderId ?? null,
    ref_item_id: it.orderId ? (it.refItemId ?? null) : null,
    description: it.description ?? "",
    job_note: it.orderId ? "" : (it.jobNote ?? "").trim(),
    expense_category: it.orderId || it.jobNote?.trim() ? "" : (it.expenseCategory ?? "").trim(),
    quantity: it.quantity,
    price: it.price,
  }));

// ---------- two stages (0075) ----------

/** New money and invoices wait for approval once the database has two stages. */
function pendingIfTwoStage(): { status?: "pending" } {
  return getState().twoStage ? { status: "pending" } : {};
}

/** A pending invoice written again (nothing had posted). */
export async function updatePendingPurchase(id: string, p: NewPurchase) {
  const { error } = await supabase.rpc("update_pending_purchase", {
    p_purchase: id,
    p_supplier: p.supplierId,
    p_date: p.date,
    p_total: p.total,
    p_notes: p.notes,
    p_items: purchaseItemsJson(p.items),
    p_extra: { invoice_no: (p.invoiceNo ?? "").trim(), discount: p.discount ?? 0, vat: p.vat ?? 0 },
  });
  fail(error);
  await refreshAll();
}

/** Approve an invoice: its goods enter stock at its price, advances apply. */
export async function approvePurchase(id: string) {
  const { error } = await supabase.rpc("approve_purchase", { p_purchase: id });
  fail(error);
  await refreshAll();
}

/** Partners: take an approval back; stock and applied advances come back. */
export async function unapprovePurchase(id: string) {
  const { error } = await supabase.rpc("unapprove_purchase", { p_purchase: id });
  fail(error);
  await refreshAll();
}

/** Approve a supplier payment (and the other parts of the same voucher). */
export async function approveSupplierPayment(id: string) {
  const { error } = await supabase.rpc("approve_supplier_payment", { p_payment: id });
  fail(error);
  await refreshAll();
}

export async function unapproveSupplierPayment(id: string) {
  const { error } = await supabase.rpc("unapprove_supplier_payment", { p_payment: id });
  fail(error);
  await refreshAll();
}

/** Approve a collection: it enters the account it was recorded in, and gets its receipt number. */
export async function approvePayment(id: string, accountId: string) {
  await reviewPayment(id, { approve: true, accountId });
}

export async function unapprovePayment(id: string) {
  const { error } = await supabase.rpc("unapprove_payment", { p_payment: id });
  fail(error);
  await refreshAll();
}

/** A pending supplier payment changed before approval. One part only. */
export async function updatePendingSupplierPayment(id: string, p: { amount: number; date: string; note: string; accountId: string | null }) {
  const { error } = await supabase
    .from("supplier_payments")
    .update({ amount: p.amount, date: p.date, note: p.note, account_id: p.accountId })
    .eq("id", id)
    .eq("status", "pending");
  fail(error);
  await refreshAll();
}

/** A pending collection changed before approval. */
export async function updatePendingPayment(id: string, p: { amount: number; date: string; note: string; accountId: string | null }) {
  const { error } = await supabase
    .from("payments")
    .update({ amount: p.amount, date: p.date, note: p.note, account_id: p.accountId })
    .eq("id", id)
    .eq("status", "pending");
  fail(error);
  await refreshAll();
}

/** A waiting cost line ("احمد — الشروق") now has its order: move it onto that job. */
export async function linkPurchaseLine(lineId: string, orderId: string) {
  const { error } = await supabase.rpc("link_purchase_line", { p_line: lineId, p_order: orderId });
  fail(error);
  await refreshAll();
}

export async function deletePurchase(id: string) {
  // Takes the goods back off the shelf, atomically. If some were already
  // issued to jobs the database refuses (PURCHASE_STOCK_USED) instead of
  // clamping at zero — a stocktake is the honest way to correct that.
  const { error } = await supabase.rpc("delete_purchase", { p_purchase: id });
  fail(error);
  await refreshAll();
}

export async function addSupplierPayment(p: Omit<SupplierPayment, "id">, opts: { refresh?: boolean } = {}): Promise<string> {
  const { data, error } = await supabase.from("supplier_payments").insert({
    purchase_id: p.purchaseId, amount: p.amount, date: p.date, note: p.note,
    account_id: p.accountId ?? null,
    ...(p.batchId ? { batch_id: p.batchId } : {}),
    ...pendingIfTwoStage(),
  }).select("id").single();
  fail(error);
  if (opts.refresh !== false) await refreshAll();
  return data!.id as string;
}

export async function deleteSupplierPayment(id: string) {
  await removePaymentFiles(getState().paymentAttachments.filter((a) => a.supplierPaymentId === id));
  const { error } = await supabase.from("supplier_payments").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- proof files on payments (0073) ----------

/** Thrown when a PDF/Excel is over 2 MB; the screens show their own message for it. */
export const DOC_TOO_BIG = "DOC_TOO_BIG";

export type PaymentFileTarget = { paymentId: string } | { supplierPaymentId: string };

/** Attach an InstaPay screenshot or slip to a payment. Photos are shrunk first. */
export async function addPaymentAttachment(target: PaymentFileTarget, file: File, opts: { refresh?: boolean } = {}) {
  file = await shrinkPhoto(file);
  if (uploadProblem(file, "doc")) throw new Error(DOC_TOO_BIG);
  const folder = "paymentId" in target ? `payments/${target.paymentId}` : `supplier-payments/${target.supplierPaymentId}`;
  const path = `${folder}/${Date.now()}-${safeStorageName(file.name)}`;
  const up = await supabase.storage.from("attachments").upload(path, file);
  fail(up.error);
  const { error } = await supabase.from("payment_attachments").insert({
    payment_id: "paymentId" in target ? target.paymentId : null,
    supplier_payment_id: "supplierPaymentId" in target ? target.supplierPaymentId : null,
    name: file.name,
    storage_path: path,
    size: file.size,
    mime_type: file.type,
  });
  if (error) {
    // Don't leave a file nobody can see.
    await supabase.storage.from("attachments").remove([path]);
    fail(error);
  }
  if (opts.refresh !== false) await refreshAll();
}

export async function deletePaymentAttachment(att: PaymentAttachment) {
  const { error } = await supabase.from("payment_attachments").delete().eq("id", att.id);
  fail(error);
  await removePaymentFiles([att]);
  await refreshAll();
}

/** The stored files go with their payment, so they stop taking space. */
async function removePaymentFiles(atts: PaymentAttachment[]) {
  const paths = atts.map((a) => a.storagePath).filter(Boolean);
  if (paths.length) await supabase.storage.from("attachments").remove(paths);
}

// ---------- expenses ----------

export async function addExpense(e: Omit<Expense, "id">): Promise<string> {
  const { data, error } = await supabase.from("expenses").insert({
    date: e.date, category: e.category, amount: e.amount, description: e.description,
    account_id: e.accountId ?? null,
    order_id: e.orderId ?? null,
    ...(e.obligationId ? { obligation_id: e.obligationId, obligation_month: e.obligationMonth ?? null } : {}),
  }).select("id").single();
  fail(error);
  await refreshAll();
  return data!.id as string;
}

export async function deleteExpense(id: string) {
  const { error } = await supabase.from("expenses").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- other income (0056) ----------

/** `was` = the kind before an edit: leaving "made for others" clears its metres. */
const otherIncomeRow = (x: Omit<OtherIncome, "id" | "voucherNo">, was?: OtherIncomeKind) => ({
  date: x.date,
  kind: x.kind,
  amount: x.amount,
  tons: x.tons ?? null,
  price_per_ton: x.pricePerTon ?? null,
  account_id: x.accountId,
  note: x.note.trim(),
  // Sent only when they matter, so scrap still saves on a database without 0078.
  ...(x.kind === "for_others" || was === "for_others"
    ? { area_m2: x.area ?? null, window_count: x.windows ?? null, made_on: x.madeOn ?? null }
    : {}),
});

export async function addOtherIncome(x: Omit<OtherIncome, "id" | "voucherNo">): Promise<string> {
  const { data, error } = await supabase.from("other_income").insert(otherIncomeRow(x)).select("id").single();
  fail(error);
  await refreshAll();
  return data!.id as string;
}

export async function updateOtherIncome(id: string, x: Omit<OtherIncome, "id" | "voucherNo">) {
  const was = getState().otherIncome.find((o) => o.id === id)?.kind;
  const { error } = await supabase.from("other_income").update(otherIncomeRow(x, was)).eq("id", id);
  fail(error);
  await refreshAll();
}

export async function deleteOtherIncome(id: string) {
  const { error } = await supabase.from("other_income").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- employees & payroll ----------

export async function addEmployee(e: Omit<Employee, "id">) {
  const { error } = await supabase.from("employees").insert({
    name: e.name, role: e.role, base_salary: e.baseSalary,
    attendance_id: e.attendanceId ?? null, active: e.active,
    works_in_production: !!e.worksInProduction,
  });
  fail(error);
  await refreshAll();
}

export async function updateEmployee(id: string, e: Partial<Employee>) {
  const patch: Record<string, unknown> = {};
  if (e.name !== undefined) patch.name = e.name;
  if (e.role !== undefined) patch.role = e.role;
  if (e.baseSalary !== undefined) patch.base_salary = e.baseSalary;
  if ("attendanceId" in e) patch.attendance_id = e.attendanceId ?? null;
  if (e.active !== undefined) patch.active = e.active;
  if (e.worksInProduction !== undefined) patch.works_in_production = e.worksInProduction;
  const { error } = await supabase.from("employees").update(patch).eq("id", id);
  fail(error);
  await refreshAll();
}

/** Take someone off the payroll without erasing what they were paid. */
export async function setEmployeeActive(id: string, active: boolean) {
  return updateEmployee(id, { active });
}

/**
 * Deleting an employee who has ever been paid is refused by the database
 * (payroll_entries points at them). That is correct — but a raw Postgres
 * foreign-key error helps nobody, so translate it into the actual advice.
 */
export async function deleteEmployee(id: string) {
  const { error } = await supabase.from("employees").delete().eq("id", id);
  if (error) {
    if ((error as any).code === "23503") {
      throw new Error("EMPLOYEE_HAS_PAYROLL");
    }
    throw new Error(error.message);
  }
  await refreshAll();
}

/** The fingerprint breakdown of a payroll row (0039), when it has one. */
function breakdownRow(p: Partial<PayrollEntry>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (p.fromAttendance !== undefined) out.from_attendance = p.fromAttendance;
  if (p.daysPresent !== undefined) out.days_present = p.daysPresent;
  if (p.otMin !== undefined) out.ot_min = p.otMin;
  if (p.otAmount !== undefined) out.ot_amount = p.otAmount;
  if (p.lateMin !== undefined) out.late_min = p.lateMin;
  if (p.lateAmount !== undefined) out.late_amount = p.lateAmount;
  if (p.otherDeduction !== undefined) out.other_deduction = p.otherDeduction;
  return out;
}

export async function addPayrollEntry(p: Omit<PayrollEntry, "id">, opts: { refresh?: boolean } = {}): Promise<string> {
  const { data, error } = await supabase.from("payroll_entries").insert({
    employee_id: p.employeeId, month: p.month, salary: p.salary,
    bonus: p.bonus, deduction: p.deduction, paid_at: p.paidAt ?? null,
    account_id: p.accountId ?? null, advance_deduction: p.advanceDeduction ?? 0,
    ...breakdownRow(p),
  }).select("id").single();
  fail(error);
  if (opts.refresh !== false) await refreshAll();
  return data!.id as string;
}

export async function updatePayrollEntry(id: string, p: Partial<PayrollEntry>, opts: { refresh?: boolean } = {}) {
  const patch: Record<string, unknown> = { ...breakdownRow(p) };
  if (p.salary !== undefined) patch.salary = p.salary;
  if (p.bonus !== undefined) patch.bonus = p.bonus;
  if (p.deduction !== undefined) patch.deduction = p.deduction;
  if (p.advanceDeduction !== undefined) patch.advance_deduction = p.advanceDeduction;
  if ("paidAt" in p) patch.paid_at = p.paidAt ?? null;
  if ("accountId" in p) patch.account_id = p.accountId ?? null;
  const { error } = await supabase.from("payroll_entries").update(patch).eq("id", id);
  fail(error);
  if (opts.refresh !== false) await refreshAll();
}

/**
 * One employee's fingerprint days for a month, as saved from the sheet:
 * the month's old days are replaced (0039).
 */
export async function saveAttendanceDays(employeeId: string, month: string, days: Omit<AttendanceDay, "id" | "employeeId" | "month">[]) {
  const del = await supabase.from("attendance_days").delete().eq("employee_id", employeeId).eq("month", month);
  fail(del.error);
  if (!days.length) return;
  const { error } = await supabase.from("attendance_days").insert(
    days.map((d) => ({
      employee_id: employeeId,
      month,
      date: d.date,
      day_type: d.dayType,
      in_min: d.inMin,
      out_min: d.outMin,
      late_min: d.lateMin,
      ot_min: d.otMin,
      status: d.status,
    })),
  );
  fail(error);
}

export async function deletePayrollEntry(id: string) {
  const { error } = await supabase.from("payroll_entries").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- employee advances (0033) ----------

export type NewAdvance = Omit<EmployeeAdvance, "id" | "advanceNo" | "createdBy">;

const advanceRow = (a: NewAdvance) => ({
  date: a.date,
  employee_id: a.employeeId,
  amount: a.amount,
  reason: a.reason,
  repay_method: a.repayMethod,
  installment: a.repayMethod === "salary" ? a.installment : null,
  start_month: a.repayMethod === "salary" ? a.startMonth : null,
  account_id: a.isOpening ? null : a.accountId,
  is_opening: a.isOpening,
});

/** Returns the new advance's id so the form can be printed straight away. */
export async function addAdvance(a: NewAdvance): Promise<string> {
  const { data, error } = await supabase
    .from("employee_advances")
    .insert(advanceRow(a))
    .select("id")
    .single();
  fail(error);
  await refreshAll();
  return data!.id as string;
}

export async function updateAdvance(id: string, a: NewAdvance) {
  const { error } = await supabase.from("employee_advances").update(advanceRow(a)).eq("id", id);
  fail(error);
  await refreshAll();
}

/** Partners only (RLS). Refused while cash repayments exist (FK). */
export async function deleteAdvance(id: string) {
  const { error } = await supabase.from("employee_advances").delete().eq("id", id);
  if (error?.code === "23503") throw new Error("ADVANCE_HAS_REPAYMENTS");
  fail(error);
  await refreshAll();
}

export async function addAdvanceRepayment(r: Omit<AdvanceRepayment, "id">) {
  const { error } = await supabase.from("advance_repayments").insert({
    advance_id: r.advanceId,
    date: r.date,
    amount: r.amount,
    account_id: r.accountId,
    note: r.note,
  });
  fail(error);
  await refreshAll();
}

export async function deleteAdvanceRepayment(id: string) {
  const { error } = await supabase.from("advance_repayments").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- settings & categories ----------

export async function updateCompany(c: Partial<CompanyInfo>) {
  const patch: Record<string, unknown> = {};
  if (c.name !== undefined) patch.name = c.name;
  if (c.phone !== undefined) patch.phone = c.phone;
  if (c.address !== undefined) patch.address = c.address;
  if (c.currency !== undefined) patch.currency = c.currency;
  if (c.quoteConfig !== undefined) patch.quote_config = c.quoteConfig;
  const { error } = await supabase
    .from("company_settings").update(patch).eq("id", 1);
  fail(error);
  await refreshAll();
}

export async function addCategory(kind: "expense" | "inventory", name: string) {
  const { error } = await supabase.from("categories").insert({ kind, name });
  fail(error);
  await refreshAll();
}

export async function deleteCategory(kind: "expense" | "inventory", name: string) {
  const { error } = await supabase
    .from("categories").delete().eq("kind", kind).eq("name", name);
  fail(error);
  await refreshAll();
}

// ---------- users & roles (partners only) ----------

/**
 * Creating a login needs the service-role key, which must never live in the
 * browser — so this calls the `admin-users` edge function, which re-checks that
 * the caller really is a partner before doing anything.
 */
export async function createUser(u: {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  /** The supervisor: a technician who only runs production (0081). */
  productionOnly?: boolean;
}) {
  const { productionOnly, ...login } = u;
  const id = await adminUsers({ action: "create", ...login });
  if (!productionOnly) return;
  if (!id) throw new Error("User created without an id");
  await updateUserRole(id, u.role, true);
}

/**
 * Call the admin-users edge function (partner only). supabase-js hides the
 * function's real message on non-2xx; it lives on error.context (the raw
 * Response), so read it and show the actual reason.
 */
async function adminUsers(body: Record<string, unknown>): Promise<string | undefined> {
  const { data, error } = await supabase.functions.invoke("admin-users", { body });
  if (error) {
    // supabase-js hides the function's real message on non-2xx; it lives on
    // error.context (the raw Response). Read it so the user sees the actual
    // reason (e.g. an invalid email or password rejected by Supabase Auth).
    let detail = (data as any)?.error as string | undefined;
    const ctx = (error as any)?.context;
    if (!detail && ctx && typeof ctx.json === "function") {
      try {
        const body = await ctx.json();
        detail = body?.error;
      } catch {
        try {
          detail = await ctx.text();
        } catch {
          /* ignore */
        }
      }
    }
    throw new Error(translateDbError(detail || error.message));
  }
  if ((data as any)?.error) throw new Error(translateDbError((data as any).error));
  await refreshAll();
  return (data as any)?.id as string | undefined;
}

/** Only a partner can change a role — enforced in the DB by the
 *  guard_profile_update trigger (0016); anyone else's update raises. */
export async function updateUserRole(id: string, role: UserRole, productionOnly?: boolean) {
  // production_only is sent only where the database has it (0081): undefined = leave the column out.
  const { error } = await supabase
    .from("profiles")
    .update({ role, ...(productionOnly === undefined ? {} : { production_only: productionOnly }) })
    .eq("id", id);
  fail(error);
  await refreshAll();
}

/** Partner only: switch Art Bot on/off for a user (guard_profile_update, 0036). */
export async function setUserAi(id: string, on: boolean) {
  const { error } = await supabase.from("profiles").update({ ai_enabled: on }).eq("id", id);
  fail(error);
  await refreshAll();
}

export async function updateUserName(id: string, name: string) {
  const { error } = await supabase.from("profiles").update({ name }).eq("id", id);
  fail(error);
  await refreshAll();
}

export async function deleteUser(id: string) {
  await adminUsers({ action: "delete", id });
}

/** Partner sets a new password for another user (forgotten password). */
export async function resetUserPassword(id: string, password: string) {
  await adminUsers({ action: "set_password", id, password });
}

/** Partner deactivates / reactivates a login (0031). */
export async function setUserActive(id: string, active: boolean) {
  await adminUsers({ action: "set_active", id, active });
}

/**
 * Anyone changes their own password. The current one is checked first by
 * signing in with it, so a borrowed open session can't take the account over.
 */
export async function changeOwnPassword(current: string, next: string) {
  const { data: u } = await supabase.auth.getUser();
  const email = u.user?.email;
  if (!email) throw new Error("Not signed in");
  const { error: signErr } = await supabase.auth.signInWithPassword({ email, password: current });
  if (signErr) throw new Error(translateDbError("WRONG_PASSWORD"));
  const { error } = await supabase.auth.updateUser({ password: next });
  if (error) throw new Error(error.message);
}

// ---------- PHASE 1: accounts, transfers, partner capital ----------

export async function addAccount(a: Omit<Account, "id">) {
  const { error } = await supabase.from("accounts").insert({
    name: a.name,
    kind: a.kind,
    holder: a.holder,
    opening_balance: a.openingBalance,
    opening_date: a.openingDate,
    active: a.active,
    notes: a.notes,
  });
  fail(error);
  await refreshAll();
}

export async function updateAccount(id: string, a: Partial<Account>) {
  const patch: Record<string, unknown> = {};
  if (a.name !== undefined) patch.name = a.name;
  if (a.kind !== undefined) patch.kind = a.kind;
  if (a.holder !== undefined) patch.holder = a.holder;
  if (a.openingBalance !== undefined) patch.opening_balance = a.openingBalance;
  if (a.openingDate !== undefined) patch.opening_date = a.openingDate;
  if (a.active !== undefined) patch.active = a.active;
  if (a.notes !== undefined) patch.notes = a.notes;
  const { error } = await supabase.from("accounts").update(patch).eq("id", id);
  fail(error);
  await refreshAll();
}

export async function deleteAccount(id: string) {
  const { error } = await supabase.from("accounts").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

export async function addTransfer(t: Omit<AccountTransfer, "id">): Promise<string> {
  const { data: u } = await supabase.auth.getUser();
  const { data, error } = await supabase.from("account_transfers").insert({
    from_account_id: t.fromAccountId,
    to_account_id: t.toAccountId,
    amount: t.amount,
    fee: t.fee,
    date: t.date,
    note: t.note,
    created_by: u?.user?.id ?? null,
  }).select("id").single();
  fail(error);
  await refreshAll();
  return data!.id as string;
}

export async function deleteTransfer(id: string) {
  const { error } = await supabase.from("account_transfers").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

export async function addCapitalMovement(c: Omit<CapitalMovement, "id">): Promise<string> {
  const { data: u } = await supabase.auth.getUser();
  const { data, error } = await supabase.from("capital_movements").insert({
    account_id: c.accountId,
    partner_name: c.partnerName,
    direction: c.direction,
    amount: c.amount,
    date: c.date,
    note: c.note,
    created_by: u?.user?.id ?? null,
  }).select("id").single();
  fail(error);
  await refreshAll();
  return data!.id as string;
}

/** The profit split (0079): one row, saved whole. The database lets only partners do it. */
export async function savePartnerSetup(x: PartnerSetup) {
  const { data: u } = await supabase.auth.getUser();
  const { error } = await supabase.from("partner_setup").upsert({
    id: 1,
    start_month: x.startMonth,
    partners: x.partners,
    updated_at: new Date().toISOString(),
    updated_by: u?.user?.id ?? null,
  });
  fail(error);
  await refreshAll();
}

/** A quarter's target (0080), saved whole. The database lets only partners do it. */
export async function saveSalesTarget(x: SalesTarget) {
  const { data: u } = await supabase.auth.getUser();
  const { error } = await supabase.from("sales_targets").upsert({
    quarter: x.quarter,
    profit: x.profit,
    margin: x.margin,
    with_running: x.withRunning,
    people: x.people,
    updated_at: new Date().toISOString(),
    updated_by: u?.user?.id ?? null,
  });
  fail(error);
  await refreshAll();
}

export async function deleteCapitalMovement(id: string) {
  const { error } = await supabase.from("capital_movements").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

/**
 * Money movements recorded before Phase 1 have no account. This tags every one
 * of them at once, so the treasury adds up instead of quietly leaking.
 */
export async function assignUnassignedTo(accountId: string) {
  const tables = ["payments", "supplier_payments", "expenses", "payroll_entries"];
  for (const table of tables) {
    const { error } = await supabase
      .from(table)
      .update({ account_id: accountId })
      .is("account_id", null);
    fail(error);
  }
  await refreshAll();
}

// ---------- fixed obligations (0037) ----------

const obligationRow = (o: Omit<FixedObligation, "id">) => ({
  name: o.name.trim(),
  kind: o.kind,
  amount: o.amount,
  due_day: o.dueDay,
  start_month: o.startMonth,
  end_month: o.endMonth || null,
  category: o.category,
  account_id: o.accountId ?? null,
  active: o.active,
  notes: o.notes,
});

export async function addObligation(o: Omit<FixedObligation, "id">): Promise<string> {
  const { data, error } = await supabase.from("fixed_obligations").insert(obligationRow(o)).select("id").single();
  fail(error);
  await refreshAll();
  return data!.id as string;
}

export async function updateObligation(id: string, o: Omit<FixedObligation, "id">) {
  const { error } = await supabase.from("fixed_obligations").update(obligationRow(o)).eq("id", id);
  fail(error);
  await refreshAll();
}

export async function deleteObligation(id: string) {
  const { error } = await supabase.from("fixed_obligations").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

// ---------- material reservations (0037) ----------

/** Sets what a job needs of an item and reserves what is free; returns what was reserved. */
export async function reserveMaterial(orderId: string, itemId: string, requested: number, note = ""): Promise<number> {
  const { data, error } = await supabase.rpc("reserve_material", {
    p_order: orderId, p_item: itemId, p_requested: requested, p_note: note,
  });
  fail(error);
  return Number(data ?? 0);
}

/**
 * Saves a job's materials file as its list (0065) and reserves each matched
 * line's quantity from free stock; what is short shows in the shortages list.
 * Lines the job's previous list had and this one hasn't lose their reservation.
 */
export async function saveMaterialList(orderId: string, list: MaterialList, previous: MaterialList | null | undefined) {
  const { error } = await supabase.from("orders").update({ material_list: list }).eq("id", orderId);
  fail(error);
  const now = new Set(list.lines.map((l) => l.itemId).filter(Boolean));
  const dropped = new Set((previous?.lines ?? []).map((l) => l.itemId).filter((id): id is string => !!id && !now.has(id)));
  if (dropped.size) {
    const { error: e2 } = await supabase
      .from("material_reservations").delete().eq("order_id", orderId).in("item_id", [...dropped]);
    fail(e2);
  }
  // One item can appear on two lines (two sections); reserve their sum.
  const need = new Map<string, number>();
  for (const l of list.lines) if (l.itemId) need.set(l.itemId, (need.get(l.itemId) ?? 0) + l.qty);
  for (const [itemId, qty] of need) await reserveMaterial(orderId, itemId, qty, list.fileName);
  await refreshAll();
}

/** Takes the materials file's list off a job (its reservations stay until released). */
export async function clearMaterialList(orderId: string) {
  const { error } = await supabase.from("orders").update({ material_list: null }).eq("id", orderId);
  fail(error);
  await refreshAll();
}

/** A partner reopens confirmed drawings for editing (0068): the confirmation is cancelled and logged. */
export async function reopenDrawings(orderId: string) {
  const { error } = await supabase.rpc("reopen_drawings", { p_order: orderId });
  fail(error);
  await refreshAll();
}

// ---------- the customer approves the drawings (0067) ----------

/** A new approval link for the job (older open links stop). Returns the token. */
export async function createDrawingShare(orderId: string): Promise<string> {
  const { data, error } = await supabase.rpc("create_drawing_share", { p_order: orderId });
  fail(error);
  await refreshAll();
  return data as string;
}

/**
 * Re-read one job's approval links (0067): the customer answers on their own
 * phone, so this screen would not know until the next full load. Returns true
 * when an answer arrived (the caller then reloads, as the drawings may now be confirmed).
 */
export async function refreshDrawingShares(orderId: string): Promise<boolean> {
  const { data, error } = await supabase.from("drawing_shares").select("*").eq("order_id", orderId);
  if (error) return false;
  const fresh = (data ?? []).map(mapDrawingShare);
  const prev = getState().drawingShares;
  const answered = fresh.some((f) => f.status !== "open" && prev.find((p) => p.id === f.id)?.status === "open");
  const merged = [...prev.filter((x) => x.orderId !== orderId), ...fresh].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  replaceState({ drawingShares: merged });
  if (answered) await refreshAll();
  return answered;
}

/**
 * Re-read every approval link this user can see (0067), for the lists and the
 * sidebar count. An answer that arrived since reloads the data.
 */
export async function refreshAllDrawingShares(): Promise<void> {
  const { data, error } = await supabase.from("drawing_shares").select("*");
  if (error) return;
  const fresh = (data ?? []).map(mapDrawingShare).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const prev = getState().drawingShares;
  const changed =
    fresh.length !== prev.length || fresh.some((f) => prev.find((p) => p.id === f.id)?.status !== f.status);
  if (!changed) return;
  const answered = fresh.some((f) => f.status !== "open" && prev.find((p) => p.id === f.id)?.status === "open");
  replaceState({ drawingShares: fresh });
  if (answered) await refreshAll();
}

/** What the customer's page shows (no sign-in needed). */
export async function getDrawingShare(token: string): Promise<PublicDrawingShare> {
  const { data, error } = await supabase.rpc("get_drawing_share", { p_token: token });
  if (error) throw new Error(error.message);
  return data as PublicDrawingShare;
}

/** The customer's answer: approve, or ask for a change. Never throws for a wrong answer: read `ok`/`error`. */
export async function respondDrawingShare(
  token: string,
  last4: string,
  action: "approve" | "changes",
  name: string,
  note: string,
): Promise<{ ok: boolean; status?: string; error?: string; attemptsLeft?: number }> {
  const { data, error } = await supabase.rpc("respond_drawing_share", {
    p_token: token,
    p_last4: last4,
    p_action: action,
    p_name: name,
    p_note: note,
    p_user_agent: typeof navigator !== "undefined" ? navigator.userAgent : "",
  });
  if (error) throw new Error(error.message);
  return data as { ok: boolean; status?: string; error?: string; attemptsLeft?: number };
}

export interface PublicDrawingShare {
  status: "open" | "approved" | "changes" | "revoked" | "locked" | "expired" | "stale" | "not_found";
  company: string;
  number: string;
  customer: string;
  expiresAt: string;
  respondedAt: string | null;
  customerName: string | null;
  attemptsLeft: number;
  lines: QuoteLine[];
}

/** A partner closes an installed job (0066): its cost figures are frozen in the snapshot. */
export async function closeJob(orderId: string, snapshot: JobCloseSnapshot, userId: string | null) {
  const { error } = await supabase
    .from("orders")
    .update({ closed_at: new Date().toISOString(), closed_by: userId, close_snapshot: snapshot })
    .eq("id", orderId);
  fail(error);
  await refreshAll();
}

/** A partner reopens a closed job (0066): cost can be added again until it is closed anew. */
export async function reopenJob(orderId: string) {
  const { error } = await supabase.from("orders").update({ closed_at: null, closed_by: null, close_snapshot: null }).eq("id", orderId);
  fail(error);
  await refreshAll();
}

/** Issues everything reserved for a job to it (stock out, cost on the job). */
export async function issueReserved(orderId: string, date: string): Promise<number> {
  const { data, error } = await supabase.rpc("issue_reserved", { p_order: orderId, p_date: date });
  fail(error);
  await refreshAll();
  return Number(data ?? 0);
}

export async function releaseReservation(id: string) {
  const { error } = await supabase.from("material_reservations").delete().eq("id", id);
  fail(error);
  await refreshAll();
}

/** A new stock item, returning its id (the money assistant adds one from an invoice line). */
export async function addInventoryItemReturning(i: Omit<InventoryItem, "id">): Promise<string> {
  const { data, error } = await supabase
    .from("inventory_items")
    .insert({
      name: i.name, category: i.category, quantity: i.quantity,
      purchase_price: i.purchasePrice, min_stock: i.minStock,
      item_code: i.itemCode?.trim() || null, brand: i.brand ?? null,
      length: i.length ?? null, width: i.width ?? null, profile: i.profile ?? "", unit: i.unit ?? "",
    })
    .select("id")
    .single();
  fail(error);
  return data!.id as string;
}

/** The custody (عهدة) account of a person, created the first time (0037). */
export async function custodyAccountFor(person: string): Promise<string> {
  const name = person.trim();
  const found = getState().accounts.find((a) => a.kind === "custody" && a.holder.trim() === name);
  if (found) {
    if (!found.active) await updateAccount(found.id, { active: true });
    return found.id;
  }
  const { data, error } = await supabase
    .from("accounts")
    .insert({
      name: `عهدة ${name}`, kind: "custody", holder: name, opening_balance: 0,
      opening_date: todayISO(), active: true, notes: "",
    })
    .select("id")
    .single();
  fail(error);
  await refreshAll();
  return data!.id as string;
}

/**
 * Everything that happened to one payment, for its read-only view.
 * `base` comes from the rows any money user may read (who recorded it, who
 * confirmed it, its deductions, its files). `audit` (partners only, audit_log)
 * adds edits and removals. No new table or function: what each role already reads.
 */
export type PaymentLogRaw = {
  row: { created_at: string | null; created_by: string | null; reviewed_at?: string | null; reviewed_by?: string | null; status?: string } | null;
  allocations: { id: string; target: string; amount: number; date: string; created_at: string | null; created_by: string | null }[];
  files: { id: string; name: string; uploaded_at: string | null; uploaded_by: string | null }[];
  audit: { id: number; at: string; actor: string | null; table_name: string; row_id: string | null; action: string; old_row: Record<string, unknown> | null; new_row: Record<string, unknown> | null }[];
};

export async function fetchPaymentLog(kind: "in" | "out", id: string, withAudit: boolean): Promise<PaymentLogRaw> {
  const table = kind === "in" ? "payments" : "supplier_payments";
  const allocTable = kind === "in" ? "payment_allocations" : "supplier_payment_allocations";
  const targetCol = kind === "in" ? "order_id" : "purchase_id";
  const fileCol = kind === "in" ? "payment_id" : "supplier_payment_id";
  const [row, allocs, files, audit] = await Promise.all([
    supabase
      .from(table)
      .select(kind === "in" ? "created_at, created_by, reviewed_at, reviewed_by, status" : "created_at, created_by")
      .eq("id", id)
      .maybeSingle(),
    supabase.from(allocTable).select(`id, ${targetCol}, amount, date, created_at, created_by`).eq("payment_id", id),
    supabase.from("payment_attachments").select("id, name, uploaded_at, uploaded_by").eq(fileCol, id),
    withAudit
      ? supabase
          .from("audit_log")
          .select("id, at, actor, table_name, row_id, action, old_row, new_row")
          .in("table_name", [table, allocTable, "payment_attachments"])
          .or(
            [
              `row_id.eq.${id}`,
              `new_row->>payment_id.eq.${id}`,
              `old_row->>payment_id.eq.${id}`,
              `new_row->>supplier_payment_id.eq.${id}`,
              `old_row->>supplier_payment_id.eq.${id}`,
            ].join(","),
          )
          .order("at")
          .limit(500)
      : Promise.resolve({ data: [], error: null }),
  ]);
  fail(row.error);
  fail(allocs.error);
  fail(files.error);
  // The full log is extra: if it can't be read, the rest still shows.
  return {
    row: (row.data as any) ?? null,
    allocations: ((allocs.data ?? []) as any[]).map((r) => ({
      id: r.id,
      target: r[targetCol],
      amount: Number(r.amount),
      date: r.date,
      created_at: r.created_at ?? null,
      created_by: r.created_by ?? null,
    })),
    files: (files.data ?? []) as any[],
    audit: audit.error ? [] : ((audit.data ?? []) as any[]),
  };
}
