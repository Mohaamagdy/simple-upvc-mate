import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Camera, ChevronLeft, ChevronRight, Image as ImageIcon, Loader2, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { useLang, useT, type TKey } from "@/lib/i18n";
import { EXTRA_KEY, MESH_KEY, QUOTE_T } from "@/lib/i18n-quote";
import { FLOOR_T, fill, longFor, type FloorKey } from "@/lib/i18n-floor";
import { advanceOrder, dropPaperPhotos, finishProduction, getAttachmentUrl, uploadPaperPhoto, type PaperPhoto } from "@/lib/db";
import { fileForAi } from "@/lib/invoice-ai";
import { fmtDate } from "@/lib/format";
import { productionTime, windowsOf } from "@/lib/production";
import { cuttingFileOf, printAttachment } from "@/lib/print-file";
import { drawingsHtml } from "@/lib/print-docs";
import { quoteConfig } from "@/lib/quote";
import { drawClearanceOf, withClearance } from "@/lib/window-shape";
import {
  applyPaper,
  openRows,
  planDiff,
  planRows,
  readQty,
  readUsedPaper,
  sameAsFile,
  searchItems,
  suggestItems,
  toLines,
  type UsedRow,
} from "@/lib/used-materials";
import type { FloorItem, FloorJob, Order, OrderAttachment } from "@/lib/types";
import { WindowDrawing } from "@/components/WindowShapeDialog";
import { ViewDocButton } from "@/components/DocViewer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Where he is on the page: kept in the address, so the phone's back button goes one step back. */
export interface FloorView {
  job?: string;
  step?: "end" | "count";
}

const MAX_PHOTOS = 4;
const useF = () => {
  const lang = useLang();
  return (k: FloorKey, v: Record<string, string | number> = {}) => fill(FLOOR_T[lang][k], v);
};

/** What he did so far on a job, kept on the phone until production ends: a call or a closed tab loses nothing. */
interface Draft {
  rows: UsedRow[];
  photos: PaperPhoto[];
  /** The photo was read (or he typed without it). */
  read: boolean;
}
const draftKey = (o: Order) => `floor:${o.id}:${o.productionStartedAt ?? ""}`;
function loadDraft(o: Order): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(o)) ?? "null") as Draft | null;
    return d && Array.isArray(d.rows) && Array.isArray(d.photos) && d.photos.length ? d : null;
  } catch {
    return null;
  }
}
function saveDraft(o: Order, d: Draft | null) {
  try {
    if (d) localStorage.setItem(draftKey(o), JSON.stringify(d));
    else localStorage.removeItem(draftKey(o));
  } catch {
    /* a full or closed storage only costs the draft */
  }
}

const big = "h-[52px] w-full rounded-xl text-base font-bold";
const green = "bg-[#24734a] text-white hover:bg-[#1f6340]";
const gold = "text-[#121212]";
const card = "rounded-xl border bg-card p-3.5";

/**
 * The supervisor's page, on a phone (0081): the jobs, start, and end with a
 * photo of the materials paper and a quantity for every item. No price, phone
 * or address is ever on this device: the database doesn't send them.
 */
export function SupervisorFloor({ view, go }: { view: FloorView; go: (v: FloorView, replace?: boolean) => void }) {
  const f = useF();
  const s = useStore((x) => x);
  const floor = s.floor ?? { jobs: [], stock: [] };
  const byId = useMemo(() => new Map(floor.jobs.map((j) => [j.id, j])), [floor.jobs]);
  const order = view.job ? s.orders.find((o) => o.id === view.job) : undefined;
  const job = view.job ? byId.get(view.job) : undefined;
  const nameOf = (o: Order) => s.customers.find((c) => c.id === o.customerId)?.name ?? "—";

  if (view.job && s.dataLoaded) {
    if (!order || !job || (view.step && order.status !== "in_production")) {
      return (
        <Page title={f("title")} onBack={() => go({}, true)}>
          <p className={`${card} text-center text-sm text-muted-foreground`}>{f("gone")}</p>
        </Page>
      );
    }
    if (view.step) return <EndJob key={order.id} order={order} job={job} name={nameOf(order)} stock={floor.stock} step={view.step} go={go} />;
    return <JobPage order={order} job={job} name={nameOf(order)} go={go} />;
  }
  return <JobList orders={s.orders} byId={byId} nameOf={nameOf} go={go} />;
}

function Page({ title, sub, onBack, children }: { title: string; sub?: ReactNode; onBack?: () => void; children: ReactNode }) {
  const f = useF();
  const lang = useLang();
  const Back = lang === "ar" ? ChevronRight : ChevronLeft;
  return (
    <div className="mx-auto max-w-xl" data-floor>
      <div className="mb-4 flex items-center gap-1">
        {onBack && (
          <button type="button" onClick={onBack} aria-label={f("back")} data-floor-back className="-ms-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg hover:bg-muted">
            <Back className="h-6 w-6" />
          </button>
        )}
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold">{title}</h1>
          {sub && <div className="truncate text-sm text-muted-foreground">{sub}</div>}
        </div>
      </div>
      <div className="space-y-2.5">{children}</div>
    </div>
  );
}

/** "DOC-0021 · 12 شباك · 18.4 متر", the number kept apart so the digits don't jump sides in Arabic. */
function Facts({ order, extra }: { order: Order; extra?: string }) {
  const f = useF();
  const n = windowsOf(order);
  return (
    <>
      <bdi>{order.number}</bdi>
      {n > 0 && ` · ${f("windows", { n })}`}
      {!!order.totalArea && ` · ${f("metres", { n: Math.round(order.totalArea * 100) / 100 })}`}
      {extra && ` · ${extra}`}
    </>
  );
}

/** Start asks once: a press by mistake locks the job for the office. */
function useStart() {
  const t = useT();
  const f = useF();
  const [ask, setAsk] = useState<{ order: Order; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    if (!ask) return;
    setBusy(true);
    try {
      await advanceOrder(ask.order.id, "in_production");
      toast.success(t("productionStarted"));
      setAsk(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const dialog = (
    <Dialog open={!!ask} onOpenChange={(o) => !o && !busy && setAsk(null)}>
      <DialogContent data-floor-start-ask>
        <DialogHeader>
          <DialogTitle className="leading-snug">{f("startAsk", { name: ask?.name ?? "" })}</DialogTitle>
          <DialogDescription className="text-base">{f("startNote")}</DialogDescription>
        </DialogHeader>
        <Button className={`${big} ${green}`} disabled={busy} onClick={start} data-floor-start-now>
          {busy ? <Loader2 className="animate-spin" /> : <Play />} {f("startNow")}
        </Button>
        <Button variant="outline" className={big} disabled={busy} onClick={() => setAsk(null)}>
          {f("back")}
        </Button>
      </DialogContent>
    </Dialog>
  );
  return { ask: (order: Order, name: string) => setAsk({ order, name }), dialog };
}

function StartOrWhy({ order, job, name, onStart }: { order: Order; job: FloorJob | undefined; name: string; onStart: (o: Order, n: string) => void }) {
  const f = useF();
  if (!job?.drawingsReady)
    return (
      <p className="rounded-lg bg-destructive/10 px-2.5 py-1.5 text-sm font-semibold text-[#a03430]" data-floor-blocked={order.number}>
        {f("notConfirmed")}
      </p>
    );
  return (
    <Button className={`${big} ${green}`} onClick={() => onStart(order, name)} data-floor-start={order.number}>
      <Play /> {f("start")}
    </Button>
  );
}

function JobList({ orders, byId, nameOf, go }: { orders: Order[]; byId: Map<string, FloorJob>; nameOf: (o: Order) => string; go: (v: FloorView) => void }) {
  const f = useF();
  const lang = useLang();
  const start = useStart();
  const Fwd = lang === "ar" ? ChevronLeft : ChevronRight;
  const running = orders.filter((o) => o.status === "in_production" && byId.has(o.id));
  // The nearest promised date first; those with none after, in the order they came.
  const waiting = orders
    .filter((o) => o.status === "approved" && byId.has(o.id))
    .sort((a, b) => (a.expectedDate ?? "9999").localeCompare(b.expectedDate ?? "9999") || a.date.localeCompare(b.date));
  const ready = waiting.filter((o) => byId.get(o.id)?.drawingsReady);
  const blocked = waiting.filter((o) => !byId.get(o.id)?.drawingsReady);
  const done = orders.filter((o) => o.status === "ready_for_installation" && byId.has(o.id)).sort((a, b) => ((a.productionEndedAt ?? "") < (b.productionEndedAt ?? "") ? 1 : -1));

  const group = (key: "running" | "ready" | "blocked" | "done", list: Order[], body: (o: Order) => ReactNode) => (
    <section className="space-y-2.5" data-floor-group={key}>
      <h2 className="flex items-center gap-2 pt-1 text-[15px] font-bold">
        {f(key)} <span className="rounded-full bg-muted px-2.5 text-[13px]">{list.length}</span>
      </h2>
      {list.length === 0 && <p className="text-sm text-muted-foreground">{f("none")}</p>}
      {list.map((o) => (
        <div key={o.id} className={`${card} space-y-2 ${key === "running" ? "border-primary" : ""}`} data-floor-job={o.number}>
          <button type="button" className="flex w-full items-center justify-between gap-2 text-start" onClick={() => go({ job: o.id })} data-floor-open={o.number}>
            <span className="min-w-0">
              <span className="block truncate text-[17px] font-bold">{nameOf(o)}</span>
              <span className="block text-sm text-muted-foreground">
                <Facts order={o} extra={key === "ready" || key === "blocked" ? (o.expectedDate ? f("delivery", { date: o.expectedDate }) : f("noDate")) : undefined} />
              </span>
            </span>
            <Fwd className="h-5 w-5 shrink-0 text-muted-foreground" />
          </button>
          {body(o)}
        </div>
      ))}
    </section>
  );
  const noFile = (o: Order) => !byId.get(o.id)?.plan.length && <p className="text-sm text-muted-foreground" data-floor-nofile={o.number}>{f("noFile")}</p>;

  return (
    <Page title={f("title")}>
      {group("running", running, (o) => (
        <>
          <p className="rounded-lg bg-accent px-2.5 py-1 text-sm text-accent-foreground">
            {f("startedFor", { date: fmtDate(o.productionStartedAt ?? ""), time: longFor(productionTime(o), lang) })}
          </p>
          {noFile(o)}
          <Button className={`${big} ${gold}`} onClick={() => go({ job: o.id, step: loadDraft(o) ? "count" : "end" })} data-floor-end={o.number}>
            <Camera /> {f("end")}
          </Button>
        </>
      ))}
      {group("ready", ready, (o) => (
        <>
          {noFile(o)}
          <StartOrWhy order={o} job={byId.get(o.id)} name={nameOf(o)} onStart={start.ask} />
        </>
      ))}
      {blocked.length > 0 && group("blocked", blocked, (o) => <StartOrWhy order={o} job={byId.get(o.id)} name={nameOf(o)} onStart={start.ask} />)}
      {done.length > 0 &&
        group("done", done, (o) => (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span>{f("endedOn", { date: fmtDate(o.productionEndedAt ?? "") })}</span>
            <PaperLinks files={o.attachments} />
          </div>
        ))}
      {start.dialog}
    </Page>
  );
}

/** Opens a stored file in a new tab, opened inside the tap so the browser allows it. */
export function openStored(a: Pick<OrderAttachment, "name" | "storagePath" | "dataUrl">) {
  const w = window.open("", "_blank");
  getAttachmentUrl(a)
    .then((url) => {
      if (w) w.location.href = url;
      else window.location.href = url;
    })
    .catch((e) => {
      w?.close();
      toast.error(e instanceof Error ? e.message : String(e));
    });
}

export function PaperLinks({ files }: { files: OrderAttachment[] | undefined }) {
  const f = useF();
  const papers = (files ?? []).filter((a) => a.kind === "used_materials");
  if (!papers.length) return null;
  return (
    <span className="flex gap-2">
      {papers.map((a, i) => (
        <button key={a.id} type="button" className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-foreground underline underline-offset-4" onClick={() => openStored(a)} data-paper-link>
          <ImageIcon className="h-4 w-4" /> {f("paper")}
          {papers.length > 1 ? ` ${i + 1}` : ""}
        </button>
      ))}
    </span>
  );
}

const cm = (mm: number) => Math.round(mm) / 10;

function JobPage({ order, job, name, go }: { order: Order; job: FloorJob; name: string; go: (v: FloorView) => void }) {
  const f = useF();
  const t = useT();
  const lang = useLang();
  const s = useStore((x) => x);
  const start = useStart();
  const tq = QUOTE_T[lang];
  const lines = order.quote?.lines ?? [];
  // The sizes as cut: the manufacturing clearance off, like the drawings sheet.
  const clearance = drawClearanceOf(quoteConfig(s.company));
  const cutting = cuttingFileOf(order.attachments);
  return (
    <Page title={name} sub={<Facts order={order} />} onBack={() => go({})}>
      <div className="flex justify-between text-sm font-semibold">
        <span className="text-[#24734a]">{job.drawingsReady && lines.length > 0 ? f("drawingsReady") : ""}</span>
        <span className="text-muted-foreground">{order.expectedDate ? f("delivery", { date: order.expectedDate }) : f("noDate")}</span>
      </div>
      {!job.drawingsReady && order.status === "approved" && <StartOrWhy order={order} job={job} name={name} onStart={start.ask} />}
      {lines.length === 0 && <p className={`${card} text-sm text-muted-foreground`}>{f("noLines")}</p>}
      {lines.map((saved, i) => {
        const l = withClearance(saved, clearance);
        const glass = l.glass === "panel" ? t("glassPanel") : `${t(l.glass === "double" ? "glassDouble" : "glassSingle")} ${l.glassColor ?? ""}`.trim();
        const mesh = l.mesh && l.mesh !== "none" ? tq[MESH_KEY[l.mesh]] : "";
        return (
          <div key={i} className={`${card} flex items-center gap-3`} data-floor-line={i}>
            <div className="flex w-24 shrink-0 justify-center">{l.width > 0 && l.height > 0 && <WindowDrawing line={l} compact boxW={92} boxH={92} />}</div>
            <div className="min-w-0 flex-1">
              <div className="font-bold">
                {l.type} {l.location && <span className="text-sm font-normal text-muted-foreground">· {l.location}</span>}
              </div>
              <div className="text-[15px]">{f("size", { w: cm(l.width), h: cm(l.height) })}</div>
              <div className="text-[13px] text-muted-foreground">{[l.profileColor, glass, mesh].filter(Boolean).join(" · ")}</div>
              {l.notes && <div className="text-[13px]">{l.notes}</div>}
            </div>
            <span className="shrink-0 rounded-lg bg-muted px-2.5 py-1 font-bold">× {l.count}</span>
          </div>
        );
      })}
      {job.extras.length > 0 && (
        <div className={`${card} space-y-1 text-sm`}>
          <div className="font-bold">{f("sep")}</div>
          {job.extras.map((e, i) => (
            <div key={i}>
              {tq[EXTRA_KEY[e.kind as keyof typeof EXTRA_KEY]] ?? e.kind}
              {e.width && e.height ? ` · ${f("size", { w: cm(e.width), h: cm(e.height) })} × ${e.count ?? 1}` : ` × ${e.qty ?? 1}`}
              {e.location ? ` · ${e.location}` : ""}
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2 [&>button]:min-h-11 [&>button]:flex-1 [&>button]:text-sm">
        {lines.length > 0 && <ViewDocButton title={f("allDrawings")} html={() => drawingsHtml(s, order, (k) => t(k as TKey), lang)} />}
        {cutting && (
          <Button variant="outline" onClick={() => void printAttachment(cutting).catch((e) => toast.error(e instanceof Error ? e.message : String(e)))} data-floor-cutting>
            {f("cutting")}
          </Button>
        )}
      </div>
      {order.status === "approved" && job.drawingsReady && <StartOrWhy order={order} job={job} name={name} onStart={start.ask} />}
      {order.status === "in_production" && (
        <Button className={`${big} ${gold}`} onClick={() => go({ job: order.id, step: loadDraft(order) ? "count" : "end" })} data-floor-end={order.number}>
          <Camera /> {f("end")}
        </Button>
      )}
      <PaperLinks files={order.attachments} />
      {start.dialog}
    </Page>
  );
}

// ---------- the end of production ----------

function EndJob({ order, job, name, stock, step, go }: { order: Order; job: FloorJob; name: string; stock: FloorItem[]; step: "end" | "count"; go: (v: FloorView, replace?: boolean) => void }) {
  const f = useF();
  const [draft, setDraftState] = useState<Draft | null>(() => loadDraft(order));
  const [shots, setShots] = useState<{ file: File; url: string }[]>([]);
  const [busy, setBusy] = useState<"" | "upload" | "finish">("");
  // Apart from busy: he can end the job by hand while the photo is still being read.
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState<"" | "readFailed" | "readNothing">("");
  const live = useRef(true);
  const urls = useRef<string[]>([]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      urls.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);
  // The latest rows, for a reading that comes back while he is typing.
  const now = useRef(draft);
  const setDraft = (d: Draft | null) => {
    now.current = d;
    saveDraft(order, d);
    if (live.current) setDraftState(d);
  };
  const setRows = (rows: UsedRow[]) => now.current && setDraft({ ...now.current, rows });

  const read = async (files: File[] | null, photos: PaperPhoto[]) => {
    setReading(true);
    setFailed("");
    try {
      // After a reload the camera's files are gone: the stored photos are read instead.
      const src = files ?? (await Promise.all(photos.map(async (p) => new File([await (await fetch(await getAttachmentUrl({ name: p.name, storagePath: p.path }))).blob()], p.name, { type: p.mime }))));
      const got = await readUsedPaper(order.id, await Promise.all(src.map(fileForAi)));
      // Left the page, or finished by hand meanwhile: nothing to put it on.
      if (!live.current || !now.current) return;
      if ("error" in got) return void setFailed("readFailed");
      setDraft({ ...now.current, rows: applyPaper(now.current.rows, got, stock), read: true });
      if (!got.some((l) => l.clear)) setFailed("readNothing");
    } catch {
      setFailed("readFailed");
    } finally {
      if (live.current) setReading(false);
    }
  };
  // Closed while it was being read: read the stored photo again.
  useEffect(() => {
    if (step === "count" && now.current && !now.current.read) void read(null, now.current.photos);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const next = async () => {
    if (!shots.length || busy) return;
    setBusy("upload");
    const files = shots.map((x) => x.file);
    const before = now.current?.photos ?? [];
    const photos: PaperPhoto[] = [];
    try {
      for (const file of files) photos.push(await uploadPaperPhoto(order.id, file));
    } catch (e) {
      void dropPaperPhotos(photos).catch(() => {});
      setBusy("");
      return void toast.error(e instanceof Error ? e.message : String(e));
    }
    void dropPaperPhotos(before).catch(() => {});
    // Taken again: what he typed stays, the rest is read anew.
    const kept = now.current?.rows ?? planRows(job.plan);
    setDraft({ rows: kept.map((r) => (r.state === "typed" || r.state === "same" ? r : { ...r, qty: "", state: "empty" as const })), photos, read: false });
    setBusy("");
    go({ job: order.id, step: "count" }, true);
    await read(files, photos);
  };

  const finish = async () => {
    const d = now.current;
    if (!d || busy || !d.rows.length || openRows(d.rows).length) return;
    setBusy("finish");
    try {
      await finishProduction(order.id, d.photos, toLines(d.rows));
      setDraft(null);
      toast.success(f("finished"));
      go({}, true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      if (live.current) setBusy("");
    }
  };

  if (step === "count" && draft)
    return (
      <Page title={f("countTitle")} sub={name} onBack={() => go({ job: order.id, step: "end" }, true)}>
        <Count
          rows={draft.rows}
          hasFile={job.plan.length > 0}
          stock={stock}
          reading={reading}
          failed={failed}
          onRead={() => void read(shots.length ? shots.map((x) => x.file) : null, draft.photos)}
          setRows={setRows}
        />
        <Finish rows={draft.rows} busy={busy === "finish"} disabled={!!busy} onFinish={finish} />
      </Page>
    );

  const pick = (list: FileList | null, replace: boolean) => {
    const file = list?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) return void toast.error(f("notPhoto"));
    const url = URL.createObjectURL(file);
    urls.current.push(url);
    setShots((cur) => (replace ? [...cur.slice(0, -1), { file, url }] : [...cur, { file, url }]).slice(0, MAX_PHOTOS));
  };
  return (
    <Page title={f("photoTitle")} sub={name} onBack={() => go({ job: order.id }, true)}>
      <p className="text-[15px] text-muted-foreground">
        <Facts order={order} />
      </p>
      {shots.length === 0 ? (
        <>
          <PhotoInput camera onPick={(l) => pick(l, false)} className="flex min-h-[340px] flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[#b5852a] bg-accent p-6 text-center" id="shoot">
            <Camera className="h-16 w-16 text-accent-foreground" strokeWidth={1.5} />
            <span className="text-xl font-bold">{f("shoot")}</span>
            <span className="text-[15px] text-accent-foreground">{f("shootHint")}</span>
          </PhotoInput>
          <PhotoInput onPick={(l) => pick(l, false)} className="flex min-h-11 items-center justify-center text-sm font-semibold underline underline-offset-4" id="gallery">
            {f("fromGallery")}
          </PhotoInput>
        </>
      ) : (
        <>
          {shots.map((x) => (
            <img key={x.url} src={x.url} alt={f("paper")} className="max-h-[60dvh] w-full rounded-2xl border bg-muted object-contain" data-floor-shot />
          ))}
          <p className="font-bold">{f("readable")}</p>
          <div className="flex gap-2.5">
            <PhotoInput camera onPick={(l) => pick(l, true)} className={`${big} flex flex-1 items-center justify-center border border-input bg-card`} id="again">
              {f("again")}
            </PhotoInput>
            {shots.length < MAX_PHOTOS && (
              <PhotoInput camera onPick={(l) => pick(l, false)} className={`${big} flex flex-1 items-center justify-center border border-input bg-card`} id="another">
                {f("another")}
              </PhotoInput>
            )}
          </div>
        </>
      )}
      {shots.length === 0 && <p className="text-center text-sm text-muted-foreground">{f("needPhoto")}</p>}
      <Button className={`${big} ${gold}`} disabled={!shots.length || !!busy} onClick={() => void next()} data-floor-next>
        {busy === "upload" && <Loader2 className="animate-spin" />} {busy === "upload" ? f("uploading") : f("next")}
      </Button>
    </Page>
  );
}

/** A tap area that opens the camera (or the phone's photos). */
function PhotoInput({ camera, onPick, className, id, children }: { camera?: boolean; onPick: (l: FileList | null) => void; className: string; id: string; children: ReactNode }) {
  return (
    <label className={`cursor-pointer focus-within:ring-2 focus-within:ring-ring ${className}`}>
      <input
        type="file"
        accept="image/*"
        {...(camera ? { capture: "environment" as const } : {})}
        className="sr-only"
        data-floor-photo={id}
        onChange={(e) => {
          onPick(e.target.files);
          e.target.value = "";
        }}
      />
      {children}
    </label>
  );
}

const SECTIONS = ["profiles", "reinforcement", "accessories", "gaskets"] as const;
/** Counted one by one, never filled in one press: they are where the money is. */
const ONE_BY_ONE = new Set<string>(["profiles", "reinforcement"]);

function Count({
  rows,
  hasFile,
  stock,
  reading,
  failed,
  onRead,
  setRows,
}: {
  rows: UsedRow[];
  hasFile: boolean;
  stock: FloorItem[];
  reading: boolean;
  failed: "" | "readFailed" | "readNothing";
  onRead: () => void;
  setRows: (r: UsedRow[]) => void;
}) {
  const f = useF();
  // null = closed; a key = the row being linked; "" = a new item.
  const [picker, setPicker] = useState<string | null>(null);
  const set = (key: string, p: Partial<UsedRow>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const link = (key: string, item: FloorItem) => {
    // A quantity read in another unit than the item's is not its quantity.
    const r = rows.find((x) => x.key === key);
    set(key, { itemId: item.id, name: item.name, code: item.code, unit: item.unit || r?.unit || "", kept: true });
  };
  const extras = rows.filter((r) => r.source !== "file");

  const row = (r: UsedRow) => {
    const ok = readQty(r.qty) !== null;
    const diff = planDiff(r);
    const note = !ok ? f(`st_${r.state}` as FloorKey) : diff ? f(diff > 0 ? "more" : "less", { n: Math.abs(diff) }) : f(`st_${r.state}` as FloorKey);
    return (
      <div key={r.key} className={`border-t px-3 py-2 ${ok ? "" : "bg-[#fff7e6] dark:bg-amber-900/20"}`} data-used-row={r.key} data-used-state={ok ? r.state : "open"}>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-semibold leading-snug">
              {r.name}
              {r.color && <span className="font-normal text-muted-foreground"> · {r.color}</span>}
            </div>
            <div className="flex flex-wrap gap-x-2 text-[13px]">
              {r.plan !== null && <span className="text-muted-foreground">{f("inFile", { n: r.plan, unit: r.unit })}</span>}
              {r.plan === null && r.unit && <span className="text-muted-foreground">{r.unit}</span>}
              {note && <span className={`font-bold ${!ok ? "text-[#8a4b08]" : diff ? "text-info" : "text-[#24734a]"}`} data-used-note>{note}</span>}
              {r.source !== "file" && !r.itemId && r.kept && <span className="text-muted-foreground">{f("officeLinks")}</span>}
            </div>
          </div>
          {r.plan !== null && !ok && (
            <button type="button" className="h-11 shrink-0 rounded-lg border border-[#b45309] bg-card px-3 text-sm font-bold text-[#8a4b08]" onClick={() => setRows(sameAsFile(rows, (x) => x.key === r.key))} data-used-same={r.key}>
              {f("same")}
            </button>
          )}
          {r.source !== "file" && (
            <button type="button" className="grid h-11 w-9 shrink-0 place-items-center text-muted-foreground" aria-label={`${f("remove")} ${r.name}`} onClick={() => setRows(rows.filter((x) => x.key !== r.key))} data-used-remove={r.key}>
              <Trash2 className="h-4 w-4" />
            </button>
          )}
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-label={f("qtyOf", { name: r.name })}
            data-used-qty={r.key}
            value={r.qty}
            onChange={(e) => set(r.key, { qty: e.target.value, state: "typed" })}
            className={`h-11 w-16 shrink-0 rounded-lg border-2 bg-field text-center text-lg font-bold focus:bg-card focus:outline-none focus:ring-2 focus:ring-ring ${ok ? "border-input" : "border-[#b45309]"}`}
          />
        </div>
        {r.source === "paper" && !r.itemId && !r.kept && (
          <div className="mt-2 space-y-1.5" data-used-pick={r.key}>
            <div className="text-sm">{f("pick", { text: r.name })}</div>
            <div className="flex flex-wrap gap-1.5">
              {suggestItems(r.name, stock).map((x) => (
                <button key={x.id} type="button" className="min-h-10 rounded-lg border border-input bg-card px-2.5 text-start text-sm font-semibold" onClick={() => link(r.key, x)} data-used-suggest={x.id}>
                  {x.name}
                </button>
              ))}
              <button type="button" className="min-h-10 rounded-lg border border-input bg-card px-2.5 text-sm font-semibold" onClick={() => setPicker(r.key)}>
                {f("otherItem")}
              </button>
              <button type="button" className="min-h-10 px-2.5 text-sm underline underline-offset-4" onClick={() => set(r.key, { kept: true })} data-used-keep={r.key}>
                {f("keepAsIs")}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };
  const box = (title: string, list: UsedRow[], action?: ReactNode) => (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex min-h-11 items-center justify-between gap-2 px-3 py-1.5 text-[15px] font-bold">
        {title} {action}
      </div>
      {list.map(row)}
    </div>
  );

  return (
    <>
      <p className={hasFile ? "text-[15px] text-muted-foreground" : "rounded-lg bg-accent px-3 py-2 text-[15px] text-accent-foreground"}>{f(hasFile ? "readHint" : "noFileHint")}</p>
      {reading && (
        <p className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm" role="status" data-used-reading>
          <Loader2 className="h-4 w-4 animate-spin" /> {f("reading")}
        </p>
      )}
      {failed && !reading && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-[#b45309] bg-card px-3 py-2 text-sm" data-used-failed={failed}>
          <span>{f(failed)}</span>
          <Button size="sm" variant="outline" className="h-10" onClick={onRead}>
            <RefreshCw /> {f("readAgain")}
          </Button>
        </div>
      )}
      {SECTIONS.map((sec) => {
        const list = rows.filter((r) => r.source === "file" && r.section === sec);
        if (!list.length) return null;
        const fillable = !ONE_BY_ONE.has(sec) && openRows(list).length > 0;
        return (
          <div key={sec} data-used-section={sec}>
            {box(
              f(`sec_${sec}` as FloorKey),
              list,
              fillable && (
                <button type="button" className="h-10 rounded-lg border border-input bg-card px-3 text-sm font-bold" onClick={() => setRows(sameAsFile(rows, (r) => r.source === "file" && r.section === sec))} data-used-allsame={sec}>
                  {f("allSame")}
                </button>
              ),
            )}
          </div>
        );
      })}
      {extras.length > 0 && <div data-used-section="extra">{box(f(hasFile ? "sec_extra" : "sec_paper"), extras)}</div>}
      <Button variant="outline" className="h-12 w-full rounded-xl border-dashed text-[15px] font-bold" onClick={() => setPicker("")} data-used-add>
        <Plus /> {f("addItem")}
      </Button>
      <ItemPicker
        open={picker !== null}
        first={picker ? (rows.find((r) => r.key === picker)?.name ?? "") : ""}
        stock={stock}
        onClose={() => setPicker(null)}
        onPick={(item, text, unit) => {
          if (picker) {
            if (item) link(picker, item);
            else set(picker, { name: text, unit, kept: true });
          } else {
            const same = item && rows.find((r) => r.itemId === item.id);
            // Already in the list: no second row for the same item.
            if (!same)
              setRows([
                ...rows,
                { key: `a${Date.now()}`, source: "added", section: "", name: item?.name ?? text, code: item?.code ?? "", color: "", lengthMm: 0, unit: item?.unit ?? unit, plan: null, qty: "", state: "empty", itemId: item?.id ?? null, kept: true },
              ]);
          }
          setPicker(null);
        }}
      />
    </>
  );
}

const WORKSHOP_UNITS = ["عود", "قطعة", "متر", "علبة", "كيلو", "لفة"];

function ItemPicker({ open, first, stock, onClose, onPick }: { open: boolean; first: string; stock: FloorItem[]; onClose: () => void; onPick: (item: FloorItem | null, text: string, unit: string) => void }) {
  const f = useF();
  const [q, setQ] = useState("");
  const [unit, setUnit] = useState("قطعة");
  useEffect(() => {
    if (open) setQ("");
  }, [open]);
  const text = q.trim() || first;
  const found = q.trim() ? searchItems(q, stock) : first ? [...new Set([...suggestItems(first, stock, 8), ...stock])].slice(0, 30) : stock.slice(0, 30);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-3" data-used-picker>
        <DialogHeader>
          <DialogTitle>{f("addTitle")}</DialogTitle>
        </DialogHeader>
        <input className="h-11 rounded-lg border border-input bg-field px-3 text-base focus:bg-card" placeholder={f("search")} aria-label={f("search")} value={q} onChange={(e) => setQ(e.target.value)} data-used-search />
        <div className="min-h-0 flex-1 overflow-y-auto">
          {found.map((x) => (
            <button key={x.id} type="button" className="block min-h-11 w-full border-b px-1 py-2 text-start text-[15px]" onClick={() => onPick(x, "", "")} data-used-found={x.id}>
              {x.name} <span className="text-sm text-muted-foreground">{x.unit}</span>
            </button>
          ))}
        </div>
        {text && (
          <div className="flex items-center gap-2">
            <select className="h-11 rounded-lg border border-input bg-field px-2" aria-label={f("unit")} value={unit} onChange={(e) => setUnit(e.target.value)}>
              {WORKSHOP_UNITS.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
            <Button variant="outline" className="h-11 flex-1 whitespace-normal" onClick={() => onPick(null, text, unit)} data-used-typed>
              {f("addAsTyped", { text })}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Finish({ rows, busy, disabled, onFinish }: { rows: UsedRow[]; busy: boolean; disabled: boolean; onFinish: () => void }) {
  const f = useF();
  const n = openRows(rows).length;
  const why = !rows.length ? f("noRows") : n === 1 ? f("left1") : n === 2 ? f("left2") : n ? f("leftN", { n }) : "";
  return (
    <div className="sticky bottom-0 -mx-1 space-y-1.5 bg-background/95 px-1 pb-3 pt-2">
      {why && (
        <p className="text-center text-sm font-bold text-[#8a4b08]" data-used-left={n}>
          {why}
        </p>
      )}
      <Button className={`${big} ${gold}`} disabled={!!why || disabled} onClick={onFinish} data-floor-finish>
        {busy && <Loader2 className="animate-spin" />} {f("confirm")}
      </Button>
    </div>
  );
}
