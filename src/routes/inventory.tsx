import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  Pencil,
  ClipboardCheck,
  Plus,
  Trash2,
  AlertTriangle,
  Upload,
  FileDown,
  ChevronDown,
  Wand2,
} from "lucide-react";
import { useStore } from "@/lib/store";
import {
  addInventoryItem,
  addInventoryItemsBulk,
  addStocktake,
  updateInventoryItem,
  deleteInventoryItem,
  releaseReservation,
} from "@/lib/db";
import { reservedOf } from "@/lib/materials";
import { profilesOf, quoteConfig } from "@/lib/quote";
import { BAR, GENERAL, UNITS, barMetres, byCodeName, codeTaken, fmtQty, groupStock, isBar, stockProfiles, suggestCode, unitFor } from "@/lib/stock";
import { useIsMobile } from "@/hooks/use-mobile";
import { RowMenu } from "@/components/RowMenu";
import { useT, useLang } from "@/lib/i18n";
import * as XLSX from "xlsx";
import { confirmDialog } from "@/lib/confirm";
import { fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { summariseStocktake } from "@/lib/production";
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
import { JobItemsCard } from "@/components/JobItems";
import type { InventoryItem } from "@/lib/types";

/** Select items can't hold "": the general profile in the pick lists. */
const GENERAL_KEY = "__general__";

export const Route = createFileRoute("/inventory")({
  // ?cat=<category>: the category tab, kept on refresh and in shared links.
  validateSearch: (s: Record<string, unknown>): { cat?: string } =>
    typeof s.cat === "string" && s.cat ? { cat: s.cat } : {},
  component: Inventory,
});

function Inventory() {
  const t = useT();
  const items = useStore((s) => s.inventory);
  const cats = useStore((s) => s.inventoryCategories);
  const stocktakes = useStore((s) => s.stocktakes);
  const reservations = useStore((s) => s.materialReservations);
  const company = useStore((s) => s.company);
  const profiles = useMemo(() => stockProfiles(profilesOf(quoteConfig(company)), items), [company, items]);
  const lang = useLang();
  const rt = RES_T[lang];
  const isMobile = useIsMobile();
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const { cat: catParam } = Route.useSearch();
  // Categories as tabs: the stock's categories, plus any an item still has.
  const tabs = useMemo(() => {
    const out = [...cats];
    for (const i of items) if (i.category && !out.includes(i.category)) out.push(i.category);
    return out;
  }, [cats, items]);
  const cat = catParam && tabs.includes(catParam) ? catParam : "all";
  const setCat = (c: string) =>
    void navigate({ to: "/inventory", search: c === "all" ? {} : { cat: c }, replace: true });
  // On a phone the chosen tab may be off-screen (a link, a refresh): bring it into view.
  useEffect(() => {
    document.querySelector(`[data-cat-tab="${CSS.escape(cat)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [cat]);
  const tabStats = (c: string) => {
    const mine = c === "all" ? items : items.filter((i) => i.category === c);
    return { n: mine.length, low: mine.some((i) => i.counted && i.quantity <= i.minStock) };
  };
  const [prof, setProf] = useState<string>("all");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [countOpen, setCountOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<InventoryItem | null>(null);

  const history = useMemo(
    () =>
      [...stocktakes]
        .sort((a, b) => (a.date < b.date ? 1 : -1))
        .slice(0, 5)
        .map(summariseStocktake),
    [stocktakes],
  );

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter(
      (i) =>
        (cat === "all" || i.category === cat) &&
        (prof === "all" || (i.profile ?? GENERAL) === (prof === GENERAL_KEY ? GENERAL : prof)) &&
        (!needle || [i.name, i.itemCode, i.brand].some((x) => (x ?? "").toLowerCase().includes(needle))),
    );
  }, [items, q, cat, prof]);
  const groups = useMemo(() => groupStock(filtered, cats, profiles), [filtered, cats, profiles]);
  // Searching or filtering opens every group, so nothing found stays hidden.
  const filtering = q.trim() !== "" || prof !== "all";
  // One category's tab: its group is always open, its header only shows the figures.
  const single = cat !== "all";
  const toggle = (c: string) =>
    setClosed((s) => {
      const n = new Set(s);
      if (n.has(c)) n.delete(c);
      else n.add(c);
      return n;
    });
  const profName = (p: string) => p || t("generalShort");

  // Low stock means something only for items that were counted (0071).
  const lowCount = items.filter((i) => i.counted && i.quantity <= i.minStock).length;
  const uncountedCount = items.filter((i) => !i.counted).length;

  const remove = async (id: string) => {
    if (!(await confirmDialog(t("areYouSure")))) return;
    try {
      await deleteInventoryItem(id);
      toast.success(t("delete"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      <PageHeader
        title={t("inventory")}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="h-4 w-4 me-1" /> {t("importFromExcel")}
            </Button>
            <Button
              variant="outline"
              onClick={() => setCountOpen(true)}
              disabled={items.length === 0}
            >
              <ClipboardCheck className="h-4 w-4 me-1" /> {t("stocktake")}
            </Button>
            <Button
              onClick={() => {
                setEditing(null);
                setOpen(true);
              }}
            >
              <Plus className="h-4 w-4 me-1" /> {t("addInventoryItem")}
            </Button>
          </div>
        }
      />

      {uncountedCount > 0 && (
        <div className="mb-3 card-surface flex items-center gap-2 p-3 text-sm text-muted-foreground" data-uncounted>
          <ClipboardCheck className="h-4 w-4" />
          {t("uncountedBanner").replace("{n}", String(uncountedCount))}
        </div>
      )}
      {lowCount > 0 && (
        <div className="mb-4 card-surface p-3 border-warning/40 bg-warning/10 flex items-center gap-2 text-sm">
          <AlertTriangle className="h-4 w-4 text-warning" />
          {lowCount} {t("lowStock")}
        </div>
      )}

      <div className="-mx-1 mb-3 overflow-x-auto px-1" role="tablist" data-cat-tabs>
        <div className="flex w-max gap-1 border-b border-border">
          {["all", ...tabs].map((c) => {
            const st = tabStats(c);
            const active = cat === c;
            return (
              <button
                key={c}
                type="button"
                role="tab"
                aria-selected={active}
                data-cat-tab={c}
                onClick={() => setCat(c)}
                className={`relative -mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors ${
                  active ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {c === "all" ? t("all") : c}
                <span className={`rounded-full px-1.5 text-xs ${active ? "bg-primary/15 text-foreground" : "bg-muted"}`}>{st.n}</span>
                {st.low && <span className="h-1.5 w-1.5 rounded-full bg-destructive" data-tab-low aria-label={t("lowItems")} />}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap gap-2 mb-3">
        <Input
          placeholder={t("search")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-sm"
        />
        <Select value={prof} onValueChange={setProf}>
          <SelectTrigger className="w-48" data-filter-profile>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("allProfiles")}</SelectItem>
            {profiles.map((p) => (
              <SelectItem key={p} value={p}>
                {p}
              </SelectItem>
            ))}
            <SelectItem value={GENERAL_KEY}>{t("generalShort")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {filtered.length === 0 ? (
        <div className="card-surface">
          <EmptyState>{t("empty")}</EmptyState>
        </div>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => {
            const isOpen = single || filtering || !closed.has(g.category);
            return (
              <div key={g.category} className="card-surface overflow-hidden" data-group={g.category}>
                <button
                  type="button"
                  className={`flex w-full flex-wrap items-center gap-x-4 gap-y-1 p-3 text-start ${single ? "cursor-default" : "hover:bg-muted/40"}`}
                  onClick={() => !single && toggle(g.category)}
                  aria-expanded={isOpen}
                  data-group-toggle
                >
                  {!single && <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${isOpen ? "" : "-rotate-90 rtl:rotate-90"}`} />}
                  <span className="font-semibold">{g.category}</span>
                  <span className="text-xs text-muted-foreground">
                    {g.items} {t("itemsWord")}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t("stockValue")}: <span className="font-medium text-foreground">{fmtMoney(g.value)}</span>
                  </span>
                  {g.low > 0 && (
                    <span className="text-xs font-medium text-destructive" data-group-low>
                      {g.low} {t("lowItems")}
                    </span>
                  )}
                </button>
                {isOpen &&
                  (isMobile ? (
                    <div className="border-t border-border">
                      {g.profiles.map((pg) => (
                        <div key={pg.profile} data-profile-group={profName(pg.profile)}>
                          <div className="bg-muted/50 px-3 py-1.5 text-xs font-semibold text-muted-foreground">{profName(pg.profile)}</div>
                          {pg.items.map((i) => {
                            const low = !!i.counted && i.quantity <= i.minStock;
                            const held = reservedOf({ materialReservations: reservations }, i.id);
                            return (
                              <div key={i.id} className="border-t border-border p-3 text-sm" data-item={i.name}>
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="line-clamp-2 font-medium">{i.name}</div>
                                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                      <span dir="ltr">{[i.itemCode, i.brand].filter(Boolean).join(" · ") || "—"}</span>
                                      {!i.counted && <span className="whitespace-nowrap [&>span]:ms-0"><NotCounted /></span>}
                                    </div>
                                  </div>
                                  <RowMenu
                                    items={[
                                      { label: t("edit"), icon: <Pencil className="me-2 h-4 w-4" />, onSelect: () => { setEditing(i); setOpen(true); } },
                                      { label: t("delete"), icon: <Trash2 className="me-2 h-4 w-4" />, onSelect: () => remove(i.id), destructive: true },
                                    ]}
                                  />
                                </div>
                                <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                                  <div>
                                    <div className="text-muted-foreground">{t("quantity")}</div>
                                    <div className={low ? "font-semibold text-destructive" : "font-medium"} data-qty>{fmtQty(i, i.quantity)}</div>
                                  </div>
                                  <div>
                                    <div className="text-muted-foreground">{rt.free}</div>
                                    <div className="font-medium" data-free>{Math.round((i.quantity - held) * 1000) / 1000}</div>
                                  </div>
                                  <div>
                                    <div className="text-muted-foreground">{t("purchasePrice")}</div>
                                    <div>{fmtMoney(i.purchasePrice)}</div>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="overflow-x-auto border-t border-border">
                      <table className="w-full text-sm">
                        <thead className="text-xs text-muted-foreground bg-muted/30">
                          <tr>
                            <th className="text-start p-3">{t("itemCode")}</th>
                            <th className="text-start p-3">{t("itemName")}</th>
                            <th className="text-start p-3">{t("brand")}</th>
                            <th className="text-start p-3">{t("quantity")}</th>
                            <th className="text-start p-3">{rt.reserved}</th>
                            <th className="text-start p-3">{rt.free}</th>
                            <th className="text-start p-3">{t("purchasePrice")}</th>
                            <th className="text-start p-3">{t("minStock")}</th>
                            <th className="text-start p-3">{t("actions")}</th>
                          </tr>
                        </thead>
                        {g.profiles.map((pg) => (
                          <tbody key={pg.profile} data-profile-group={profName(pg.profile)}>
                            <tr className="border-t border-border bg-muted/50">
                              <td colSpan={9} className="px-3 py-1.5 text-xs font-semibold text-muted-foreground">
                                {profName(pg.profile)} · {pg.items.length}
                              </td>
                            </tr>
                            {pg.items.map((i) => {
                              const low = !!i.counted && i.quantity <= i.minStock;
                              const held = reservedOf({ materialReservations: reservations }, i.id);
                              return (
                                <tr key={i.id} className="border-t border-border" data-item={i.name}>
                                  <td className="p-3 text-muted-foreground" dir="ltr">{i.itemCode || "—"}</td>
                                  <td className="p-3 font-medium">
                                    {i.name}
                                    {!i.counted && <NotCounted />}
                                  </td>
                                  <td className="p-3 text-muted-foreground">{i.brand || "—"}</td>
                                  <td className="p-3">
                                    <span className={low ? "text-destructive font-semibold" : "font-medium"} data-qty>{fmtQty(i, i.quantity)}</span>
                                  </td>
                                  <td className="p-3 text-muted-foreground" data-reserved>
                                    {held ? Math.round(held * 1000) / 1000 : "—"}
                                  </td>
                                  <td className="p-3 font-medium" data-free>
                                    {Math.round((i.quantity - held) * 1000) / 1000}
                                  </td>
                                  <td className="p-3">{fmtMoney(i.purchasePrice)}</td>
                                  <td className="p-3 text-muted-foreground">{i.minStock}</td>
                                  <td className="p-3">
                                    <div className="flex gap-1">
                                      <Button variant="ghost" size="sm" onClick={() => { setEditing(i); setOpen(true); }}>
                                        {t("edit")}
                                      </Button>
                                      <Button variant="ghost" size="icon" onClick={() => remove(i.id)}>
                                        <Trash2 className="h-4 w-4 text-destructive" />
                                      </Button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        ))}
                      </table>
                    </div>
                  ))}
              </div>
            );
          })}
        </div>
      )}

      <ItemDialog open={open} setOpen={setOpen} editing={editing} profiles={profiles} />
      <StocktakeDialog open={countOpen} setOpen={setCountOpen} />
      <ImportDialog open={importOpen} setOpen={setImportOpen} profiles={profiles} />

      {reservations.length > 0 && <ReservationsList />}

      <JobItemsCard />

      {history.length > 0 && (
        <div className="mt-6">
          <h2 className="mb-3 font-semibold">{t("stocktakeHistory")}</h2>
          <div className="card-surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground bg-muted/50">
                <tr>
                  <th className="text-start p-3">{t("date")}</th>
                  <th className="text-start p-3">{t("itemsCounted")}</th>
                  <th className="text-start p-3">{t("itemsWrong")}</th>
                  <th className="text-start p-3">{t("stockVariance")}</th>
                  <th className="text-start p-3">{t("notes")}</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.stocktake.id} className="border-t border-border">
                    <td className="p-3 text-muted-foreground">
                      {fmtDate(h.stocktake.date)}
                    </td>
                    <td className="p-3">{h.itemsCounted}</td>
                    <td className="p-3">{h.itemsWrong}</td>
                    <td
                      className={`p-3 font-semibold ${
                        h.valueDiff < 0 ? "text-destructive" : "text-success"
                      }`}
                    >
                      {h.valueDiff >= 0 ? "+" : "−"}
                      {fmtMoney(Math.abs(h.valueDiff))}
                    </td>
                    <td className="p-3 text-muted-foreground">{h.stocktake.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Count the shelves. Whatever is physically there wins — the app is corrected
 * to match, and the difference is kept (and priced) instead of disappearing.
 * Leave a row blank to say "I didn't count this one": it is left untouched.
 */
function StocktakeDialog({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const t = useT();
  const all = useStore((s) => s.inventory);
  const items = useMemo(() => [...all].sort((a, b) => (a.category ?? "").localeCompare(b.category ?? "") || (a.profile ?? "").localeCompare(b.profile ?? "") || byCodeName(a, b)), [all]);
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState("");
  const [counts, setCounts] = useState<Record<string, string>>({});

  const counted = items
    .map((i) => ({ item: i, raw: counts[i.id] }))
    .filter((x) => x.raw !== undefined && x.raw !== "" && !isNaN(Number(x.raw)))
    .map((x) => ({ item: x.item, countedQty: Number(x.raw) }));

  const variance = counted.reduce(
    (a, c) => a + (c.countedQty - c.item.quantity) * c.item.purchasePrice,
    0,
  );

  const submit = async () => {
    if (counted.length === 0) {
      toast.error(t("nothingCounted"));
      return;
    }
    try {
      await addStocktake({
        date,
        note,
        lines: counted.map((c) => ({
          itemId: c.item.id,
          countedQty: c.countedQty,
        })),
      });
      setCounts({});
      setNote("");
      setOpen(false);
      toast.success(t("save"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("stocktake")}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{t("stocktakeHint")}</p>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>{t("date")}</Label>
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div>
            <Label>{t("notes")}</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>

        <div className="card-surface overflow-x-auto mt-2">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground bg-muted/50">
              <tr>
                <th className="text-start p-3">{t("itemName")}</th>
                <th className="text-start p-3">{t("systemQty")}</th>
                <th className="text-start p-3">{t("countedQty")}</th>
                <th className="text-start p-3">{t("difference")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const raw = counts[i.id];
                const has = raw !== undefined && raw !== "" && !isNaN(Number(raw));
                const diff = has ? Number(raw) - i.quantity : 0;
                return (
                  <tr key={i.id} className="border-t border-border">
                    <td className="p-3 font-medium">{i.name}</td>
                    <td className="p-3 text-muted-foreground">{fmtQty(i, i.quantity)}</td>
                    <td className="p-3">
                      <Input
                        type="number"
                        step={i.unit === BAR ? 1 : 0.001}
                        className="h-8 w-28"
                        value={raw ?? ""}
                        onChange={(e) =>
                          setCounts({ ...counts, [i.id]: e.target.value })
                        }
                      />
                    </td>
                    <td
                      className={`p-3 font-medium ${
                        !has
                          ? "text-muted-foreground"
                          : diff < 0
                            ? "text-destructive"
                            : diff > 0
                              ? "text-success"
                              : ""
                      }`}
                    >
                      {has ? (!i.counted ? t("firstCount") : diff > 0 ? `+${diff}` : diff) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="card-surface p-3">
          <div className="text-xs text-muted-foreground">
            {t("stockVariance")} · {counted.length} {t("itemsCounted")}
          </div>
          <div
            className={`mt-1 text-lg font-bold ${
              variance < 0 ? "text-destructive" : "text-success"
            }`}
          >
            {variance >= 0 ? "+" : "−"}
            {fmtMoney(Math.abs(variance))}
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

function ItemDialog({
  open,
  setOpen,
  editing,
  profiles,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  editing: InventoryItem | null;
  profiles: string[];
}) {
  const t = useT();
  const cats = useStore((s) => s.inventoryCategories);
  const items = useStore((s) => s.inventory);
  // The code (and the unit) follow the profile and category until typed by hand.
  const [autoCode, setAutoCode] = useState(true);
  const [autoUnit, setAutoUnit] = useState(true);
  const codes = useMemo(() => items.filter((i) => i.id !== editing?.id).map((i) => i.itemCode), [items, editing]);
  const [form, setForm] = useState<Omit<InventoryItem, "id">>({
    name: "",
    category: cats[0] ?? "",
    quantity: 0,
    purchasePrice: 0,
    minStock: 0,
    itemCode: "",
    brand: "",
    length: undefined,
    width: undefined,
  });

  useMemo(() => {
    if (editing) {
      const { id, ...rest } = editing;
      setForm({ ...rest, profile: rest.profile ?? GENERAL, unit: rest.unit ?? "" });
      setAutoCode(false);
      setAutoUnit(!rest.unit);
    } else {
      const category = cats[0] ?? "";
      const u = unitFor(category);
      setForm({
        name: "",
        category,
        quantity: 0,
        purchasePrice: 0,
        minStock: 0,
        itemCode: suggestCode(codes, GENERAL, category),
        brand: "",
        length: u.length,
        width: undefined,
        profile: GENERAL,
        unit: u.unit,
      });
      setAutoCode(true);
      setAutoUnit(true);
    }
  }, [editing, open]);

  /** Profile or category changed: a suggested code follows. */
  const setKind = (patch: Partial<Pick<InventoryItem, "profile" | "category">>) =>
    setForm((f) => {
      let next = { ...f, ...patch };
      if (autoCode) next = { ...next, itemCode: suggestCode(codes, next.profile ?? GENERAL, next.category) };
      if (autoUnit && patch.category !== undefined) {
        const u = unitFor(next.category);
        next = { ...next, unit: u.unit, length: u.length ?? (u.unit === BAR ? next.length : undefined) };
      }
      return next;
    });

  const submit = async () => {
    if (!form.name.trim()) return;
    if (codeTaken(items, form.itemCode, editing?.id)) return toast.error(t("itemCodeTaken"));
    if (form.unit === BAR && !Number.isInteger(form.quantity)) return toast.error(t("wholeBarsOnly"));
    try {
      if (editing) {
        await updateInventoryItem(editing.id, form);
      } else {
        await addInventoryItem(form);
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
          <DialogTitle>
            {editing ? t("edit") : t("addInventoryItem")}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>{t("itemName")}</Label>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label>{t("category")}</Label>
              <Select value={form.category} onValueChange={(v) => setKind({ category: v })}>
                <SelectTrigger data-f="category">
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
              <Label>{t("stockProfile")}</Label>
              <Select
                value={form.profile ? form.profile : GENERAL_KEY}
                onValueChange={(v) => setKind({ profile: v === GENERAL_KEY ? GENERAL : v })}
              >
                <SelectTrigger data-f="profile">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {profiles.map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                  <SelectItem value={GENERAL_KEY}>{t("generalProfile")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label>{t("itemCode")}</Label>
              <div className="flex gap-1">
                <Input
                  dir="ltr"
                  data-f="itemCode"
                  value={form.itemCode ?? ""}
                  onChange={(e) => {
                    setAutoCode(false);
                    setForm({ ...form, itemCode: e.target.value });
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  title={t("autoCode")}
                  aria-label={t("autoCode")}
                  data-auto-code
                  onClick={() => {
                    setAutoCode(true);
                    setForm({ ...form, itemCode: suggestCode(codes, form.profile ?? GENERAL, form.category) });
                  }}
                >
                  <Wand2 className="h-4 w-4" />
                </Button>
              </div>
              {codeTaken(items, form.itemCode, editing?.id) && (
                <div className="mt-1 text-xs text-destructive" data-code-taken>
                  {t("itemCodeTaken")}
                </div>
              )}
            </div>
            <div>
              <Label>{t("brand")}</Label>
              <Input
                value={form.brand ?? ""}
                onChange={(e) => setForm({ ...form, brand: e.target.value })}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label>{t("stockUnit")}</Label>
              <Input
                list="stock-units"
                data-f="unit"
                value={form.unit ?? ""}
                onChange={(e) => {
                  setAutoUnit(false);
                  setForm({ ...form, unit: e.target.value.trim() ? e.target.value : "" });
                }}
              />
              <datalist id="stock-units">
                {UNITS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </div>
            <div>
              <Label>{form.unit === BAR ? t("barLength") : t("length")}</Label>
              <Input
                type="number"
                data-f="length"
                value={form.length ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    length:
                      e.target.value === "" ? undefined : Number(e.target.value),
                  })
                }
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label>{t("width")}</Label>
              <Input
                type="number"
                value={form.width ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    width:
                      e.target.value === "" ? undefined : Number(e.target.value),
                  })
                }
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <Label>{t("quantity")}{form.unit ? ` (${form.unit})` : ""}</Label>
              <Input
                type="number"
                data-f="quantity"
                step={form.unit === BAR ? 1 : "any"}
                value={form.quantity}
                onChange={(e) =>
                  setForm({ ...form, quantity: Number(e.target.value) })
                }
              />
            </div>
            <div>
              <Label>{form.unit ? t("pricePerUnit").replace("{unit}", form.unit) : t("purchasePrice")}</Label>
              <Input
                type="number"
                data-f="price"
                value={form.purchasePrice}
                onChange={(e) =>
                  setForm({ ...form, purchasePrice: Number(e.target.value) })
                }
              />
              {isBar(form) && form.purchasePrice > 0 && (
                <div className="mt-1 text-xs text-muted-foreground" data-per-metre>
                  {t("perMetreHint").replace("{p}", fmtMoney(form.purchasePrice / barMetres(form)))}
                </div>
              )}
            </div>
            <div>
              <Label>{t("minStock")}</Label>
              <Input
                type="number"
                value={form.minStock}
                onChange={(e) =>
                  setForm({ ...form, minStock: Number(e.target.value) })
                }
              />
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

type ParsedRow = {
  item: Omit<InventoryItem, "id">;
  status: "ready" | "duplicate" | "error";
  error?: string;
};

const FIELD_ALIASES: Record<string, string[]> = {
  name: ["name", "item name", "الاسم", "اسم الصنف", "الصنف"],
  category: ["category", "التصنيف", "الفئة", "تصنيف"],
  quantity: ["quantity", "qty", "الكمية"],
  purchasePrice: ["purchase price", "average cost", "price", "سعر الشراء", "متوسط التكلفة", "التكلفة", "السعر"],
  minStock: ["min stock", "minimum", "min", "الحد الأدنى"],
  itemCode: ["item code", "code", "sku", "كود الصنف", "الكود", "كود"],
  brand: ["brand", "الماركة", "ماركة", "العلامة التجارية"],
  profile: ["profile", "profile system", "القطاع", "قطاع", "نوع القطاع"],
  unit: ["unit", "الوحدة", "وحدة", "وحده"],
  length: ["length", "length (mm)", "الطول", "الطول (مم)"],
  width: ["width", "width (mm)", "العرض", "العرض (مم)"],
  // Older templates were in centimetres: still read, converted to mm.
  lengthCm: ["length (cm)", "الطول (سم)"],
  widthCm: ["width (cm)", "العرض (سم)"],
};

const cmToMm = (v: number | undefined) => (v == null ? undefined : Math.round(v * 10));

/** "عام" / "general" / empty in a sheet = the general profile. */
const GENERAL_WORDS = ["", "عام", "عامة", "general", "any", "الكل"];

function ImportDialog({
  open,
  setOpen,
  profiles,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  profiles: string[];
}) {
  const t = useT();
  const lang = useLang();
  const cats = useStore((s) => s.inventoryCategories);
  const items = useStore((s) => s.inventory);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [parsed, setParsed] = useState(false);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setRows([]);
    setParsed(false);
    setBusy(false);
  };

  const close = (v: boolean) => {
    if (!v) reset();
    setOpen(v);
  };

  const templateHeaders =
    lang === "ar"
      ? ["الاسم", "التصنيف", "القطاع", "الوحدة", "الكمية", "سعر الشراء", "الحد الأدنى", "كود الصنف", "الماركة", "الطول (مم)", "العرض (مم)"]
      : ["Name", "Category", "Profile", "Unit", "Quantity", "Purchase Price", "Min Stock", "Item Code", "Brand", "Length (mm)", "Width (mm)"];

  const downloadTemplate = () => {
    // Code left empty: one is given on import.
    // Unit and length left empty: taken from the category (بروفايلات → عود 6000 مم).
    const example = ["Example", cats[0] ?? "", profiles[0] ?? "", BAR, 20, 1800, 4, "", "", 6000, ""];
    const ws = XLSX.utils.aoa_to_sheet([templateHeaders, example]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Inventory");
    XLSX.writeFile(wb, "inventory-template.xlsx");
  };

  const num = (v: unknown, def: number | undefined) => {
    if (v == null || v === "") return def;
    const n = Number(v);
    return isNaN(n) ? def : n;
  };

  const onFile = async (file?: File) => {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];
      const headers = (raw[0] ?? []).map((h) => String(h ?? "").trim().toLowerCase());
      const idx: Record<string, number> = {};
      for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
        idx[field] = headers.findIndex((h) => aliases.includes(h));
      }
      const cell = (r: unknown[], f: string) => (idx[f] >= 0 ? r[idx[f]] : undefined);
      const catSet = new Set(cats.map((c) => c.toLowerCase()));
      const existing = new Set(items.map((i) => i.name.trim().toLowerCase()));
      const seen = new Set<string>();
      // Codes so far (stock + earlier rows), so the given ones never repeat.
      const codes: (string | undefined)[] = items.map((i) => i.itemCode);
      const profByLower = new Map(profiles.map((p) => [p.toLowerCase(), p]));
      const out: ParsedRow[] = [];
      for (let i = 1; i < raw.length; i++) {
        const r = raw[i];
        if (!r || r.every((c) => c == null || c === "")) continue;
        const name = String(cell(r, "name") ?? "").trim();
        const rawCat = String(cell(r, "category") ?? "").trim();
        const rawProf = String(cell(r, "profile") ?? "").trim();
        const general = GENERAL_WORDS.includes(rawProf.toLowerCase());
        const profile = general ? GENERAL : (profByLower.get(rawProf.toLowerCase()) ?? rawProf);
        const item: Omit<InventoryItem, "id"> = {
          name,
          category: rawCat || (cats[0] ?? ""),
          quantity: num(cell(r, "quantity"), 0) ?? 0,
          purchasePrice: num(cell(r, "purchasePrice"), 0) ?? 0,
          minStock: num(cell(r, "minStock"), 0) ?? 0,
          itemCode: String(cell(r, "itemCode") ?? "").trim() || undefined,
          brand: String(cell(r, "brand") ?? "").trim() || undefined,
          length: num(cell(r, "length"), undefined) ?? cmToMm(num(cell(r, "lengthCm"), undefined)),
          width: num(cell(r, "width"), undefined) ?? cmToMm(num(cell(r, "widthCm"), undefined)),
          profile,
        };
        // No unit in the sheet: the category's usual one (and bar length).
        const rawUnit = String(cell(r, "unit") ?? "").trim();
        const u = unitFor(item.category);
        item.unit = rawUnit || u.unit;
        if (item.unit === BAR && item.length == null) item.length = u.length;
        const lname = name.toLowerCase();
        let status: ParsedRow["status"] = "ready";
        let error: string | undefined;
        if (!name) {
          status = "error";
          error = t("errMissingName");
        } else if (rawCat && !catSet.has(rawCat.toLowerCase())) {
          status = "error";
          error = t("errUnknownCategory");
        } else if (!general && !profByLower.has(rawProf.toLowerCase())) {
          status = "error";
          error = `${t("errUnknownProfile")} (${rawProf})`;
        } else if (item.unit === BAR && !Number.isInteger(item.quantity)) {
          status = "error";
          error = t("wholeBarsOnly");
        } else if (existing.has(lname) || seen.has(lname)) {
          status = "duplicate";
        } else if (item.itemCode && codes.some((c) => (c ?? "").trim().toLowerCase() === item.itemCode!.toLowerCase())) {
          status = "error";
          error = t("itemCodeTaken");
        }
        if (status === "ready" && !item.itemCode) item.itemCode = suggestCode(codes, profile, item.category);
        if (status === "ready") codes.push(item.itemCode);
        if (status !== "error") seen.add(lname);
        out.push({ item, status, error });
      }
      setRows(out);
      setParsed(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const readyCount = rows.filter((r) => r.status === "ready").length;
  const dupCount = rows.filter((r) => r.status === "duplicate").length;
  const errCount = rows.filter((r) => r.status === "error").length;

  const doImport = async () => {
    const ready = rows.filter((r) => r.status === "ready").map((r) => r.item);
    if (ready.length === 0) return;
    setBusy(true);
    try {
      await addInventoryItemsBulk(ready);
      toast.success(t("importDone"));
      reset();
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const badge = (s: ParsedRow["status"]) =>
    s === "ready"
      ? "text-success"
      : s === "duplicate"
        ? "text-warning"
        : "text-destructive";

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-3xl w-full">
        <DialogHeader>
          <DialogTitle>{t("importFromExcel")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={downloadTemplate}>
              <FileDown className="h-4 w-4 me-1" /> {t("downloadTemplate")}
            </Button>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => onFile(e.target.files?.[0])}
              className="text-sm file:me-2 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-sm"
            />
          </div>

          <p className="text-xs text-muted-foreground">{t("importHint")}</p>

          <div className="text-xs text-muted-foreground">
            {t("allowedCategories")}: {cats.join("، ")}
          </div>
          <div className="text-xs text-muted-foreground" data-allowed-profiles>
            {t("stockProfile")}: {[...profiles, t("generalShort")].join("، ")}
          </div>

          {parsed && (
            <>
              <div className="flex flex-wrap gap-3 text-sm">
                <span className="text-success">
                  {t("ready")}: {readyCount}
                </span>
                <span className="text-warning">
                  {t("duplicates")}: {dupCount}
                </span>
                <span className="text-destructive">
                  {t("errors")}: {errCount}
                </span>
              </div>

              {rows.length === 0 ? (
                <div className="text-sm text-muted-foreground py-4 text-center">
                  {t("noValidRows")}
                </div>
              ) : (
                <div className="max-h-72 overflow-auto card-surface">
                  <table className="w-full text-xs">
                    <thead className="text-muted-foreground bg-muted/50 sticky top-0">
                      <tr>
                        <th className="text-start p-2">{t("itemName")}</th>
                        <th className="text-start p-2">{t("category")}</th>
                        <th className="text-start p-2">{t("stockProfile")}</th>
                        <th className="text-start p-2">{t("quantity")}</th>
                        <th className="text-start p-2">{t("purchasePrice")}</th>
                        <th className="text-start p-2">{t("itemCode")}</th>
                        <th className="text-start p-2">{t("brand")}</th>
                        <th className="text-start p-2">{t("importStatus")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r, i) => (
                        <tr key={i} className="border-t border-border">
                          <td className="p-2 font-medium">{r.item.name || "—"}</td>
                          <td className="p-2 text-muted-foreground">{r.item.category || "—"}</td>
                          <td className="p-2 text-muted-foreground">{r.item.profile || t("generalShort")}</td>
                          <td className="p-2">{fmtQty(r.item, r.item.quantity)}</td>
                          <td className="p-2">{r.item.purchasePrice}</td>
                          <td className="p-2 text-muted-foreground" dir="ltr">{r.item.itemCode || "—"}</td>
                          <td className="p-2 text-muted-foreground">{r.item.brand || "—"}</td>
                          <td className={"p-2 font-medium " + badge(r.status)}>
                            {r.status === "ready"
                              ? t("readyToImport")
                              : r.status === "duplicate"
                                ? t("duplicateSkipped")
                                : r.error ?? t("rowError")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            {t("cancel")}
          </Button>
          <Button onClick={doImport} disabled={busy || readyCount === 0}>
            {t("importItems")}
            {readyCount > 0 ? " (" + readyCount + ")" : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const RES_T = {
  ar: {
    reserved: "محجوز",
    free: "متاح",
    title: "الخامات المحجوزة للشغلانات",
    hint: "بتتحجز من المساعد المالي، وبتتصرف لما التصنيع يبدأ، وبتتفك لوحدها لما التعاقد يخلص أو يتلغي.",
    job: "الشغلانة",
    item: "الصنف",
    requested: "المطلوب",
    short: "ناقص",
    release: "فك الحجز",
    confirmRelease: "تفك حجز الصنف ده من الشغلانة؟",
  },
  en: {
    reserved: "Reserved",
    free: "Available",
    title: "Materials reserved for jobs",
    hint: "Reserved from the money assistant, issued when production starts, and released when the order closes or is cancelled.",
    job: "Job",
    item: "Item",
    requested: "Requested",
    short: "Short",
    release: "Release",
    confirmRelease: "Release this item's reservation for the job?",
  },
} as const;

function ReservationsList() {
  const lang = useLang();
  const rt = RES_T[lang];
  const reservations = useStore((s) => s.materialReservations);
  const items = useStore((s) => s.inventory);
  const orders = useStore((s) => s.orders);
  const customers = useStore((s) => s.customers);
  const [busy, setBusy] = useState<string | null>(null);
  const release = async (id: string) => {
    if (!(await confirmDialog(rt.confirmRelease))) return;
    setBusy(id);
    try {
      await releaseReservation(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return (
    <div className="mt-6" data-reservations>
      <h2 className="font-semibold">{rt.title}</h2>
      <p className="mb-3 text-xs text-muted-foreground">{rt.hint}</p>
      <div className="card-surface overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground bg-muted/50">
            <tr>
              <th className="text-start p-3">{rt.job}</th>
              <th className="text-start p-3">{rt.item}</th>
              <th className="text-start p-3">{rt.requested}</th>
              <th className="text-start p-3">{rt.reserved}</th>
              <th className="text-start p-3">{rt.short}</th>
              <th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {reservations.map((r) => {
              const o = orders.find((x) => x.id === r.orderId);
              const c = o ? customers.find((x) => x.id === o.customerId) : undefined;
              const short = r3(r.requested - r.reserved);
              const it = items.find((i) => i.id === r.itemId);
              return (
                <tr key={r.id} className="border-t border-border" data-reservation={r.id}>
                  <td className="p-3">
                    {o ? `${o.number}${c ? ` — ${c.name}` : ""}` : "—"}
                  </td>
                  <td className="p-3 font-medium">{items.find((i) => i.id === r.itemId)?.name ?? "—"}</td>
                  <td className="p-3">{fmtQty(it, r.requested)}</td>
                  <td className="p-3">{fmtQty(it, r.reserved)}</td>
                  <td className={`p-3 ${short > 0 ? "text-destructive font-semibold" : "text-muted-foreground"}`}>
                    {short > 0 ? fmtQty(it, short) : "—"}
                  </td>
                  <td className="p-3 text-end">
                    <Button variant="ghost" size="sm" disabled={busy === r.id} onClick={() => release(r.id)}>
                      {rt.release}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** An item nobody counted yet (0071): issued below zero, balance = bought − issued. */
function NotCounted() {
  const t = useT();
  return (
    <span className="ms-1.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground" title={t("notCountedHint")} data-not-counted>
      {t("notCounted")}
    </span>
  );
}
