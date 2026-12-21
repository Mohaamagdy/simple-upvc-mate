import { useState, type ReactNode } from "react";
import { Eye, Printer } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/lib/i18n";
import { open as openPrint } from "@/lib/print-docs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * A receipt / voucher shown read-only inside the app: the same page that
 * prints, without its auto-print script and with no way to change anything.
 * It opens whatever the state of the job or the month (closed or not).
 * Printing it is one more press, in its own window.
 */
const noAutoPrint = (html: string) => html.replace(/<script[\s\S]*?<\/script>/gi, "");

export function ViewDocButton({
  title,
  html,
  children,
  size = "sm",
}: {
  title: string;
  /** Built when pressed, so the page reads the latest data. */
  html: () => string | null;
  children?: ReactNode;
  size?: "sm" | "icon";
}) {
  const t = useT();
  const [doc, setDoc] = useState<string | null>(null);
  const show = () => {
    const h = html();
    if (!h) {
      toast.error(t("docNotAvailable"));
      return;
    }
    setDoc(h);
  };
  return (
    <>
      <Button
        size={size}
        variant="outline"
        className={size === "icon" ? "h-8 w-8" : undefined}
        onClick={show}
        title={t("viewDoc")}
        aria-label={`${t("viewDoc")} ${title}`}
        data-view-doc={title}
      >
        <Eye className={size === "icon" ? "h-4 w-4" : "h-3.5 w-3.5 me-1"} />
        {size === "icon" ? null : (children ?? title)}
      </Button>
      <Dialog open={doc !== null} onOpenChange={(o) => !o && setDoc(null)}>
        <DialogContent className="flex max-h-[95dvh] max-w-3xl flex-col gap-3" data-doc-viewer>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          {doc !== null && (
            <iframe
              title={title}
              sandbox=""
              srcDoc={noAutoPrint(doc)}
              className="min-h-[60dvh] w-full flex-1 rounded-md border bg-white"
            />
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDoc(null)}>
              {t("back")}
            </Button>
            <Button
              onClick={() => {
                if (doc && !openPrint(doc)) toast.error(t("popupBlocked"));
              }}
            >
              <Printer className="h-4 w-4 me-1" /> {t("print")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
