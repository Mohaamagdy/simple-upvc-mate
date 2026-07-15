import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useStore } from "@/lib/store";
import { addExpense, deleteExpense } from "@/lib/db";
import { useT } from "@/lib/i18n";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { AccountSelect } from "@/components/AccountSelect";
import { PageHeader, EmptyState } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

export const Route = createFileRoute("/expenses")({
  component: Expenses,
});

function Expenses() {
  const t = useT();
  const expenses = useStore((s) => s.expenses);
  const cats = useStore((s) => s.expenseCategories);
  const accounts = useStore((s) => s.accounts);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<{
    date: string;
    category: string;
    amount: number;
    description: string;
    accountId: string | null;
  }>({
    date: todayISO(),
    category: cats[0] ?? "",
    amount: 0,
    description: "",
    accountId: null,
  });

  const accountName = (id?: string | null) =>
    id ? (accounts.find((a) => a.id === id)?.name ?? "—") : t("noAccount");

  const total = useMemo(
    () => expenses.reduce((a, e) => a + e.amount, 0),
    [expenses],
  );

  const submit = async () => {
    if (!form.amount || !form.category) return;
    if (!form.accountId && accounts.length > 0) {
      toast.error(t("chooseAccount"));
      return;
    }
    try {
      await addExpense(form);
      setOpen(false);
      setForm({
        date: todayISO(),
        category: cats[0] ?? "",
        amount: 0,
        description: "",
        accountId: form.accountId,
      });
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteExpense(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      <PageHeader
        title={t("expenses")}
        action={
          <Button onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4 me-1" /> {t("addExpense")}
          </Button>
        }
      />

      <div className="card-surface p-4 mb-4">
        <div className="text-xs text-muted-foreground">{t("totalExpenses")}</div>
        <div className="text-2xl font-bold mt-1">{fmtMoney(total)}</div>
      </div>

      {expenses.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground bg-muted/50">
              <tr>
                <th className="text-start p-3">{t("date")}</th>
                <th className="text-start p-3">{t("category")}</th>
                <th className="text-start p-3">{t("description")}</th>
                <th className="text-start p-3">{t("paidFrom")}</th>
                <th className="text-start p-3">{t("amount")}</th>
                <th className="text-start p-3"></th>
              </tr>
            </thead>
            <tbody>
              {[...expenses]
                .sort((a, b) => (a.date < b.date ? 1 : -1))
                .map((e) => (
                  <tr key={e.id} className="border-t border-border">
                    <td className="p-3 text-muted-foreground">{fmtDate(e.date)}</td>
                    <td className="p-3">{e.category}</td>
                    <td className="p-3">{e.description}</td>
                    <td className="p-3 text-muted-foreground">
                      {accountName(e.accountId)}
                    </td>
                    <td className="p-3 font-medium">{fmtMoney(e.amount)}</td>
                    <td className="p-3">
                      <Button variant="ghost" size="icon" onClick={() => remove(e.id)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("addExpense")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("date")}</Label>
              <Input
                type="date"
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("category")}</Label>
              <Select
                value={form.category}
                onValueChange={(v) => setForm({ ...form, category: v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {cats.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{t("amount")}</Label>
              <Input
                type="number"
                value={form.amount}
                onChange={(e) =>
                  setForm({ ...form, amount: Number(e.target.value) })
                }
              />
            </div>
            <AccountSelect
              label={t("paidFrom")}
              value={form.accountId}
              onChange={(accountId) => setForm({ ...form, accountId })}
            />
            <div>
              <Label>{t("description")}</Label>
              <Input
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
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
    </div>
  );
}
