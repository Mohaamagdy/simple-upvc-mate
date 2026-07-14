import { useSyncExternalStore } from "react";
import type { AppState } from "./types";

/**
 * In-memory state container. Business data is loaded from the shared
 * database (see db.ts) — nothing is persisted in the browser anymore,
 * except the UI language preference.
 */
const LANG_KEY = "upvc-workshop-lang";

const defaultState: AppState = {
  customers: [],
  suppliers: [],
  orders: [],
  payments: [],
  inventory: [],
  purchases: [],
  supplierPayments: [],
  expenses: [],
  employees: [],
  payroll: [],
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

/**
 * @deprecated Transitional only: updates in-memory state without saving
 * anywhere. Screens are being migrated to the db.ts mutations. Any screen
 * still using this will appear to work but changes will NOT be shared or
 * persisted.
 */
export function setState(update: (s: AppState) => AppState) {
  state = update(state);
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

export const uid = () =>
  Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
