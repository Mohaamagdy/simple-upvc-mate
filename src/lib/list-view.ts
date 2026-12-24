import { useEffect, useState } from "react";

/** How many rows a long list draws at first, and how many each "show more" adds. */
export const LIST_STEP = 30;

export type ListPage = "customers" | "quotations" | "orders";

/** How many rows were opened, and for which filters and order. */
export interface Shown {
  key: string;
  n: number;
}

/**
 * How many rows to draw. `key` spells the filters and the order: when it changes
 * the list starts again from the first rows; a save that refreshes the data
 * leaves it where it was. Only what is drawn is cut, never what is searched or summed.
 */
export function useShown(key: string, kept?: Shown) {
  const [state, setState] = useState<Shown>(kept ?? { key, n: LIST_STEP });
  const shown: Shown = state.key === key ? state : { key, n: LIST_STEP };
  return { shown, more: () => setState({ key, n: shown.n + LIST_STEP }) };
}

// The filters, the order and the open rows of each list, kept while the user is
// inside one of its records, so coming back lands on the same list. In memory
// only, per user.
const views = new Map<string, unknown>();
const viewKey = (page: ListPage, userId?: string) => `${page}:${userId ?? ""}`;

/** Where a record of each list opens (its own page, statement, bot). Anywhere else, the list starts afresh. */
const INSIDE: Record<ListPage, RegExp> = {
  customers: /^\/(customers|art-bot|statement\/customer\/[^/]+|quotations\/(?!new$)[^/]+)\/?$/,
  quotations: /^\/quotations(\/(?!new$)[^/]+)?\/?$/,
  orders: /^\/(orders|quotations\/(?!new$)[^/]+)\/?$/,
};

/** Called on every page change: forgets the lists the user has left. */
export function leaveLists(path: string) {
  for (const k of [...views.keys()]) {
    if (!INSIDE[k.slice(0, k.indexOf(":")) as ListPage].test(path)) views.delete(k);
  }
}

/** The view kept for this list, read once when it opens. */
export function useKeptView<T>(page: ListPage, userId?: string): Partial<T> {
  const [kept] = useState(() => (views.get(viewKey(page, userId)) ?? {}) as Partial<T>);
  return kept;
}

export function useKeepView<T>(page: ListPage, userId: string | undefined, view: T) {
  useEffect(() => {
    views.set(viewKey(page, userId), view);
  });
}
