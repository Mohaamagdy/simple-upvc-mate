import type { AppState, Customer, CustomerActivity, NextActionType } from "./types";
import { agendaOf } from "./sales-bot";
import { lateParts } from "./aging";
import { quoteConfig } from "./quote";
import { supplierNet } from "./finance";

/**
 * The quick examples a new chat offers, taken from the real work: the
 * customers who need a step today, the money due, the job waiting for the
 * workshop. Each one goes into the typing box to be finished, never sent as it
 * is. Built only from what this user already sees (the store holds no more).
 * Always in Arabic, whatever the screen shows: Arabic is what the assistants
 * read without the AI.
 */

const MAX = 4;

/** «كلمت محمد علي، » — the start of the follow-up that's due, for the user to finish. */
function followUpText(c: Customer, type: NextActionType | null | undefined): string {
  const name = c.name.trim();
  const no = c.customerNo ? String(c.customerNo) : name;
  switch (type) {
    case "whatsapp": return `كلمت ${name} على الواتس، `;
    case "quote_sent": return `بعت العرض لعميل ${no}`;
    case "measure": return `قست عند ${name}، `;
    case "inspection": return `عاينت عند ${name}، `;
    case "visit": return `زرت ${name}، `;
    default: return `كلمت ${name}، `;
  }
}

/** Art Bot: «what do I have today?» then my customers whose step is due (overdue first), then new ones. */
export function salesSuggestions(
  customers: Customer[],
  activities: CustomerActivity[],
  me: string | null | undefined,
  today: string,
): string[] {
  const out = ["عندي إيه النهارده؟"];
  if (!me) return out;
  const { due, fresh } = agendaOf(customers, new Set(activities.map((a) => a.customerId)), me, today, true);
  for (const r of due) out.push(followUpText(r.customer, r.customer.nextActionType));
  for (const c of fresh) out.push(followUpText(c, "call"));
  return [...new Set(out)].slice(0, MAX);
}

const whole = (n: number) => String(Math.round(n));

/** Money assistant: the biggest amounts due from customers, a job waiting for the workshop, the biggest unpaid bill. */
export function moneySuggestions(s: AppState, today = new Date()): string[] {
  const out: string[] = [];
  const name = (id: string) => s.customers.find((c) => c.id === id)?.name.trim();

  // Due from customers (due today counts: it's money to collect), biggest first.
  const split = quoteConfig(s.company).defaultSplit;
  const due = new Map<string, number>();
  for (const o of s.orders) for (const p of lateParts(o, split, today)) due.set(o.customerId, (due.get(o.customerId) ?? 0) + p.amount);
  const top = [...due.entries()].filter(([id, n]) => n >= 1 && name(id)).sort((a, b) => b[1] - a[1]).slice(0, 2);
  for (const [id, n] of top) out.push(`حصلنا ${whole(n)} من ${name(id)}`);

  // The oldest approved job that hasn't gone to the workshop.
  const waiting = s.orders
    .filter((o) => o.status === "approved")
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))[0];
  const wc = waiting && s.customers.find((c) => c.id === waiting.customerId);
  if (wc) {
    const who = wc.customerNo ? String(wc.customerNo) : wc.name.trim();
    out.push(`بدأنا تصنيع عميل ${who}`);
  }

  // The biggest supplier bill still unpaid, and no more than he is owed over all of them.
  const net = supplierNet(s);
  const bill = s.purchases
    .map((p) => ({ p, left: Math.min(p.total - p.paid, net.get(p.supplierId) ?? 0) }))
    .filter((x) => x.left >= 1)
    .sort((a, b) => b.left - a.left)[0];
  const sup = bill && s.suppliers.find((x) => x.id === bill.p.supplierId)?.name.trim();
  if (bill && sup) out.push(`دفعنا ${whole(bill.left)} للمورد ${sup}`);

  if (!out.length) return ["وضعنا المالي إيه؟", "إنتاجنا الشهر ده كام؟"];
  return out.slice(0, MAX);
}
