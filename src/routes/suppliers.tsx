import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Plus, Trash2, Edit2, FileText, Receipt, HandCoins, ReceiptText, MoreHorizontal } from "lucide-react";
import { AdvanceDialog } from "@/components/AdvancePayments";
import { PartyReceipts } from "@/components/PartyReceipts";
import { useStore } from "@/lib/store";
import { addSupplier, updateSupplier, deleteSupplier, setSupplierOpening } from "@/lib/db";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { partyTotals, supplierLines } from "@/lib/statements";
import { confirmDialog } from "@/lib/confirm";
import { fmtMoney, todayISO } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/ui-bits";
import { BalanceCell } from "@/components/BalanceCell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import type { Supplier } from "@/lib/types";

export const Route = createFileRoute("/suppliers")({
  component: Suppliers,
});

function Suppliers() {
  const t = useT();
  const lang = useLang();
  const suppliers = useStore((s) => s.suppliers);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  // Paying a supplier before his invoice (0072).
  const [advanceFor, setAdvanceFor] = useState<string | null>(null);
  // His payment vouchers, read-only (0074).
  const [vouchersFor, setVouchersFor] = useState<string | null>(null);

  const filtered = useMemo(
    () =>
      suppliers.filter((c) =>
        [c.name, c.phone, c.address].join(" ").toLowerCase().includes(q.toLowerCase()),
      ),
    [suppliers, q],
  );

  // Card figures come from the statement itself (statements.ts), so an
  // advance not yet applied to a bill shows here too.
  const all = useStore((x) => x);
  const money = useMemo(() => {
    const tt = (k: string) => t(k as TKey);
    return new Map(suppliers.map((c) => [c.id, partyTotals(supplierLines(all, c.id, tt))]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, suppliers, lang]);
  const stats = (id: string) => {
    const m = money.get(id) ?? { lines: 0, debit: 0, credit: 0, balance: 0 };
    return { total: m.debit, paid: m.credit, remaining: m.balance };
  };

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteSupplier(id);
      toast.success(t("delete"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      <PageHeader
        title={t("suppliers")}
        action={
          <Button
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus className="h-4 w-4 me-1" /> {t("addSupplier")}
          </Button>
        }
      />
      <div className="mb-3">
        <Input
          placeholder={t("search")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-md"
        />
      </div>
      {filtered.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filtered.map((c) => {
            const st = stats(c.id);
            return (
              <div key={c.id} className="card-surface min-w-0 p-4" data-supplier={c.name}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold truncate">
                      {c.name}
                      {c.kind === "service" && (
                        <span className="ms-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground" data-service-tag>
                          {t("serviceTag")}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      {[c.phone, c.address].filter(Boolean).join(" • ")}
                    </div>
                  </div>
                  {/* Phones: edit and delete sit in a menu; the other actions are labelled buttons below. */}
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="icon" className="md:hidden h-11 w-11 shrink-0" aria-label={t("actions")} data-supplier-menu={c.name}>
                        <MoreHorizontal className="h-5 w-5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        className="min-h-11"
                        onSelect={() => {
                          setEditing(c);
                          setOpen(true);
                        }}
                      >
                        <Edit2 className="h-4 w-4 me-2" /> {t("edit")}
                      </DropdownMenuItem>
                      <DropdownMenuItem className="min-h-11 text-destructive" onSelect={() => remove(c.id)}>
                        <Trash2 className="h-4 w-4 me-2" /> {t("delete")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <div className="hidden md:flex gap-1 shrink-0">
                    <Button variant="ghost" size="icon" title={t("bills")} aria-label={t("bills")} asChild>
                      <Link to="/bills" search={{ supplier: c.id }} data-open-bills={c.name}>
                        <Receipt className="h-4 w-4" />
                      </Link>
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      title={t("supplierVouchersTitle")}
                      aria-label={t("supplierVouchersTitle")}
                      data-open-vouchers={c.name}
                      onClick={() => setVouchersFor(c.id)}
                    >
                      <ReceiptText className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      title={t("advanceToSupplier")}
                      aria-label={t("advanceToSupplier")}
                      data-add-advance={c.name}
                      onClick={() => setAdvanceFor(c.id)}
                    >
                      <HandCoins className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      title={t("supplierStatement")}
                      aria-label={t("supplierStatement")}
                      data-open-statement={c.name}
                      asChild
                    >
                      <Link to="/statement/$kind/$id" params={{ kind: "supplier", id: c.id }}>
                        <FileText className="h-4 w-4" />
                      </Link>
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("edit")}
                      title={t("edit")}
                      onClick={() => {
                        setEditing(c);
                        setOpen(true);
                      }}
                    >
                      <Edit2 className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("delete")}
                      title={t("delete")}
                      onClick={() => remove(c.id)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 mt-4 text-xs [&>div]:min-w-0">
                  <div>
                    <div className="text-muted-foreground">{t("totalPurchases")}</div>
                    <div className="font-semibold text-sm">{fmtMoney(st.total)}</div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">{t("paid")}</div>
                    <div className="font-semibold text-sm text-success">
                      {fmtMoney(st.paid)}
                    </div>
                  </div>
                  <BalanceCell value={st.remaining} creditLabel="stOurCredit" />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 md:hidden">
                  <Button variant="secondary" className="h-11" asChild>
                    <Link to="/bills" search={{ supplier: c.id }}>
                      <Receipt className="h-4 w-4 me-1.5" /> {t("bills")}
                    </Link>
                  </Button>
                  <Button variant="secondary" className="h-11" onClick={() => setVouchersFor(c.id)}>
                    <ReceiptText className="h-4 w-4 me-1.5" /> {t("supplierVouchersTitle")}
                  </Button>
                  <Button variant="secondary" className="h-11" onClick={() => setAdvanceFor(c.id)}>
                    <HandCoins className="h-4 w-4 me-1.5" /> {t("advancePayment")}
                  </Button>
                  <Button variant="secondary" className="h-11" asChild>
                    <Link to="/statement/$kind/$id" params={{ kind: "supplier", id: c.id }}>
                      <FileText className="h-4 w-4 me-1.5" /> {t("printStatement")}
                    </Link>
                  </Button>
                </div>
                {c.notes && (
                  <div className="mt-3 text-xs text-muted-foreground border-t border-border pt-2 break-words">
                    {c.notes}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <SupplierDialog open={open} setOpen={setOpen} editing={editing} />
      {advanceFor && <AdvanceDialog party="supplier" partyId={advanceFor} open onClose={() => setAdvanceFor(null)} />}
      <Dialog open={vouchersFor !== null} onOpenChange={(o) => !o && setVouchersFor(null)}>
        <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{suppliers.find((x) => x.id === vouchersFor)?.name ?? ""}</DialogTitle>
          </DialogHeader>
          {vouchersFor && <PartyReceipts party="supplier" partyId={vouchersFor} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SupplierDialog({
  open,
  setOpen,
  editing,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  editing: Supplier | null;
}) {
  const t = useT();
  const purchases = useStore((s) => s.purchases);
  const openingRow = editing ? purchases.find((p) => p.supplierId === editing.id && p.isOpening) : undefined;
  const [opening, setOpening] = useState(0);
  const [openingDate, setOpeningDate] = useState(todayISO());
  const [form, setForm] = useState<Omit<Supplier, "id" | "createdAt">>({
    name: "",
    phone: "",
    address: "",
    notes: "",
    kind: "materials",
  });

  useMemo(() => {
    if (editing)
      setForm({
        name: editing.name,
        phone: editing.phone,
        address: editing.address,
        notes: editing.notes,
        kind: editing.kind ?? "materials",
      });
    else setForm({ name: "", phone: "", address: "", notes: "", kind: "materials" });
    setOpening(openingRow?.total ?? 0);
    setOpeningDate(openingRow?.date ?? todayISO());
  }, [editing, open]);

  const submit = async () => {
    if (!form.name.trim()) return;
    if (!Number.isFinite(opening) || opening < 0) {
      toast.error(t("totalsNonNegative"));
      return;
    }
    try {
      let id: string;
      if (editing) {
        await updateSupplier(editing.id, form);
        id = editing.id;
      } else {
        id = await addSupplier(form);
      }
      if (opening !== (openingRow?.total ?? 0) || (openingRow && openingDate !== openingRow.date)) {
        await setSupplierOpening(id, opening, openingDate);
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
          <DialogTitle>{editing ? t("edit") : t("addSupplier")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>{t("name")}</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <Label>{t("supplierKind")}</Label>
            <div className="mt-1 grid grid-cols-2 gap-2" data-f="kind">
              {(["materials", "service"] as const).map((k) => (
                <Button
                  key={k}
                  type="button"
                  size="sm"
                  variant={form.kind === k ? "default" : "outline"}
                  data-kind={k}
                  onClick={() => setForm({ ...form, kind: k })}
                >
                  {k === "materials" ? t("kindMaterials") : t("kindService")}
                </Button>
              ))}
            </div>
            {form.kind === "service" && <p className="mt-1 text-xs text-muted-foreground">{t("kindServiceHint")}</p>}
          </div>
          <div>
            <Label>{t("phone")}</Label>
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div>
            <Label>{t("address")}</Label>
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </div>
          <div>
            <Label>{t("notes")}</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div className="rounded-lg border border-dashed p-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <Label>{t("supplierOpening")}</Label>
                <Input type="number" min="0" step="0.01" value={opening} onChange={(e) => setOpening(Number(e.target.value))} />
              </div>
              <div>
                <Label>{t("asOfDate")}</Label>
                <Input type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
              </div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{t("supplierOpeningHint")}</p>
            {openingRow && openingRow.paid > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t("paid")}: {fmtMoney(openingRow.paid)}
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>{t("cancel")}</Button>
          <Button onClick={submit}>{t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
