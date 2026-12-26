import { PdfErrorCode, type PdfDocumentObject } from "@embedpdf/models";
import type { PdfReaderEngine } from "./PdfReader";

type Source = { kind: string; ref: string; page?: number };
type Screenshot = { path: string; alt: string; ocr?: string; source?: Source };

function normalize(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/** 旧版桌面助手把识别原文直接写在 PNG 的 alt，普通图片的说明不作为页码证据。 */
export function screenshotAnchors(source: Source, image?: Screenshot): string[] | undefined {
  if (!image || source.kind !== "pdf" || source.page !== undefined || !source.ref) return;
  const origin = image.source;
  if (origin && (origin.kind !== "pdf" || origin.ref !== source.ref || origin.page !== undefined)) return;
  const desktop = /^\.workbench\/灵感库附件\/[\da-f]{32}\.png$/i.test(image.path);
  const raw = image.ocr?.trim() || (desktop ? image.alt : "");
  const text = normalize(raw.slice(0, 16000));
  const han = (text.match(/\p{Script=Han}/gu)?.length ?? 0) >= 20;
  const chunks = text.match(han ? /.{10}/gu : /.{16}/gu) ?? [];
  const distinct = [...new Set(chunks.filter((part) => new Set(part).size >= 6))];
  if (distinct.length < 2) return;
  // 从整张截图均匀取样，避免拿重复页眉和页脚决定页码。
  if (distinct.length <= 12) return distinct;
  return Array.from({ length: 12 }, (_, i) => distinct[Math.floor((i * (distinct.length - 1)) / 11)]);
}

/** 逐页读现有阅读器的文本层。只有独立片段覆盖充分、没有另一页同样匹配时才定位。 */
export async function screenshotPage(
  anchors: string[],
  pdf: PdfDocumentObject,
  engine: PdfReaderEngine,
  signal: AbortSignal,
): Promise<number | undefined> {
  const required = Math.max(2, Math.ceil(anchors.length * 0.6));
  let match: number | undefined;
  let score = 0;
  let runnerUp = 0;
  for (let index = 0; index < pdf.pageCount; index++) {
    if (signal.aborted) return;
    const task = engine.extractText(pdf, [index]);
    const cancel = () => task.abort({ code: PdfErrorCode.Cancelled, message: "fileClosed" });
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const page = normalize(await task.toPromise());
      if (signal.aborted) return;
      const count = anchors.filter((part) => page.includes(part)).length;
      if (count < required) {
        runnerUp = Math.max(runnerUp, count);
        continue;
      }
      if (match !== undefined) return;
      match = index + 1;
      score = count;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  // 仅相差一个片段时，可能是跨页截图或重复的页眉，继续保留原来的阅读位置。
  return score - runnerUp >= 2 ? match : undefined;
}
