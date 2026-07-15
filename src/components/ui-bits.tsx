import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  action,
}: {
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 mb-5">
      <h1 className="truncate text-xl sm:text-2xl font-bold tracking-tight">
        {title}
      </h1>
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

export function StatCard({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "primary" | "success" | "warning" | "destructive" | "info";
}) {
  const valueTone: Record<string, string> = {
    default: "text-foreground",
    primary: "text-[color:var(--brand-gold)]",
    success: "text-success",
    warning: "text-[color:var(--brand-gold)]",
    destructive: "text-destructive",
    info: "text-foreground",
  };
  return (
    <div className="card-surface p-5">
      <div className="kpi-label">{label}</div>
      <div
        className={cn(
          "kpi-value mt-2 text-3xl sm:text-4xl",
          valueTone[tone],
        )}
      >
        {value}
      </div>
      {hint && (
        <div className="mt-2 text-xs text-muted-foreground">{hint}</div>
      )}
    </div>
  );
}
