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
}

export interface Expense {
  id: string;
  date: string;
  category: string;
  amount: number;
  description: string;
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
  paidAt?: string;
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
