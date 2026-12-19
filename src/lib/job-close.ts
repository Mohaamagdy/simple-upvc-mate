import type { AppState, JobCloseSnapshot, Order } from "./types";
import { orderCost } from "./finance";
import { jobLabor, jobOperatingCost, operatingRate, productionTechIds } from "./operating-cost";

/**
 * Closing a job (0066). A partner closes an installed job; the figures that
 * would otherwise drift are frozen in a snapshot: the expected cost (it reads
 * today's warehouse prices) and the running-cost rate (a rolling three-month
 * window). The actual cost cannot drift: once closed, the database refuses new
 * cost on it from anyone but a partner. Labor is the one live figure: until the
 * month the job was produced has its payroll, it is an estimate.
 */

/** Installed and not closed yet. */
export const canCloseJob = (o: Order) => o.status === "completed" && !o.closedAt;

export function buildCloseSnapshot(s: AppState, o: Order): JobCloseSnapshot {
  const c = orderCost(s, o.id);
  const op = operatingRate(s);
  const share = jobOperatingCost(s, { ...o, closedAt: null, closeSnapshot: null }, op, c.grossProfit);
  const labor = share?.labor ?? null;
  return {
    revenue: o.total,
    paid: o.paid,
    spent: c.spent,
    materialsCost: c.materialsCost,
    directPurchasesCost: c.directPurchasesCost,
    serviceCost: c.serviceCost,
    expensesCost: c.expensesCost,
    openingCost: c.openingCost,
    expectedTotal: c.expected?.total ?? 0,
    expectedMaterials: c.expected?.materials ?? 0,
    expectedGlass: c.expected?.glass ?? 0,
    expectedFromFile: !!c.expected?.fromFile,
    overheadRate: share?.overheadRate ?? null,
    overhead: share?.overhead ?? 0,
    overheadHasWages: share?.overheadHasWages ?? op.overheadHasWages,
    area: o.totalArea ?? 0,
    laborAtClose: labor ? labor.amount : null,
    laborFinalAtClose: !!labor?.final,
  };
}

export interface JobFinal {
  closed: boolean;
  revenue: number;
  paid: number;
  owed: number;
  materials: number;
  /** Bill lines from service suppliers (transport, installers) and job expenses. */
  services: number;
  spent: number;
  expectedTotal: number;
  expectedMaterials: number;
  expectedGlass: number;
  expectedFromFile: boolean;
  /** Materials actual − expected (positive = over). Null without an expected cost. */
  materialsDiff: number | null;
  area: number;
  labor: ReturnType<typeof jobLabor>;
  overhead: number;
  overheadRate: number | null;
  overheadHasWages: boolean;
  /** No technician is marked yet: wages sit inside the running cost. */
  noTechs: boolean;
  netProfit: number;
  netMargin: number;
}

/** The closing card's figures: the snapshot once closed, live before. */
export function jobFinal(s: AppState, o: Order): JobFinal {
  const snap = o.closedAt ? o.closeSnapshot : null;
  const live = snap ? null : orderCost(s, o.id);
  const v = snap ?? {
    revenue: o.total,
    paid: o.paid,
    spent: live!.spent,
    materialsCost: live!.materialsCost,
    directPurchasesCost: live!.directPurchasesCost,
    serviceCost: live!.serviceCost,
    expensesCost: live!.expensesCost,
    openingCost: live!.openingCost,
    expectedTotal: live!.expected?.total ?? 0,
    expectedMaterials: live!.expected?.materials ?? 0,
    expectedGlass: live!.expected?.glass ?? 0,
    expectedFromFile: !!live!.expected?.fromFile,
  };
  const materials = v.materialsCost + v.directPurchasesCost - v.serviceCost + v.openingCost;
  const services = v.serviceCost + v.expensesCost;
  const share = jobOperatingCost(s, o, operatingRate(s), v.revenue - v.spent);
  const operating = share?.operating ?? 0;
  const netProfit = v.revenue - v.spent - operating;
  return {
    closed: !!snap,
    revenue: v.revenue,
    paid: o.paid,
    owed: Math.max(0, v.revenue - o.paid),
    materials,
    services,
    spent: v.spent,
    expectedTotal: v.expectedTotal,
    expectedMaterials: v.expectedMaterials,
    expectedGlass: v.expectedGlass,
    expectedFromFile: v.expectedFromFile,
    materialsDiff: v.expectedTotal > 0 ? materials - v.expectedTotal : null,
    area: o.totalArea ?? 0,
    labor: share?.labor ?? null,
    overhead: share?.overhead ?? 0,
    overheadRate: share?.overheadRate ?? null,
    overheadHasWages: share?.overheadHasWages ?? true,
    noTechs: productionTechIds(s).size === 0,
    netProfit,
    netMargin: v.revenue > 0 ? netProfit / v.revenue : 0,
  };
}
