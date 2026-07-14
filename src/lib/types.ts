export type OrderStatus =
  | "quotation"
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
}

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  address: string;
  notes: string;
  createdAt: string;
}

export interface OrderItem {
  description: string;
  quantity: number;
  price: number;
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
  kind: "quotation" | "drawing";
  uploadedAt: string;
}

export interface Order {
  id: string;
  number: string;
  customerId: string;
  date: string;
  items: OrderItem[];
  /** Job summary fields for the quotation/drawing workflow. */
  itemCount?: number;
  totalArea?: number;
  total: number;
  paid: number;
  status: OrderStatus;
  notes: string;
  createdAt: string;
  statusHistory: { status: OrderStatus; at: string }[];
  attachments?: OrderAttachment[];
}

export interface Payment {
  id: string;
  orderId: string;
  amount: number;
  date: string;
  note: string;
  /** Which money pot received it (Phase 1). Null for pre-Phase-1 rows. */
  accountId?: string | null;
}

/** A place money sits: cash in hand, a mobile wallet, a bank account. */
export type AccountKind = "cash" | "wallet" | "bank" | "other";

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

export interface InventoryItem {
  id: string;
  name: string;
  category: string;
  quantity: number;
  purchasePrice: number;
  minStock: number;
}

export interface PurchaseItem {
  itemId: string;
  quantity: number;
  price: number;
}

export interface Purchase {
  id: string;
  supplierId: string;
  date: string;
  items: PurchaseItem[];
  total: number;
  paid: number;
  notes: string;
  createdAt: string;
}

export interface SupplierPayment {
  id: string;
  purchaseId: string;
  amount: number;
  date: string;
  note: string;
  accountId?: string | null;
}

export interface Expense {
  id: string;
  date: string;
  category: string;
  amount: number;
  description: string;
  accountId?: string | null;
}

export interface Employee {
  id: string;
  name: string;
  role: string;
  baseSalary: number;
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
}

export interface CompanyInfo {
  name: string;
  phone: string;
  address: string;
  currency: string;
}

export interface AppState {
  customers: Customer[];
  suppliers: Supplier[];
  orders: Order[];
  payments: Payment[];
  accounts: Account[];
  transfers: AccountTransfer[];
  capitalMovements: CapitalMovement[];
  inventory: InventoryItem[];
  purchases: Purchase[];
  supplierPayments: SupplierPayment[];
  expenses: Expense[];
  employees: Employee[];
  payroll: PayrollEntry[];
  expenseCategories: string[];
  inventoryCategories: string[];
  company: CompanyInfo;
  language: "ar" | "en";
}
