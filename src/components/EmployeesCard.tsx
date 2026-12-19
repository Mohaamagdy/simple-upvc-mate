import { useState } from "react";
import { Pencil, Plus, Trash2, UserMinus } from "lucide-react";
import { toast } from "sonner";
import { useStore, getState } from "@/lib/store";
import { employeeAdvanceBalance } from "@/lib/advances";
import {
  addEmployee,
  deleteEmployee,
  setEmployeeActive,
  updateEmployee,
} from "@/lib/db";
import { useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { confirmDialog } from "@/lib/confirm";
import { fmtMoney } from "@/lib/format";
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
import type { Employee } from "@/lib/types";

/**
 * Staff on the payroll (not logins). Partner and accountant add, edit and
 * deactivate; only a partner deletes (RLS), and only someone with no salary
 * or advance history.
 */
export function EmployeesCard() {
  const t = useT();
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const employees = useStore((s) => s.employees);
  const payroll = useStore((s) => s.payroll);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [salary, setSalary] = useState(0);
  const [attId, setAttId] = useState("");
  const advances = useStore((s) => s.advances);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [ef, setEf] = useState({ name: "", role: "", baseSalary: 0, attendanceId: "", worksInProduction: false });

  // Salary or advance history: the row must stay (deactivate instead).
  const hasPayroll = (id: string) =>
    payroll.some((p) => p.employeeId === id) || advances.some((a) => a.employeeId === id);

  /** The fingerprint number maps attendance to a person — two people can't share one. */
  const attIdTakenBy = (attendanceId: string, exceptId?: string) => {
    const v = attendanceId.trim();
    if (!v) return null;
    return employees.find((e) => e.id !== exceptId && (e.attendanceId ?? "").trim() === v) ?? null;
  };

  const openEdit = (e: Employee) => {
    setEditing(e);
    setEf({ name: e.name, role: e.role ?? "", baseSalary: e.baseSalary, attendanceId: e.attendanceId ?? "", worksInProduction: !!e.worksInProduction });
  };

  const saveEdit = async () => {
    if (!editing) return;
    if (!ef.name.trim()) return toast.error(t("name"));
    const taken = attIdTakenBy(ef.attendanceId, editing.id);
    if (taken) return toast.error(`${t("deviceIdTaken")} ${taken.name}`);
    try {
      await updateEmployee(editing.id, {
        name: ef.name.trim(),
        role: ef.role.trim(),
        baseSalary: ef.baseSalary,
        attendanceId: ef.attendanceId.trim() || null,
        worksInProduction: ef.worksInProduction,
      });
      setEditing(null);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const add = async () => {
    if (!name.trim()) return;
    const taken = attIdTakenBy(attId);
    if (taken) return toast.error(`${t("deviceIdTaken")} ${taken.name}`);
    try {
      await addEmployee({ name, role, baseSalary: salary, attendanceId: attId || null, active: true });
      setName("");
      setRole("");
      setSalary(0);
      setAttId("");
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  // Production technicians carry their wages onto jobs by m² (0066).
  const toggleTech = async (e: Employee) => {
    try {
      await updateEmployee(e.id, { worksInProduction: !e.worksInProduction });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleActive = async (id: string, active: boolean) => {
    // Leaving with an advance still open: warn and show what is owed (0033).
    if (!active) {
      const owed = employeeAdvanceBalance(getState(), id);
      if (owed > 0 && !(await confirmDialog(`${t("employeeHasAdvanceBalance")} ${fmtMoney(owed)}. ${t("deactivateAnyway")}`))) return;
    }
    try {
      await setEmployeeActive(id, active);
      toast.success(active ? t("reactivated") : t("deactivated"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  /**
   * Someone who has never been paid can simply be removed (a typo, say).
   * Someone with salary history cannot — the database refuses, and we explain
   * why instead of showing a foreign-key error.
   */
  const remove = async (id: string) => {
    if (hasPayroll(id)) {
      toast.error(t("employeeHasPayroll"));
      return;
    }
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteEmployee(id);
      toast.success(t("delete"));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error(msg === "EMPLOYEE_HAS_PAYROLL" ? t("employeeHasPayroll") : msg);
    }
  };

  return (
    <div className="card-surface p-4 space-y-3">
      <div>
        <h2 className="font-semibold">{t("employees")}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{t("employeesHint")}</p>
      </div>
      <div className="grid grid-cols-[1fr_1fr_90px_90px_auto] gap-2">
        <Input placeholder={t("name")} value={name} onChange={(e) => setName(e.target.value)} />
        <Input placeholder={t("role")} value={role} onChange={(e) => setRole(e.target.value)} />
        <Input
          type="number"
          placeholder={t("salary")}
          value={salary}
          onChange={(e) => setSalary(Number(e.target.value))}
        />
        <Input placeholder={t("deviceId")} value={attId} onChange={(e) => setAttId(e.target.value)} />
        <Button onClick={add} size="icon">
          <Plus className="h-4 w-4" />
        </Button>
      </div>
      <ul className="divide-y divide-border">
        {employees.map((e) => (
          <li key={e.id} className="flex items-center justify-between gap-2 py-2 text-sm">
            <div className="min-w-0">
              <div className={`font-medium ${!e.active ? "text-muted-foreground line-through" : ""}`}>
                {e.name}
              </div>
              <div className="text-xs text-muted-foreground">
                {e.role} • {fmtMoney(e.baseSalary)}{e.attendanceId ? ` • #${e.attendanceId}` : ""}
                {!e.active && ` • ${t("leftTheCompany")}`}
              </div>
              <label className="mt-0.5 inline-flex cursor-pointer items-center gap-1.5 text-xs" data-emp-tech={e.id}>
                <input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={!!e.worksInProduction} onChange={() => void toggleTech(e)} />
                <span className={e.worksInProduction ? "font-medium text-primary" : "text-muted-foreground"}>{t("worksInProduction")}</span>
              </label>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button variant="ghost" size="icon" onClick={() => openEdit(e)} aria-label={t("edit")}>
                <Pencil className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void toggleActive(e.id, !e.active)}
              >
                {e.active ? (
                  <>
                    <UserMinus className="h-4 w-4 me-1" /> {t("deactivate")}
                  </>
                ) : (
                  t("reactivate")
                )}
              </Button>
              {isPartner && !hasPayroll(e.id) && (
                <Button variant="ghost" size="icon" onClick={() => void remove(e.id)}>
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>

      <Dialog open={editing !== null} onOpenChange={(v) => !v && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("edit")} — {editing?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("name")}</Label>
              <Input value={ef.name} onChange={(e) => setEf({ ...ef, name: e.target.value })} />
            </div>
            <div>
              <Label>{t("role")}</Label>
              <Input value={ef.role} onChange={(e) => setEf({ ...ef, role: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{t("baseSalary")}</Label>
                <Input
                  type="number"
                  min={0}
                  value={ef.baseSalary}
                  onChange={(e) => setEf({ ...ef, baseSalary: Number(e.target.value) })}
                />
              </div>
              <div>
                <Label>{t("deviceId")}</Label>
                <Input value={ef.attendanceId} onChange={(e) => setEf({ ...ef, attendanceId: e.target.value })} />
              </div>
            </div>
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-primary"
                checked={ef.worksInProduction}
                onChange={(e) => setEf({ ...ef, worksInProduction: e.target.checked })}
              />
              <span>
                {t("worksInProduction")}
                <span className="block text-xs text-muted-foreground">{t("worksInProductionHint")}</span>
              </span>
            </label>
            <p className="text-xs text-muted-foreground">{t("baseSalaryEditHint")}</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>{t("cancel")}</Button>
            <Button onClick={saveEdit}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
