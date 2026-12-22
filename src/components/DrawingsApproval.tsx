import { useEffect, useState } from "react";
import { BadgeCheck, Link2, MessageSquareWarning, ShieldAlert, Send } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { createDrawingShare, refreshAllDrawingShares, refreshDrawingShares } from "@/lib/db";
import { waLink } from "@/lib/money-extras";
import { fmtDate } from "@/lib/format";
import { useLang } from "@/lib/i18n";
import { QUOTE_T, type QuoteTKey } from "@/lib/i18n-quote";
import { BRAND_SITE } from "@/lib/brand";
import { Button } from "@/components/ui/button";
import type { AppState, DrawingShare, Order } from "@/lib/types";

/** The newest approval link of a job (0067). */
export const latestShare = (shares: DrawingShare[], orderId: string) => shares.find((x) => x.orderId === orderId) ?? null;

export type ApprovalState = "changes" | "waiting" | "customer" | "staff";

/** Where a quotation's customer approval stands, for the lists (0067). */
export function approvalState(order: Order, shares: DrawingShare[]): ApprovalState | null {
  if (order.drawingsConfirmedAt) return order.drawingsConfirmedVia === "customer" ? "customer" : "staff";
  if (order.status !== "quotation" && order.status !== "approved") return null;
  const sh = latestShare(shares, order.id);
  if (!sh) return null;
  if (sh.status === "changes") return "changes";
  if (sh.status === "open" && new Date(sh.expiresAt) >= new Date()) return "waiting";
  return null;
}

/** Change requests nobody has acted on yet: a new link, a confirmation or a rejection clears them. */
export function pendingChangeRequests(s: Pick<AppState, "orders" | "drawingShares">) {
  return s.orders
    .filter((o) => approvalState(o, s.drawingShares) === "changes")
    .map((o) => ({ order: o, share: latestShare(s.drawingShares, o.id)! }))
    .sort((a, b) => ((a.share.respondedAt ?? "") < (b.share.respondedAt ?? "") ? 1 : -1));
}

/** Keep the approval links fresh while the app is open: every minute and when the window comes back. */
export function useDrawingSharesWatch(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const look = () => {
      if (document.visibilityState === "visible") void refreshAllDrawingShares();
    };
    const timer = window.setInterval(look, 60_000);
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [enabled]);
}

/** A small mark on a quotation in the lists. */
export function ApprovalBadge({ order }: { order: Order }) {
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const shares = useStore((x) => x.drawingShares);
  const st = approvalState(order, shares);
  if (!st) return null;
  const look =
    st === "changes"
      ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
      : st === "customer" || st === "staff"
        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
        : "bg-muted text-muted-foreground";
  const label =
    st === "changes" ? tq("badgeChanges") : st === "customer" ? tq("badgeApproved") : st === "staff" ? tq("badgeConfirmed") : tq("badgeWaiting");
  return (
    <span data-approval-badge={st} className={`ms-2 inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium ${look}`}>
      {label}
    </span>
  );
}

const hasMobile = (mobile: string | undefined | null) => (mobile ?? "").replace(/\D/g, "").length >= 4;

const day = (iso: string) => fmtDate(iso.slice(0, 10));

/** The live app (its own domain). Links for customers always point here, never at an editor preview. */
const PUBLISHED_ORIGIN = BRAND_SITE;

/** Inside the Lovable editor (a sandboxed frame or a preview address): popups there inherit the sandbox. */
const inEditorPreview = () => {
  try {
    if (window.self !== window.top) return true;
  } catch {
    return true;
  }
  const h = window.location.hostname;
  return h.includes("preview--") || h.endsWith("lovableproject.com") || h.endsWith("lovableproject-dev.com") || h === "localhost";
};

/** Where the customer's page lives: this app's own address, or the published one when this is a preview. */
const approvalOrigin = () => (inEditorPreview() ? PUBLISHED_ORIGIN : window.location.origin);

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
  const waiting = !!sh && sh.status === "open" && !order.drawingsConfirmedAt;

  // The customer answers on their own phone: while a link waits, look again on
  // opening, every 30 seconds and whenever this window comes back into view.
  useEffect(() => {
    if (!waiting) return;
    const look = () => {
      if (document.visibilityState === "visible") void refreshDrawingShares(order.id);
    };
    look();
    const timer = window.setInterval(look, 30_000);
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [waiting, order.id]);


  const rows: React.ReactNode[] = [];
  if (order.drawingsConfirmedAt && order.drawingsConfirmedVia === "customer") {
    rows.push(
      <div key="by" className="flex items-center gap-1.5 text-emerald-700" data-drawings-by-customer>
        <BadgeCheck className="h-4 w-4 shrink-0" />
        {tq("approvalByCustomer").replace("{name}", order.drawingsCustomerName ?? "").replace("{date}", day(order.drawingsConfirmedAt))}
      </div>,
    );
  }
  // The approval's trace: from its link while it exists, else kept on the job once the links are deleted (0069).
  const trace =
    sh && sh.status === "approved"
      ? { at: sh.respondedAt, userAgent: sh.userAgent, ip: sh.ip, staffUser: sh.staffUser }
      : order.drawingsConfirmedVia === "customer"
        ? order.drawingsApproval ?? null
        : null;
  const traceStaff = trace?.staffUser ? (users.find((u) => u.id === trace.staffUser)?.name ?? "—") : null;
  if (trace && traceStaff) {
    rows.push(
      <div key="staff" className="flex items-start gap-1.5 rounded border border-destructive/50 bg-destructive/5 p-1.5 font-medium text-destructive" data-drawings-staff-flag>
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{tq("approvalFromStaff").replace("{name}", traceStaff)}</span>
      </div>,
    );
  }
  if (trace && (trace.userAgent || trace.ip)) {
    rows.push(
      <div key="dev" className="text-[11px] text-muted-foreground" data-drawings-device>
        {tq("approvalDevice")}: {deviceLabel(trace.userAgent)}
        {trace.ip ? ` · ${trace.ip}` : ""}
        {trace.at ? ` · ${new Date(trace.at).toLocaleString(lang === "ar" ? "ar-EG" : "en-GB")}` : ""}
      </div>,
    );
  }
  if (!order.drawingsConfirmedAt && sh) {
    if (sh.status === "approved") {
      rows.push(
        <div key="reopened" className="flex items-center gap-1.5 text-amber-800 dark:text-amber-300" data-drawings-reopened>
          <MessageSquareWarning className="h-4 w-4 shrink-0" />
          {tq("approvalReopenedAfter").replace("{name}", sh.customerName ?? "").replace("{date}", sh.respondedAt ? day(sh.respondedAt) : "")}
        </div>,
      );
    } else if (sh.status === "changes") {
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
export function SendApprovalButton({ order, className, short }: { order: Order; className?: string; short?: boolean }) {
  const lang = useLang();
  const tq = (k: QuoteTKey) => QUOTE_T[lang][k];
  const customer = useStore((x) => x.customers.find((c) => c.id === order.customerId));
  const referrer = useStore((x) => (customer?.referrerId ? x.referrers.find((r) => r.id === customer.referrerId) : undefined));
  const company = useStore((x) => x.company.name);
  const [busy, setBusy] = useState(false);
  // A customer with no mobile: the link goes to their engineer / office (0070), to its first number.
  const toReferrer = !hasMobile(customer?.mobile);
  const referrerPhone = referrer?.phones.find(hasMobile) ?? null;
  const target = toReferrer ? referrerPhone : (customer?.mobile ?? null);

  const send = async () => {
    if (!target) {
      toast.error(tq("approvalNoMobile"));
      return;
    }
    // In the editor's preview a new tab inherits its sandbox and WhatsApp refuses to load there:
    // copy the message instead. Elsewhere the tab opens inside the tap, or the browser blocks it.
    const preview = inEditorPreview();
    const win = preview ? null : window.open("", "_blank");
    setBusy(true);
    try {
      const token = await createDrawingShare(order.id);
      // Short link (0076): /a/ and a 10-letter code; older /approve/ links still open.
      const url = `${approvalOrigin()}/a/${token}`;
      const text = tq(toReferrer ? "approvalMessageReferrer" : "approvalMessage")
        .replace("{referrer}", referrer?.name ?? "")
        .replace("{name}", customer?.name ?? "")
        .replace("{number}", order.number)
        .replace("{url}", url)
        .replace("{company}", company ?? "");
      if (preview) {
        let copied = false;
        try {
          await navigator.clipboard.writeText(text);
          copied = true;
        } catch {
          copied = false;
        }
        toast(copied ? tq("approvalPreviewCopied") : tq("approvalPreviewNoCopy"), {
          description: copied ? undefined : url,
          duration: 20_000,
        });
        return;
      }
      const wa = waLink(target, text);
      if (win && !win.closed) win.location.href = wa;
      else window.open(wa, "_blank", "noopener");
      toast.success(tq("approvalSent"));
    } catch (e) {
      win?.close();
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={className ?? "space-y-1"}>
      <Button variant="outline" disabled={busy} data-drawings-send-approval className={short ? "w-full px-1.5 text-[13px] sm:w-auto sm:px-4 sm:text-sm" : undefined} onClick={() => send()}>
        <Send className="me-1 h-4 w-4" />
        {short ? (
          <>
            <span className="sm:hidden">{tq("approvalSendShort")}</span>
            <span className="hidden sm:inline">{tq("approvalSend")}</span>
          </>
        ) : (
          tq("approvalSend")
        )}
      </Button>
      {toReferrer && referrerPhone && referrer && (
        <p className="text-xs text-muted-foreground" data-approval-to-referrer>
          {tq("approvalToReferrer").replace("{referrer}", referrer.name)}
        </p>
      )}
    </div>
  );
}

function deviceLabel(ua: string | null): string {
  const u = ua ?? "";
  const os = /iPhone|iPad/.test(u) ? "iPhone" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS/.test(u) ? "Mac" : "";
  const br = /Edg\//.test(u) ? "Edge" : /SamsungBrowser/.test(u) ? "Samsung" : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : /Firefox\//.test(u) ? "Firefox" : "";
  return [os, br].filter(Boolean).join(" · ") || "—";
}
