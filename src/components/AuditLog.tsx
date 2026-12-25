import { useCallback, useEffect, useState } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useStore } from "@/lib/store";
import { useLang, useT } from "@/lib/i18n";
import { fmtDate } from "@/lib/format";
import { MONEY_T } from "@/lib/i18n-money";
import { priceDiff } from "@/lib/price-bot";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/**
 * Partners only (enforced by RLS on audit_log, 0020). Every insert, update and
 * delete on money, orders and stock — who, when, and what changed. The rows
 * are append-only: nobody can edit or remove them, partners included.
 */

type AuditRow = {
  id: number;
  at: string;
  actor: string | null;
  actor_role: string | null;
  table_name: string;
  row_id: string | null;
  action: "insert" | "update" | "delete";
  old_row: Record<string, unknown> | null;
  new_row: Record<string, unknown> | null;
};

const PAGE = 50;
const ALL = "__all__";

const TABLES: Record<string, { ar: string; en: string }> = {
  orders: { ar: "التعاقدات", en: "Orders" },
  payments: { ar: "تحصيلات العملاء", en: "Customer payments" },
  expenses: { ar: "المصروفات", en: "Expenses" },
  other_income: { ar: "إيرادات أخرى", en: "Other income" },
  supplier_payments: { ar: "مدفوعات الموردين", en: "Supplier payments" },
  payment_allocations: { ar: "خصم من دفعة مقدمة لعميل", en: "Customer advance applied" },
  supplier_payment_allocations: { ar: "خصم من دفعة مقدمة لمورد", en: "Supplier advance applied" },
  payment_attachments: { ar: "مرفق على دفعة", en: "Payment attachment" },
  payroll_entries: { ar: "المرتبات", en: "Payroll" },
  accounts: { ar: "الحسابات", en: "Accounts" },
  account_transfers: { ar: "التحويلات", en: "Transfers" },
  capital_movements: { ar: "حركات رأس المال", en: "Capital movements" },
  partner_setup: { ar: "نسب الشركاء", en: "Partners' split" },
  sales_targets: { ar: "تارجت الربع", en: "Quarter's target" },
  purchases: { ar: "المشتريات", en: "Purchases" },
  purchase_items: { ar: "بنود المشتريات", en: "Purchase lines" },
  inventory_items: { ar: "المخزون", en: "Inventory" },
  order_materials: { ar: "خامات مصروفة", en: "Issued materials" },
  stocktakes: { ar: "الجرد", en: "Stocktakes" },
  employees: { ar: "الموظفون", en: "Employees" },
  profiles: { ar: "المستخدمون", en: "Users" },
  company_settings: { ar: "الإعدادات وقوائم الأسعار", en: "Settings & price lists" },
};

const FIELDS: Record<string, { ar: string; en: string }> = {
  amount: { ar: "المبلغ", en: "Amount" },
  total: { ar: "الإجمالي", en: "Total" },
  date: { ar: "التاريخ", en: "Date" },
  status: { ar: "الحالة", en: "Status" },
  note: { ar: "ملاحظة", en: "Note" },
  notes: { ar: "ملاحظات", en: "Notes" },
  name: { ar: "الاسم", en: "Name" },
  number: { ar: "رقم التعاقد", en: "Order #" },
  quantity: { ar: "الكمية", en: "Quantity" },
  account_id: { ar: "الحساب", en: "Account" },
  salary: { ar: "المرتب", en: "Salary" },
  base_salary: { ar: "المرتب الأساسي", en: "Base salary" },
  bonus: { ar: "مكافأة", en: "Bonus" },
  deduction: { ar: "خصم", en: "Deduction" },
  role: { ar: "الدور", en: "Role" },
  category: { ar: "التصنيف", en: "Category" },
  area_m2: { ar: "الأمتار (م²)", en: "Area (m²)" },
  window_count: { ar: "عدد الشبابيك", en: "Windows" },
  made_on: { ar: "تاريخ انتهاء التصنيع", en: "Finished on" },
  description: { ar: "الوصف", en: "Description" },
  purchase_price: { ar: "سعر الشراء", en: "Purchase price" },
  opening_balance: { ar: "الرصيد الافتتاحي", en: "Opening balance" },
  rejection_reason: { ar: "سبب الرفض", en: "Rejection reason" },
  quote_config: { ar: "قوائم الأسعار وإعدادات العروض", en: "Price lists & quotation settings" },
  phone: { ar: "التليفون", en: "Phone" },
  address: { ar: "العنوان", en: "Address" },
  currency: { ar: "العملة", en: "Currency" },
  start_month: { ar: "شهر البداية", en: "Start month" },
  partners: { ar: "الشركاء", en: "Partners" },
  partner_name: { ar: "الشريك", en: "Partner" },
  quarter: { ar: "الربع", en: "Quarter" },
  profit: { ar: "الربح المطلوب", en: "Profit wanted" },
  margin: { ar: "اللي بيفضل من البيع %", en: "Left of a sale %" },
  with_running: { ar: "المصاريف اليومية محسوبة", en: "Day-to-day expenses counted" },
  people: { ar: "تارجت السيلز", en: "Salespeople's targets" },
};

// Bookkeeping columns that change with every edit and say nothing to a reader.
const NOISE = new Set(["id", "created_at", "items"]);
// What to show for a whole row (insert / delete), in this order.
const HEADLINE = ["number", "name", "amount", "total", "quantity", "salary", "quarter", "profit", "date", "status", "note", "description"];

export function AuditLogCard() {
  const t = useT();
  const lang = useLang();
  const users = useStore((s) => s.users);
  const accounts = useStore((s) => s.accounts);
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [table, setTable] = useState<string>(ALL);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Closed until asked for, so it doesn't stretch the settings page (and loads nothing till then).
  const [open, setOpen] = useState(false);

  const load = useCallback(
    async (append: boolean) => {
      setLoading(true);
      setError(null);
      const from = append ? rows.length : 0;
      let q = supabase
        .from("audit_log")
        .select("*")
        .order("at", { ascending: false })
        .range(from, from + PAGE - 1);
      if (table !== ALL) q = q.eq("table_name", table);
      const { data, error: e } = await q;
      setLoading(false);
      if (e) {
        setError(e.message);
        return;
      }
      const page = (data ?? []) as AuditRow[];
      setRows((prev) => (append ? [...prev, ...page] : page));
      setDone(page.length < PAGE);
    },
    [rows.length, table],
  );

  // Reload from the top when it opens and whenever the table filter changes.
  useEffect(() => {
    if (open) void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, open]);

  const label = (m: Record<string, { ar: string; en: string }>, k: string) => m[k]?.[lang] ?? k;
  const who = (id: string | null) =>
    id ? (users.find((u) => u.id === id)?.name ?? id.slice(0, 8)) : lang === "ar" ? "النظام" : "System";

  const show = (key: string, v: unknown): string => {
    if (v === null || v === undefined || v === "") return "—";
    if (key === "account_id") return accounts.find((a) => a.id === v)?.name ?? String(v).slice(0, 8);
    if (key === "people" && Array.isArray(v)) return v.map((p: { id: string; amount: number }) => `${who(p.id)}: ${p.amount}`).join("، ") || "—";
    if (typeof v === "object") return JSON.stringify(v);
    return String(v);
  };

  const describe = (r: AuditRow) => {
    if (r.action === "update" && r.old_row && r.new_row) {
      const changed = Object.keys(r.new_row).filter(
        (k) => !NOISE.has(k) && JSON.stringify(r.old_row![k]) !== JSON.stringify(r.new_row![k]),
      );
      return changed.map((k) =>
        k === "quote_config" ? (
          <PriceChanges key={k} before={r.old_row![k]} after={r.new_row![k]} />
        ) : (
        <div key={k}>
          <span className="text-muted-foreground">{label(FIELDS, k)}:</span>{" "}
          <span className="line-through text-red-600/80">{show(k, r.old_row![k])}</span>
          {" → "}
          <span className="font-medium text-green-700 dark:text-green-400">{show(k, r.new_row![k])}</span>
        </div>
        ),
      );
    }
    const row = (r.new_row ?? r.old_row) ?? {};
    const parts = HEADLINE.filter((k) => k in row && row[k] !== null && row[k] !== "")
      .slice(0, 4)
      .map((k) => `${label(FIELDS, k)}: ${show(k, row[k])}`);
    return <div>{parts.join(" · ") || "—"}</div>;
  };

  const actionBadge = (a: AuditRow["action"]) => {
    const map = {
      insert: { text: t("auditInsert"), cls: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200" },
      update: { text: t("auditUpdate"), cls: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200" },
      delete: { text: t("auditDelete"), cls: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-200" },
    } as const;
    return (
      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${map[a].cls}`}>{map[a].text}</span>
    );
  };

  return (
    <div className="card-surface p-4 lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 text-start"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          data-audit-toggle
        >
          <div className="min-w-0">
            <h2 className="font-semibold">{t("auditLog")}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("auditHint")}</p>
          </div>
          <ChevronDown className={`h-5 w-5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        {open && (
        <div className="flex items-center gap-2">
          <div className="w-48">
            <Select value={table} onValueChange={setTable}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t("auditAllTables")}</SelectItem>
                {Object.keys(TABLES).map((k) => (
                  <SelectItem key={k} value={k}>{label(TABLES, k)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button size="icon" variant="outline" onClick={() => load(false)} aria-label={t("auditRefresh")}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
        )}
      </div>

      {open && (
      <>

      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}

      {rows.length === 0 && !loading ? (
        <div className="mt-3 rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">
          {t("auditEmpty")}
        </div>
      ) : (
        <ul className="mt-3 divide-y divide-border rounded-lg border">
          {rows.map((r) => (
            <li key={r.id} className="grid gap-1 p-3 text-sm sm:grid-cols-[180px_1fr]">
              <div className="text-xs text-muted-foreground">
                <div>
                  {fmtDate(r.at)}{" "}
                  {new Date(r.at).toLocaleTimeString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
                <div className="font-medium text-foreground">{who(r.actor)}</div>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {actionBadge(r.action)}
                  <span className="font-medium">{label(TABLES, r.table_name)}</span>
                </div>
                <div className="mt-1 space-y-0.5 break-words text-xs">{describe(r)}</div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {!done && rows.length > 0 && (
        <div className="mt-3 flex justify-center">
          <Button size="sm" variant="outline" disabled={loading} onClick={() => load(true)}>
            {t("auditLoadMore")}
          </Button>
        </div>
      )}
      </>
      )}
    </div>
  );
}

/** A quote_config change as prices: "الجملة — لون قطاع أبيض: 400 → 420". */
function PriceChanges({ before, after }: { before: unknown; after: unknown }) {
  const lang = useLang();
  const tm = MONEY_T[lang];
  const { rows, other } = priceDiff(before, after);
  const what = (target: string) => (target === "list" ? tm.pr_list : tm[`pr_t_${target}` as keyof typeof tm]);
  const num = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-US"));
  return (
    <div data-audit-prices>
      {rows.map((r, i) => (
        <div key={i}>
          <span className="text-muted-foreground">
            {r.list} — {what(r.target)}
            {r.name ? ` ${r.name}` : ""}:
          </span>{" "}
          <span className="line-through text-red-600/80">{num(r.old)}</span>
          {" → "}
          <span className="font-medium text-green-700 dark:text-green-400">{num(r.price)}</span>
        </div>
      ))}
      {other.length > 0 && <div className="text-muted-foreground">{FIELDS.quote_config[lang]} ✎</div>}
    </div>
  );
}
