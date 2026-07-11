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
  const tones: Record<string, string> = {
    default: "",
    primary: "border-primary/30",
    success: "border-success/30",
    warning: "border-warning/40",
    destructive: "border-destructive/30",
    info: "border-info/30",
  };
  const dots: Record<string, string> = {
    default: "bg-muted-foreground",
    primary: "bg-primary",
    success: "bg-success",
    warning: "bg-warning",
    destructive: "bg-destructive",
    info: "bg-info",
  };
  return (
    <div className={cn("card-surface p-4", tones[tone])}>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className={cn("h-1.5 w-1.5 rounded-full", dots[tone])} />
        {label}
      </div>
      <div className="mt-2 text-2xl font-bold tracking-tight">{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}
