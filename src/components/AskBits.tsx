/** Small pieces the money assistant's answer cards share. */
import type { ReactNode } from "react";

export const small = "text-xs text-muted-foreground";
export const good = "rounded-md bg-emerald-50 px-2 py-1.5 font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400";
export const bad = "rounded-md bg-red-50 px-2 py-1.5 font-semibold text-destructive dark:bg-red-950/40";
export const warn = "text-xs text-amber-700 dark:text-amber-400";
export const box = "space-y-3 whitespace-normal";
export const m2 = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });

export function Row({ label, value, strong, k }: { label: ReactNode; value: ReactNode; strong?: boolean; k?: string }) {
  return (
    <div data-row={k} className={`flex items-baseline justify-between gap-3 ${strong ? "font-semibold" : ""}`}>
      <span className="min-w-0">{label}</span>
      <span dir="ltr" className="shrink-0 whitespace-nowrap">
        {value}
      </span>
    </div>
  );
}

export function Part({ title, children, k }: { title: ReactNode; children: ReactNode; k?: string }) {
  return (
    <div data-part={k} className="space-y-1 border-t border-border pt-2">
      <div className="font-semibold">{title}</div>
      {children}
    </div>
  );
}
