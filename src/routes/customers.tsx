import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Plus, Trash2, Edit2, AlertTriangle, CalendarClock, CalendarDays, PhoneOff } from "lucide-react";
import { useStore } from "@/lib/store";
import { addCustomer, updateCustomer, deleteCustomer, type NewCustomer } from "@/lib/db";
import { useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney } from "@/lib/format";
import { ALL_STAGES, OPEN_STAGES, crmAlerts, localDay } from "@/lib/crm";
import { CustomerDetail, StageBadge, actKey, stageKey } from "@/components/CustomerDetail";
import { PageHeader, EmptyState } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import type { Customer, CustomerStage } from "@/lib/types";

export const Route = createFileRoute("/customers")({
  component: Customers,
});

const ALL = "__all__";
const NONE = "__none__";

function Customers() {
  const t = useT();
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const isMoneyUser = isPartner || profile?.role === "accountant";
  const customers = useStore((s) => s.customers);
  const activities = useStore((s) => s.activities);
  const orders = useStore((s) => s.orders);
  const users = useStore((s) => s.users);
  const [q, setQ] = useState("");
  const [stageFilter, setStageFilter] = useState<string>(ALL);
  const [ownerFilter, setOwnerFilter] = useState<string>(ALL);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);

  const alerts = useMemo(() => crmAlerts(customers, activities), [customers, activities]);
  const nameOf = (uid?: string | null) => users.find((u) => u.id === uid)?.name;
  const today = localDay();

  const filtered = useMemo(
    () =>
      customers.filter(
        (c) =>
          [c.name, c.mobile, c.address].join(" ").toLowerCase().includes(q.toLowerCase()) &&
          (stageFilter === ALL || (c.stage ?? "lead") === stageFilter) &&
          (ownerFilter === ALL ||
            (ownerFilter === NONE ? !c.assignedTo : c.assignedTo === ownerFilter)),
      ),
    [customers, q, stageFilter, ownerFilter],
  );

  // Partner overview: one row per owner, a column per stage.
  const overview = useMemo(() => {
    if (!isPartner) return [];
    const overdueIds = new Set(alerts.overdue.map((c) => c.id));
    const uncontactedIds = new Set(alerts.uncontacted.map((c) => c.id));
    const rows = new Map<string, { owner: string | null; counts: Record<string, number>; overdue: number; uncontacted: number }>();
    for (const c of customers) {
      const key = c.assignedTo ?? NONE;
      const r = rows.get(key) ?? { owner: c.assignedTo ?? null, counts: {}, overdue: 0, uncontacted: 0 };
      const st = c.stage ?? "lead";
      r.counts[st] = (r.counts[st] ?? 0) + 1;
      if (overdueIds.has(c.id)) r.overdue++;
      if (uncontactedIds.has(c.id)) r.uncontacted++;
      rows.set(key, r);
    }
    return [...rows.values()];
  }, [isPartner, customers, alerts]);

  const stats = (id: string) => {
    const os = orders.filter((o) => o.customerId === id && o.status !== "cancelled");
    const total = os.reduce((a, o) => a + o.total, 0);
    const paid = os.reduce((a, o) => a + o.paid, 0);
    return { count: os.length, total, paid, remaining: total - paid };
  };

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteCustomer(id);
      toast.success(t("delete"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const AlertGroup = ({
    title,
    items,
    tone,
    icon: Icon,
    showDate = true,
  }: {
    title: string;
    items: Customer[];
    tone: string;
    icon: typeof AlertTriangle;
    showDate?: boolean;
  }) =>
    items.length === 0 ? null : (
      <div>
        <div className={`mb-1.5 flex items-center gap-1.5 text-xs font-semibold ${tone}`}>
          <Icon className="h-3.5 w-3.5" /> {title} ({items.length})
        </div>
        <ul className="space-y-1">
          {items.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => setViewId(c.id)}
                className="flex w-full flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-start text-sm hover:bg-muted/60"
              >
                <span className="font-medium">{c.name}</span>
                <span className="text-xs text-muted-foreground">
                  {showDate && c.nextActionType && c.nextActionDate
                    ? `${t(actKey(c.nextActionType))} — ${fmtDate(c.nextActionDate)}`
                    : t(stageKey(c.stage ?? "lead"))}
                  {isMoneyUser && ` · ${nameOf(c.assignedTo) ?? t("unassigned")}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );

  const anyAlert =
    alerts.overdue.length + alerts.today.length + alerts.upcoming.length + alerts.uncontacted.length > 0;

  return (
    <div>
      <PageHeader
        title={t("customers")}
        action={
          <Button
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus className="h-4 w-4 me-1" /> {t("addCustomer")}
          </Button>
        }
      />

      {/* ---- follow-ups: what needs doing ---- */}
      <div className="card-surface mb-4 p-4">
        <h2 className="mb-3 font-semibold">{t("myFollowUps")}</h2>
        {!anyAlert ? (
          <p className="text-sm text-muted-foreground">{t("noFollowUps")}</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {AlertGroup({ title: t("followOverdue"), items: alerts.overdue, tone: "text-destructive", icon: AlertTriangle })}
            {AlertGroup({ title: t("followToday"), items: alerts.today, tone: "text-amber-600", icon: CalendarClock })}
            {AlertGroup({ title: t("followUpcoming"), items: alerts.upcoming, tone: "text-sky-600", icon: CalendarDays })}
            {AlertGroup({ title: t("followUncontacted"), items: alerts.uncontacted, tone: "text-muted-foreground", icon: PhoneOff, showDate: false })}
          </div>
        )}
      </div>

      {/* ---- partner: the whole team at a glance ---- */}
      {isPartner && overview.length > 0 && (
        <div className="card-surface mb-4 overflow-x-auto">
          <h2 className="px-4 pt-4 font-semibold">{t("salesOverview")}</h2>
          <table className="mt-2 w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-2 text-start">{t("assignedTo")}</th>
                {ALL_STAGES.map((s) => (
                  <th key={s} className="p-2 text-center">{t(stageKey(s))}</th>
                ))}
                <th className="p-2 text-center text-destructive">{t("overdueCol")}</th>
                <th className="p-2 text-center">{t("followUncontacted")}</th>
              </tr>
            </thead>
            <tbody>
              {overview.map((r) => (
                <tr key={r.owner ?? NONE} className="border-t border-border">
                  <td className="p-2 font-medium">{nameOf(r.owner) ?? t("unassigned")}</td>
                  {ALL_STAGES.map((s) => (
                    <td key={s} className="p-2 text-center">{r.counts[s] ?? "—"}</td>
                  ))}
                  <td className={`p-2 text-center font-semibold ${r.overdue ? "text-destructive" : ""}`}>{r.overdue || "—"}</td>
                  <td className="p-2 text-center">{r.uncontacted || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ---- filters ---- */}
      <div className="mb-3 flex flex-wrap gap-2">
        <Input
          placeholder={t("search")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-xs"
        />
        <div className="w-44">
          <Select value={stageFilter} onValueChange={setStageFilter}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("allStages")}</SelectItem>
              {ALL_STAGES.map((s) => (
                <SelectItem key={s} value={s}>{t(stageKey(s))}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {isMoneyUser && (
          <div className="w-44">
            <Select value={ownerFilter} onValueChange={setOwnerFilter}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t("everyone")}</SelectItem>
                <SelectItem value={NONE}>{t("unassigned")}</SelectItem>
                {users
                  .filter((u) => u.role === "sales" || u.role === "partner")
                  .map((u) => (
                    <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filtered.map((c) => {
            const st = stats(c.id);
            const stage: CustomerStage = c.stage ?? "lead";
            const late = OPEN_STAGES.includes(stage) && !!c.nextActionDate && c.nextActionDate < today;
            return (
              <div
                key={c.id}
                className="card-surface cursor-pointer p-4 transition-shadow hover:shadow-md"
                onClick={() => setViewId(c.id)}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold truncate">{c.name}</span>
                      <StageBadge stage={stage} />
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      {[c.mobile, c.address].filter(Boolean).join(" • ")}
                    </div>
                  </div>
                  <div className="flex gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setEditing(c);
                        setOpen(true);
                      }}
                    >
                      <Edit2 className="h-4 w-4" />
                    </Button>
                    {isPartner && (
                      <Button variant="ghost" size="icon" onClick={() => remove(c.id)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  {isMoneyUser && (
                    <span className="text-muted-foreground">
                      {t("assignedTo")}: <span className="text-foreground">{nameOf(c.assignedTo) ?? t("unassigned")}</span>
                    </span>
                  )}
                  {c.nextActionType && c.nextActionDate && OPEN_STAGES.includes(stage) && (
                    <span className={late ? "font-semibold text-destructive" : "text-muted-foreground"}>
                      {t(actKey(c.nextActionType))} — {fmtDate(c.nextActionDate)}
                    </span>
                  )}
                </div>

                {st.count > 0 && (
                  <div className="grid grid-cols-4 gap-2 mt-3 text-xs">
                    <div>
                      <div className="text-muted-foreground">{t("totalOrders")}</div>
                      <div className="font-semibold text-sm">{st.count}</div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">{t("total")}</div>
                      <div className="font-semibold text-sm">{fmtMoney(st.total)}</div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">{t("paid")}</div>
                      <div className="font-semibold text-sm text-success">{fmtMoney(st.paid)}</div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">{t("remaining")}</div>
                      <div className="font-semibold text-sm text-destructive">{fmtMoney(st.remaining)}</div>
                    </div>
                  </div>
                )}
                {c.notes && (
                  <div className="mt-3 text-xs text-muted-foreground border-t border-border pt-2">
                    {c.notes}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <CustomerDialog open={open} setOpen={setOpen} editing={editing} />
      <CustomerDetail id={viewId} onClose={() => setViewId(null)} />
    </div>
  );
}

function CustomerDialog({
  open,
  setOpen,
  editing,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  editing: Customer | null;
}) {
  const t = useT();
  const [form, setForm] = useState<NewCustomer>({
    name: "",
    mobile: "",
    address: "",
    notes: "",
  });

  useMemo(() => {
    if (editing)
      setForm({
        name: editing.name,
        mobile: editing.mobile,
        address: editing.address,
        notes: editing.notes,
      });
    else setForm({ name: "", mobile: "", address: "", notes: "" });
  }, [editing, open]);

  const submit = async () => {
    if (!form.name.trim()) {
      toast.error(t("name"));
      return;
    }
    try {
      if (editing) {
        await updateCustomer(editing.id, form);
      } else {
        await addCustomer(form);
      }
      setOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? t("edit") : t("addCustomer")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>{t("name")}</Label>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div>
            <Label>{t("mobile")}</Label>
            <Input
              value={form.mobile}
              onChange={(e) => setForm({ ...form, mobile: e.target.value })}
            />
          </div>
          <div>
            <Label>{t("address")}</Label>
            <Input
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </div>
          <div>
            <Label>{t("notes")}</Label>
            <Textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
          <Button onClick={submit}>{t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
