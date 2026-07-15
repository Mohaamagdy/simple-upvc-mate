import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

// A styled, RTL-aware replacement for the browser's window.confirm().
// Call confirmDialog(message) from anywhere; it resolves true/false once the
// user answers. <ConfirmHost/> is mounted once at the app root and renders the
// actual dialog. If the host isn't mounted, we fall back to window.confirm so
// a prompt is never silently skipped.

type Request = { message: string; resolve: (ok: boolean) => void };

let deliver: ((req: Request) => void) | null = null;

export function confirmDialog(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (deliver) deliver({ message, resolve });
    else resolve(window.confirm(message));
  });
}

export function ConfirmHost() {
  const t = useT();
  const [request, setRequest] = useState<Request | null>(null);

  useEffect(() => {
    deliver = (req) => setRequest(req);
    return () => {
      deliver = null;
    };
  }, []);

  const answer = (ok: boolean) => {
    request?.resolve(ok);
    setRequest(null);
  };

  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) answer(false);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{request?.message}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => answer(false)}>
            {t("cancel")}
          </AlertDialogCancel>
          <AlertDialogAction onClick={() => answer(true)}>
            {t("confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
