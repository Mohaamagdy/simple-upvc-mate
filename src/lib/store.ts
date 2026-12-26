import { useSyncExternalStore } from "react";
import type { AppState } from "./types";

/**
 * In-memory state container. Business data is loaded from the shared
 * database (see db.ts) — nothing is persisted in the browser anymore,
 * except the UI language preference.
 */
const LANG_KEY = "upvc-workshop-lang";

const defaultState: AppState = {
  dataLoaded: false,
  customers: [],
  activities: [],
  suppliers: [],
  orders: [],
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
  inventory: [],
  jobItems: [],
  purchases: [],
  supplierPayments: [],
  paymentAllocations: [],
  supplierPaymentAllocations: [],
  paymentAttachments: [],
  expenses: [],
  otherIncome: [],
  employees: [],
  payroll: [],
  advances: [],
  advanceRepayments: [],
  fixedObligations: [],
  referrers: [],
  materialReservations: [],
  drawingShares: [],
  usedMaterials: [],
  attendanceDays: [],
  expenseCategories: [
    "الإيجار",
    "الرواتب",
    "المواصلات",
    "الكهرباء",
    "الصيانة",
    "الوقود",
    "المكتب",
    "أخرى",
  ],
  inventoryCategories: [
    "بروفايلات",
    "حديد تسليح",
    "زجاج",
    "إكسسوارات",
    "مستهلكات",
  ],
  users: [],
  company: {
    name: "ورشة uPVC",
    phone: "",
    address: "",
    currency: "ج.م",
  },
  language: "ar",
};

let state: AppState = defaultState;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

if (typeof window !== "undefined") {
  const l = window.localStorage.getItem(LANG_KEY);
  if (l === "ar" || l === "en") state = { ...state, language: l };
}

export function getState(): AppState {
  return state;
}

/** Replace parts of the state with fresh data from the database. */
export function replaceState(patch: Partial<AppState>) {
  state = { ...state, ...patch };
  emit();
}

export function setLanguage(lang: "ar" | "en") {
  state = { ...state, language: lang };
  try {
    window.localStorage.setItem(LANG_KEY, lang);
  } catch {}
  emit();
}

const serverSnapshot = defaultState;

export function useStore<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => selector(getState()),
    () => selector(serverSnapshot),
  );
}
