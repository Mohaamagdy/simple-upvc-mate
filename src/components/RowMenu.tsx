import type { ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n";

export interface RowMenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
}

/** The three-dots menu on a phone card: actions that would crowd the card (edit, delete…). */
export function RowMenu({ items, className = "" }: { items: RowMenuItem[]; className?: string }) {
  const t = useT();
  if (items.length === 0) return null;
  return (
    <div className={`shrink-0 ${className}`} onClick={(e) => e.stopPropagation()}>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="h-11 w-11" aria-label={t("actions")}>
            <MoreHorizontal className="h-5 w-5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          {items.map((it) => (
            <DropdownMenuItem
              key={it.label}
              className={`min-h-11 ${it.destructive ? "text-destructive" : ""}`}
              onSelect={it.onSelect}
            >
              {it.icon}
              {it.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
