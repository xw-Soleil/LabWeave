import z from "zod";
import { under } from "./ProjectRecord";
import { WORKBENCH_DIR } from "./ResearchShell";

/*
 * 灵感库：还没想清楚、暂时不上白板的想法、疑问、待办。属于整个项目，存成项目文件夹里的一个文件，
 * 不进哪一块白板。每次改动都先重读盘上的文件再改，别处（另一个窗口、同步盘）改过的不会被冲掉。
 */

export const INSPIRATION_KINDS = ["idea", "question", "todo"] as const;
export type InspirationKind = (typeof INSPIRATION_KINDS)[number];

const placementSchema = z.object({
  /** 发过去时那块白板的名字 */
  board: z.string(),
  /** 白板文件相对项目文件夹的路径；还没存过的草稿是 "" */
  path: z.string().default(""),
  nodeId: z.string(),
  at: z.string(),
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
});

const fileSchema = z.object({ version: z.literal(1), items: z.array(inspirationSchema) });

export type InspirationPlacement = z.infer<typeof placementSchema>;
export type Inspiration = z.infer<typeof inspirationSchema>;

export const INSPIRATION_FILE = `${WORKBENCH_DIR}/灵感库.json`;
export const INSPIRATION_CHANGED_EVENT = "research:inspiration-changed";

export const inspirationPath = (root: string) => under(root, INSPIRATION_FILE);

/** 读写灵感库文件用的接口，路径都是完整路径。默认是桌面端的文件接口，测试里换成假的 */
export interface InspirationFiles {
  /** 文件不存在给 undefined */
  read(path: string): Promise<string | undefined>;
  /** 文件夹不存在会先建；要么整份写成，要么原文件不动 */
  write(path: string, text: string): Promise<void>;
}

const desktopFiles: InspirationFiles = {
  async read(path) {
    const fs = await import("@tauri-apps/plugin-fs");
    return (await fs.exists(path)) ? fs.readTextFile(path) : undefined;
  },
  async write(path, text) {
    const fs = await import("@tauri-apps/plugin-fs");
    const folder = path.slice(0, path.lastIndexOf("/"));
    if (!(await fs.exists(folder))) await fs.mkdir(folder, { recursive: true });
    // 先写到旁边的临时文件再改名：写到一半断电或退出，原来那份还在
    const temporary = `${folder}/.灵感库.${crypto.randomUUID()}.tmp`;
    let published = false;
    try {
      await fs.writeTextFile(temporary, text);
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
  if (!parsed.success) throw new Error("inspiration.corrupt");
  return parsed.data.items;
}

export function serializeInspirations(items: Inspiration[]): string {
  return `${JSON.stringify({ version: 1, items }, null, 2)}\n`;
}

export async function loadInspirations(root: string, files: InspirationFiles = desktopFiles): Promise<Inspiration[]> {
  if (!root) return [];
  return parseInspirations(await files.read(inspirationPath(root)));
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
      const { items, result } = change(parseInspirations(await files.read(path)));
      await files.write(path, serializeInspirations(items));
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

/** 新记一条，排在最前面 */
export function addInspiration(
  root: string,
  input: { kind: InspirationKind; text: string },
  files: InspirationFiles = desktopFiles,
): Promise<Inspiration> {
  const text = input.text.trim();
  if (!text) return Promise.reject(new Error("inspiration.empty"));
  const now = new Date().toISOString();
  const item: Inspiration = {
    id: crypto.randomUUID(),
    kind: input.kind,
    text,
    createdAt: now,
    updatedAt: now,
    done: false,
    placed: [],
  };
  return mutate(root, files, (items) => ({ items: [item, ...items], result: item }));
}

export function updateInspiration(
  root: string,
  id: string,
  patch: { kind?: InspirationKind; text?: string; done?: boolean },
  files: InspirationFiles = desktopFiles,
): Promise<Inspiration> {
  const text = patch.text?.trim();
  if (text === "") return Promise.reject(new Error("inspiration.empty"));
  return mutate(root, files, (items) =>
    changeOne(items, id, (item) => {
      const kind = patch.kind ?? item.kind;
      return {
        ...item,
        kind,
        text: text ?? item.text,
        // 改成不是待办的，勾选没有意义，去掉
        done: kind === "todo" ? (patch.done ?? item.done) : false,
        updatedAt: new Date().toISOString(),
      };
    }),
  );
}

/** 已经不在了也算删成了 */
export function removeInspiration(root: string, id: string, files: InspirationFiles = desktopFiles): Promise<void> {
  return mutate(root, files, (items) => ({ items: items.filter((item) => item.id !== id), result: undefined }));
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

/** 「已上白板」的标记去掉，卡片回到待整理的那一堆（白板上的节点不动） */
export function clearInspirationPlaced(
  root: string,
  id: string,
  files: InspirationFiles = desktopFiles,
): Promise<Inspiration> {
  return mutate(root, files, (items) => changeOne(items, id, (item) => ({ ...item, placed: [] })));
}
