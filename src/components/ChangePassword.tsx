import { useState } from "react";
import { toast } from "sonner";
import { useT } from "@/lib/i18n";
import { changeOwnPassword } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Any signed-in user changes their own password (current one required). */
export function ChangePasswordDialog({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const t = useT();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const close = (v: boolean) => {
    setOpen(v);
    if (!v) {
      setCurrent("");
      setNext("");
      setConfirm("");
    }
  };

  const submit = async () => {
    if (next.length < 8) return void toast.error(t("passwordMin8"));
    if (next !== confirm) return void toast.error(t("passwordsDontMatch"));
    setBusy(true);
    try {
      await changeOwnPassword(current, next);
      toast.success(t("passwordChanged"));
      close(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("changePassword")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>{t("currentPassword")}</Label>
            <Input type="password" dir="ltr" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </div>
          <div>
            <Label>{t("newPassword")}</Label>
            <Input type="password" dir="ltr" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
            <p className="mt-1 text-xs text-muted-foreground">{t("passwordMin8")}</p>
          </div>
          <div>
            <Label>{t("confirmPassword")}</Label>
            <Input type="password" dir="ltr" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>{t("cancel")}</Button>
          <Button onClick={() => void submit()} disabled={busy || !current || !next}>{t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
