import { readDir } from "@tauri-apps/plugin-fs";
import { z } from "zod";
import type { ReportFiles } from "./ResearchReport";
import { readSlideCount, readSlideDeck } from "./SlideDeck";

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
const index = z.number().int().positive();
const count = z.number().int().nonnegative();
const file = z.object({ path: z.string(), bytes: index });
const postflight = z.object({
  schema: z.literal("ppt-master.pptx-postflight-report.v1"),
  status: z.enum(["passed", "passed-with-warnings"]),
  output: file,
  source: z.object({ svg_slide_count: index, fingerprint, authoring_roundtrip: z.unknown().optional() }),
  checks: z.object({ zip_integrity: passed, slide_count: passed, quality_gate: passed }),
});
const nativeQuality = quality.extend({ canonical_authoring: z.literal(false), target: z.string() });
const nativeReport = z.object({
  checks: z.object({ authoring_roundtrip: z.literal("materialized-from-flat-authoring") }),
  quality: z.object({ source_match: passed }),
  source: z.object({
    authoring_roundtrip: z.object({
      schema: z.literal("ppt-master.authoring-roundtrip-materialization.v1"),
      authoring_root: z.string(),
      materialized_slide_count: index,
      page_plan: z
        .object({
          schema: z.literal("ppt-master.roundtrip-page-plan.v1"),
          output_pages: index,
          pages: z.array(z.object({ output_index: index, source_slide: index, svg: z.string() })),
        })
        .nullable(),
      documents: z.array(z.object({ file: z.string(), source_slide: index })),
      source_slide_passthrough: z.object({ count, slides: z.array(index) }),
      export_summary: z.object({
        output_pages: index,
        passthrough: count,
        cloned_passthrough: count,
        patched: count,
        rebuilt: count,
      }),
    }),
  }),
});
const delivery = z.object({
  schema: z.literal("ppt-master.pptx-delivery-check.v1"),
  status: z.enum(["passed", "passed-with-advisories"]),
  file,
  package: z.object({ zip_integrity: passed }),
  slides: z.object({ count: index }),
  errors: z.array(z.unknown()).max(0),
  advisories: z.array(z.unknown()),
});
const readback = z.object({
  schema: z.literal("ppt-master.source_to_md.profile.v1"),
  converter: z.literal("ppt_to_md.py"),
  source: z.object({ path: z.string(), size_bytes: index }),
  outputs: z.object({ markdown: z.literal("readback.md") }),
  warnings: z.array(z.unknown()),
});

type Expected = ({ route: "generate" } | { route: "native"; reference: Uint8Array }) & {
  required?: { id: string; bytes: Uint8Array }[];
};

// 从实际页面引用的媒体里核对原图。重编码过的图片无法逐字节确认，保留提醒，避免误报已核实。
export async function unverifiedImages(required: NonNullable<Expected["required"]>, images: Map<string, Blob>) {
  const pending = new Map(required.map(({ id, bytes }) => [id, bytes]));
  for (const image of images.values()) {
    if (!pending.size) break;
    if (![...pending.values()].some((bytes) => bytes.length === image.size)) continue;
    const actual = new Uint8Array(await image.arrayBuffer());
    for (const [id, bytes] of pending)
      if (bytes.length === actual.length && bytes.every((b, i) => b === actual[i])) pending.delete(id);
  }
  return [...pending.keys()];
}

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

// 以导出报告为准。只改备注或动效时可见对象仍是沿用，复制后改图也能识别为修改。
async function verifyNative(
  io: ReportFiles,
  project: string,
  stem: string,
  report: z.infer<typeof postflight>,
  rawReport: unknown,
  reference: Uint8Array,
) {
  const { source, output } = report;
  const total = source.svg_slide_count;
  const native = nativeReport.parse(rawReport).source.authoring_roundtrip;
  const { documents, page_plan: plan, export_summary: summary, source_slide_passthrough: reuse } = native;
  const reused = new Set(reuse.slides);
  if (
    outputPathKey(native.authoring_root) !== outputPathKey(project + "/authoring-svg-flat") ||
    native.materialized_slide_count !== total ||
    documents.length !== total ||
    new Set(documents.map((doc) => doc.file)).size !== total ||
    summary.output_pages !== total ||
    summary.passthrough + summary.cloned_passthrough + summary.patched + summary.rebuilt !== total ||
    reused.size !== reuse.count ||
    reuse.slides.some((page) => page > total) ||
    (plan && (plan.output_pages !== total || plan.pages.length !== total))
  )
    return;
  const original = await io.read(project + "/sources/source.pptx", MAX_MASTER_PPTX_BYTES);
  if (original.length !== reference.length || !original.every((byte, i) => byte === reference[i])) return;
  const sourceCount = await readSlideCount(reference);
  if (!plan && sourceCount !== total) return;
  const nativePages: { source: number; status: "reused" | "edited" }[] = [];
  for (const [i, doc] of documents.entries()) {
    const page = plan?.pages[i];
    if (
      doc.source_slide > sourceCount ||
      (page
        ? page.output_index !== i + 1 || page.source_slide !== doc.source_slide || page.svg !== doc.file
        : doc.source_slide !== i + 1)
    )
      return;
    nativePages.push({ source: doc.source_slide, status: reused.has(i + 1) ? "reused" : "edited" });
  }
  const validation = project + "/validation/";
  const check = delivery.parse(await json(io, validation + stem + ".delivery.json"));
  const profile = readback.parse(await json(io, validation + "readback.conversion_profile.json"));
  if (
    outputPathKey(check.file.path) !== outputPathKey(output.path) ||
    check.file.bytes !== output.bytes ||
    check.slides.count !== total ||
    outputPathKey(profile.source.path) !== outputPathKey(output.path) ||
    profile.source.size_bytes !== output.bytes
  )
    return;
  const text = new TextDecoder("utf-8", { fatal: true }).decode(await io.read(validation + "readback.md"));
  if (
    !text.includes("- Source: `" + stem + ".pptx`") ||
    Number(text.match(/^- Total slides: (\d+)\s*$/m)?.[1]) !== total
  )
    return;
  return {
    nativePages,
    warnings: check.status !== "passed" || check.advisories.length > 0 || profile.warnings.length > 0,
  };
}

/** 不接受回复中的路径。只读本次工作目录内官方工具的输出，并与这次源稿的检查记录对照。 */
export async function readMasterDelivery(io: ReportFiles, cwd: string, expected?: Expected) {
  if (!(await io.exists(cwd))) return;
  const folders = (await readDir(cwd)).filter(
    (entry) => entry.isDirectory && !entry.isSymlink && /^labweave_[a-zA-Z0-9_-]+$/.test(entry.name),
  );
  if (folders.length !== 1) return;
  const native = folders[0].name === "labweave_native";
  if (expected && native !== (expected.route === "native")) return;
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
  const check = (native ? nativeQuality : quality).parse(await json(io, validation + "svg_quality_report.json"));
  const rawReport = await json(io, validation + stem + ".report.json");
  const report = postflight.parse(rawReport);
  const { source, output } = report;
  const outputPath = exportsPath + "/" + latest;
  if (
    (!native && source.authoring_roundtrip != null) ||
    (!check.canonical_authoring && outputPathKey(check.target) !== outputPathKey(project)) ||
    outputPathKey(output.path) !== outputPathKey(outputPath) ||
    source.fingerprint.digest !== check.source_fingerprint.digest ||
    source.fingerprint.file_count !== check.source_fingerprint.file_count
  )
    return;
  const roundtrip = native
    ? await verifyNative(
        io,
        project,
        stem,
        report,
        rawReport,
        expected?.route === "native"
          ? expected.reference
          : await io.read(cwd + "/reference.pptx", MAX_MASTER_PPTX_BYTES),
      )
    : undefined;
  if (native && !roundtrip) return;
  const bytes = await io.read(outputPath, MAX_MASTER_PPTX_BYTES);
  if (bytes.length !== output.bytes) return;
  const { slides, images } = await readSlideDeck(bytes);
  if (slides.length !== source.svg_slide_count) return;
  return {
    bytes,
    notes: slides.map((s) => s.notes),
    ...(expected?.required?.length && { unverified: await unverifiedImages(expected.required, images) }),
    receipt: stem,
    warnings: report.status === "passed-with-warnings" || !!roundtrip?.warnings,
    ...(roundtrip && { nativePages: roundtrip.nativePages }),
  };
}

export type MasterDelivery = NonNullable<Awaited<ReturnType<typeof readMasterDelivery>>>;
