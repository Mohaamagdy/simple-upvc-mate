import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ArrowLeftRight, Pencil, Plus, Printer, Trash2, Wallet } from "lucide-react";
import { getState, useStore } from "@/lib/store";
import {
  addAccount,
  addCapitalMovement,
  addTransfer,
  assignUnassignedTo,
  deleteAccount,
  deleteCapitalMovement,
  deleteTransfer,
  updateAccount,
} from "@/lib/db";
import { useLang, useT } from "@/lib/i18n";
import { custodyReceiptHtml, printHtml } from "@/lib/print-vouchers";
import { confirmDialog } from "@/lib/confirm";
import type { TKey } from "@/lib/i18n";
import { fmtDate, fmtMoney, startOfMonth, todayISO } from "@/lib/format";
import {
  accountBalances,
  buildLedger,
  flow,
  totalPosition,
  unassigned,
  type LedgerEntry,
  type LedgerKind,
} from "@/lib/treasury";
import type { Account, AccountKind } from "@/lib/types";
import { AccountSelect } from "@/components/AccountSelect";
import { splitNames } from "@/lib/partners";
import { PartnerField } from "@/components/PartnerField";
import { CashCountDialog, CashCountHistory, LastCount } from "@/components/CashCount";
import { AccountStatementDialog, KIND_LABEL } from "@/components/AccountStatement";
import { EmptyState, PageHeader, StatCard } from "@/components/ui-bits";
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
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/treasury")({
  component: Treasury,
});

const ACCOUNT_KINDS: AccountKind[] = ["cash", "wallet", "bank", "other", "custody"];

const emptyAccount = (): Omit<Account, "id"> => ({
  name: "",
  kind: "cash",
  holder: "",
  openingBalance: 0,
  openingDate: todayISO(),
  active: true,
  notes: "",
});

function Treasury() {
  const t = useT();
  const lang = useLang();
  const s = useStore((x) => x);
  const { profile } = useAuth();
  const isPartner = profile?.role === "partner";
  const [counting, setCounting] = useState<Account | null>(null);
  const [statementOf, setStatementOf] = useState<Account | null>(null);

  const ledger = useMemo(() => buildLedger(s), [s]);
  const balances = useMemo(() => accountBalances(s, ledger), [s, ledger]);
  const position = useMemo(() => totalPosition(s, balances), [s, balances]);
  const loose = useMemo(() => unassigned(ledger), [ledger]);
  // Local month start (toISOString() would shift the day back in UTC+2).
  const monthStartISO = useMemo(() => {
    const d = startOfMonth();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  }, []);
  const monthFlow = useMemo(
    () => flow(ledger, monthStartISO),
    [ledger, monthStartISO],
  );

  const [accountForm, setAccountForm] = useState<Omit<Account, "id">>(emptyAccount);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [capitalOpen, setCapitalOpen] = useState(false);
  const [assignTo, setAssignTo] = useState<string | null>(null);
  const [filterAccount, setFilterAccount] = useState<string>("all");

  const visibleLedger = useMemo(() => {
    const rows =
      filterAccount === "all"
        ? ledger
        : filterAccount === "none"
          ? loose
          : ledger.filter((e) => e.accountId === filterAccount);
    return rows.slice(0, 200);
  }, [ledger, loose, filterAccount]);

  // An account nothing was ever recorded on (no opening balance, no movement, no count) can be deleted.
  const usedAccounts = useMemo(() => {
    const used = new Set<string>();
    for (const e of ledger) if (e.accountId) used.add(e.accountId);
    for (const c of s.cashCounts) used.add(c.accountId);
    for (const a of s.advances) if (a.accountId) used.add(a.accountId);
    return used;
  }, [ledger, s.cashCounts, s.advances]);
  const canDeleteAccount = (a: Account) => isPartner && !usedAccounts.has(a.id) && !a.openingBalance;

  const removeAccount = async (a: Account) => {
    if (!(await confirmDialog(t("deleteAccountConfirm").replace("{name}", a.name)))) return;
    try {
      await deleteAccount(a.id);
      toast.success(t("accountDeleted"));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // Something still points at it (a database guard): deactivate it instead.
      toast.error(/foreign key|violates/i.test(msg) ? t("accountInUse") : msg);
    }
  };

  const openNewAccount = () => {
    setEditingId(null);
    setAccountForm(emptyAccount());
    setAccountOpen(true);
  };

  const openEditAccount = (a: Account) => {
    setEditingId(a.id);
    setAccountForm({
      name: a.name,
      kind: a.kind,
      holder: a.holder,
      openingBalance: a.openingBalance,
      openingDate: a.openingDate,
      active: a.active,
      notes: a.notes,
    });
    setAccountOpen(true);
  };

  const saveAccount = async () => {
    if (!accountForm.name.trim()) {
      toast.error(t("name"));
      return;
    }
    try {
      if (editingId) await updateAccount(editingId, accountForm);
      else await addAccount(accountForm);
      setAccountOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const runAssign = async () => {
    if (!assignTo) return;
    try {
      await assignUnassignedTo(assignTo);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const removeLedgerEntry = async (entry: LedgerEntry) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    const [prefix, ...rest] = entry.id.split("-");
    const rawId = entry.id.startsWith("trf-")
      ? entry.id.replace(/^trf-(in|out|fee)-/, "")
      : rest.join("-");
    try {
      if (prefix === "trf") await deleteTransfer(rawId);
      else if (prefix === "cap") await deleteCapitalMovement(rawId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  // A custody handover/return carries its own voucher number; both of its
  // ledger rows (out of one account, into the other) print the same receipt.
  const custodyTransfer = (entry: LedgerEntry) => {
    if (entry.kind !== "transfer_in" && entry.kind !== "transfer_out") return null;
    const rawId = entry.id.replace(/^trf-(in|out|fee)-/, "");
    const tr = s.transfers.find((x) => x.id === rawId);
    return tr?.voucherNo ? tr : null;
  };

  const canDelete = (k: LedgerKind) =>
    k === "transfer_in" ||
    k === "transfer_out" ||
    k === "transfer_fee" ||
    k === "capital_in" ||
    k === "drawing";

  return (
    <div>
      <PageHeader
        title={t("treasury")}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setCapitalOpen(true)} disabled={s.accounts.length === 0}>
              <Plus className="h-4 w-4 me-1" /> {t("addCapital")}
            </Button>
            <Button variant="outline" onClick={() => setTransferOpen(true)} disabled={s.accounts.length < 2}>
              <ArrowLeftRight className="h-4 w-4 me-1" /> {t("addTransfer")}
            </Button>
            <Button onClick={openNewAccount}>
              <Plus className="h-4 w-4 me-1" /> {t("addAccount")}
            </Button>
          </div>
        }
      />

      <p className="mb-4 text-sm text-muted-foreground">
        {t("treasuryHint")}
      </p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label={t("totalPosition")} value={fmtMoney(position)} tone="primary" />
        <StatCard label={`${t("moneyIn")} · ${t("thisMonth")}`} value={fmtMoney(monthFlow.in)} tone="success" />
        <StatCard label={`${t("moneyOut")} · ${t("thisMonth")}`} value={fmtMoney(monthFlow.out)} tone="warning" />
        <StatCard
          label={`${t("netFlow")} · ${t("thisMonth")}`}
          value={fmtMoney(monthFlow.in - monthFlow.out)}
          tone={monthFlow.in - monthFlow.out >= 0 ? "success" : "destructive"}
        />
      </div>

      {loose.length > 0 && (
        <div className="card-surface border-warning/40 p-4 mt-4">
          <div className="font-semibold">
            {t("unassignedMovements")}: {loose.length}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t("unassignedHint")}</p>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <div className="min-w-56">
              <AccountSelect
                value={assignTo}
                onChange={setAssignTo}
                label={t("assignAllTo")}
              />
            </div>
            <Button variant="outline" onClick={runAssign} disabled={!assignTo}>
              {t("assign")}
            </Button>
          </div>
        </div>
      )}

      {/* Accounts */}
      <h2 className="mt-6 mb-3 font-semibold">{t("accounts")}</h2>
      {s.accounts.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {s.accounts.map((a) => {
            const b = balances.get(a.id);
            return (
              <div key={a.id} className="card-surface p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-semibold">
                      <Wallet className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{a.name}</span>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {t(a.kind as TKey)}
                      {a.holder ? ` · ${t("holder")}: ${a.holder}` : ""}
                      {!a.active ? ` · ${t("inactive")}` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0">
                    <Button size="icon" variant="ghost" onClick={() => openEditAccount(a)} aria-label={t("edit")}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    {canDeleteAccount(a) && (
                      <Button size="icon" variant="ghost" data-account-delete onClick={() => removeAccount(a)} aria-label={t("delete")} title={t("delete")}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                  </div>
                </div>
                <div className="mt-3 text-2xl font-bold tracking-tight">
                  {fmtMoney(b?.balance ?? a.openingBalance)}
                </div>
                <div className="mt-2 flex gap-4 text-xs text-muted-foreground">
                  <span>
                    {t("openingBalance")}: {fmtMoney(a.openingBalance)}
                  </span>
                  <span className="text-success">+{fmtMoney(b?.in ?? 0)}</span>
                  <span className="text-destructive">−{fmtMoney(b?.out ?? 0)}</span>
                </div>
                {/* Is the money really there? (0025) */}
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2 text-xs">
                  <LastCount accountId={a.id} />
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" className="h-7" onClick={() => setStatementOf(a)}>
                      {t("accountStatement")}
                    </Button>
                    <Button size="sm" variant="outline" className="h-7" onClick={() => setCounting(a)}>
                      {t("countNow")}
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Ledger */}
      <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{t("ledger")}</h2>
        <div className="w-56">
          <Select value={filterAccount} onValueChange={setFilterAccount}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("all")}</SelectItem>
              {loose.length > 0 && <SelectItem value="none">{t("noAccount")}</SelectItem>}
              {s.accounts.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {visibleLedger.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t("date")}</th>
                <th className="p-3 text-start">{t("movement")}</th>
                <th className="p-3 text-start">{t("description")}</th>
                <th className="p-3 text-start">{t("account")}</th>
                <th className="p-3 text-start">{t("amount")}</th>
                <th className="p-3 text-start" />
              </tr>
            </thead>
            <tbody>
              {visibleLedger.map((e) => (
                <tr key={e.id} className="border-t border-border">
                  <td className="p-3 text-muted-foreground">{fmtDate(e.date)}</td>
                  <td className="p-3">{t(KIND_LABEL[e.kind])}</td>
                  <td className="p-3">
                    <span className="font-medium">{e.label}</span>
                    {e.note ? (
                      <span className="text-muted-foreground"> · {e.note}</span>
                    ) : null}
                  </td>
                  <td className="p-3 text-muted-foreground">
                    {e.accountId
                      ? (s.accounts.find((a) => a.id === e.accountId)?.name ?? "—")
                      : t("noAccount")}
                  </td>
                  <td
                    className={`p-3 font-semibold ${
                      e.direction === "in" ? "text-success" : "text-destructive"
                    }`}
                  >
                    {e.direction === "in" ? "+" : "−"}
                    {fmtMoney(e.amount)}
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    {(() => {
                      const tr = custodyTransfer(e);
                      return tr ? (
                        <Button
                          size="icon"
                          variant="ghost"
                          data-print-custody={tr.voucherNo}
                          title={`${t("print")} ${tr.voucherNo}`}
                          aria-label={t("print")}
                          onClick={() => printHtml(custodyReceiptHtml(s, tr, lang))}
                        >
                          <Printer className="h-4 w-4" />
                        </Button>
                      ) : null;
                    })()}
                    {canDelete(e.kind) && (
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => removeLedgerEntry(e)}
                        aria-label={t("delete")}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ---- dialogs ---- */}
      <Dialog open={accountOpen} onOpenChange={setAccountOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingId ? t("edit") : t("addAccount")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>{t("name")}</Label>
              <Input
                value={accountForm.name}
                onChange={(e) => setAccountForm({ ...accountForm, name: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{t("accountKind")}</Label>
                <Select
                  value={accountForm.kind}
                  onValueChange={(v) =>
                    setAccountForm({ ...accountForm, kind: v as AccountKind })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ACCOUNT_KINDS.map((k) => (
                      <SelectItem key={k} value={k}>
                        {t(k as TKey)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>{t("holder")}</Label>
                <Input
                  value={accountForm.holder}
                  onChange={(e) => setAccountForm({ ...accountForm, holder: e.target.value })}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{t("openingBalance")}</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={accountForm.openingBalance}
                  onChange={(e) =>
                    setAccountForm({
                      ...accountForm,
                      openingBalance: Number(e.target.value),
                    })
                  }
                />
              </div>
              <div>
                <Label>{t("openingDate")}</Label>
                <Input
                  type="date"
                  value={accountForm.openingDate}
                  onChange={(e) =>
                    setAccountForm({ ...accountForm, openingDate: e.target.value })
                  }
                />
              </div>
            </div>
            <div>
              <Label>{t("notes")}</Label>
              <Textarea
                value={accountForm.notes}
                onChange={(e) => setAccountForm({ ...accountForm, notes: e.target.value })}
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={accountForm.active}
                onChange={(e) =>
                  setAccountForm({ ...accountForm, active: e.target.checked })
                }
              />
              {t("active")}
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAccountOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={saveAccount}>{t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CashCountHistory />

      <TransferDialog open={transferOpen} setOpen={setTransferOpen} />
      <CapitalDialog open={capitalOpen} setOpen={setCapitalOpen} />
      <CashCountDialog account={counting} onClose={() => setCounting(null)} />
      <AccountStatementDialog account={statementOf} onClose={() => setStatementOf(null)} />
    </div>
  );
}

function TransferDialog({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const t = useT();
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [amount, setAmount] = useState(0);
  const [fee, setFee] = useState(0);
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState("");

  const submit = async () => {
    if (!from || !to || from === to || amount <= 0) {
      toast.error(t("chooseAccount"));
      return;
    }
    try {
      await addTransfer({
        fromAccountId: from,
        toAccountId: to,
        amount,
        fee,
        date,
        note,
      });
      setOpen(false);
      setAmount(0);
      setFee(0);
      setNote("");
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("addTransfer")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <AccountSelect value={from} onChange={setFrom} label={t("fromAccount")} />
          <AccountSelect value={to} onChange={setTo} label={t("toAccount")} />
          <div className="grid grid-cols-3 gap-3">
            <div>
              <Label>{t("amount")}</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
              />
            </div>
            <div>
              <Label>{t("transferFee")}</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={fee}
                onChange={(e) => setFee(Number(e.target.value))}
              />
            </div>
            <div>
              <Label>{t("date")}</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <div>
            <Label>{t("notes")}</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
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

function CapitalDialog({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const t = useT();
  const [accountId, setAccountId] = useState<string | null>(null);
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [partnerName, setPartnerName] = useState("");
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState("");

  const submit = async () => {
    if (!accountId || amount <= 0) {
      toast.error(t("chooseAccount"));
      return;
    }
    // Once the split is entered, a movement with no partner would come off nobody's share.
    if (splitNames(getState()).length && !partnerName) {
      toast.error(t("partner"));
      return;
    }
    try {
      await addCapitalMovement({
        accountId,
        partnerName,
        direction,
        amount,
        date,
        note,
      });
      setOpen(false);
      setAmount(0);
      setNote("");
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("addCapital")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>{t("direction")}</Label>
            <Select
              value={direction}
              onValueChange={(v) => setDirection(v as "in" | "out")}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="in">{t("capitalIn")}</SelectItem>
                <SelectItem value="out">{t("drawing")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <AccountSelect value={accountId} onChange={setAccountId} />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>{t("partner")}</Label>
              <PartnerField
                value={partnerName}
                onChange={setPartnerName}
                choose={t("partner")}
                className="flex h-10 w-full rounded-md border border-input bg-field px-3 py-2 text-sm focus:bg-card"
              />
            </div>
            <div>
              <Label>{t("amount")}</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>{t("date")}</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div>
              <Label>{t("notes")}</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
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
