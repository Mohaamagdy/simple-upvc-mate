import { useSyncExternalStore } from "react";
import type { AppState } from "./types";

const KEY = "upvc-workshop-state-v1";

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

function load(): AppState {
  if (typeof window === "undefined") return defaultState;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return defaultState;
    const parsed = JSON.parse(raw);
    return { ...defaultState, ...parsed };
  } catch {
    return defaultState;
  }
}

let state: AppState = defaultState;
let hydrated = false;
const listeners = new Set<() => void>();

function persist() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {}
}

function emit() {
  for (const l of listeners) l();
}

function ensureHydrated() {
  if (hydrated || typeof window === "undefined") return;
  state = load();
  hydrated = true;
}

export function getState(): AppState {
  ensureHydrated();
  return state;
}

export function setState(update: (s: AppState) => AppState) {
  ensureHydrated();
  state = update(state);
  persist();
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
