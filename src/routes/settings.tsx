import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { KeyRound, Pencil, Plus, Trash2, UserCheck, UserMinus, UserPlus } from "lucide-react";
import { useStore, getState } from "@/lib/store";
import { employeeAdvanceBalance } from "@/lib/advances";
import {
  updateCompany,
  addEmployee,
  deleteEmployee,
  setEmployeeActive,
  updateEmployee,
  addCategory,
  deleteCategory,
  createUser,
  updateUserRole,
  deleteUser,
  resetUserPassword,
  setUserActive,
} from "@/lib/db";
import { useT } from "@/lib/i18n";
import { confirmDialog } from "@/lib/confirm";
import { fmtMoney } from "@/lib/format";
import { useAuth, usernameToEmail, emailToUsername } from "@/lib/auth";
import { PageHeader } from "@/components/ui-bits";
import { AuditLogCard } from "@/components/AuditLog";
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
import type { Employee, UserRole } from "@/lib/types";

export const Route = createFileRoute("/settings")({
  component: Settings,
});

function Settings() {
  const t = useT();
  const s = useStore((x) => x);
  const { profile } = useAuth();

  return (
    <div>
      <PageHeader title={t("settings")} />
      <div className="grid lg:grid-cols-2 gap-4">
        <UsersCard />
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
        {/* Partners only — the database refuses anyone else anyway (0020). */}
        {profile?.role === "partner" && <AuditLogCard />}
      </div>
    </div>
  );
}

/**
 * Who can log in, and what they may do. Partners see and manage this; the
 * accountant sees the list read-only. The real enforcement is not here — it is
 * RLS in the database and the partner check inside the edge function.
 */
function UsersCard() {
  const t = useT();
  const users = useStore((s) => s.users);
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<{
    username: string;
    password: string;
    role: UserRole;
  }>({ username: "", password: "", role: "accountant" });
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const username = form.username.trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(username) || form.password.length < 8) {
      toast.error(t("userFieldsRequired"));
      return;
    }
    setBusy(true);
    try {
      await createUser({
        name: username,
        email: usernameToEmail(username),
        password: form.password,
        role: form.role,
      });
      setForm({ username: "", password: "", role: "accountant" });
      setOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (id: string, role: UserRole) => {
    try {
      await updateUserRole(id, role);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  // Reset someone's password (they forgot it) — partner only, via the edge function.
  const [pwFor, setPwFor] = useState<{ id: string; name: string } | null>(null);
  const [newPw, setNewPw] = useState("");
  const savePassword = async () => {
    if (!pwFor) return;
    if (newPw.length < 8) return void toast.error(t("passwordMin8"));
    setBusy(true);
    try {
      await resetUserPassword(pwFor.id, newPw);
      toast.success(t("passwordChanged"));
      setPwFor(null);
      setNewPw("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (id: string, active: boolean) => {
    if (!active && !(await confirmDialog(t("confirmDeactivateUser")))) return;
    try {
      await setUserActive(id, active);
      toast.success(t(active ? "userReactivatedMsg" : "userDeactivatedMsg"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteUser(id);
      toast.success(t("delete"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="card-surface p-4 lg:col-span-2">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">{t("users")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{t("usersHint")}</p>
        </div>
        {isPartner ? (
          <Button size="sm" onClick={() => setOpen(true)}>
            <UserPlus className="h-4 w-4 me-1" /> {t("addUser")}
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">{t("partnersOnly")}</span>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground bg-muted/50">
            <tr>
              <th className="text-start p-3">{t("name")}</th>
              <th className="text-start p-3">{t("username")}</th>
              <th className="text-start p-3">{t("role")}</th>
              <th className="text-start p-3">{t("status")}</th>
              <th className="text-start p-3"></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className={`border-t border-border ${u.active ? "" : "opacity-60"}`}>
                <td className="p-3 font-medium">
                  {u.name}
                  {u.id === profile?.id && (
                    <span className="ms-2 text-xs text-muted-foreground">•</span>
                  )}
                </td>
                <td className="p-3 text-muted-foreground">
                  {emailToUsername(u.email)}
                </td>
                <td className="p-3">
                  {isPartner ? (
                    <Select
                      value={u.role}
                      onValueChange={(v) => void changeRole(u.id, v as UserRole)}
                    >
                      <SelectTrigger className="h-8 w-56">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="partner">{t("partnerRole")}</SelectItem>
                        <SelectItem value="accountant">
                          {t("accountantRole")}
                        </SelectItem>
                        <SelectItem value="technician">
                          {t("technicianRole")}
                        </SelectItem>
                        <SelectItem value="sales">{t("salesRole")}</SelectItem>
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="text-muted-foreground">
                      {u.role === "partner"
                        ? t("partnerRole")
                        : u.role === "accountant"
                          ? t("accountantRole")
                          : u.role === "sales"
                            ? t("salesRole")
                            : t("technicianRole")}
                    </span>
                  )}
                </td>
                <td className="p-3">
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                      u.active ? "bg-success/15 text-success" : "bg-destructive/10 text-destructive"
                    }`}
                  >
                    {t(u.active ? "userActive" : "userInactive")}
                  </span>
                </td>
                <td className="p-3">
                  {isPartner && (
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setNewPw("");
                          setPwFor({ id: u.id, name: u.name });
                        }}
                      >
                        <KeyRound className="h-4 w-4 me-1" /> {t("resetPassword")}
                      </Button>
                      {u.id !== profile?.id && (
                        <>
                          <Button variant="ghost" size="sm" onClick={() => void toggleActive(u.id, !u.active)}>
                            {u.active ? (
                              <>
                                <UserMinus className="h-4 w-4 me-1" /> {t("deactivateUser")}
                              </>
                            ) : (
                              <>
                                <UserCheck className="h-4 w-4 me-1" /> {t("reactivateUser")}
                              </>
                            )}
                          </Button>
                          <Button variant="ghost" size="icon" onClick={() => void remove(u.id)} aria-label={t("delete")}>
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={!!pwFor} onOpenChange={(o) => !o && setPwFor(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {t("resetPassword")} — {pwFor?.name}
            </DialogTitle>
          </DialogHeader>
          <div>
            <Label>{t("newPassword")}</Label>
            <Input dir="ltr" type="text" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
            <p className="mt-1 text-xs text-muted-foreground">{t("resetPasswordHint")}</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPwFor(null)}>{t("cancel")}</Button>
            <Button onClick={() => void savePassword()} disabled={busy}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("addUser")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("username")}</Label>
              <Input
                dir="ltr"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {t("usernameHint")}
              </p>
            </div>
            <div>
              <Label>{t("password")}</Label>
              <Input
                type="text"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                8+ characters. Give it to them directly — they can change it later.
              </p>
            </div>
            <div>
              <Label>{t("role")}</Label>
              <Select
                value={form.role}
                onValueChange={(v) => setForm({ ...form, role: v as UserRole })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="partner">{t("partnerRole")}</SelectItem>
                  <SelectItem value="accountant">{t("accountantRole")}</SelectItem>
                  <SelectItem value="technician">{t("technicianRole")}</SelectItem>
                  <SelectItem value="sales">{t("salesRole")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={submit} disabled={busy}>
              {t("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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
  const payroll = useStore((s) => s.payroll);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [salary, setSalary] = useState(0);
  const [attId, setAttId] = useState("");
  const advances = useStore((s) => s.advances);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [ef, setEf] = useState({ name: "", role: "", baseSalary: 0, attendanceId: "" });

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
    setEf({ name: e.name, role: e.role ?? "", baseSalary: e.baseSalary, attendanceId: e.attendanceId ?? "" });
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
              {!hasPayroll(e.id) && (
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
