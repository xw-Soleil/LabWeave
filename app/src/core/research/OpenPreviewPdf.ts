import { createStore } from "@/utils/store";
import { toast } from "sonner";
import { documentError, openDocumentFile } from "./DocumentTab";
import { lastPdfPosition } from "./PdfLastPosition";
import { ResearchFolder } from "./ResearchFolder";
import { fileKindOf } from "./ResearchShell";

/** 仅供指定起始文件的开发预览使用，沿用阅读器上次的页码和缩放。 */
export async function openPreviewPdf() {
  if (!ResearchFolder.getRoot()) return;
  try {
    const profile = await createStore("document-preview.json");
    const name = await profile.get("document");
    if (typeof name !== "string" || /[\\/:]/.test(name) || fileKindOf(name) !== "pdf") return;
    const path = ResearchFolder.toAbsolute(name);
    if (!ResearchFolder.isInside(path)) return;
    const page = await profile.get("initialPage");
    if (typeof page === "number" && Number.isSafeInteger(page) && page > 0 && !lastPdfPosition(path)) {
      await openDocumentFile(path, { pdf: { page } });
    } else await openDocumentFile(path);
  } catch (error) {
    toast.error(documentError(error));
  }
}
