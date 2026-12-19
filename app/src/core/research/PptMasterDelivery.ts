import { readDir } from "@tauri-apps/plugin-fs";
import { z } from "zod";
import type { ReportFiles } from "./ResearchReport";
import { readSlideDeck } from "./SlideDeck";

export const MAX_MASTER_PPTX_BYTES = 96 * 1024 * 1024;
const fingerprint = z.object({
  algorithm: z.literal("sha256"),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  file_count: z.number().int().positive(),
});
const quality = z.object({
  schema: z.literal("ppt-master.svg-quality-report.v1"),
  stage: z.literal("final"),
  canonical_authoring: z.literal(true),
  categories: z.object({ blocking: z.object({ count: z.literal(0) }) }),
  source_fingerprint: fingerprint,
});
const passed = z.literal("passed");
const postflight = z.object({
  schema: z.literal("ppt-master.pptx-postflight-report.v1"),
  status: z.enum(["passed", "passed-with-warnings"]),
  output: z.object({ path: z.string(), bytes: z.number().int().positive() }),
  source: z.object({ svg_slide_count: z.number().int().positive(), fingerprint }),
  checks: z.object({ zip_integrity: passed, slide_count: passed, quality_gate: passed }),
});

async function json(io: ReportFiles, path: string) {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await io.read(path))) as unknown;
}

// 官方脚本输出 Path.resolve() 的绝对路径。只用来核对本次导出位置，不从报告给出的路径读文件。
function outputPathKey(path: string) {
  if (/^(?:[a-z]:[\\/]|[\\/]{2})/i.test(path)) {
    return path
      .replaceAll("\\", "/")
      .replace(/^\/\/\?\/UNC\//i, "//")
      .replace(/^\/\/\?\/(?=[a-z]:\/)/i, "")
      .toLowerCase();
  }
  // macOS 会把 /var、/tmp 解析到 /private 下。
  return path.replace(/^\/private\/(?=(?:var|tmp)\/)/, "/");
}

/** 不接受回复中的路径。只读本次工作目录内官方工具的输出，并与这次源稿的检查记录对照。 */
export async function readMasterDelivery(io: ReportFiles, cwd: string) {
  if (!(await io.exists(cwd))) return;
  const folders = (await readDir(cwd)).filter(
    (entry) => entry.isDirectory && !entry.isSymlink && /^labweave_[a-zA-Z0-9_-]+$/.test(entry.name),
  );
  if (folders.length !== 1) return;
  const project = cwd + "/" + folders[0].name;
  const exportsPath = project + "/exports";
  if (!(await io.exists(exportsPath))) return;
  const latest = (await readDir(exportsPath))
    .filter((entry) => entry.isFile && !entry.isSymlink && /^labweave_[\w-]+\.pptx$/.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .at(-1);
  if (!latest) return;
  const stem = latest.slice(0, -5);
  const validation = project + "/validation/";
  const check = quality.parse(await json(io, validation + "svg_quality_report.json"));
  const report = postflight.parse(await json(io, validation + stem + ".report.json"));
  const { source, output } = report;
  const outputPath = exportsPath + "/" + latest;
  if (
    outputPathKey(output.path) !== outputPathKey(outputPath) ||
    source.fingerprint.digest !== check.source_fingerprint.digest ||
    source.fingerprint.file_count !== check.source_fingerprint.file_count
  )
    return;
  const bytes = await io.read(outputPath, MAX_MASTER_PPTX_BYTES);
  if (bytes.length !== output.bytes) return;
  const { slides } = await readSlideDeck(bytes);
  if (slides.length !== source.svg_slide_count) return;
  return {
    bytes,
    notes: slides.map((s) => s.notes),
    receipt: stem,
    warnings: report.status === "passed-with-warnings",
  };
}

export type MasterDelivery = NonNullable<Awaited<ReturnType<typeof readMasterDelivery>>>;
