import { createFileRoute, useParams } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { BadgeCheck, MessageSquareWarning, TriangleAlert } from "lucide-react";
import { getDrawingShare, respondDrawingShare, type PublicDrawingShare } from "@/lib/db";
import { WindowDrawing } from "@/components/WindowShapeDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fmtDate } from "@/lib/format";
import { HANDLE_KEY, MESH_KEY, QUOTE_T, TURN_KEY } from "@/lib/i18n-quote";
import { hasHandle } from "@/lib/quote";
import type { QuoteLine } from "@/lib/types";

/**
 * The customer's page (0067): the drawings of one job, opened from a link sent
 * on WhatsApp, with no sign-in. The customer proves who they are with the last
 * 4 digits of the mobile saved on them (or, for a customer with no mobile, of
 * their engineer's / office's numbers, 0070), then approves the drawings or asks for
 * a change. No prices and nothing else from the app is shown or reachable.
 */
export const Route = createFileRoute("/approve/$token")({
  component: ApprovePage,
});

const T = {
  loading: "جاري التحميل...",
  title: "مراجعة رسومات الشبابيك",
  job: "تعاقد رقم",
  hello: "أهلاً",
  intro: "دي رسومات الشبابيك بتاعتك. راجع المقاسات والأشكال كويس، وبعدها وافق عليها أو اطلب تعديل.",
  count: "العدد",
  last4: "آخر 4 أرقام من موبايلك",
  last4Hint: "رقم الموبايل اللي متسجل عندنا باسمك.",
  name: "اسمك",
  approve: "موافق على الرسومات",
  changes: "محتاج تعديل",
  changeNote: "اكتب التعديل اللي محتاجه",
  sendChanges: "ابعت طلب التعديل",
  back: "رجوع",
  approveNote: "بموافقتك الرسومات بتتقفل ويبدأ تصنيع الشبابيك عليها.",
  wrongDigits: "الأرقام مش مطابقة. فاضلك {n} محاولات.",
  nameRequired: "اكتب اسمك.",
  noteRequired: "اكتب التعديل اللي محتاجه.",
  doneApproved: "شكراً، اتسجلت موافقتك على الرسومات.",
  doneChanges: "شكراً، طلب التعديل وصل وهنتواصل معاك.",
  approvedOn: "الرسومات اتوافق عليها",
  changesSent: "طلب التعديل اتبعت",
  expired: "اللينك ده انتهى. اطلب لينك جديد من مسؤول المبيعات.",
  stale: "الرسومات اتعدلت بعد ما اللينك اتبعت. اطلب لينك جديد عشان تشوف آخر نسخة.",
  revoked: "اللينك ده مابقاش شغال. لو محتاج حاجة كلم مسؤول المبيعات.",
  locked: "اللينك اتقفل بعد محاولات غلط كتير. اطلب لينك جديد من مسؤول المبيعات.",
  notFound: "اللينك ده مش صحيح.",
  failed: "حصلت مشكلة، جرب تاني.",
  glass: "الزجاج",
  mesh: "السلك",
  turn: "الدوران",
  handle: "الأوكرة",
  georgian: "جورجيان",
  glassWord: { single: "سنجل", double: "دبل", panel: "بانل" } as Record<string, string>,
};

/** What the drawing sheet says about a window (glass, mesh, دوران, georgian, handle), with no prices. */
function specOf(l: QuoteLine): [string, string][] {
  const q = QUOTE_T.ar;
  const out: [string, string][] = [];
  const glass = l.glass === "panel" ? T.glassWord.panel : `${T.glassWord[l.glass] ?? ""} ${l.glassColor ?? ""}`.trim();
  if (glass) out.push([T.glass, l.glass === "double" && l.georgian ? `${glass} · ${T.georgian}` : glass]);
  const mesh = l.mesh as string | boolean | undefined;
  if (mesh && mesh !== "none") out.push([T.mesh, mesh === true ? q.meshFixed : (q[MESH_KEY[mesh as keyof typeof MESH_KEY]] ?? String(mesh))]);
  if (l.turn === "fixed" || l.turn === "moving") out.push([T.turn, q[TURN_KEY[l.turn]]]);
  if (hasHandle(l.handle)) out.push([T.handle, `${q[HANDLE_KEY[l.handle]]}${(l.handleCount || 1) > 1 ? ` × ${l.handleCount}` : ""}`]);
  return out;
}

export function ApprovePage() {
  // Read loosely: the same page serves /approve/$token and its short link /a/$token.
  const { token = "" } = useParams({ strict: false }) as { token?: string };
  const [data, setData] = useState<PublicDrawingShare | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [mode, setMode] = useState<"view" | "approve" | "changes">("view");
  const [last4, setLast4] = useState("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<"approved" | "changes" | null>(null);

  const load = async () => {
    try {
      setData(await getDrawingShare(token));
    } catch {
      setLoadError(true);
    }
  };

  useEffect(() => {
    document.documentElement.lang = "ar";
    document.documentElement.dir = "rtl";
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const submit = async () => {
    setError("");
    const digits = last4.replace(/\D/g, "");
    if (digits.length !== 4) return setError(T.last4);
    if (mode === "approve" && name.trim().length < 2) return setError(T.nameRequired);
    if (mode === "changes" && note.trim().length < 2) return setError(T.noteRequired);
    setBusy(true);
    try {
      const r = await respondDrawingShare(token, digits, mode === "approve" ? "approve" : "changes", name.trim(), note.trim());
      if (r.ok) {
        setDone(mode === "approve" ? "approved" : "changes");
        await load();
      } else if (r.error === "wrong_digits") {
        setError(T.wrongDigits.replace("{n}", String(r.attemptsLeft ?? 0)));
      } else if (r.error === "name_required") {
        setError(T.nameRequired);
      } else if (r.error === "note_required") {
        setError(T.noteRequired);
      } else {
        await load();
      }
    } catch {
      setError(T.failed);
    } finally {
      setBusy(false);
    }
  };

  if (loadError) return <Shell><Notice tone="bad" text={T.failed} /></Shell>;
  if (!data) return <Shell><p className="text-center text-sm text-muted-foreground">{T.loading}</p></Shell>;

  const closedText: Record<string, string> = {
    expired: T.expired,
    stale: T.stale,
    revoked: T.revoked,
    locked: T.locked,
    not_found: T.notFound,
  };
  if (closedText[data.status]) {
    return (
      <Shell company={data.company}>
        <Notice tone="bad" text={closedText[data.status]} />
      </Shell>
    );
  }

  const open = data.status === "open";
  return (
    <Shell company={data.company}>
      <div className="space-y-1">
        <h1 className="text-xl font-bold">{T.title}</h1>
        <p className="text-sm text-muted-foreground">
          {T.job} {data.number}
          {data.customer ? ` · ${T.hello} ${data.customer}` : ""}
        </p>
      </div>

      {done === "approved" && <Notice tone="good" text={T.doneApproved} />}
      {done === "changes" && <Notice tone="good" text={T.doneChanges} />}
      {!done && data.status === "approved" && (
        <Notice tone="good" text={`${T.approvedOn}${data.respondedAt ? ` · ${fmtDate(data.respondedAt.slice(0, 10))}` : ""}${data.customerName ? ` · ${data.customerName}` : ""}`} />
      )}
      {!done && data.status === "changes" && <Notice tone="warn" text={T.changesSent} />}

      {open && <p className="text-sm">{T.intro}</p>}

      <div className="grid gap-3 sm:grid-cols-2">
        {data.lines.map((l, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-lg border bg-card p-3">
            <div className="flex items-baseline justify-between gap-2">
              <b>Poz {l.poz}</b>
              <span className="truncate text-sm text-amber-700">{l.location}</span>
            </div>
            <div className="text-xs text-muted-foreground">
              {l.type} · {l.width} × {l.height} · {T.count} {l.count}
              {l.profileColor ? ` · ${l.profileColor}` : ""}
            </div>
            <div className="flex justify-center rounded bg-white p-1">
              <WindowDrawing line={l} boxW={260} boxH={260} />
            </div>
            {specOf(l).length > 0 && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm" data-approve-spec>
                {specOf(l).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="font-medium">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            {l.notes && <div className="rounded bg-sky-50 px-1.5 py-1 text-xs text-sky-800">{l.notes}</div>}
          </div>
        ))}
      </div>

      {open && mode === "view" && (
        <div className="sticky bottom-0 grid grid-cols-2 gap-2 border-t bg-background py-3">
          <Button size="lg" onClick={() => setMode("approve")} data-approve-open>
            <BadgeCheck className="me-1 h-5 w-5" /> {T.approve}
          </Button>
          <Button size="lg" variant="outline" onClick={() => setMode("changes")} data-changes-open>
            <MessageSquareWarning className="me-1 h-5 w-5" /> {T.changes}
          </Button>
        </div>
      )}

      {open && mode !== "view" && (
        <div className="space-y-3 rounded-lg border bg-card p-4" data-approve-form={mode}>
          <div>
            <Label>{T.last4}</Label>
            <Input
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              dir="ltr"
              className="w-32 text-center text-lg tracking-widest"
              value={last4}
              onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))}
            />
            <p className="mt-1 text-xs text-muted-foreground">{T.last4Hint}</p>
          </div>
          {mode === "approve" ? (
            <div>
              <Label>{T.name}</Label>
              <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
              <p className="mt-1 text-xs text-muted-foreground">{T.approveNote}</p>
            </div>
          ) : (
            <div>
              <Label>{T.changeNote}</Label>
              <Textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="mt-2">
                <Label>{T.name}</Label>
                <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
              </div>
            </div>
          )}
          {error && (
            <p className="flex items-center gap-1 text-sm text-destructive">
              <TriangleAlert className="h-4 w-4" /> {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => submit()} data-approve-submit>
              {mode === "approve" ? T.approve : T.sendChanges}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => { setMode("view"); setError(""); }}>
              {T.back}
            </Button>
          </div>
        </div>
      )}
    </Shell>
  );
}

function Shell({ company, children }: { company?: string; children: React.ReactNode }) {
  return (
    <div dir="rtl" className="min-h-screen bg-background">
      {company && <div className="border-b bg-card px-4 py-3 text-center font-semibold">{company}</div>}
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-5">{children}</main>
    </div>
  );
}

function Notice({ tone, text }: { tone: "good" | "warn" | "bad"; text: string }) {
  const cls =
    tone === "good"
      ? "border-emerald-300 bg-emerald-50 text-emerald-800"
      : tone === "warn"
        ? "border-amber-300 bg-amber-50 text-amber-800"
        : "border-destructive/40 bg-destructive/5 text-destructive";
  return <div className={`rounded-lg border p-3 text-sm ${cls}`}>{text}</div>;
}
