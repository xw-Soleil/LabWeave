import z from "zod";
import { parseWebUrl } from "./InspirationLinks";
import { under } from "./ProjectRecord";
import { WORKBENCH_DIR } from "./ResearchShell";

/*
 * 灵感库：还没想清楚、暂时不上白板的想法、疑问、待办。属于整个项目，保存在项目的 .workbench 下。
 * 桌面端主文件保持兼容 0.3.6，扩展信息分开保存。每次改动前先重新读盘，发布前再次检查变更。
 *
 * 一条灵感 = 一句话 + 标签 + 图 + 出处 + 相关链接。出处可以是项目里的 PDF、笔记、白板，
 * 也可以是网页、视频（带时间点），或者「组会上王老师提的」这种随手写的一句。
 */

export const INSPIRATION_KINDS = ["idea", "question", "todo"] as const;
export type InspirationKind = (typeof INSPIRATION_KINDS)[number];

export const INSPIRATION_SOURCE_KINDS = ["pdf", "markdown", "board", "web", "video", "ai", "other"] as const;
export type InspirationSourceKind = (typeof INSPIRATION_SOURCE_KINDS)[number];

export const MAX_INSPIRATION_IMAGES = 9;
export const MAX_INSPIRATION_LINKS = 10;
export const MAX_TAG_LENGTH = 40;
export const MAX_QUOTE_LENGTH = 2000;
/** 贴进来的图存在这里，和灵感库的文件放在一起，不在文件面板里出现 */
export const INSPIRATION_ATTACHMENT_DIRECTORY = `${WORKBENCH_DIR}/灵感库附件`;

const placementSchema = z.object({
  /** 发过去时那块白板的名字 */
  board: z.string(),
  /** 白板文件相对项目文件夹的路径；还没存过的草稿是 "" */
  path: z.string().default(""),
  nodeId: z.string(),
  at: z.string(),
});

const sourceSchema = z.object({
  kind: z.enum(INSPIRATION_SOURCE_KINDS),
  /** 文件：相对项目文件夹的路径；网页、视频：网址；其他：空 */
  ref: z.string().default(""),
  /** 文件名、网页标题；「其他」是用户写的那句 */
  title: z.string(),
  page: z.number().int().positive().optional(),
  box: z.array(z.number().finite()).length(4).optional(),
  /** 视频时间点，单位秒 */
  time: z.number().int().nonnegative().optional(),
  /** 原文：PDF 里选中的、论坛里复制的 */
  quote: z.string().max(MAX_QUOTE_LENGTH).optional(),
});

const linkSchema = z.object({ url: z.string(), title: z.string().default("") });

const imageSchema = z.object({
  /** 相对项目文件夹 */
  path: z.string().min(1),
  width: z.number(),
  height: z.number(),
  /** 说明，搜索和 AI 用 */
  alt: z.string().default(""),
  source: sourceSchema.optional(),
  ocr: z.string().max(16000).optional(),
});

const insightSchema = z.object({
  title: z.string().max(80),
  summary: z.string().max(600),
  tags: z.array(z.string().min(1).max(MAX_TAG_LENGTH)).max(6),
});

const inspirationSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(INSPIRATION_KINDS),
  text: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** 只有待办用 */
  done: z.boolean().default(false),
  /** 发到过哪些白板；空的就是还没上过白板 */
  placed: z.array(placementSchema).default([]),
  /** 用 / 分层，比如「方法/位置编码」 */
  tags: z.array(z.string().min(1).max(MAX_TAG_LENGTH)).default([]),
  images: z.array(imageSchema).max(MAX_INSPIRATION_IMAGES).default([]),
  source: sourceSchema.optional(),
  insight: insightSchema.optional(),
  links: z.array(linkSchema).max(MAX_INSPIRATION_LINKS).default([]),
  /** 勾上的每次和 AI 对话都附上（下一步接 AI 时用） */
  forAi: z.boolean().default(false),
  /** 「先不想了，但留着」 */
  archivedAt: z.string().optional(),
  /** AI 记的要用户点「留下」才算数（下一步接 AI 时用） */
  author: z.enum(["user", "ai"]).default("user"),
});

/*
 * 版本号：zod 的 z.object 会丢掉不认识的字段，加了字段不升版本的话，
 * 旧版程序（比如同步盘另一头的电脑）改一次，新字段就没了。升了版本，旧版读到会报错，不会覆盖。
 * 仅在写入逐图出处、定位框、OCR 或 AI 整理结果后才需要版本 3。
 */
const FILE_VERSION = 3;
const fileSchema = z.object({
  version: z.union([z.literal(1), z.literal(2), z.literal(FILE_VERSION)]),
  items: z.array(inspirationSchema),
});

export type InspirationPlacement = z.infer<typeof placementSchema>;
export type InspirationSource = z.infer<typeof sourceSchema>;
export type InspirationLink = z.infer<typeof linkSchema>;
export type InspirationImage = z.infer<typeof imageSchema>;
export type Inspiration = z.infer<typeof inspirationSchema>;

export const INSPIRATION_FILE = `${WORKBENCH_DIR}/灵感库.json`;
const SUPPLEMENT = `${WORKBENCH_DIR}/灵感库补充.json`;
export const INSPIRATION_CHANGED_EVENT = "research:inspiration-changed";

export const inspirationPath = (root: string) => under(root, INSPIRATION_FILE);

/** 读写灵感库文件用的接口，路径都是完整路径。默认是桌面端的文件接口，测试里换成假的 */
export interface InspirationFiles {
  /** 安装版仍会写主文件，扩展信息按卡片 ID 单独保存。 */
  compatibility?: boolean;
  /** 文件不存在给 undefined */
  read(path: string): Promise<string | undefined>;
  /** 文件夹不存在会先建；要么整份写成，要么原文件不动 */
  write(path: string, text: string, beforePublish?: () => Promise<void>): Promise<void>;
}

const desktopFiles: InspirationFiles = {
  compatibility: true,
  async read(path) {
    const fs = await import("@tauri-apps/plugin-fs");
    return (await fs.exists(path)) ? fs.readTextFile(path) : undefined;
  },
  async write(path, text, beforePublish) {
    const fs = await import("@tauri-apps/plugin-fs");
    const folder = path.slice(0, path.lastIndexOf("/"));
    if (!(await fs.exists(folder))) await fs.mkdir(folder, { recursive: true });
    // 先写到旁边的临时文件再改名：写到一半断电或退出，原来那份还在
    const temporary = `${folder}/.灵感库.${crypto.randomUUID()}.tmp`;
    let published = false;
    try {
      await fs.writeTextFile(temporary, text);
      await beforePublish?.();
      await fs.rename(temporary, path);
      published = true;
    } finally {
      if (!published && (await fs.exists(temporary))) await fs.remove(temporary);
    }
  },
};

/** 文件还没有时是空的；内容不是我们写的样子就报错，不当成空的（否则下一次保存会把它盖掉） */
export function parseInspirations(text: string | undefined): Inspiration[] {
  if (text === undefined || text.trim() === "") return [];
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("inspiration.corrupt");
  }
  const parsed = fileSchema.safeParse(data);
  if (!parsed.success) {
    const version = (data as { version?: unknown } | null)?.version;
    throw new Error(
      typeof version === "number" && version > FILE_VERSION ? "inspiration.newer" : "inspiration.corrupt",
    );
  }
  return parsed.data.items;
}

export function serializeInspirations(items: Inspiration[]): string {
  const extended = items.some(
    (item) => item.insight || item.source?.box || item.images.some((image) => image.source || image.ocr !== undefined),
  );
  return `${JSON.stringify({ version: extended ? FILE_VERSION : 2, items }, null, 2)}\n`;
}

const supplementItem = z
  .object({
    id: z.string().min(1),
    createdAt: z.string(),
    insight: insightSchema.strict().optional(),
    region: z
      .object({
        ref: z.string(),
        page: z.number().int().positive(),
        box: z.array(z.number().finite()).length(4),
      })
      .strict()
      .optional(),
    images: z
      .array(
        z
          .object({
            path: z.string().min(1),
            source: sourceSchema.strict().optional(),
            ocr: imageSchema.shape.ocr,
          })
          .strict(),
      )
      .max(MAX_INSPIRATION_IMAGES)
      .optional(),
  })
  .strict();
const supplementSchema = z.object({ version: z.literal(1), items: z.array(supplementItem) }).strict();
type SupplementItem = z.infer<typeof supplementItem>;

function supplementEntries(raw: string) {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("inspiration.supplement");
  }
  const checked = supplementSchema.safeParse(data);
  if (!checked.success) {
    const version = (data as { version?: unknown } | null)?.version;
    throw new Error(typeof version === "number" && version > 1 ? "inspiration.newer" : "inspiration.supplement");
  }
  const byId = new Map<string, SupplementItem>();
  for (const extra of checked.data.items) {
    const paths = extra.images?.map((image) => image.path) ?? [];
    if (byId.has(extra.id) || new Set(paths).size !== paths.length) throw new Error("inspiration.supplement");
    byId.set(extra.id, extra);
  }
  return byId;
}

function splitLibrary(items: Inspiration[]) {
  const additions: SupplementItem[] = [];
  const legacy = items.map(({ insight, source, images, ...card }) => {
    const extra: SupplementItem = { id: card.id, createdAt: card.createdAt };
    if (insight) extra.insight = insight;
    if (source?.kind === "pdf" && source.page && source.box) {
      extra.region = { ref: source.ref, page: source.page, box: source.box };
    }
    const plain = images.map(({ source: origin, ocr, ...image }) => {
      if (origin || ocr !== undefined) (extra.images ??= []).push({ path: image.path, source: origin, ocr });
      return image;
    });
    if (extra.insight || extra.region || extra.images) additions.push(extra);
    return { ...card, images: plain, source: source && { ...source, box: undefined } };
  });
  return {
    main: serializeInspirations(legacy),
    supplement: additions.length ? JSON.stringify({ version: 1, items: additions }, null, 2) + "\n" : undefined,
  };
}

async function readLibrary(root: string, files: InspirationFiles) {
  const main = await files.read(inspirationPath(root));
  const items = parseInspirations(main);
  const supplement = files.compatibility ? await files.read(under(root, SUPPLEMENT)) : undefined;
  if (supplement !== undefined) {
    const entries = supplementEntries(supplement);
    // 同步盘可能只传来补充文件，等主文件到齐，避免把已有的附加信息当作孤立条目清空。
    if (!main?.trim() && entries.size > 0) throw new Error("inspiration.changed");
    for (const item of items) {
      const extra = entries.get(item.id);
      if (!extra || extra.createdAt !== item.createdAt) continue;
      if (extra.insight) item.insight ??= extra.insight;
      const { region } = extra;
      if (region && item.source?.kind === "pdf" && region.ref === item.source.ref && region.page === item.source.page)
        item.source.box ??= region.box;
      for (const image of item.images) {
        const found = extra.images?.find((entry) => entry.path === image.path);
        if (found?.source) image.source ??= found.source;
        if (found?.ocr !== undefined) image.ocr ??= found.ocr;
      }
    }
  }
  return { items, main, supplement };
}

async function saveCompatible(
  root: string,
  files: InspirationFiles,
  previous: Awaited<ReturnType<typeof readLibrary>>,
  items: Inspiration[],
) {
  const path = inspirationPath(root);
  const side = under(root, SUPPLEMENT);
  const next = splitLibrary(items);
  const check = async (expected: string | undefined) => {
    if ((await files.read(side)) !== expected || (await files.read(path)) !== previous.main)
      throw new Error("inspiration.changed");
  };
  await check(previous.supplement);
  const empty = '{"version":1,"items":[]}\n';
  const after = next.supplement ?? (previous.supplement === undefined ? undefined : empty);
  const changed = after !== undefined && after !== previous.supplement;
  if (changed) {
    supplementEntries(after);
    await files.write(side, after, () => check(previous.supplement));
  }
  try {
    await check(after);
    if (next.main !== previous.main) await files.write(path, next.main, () => check(after));
  } catch (error) {
    // 主文件发布失败时退回旧映射。其他进程若已改过补充文件，不能覆盖它。
    if (changed && (await files.read(side)) === after) {
      await files.write(side, previous.supplement ?? empty, async () => {
        if ((await files.read(side)) !== after) throw new Error("inspiration.changed");
      });
    }
    throw error;
  }
}

export async function loadInspirations(root: string, files: InspirationFiles = desktopFiles): Promise<Inspiration[]> {
  if (!root) return [];
  if (files.compatibility) await queues.get(inspirationPath(root));
  return (await readLibrary(root, files)).items;
}

// 同一个项目的改动排队做，免得两次「读了再写」交叉，后一次把前一次冲掉
const queues = new Map<string, Promise<unknown>>();
const pendingWrites = new Set<Promise<unknown>>();

/** 退出前等还在写的灵感库落盘 */
export async function flushInspirationWrites(): Promise<void> {
  while (pendingWrites.size > 0) {
    await Promise.allSettled([...pendingWrites]);
  }
}

function notifyChanged(root: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(INSPIRATION_CHANGED_EVENT, { detail: { root } }));
}

function mutate<T>(
  root: string,
  files: InspirationFiles,
  change: (items: Inspiration[]) => { items: Inspiration[]; result: T },
): Promise<T> {
  if (!root) return Promise.reject(new Error("inspiration.noProject"));
  const path = inspirationPath(root);
  const previous = queues.get(path) ?? Promise.resolve();
  const task = previous
    .catch(() => undefined)
    .then(async () => {
      const snapshot = await readLibrary(root, files);
      const current = snapshot.items;
      const { items, result } = change(current);
      // 原样给回来就是什么都没改：不写，也不通知（白板同步每次都要对一遍，多数时候没变化）
      if (items === current) return result;
      const content = serializeInspirations(items);
      // 按读的规矩先查一遍再写：有一条读不回来（标签太长、时间点太大），整份文件以后都会读不了
      if (!fileSchema.safeParse(JSON.parse(content)).success) throw new Error("inspiration.invalid");
      if (files.compatibility) await saveCompatible(root, files, snapshot, items);
      else await files.write(path, content);
      notifyChanged(root);
      return result;
    });
  const settled = task.then(
    () => undefined,
    () => undefined,
  );
  queues.set(path, settled);
  pendingWrites.add(settled);
  void settled.then(() => {
    pendingWrites.delete(settled);
    if (queues.get(path) === settled) queues.delete(path);
  });
  return task;
}

function changeOne(items: Inspiration[], id: string, change: (item: Inspiration) => Inspiration) {
  const index = items.findIndex((item) => item.id === id);
  // 这张卡在别处被删了
  if (index < 0) throw new Error("inspiration.missing");
  const next = change(items[index]);
  return { items: items.map((item, at) => (at === index ? next : item)), result: next };
}

/** 标签写法统一：去掉开头的 #、前后空白和多余的 /，最长 40 个字；不成样子的给 "" */
export function normalizeTag(raw: string): string {
  const tag = raw
    .trim()
    .replace(/^#+/, "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean)
    .join("/");
  return [...tag].slice(0, MAX_TAG_LENGTH).join("").replace(/\/$/, "");
}

// # 前面是开头、空白或中文都行（「很好#可视化」）；跟在英文字母、数字、/ 后面的不算（C#、网址里的 #锚点）
const TAG_PATTERN = /(^|[^A-Za-z0-9_/&?=#:.-])#([\p{L}\p{N}\p{M}_\-+./]+)/gu;

function cleanTag(raw: string): string {
  const tag = normalizeTag(raw.replace(/[./]+$/, ""));
  // #123 多半是 Issue 编号、第几条，不是标签
  return /^\d+$/.test(tag) ? "" : tag;
}

/**
 * 从正文里拿出 #标签。写在末尾的一串标签从正文里去掉；写在句子中间的只去掉 #，字留着，
 * 「看看 #RoPE 的外推 #方法」→ 正文「看看 RoPE 的外推」，标签 RoPE、方法。
 */
export function extractTags(text: string): { text: string; tags: string[] } {
  const matches = [...text.matchAll(TAG_PATTERN)]
    .map((match) => {
      const start = match.index + match[1].length;
      return { start, end: start + 1 + match[2].length, tag: cleanTag(match[2]), word: match[2] };
    })
    .filter((match) => match.tag);
  if (!matches.length) return { text, tags: [] };
  // 从最后一个往前数：中间只隔着空白、并且一直到结尾都是标签的，算末尾那一串
  let trailingFrom = matches.length;
  let tail = text.length;
  for (let index = matches.length - 1; index >= 0; index--) {
    if (text.slice(matches[index].end, tail).trim()) break;
    trailingFrom = index;
    tail = matches[index].start;
  }
  let result = "";
  let cursor = 0;
  for (const [index, match] of matches.entries()) {
    if (index >= trailingFrom) break;
    result += `${text.slice(cursor, match.start)}${match.word.replace(/[./]+$/, "")}`;
    cursor = match.end - (match.word.length - match.word.replace(/[./]+$/, "").length);
  }
  result += text.slice(cursor, trailingFrom < matches.length ? matches[trailingFrom].start : text.length);
  return {
    text: result.trimEnd(),
    tags: mergeTags(
      [],
      matches.map((match) => match.tag),
    ),
  };
}

function mergeTags(...lists: string[][]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const raw of lists.flat()) {
    const tag = normalizeTag(raw);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    merged.push(tag);
  }
  return merged;
}

function cleanLinks(links: InspirationLink[]): InspirationLink[] {
  const seen = new Set<string>();
  const kept: InspirationLink[] = [];
  for (const link of links) {
    const url = parseWebUrl(link.url)?.href;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    kept.push({ url, title: link.title.trim() });
  }
  if (kept.length > MAX_INSPIRATION_LINKS) throw new Error("inspiration.tooManyLinks");
  return kept;
}

function cleanSource(source: InspirationSource | undefined): InspirationSource | undefined {
  if (!source) return undefined;
  const quote = source.quote?.trim().slice(0, MAX_QUOTE_LENGTH);
  const web = source.kind === "web" || source.kind === "video";
  // 网页、视频的出处只收 http / https 的网址
  const ref = web ? (parseWebUrl(source.ref)?.href ?? "") : source.ref.trim();
  if (web && !ref) throw new Error("inspiration.badLink");
  const title = source.title.trim();
  if (!title && !ref && !quote) return undefined;
  return {
    kind: source.kind,
    ref,
    title,
    ...(source.page !== undefined && { page: source.page }),
    ...(source.kind === "pdf" && source.page && source.box ? { box: source.box } : {}),
    ...(source.time !== undefined && { time: Math.max(0, Math.floor(source.time)) }),
    ...(quote && { quote }),
  };
}

function checkImages(images: InspirationImage[]): InspirationImage[] {
  const unique = images.filter((image, index) => images.findIndex((other) => other.path === image.path) === index);
  if (unique.length > MAX_INSPIRATION_IMAGES) throw new Error("inspiration.tooManyImages");
  return unique.map((image) => (image.source ? { ...image, source: cleanSource(image.source) } : image));
}

/** 一句话、图、出处、链接一样都没有，就是空的 */
const isEmpty = (item: Pick<Inspiration, "text" | "images" | "links" | "source">) =>
  !item.text && !item.images.length && !item.links.length && !item.source;

export interface InspirationDraft {
  kind: InspirationKind;
  text: string;
  tags?: string[];
  images?: InspirationImage[];
  source?: InspirationSource;
  links?: InspirationLink[];
}

/** 新记一条，排在最前面。正文里的 #标签 拿出来放进标签 */
export function addInspiration(
  root: string,
  draft: InspirationDraft,
  files: InspirationFiles = desktopFiles,
): Promise<Inspiration> {
  let item: Inspiration;
  try {
    const { text, tags } = extractTags(draft.text.trim());
    const now = new Date().toISOString();
    item = {
      id: crypto.randomUUID(),
      kind: draft.kind,
      text: text.trim(),
      createdAt: now,
      updatedAt: now,
      done: false,
      placed: [],
      tags: mergeTags(draft.tags ?? [], tags),
      images: checkImages(draft.images ?? []),
      links: cleanLinks(draft.links ?? []),
      forAi: false,
      author: "user",
    };
    const source = cleanSource(draft.source);
    if (source) item.source = source;
  } catch (error) {
    return Promise.reject(error);
  }
  if (isEmpty(item)) return Promise.reject(new Error("inspiration.empty"));
  return mutate(root, files, (items) => ({ items: [item, ...items], result: item })).then((saved) => {
    queueRecognition(root, saved, files, saved.images);
    return saved;
  });
}

function queueRecognition(root: string, item: Inspiration, files: InspirationFiles, images: InspirationImage[]) {
  if (!images.length || files !== desktopFiles || typeof window === "undefined" || !("__TAURI_INTERNALS__" in window))
    return;
  void import("./FlashRecognition")
    .then(({ recognizeImages }) => recognizeImages(root, item.id, images))
    .catch((error: unknown) => window.dispatchEvent(new ErrorEvent("error", { error, message: String(error) })));
}

// 识别结果可能晚于改图或删卡。只更新仍在原卡上的原图，勿用识别前的草稿覆盖用户的更新。
export function storeImageText(
  root: string,
  id: string,
  path: string,
  text: string,
  files: InspirationFiles = desktopFiles,
) {
  return mutate(root, files, (items) => {
    const found = items.find((item) => item.id === id);
    const image = found?.images.find((entry) => entry.path === path);
    if (!found || !image || image.ocr !== undefined) return { items, result: undefined };
    const next = { ...found, images: found.images.map((entry) => (entry === image ? { ...entry, ocr: text } : entry)) };
    return { items: items.map((item) => (item === found ? next : item)), result: undefined };
  });
}

export interface InspirationPatch {
  /** A stale floating editor must not overwrite a card changed in the library. */
  expectedUpdate?: string;
  /** Keep the capture's source in sync without replacing asynchronously recognized image text. */
  followImage?: string;
  insight?: Inspiration["insight"] | null;
  kind?: InspirationKind;
  text?: string;
  done?: boolean;
  tags?: string[];
  images?: InspirationImage[];
  /** null 表示去掉出处 */
  source?: InspirationSource | null;
  links?: InspirationLink[];
  archived?: boolean;
}

export function updateInspiration(
  root: string,
  id: string,
  patch: InspirationPatch,
  files: InspirationFiles = desktopFiles,
): Promise<Inspiration> {
  let added: InspirationImage[] = [];
  return mutate(root, files, (items) =>
    changeOne(items, id, (item) => {
      if (patch.expectedUpdate !== undefined && item.updatedAt !== patch.expectedUpdate)
        throw new Error("inspiration.changed");
      const kind = patch.kind ?? item.kind;
      const extracted = patch.text === undefined ? undefined : extractTags(patch.text.trim());
      const next: Inspiration = {
        ...item,
        kind,
        text: extracted ? extracted.text.trim() : item.text,
        // 改成不是待办的，勾选没有意义，去掉
        done: kind === "todo" ? (patch.done ?? item.done) : false,
        tags: mergeTags(patch.tags ?? item.tags, extracted?.tags ?? []),
        images: patch.images
          ? checkImages(patch.images).map((image) => {
              const ocr = item.images.find((old) => old.path === image.path)?.ocr;
              return patch.expectedUpdate && ocr !== undefined ? { ...image, ocr } : image;
            })
          : item.images,
        links: patch.links ? cleanLinks(patch.links) : item.links,
        updatedAt: new Date().toISOString(),
      };
      if (patch.source !== undefined) {
        const source = cleanSource(patch.source ?? undefined);
        if (source) next.source = source;
        else delete next.source;
        if (patch.followImage) {
          next.images = next.images.map((image) => (image.path === patch.followImage ? { ...image, source } : image));
        }
      }
      if (patch.insight === null) delete next.insight;
      else if (patch.insight !== undefined) next.insight = patch.insight;
      if (patch.archived === true) next.archivedAt = item.archivedAt ?? next.updatedAt;
      else if (patch.archived === false) delete next.archivedAt;
      if (isEmpty(next)) throw new Error("inspiration.empty");
      if (patch.images) added = next.images.filter((image) => !item.images.some((old) => old.path === image.path));
      return next;
    }),
  ).then((saved) => {
    queueRecognition(root, saved, files, added);
    return saved;
  });
}

/** 已经不在了也算删成了。图片不删：别的卡片可能也在用 */
export function removeInspiration(
  root: string,
  id: string,
  files: InspirationFiles = desktopFiles,
  expectedUpdate?: string,
): Promise<void> {
  return mutate(root, files, (items) => {
    const item = items.find((entry) => entry.id === id);
    if (item && expectedUpdate !== undefined && (item.updatedAt !== expectedUpdate || item.placed.length))
      throw new Error("inspiration.changed");
    return { items: items.filter((entry) => entry.id !== id), result: undefined };
  });
}

/**
 * 拖动排序：把 id 这张挪到 anchorId 那张的前面或后面。卡片在页面上就按文件里的先后排，
 * 新记的在最前面。两张里有一张在别处被删了就报错，不动。
 */
export function moveInspiration(
  root: string,
  id: string,
  anchorId: string,
  side: "before" | "after",
  files: InspirationFiles = desktopFiles,
): Promise<void> {
  return mutate(root, files, (items) => {
    const moving = items.find((item) => item.id === id);
    const rest = items.filter((item) => item.id !== id);
    const anchor = rest.findIndex((item) => item.id === anchorId);
    if (!moving || anchor < 0) throw new Error("inspiration.missing");
    rest.splice(side === "before" ? anchor : anchor + 1, 0, moving);
    return { items: rest, result: undefined };
  });
}

/** 记下这张卡发到了哪块白板。卡片留在库里，界面上归到「已上白板」 */
export function markInspirationPlaced(
  root: string,
  id: string,
  placement: Omit<InspirationPlacement, "at">,
  files: InspirationFiles = desktopFiles,
): Promise<Inspiration> {
  return mutate(root, files, (items) =>
    changeOne(items, id, (item) => ({
      ...item,
      placed: [...item.placed, { ...placement, at: new Date().toISOString() }],
    })),
  );
}

/** 一块开着的白板现在的样子，拿来和「已上白板」的记录对 */
export interface BoardPlacements {
  /** 白板名字 */
  board: string;
  /** 白板文件相对项目文件夹的路径；草稿、项目外的白板是 "" */
  path: string;
  /** 白板上的灵感卡片 */
  cards: { inspirationId: string; nodeId: string }[];
  /** 这个节点现在在不在白板上（早先发上去的是文字节点，也算） */
  has(nodeId: string): boolean;
  /** 这个节点以前在这块白板上出现过：草稿没有路径，只能靠它认出是这块白板的记录 */
  had(nodeId: string): boolean;
}

/**
 * 「已上白板」和白板对上：这块白板上的卡被删了（包括撤销了放上去那一步），记录去掉；
 * 撤销删除、粘贴出来的卡补上记录；草稿存成了文件、白板改了名，记录跟着改。别的白板的记录不碰。
 * 给回对完以后的整个灵感库，没有变化时不写文件。
 */
export function syncBoardPlacements(
  root: string,
  board: BoardPlacements,
  files: InspirationFiles = desktopFiles,
): Promise<Inspiration[]> {
  return mutate(root, files, (items) => {
    const at = new Date().toISOString();
    let changed = false;
    const next = items.map((item) => {
      const placed: InspirationPlacement[] = [];
      let itemChanged = false;
      for (const placement of item.placed) {
        const here = board.has(placement.nodeId);
        const ours = board.path
          ? placement.path === board.path || (placement.path === "" && (here || board.had(placement.nodeId)))
          : placement.path === "" && (here || board.had(placement.nodeId));
        if (!ours) {
          placed.push(placement);
        } else if (!here) {
          itemChanged = true;
        } else if (placement.board !== board.board || placement.path !== board.path) {
          placed.push({ ...placement, board: board.board, path: board.path });
          itemChanged = true;
        } else {
          placed.push(placement);
        }
      }
      for (const card of board.cards) {
        if (card.inspirationId !== item.id) continue;
        if (placed.some((placement) => placement.nodeId === card.nodeId && placement.path === board.path)) continue;
        placed.push({ board: board.board, path: board.path, nodeId: card.nodeId, at });
        itemChanged = true;
      }
      if (!itemChanged) return item;
      changed = true;
      return { ...item, placed };
    });
    return changed ? { items: next, result: next } : { items, result: items };
  });
}

/** 「已上白板」的标记去掉，卡片回到待整理的那一堆（白板上的节点不动） */
export function clearInspirationPlaced(
  root: string,
  id: string,
  files: InspirationFiles = desktopFiles,
): Promise<Inspiration> {
  return mutate(root, files, (items) => changeOne(items, id, (item) => ({ ...item, placed: [] })));
}

export type InspirationStatus = "open" | "placed" | "archived";

const localDay = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toDateString();
};

/**
 * 待整理、已上白板、归档。勾完的待办当天还留在原处（划掉、变淡），过了这一天自动算归档。
 */
export function inspirationStatus(item: Inspiration, now = new Date()): InspirationStatus {
  if (item.archivedAt) return "archived";
  if (item.kind === "todo" && item.done && localDay(item.updatedAt) !== now.toDateString()) return "archived";
  return item.placed.length ? "placed" : "open";
}

// 标签固定 8 种颜色，按第一层的名字算出用哪种：同一个标签永远同一种颜色（灵感库里和白板上一样），不加设置项
const TAG_HUES = ["#2383e2", "#d9730d", "#3fa34d", "#9065b0", "#d44c47", "#b8860b", "#0f9b8e", "#787774"];

export function tagHue(tag: string): string {
  let hash = 0;
  for (const char of tag.split("/")[0]) hash = (hash * 31 + char.codePointAt(0)!) | 0;
  return TAG_HUES[Math.abs(hash) % TAG_HUES.length];
}

/** 标签本身和它上面的每一层：「方法/位置编码」→ 方法、方法/位置编码 */
export function tagPrefixes(tag: string): string[] {
  const parts = tag.split("/");
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

/** 卡片有没有这个标签：标签树上点「方法」，「方法/位置编码」也算 */
export function hasTag(item: Inspiration, tag: string): boolean {
  const key = tag.toLowerCase();
  return item.tags.some((own) => tagPrefixes(own.toLowerCase()).includes(key));
}

/** 搜索时比对的文字：正文、原文、标签、出处、网址、图片说明 */
export function inspirationSearchText(item: Inspiration): string {
  return [
    item.text,
    item.tags.join(" "),
    item.source?.title,
    item.source?.ref,
    item.source?.quote,
    ...item.links.flatMap((link) => [link.url, link.title]),
    item.insight?.title,
    item.insight?.summary,
    item.insight?.tags.join(" "),
    ...item.images.flatMap((image) => [
      image.alt,
      image.ocr,
      image.source?.title,
      image.source?.ref,
      image.source?.quote,
    ]),
  ]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
}
