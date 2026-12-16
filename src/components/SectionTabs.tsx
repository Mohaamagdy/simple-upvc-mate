import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

export interface SectionTab {
  /** A stable id (tests use data-tab). */
  id: string;
  label: string;
  to: string;
  search?: Record<string, string>;
  active: boolean;
}

/**
 * Tabs across the top of a page that joins several pages (or report parts)
 * under one side-nav entry. Each tab is a link, so a tab can be shared or
 * bookmarked and the browser's back button works.
 */
export function SectionTabs({ tabs }: { tabs: SectionTab[] }) {
  if (tabs.length < 2) return null;
  return (
    <nav className="mb-4 -mt-1 flex gap-1 overflow-x-auto border-b border-border" data-section-tabs>
      {tabs.map((tb) => (
        <Link
          key={tb.id}
          to={tb.to}
          search={tb.search ?? {}}
          data-tab={tb.id}
          aria-current={tb.active ? "page" : undefined}
          className={cn(
            "-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors",
            tb.active
              ? "border-[color:var(--brand-gold)] font-semibold text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {tb.label}
        </Link>
      ))}
    </nav>
  );
}
