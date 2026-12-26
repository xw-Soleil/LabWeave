import { lstat, readDir, remove } from "@tauri-apps/plugin-fs";
import { z } from "zod";
import { documentKey, documentPath } from "./DocumentFile";
import { MAX_MASTER_PPTX_BYTES, readMasterDelivery } from "./PptMasterDelivery";
import { outputDependencies, reportFolderName, type ReportFiles } from "./ResearchReport";
import { contentHash } from "./SnapshotBoard";

const MARKER = "labweave-delivery.json";
const job = z.string().regex(/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/);
const meta = z.object({ title: z.string(), project: z.string(), until: z.string().min(1) });
const manifest = meta.extend({
  engine: z.literal("ppt-master"),
  jobId: job,
  cleanupVersion: z.literal(1).optional(),
  editedFrom: z.never().optional(),
});
const receipt = z.object({
  schema: z.literal("labweave.ppt-master.delivery.v1"),
  jobId: job,
  pptx: z.string(),
  sha256: z.string().regex(/^[a-f\d]{64}$/),
  files: z.array(z.string()),
});
const failed = (cause?: unknown) => new Error("researchReport.masterCleanup", { cause });
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const decode = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));

function paths(root: string, pptxPath: string) {
  if ([root, pptxPath].some((path) => !/^(?:[a-z]:[\\/]|[\\/])/i.test(path) || path.split(/[\\/]/).includes("..")))
    throw failed();
  const base = documentPath(root).replace(/\/$/, "");
  const path = documentPath(pptxPath);
  const match = /^(.+)\/汇报\/([^/]+)\/汇报(-(?:[2-9]|[1-9]\d+))?\.pptx$/.exec(path);
  if (!base || !match || documentKey(match[1]) !== documentKey(base) || reportFolderName(match[2]) !== match[2])
    throw failed();
  const suffix = match[3] ?? "";
  const folder = base + "/汇报/" + match[2];
  const pptx = folder + "/汇报" + suffix + ".pptx";
  return {
    base,
    folder: match[2],
    pptx,
    relative: pptx.slice(base.length + 1).normalize("NFC"),
    sources: folder + "/来源" + suffix + ".json",
    markdown: folder + "/报告" + suffix + ".md",
    cwd: (id: string) => base + "/.workbench/report-jobs/" + job.parse(id),
  };
}

async function regular(path: string, directory: boolean) {
  const info = await lstat(path);
  if (info.isSymlink || (directory ? !info.isDirectory : !info.isFile || !info.size)) throw failed();
}

// 记录交付时的内容。删除目标始终来自磁盘上的目录项，不把任何清单里的文件名拼进路径。
async function inventory(cwd: string) {
  const files: string[] = [];
  const dirs = [""];
  while (dirs.length) {
    const prefix = dirs.pop()!;
    const path = prefix ? cwd + "/" + prefix : cwd;
    await regular(path, true);
    for (const entry of await readDir(path)) {
      const { name } = entry;
      if (!name || /[\\/:]|[. ]$/.test(name) || entry.isSymlink || (!entry.isFile && !entry.isDirectory))
        throw failed();
      const relative = prefix ? prefix + "/" + name : name;
      if (relative === MARKER) continue;
      files.push(relative);
      if (entry.isDirectory) dirs.push(relative);
    }
  }
  return files;
}

/** 只在原件、报告与来源全部成功落盘后写入。标记不能覆盖既有文件。 */
export async function markMasterDelivery(root: string, jobId: string, pptxPath: string, bytes: Uint8Array) {
  const files = paths(root, pptxPath);
  const cwd = files.cwd(jobId);
  const io = await outputDependencies(files.base);
  if (!(await io.exists(cwd))) throw failed();
  const marker = receipt.parse({
    schema: "labweave.ppt-master.delivery.v1",
    jobId,
    pptx: files.relative,
    sha256: await contentHash(bytes),
    files: await inventory(cwd),
  });
  await io.write(cwd + "/" + MARKER, encode(marker));
}

async function legacyHash(io: ReportFiles, cwd: string, source: z.infer<typeof manifest>, entries: string[]) {
  const material = meta
    .extend({ images: z.array(z.object({ filename: z.string().regex(/^I\d+\.(png|jpe?g|webp)$/i) })) })
    .parse(decode(await io.read(cwd + "/materials.json")));
  if (material.title !== source.title || material.project !== source.project || material.until !== source.until)
    throw failed();
  const allowed = new Set(["materials.json", "reference.pptx", ...material.images.map(({ filename }) => filename)]);
  const projects = entries.filter((name) => /^labweave_[\w-]+$/.test(name));
  if (
    projects.length !== 1 ||
    entries.some((name) => !allowed.has(name) && name !== projects[0] && !name.startsWith(projects[0] + "/"))
  )
    throw failed();
  const exported = await readMasterDelivery(io, cwd);
  if (!exported) throw failed();
  return contentHash(exported.bytes);
}

async function inspect(root: string, pptxPath: string) {
  const files = paths(root, pptxPath);
  const io = await outputDependencies(files.base);
  const source = manifest.parse(decode(await io.read(files.sources, 2 * 1024 * 1024)));
  if (
    source.project.normalize("NFC") !== files.base.split("/").at(-1)?.normalize("NFC") ||
    reportFolderName(source.title).normalize("NFC") !== files.folder.normalize("NFC")
  )
    throw failed();
  await regular(files.markdown, false);
  await regular(files.pptx, false);
  const cwd = files.cwd(source.jobId);
  if (!(await io.exists(cwd))) return;
  await regular(cwd, true);
  const marker = cwd + "/" + MARKER;
  const record = (await io.exists(marker)) ? receipt.parse(decode(await io.read(marker))) : undefined;
  if (record) {
    if (record.jobId !== source.jobId || record.pptx !== files.relative) throw failed();
  } else {
    if (source.cleanupVersion) throw failed();
    await regular(cwd + "/materials.json", false);
  }
  return { cwd, marker, io, record, files, source };
}

export async function canCleanupMaster(root: string, pptxPath: string): Promise<boolean> {
  // 外部稿件、快速生成、未完成和归属不明的任务均不展示定稿清理入口。
  return inspect(root, pptxPath).then(Boolean, () => false);
}

async function cleanup(root: string, pptxPath: string) {
  const target = await inspect(root, pptxPath);
  if (!target) return;
  const { cwd, marker, io, source, files } = target;
  const entries = await inventory(cwd);
  // 老版本没有标记，须有匹配的原材料、通过官方校验的导出和与之一致的成品。
  const record = target.record ?? {
    schema: "labweave.ppt-master.delivery.v1",
    jobId: source.jobId,
    pptx: files.relative,
    sha256: await legacyHash(io, cwd, source, entries),
    files: entries,
  };
  const owned = new Set(record.files);
  if (entries.some((file) => !owned.has(file))) throw failed();
  const saved = await io.read(files.pptx, MAX_MASTER_PPTX_BYTES);
  if ((await contentHash(saved)) !== record.sha256) throw failed();
  if (!target.record) await io.write(marker, encode(record));
  // 子项先于目录逐一删除；校验后新加入的文件会使目录删除失败，不会被递归带走。
  for (const name of entries.reverse()) {
    const path = cwd + "/" + name;
    if (await io.exists(path)) await remove(path);
  }
  // 最后才移除标记。磁盘忙、文件被占用等造成的部分失败可以再次校验并重试。
  if (!(await io.exists(marker))) throw failed();
  await remove(marker);
  try {
    await remove(cwd);
  } catch (cause) {
    await io.write(marker, encode(record));
    throw cause;
  }
}

/** 仅供用户在对应汇报上明确确认定稿后调用。 */
export async function cleanupMaster(root: string, pptxPath: string): Promise<void> {
  try {
    if (globalThis.navigator?.locks)
      await navigator.locks.request("labweave-report-save", () => cleanup(root, pptxPath));
    else await cleanup(root, pptxPath);
  } catch (cause) {
    throw failed(cause);
  }
}
