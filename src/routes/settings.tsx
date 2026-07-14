import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useStore } from "@/lib/store";
import {
  updateCompany,
  addEmployee,
  deleteEmployee,
  addCategory,
  deleteCategory,
} from "@/lib/db";
import { useT } from "@/lib/i18n";
import { PageHeader } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";

export const Route = createFileRoute("/settings")({
  component: Settings,
});

function Settings() {
  const t = useT();
  const s = useStore((x) => x);

  return (
    <div>
      <PageHeader title={t("settings")} />
      <div className="grid lg:grid-cols-2 gap-4">
        <CompanyCard />
        <EmployeesCard />
        <CategoryList
          title={t("expenseCategories")}
          items={s.expenseCategories}
          kind="expense"
        />
        <CategoryList
          title={t("inventoryCategories")}
          items={s.inventoryCategories}
          kind="inventory"
        />
      </div>
    </div>
  );
}

function CompanyCard() {
  const t = useT();
  const company = useStore((s) => s.company);
  const [f, setF] = useState(company);
  const save = async () => {
    try {
      await updateCompany(f);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="card-surface p-4 space-y-3">
      <h2 className="font-semibold">{t("company")}</h2>
      <div>
        <Label>{t("name")}</Label>
        <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label>{t("phone")}</Label>
          <Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </div>
        <div>
          <Label>{t("currency")}</Label>
          <Input value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} />
        </div>
      </div>
      <div>
        <Label>{t("address")}</Label>
        <Textarea value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
      </div>
      <Button onClick={save}>{t("save")}</Button>
    </div>
  );
}

function EmployeesCard() {
  const t = useT();
  const employees = useStore((s) => s.employees);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [salary, setSalary] = useState(0);

  const add = async () => {
    if (!name.trim()) return;
    try {
      await addEmployee({ name, role, baseSalary: salary });
      setName("");
      setRole("");
      setSalary(0);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };
  const remove = async (id: string) => {
    if (!confirm(t("areYouSure"))) return;
    try {
      await deleteEmployee(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="card-surface p-4 space-y-3">
      <h2 className="font-semibold">{t("employees")}</h2>
      <div className="grid grid-cols-[1fr_1fr_100px_auto] gap-2">
        <Input placeholder={t("name")} value={name} onChange={(e) => setName(e.target.value)} />
        <Input placeholder={t("role")} value={role} onChange={(e) => setRole(e.target.value)} />
        <Input
          type="number"
          placeholder={t("salary")}
          value={salary}
          onChange={(e) => setSalary(Number(e.target.value))}
        />
        <Button onClick={add} size="icon">
          <Plus className="h-4 w-4" />
        </Button>
      </div>
      <ul className="divide-y divide-border">
        {employees.map((e) => (
          <li key={e.id} className="flex items-center justify-between py-2 text-sm">
            <div>
              <div className="font-medium">{e.name}</div>
              <div className="text-xs text-muted-foreground">
                {e.role} • {e.baseSalary}
              </div>
            </div>
            <Button variant="ghost" size="icon" onClick={() => remove(e.id)}>
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CategoryList({
  title,
  items,
  kind,
}: {
  title: string;
  items: string[];
  kind: "expense" | "inventory";
}) {
  const t = useT();
  const [v, setV] = useState("");
  const add = async () => {
    if (!v.trim() || items.includes(v)) return;
    try {
      await addCategory(kind, v.trim());
      setV("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };
  const remove = async (name: string) => {
    try {
      await deleteCategory(kind, name);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="card-surface p-4 space-y-3">
      <h2 className="font-semibold">{title}</h2>
      <div className="flex gap-2">
        <Input value={v} onChange={(e) => setV(e.target.value)} placeholder={t("add")} />
        <Button onClick={add}>
          <Plus className="h-4 w-4" />
        </Button>
      </div>
      <ul className="flex flex-wrap gap-2">
        {items.map((it) => (
          <li
            key={it}
            className="inline-flex items-center gap-2 rounded-md bg-secondary px-3 py-1 text-sm"
          >
            {it}
            <button
              onClick={() => remove(it)}
              className="text-destructive hover:opacity-70"
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
