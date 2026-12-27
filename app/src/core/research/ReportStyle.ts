import { lstat, readFile } from "@tauri-apps/plugin-fs";
import md5 from "md5";
import { z } from "zod";
import { documentKey, documentPath } from "./DocumentFile";
import { readSlideDeck, type DeckRun, type DeckSlide, type SlideDeck } from "./SlideDeck";

const pct = z.number().min(0).max(100);
const pt = z.number().positive().max(400);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const font = z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,47}$/u);
const count = z.number().int().min(1).max(1800);
const block = z.object({ kind: z.enum(["title", "body", "image"]), x: pct, y: pct, w: pct, h: pct });
const layout = z.object({
  pages: count,
  aspectRatio: z.number().min(0.1).max(10),
  blocksPct: z.array(block).min(1).max(8),
});

// 生成材料和本机缓存共用一份字段白名单，不能带入旧稿正文、文件名、地址、图片或批注。
const schema = z.object({
  schema: z.literal(1),
  decks: z.number().int().min(1).max(6),
  pages: count,
  titlePt: pt.optional(),
  bodyPt: pt.optional(),
  fonts: z.array(font).max(4),
  titleColor: color.optional(),
  bodyColor: color.optional(),
  colors: z.array(color).max(6),
  background: color.optional(),
  meanImageAreaPct: pct,
  layouts: z.array(layout).min(1).max(3),
});
export type ReportStyle = z.infer<typeof schema>;
type Block = z.infer<typeof block>;
type Layout = z.infer<typeof layout>;

function key(root: string) {
  if (!root.trim()) throw new Error("styleStorage");
  return "labweave.report.style.v1." + md5(documentKey(root));
}

export function storedReportStyle(root: string): { style?: ReportStyle; error?: boolean } {
  try {
    const saved = localStorage.getItem(key(root));
    return saved ? { style: schema.parse(JSON.parse(saved)) } : {};
  } catch {
    return { error: true };
  }
}

export function readReportStyle(root: string): ReportStyle | undefined {
  return storedReportStyle(root).style;
}

export function saveReportStyle(root: string, style?: ReportStyle) {
  if (style) localStorage.setItem(key(root), JSON.stringify(schema.parse(style)));
  else localStorage.removeItem(key(root));
}

// 只记项目内的相对位置。旧稿须再次由用户点选，不能被自动附到下次会话。
const finalDeck = /^汇报\/[^/\\:*?"<>|]+\/汇报(?:-[1-9]\d*)?\.pptx$/;
export function rememberFinal(root: string, path: string) {
  const base = documentPath(root).replace(/\/$/, "") + "/";
  const file = documentPath(path);
  const relative = file.slice(base.length);
  if (documentKey(file.slice(0, base.length)) !== documentKey(root) || !finalDeck.test(relative))
    throw new Error("styleStorage");
  localStorage.setItem(key(root) + ".final", relative);
}
export function previousFinal(root: string) {
  try {
    const relative = localStorage.getItem(key(root) + ".final");
    if (!relative || !finalDeck.test(relative) || /[. ]$/.test(relative.split("/")[1])) return;
    return documentPath(root).replace(/\/$/, "") + "/" + relative;
  } catch {
    return undefined;
  }
}

class Frequency<T> {
  private weights = new Map<T, number>();
  add(value: T | undefined, weight = 1) {
    if (value !== undefined) this.weights.set(value, (this.weights.get(value) ?? 0) + weight);
  }
  top(n: number): T[] {
    return [...this.weights]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([value]) => value);
  }
  get first(): T | undefined {
    return this.top(1)[0];
  }
}

function hex(input?: string) {
  if (!input) return;
  const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(input);
  if (!match || Number(match[4]) < 0.5 || match.slice(1, 4).some((v) => Number(v) > 255)) return;
  return (
    "#" +
    match
      .slice(1, 4)
      .map((n) => Number(n).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

const bounded = (ratio: number) => Math.max(0, Math.min(100, Math.round(100 * ratio)));
const area = (block: Block) => block.w * block.h;
const largest = (a: Block, b: Block) => area(b) - area(a);

type TextBlock = { block: Block; runs: DeckRun[]; maxPt: number; placeholder?: string };
function findTitle(text: TextBlock[]) {
  return (
    text.find((item) => item.placeholder === "title") ??
    text
      .filter((item) => !item.placeholder && item.block.y <= 22 && item.maxPt >= 14)
      .sort((a, b) => b.maxPt - a.maxPt || a.block.y - b.block.y || largest(a.block, b.block))[0]
  );
}

class StyleAnalysis {
  private titlePt = new Frequency<number>();
  private bodyPt = new Frequency<number>();
  private titleColor = new Frequency<string>();
  private bodyColor = new Frequency<string>();
  private backgrounds = new Frequency<string>();
  private palette = new Frequency<string>();
  private fonts = new Frequency<string>();
  private layouts = new Map<string, Layout>();
  private coverage = 0;
  private pages = 0;

  add(deck: SlideDeck) {
    const before = this.pages;
    const ratio = deck.width / deck.height;
    if (!Number.isFinite(ratio) || ratio < 0.1 || ratio > 10) throw new Error("styleInvalid");
    for (const slide of deck.slides) this.addPage(slide, deck);
    if (this.pages === before) throw new Error("styleInvalid");
  }

  private addPage(slide: DeckSlide, deck: SlideDeck) {
    const pictures: Block[] = [];
    const text: TextBlock[] = [];
    // 百分比栅格求图片覆盖面积，重叠和超出页面部分不重复计入。
    const pixels = new Uint8Array(10000);
    const fills = new Set<string>();
    for (const shape of slide.shapes) {
      if (shape.kind !== "picture" && shape.kind !== "box") continue;
      const x = bounded(shape.x / deck.width),
        y = bounded(shape.y / deck.height);
      const w = bounded((shape.x + shape.w) / deck.width) - x,
        h = bounded((shape.y + shape.h) / deck.height) - y;
      if (!(w > 0 && h > 0)) continue;
      if (shape.kind === "picture") {
        pictures.push({ kind: "image", x, y, w, h });
        for (let row = y; row < y + h; row++) pixels.fill(1, row * 100 + x, row * 100 + x + w);
      } else {
        const fill = hex(shape.fill);
        if (fill) fills.add(fill);
        if (shape.pageNumber || !shape.text || shape.placeholder === "other") continue;
        const runs = shape.text.paragraphs
          .flatMap((p) => p.runs)
          .filter((r) => r.size > 0 && r.size <= 400 && r.text.replace(/[\s\u200b]/g, ""));
        if (runs.length)
          text.push({
            block: { kind: "body", x, y, w, h },
            runs,
            maxPt: runs.reduce((size, run) => Math.max(size, run.size), 0),
            placeholder: shape.placeholder,
          });
      }
    }
    if (!pictures.length && !text.length) return;
    this.pages++;
    this.backgrounds.add(hex(slide.background));
    for (const fill of fills) this.palette.add(fill);
    const title = findTitle(text);
    if (title) title.block.kind = "title";
    for (const item of text) {
      const sizes = item === title ? this.titlePt : this.bodyPt;
      const colors = item === title ? this.titleColor : this.bodyColor;
      for (const run of item.runs) {
        const weight = Math.min(120, run.text.trim().length);
        const tint = hex(run.color);
        sizes.add(Math.round(run.size * 2) / 2, weight);
        colors.add(tint, weight);
        this.palette.add(tint);
        if (run.font && font.safeParse(run.font).success) this.fonts.add(run.font, weight);
      }
    }
    this.coverage += pixels.reduce((n, p) => n + p, 0);
    const figures = pictures
      .sort(largest)
      .filter((p, index) => area(p) >= 150 || (!text.length && !index))
      .slice(0, 4);
    const bodies = text
      .filter((item) => item !== title)
      .map((item) => item.block)
      .sort(largest)
      .slice(0, 3);
    const blocksPct = [...(title ? [title.block] : []), ...figures, ...bodies];
    const aspectRatio = Math.round((deck.width / deck.height) * 100) / 100;
    // 小幅拖动后仍归到同一种版式，代表框直接采用原页位置，避免平均后相互遮挡。
    const signature = [
      aspectRatio,
      ...blocksPct.map((b) => b.kind + [b.x, b.y, b.w, b.h].map((n) => Math.round(n / 15)).join("/")),
    ].join("|");
    const existing = this.layouts.get(signature);
    if (existing) existing.pages++;
    else this.layouts.set(signature, { aspectRatio, pages: 1, blocksPct });
  }

  finish(decks: number): ReportStyle {
    return schema.parse({
      schema: 1,
      decks,
      pages: this.pages,
      titlePt: this.titlePt.first,
      bodyPt: this.bodyPt.first,
      fonts: this.fonts.top(4),
      colors: this.palette.top(6),
      titleColor: this.titleColor.first,
      bodyColor: this.bodyColor.first,
      background: this.backgrounds.first,
      meanImageAreaPct: Math.round(this.coverage / this.pages / 10) / 10,
      layouts: [...this.layouts.values()].sort((a, b) => b.pages - a.pages).slice(0, 3),
    });
  }
}

export async function learnReportStyle(paths: string[], signal?: AbortSignal): Promise<ReportStyle> {
  const files = [...new Map(paths.map((path) => [documentKey(path), path])).values()];
  if (!files.length || files.length > 6) throw new Error("styleCount");
  const analysis = new StyleAnalysis();
  // 逐份处理，只把汇总结果留给下一份，防止多个大文件同时驻留内存。
  for (const path of files) {
    signal?.throwIfAborted();
    if (!/\.pptx$/i.test(path)) throw new Error("styleInvalid");
    const info = await lstat(path);
    if (!info.isFile || info.isSymlink) throw new Error("styleInvalid");
    if (info.size > 160 * 1024 * 1024) throw new Error("styleSize");
    const bytes = await readFile(path);
    if (bytes.length !== info.size) throw new Error("styleInvalid");
    signal?.throwIfAborted();
    analysis.add(await readSlideDeck(bytes, { metadataOnly: true }));
  }
  signal?.throwIfAborted();
  return analysis.finish(files.length);
}
