import { useState } from "react";
import { Check, Eye, Pencil, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { deletePayment, reviewPayment, updatePendingPayment } from "@/lib/db";
import { confirmDialog } from "@/lib/confirm";
import { EditPendingPayment, runApproval } from "@/components/PendingApprovals";
import { fmtDate, fmtMoney } from "@/lib/format";
import type { Payment } from "@/lib/types";
import { AccountSelect } from "@/components/AccountSelect";
import { PaymentFilesButton } from "@/components/AttachmentsPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Partner or accountant: the people who may confirm or reject money. */
export function useIsMoneyUser() {
  const { profile } = useAuth();
  return profile?.role === "partner" || profile?.role === "accountant";
}

/**
 * One sales-recorded payment: pending or rejected.
 * Money users get Confirm (choose the account it landed in) and Reject (reason).
 * Everyone else sees its state only.
 */
export function PaymentRequestRow({
  payment,
  showOrder = false,
  onOpen,
}: {
  payment: Payment;
  showOrder?: boolean;
  /** Opens the payment read-only (payments page). */
  onOpen?: () => void;
}) {
  const t = useT();
  const canReview = useIsMoneyUser();
  const users = useStore((s) => s.users);
  const orders = useStore((s) => s.orders);
  const customers = useStore((s) => s.customers);
  const [mode, setMode] = useState<"idle" | "confirm" | "reject">("idle");
  // A collection a partner / accountant recorded already says where the money is (0075).
  const [accountId, setAccountId] = useState<string | null>(payment.accountId ?? null);
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const pending = payment.status === "pending";
  const by = users.find((u) => u.id === payment.createdBy)?.name;
  const order = orders.find((o) => o.id === payment.orderId);
  const customer = customers.find((c) => c.id === order?.customerId);

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      setMode("idle");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = () => {
    if (!accountId) {
      toast.error(t("chooseAccount"));
      return;
    }
    return run(
      () => reviewPayment(payment.id, { approve: true, accountId }),
      t("paymentConfirmed"),
    );
  };

  const reject = () => {
    if (!reason.trim()) {
      toast.error(t("rejectionReasonRequired"));
      return;
    }
    return run(
      () => reviewPayment(payment.id, { approve: false, reason: reason.trim() }),
      t("paymentRejected"),
    );
  };

  return (
    <li
      className={
        "rounded-lg border p-3 text-sm " +
        (pending ? "border-amber-300 bg-amber-50/60 dark:bg-amber-950/20" : "opacity-75")
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className={"font-medium " + (pending ? "" : "line-through")}>
              {fmtMoney(payment.amount)}
            </span>
            <span
              className={
                "rounded-full px-2 py-0.5 text-[11px] font-semibold " +
                (pending
                  ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                  : "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-200")
              }
            >
              {pending ? t("paymentStatusPending") : t("paymentStatusRejected")}
            </span>
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {showOrder && order ? `#${order.number} · ${customer?.name ?? "—"} · ` : ""}
            {fmtDate(payment.date)}
            {by ? ` · ${t("recordedBy")}: ${by}` : ""}
            {payment.note ? ` · ${payment.note}` : ""}
          </div>
          {!pending && payment.rejectionReason && (
            <div className="mt-1 text-xs text-red-700 dark:text-red-300">
              {t("rejectionReasonPrompt")}: {payment.rejectionReason}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5">
        {onOpen && (
          <Button size="icon" variant="ghost" title={t("pvOpen")} aria-label={t("pvOpen")} onClick={onOpen} data-open-payment>
            <Eye className="h-4 w-4" />
          </Button>
        )}
        <PaymentFilesButton target={{ paymentId: payment.id }} />
        {pending && canReview && mode === "idle" && (
          <>
            <Button size="icon" variant="ghost" aria-label={t("apEdit")} title={t("apEdit")} onClick={() => setEditing(true)}>
              <Pencil className="h-4 w-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("delete")}
              title={t("delete")}
              onClick={async () => {
                if (await confirmDialog(t("apDeleteConfirm"))) await runApproval(() => deletePayment(payment.id), t("delete"), t);
              }}
            >
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          </>
        )}
        {pending && canReview && mode === "idle" && (
          <div className="flex gap-1.5">
            <Button size="sm" onClick={() => setMode("confirm")}>
              <Check className="h-4 w-4 me-1" /> {t("confirmPayment")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setMode("reject")}>
              <X className="h-4 w-4 me-1" /> {t("rejectPayment")}
            </Button>
          </div>
        )}
        </div>
      </div>

      {mode === "confirm" && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-[200px] flex-1">
            <AccountSelect label={t("receivedIn")} value={accountId} onChange={setAccountId} />
          </div>
          <Button size="sm" disabled={busy} onClick={confirm}>{t("confirmPayment")}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMode("idle")}>{t("cancel")}</Button>
        </div>
      )}
      {mode === "reject" && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Input
            className="min-w-[200px] flex-1"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("rejectionReasonPrompt")}
          />
          <Button size="sm" variant="destructive" disabled={busy} onClick={reject}>{t("rejectPayment")}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMode("idle")}>{t("cancel")}</Button>
        </div>
      )}
      <EditPendingPayment
        target={editing ? payment : null}
        onClose={() => setEditing(false)}
        save={(p) => updatePendingPayment(payment.id, p)}
        accountLabel={t("receivedIn")}
      />
    </li>
  );
}
