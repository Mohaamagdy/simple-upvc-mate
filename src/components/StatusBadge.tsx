import type { OrderStatus } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const styles: Record<OrderStatus, string> = {
  quotation: "bg-muted text-foreground border-border",
  rejected: "bg-destructive/10 text-destructive border-destructive/25",
  approved: "bg-info/15 text-info border-info/30",
  in_production: "bg-warning/20 text-warning-foreground border-warning/40",
  ready_for_installation: "bg-chart-5/15 text-chart-5 border-chart-5/30",
  installing: "bg-primary/15 text-primary border-primary/30",
  completed: "bg-success/15 text-success border-success/30",
  cancelled: "bg-destructive/15 text-destructive border-destructive/30",
};

export function StatusBadge({ status }: { status: OrderStatus }) {
  const t = useT();
  return (
    <Badge
      variant="outline"
      className={cn("font-medium", styles[status])}
    >
      {t(status as any)}
    </Badge>
  );
}
