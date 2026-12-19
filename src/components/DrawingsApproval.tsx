import { useState } from "react";
import { BadgeCheck, Link2, MessageSquareWarning, ShieldAlert, Send } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { createDrawingShare } from "@/lib/db";
import { waLink } from "@/lib/money-extras";
import { fmtDate } from "@/lib/format";
import { useLang } from "@/lib/i18n";
import { QUOTE_T, type QuoteTKey } from "@/lib/i18n-quote";
import { Button } from "@/components/ui/button";
import type { DrawingShare, Order } from "@/lib/types";

/** The newest approval link of a job (0067). */
export const latestShare = (shares: DrawingShare[], orderId: string) => shares.find((x) => x.orderId === orderId) ?? null;

const hasMobile = (mobile: string | undefined | null) => (mobile ?? "").replace(/\D/g, "").length >= 4;

const day = (iso: string) => fmtDate(iso.slice(0, 10));

/**
 * Where the customer's approval stands (0067): who confirmed the drawings, a
 * change they asked for, a link waiting for them, and a red mark when the
 * approval came from a browser signed in to the app.
 */
export function DrawingsApprovalStatus({ order }: { order: Order }) {
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const shares = useStore((x) => x.drawingShares);
  const users = useStore((x) => x.users);
  const sh = latestShare(shares, order.id);
  const staffName = sh?.staffUser ? (users.find((u) => u.id === sh.staffUser)?.name ?? "—") : null;

  const rows: React.ReactNode[] = [];
  if (order.drawingsConfirmedAt && order.drawingsConfirmedVia === "customer") {
    rows.push(
      <div key="by" className="flex items-center gap-1.5 text-emerald-700" data-drawings-by-customer>
        <BadgeCheck className="h-4 w-4 shrink-0" />
        {tq("approvalByCustomer").replace("{name}", order.drawingsCustomerName ?? "").replace("{date}", day(order.drawingsConfirmedAt))}
      </div>,
    );
  }
  if (sh && sh.status === "approved" && staffName) {
    rows.push(
      <div key="staff" className="flex items-start gap-1.5 rounded border border-destructive/50 bg-destructive/5 p-1.5 font-medium text-destructive" data-drawings-staff-flag>
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{tq("approvalFromStaff").replace("{name}", staffName)}</span>
      </div>,
    );
  }
  if (sh && sh.status === "approved" && (sh.userAgent || sh.ip)) {
    rows.push(
      <div key="dev" className="text-[11px] text-muted-foreground" data-drawings-device>
        {tq("approvalDevice")}: {deviceLabel(sh.userAgent)}
        {sh.ip ? ` · ${sh.ip}` : ""}
        {sh.respondedAt ? ` · ${new Date(sh.respondedAt).toLocaleString(lang === "ar" ? "ar-EG" : "en-GB")}` : ""}
      </div>,
    );
  }
  if (!order.drawingsConfirmedAt && sh) {
    if (sh.status === "changes") {
      rows.push(
        <div key="chg" className="flex items-start gap-1.5 rounded border border-amber-300 bg-amber-50 p-1.5 text-amber-900" data-drawings-changes>
          <MessageSquareWarning className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {tq("approvalChanges").replace("{name}", sh.customerName ?? "").replace("{date}", sh.respondedAt ? day(sh.respondedAt) : "")}
            {sh.changeNote ? `: ${sh.changeNote}` : ""}
          </span>
        </div>,
      );
    } else if (sh.status === "open") {
      const expired = new Date(sh.expiresAt) < new Date();
      rows.push(
        <div key="open" className="flex items-center gap-1.5 text-muted-foreground" data-drawings-link-open>
          <Link2 className="h-4 w-4 shrink-0" />
          {expired ? tq("approvalExpired") : tq("approvalWaiting").replace("{date}", day(sh.createdAt))}
        </div>,
      );
    } else if (sh.status === "locked") {
      rows.push(
        <div key="locked" className="flex items-center gap-1.5 text-destructive" data-drawings-link-locked>
          <ShieldAlert className="h-4 w-4 shrink-0" /> {tq("approvalLocked")}
        </div>,
      );
    }
  }
  if (!rows.length) return null;
  return <div className="space-y-1 text-sm">{rows}</div>;
}

/** Send the customer a link to approve the drawings, through WhatsApp. */
export function SendApprovalButton({ order }: { order: Order }) {
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const customer = useStore((x) => x.customers.find((c) => c.id === order.customerId));
  const company = useStore((x) => x.company.name);
  const [busy, setBusy] = useState(false);

  const send = async () => {
    if (!hasMobile(customer?.mobile)) {
      toast.error(tq("approvalNoMobile"));
      return;
    }
    // Opened inside the tap, or the browser blocks it; the address comes after the link exists.
    const win = window.open("", "_blank");
    setBusy(true);
    try {
      const token = await createDrawingShare(order.id);
      const url = `${window.location.origin}/approve/${token}`;
      const text = tq("approvalMessage")
        .replace("{name}", customer?.name ?? "")
        .replace("{number}", order.number)
        .replace("{url}", url)
        .replace("{company}", company ?? "");
      const wa = waLink(customer?.mobile ?? null, text);
      if (win) win.location.href = wa;
      else window.location.href = wa;
      toast.success(tq("approvalSent"));
    } catch (e) {
      win?.close();
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button variant="outline" disabled={busy} data-drawings-send-approval onClick={() => void send()}>
      <Send className="me-1 h-4 w-4" /> {tq("approvalSend")}
    </Button>
  );
}

function deviceLabel(ua: string | null): string {
  const u = ua ?? "";
  const os = /iPhone|iPad/.test(u) ? "iPhone" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS/.test(u) ? "Mac" : "";
  const br = /Edg\//.test(u) ? "Edge" : /SamsungBrowser/.test(u) ? "Samsung" : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : /Firefox\//.test(u) ? "Firefox" : "";
  return [os, br].filter(Boolean).join(" · ") || "—";
}
