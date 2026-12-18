import { getAttachmentUrl } from "./db";
import type { OrderAttachment } from "./types";

/**
 * Prints a job file as it is (the cutting file for the technicians, 0065).
 * On a computer the PDF goes straight to the print dialog from a hidden frame.
 * Phones can't print a PDF from a page, so there it opens in the viewer,
 * which has print and share.
 */
export async function printAttachment(att: Pick<OrderAttachment, "name" | "storagePath" | "dataUrl">): Promise<void> {
  const isPdf = /\.pdf$/i.test(att.name);
  const phone = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
  if (!isPdf || phone) {
    // Open the tab inside the tap, before any await, or the browser blocks it.
    const w = window.open("", "_blank");
    const url = await getAttachmentUrl(att);
    if (w) w.location.href = url;
    else window.location.href = url;
    return;
  }
  const url = await getAttachmentUrl(att);
  const res = await fetch(url);
  if (!res.ok) throw new Error(res.statusText || "download failed");
  const blob = new Blob([await res.arrayBuffer()], { type: "application/pdf" });
  const local = URL.createObjectURL(blob);
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.src = local;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(local, "_blank");
    }
    // Leave the frame long enough for the dialog to read it.
    setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(local);
    }, 60_000);
  };
  document.body.appendChild(frame);
}

/** The job's newest cutting file, if any. */
export const cuttingFileOf = (attachments: OrderAttachment[] | undefined) =>
  [...(attachments ?? [])].filter((a) => a.kind === "cutting").sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : -1))[0] ?? null;
