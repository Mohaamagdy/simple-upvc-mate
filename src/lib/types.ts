import type { WindowShape } from "./window-shape";

export type OrderStatus =
  | "quotation"
  /** A quotation the customer turned down (0030). Kept, with its reason. */
  | "rejected"
  | "approved"
  | "in_production"
  | "ready_for_installation"
  | "installing"
  | "completed"
  | "cancelled";

export interface Customer {
  id: string;
  name: string;
  mobile: string;
  address: string;
  notes: string;
  createdAt: string;
  /** Customer number from 3000 up, assigned by the DB, never changes (0027). */
  customerNo?: number;
  // ---- CRM (0021). Optional only because the technician's view lacks them.
  /** The one person responsible for this customer. Only a partner changes it. */
  assignedTo?: string | null;
  stage?: CustomerStage;
  lostReason?: string;
  nextActionType?: NextActionType | null;
  nextActionDate?: string | null;
  /** The engineer / design office this customer came through (0045). */
  referrerId?: string | null;
  /** When the customer reached its current stage (0022). */
  stageChangedAt?: string | null;
}

export type CustomerStage = "lead" | "inspection" | "quoted" | "negotiating" | "won" | "lost";
export type NextActionType = "call" | "visit" | "inspection" | "whatsapp" | "quote_sent" | "measure";
export type ActivityType = NextActionType | "note";

export interface CustomerActivity {
  id: string;
  customerId: string;
  type: ActivityType;
  note: string;
  at: string;
  createdBy: string | null;
}

/** An engineer or design office who brings us customers (0045). No commission. */
export interface Referrer {
  id: string;
  name: string;
  kind: "engineer" | "office";
  /** The first of phones (kept for older readers). */
  phone: string;
  /** Every number of the engineer / office (0070); the first is the main one. */
  phones: string[];
  notes: string;
  active: boolean;
  createdAt: string;
}

/** materials: goods (stock / job materials). service: transport, installers… (0046). */
export type SupplierKind = "materials" | "service";

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  address: string;
  notes: string;
  /** Missing = materials. */
  kind?: SupplierKind;
  createdAt: string;
}

export interface OrderItem {
  description: string;
  quantity: number;
  price: number;
}

/** One window/door on a quotation built in the app (0034). */
export interface QuoteLine {
  poz: number;
  location: string;
  profile: string;
  type: string;
  /** Millimetres. */
  width: number;
  height: number;
  count: number;
  /** "panel" = a solid panel instead of glass: priced from the profile colour, no glass colour or georgian. */
  glass: "single" | "double" | "panel";
  glassColor: string;
  profileColor: string;
  /** Double glass only. */
  georgian: boolean;
  /**
   * Georgian «شكل خاص»: a decor piece (a rose, a star: its name is in the
   * line's notes) on every crossing of the bars. The bars stay in the price per
   * m²; the pieces are a separate item. Missing = ordinary Georgian.
   */
  georgianDecor?: boolean;
  /** Decor pieces in one window (× count): the crossings in its drawing, or typed. */
  decorCount?: number;
  /** decorCount was typed: it stays when the size or the panes change. */
  decorTyped?: boolean;
  /** Price per decor piece from the list at the time of quoting. */
  decorPrice?: number;
  mesh: MeshType;
  /** دوران. Missing = none. */
  turn?: TurnType;
  /** دوران price per window from the list at the time of quoting (× count). */
  turnPrice?: number;
  /** No price list: turnPrice was read from a message, kept until the دوران is changed. */
  turnTyped?: boolean;
  /** The price list this line was priced from. */
  priceListId: string;
  /** Lines with the same group share profile, colour and price list (mix mode). */
  group: number;
  /** Price per m² from the price list at the time of quoting. */
  listPrice: number;
  /** Price per m² actually offered. */
  price: number;
  /**
   * Price per m² of a mesh billed apart (MeshExtra: plissé, blackout) from the
   * list at the time of quoting: a separate item under the windows, not in
   * `price`. Missing = a line priced before that (its plissé is inside `price`).
   */
  plisseM2Price?: number;
  /** Priced as مفصلي قلاب when priced (the type is ticked as tilt-and-turn); missing on lines priced before that. */
  tiltTurn?: boolean;
  /**
   * Tilt-and-turn extra per m² from the list at the time of quoting: billed
   * as a separate item under the windows, not in `price`. Missing = a line
   * priced before that (its extra is inside `price`).
   */
  tiltTurnM2Price?: number;
  /** A pricier handle, billed as a separate item. Missing = a normal handle. */
  handle?: HandleType;
  /** Handles per window (× count); default 1. */
  handleCount?: number;
  /** Price per handle from the list at the time of quoting. */
  handlePrice?: number;
  /** m² per window typed by hand (sash-in-sash lines on a quotation without a price list); missing = width × height. */
  areaOverride?: number;
  /**
   * Sash-in-sash lines: the billed m² is multiplied by this (QuoteConfig.sashAreaFactor
   * when the line was priced). Missing or 1 = no factor, as on lines priced before it.
   */
  areaFactor?: number;
  /** m² per window rounded to 3 decimals, × count (lines saved from Dec 22 2026). */
  area3dp?: boolean;
  /** m² rounded to 2 decimals (lines saved Dec 2026, before area3dp); missing = 3 decimals on the total, as older quotations were priced. */
  area2dp?: boolean;
  /** Free text for this line (e.g. "فتحة شفاط يمين"); printed under the place. */
  notes?: string;
  /** How the window looks, for the drawing sheet (0059). Priced only through the Georgian decor's pieces. */
  shape?: WindowShape;
  /** Only on a quotation with options: which window this is, the same in every option. */
  key?: string;
}

/**
 * Another option of the same job (another profile, colour or glass), kept
 * inside the quotation beside its main option (see quote-options.ts). Its lines
 * hold only what is the option's own; sizes, counts, types, places and
 * drawings are the main option's.
 */
export interface QuoteOption {
  id: string;
  profile: string;
  profileColor: string;
  priceListId: string;
  manual?: boolean;
  discount?: number;
  discountType?: "amount" | "pct";
  extraItems?: QuoteExtraItem[];
  lines: Partial<QuoteLine>[];
}

export interface Quote {
  lines: QuoteLine[];
  /** Header choices: a name, or MIX ("*") when the lines differ and are grouped. */
  profile: string;
  profileColor: string;
  /** The price list of the whole quotation when the profile is not mixed. */
  priceListId: string;
  /** No price list: every price per m² is typed by hand (no minimum). */
  manual?: boolean;
  /** Taken off the lines before transport: an amount, or a % of the lines. */
  discount?: number;
  /** Default "pct". */
  discountType?: "amount" | "pct";
  /** Transport, added to the lines (installation is in the price per m²). */
  transport: number;
  validUntil: string;
  /** Payment split in %: advance, before installation, after installation. */
  split: [number, number, number];
  /**
   * Separate items under the windows that no window carries (a priced sheet's
   * row «عدد 5 أكرة جامبو»): kind, quantity and unit price.
   */
  extraItems?: QuoteExtraItem[];
  /** The main option's id, once there are others (missing = the only one). */
  optionId?: string;
  /** The job's other options. Everything outside this list is the main option. */
  options?: QuoteOption[];
}

/** A separate item not tied to a window: pieces for handles, m² for plissé / blackout / مفصلي قلاب. */
export interface QuoteExtraItem {
  kind: MeshExtra | "tiltTurn" | "jumbo" | "superJumbo";
  qty: number;
  unitPrice: number;
  /**
   * Blackout sold on its own, by size (mm, for each piece): `qty` is its billed
   * m². In the editor it is a line with no window type (see isLoose in quote.ts);
   * the rest is what that line needs when it is opened again.
   */
  width?: number;
  height?: number;
  count?: number;
  location?: string;
  notes?: string;
  profile?: string;
  profileColor?: string;
  priceListId?: string;
  group?: number;
  /** Only on a quotation with options: the same in every option (as QuoteLine.key). */
  key?: string;
}

export interface PricedOption {
  name: string;
  price: number;
}

/**
 * A profile colour: `price` per m², `sash` per m² for a sash inside a sash,
 * `panel` extra per m² for a panel instead of glass (0 = not priced).
 */
export interface ProfileOption extends PricedOption {
  sash: number;
  panel: number;
}

/** دوران on a window: none, fixed or moving; priced per window, not per m². */
export type TurnType = "none" | "fixed" | "moving";

/** A glass colour: `price` = extra per m² as single glass, `double` = as double glass. */
export interface GlassOption extends PricedOption {
  double: number;
}

/** Mesh billed as a separate item per m² under the windows: "plisse" = plissé with one handle (older quotes: plissé), "plisse2" = two handles, "plisseBlackout" = plissé and blackout together at one price. */
export type MeshExtra = "plisse" | "plisse2" | "plisseBlackout" | "blackout";
/** Mesh on a window: fixed and sliding are in the price per m², the rest cost extra. */
export type MeshType = "none" | "fixed" | "sliding" | MeshExtra;

/** Handle on a window: normal (in the price per m²), jumbo or super jumbo (a separate item, per piece). */
export type HandleType = "none" | "jumbo" | "superJumbo";

/** One price list, for one profile; a profile may have several, one the default. */
export interface PriceList {
  id: string;
  name: string;
  profile: string;
  isDefault: boolean;
  /** Base price per m² by profile colour (and per m² as a sash inside a sash). */
  profileColors: ProfileOption[];
  /** Extra per m² by glass colour: `price` for single glass, `double` for double. */
  glassColors: GlassOption[];
  georgianPrice: number;
  /** Georgian decor («شكل خاص»), per piece (0 = not priced). */
  georgianDecorPrice: number;
  /** Tilt-and-turn, per m² on top of the colour's price, the same for every colour (0 = not priced). */
  tiltTurnPrice: number;
  /** Extra per m² for plissé mesh. */
  /** Plissé, one handle, per m² on top. */
  plissePrice: number;
  /** Plissé, two handles, per m² on top. */
  plisse2Price: number;
  /** Plissé and blackout together (one item, one price), per m² on top. */
  plisseBlackoutPrice: number;
  /** Blackout, per m²: on a window or sold on its own. */
  blackoutPrice: number;
  /** أوكرة جامبو / سوبر جامبو, per piece (0 = not priced). */
  jumboPrice: number;
  superJumboPrice: number;
  /** دوران, per window: fixed / moving. */
  turnFixedPrice: number;
  turnMovingPrice: number;
}

/** Quotation price lists and texts (company_settings.quote_config). */
export interface QuoteConfig {
  priceLists: PriceList[];
  types: string[];
  /** Most a sales user may take off the list price per m², in %. */
  maxDiscountPct: number;
  validityDays: number;
  defaultSplit: [number, number, number];
  terms: string;
  notes: string;
  /**
   * What a window type gets when the customer does not say (Art Bot): e.g.
   * قلاب → single frosted glass, fixed mesh. "" / missing = no rule.
   */
  typeDefaults: Record<string, TypeDefaults>;
  /** New quotations start with no price list (prices typed by hand). */
  manualByDefault?: boolean;
  /** Width and height are typed in metres in the quotation (1.80); stored in mm as always. */
  sizesInMetres?: boolean;
  /**
   * Manufacturing clearance in mm taken off every item's width and height in
   * the drawings file only (the window is cut smaller to go in easily). The
   * quotation and the saved sizes keep the opening size. Missing = 5, 0 = off.
   */
  drawClearanceMm?: number;
  /**
   * ضلفة داخل ضلفة: priced at the colour's normal price with the m² multiplied
   * by this (1.5), with or without a price list; the colour's own sash-in-sash
   * price is then not used. Missing / 0 = off. Saved lines keep the factor they
   * were priced with (QuoteLine.areaFactor).
   */
  sashAreaFactor?: number;
  /** A small logo per profile name (data URL) for the drawing sheet (0059). */
  profileLogos?: Record<string, string>;
}

/** Defaults for one window type (see QuoteConfig.typeDefaults). */
export interface TypeDefaults {
  glass?: "single" | "double" | "";
  glassColor?: string;
  mesh?: MeshType | "";
  /** Priced at the colour's ضلفة داخل ضلفة price (see isSashType). */
  sashInSash?: boolean;
  /** Priced at the colour's price plus the list's مفصلي قلاب extra (see isTiltTurnType). */
  tiltTurn?: boolean;
  turn?: TurnType | "";
}

export interface OrderAttachment {
  id: string;
  name: string;
  /** Data URL keeps V1 documents available in the browser's local storage. */
  dataUrl: string;
  /** Path inside the shared 'attachments' storage bucket (V2). */
  storagePath?: string;
  size: number;
  type: string;
  /** quotation: a quotation uploaded as a file; materials / cutting: job files (0060); drawing: old rows; used_materials: the photo of the supervisor's paper (0081). */
  kind: "quotation" | "drawing" | "materials" | "cutting" | "glass" | "used_materials";
  uploadedAt: string;
}

export interface Order {
  id: string;
  number: string;
  customerId: string;
  date: string;
  /** Promised delivery/installation date (Phase 4). Drives delayed & urgent. */
  expectedDate?: string | null;
  items: OrderItem[];
  /** Job summary fields for the quotation/drawing workflow. */
  itemCount?: number;
  totalArea?: number;
  total: number;
  paid: number;
  /** Expected material cost, taken from the quotation breakdown (Phase 2). */
  materialBudget?: number;
  status: OrderStatus;
  notes: string;
  createdAt: string;
  statusHistory: { status: OrderStatus; at: string }[];
  /** Why the customer turned the quotation down (only when status = rejected). */
  rejectionReason?: string;
  /** Paid before the system went live (0032). Included in `paid`; never in the treasury. */
  openingPaid?: number;
  /** Spent on the job before the system went live (0057), typed by hand: job cost, never the treasury. */
  openingCost?: number;
  /** Agreed payment split of a job entered without a quotation (0058); a quotation keeps its own. */
  paySplit?: [number, number, number] | null;
  attachments?: OrderAttachment[];
  /** Built in the app (0034); null/undefined = an Excel-file quotation. */
  quote?: Quote | null;
  /** Stamped by the shop floor and the accountant — never typed by hand. */
  productionStartedAt?: string | null;
  productionEndedAt?: string | null;
  installationStartedAt?: string | null;
  installedAt?: string | null;
  /** Drawings confirmed (0062): after this only a partner changes them; production needs it. */
  drawingsConfirmedAt?: string | null;
  drawingsConfirmedBy?: string | null;
  /** Who confirmed them (0067): staff by hand, or the customer through the approval link. */
  drawingsConfirmedVia?: "staff" | "customer" | null;
  drawingsCustomerName?: string | null;
  /** The customer's approval trace, kept on the job once its links are deleted (0069). */
  drawingsApproval?: DrawingsApprovalTrace | null;
  /** The materials file read (0065): what the job needs, priced at warehouse prices for the expected cost. */
  materialList?: MaterialList | null;
  /** Closed by a partner (0066): its cost is frozen, only labor follows its month's payroll. */
  closedAt?: string | null;
  closedBy?: string | null;
  closeSnapshot?: JobCloseSnapshot | null;
}

/** The figures frozen when a job is closed (0066). Labor is not here: it stays live until its month's payroll is in. */
export interface JobCloseSnapshot {
  revenue: number;
  paid: number;
  spent: number;
  materialsCost: number;
  directPurchasesCost: number;
  serviceCost: number;
  expensesCost: number;
  openingCost: number;
  expectedTotal: number;
  expectedMaterials: number;
  expectedGlass: number;
  expectedFromFile: boolean;
  /** Running cost per m² without the technicians' wages, at closing (null: unknown). */
  overheadRate: number | null;
  overhead: number;
  /** True when overhead included the wages (no technicians marked, or a typed rate). */
  overheadHasWages: boolean;
  area: number;
  laborAtClose: number | null;
  laborFinalAtClose: boolean;
}

export interface DrawingsApprovalTrace {
  name: string | null;
  at: string | null;
  userAgent: string | null;
  ip: string | null;
  staffUser: string | null;
}

/** A link sent to the customer to approve the drawings (0067). The token itself is not kept in the app's state. */
export interface DrawingShare {
  id: string;
  orderId: string;
  createdBy: string | null;
  createdAt: string;
  expiresAt: string;
  status: "open" | "approved" | "changes" | "revoked" | "locked";
  attempts: number;
  respondedAt: string | null;
  customerName: string | null;
  changeNote: string | null;
  userAgent: string | null;
  ip: string | null;
  /** Answered from a browser signed in to the app: that staff member. */
  staffUser: string | null;
}

/** One line of a job's materials file (Bill Of Materials from the cutting program). */
export interface MaterialListLine {
  section: "accessories" | "gaskets" | "profiles" | "reinforcement";
  /** The program's code without "EMA-" (4274, AC.2221). */
  code: string;
  name: string;
  /** As printed: WHITE, OFF WHITE, MF, BLACK… */
  color: string;
  /** Pieces, metres or bars, by section. */
  qty: number;
  unit: string;
  /** Bar length (profiles / steel); 0 otherwise. */
  lengthMm: number;
  /** The warehouse item it was matched to; null = not in the warehouse. */
  itemId: string | null;
}

export interface MaterialList {
  fileName: string;
  readAt: string;
  lines: MaterialListLine[];
}

/** One item the supervisor confirmed when production ended (0081). */
export interface UsedLine {
  name: string;
  code: string;
  color: string;
  section: MaterialListLine["section"] | "";
  lengthMm: number;
  unit: string;
  /** Zero = not used. */
  qty: number;
  /** The materials file's quantity; null when the item is not in the file. */
  plan: number | null;
  itemId: string | null;
  source: "file" | "paper" | "added";
}

/** A job's confirmed materials: nothing leaves the stock until the office approves them. */
export interface UsedMaterials {
  id: string;
  orderId: string;
  status: "pending" | "approved" | "dismissed";
  lines: UsedLine[];
  confirmedAt: string;
  confirmedBy: string | null;
  settledAt: string | null;
  settledBy: string | null;
}

/** What the production page knows of a job beyond the order itself: no prices (floor_jobs, 0081). */
export interface FloorJob {
  id: string;
  /** False: the drawings still wait to be confirmed, so it can't start. */
  drawingsReady: boolean;
  extras: { kind: string; qty?: number; width?: number; height?: number; count?: number; location?: string; notes?: string }[];
  plan: MaterialListLine[];
}

/** A warehouse item by name, no price and no balance (floor_stock). */
export interface FloorItem {
  id: string;
  name: string;
  code: string;
  unit: string;
}

/** One change to a quotation / order, from its audit trail (0062 order_log). */
export interface OrderLogEntry {
  id: number;
  at: string;
  actor: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: "insert" | "update" | "delete";
  oldRow: Record<string, unknown> | null;
  newRow: Record<string, unknown> | null;
}

/**
 * Materials actually issued to a job. This — not the purchase invoice — is the
 * real cost of that job, and it is what leaves the warehouse.
 */
export interface OrderMaterial {
  id: string;
  orderId: string;
  itemId: string;
  quantity: number;
  /** Cost snapshot at the moment of issue; later price changes don't rewrite it. */
  unitCost: number;
  date: string;
  note: string;
}

/** A physical count of the shelves. The count wins; the difference is logged. */
export interface StocktakeLine {
  id: string;
  itemId: string;
  /** What the app believed at the moment of counting. */
  systemQty: number;
  /** What was actually there. */
  countedQty: number;
  unitCost: number;
  /** The item's first count (0071): its opening stock, neither a gain nor a loss. */
  firstCount?: boolean;
}

export interface Stocktake {
  id: string;
  date: string;
  note: string;
  lines: StocktakeLine[];
}

export interface Payment {
  id: string;
  /** Null for an advance (0072): money a customer paid before there was a job. */
  orderId: string | null;
  /** Set only on an advance: whose money it is. */
  customerId?: string | null;
  amount: number;
  date: string;
  note: string;
  /** Which money pot received it (Phase 1). Null for pre-Phase-1 rows. */
  accountId?: string | null;
  /** pending = recorded by sales, awaiting a partner/accountant.
   *  Only confirmed payments count anywhere (treasury, paid, reports). */
  status: PaymentStatus;
  createdBy?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  rejectionReason?: string;
  /** Sequential receipt number, assigned by the DB once confirmed (0026). */
  receiptNo?: number | null;
  /** The engineer / design office that paid this for its customer (0063). */
  paidByReferrer?: string | null;
  /** When it was recorded (its `date` is the day the money came). */
  createdAt?: string;
}

export type PaymentStatus = "pending" | "confirmed" | "rejected";

/** A place money sits: cash in hand, a mobile wallet, a bank account. */
/** custody = عهدة: money a person holds to spend for the business (0037). */
export type AccountKind = "cash" | "wallet" | "bank" | "other" | "custody";

export interface Account {
  id: string;
  name: string;
  kind: AccountKind;
  holder: string;
  openingBalance: number;
  openingDate: string;
  active: boolean;
  notes: string;
}

/** Money moved from one account to another (fee leaves the source account). */
export interface AccountTransfer {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  fee: number;
  date: string;
  note: string;
  /** Custody receipt number, only for transfers to/from a custody account (0039). */
  voucherNo?: number | null;
}

/** Partner money in ('in') or partner drawings out ('out') — never an expense. */
export interface CapitalMovement {
  id: string;
  accountId: string;
  partnerName: string;
  direction: "in" | "out";
  amount: number;
  date: string;
  note: string;
}

/** One partner in the profit split (0079). */
export interface PartnerShare {
  id: string;
  name: string;
  /** Percent of the profit: the partners' add up to 100. */
  share: number;
  /** On the first day of the start month: + owed to him, − he owes. */
  opening: number;
  /** Other ways his name was typed on old movements; the movements stay as they are. */
  aliases: string[];
}

/** Partners only: the database gives it to nobody else (0079). */
export interface PartnerSetup {
  /** YYYY-MM: profit and drawings count from its first day. */
  startMonth: string;
  partners: PartnerShare[];
}

/** The quarter's target (0080). Partners only: the database gives it to nobody else. */
export interface SalesTarget {
  /** A calendar quarter, 2027-Q1. */
  quarter: string;
  profit: number;
  /** Percent of a sale left after its materials, as typed; null = not typed. */
  margin: number | null;
  /** The day-to-day expenses, at their average, are covered too. */
  withRunning: boolean;
  /** What each salesperson should sell: { id: AppUser.id }. */
  people: { id: string; amount: number }[];
}

export interface InventoryItem {
  id: string;
  name: string;
  category: string;
  quantity: number;
  purchasePrice: number;
  minStock: number;
  /** Optional manual item/SKU code. */
  itemCode?: string;
  /** Optional brand / manufacturer name. */
  brand?: string;
  /** Optional length in millimetres (mm). */
  length?: number;
  /** Optional width in millimetres (mm). */
  width?: number;
  /** Profile system (a price list's profile, e.g. Emapen); "" = general (0042). */
  profile?: string;
  /** What the quantity counts: عود, قطعة, كيلو…; for عود, `length` is the bar length (0043). */
  unit?: string;
  /** Ordered per job (glass types): no balance, never stocked or reserved (0064). */
  perJob?: boolean;
  /** Counted at least once (0071). Not counted: issued below zero, priced at the last bill. */
  counted?: boolean;
}

/**
 * One line of a supplier invoice. Either for STOCK (itemId; raises the warehouse
 * quantity) or for a JOB (orderId + description; never enters stock, its cost
 * lands on that job). One invoice can mix both and serve several jobs (0023).
 */
export interface PurchaseItem {
  /** The line's own id (set once saved). */
  id?: string;
  itemId: string | null;
  orderId?: string | null;
  description?: string;
  /** A job not in the system yet, as free text ("احمد — الشروق"): job cost waiting to be linked (0046). */
  jobNote?: string;
  /** Overhead: the expense category this line is charged to (0046). */
  expenseCategory?: string;
  /** On a job line: which per-job item (glass type) it is; its price follows the last bill (0064). */
  refItemId?: string | null;
  quantity: number;
  price: number;
}

/** The detailed breakdown of a purchase lives in an attached Excel/PDF file. */
export interface PurchaseAttachment {
  id: string;
  name: string;
  storagePath?: string;
  size: number;
  type: string;
  uploadedAt: string;
}

/** Proof of a payment (an InstaPay screenshot, a slip), on a customer or supplier payment (0073). */
export interface PaymentAttachment {
  id: string;
  paymentId: string | null;
  supplierPaymentId: string | null;
  name: string;
  storagePath: string;
  size: number;
  type: string;
  uploadedAt: string;
}

export interface Purchase {
  /** What we owed this supplier on go-live day (0032): a payable, never stock or cost. */
  isOpening?: boolean;
  id: string;
  supplierId: string;
  date: string;
  /** Optional — only the materials tracked in the warehouse are itemised. */
  items: PurchaseItem[];
  total: number;
  paid: number;
  notes: string;
  /** The supplier's own invoice number (0044), "" when unknown. */
  invoiceNo?: string;
  /** Discount on the whole invoice and VAT (14% on a tax invoice), 0047. Lines keep printed prices. */
  discount?: number;
  vat?: number;
  createdAt: string;
  attachments?: PurchaseAttachment[];
  /** pending = recorded, waiting for approval (0075); posts nothing until approved. */
  status?: "pending" | "approved";
  approvedBy?: string | null;
  approvedAt?: string | null;
}

export interface SupplierPayment {
  id: string;
  /** Null for an advance (0072): money we paid a supplier before his invoice. */
  purchaseId: string | null;
  /** Set only on an advance: which supplier has it. */
  supplierId?: string | null;
  amount: number;
  date: string;
  note: string;
  accountId?: string | null;
  /** Supplier voucher number (0039); the parts of one payment share it. */
  voucherNo?: number | null;
  /** Groups the parts of one payment spread over several invoices. */
  batchId?: string | null;
  /** pending = recorded, waiting for approval (0075); counts nowhere until confirmed. */
  status?: "pending" | "confirmed";
  createdBy?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
}

/** Part of a customer's advance applied to one of his jobs (0072). Moves no money. */
export interface PaymentAllocation {
  id: string;
  paymentId: string;
  orderId: string;
  amount: number;
  date: string;
  note: string;
}

/** Part of an advance to a supplier applied to one of his invoices (0072). */
export interface SupplierPaymentAllocation {
  id: string;
  paymentId: string;
  purchaseId: string;
  amount: number;
  date: string;
  note: string;
}

/**
 * Someone counted the money in an account (0025). The counted amount wins;
 * `systemBalance` is what the app expected, so the difference stays visible.
 */
export interface CashCount {
  id: string;
  accountId: string;
  date: string;
  counted: number;
  systemBalance: number;
  note: string;
  countedBy: string | null;
  createdAt: string;
}

export interface Expense {
  id: string;
  date: string;
  category: string;
  amount: number;
  description: string;
  accountId?: string | null;
  /** Charged to this job (transport, installation…): a job cost, not overhead. */
  orderId?: string | null;
  /** Pays this fixed obligation for this month (YYYY-MM), 0037. */
  obligationId?: string | null;
  obligationMonth?: string | null;
  /** Expense voucher number (إذن صرف), set by the database (0039). */
  voucherNo?: number | null;
}

/**
 * Other income (0056): money in that is not a sale — scrap sold by the ton,
 * windows made for someone else with no installation (0078), or other.
 */
export type OtherIncomeKind = "scrap" | "for_others" | "other";
export interface OtherIncome {
  id: string;
  date: string;
  kind: OtherIncomeKind;
  amount: number;
  /** Scrap: tons sold and the price per ton (optional). */
  tons?: number | null;
  pricePerTon?: number | null;
  /**
   * Made for others (0078): m², windows and the day they were finished, which
   * decides the productivity month. All three or none (a later instalment).
   */
  area?: number | null;
  windows?: number | null;
  madeOn?: string | null;
  accountId: string;
  note: string;
  /** Receipt number, set by the database. */
  voucherNo?: number | null;
}

export type ObligationKind = "rent" | "installment" | "subscription" | "other";

/** A cost due every month: rent, an asset installment, a subscription (0037). Salaries are not listed: they come from the employees. */
export interface FixedObligation {
  id: string;
  name: string;
  kind: ObligationKind;
  amount: number;
  /** Day of the month it is due (1–31; a short month uses its last day). */
  dueDay: number;
  startMonth: string;
  /** Last month due (installments); null = open-ended. */
  endMonth: string | null;
  category: string;
  accountId: string | null;
  active: boolean;
  notes: string;
}

/** Stock set aside for one job (0037). requested − reserved is still short. */
export interface MaterialReservation {
  id: string;
  orderId: string;
  itemId: string;
  requested: number;
  reserved: number;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface Employee {
  id: string;
  name: string;
  role: string;
  baseSalary: number;
  /** Fingerprint device AC-No, used to map monthly attendance imports. */
  attendanceId?: string | null;
  /** People leave rather than get erased — their salary history must survive. */
  active: boolean;
  /** Makes or installs the windows (0066): their payroll is spread over jobs by m² produced. */
  worksInProduction?: boolean;
}

export interface PayrollEntry {
  id: string;
  employeeId: string;
  month: string; // YYYY-MM
  salary: number;
  bonus: number;
  deduction: number;
  /** Set when the salary actually leaves an account. */
  paidAt?: string;
  accountId?: string | null;
  /** Installment taken from this salary toward the employee's advances (0033). */
  advanceDeduction: number;
  /** Salary receipt number, set once paid (0039). */
  voucherNo?: number | null;
  /** The breakdown behind bonus/deduction when saved from the fingerprint sheet (0039). */
  fromAttendance?: boolean;
  daysPresent?: number | null;
  otMin?: number;
  otAmount?: number;
  lateMin?: number;
  lateAmount?: number;
  otherDeduction?: number;
}

/** One day of the fingerprint sheet as the accountant saved it (0039). */
export interface AttendanceDay {
  id: string;
  employeeId: string;
  month: string;
  date: string;
  dayType: "work" | "weekend" | "holiday";
  inMin: number | null;
  outMin: number | null;
  lateMin: number;
  otMin: number;
  status: "ok" | "absent" | "needsInfo" | "off";
}

export type AdvanceRepayMethod = "salary" | "cash";

/** Money handed to an employee ahead of salary (سلفة). */
export interface EmployeeAdvance {
  id: string;
  advanceNo: number;
  date: string;
  employeeId: string;
  amount: number;
  reason: string;
  repayMethod: AdvanceRepayMethod;
  /** Salary method only: amount deducted per month. */
  installment: number | null;
  /** Salary method only: first payroll month (YYYY-MM). */
  startMonth: string | null;
  /** Null only for an opening balance (taken before the system). */
  accountId: string | null;
  isOpening: boolean;
  createdBy: string | null;
}

/** Cash paid back toward one advance, into an account. */
export interface AdvanceRepayment {
  id: string;
  advanceId: string;
  date: string;
  amount: number;
  accountId: string;
  note: string;
}

export interface CompanyInfo {
  name: string;
  phone: string;
  address: string;
  currency: string;
  /** Raw from the database; read through quoteConfig() which fills defaults. */
  quoteConfig?: Partial<QuoteConfig>;
}

export type UserRole = "partner" | "accountant" | "technician" | "sales";

/**
 * A login on the system.
 *   partner    — full access, can delete
 *   accountant — add & edit, no deletes
 *   technician — the shop floor only: start/end production. No money at all.
 */
export interface AppUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
  /** False = deactivated: cannot sign in or read anything (0031). */
  active: boolean;
  /** May use Art Bot (0036). */
  aiEnabled: boolean;
  /** A technician who only runs production: the supervisor (0081). */
  productionOnly?: boolean;
}

export type AssetCategory = "machines" | "vehicles" | "tools" | "furniture";
export type AssetFunding = "account" | "installment" | "opening" | "supplier";

/** A machine, vehicle, tool or piece of furniture kept for years (0050). */
export interface FixedAsset {
  id: string;
  name: string;
  category: AssetCategory;
  purchaseDate: string;
  cost: number;
  /** What it should still fetch at the end of its life. */
  salvage: number;
  lifeMonths: number;
  funding: AssetFunding;
  /** Paid from (account) / down payment from (installment). */
  accountId: string | null;
  /** The fixed obligation whose installments pay for it. */
  obligationId: string | null;
  downPayment: number;
  /** Bought on credit (0052): the supplier, and the bill the database keeps for it. */
  supplierId: string | null;
  purchaseId: string | null;
  disposedAt: string | null;
  disposalAmount: number | null;
  disposalAccountId: string | null;
  notes: string;
}

export interface ClosedMonth {
  month: string;
  closedAt: string;
  closedBy: string | null;
}

export interface AppState {
  /** True once the first load from the database has finished. */
  dataLoaded: boolean;
  customers: Customer[];
  /** CRM activity log, newest first. */
  activities: CustomerActivity[];
  suppliers: Supplier[];
  orders: Order[];
  orderMaterials: OrderMaterial[];
  stocktakes: Stocktake[];
  /** CONFIRMED payments only — everything that sums money reads this. */
  payments: Payment[];
  /** Pending and rejected payments (sales-recorded). Never summed. */
  paymentRequests: Payment[];
  /** Two stages are on (0075): supplier invoices and payments wait for approval. */
  twoStage: boolean;
  /** Supplier invoices recorded but not approved yet (0075): they count nowhere. */
  pendingPurchases: Purchase[];
  /** Supplier payments recorded but not approved yet (0075): they count nowhere. */
  pendingSupplierPayments: SupplierPayment[];
  accounts: Account[];
  /** Cash counts, newest first. */
  cashCounts: CashCount[];
  /** Months whose books are closed (YYYY-MM): nothing dated inside them can change. */
  closedMonths: ClosedMonth[];
  fixedAssets: FixedAsset[];
  transfers: AccountTransfer[];
  capitalMovements: CapitalMovement[];
  /** The profit split (0079): null = not entered yet (or not a partner), undefined = the database doesn't have it yet. */
  partnerSetup?: PartnerSetup | null;
  /** The partners' names, for the list on a drawing. */
  partnerNames?: string[];
  /** The quarters' targets (0080): empty for anyone but a partner, undefined = the database doesn't have them yet. */
  salesTargets?: SalesTarget[];
  /** A salesperson's own amounts, and nobody else's (0080). */
  myTargets?: { quarter: string; amount: number }[];
  inventory: InventoryItem[];
  /** Per-job items (glass types): kept apart so no stock count, shortage or reservation sees them (0064). */
  jobItems: InventoryItem[];
  purchases: Purchase[];
  supplierPayments: SupplierPayment[];
  /** Advances applied to jobs and invoices (0072). */
  paymentAllocations: PaymentAllocation[];
  supplierPaymentAllocations: SupplierPaymentAllocation[];
  /** Proof files on payments (0073). */
  paymentAttachments: PaymentAttachment[];
  expenses: Expense[];
  /** Partners and the accountant only (0056). */
  otherIncome: OtherIncome[];
  employees: Employee[];
  payroll: PayrollEntry[];
  advances: EmployeeAdvance[];
  advanceRepayments: AdvanceRepayment[];
  fixedObligations: FixedObligation[];
  referrers: Referrer[];
  materialReservations: MaterialReservation[];
  /** Approval links sent to customers (0067), newest first. */
  drawingShares: DrawingShare[];
  /** Materials confirmed at the end of production (0081), newest first. Partners and the accountant only. */
  usedMaterials: UsedMaterials[];
  /** A technician's jobs in detail (0081): undefined for the office, or while the database doesn't have it yet. */
  floor?: { jobs: FloorJob[]; stock: FloorItem[] };
  attendanceDays: AttendanceDay[];
  expenseCategories: string[];
  inventoryCategories: string[];
  users: AppUser[];
  company: CompanyInfo;
  language: "ar" | "en";
}
