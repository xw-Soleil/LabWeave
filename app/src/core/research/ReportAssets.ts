import type { ResearchSidecar } from "./AiSidecarBuilder";
import type { ImageRotation } from "./ImageRotation";
import { contentHash } from "./SnapshotBoard";
import type { ReviewItem } from "./StageReview";

export type AssetMode = "must" | "lead" | "reserve" | "exclude";
export type AssetSelection = ReadonlyMap<string, AssetMode>;
export type ImagePlan = { id: string; mode: AssetMode; background: boolean; title: string };
type Attachment = { blob: Blob; rotation: ImageRotation };
export type ReportAsset = ImagePlan & Attachment & { key: string; group?: string; copies: number };

const fingerprints = new WeakMap<Blob, Promise<string>>();
function digest(blob: Blob) {
  let value = fingerprints.get(blob);
  if (!value) {
    value = blob.arrayBuffer().then((bytes) => contentHash(new Uint8Array(bytes)));
    fingerprints.set(blob, value);
    void value.catch(() => fingerprints.delete(blob));
  }
  return value;
}

// 手动选择按内容记录。换图或调整阶段后，不能因为卡片编号没变就发送另一张图。
export async function rankAssets(
  sidecar: ResearchSidecar,
  picked: readonly ReviewItem[],
  attachments: Map<string, Attachment>,
  selection: AssetSelection = new Map(),
  signal?: AbortSignal,
  gallery = false,
): Promise<ReportAsset[]> {
  const current = new Map(picked.filter((item) => item.kind === "card").map((item) => [item.id, item]));
  const sections = new Map(sidecar.sections.map((s) => [s.id, s.title]));
  const related = new Set<string>();
  for (const edge of sidecar.edges) {
    if (current.has(edge.from)) related.add(edge.to);
    if (current.has(edge.to)) related.add(edge.from);
  }
  const candidates = sidecar.cards
    .flatMap((card) => {
      const attachment = attachments.get(card.id);
      if (!attachment) return [];
      const item = current.get(card.id);
      const group = card.sectionId ? sections.get(card.sectionId) : undefined;
      const title = card.title || item?.title || card.text?.slice(0, 80) || card.file?.path.split(/[\\/]/).at(-1) || "";
      const score =
        (item ? 100 : 0) +
        (item?.mark ? 30 : 0) +
        (related.has(card.id) ? 10 : 0) +
        (card.file?.page ? 5 : 0) +
        (item?.change === "added" ? 3 : 0);
      if (!gallery && !item && !selection.size) return [];
      return [{ asset: { ...attachment, id: card.id, group, title, background: !item }, score }];
    })
    .sort((a, b) => b.score - a.score);
  const unique = new Map<string, ReportAsset>();
  let leads = 0;
  for (const { asset: item } of candidates) {
    signal?.throwIfAborted();
    const key = item.blob.size > 8 * 1024 * 1024 ? "id:" + item.id : item.rotation + ":" + (await digest(item.blob));
    const copy = unique.get(key);
    if (copy) {
      copy.copies++;
      continue;
    }
    const mode = selection.get(key) ?? (selection.size || item.background ? "exclude" : leads < 4 ? "lead" : "reserve");
    if (mode === "lead" || mode === "must") leads++;
    unique.set(key, { ...item, key, mode, copies: 1 });
  }
  if (!gallery && [...selection].some(([key, mode]) => mode === "must" && !unique.has(key)))
    throw new Error("researchReport.assetUnavailable");
  const order = { must: 0, lead: 1, reserve: 2, exclude: 3 };
  return [...unique.values()].sort((a, b) => order[a.mode] - order[b.mode]);
}

export function requestedAssets(text: string) {
  return new Set(text.match(/(?<![A-Za-z0-9_])I[1-9]\d{0,5}(?![A-Za-z0-9_])/g) ?? []);
}

export function recommendedAssets(answer: string, candidates: readonly ReportAsset[]) {
  const ids = JSON.parse(answer.trim().replace(/^```(?:json)?\s*|\s*```$/g, "")) as unknown;
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 4 ||
    ids.some((id) => !Number.isInteger(id) || id < 1 || id > candidates.length) ||
    new Set(ids).size !== ids.length
  ) {
    throw new Error("researchReport.invalidResponse");
  }
  return new Set(ids.map((n) => candidates[n - 1].id));
}
