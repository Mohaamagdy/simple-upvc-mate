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
    // A segmented bar: the open tab filled gold, the others plain on grey. No
    // negative margins, so the bar never overflows into a stray scrollbar.
    <nav className="mb-5 max-w-full overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-section-tabs>
      <div className="inline-flex gap-1 rounded-xl border border-border bg-muted p-1 shadow-sm">
        {tabs.map((tb) => (
          <Link
            key={tb.id}
            to={tb.to}
            search={tb.search ?? {}}
            data-tab={tb.id}
            aria-current={tb.active ? "page" : undefined}
            className={cn(
              "whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition-colors",
              tb.active
                ? "bg-primary text-primary-foreground shadow"
                : "text-foreground/70 hover:bg-background hover:text-foreground",
            )}
          >
            {tb.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
