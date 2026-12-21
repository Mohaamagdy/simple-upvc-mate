import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Eye, FileText, ImageIcon, Paperclip, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import {
  DOC_TOO_BIG,
  addPaymentAttachment,
  deletePaymentAttachment,
  getAttachmentUrl,
  type PaymentFileTarget,
} from "@/lib/db";
import { useStore } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { useT, type TKey } from "@/lib/i18n";
import { fmtDate } from "@/lib/format";
import { isPdf, isPhoto, uploadProblem } from "@/lib/upload-file";
import { useIsMobile } from "@/hooks/use-mobile";
import { confirmDialog } from "@/lib/confirm";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PaymentAttachment } from "@/lib/types";

/** Anything stored in the attachments bucket: bill files, payment proof, job files. */
export type StoredFile = {
  id: string;
  name: string;
  storagePath?: string;
  size: number;
  type: string;
  uploadedAt?: string;
};

export const fileSizeText = (size: number) =>
  size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;

/** The message for a failed upload: the 2 MB cap gets its own words. */
export function uploadErrorText(e: unknown, t: (k: TKey) => string): string {
  const msg = e instanceof Error ? e.message : String(e);
  return msg === DOC_TOO_BIG ? t("docOver2mb") : msg;
}

const ACCEPT_DOCS = ".pdf,.jpg,.jpeg,.png,.webp";

/**
 * A list of files with a preview beside it.
 * Desktop: the list on one side and the open file on the other, in a box at the
 * bottom of the page. Phone: tapping a file opens it full screen with a close
 * button. A file is only fetched when someone opens it, to keep traffic low.
 */
export function AttachmentsPanel({
  files,
  onAdd,
  onDelete,
  accept = ACCEPT_DOCS,
  allowed,
  emptyText,
}: {
  files: StoredFile[];
  /** Leave out to hide the attach button. */
  onAdd?: (files: File[]) => Promise<void>;
  /** Leave out to hide delete. */
  onDelete?: (file: StoredFile) => Promise<void>;
  accept?: string;
  /** Which picked files are allowed (by name); defaults to `accept`'s extensions. */
  allowed?: (f: File) => boolean;
  emptyText?: string;
}) {
  const t = useT();
  const isMobile = useIsMobile();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const open = files.find((f) => f.id === openId) ?? null;
  const exts = useMemo(() => accept.split(",").map((x) => x.trim().replace(/^\./, "").toLowerCase()), [accept]);
  const isAllowed = allowed ?? ((f: File) => exts.includes(f.name.split(".").pop()?.toLowerCase() ?? ""));

  const urlFor = async (f: StoredFile) => {
    if (urls[f.id]) return urls[f.id];
    const url = await getAttachmentUrl(f);
    setUrls((u) => ({ ...u, [f.id]: url }));
    return url;
  };

  const show = async (f: StoredFile) => {
    // A PDF reads badly inside a phone page: open it in the phone's own viewer.
    if (isMobile && isPdf(f)) {
      const tab = window.open("", "_blank");
      try {
        const url = await urlFor(f);
        if (tab) tab.location.href = url;
        else window.open(url, "_blank", "noopener");
      } catch (e) {
        tab?.close();
        toast.error(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    setOpenId(f.id);
    if (urls[f.id]) return;
    setLoadingId(f.id);
    try {
      await urlFor(f);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      setOpenId(null);
    } finally {
      setLoadingId(null);
    }
  };

  const download = async (f: StoredFile) => {
    try {
      const url = await getAttachmentUrl(f, true);
      window.open(url, "_blank", "noopener");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const pick = async (list: FileList | null) => {
    const picked = Array.from(list ?? []);
    if (inputRef.current) inputRef.current.value = "";
    if (!picked.length || !onAdd) return;
    if (picked.some((f) => !isAllowed(f))) return void toast.error(t("onlyPhotoPdf"));
    if (picked.some((f) => uploadProblem(f, "doc"))) return void toast.error(t("docOver2mb"));
    setBusy(true);
    try {
      await onAdd(picked);
      toast.success(t("filesAttached"));
    } catch (e) {
      toast.error(uploadErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (f: StoredFile) => {
    if (!onDelete || !(await confirmDialog(t("deleteFileConfirm")))) return;
    try {
      await onDelete(f);
      if (openId === f.id) setOpenId(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const list = (
    <div className="min-w-0 space-y-2" data-attachments-list>
      {onAdd && (
        <>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={accept}
            className="hidden"
            onChange={(e) => void pick(e.target.files)}
          />
          <Button variant="outline" size="sm" disabled={busy} onClick={() => inputRef.current?.click()} data-attach-file>
            <Upload className="me-1 h-4 w-4" /> {busy ? t("uploading") : t("attach")}
          </Button>
        </>
      )}
      {files.length === 0 ? (
        <div className="py-4 text-center text-sm text-muted-foreground">{emptyText ?? t("noFilesYet")}</div>
      ) : (
        <ul className="space-y-2">
          {files.map((f) => {
            const Icon = isPhoto(f) ? ImageIcon : FileText;
            const active = f.id === openId;
            return (
              <li
                key={f.id}
                className={`flex items-center justify-between gap-2 rounded-lg border p-2.5 ${active ? "border-primary bg-primary/5" : ""}`}
              >
                <button type="button" className="min-w-0 flex-1 text-start" onClick={() => void show(f)}>
                  <div className="truncate text-sm font-medium">
                    <Icon className="me-1.5 inline h-4 w-4 text-muted-foreground" />
                    {f.name}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {fileSizeText(f.size)}
                    {f.uploadedAt ? ` · ${fmtDate(f.uploadedAt)}` : ""}
                  </div>
                </button>
                <div className="flex shrink-0 gap-1">
                  <Button size="icon" variant="outline" aria-label={t("preview")} onClick={() => void show(f)}>
                    <Eye className="h-4 w-4" />
                  </Button>
                  <Button size="icon" variant="outline" aria-label={t("download")} onClick={() => void download(f)}>
                    <Download className="h-4 w-4" />
                  </Button>
                  {onDelete && (
                    <Button size="icon" variant="ghost" aria-label={t("delete")} onClick={() => void remove(f)}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  const body = (f: StoredFile, tall: string) => {
    const url = urls[f.id];
    if (!url || loadingId === f.id) {
      return <div className="py-16 text-center text-sm text-muted-foreground">{t("loading")}</div>;
    }
    if (isPhoto(f)) {
      return <img src={url} alt={f.name} className={`mx-auto w-full object-contain ${tall}`} />;
    }
    if (isPdf(f)) {
      return <iframe src={url} title={f.name} className={`w-full rounded border-0 ${tall}`} />;
    }
    return (
      <div className="space-y-3 py-12 text-center text-sm text-muted-foreground">
        <div>{t("noPreviewForFile")}</div>
        <Button variant="outline" size="sm" onClick={() => void download(f)}>
          <Download className="me-1 h-4 w-4" /> {t("download")}
        </Button>
      </div>
    );
  };

  if (isMobile) {
    return (
      <>
        {list}
        <Dialog open={!!open} onOpenChange={(v) => !v && setOpenId(null)}>
          <DialogContent
            className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-2 rounded-none p-3 pt-12 sm:rounded-none"
            data-attachment-fullscreen
          >
            <DialogHeader className="sr-only">
              <DialogTitle>{open?.name ?? ""}</DialogTitle>
            </DialogHeader>
            {open && (
              <>
                <div className="min-h-0 flex-1 overflow-auto">{body(open, "max-h-[calc(100dvh-7rem)]")}</div>
                <div className="flex justify-center gap-2">
                  <Button variant="outline" onClick={() => void download(open)}>
                    <Download className="me-1 h-4 w-4" /> {t("download")}
                  </Button>
                  <Button onClick={() => setOpenId(null)}>{t("close")}</Button>
                </div>
              </>
            )}
          </DialogContent>
        </Dialog>
      </>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      {list}
      <div className="min-h-[18rem] rounded-lg border bg-muted/30 p-2" data-attachment-preview>
        {open ? (
          <div className="space-y-2">
            <div className="truncate px-1 text-xs text-muted-foreground">{open.name}</div>
            {body(open, "h-[60vh]")}
          </div>
        ) : (
          <div className="flex h-full min-h-[16rem] items-center justify-center text-sm text-muted-foreground">
            {files.length ? t("pickFileToPreview") : t("previewShowsHere")}
          </div>
        )}
      </div>
    </div>
  );
}

/** May this person attach proof to this payment? Money users always; sales on their own pending one. */
function useCanAttach(target: PaymentFileTarget): boolean {
  const { profile } = useAuth();
  const requests = useStore((s) => s.paymentRequests);
  const role = profile?.role;
  if (role === "partner" || role === "accountant") return true;
  if (role === "sales" && "paymentId" in target) {
    const p = requests.find((x) => x.id === target.paymentId);
    return !!p && p.status === "pending" && p.createdBy === profile?.id;
  }
  return false;
}

/** Paperclip on a payment row: shows how many files it has and opens them. */
export function PaymentFilesButton({ target, size = "icon" }: { target: PaymentFileTarget; size?: "icon" | "sm" }) {
  const t = useT();
  const { profile } = useAuth();
  const all = useStore((s) => s.paymentAttachments);
  const [open, setOpen] = useState(false);
  const files = useMemo(
    () =>
      all.filter((a) =>
        "paymentId" in target ? a.paymentId === target.paymentId : a.supplierPaymentId === target.supplierPaymentId,
      ),
    [all, target],
  );
  const canAdd = useCanAttach(target);
  const canDelete = profile?.role === "partner";
  if (!files.length && !canAdd) return null;

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size={size}
        className={size === "icon" ? "relative" : ""}
        aria-label={t("paymentFiles")}
        title={t("paymentFiles")}
        onClick={() => setOpen(true)}
        data-payment-files
      >
        <Paperclip className={`h-4 w-4 ${files.length ? "text-primary" : "text-muted-foreground"}`} />
        {size === "sm" && <span className="ms-1">{t("paymentFiles")}</span>}
        {files.length > 0 && (
          <span className="absolute -end-0.5 -top-0.5 min-w-4 rounded-full bg-primary px-1 text-[10px] leading-4 text-primary-foreground">
            {files.length}
          </span>
        )}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] max-w-4xl overflow-y-auto" data-payment-files-dialog>
          <DialogHeader>
            <DialogTitle>{t("paymentFiles")}</DialogTitle>
          </DialogHeader>
          <AttachmentsPanel
            files={files}
            emptyText={t("noPaymentFiles")}
            onAdd={
              canAdd
                ? async (picked) => {
                    for (const f of picked) await addPaymentAttachment(target, f);
                  }
                : undefined
            }
            onDelete={canDelete ? (f) => deletePaymentAttachment(f as PaymentAttachment) : undefined}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * A payment's files as small thumbnails (the payment's read-only view). Pressing
 * one opens it large; with none, one line and a small "attach" link. Same rights
 * as the paperclip: money users attach, partners delete.
 */
export function PaymentFilesStrip({ target }: { target: PaymentFileTarget }) {
  const t = useT();
  const { profile } = useAuth();
  const isMobile = useIsMobile();
  const all = useStore((s) => s.paymentAttachments);
  const files = useMemo(
    () =>
      all.filter((a) =>
        "paymentId" in target ? a.paymentId === target.paymentId : a.supplierPaymentId === target.supplierPaymentId,
      ),
    [all, target],
  );
  const canAdd = useCanAttach(target);
  const canDelete = profile?.role === "partner";
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const open = files.find((f) => f.id === openId) ?? null;

  // Photos show as thumbnails, so their links are fetched when the view opens.
  useEffect(() => {
    let live = true;
    for (const f of files) {
      if (urls[f.id] || !isPhoto(f)) continue;
      getAttachmentUrl(f)
        .then((u) => live && setUrls((x) => ({ ...x, [f.id]: u })))
        .catch(() => undefined);
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files]);

  const urlFor = async (f: PaymentAttachment) => {
    if (urls[f.id]) return urls[f.id];
    const u = await getAttachmentUrl(f);
    setUrls((x) => ({ ...x, [f.id]: u }));
    return u;
  };

  const show = async (f: PaymentAttachment) => {
    try {
      if (isMobile && isPdf(f)) {
        window.open(await urlFor(f), "_blank", "noopener");
        return;
      }
      setOpenId(f.id);
      await urlFor(f);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      setOpenId(null);
    }
  };

  const download = async (f: PaymentAttachment) => {
    try {
      window.open(await getAttachmentUrl(f, true), "_blank", "noopener");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const remove = async (f: PaymentAttachment) => {
    if (!(await confirmDialog(t("deleteFileConfirm")))) return;
    try {
      await deletePaymentAttachment(f);
      setOpenId(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const pick = async (list: FileList | null) => {
    const picked = Array.from(list ?? []);
    if (inputRef.current) inputRef.current.value = "";
    if (!picked.length) return;
    const okExt = (f: File) => ["pdf", "jpg", "jpeg", "png", "webp"].includes(f.name.split(".").pop()?.toLowerCase() ?? "");
    if (picked.some((f) => !okExt(f))) return void toast.error(t("onlyPhotoPdf"));
    if (picked.some((f) => uploadProblem(f, "doc"))) return void toast.error(t("docOver2mb"));
    setBusy(true);
    try {
      for (const f of picked) await addPaymentAttachment(target, f);
      toast.success(t("filesAttached"));
    } catch (e) {
      toast.error(uploadErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-payment-files-strip>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-muted-foreground">{t("paymentFiles")}</h3>
        {canAdd && (
          <>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={ACCEPT_DOCS}
              className="hidden"
              onChange={(e) => void pick(e.target.files)}
            />
            <button
              type="button"
              className="text-sm font-semibold text-primary hover:underline disabled:opacity-60"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              data-attach-file
            >
              {busy ? t("uploading") : `+ ${t("pvAttachPhoto")}`}
            </button>
          </>
        )}
      </div>
      {files.length === 0 ? (
        <p className="mt-1.5 text-sm text-muted-foreground">{t("noPaymentFiles")}</p>
      ) : (
        <ul className="mt-2.5 flex flex-wrap gap-2">
          {files.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                onClick={() => void show(f)}
                title={f.name}
                aria-label={`${t("preview")} ${f.name}`}
                className="flex h-16 w-16 flex-col items-center justify-center overflow-hidden rounded-lg border bg-muted/40 hover:border-primary"
              >
                {isPhoto(f) && urls[f.id] ? (
                  <img src={urls[f.id]} alt="" className="h-full w-full object-cover" />
                ) : (
                  <>
                    <FileText className="h-5 w-5 text-muted-foreground" />
                    <span className="mt-1 w-full truncate px-1 text-[10px] text-muted-foreground">{f.name}</span>
                  </>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!open} onOpenChange={(v) => !v && setOpenId(null)}>
        <DialogContent className="flex max-h-[94dvh] max-w-3xl flex-col gap-3" data-payment-file-preview>
          <DialogHeader>
            <DialogTitle className="truncate text-base">{open?.name ?? ""}</DialogTitle>
          </DialogHeader>
          {open && (
            <>
              <div className="min-h-0 flex-1 overflow-auto rounded-md border bg-muted/30">
                {!urls[open.id] ? (
                  <div className="py-16 text-center text-sm text-muted-foreground">{t("loading")}</div>
                ) : isPhoto(open) ? (
                  <img src={urls[open.id]} alt={open.name} className="mx-auto max-h-[70dvh] w-full object-contain" />
                ) : isPdf(open) ? (
                  <iframe src={urls[open.id]} title={open.name} className="h-[70dvh] w-full border-0" />
                ) : (
                  <div className="py-16 text-center text-sm text-muted-foreground">{t("noPreviewForFile")}</div>
                )}
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                {canDelete && (
                  <Button variant="ghost" onClick={() => void remove(open)}>
                    <Trash2 className="me-1 h-4 w-4 text-destructive" /> {t("delete")}
                  </Button>
                )}
                <Button variant="outline" onClick={() => void download(open)}>
                  <Download className="me-1 h-4 w-4" /> {t("download")}
                </Button>
                <Button onClick={() => setOpenId(null)}>{t("close")}</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** An optional "transfer screenshot" picker for the forms that record a payment. */
export function ProofPicker({ files, onChange }: { files: File[]; onChange: (f: File[]) => void }) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const pick = (list: FileList | null) => {
    const picked = Array.from(list ?? []);
    if (ref.current) ref.current.value = "";
    if (!picked.length) return;
    if (picked.some((f) => !/\.(pdf|jpe?g|png|webp)$/i.test(f.name))) return void toast.error(t("onlyPhotoPdf"));
    if (picked.some((f) => uploadProblem(f, "doc"))) return void toast.error(t("docOver2mb"));
    onChange([...files, ...picked]);
  };
  return (
    <div className="flex flex-wrap items-center gap-2" data-proof-picker>
      <input ref={ref} type="file" multiple accept={ACCEPT_DOCS} className="hidden" onChange={(e) => pick(e.target.files)} />
      <Button type="button" variant="outline" size="sm" onClick={() => ref.current?.click()}>
        <Paperclip className="me-1 h-4 w-4" /> {t("attachProof")}
      </Button>
      {files.map((f, i) => (
        <span key={`${f.name}-${i}`} className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs">
          {f.name}
          <button type="button" aria-label={t("delete")} onClick={() => onChange(files.filter((_, j) => j !== i))}>
            ×
          </button>
        </span>
      ))}
    </div>
  );
}

/** Attach the picked proof after the payment is saved; a failed upload doesn't undo the payment. */
export async function attachProof(target: PaymentFileTarget, files: File[], t: (k: TKey) => string) {
  if (!files.length) return;
  try {
    for (const f of files) await addPaymentAttachment(target, f);
  } catch (e) {
    toast.error(`${t("proofNotAttached")} ${uploadErrorText(e, t)}`);
  }
}
