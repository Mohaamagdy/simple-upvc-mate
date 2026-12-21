import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 mb-6">
      <div className="min-w-0">
        <h1 className="truncate text-2xl sm:text-[28px] font-bold tracking-tight text-foreground">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-sm text-muted-foreground truncate">{subtitle}</p>
        )}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="text-center py-12 text-muted-foreground text-sm">
      {children}
    </div>
  );
}

type LucideLike = ComponentType<{ className?: string }>;

/** "222,000.00 ج.م" → number and unit; anything else is kept whole. */
export function splitUnit(value: string): { num: string; unit: string } {
  const m = String(value).match(/^([−+-]?[\d.,]+%?)\s+([^\d\s][^\d]{0,7})$/);
  return m ? { num: m[1], unit: m[2] } : { num: value, unit: "" };
}

export function StatCard({
  label,
  value,
  hint,
  tone = "default",
  icon: Icon,
  trend,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "primary" | "success" | "warning" | "destructive" | "info";
  icon?: LucideLike;
  trend?: { value: string; direction?: "up" | "down" };
}) {
  const valueTone: Record<string, string> = {
    default: "text-foreground",
    primary: "text-[color:var(--brand-gold)]",
    success: "text-success",
    warning: "text-[color:var(--brand-gold)]",
    destructive: "text-destructive",
    info: "text-foreground",
  };
  const split = splitUnit(value);
  const trendDir = trend?.direction ?? "up";
  const trendClass =
    trendDir === "up"
      ? "text-success bg-success/10"
      : "text-destructive bg-destructive/10";
  return (
    <div className="@container card-surface p-4 sm:p-6 flex flex-col gap-3 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <div className="kpi-label">{label}</div>
        {Icon && (
          <div className="h-8 w-8 rounded-md bg-muted flex items-center justify-center text-muted-foreground">
            <Icon className="h-4 w-4" />
          </div>
        )}
      </div>
      {/* The number shrinks with the card and keeps its unit (ج.م, طن…) small beside it, never on a line of its own. */}
      <div
        data-kpi-value
        className={cn(
          "font-bold tracking-[-0.02em] [font-variant-numeric:tabular-nums] flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-[clamp(0.9rem,13cqw,2rem)] leading-none",
          valueTone[tone],
        )}
      >
        <span className="whitespace-nowrap" dir={split.unit ? "ltr" : undefined}>{split.num}</span>
        {split.unit && <span className="text-[0.5em] font-semibold opacity-70 whitespace-nowrap">{split.unit}</span>}
      </div>
      <div className="flex items-center gap-2 min-h-[18px]">
        {trend && (
          <span
            className={cn(
              "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
              trendClass,
            )}
          >
            {trendDir === "up" ? "↑" : "↓"} {trend.value}
          </span>
        )}
        {hint && (
          <div className="text-xs text-muted-foreground truncate">{hint}</div>
        )}
      </div>
    </div>
  );
}

/** A titled card: one part of the invoice. */
export function Section({ title, hint, action, flush = false, children, ...rest }: { title: string; hint?: string; action?: ReactNode; flush?: boolean; children: ReactNode } & Record<`data-${string}`, unknown>) {
  return (
    <section className="card-surface" {...rest}>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-lg border-b bg-muted/40 px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      <div className={flush ? "" : "p-4"}>{children}</div>
    </section>
  );
}

/**
 * Phones only: the page's figures in one small card (the StatCards stay on wider screens,
 * wrap them in `hidden md:grid`).
 */
export function MobileStats({
  items,
  cols,
}: {
  items: { label: string; value: string; tone?: "default" | "success" | "warning" | "destructive" }[];
  cols?: 2 | 3 | 4;
}) {
  const tone: Record<string, string> = {
    default: "text-foreground",
    success: "text-success",
    warning: "text-[color:var(--brand-gold)]",
    destructive: "text-destructive",
  };
  const n = cols ?? (items.length >= 4 ? 2 : (items.length as 2 | 3));
  const grid = n === 4 ? "grid-cols-4" : n === 3 ? "grid-cols-3" : "grid-cols-2";
  return (
    <div className={cn("card-surface grid gap-2 p-3 md:hidden", grid)} data-mobile-stats>
      {items.map((it) => (
        <div key={it.label} className="min-w-0">
          <div className="truncate text-[11px] text-muted-foreground">{it.label}</div>
          <div className={cn("truncate text-sm font-bold [font-variant-numeric:tabular-nums]", tone[it.tone ?? "default"])}>
            {it.value}
          </div>
        </div>
      ))}
    </div>
  );
}
