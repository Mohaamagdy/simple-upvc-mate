import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { fmtMoney, startOfMonth, startOfWeek } from "@/lib/format";
import { PageHeader, StatCard } from "@/components/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Range = "today" | "week" | "month" | "custom";

export const Route = createFileRoute("/reports")({
  component: Reports,
});

function Reports() {
  const t = useT();
  const s = useStore((x) => x);
  const [range, setRange] = useState<Range>("month");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const { start, end } = useMemo(() => {
    const now = new Date();
    if (range === "today") {
      const st = new Date(now);
      st.setHours(0, 0, 0, 0);
      return { start: st, end: new Date() };
    }
    if (range === "week") return { start: startOfWeek(), end: new Date() };
    if (range === "month") return { start: startOfMonth(), end: new Date() };
    return {
      start: from ? new Date(from) : new Date(0),
      end: to ? new Date(to + "T23:59:59") : new Date(),
    };
  }, [range, from, to]);

  const inR = (d: string) => {
    const x = new Date(d);
    return x >= start && x <= end;
  };

  const orders = s.orders.filter(
    (o) => inR(o.date) && o.status !== "cancelled",
  );
  const purchases = s.purchases.filter((p) => inR(p.date));
  const expenses = s.expenses.filter((e) => inR(e.date));
  const payments = s.payments.filter((p) => inR(p.date));

  const sales = orders.reduce((a, o) => a + o.total, 0);
  const purchTotal = purchases.reduce((a, p) => a + p.total, 0);
  const expTotal = expenses.reduce((a, e) => a + e.amount, 0);
  const collected = payments.reduce((a, p) => a + p.amount, 0);
  const inventoryValue = s.inventory.reduce(
    (a, i) => a + i.quantity * i.purchasePrice,
    0,
  );
  const netProfit = sales - expTotal;

  const custBalances = s.customers.map((c) => {
    const os = s.orders.filter(
      (o) => o.customerId === c.id && o.status !== "cancelled",
    );
    const total = os.reduce((a, o) => a + o.total, 0);
    const paid = os.reduce((a, o) => a + o.paid, 0);
    return { c, total, paid, rem: total - paid };
  });
  const supBalances = s.suppliers.map((c) => {
    const ps = s.purchases.filter((p) => p.supplierId === c.id);
    const total = ps.reduce((a, p) => a + p.total, 0);
    const paid = ps.reduce((a, p) => a + p.paid, 0);
    return { c, total, paid, rem: total - paid };
  });

  return (
    <div>
      <PageHeader title={t("reports")} />

      <div className="card-surface p-3 mb-4 flex flex-wrap gap-2 items-end">
        {(["today", "week", "month", "custom"] as Range[]).map((r) => (
          <Button
            key={r}
            variant={range === r ? "default" : "outline"}
            size="sm"
            onClick={() => setRange(r)}
          >
            {t(r === "week" ? "thisWeek" : r === "month" ? "thisMonth" : r === "today" ? "today" : "custom")}
          </Button>
        ))}
        {range === "custom" && (
          <>
            <div>
              <Label className="text-xs">{t("from")}</Label>
              <Input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </div>
            <div>
              <Label className="text-xs">{t("to")}</Label>
              <Input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </div>
          </>
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
        <StatCard label={t("salesReport")} value={fmtMoney(sales)} tone="primary" />
        <StatCard label={t("purchasesReport")} value={fmtMoney(purchTotal)} tone="info" />
        <StatCard label={t("expensesReport")} value={fmtMoney(expTotal)} tone="warning" />
        <StatCard label={t("totalCollections")} value={fmtMoney(collected)} tone="success" />
        <StatCard label={t("inventoryValue")} value={fmtMoney(inventoryValue)} />
        <StatCard
          label={t("netProfitReport")}
          value={fmtMoney(netProfit)}
          tone={netProfit >= 0 ? "success" : "destructive"}
        />
      </div>

      <div className="grid lg:grid-cols-2 gap-4 mt-6">
        <div className="card-surface p-4">
          <h2 className="font-semibold mb-3">{t("customerBalances")}</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="text-start py-2">{t("name")}</th>
                  <th className="text-start py-2">{t("total")}</th>
                  <th className="text-start py-2">{t("paid")}</th>
                  <th className="text-start py-2">{t("remaining")}</th>
                </tr>
              </thead>
              <tbody>
                {custBalances.map((b) => (
                  <tr key={b.c.id} className="border-t border-border">
                    <td className="py-2">{b.c.name}</td>
                    <td className="py-2">{fmtMoney(b.total)}</td>
                    <td className="py-2 text-success">{fmtMoney(b.paid)}</td>
                    <td className="py-2 text-destructive">{fmtMoney(b.rem)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card-surface p-4">
          <h2 className="font-semibold mb-3">{t("supplierBalances")}</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="text-start py-2">{t("name")}</th>
                  <th className="text-start py-2">{t("total")}</th>
                  <th className="text-start py-2">{t("paid")}</th>
                  <th className="text-start py-2">{t("remaining")}</th>
                </tr>
              </thead>
              <tbody>
                {supBalances.map((b) => (
                  <tr key={b.c.id} className="border-t border-border">
                    <td className="py-2">{b.c.name}</td>
                    <td className="py-2">{fmtMoney(b.total)}</td>
                    <td className="py-2 text-success">{fmtMoney(b.paid)}</td>
                    <td className="py-2 text-destructive">{fmtMoney(b.rem)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
