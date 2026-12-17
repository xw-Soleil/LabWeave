import { store } from "@/state";
import { createStore } from "@/utils/store";
import { toast } from "sonner";
import { documentComparisonAtom, documentRedesignAtom } from "./DocumentLayoutPreview";
import { openDocumentFile, documentError } from "./DocumentTab";
import { ResearchFolder } from "./ResearchFolder";
import { fileKindOf } from "./ResearchShell";

/** 两个开发窗口各自指定起始排版和文档，不往共用的 localStorage 写入预览开关。 */
export async function openDocumentComparison() {
  const profile = await createStore("document-preview.json");
  const layout = await profile.get("layout");
  if (layout !== "original" && layout !== "redesign") return;
  store.set(documentRedesignAtom, layout === "redesign");
  store.set(documentComparisonAtom, true);
  const documents = await profile.get("documents");
  if (!Array.isArray(documents) || !ResearchFolder.getRoot()) return;
  for (const item of documents) {
    if (typeof item !== "string" || !isPreviewDocument(item)) continue;
    const path = ResearchFolder.toAbsolute(item);
    if (!ResearchFolder.isInside(path)) continue;
    try {
      await openDocumentFile(path);
    } catch (error) {
      toast.error(documentError(error));
    }
  }
}

function isPreviewDocument(relative: string) {
  const kind = fileKindOf(relative);
  return (
    (kind === "markdown" || kind === "pdf") &&
    relative.split(/[\\/]/).every((part) => part && part !== "." && part !== ".." && !part.includes(":"))
  );
}
