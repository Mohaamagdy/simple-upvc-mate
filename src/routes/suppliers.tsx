import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Plus, Trash2, Edit2, Printer } from "lucide-react";
import { useStore } from "@/lib/store";
import { addSupplier, updateSupplier, deleteSupplier } from "@/lib/db";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { printSupplierStatement } from "@/lib/print-docs";
import { confirmDialog } from "@/lib/confirm";
import { fmtMoney } from "@/lib/format";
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
import { toast } from "sonner";
import type { Supplier } from "@/lib/types";

export const Route = createFileRoute("/suppliers")({
  component: Suppliers,
});

function Suppliers() {
  const t = useT();
  const lang = useLang();
  const state = useStore((x) => x);
  const suppliers = useStore((s) => s.suppliers);
  const purchases = useStore((s) => s.purchases);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);

  const filtered = useMemo(
    () =>
      suppliers.filter((c) =>
        [c.name, c.phone, c.address].join(" ").toLowerCase().includes(q.toLowerCase()),
      ),
    [suppliers, q],
  );

  const stats = (id: string) => {
    const ps = purchases.filter((p) => p.supplierId === id);
    const total = ps.reduce((a, p) => a + p.total, 0);
    const paid = ps.reduce((a, p) => a + p.paid, 0);
    return { total, paid, remaining: total - paid };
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
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filtered.map((c) => {
            const st = stats(c.id);
            return (
              <div key={c.id} className="card-surface p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{c.name}</div>
                    <div className="text-xs text-muted-foreground truncate">
                      {c.phone} • {c.address}
                    </div>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      title={t("supplierStatement")}
                      aria-label={t("supplierStatement")}
                      onClick={() => printSupplierStatement(state, c.id, (k) => t(k as TKey), lang)}
                    >
                      <Printer className="h-4 w-4" />
                    </Button>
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
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => remove(c.id)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 mt-4 text-xs">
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
                  <div>
                    <div className="text-muted-foreground">{t("remaining")}</div>
                    <div className="font-semibold text-sm text-destructive">
                      {fmtMoney(st.remaining)}
                    </div>
                  </div>
                </div>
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

      <SupplierDialog open={open} setOpen={setOpen} editing={editing} />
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
  const [form, setForm] = useState<Omit<Supplier, "id" | "createdAt">>({
    name: "",
    phone: "",
    address: "",
    notes: "",
  });

  useMemo(() => {
    if (editing)
      setForm({
        name: editing.name,
        phone: editing.phone,
        address: editing.address,
        notes: editing.notes,
      });
    else setForm({ name: "", phone: "", address: "", notes: "" });
  }, [editing, open]);

  const submit = async () => {
    if (!form.name.trim()) return;
    try {
      if (editing) {
        await updateSupplier(editing.id, form);
      } else {
        await addSupplier(form);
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
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>{t("cancel")}</Button>
          <Button onClick={submit}>{t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
