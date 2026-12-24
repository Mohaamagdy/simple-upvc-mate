import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";

/** Under a long list: how many are drawn out of how many, and the button for the next ones. */
export function ShowMore({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  const t = useT();
  if (total === 0) return null;
  const rest = shown < total;
  return (
    <div className="mt-4 flex flex-col items-center gap-2 text-sm text-muted-foreground" data-list-count={total}>
      {rest && (
        <Button variant="outline" className="h-11 w-full sm:w-auto sm:min-w-56" onClick={onMore} data-show-more>
          <ChevronDown className="h-4 w-4 me-1" /> {t("showMore")}
        </Button>
      )}
      <span>{rest ? t("shownOf").replace("{shown}", String(shown)).replace("{total}", String(total)) : `${t("totalCount")}: ${total}`}</span>
    </div>
  );
}
