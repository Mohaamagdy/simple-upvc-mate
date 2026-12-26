import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { KeyRound, Plus, Trash2, UserCheck, UserMinus, UserPlus } from "lucide-react";
import { useStore } from "@/lib/store";
import {
  updateCompany,
  addCategory,
  deleteCategory,
  createUser,
  updateUserRole,
  deleteUser,
  resetUserPassword,
  setUserActive,
  setUserAi,
} from "@/lib/db";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { confirmDialog } from "@/lib/confirm";
import { useAuth, usernameToEmail, emailToUsername } from "@/lib/auth";
import { PageHeader } from "@/components/ui-bits";
import { AuditLogCard } from "@/components/AuditLog";
import { PartnerSetupCard } from "@/components/PartnerSetupCard";
import { RowMenu } from "@/components/RowMenu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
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
import { FLOOR_T } from "@/lib/i18n-floor";
import type { AppUser, UserRole } from "@/lib/types";

/** The roles as chosen here: the supervisor is a technician who only runs production (0081). */
type RoleChoice = UserRole | "supervisor";
const choiceOf = (u: Pick<AppUser, "role" | "productionOnly">): RoleChoice => (u.role === "technician" && u.productionOnly ? "supervisor" : u.role);
const roleOf = (c: RoleChoice): UserRole => (c === "supervisor" ? "technician" : c);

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
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <UsersCard />
        <CompanyCard />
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
        {profile?.role === "partner" && <PartnerSetupCard />}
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
    role: RoleChoice;
  }>({ username: "", password: "", role: "accountant" });
  const [busy, setBusy] = useState(false);
  const lang = useLang();
  // Only where the database has it (0081): elsewhere the choice would fail.
  const hasSupervisor = users.some((u) => u.productionOnly !== undefined);
  const supervisorItem = hasSupervisor && <SelectItem value="supervisor">{FLOOR_T[lang].supervisorRole}</SelectItem>;
  const roleLabel = (c: RoleChoice) => (c === "supervisor" ? FLOOR_T[lang].supervisorRole : t(`${c}Role` as TKey));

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
        role: roleOf(form.role),
        productionOnly: form.role === "supervisor",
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

  const changeRole = async (id: string, choice: RoleChoice) => {
    try {
      await updateUserRole(id, roleOf(choice), hasSupervisor ? choice === "supervisor" : undefined);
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

  const toggleAi = async (id: string, on: boolean) => {
    try {
      await setUserAi(id, on);
      toast.success(t(on ? "artBotOn" : "artBotOff"));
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

      {/* Phones: one card per user, name first. */}
      <div className="flex flex-col divide-y divide-border md:hidden" data-user-cards>
        {users.map((u) => (
          <div key={u.id} className={`flex flex-col gap-2 py-3 ${u.active ? "" : "opacity-60"}`} data-user-card={u.id}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium">
                  {u.name}
                  {u.id === profile?.id && <span className="ms-2 text-xs text-muted-foreground">•</span>}
                </div>
                <div className="truncate text-xs text-muted-foreground" dir="ltr">{emailToUsername(u.email)}</div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span
                  className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                    u.active ? "bg-success/15 text-success" : "bg-destructive/10 text-destructive"
                  }`}
                >
                  {t(u.active ? "userActive" : "userInactive")}
                </span>
                {isPartner && (
                  <RowMenu
                    items={[
                      {
                        label: t("resetPassword"),
                        icon: <KeyRound className="me-2 h-4 w-4" />,
                        onSelect: () => {
                          setNewPw("");
                          setPwFor({ id: u.id, name: u.name });
                        },
                      },
                      ...(u.id !== profile?.id
                        ? [
                            {
                              label: t(u.active ? "deactivateUser" : "reactivateUser"),
                              icon: u.active ? <UserMinus className="me-2 h-4 w-4" /> : <UserCheck className="me-2 h-4 w-4" />,
                              onSelect: () => void toggleActive(u.id, !u.active),
                            },
                            { label: t("delete"), icon: <Trash2 className="me-2 h-4 w-4" />, onSelect: () => void remove(u.id), destructive: true },
                          ]
                        : []),
                    ]}
                  />
                )}
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">{t("role")}</span>
              {isPartner ? (
                <Select value={choiceOf(u)} onValueChange={(v) => void changeRole(u.id, v as RoleChoice)}>
                  <SelectTrigger className="h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="partner">{t("partnerRole")}</SelectItem>
                    <SelectItem value="accountant">{t("accountantRole")}</SelectItem>
                    <SelectItem value="technician">{t("technicianRole")}</SelectItem>
                    {supervisorItem}
                    <SelectItem value="sales">{t("salesRole")}</SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <span className="text-sm">
                  {roleLabel(choiceOf(u))}
                </span>
              )}
            </div>
            {u.role !== "technician" && (
              <label className="flex min-h-11 items-center justify-between gap-2 text-sm">
                {t("artBotAccess")}
                <Switch
                  checked={u.aiEnabled}
                  disabled={!isPartner}
                  aria-label={t("artBotAccess")}
                  onCheckedChange={(v) => void toggleAi(u.id, v)}
                />
              </label>
            )}
          </div>
        ))}
      </div>

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground bg-muted/50">
            <tr>
              <th className="text-start p-3">{t("name")}</th>
              <th className="text-start p-3">{t("username")}</th>
              <th className="text-start p-3">{t("role")}</th>
              <th className="text-start p-3">{t("status")}</th>
              <th className="text-start p-3">{t("artBotAccess")}</th>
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
                      value={choiceOf(u)}
                      onValueChange={(v) => void changeRole(u.id, v as RoleChoice)}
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
                        {supervisorItem}
                        <SelectItem value="sales">{t("salesRole")}</SelectItem>
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="text-muted-foreground">
                      {roleLabel(choiceOf(u))}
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
                  {u.role === "technician" ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <Switch
                      data-ai-switch={u.id}
                      checked={u.aiEnabled}
                      disabled={!isPartner}
                      aria-label={t("artBotAccess")}
                      onCheckedChange={(v) => void toggleAi(u.id, v)}
                    />
                  )}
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
                          <Button variant="ghost" size="sm" onClick={() => toggleActive(u.id, !u.active)}>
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
                          <Button variant="ghost" size="icon" onClick={() => remove(u.id)} aria-label={t("delete")}>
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
            <Button onClick={() => savePassword()} disabled={busy}>{t("save")}</Button>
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
                onValueChange={(v) => setForm({ ...form, role: v as RoleChoice })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="partner">{t("partnerRole")}</SelectItem>
                  <SelectItem value="accountant">{t("accountantRole")}</SelectItem>
                  <SelectItem value="technician">{t("technicianRole")}</SelectItem>
                  {supervisorItem}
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
