// @vitest-environment jsdom
import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_MASTER_PPTX_BYTES, readMasterDelivery, unverifiedImages } from "./PptMasterDelivery";
import { outputDependencies } from "./ResearchReport";
import { createReportPptx } from "./ResearchReportExport";

const disk = vi.hoisted(() => ({ exists: vi.fn(), lstat: vi.fn(), readDir: vi.fn(), readFile: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => disk);

let deck: Uint8Array;
it("checks required media against referenced pictures by content, not size or original filename", async () => {
  const picture = new Blob([new Uint8Array([1, 2, 3])]);
  const changed = new Blob([new Uint8Array([1, 2, 4])]);
  const required = [{ id: "I1", bytes: new Uint8Array([1, 2, 3]) }];
  expect(await unverifiedImages(required, new Map([["I1.png", changed]]))).toEqual(["I1"]);
  expect(await unverifiedImages(required, new Map([["renamed.png", picture]]))).toEqual([]);
});
beforeAll(async () => {
  deck = await createReportPptx({
    meta: { title: "组会", type: "组会", project: "课题", since: "", until: "2026-12-19", snapshot: "组会" },
    draft: {
      title: "进展",
      summary: "完成对比",
      chapters: ["实验"],
      palette: "navy",
      slides: [
        {
          chapter: "实验",
          lead: ["对比"],
          sourceIds: ["S1"],
          notes: "两次实验均使用相同设置。",
          visual: {
            kind: "points",
            points: [
              { title: "实验一", detail: "" },
              { title: "实验二", detail: "" },
            ],
          },
        },
      ],
    },
    evidence: [{ id: "S1", path: "白板", label: "实验", text: "完成对比" }],
    images: [],
    warnings: [],
  });
});
beforeEach(() => vi.resetAllMocks());

const folder = "labweave_ppt169_20261219";
const stem = "labweave_20261219_232620";
const filename = stem + ".pptx";
const directory = (name: string) => ({ name, isDirectory: true, isFile: false, isSymlink: false });
const file = (name: string) => ({ name, isDirectory: false, isFile: true, isSymlink: false });

// 只替换桌面文件接口。路径检查、报告解析、PPTX 解包、页数与备注提取都用正式实现。
function fixture(root = "/var/work", bytes = deck, projectName = folder) {
  const cwd = root + "/job";
  const project = cwd + "/" + projectName;
  const exportsDir = project + "/exports";
  const validation = project + "/validation";
  const pptx = exportsDir + "/" + filename;
  const qualityFile = validation + "/svg_quality_report.json";
  const reportFile = validation + "/" + stem + ".report.json";
  const fingerprint = { algorithm: "sha256", digest: "a".repeat(64), file_count: 4 };
  const quality = {
    schema: "ppt-master.svg-quality-report.v1",
    stage: "final",
    canonical_authoring: true,
    target: project,
    categories: { blocking: { count: 0 } },
    source_fingerprint: { ...fingerprint },
  };
  const report = {
    schema: "ppt-master.pptx-postflight-report.v1",
    status: "passed",
    output: { path: pptx, bytes: bytes.length },
    source: { svg_slide_count: 4, fingerprint },
    checks: { zip_integrity: "passed", slide_count: "passed", quality_gate: "passed" },
  };
  const projects = [directory(projectName)];
  const files = [file(filename)];
  const links = new Set<string>();
  const sizes = new Map([
    [pptx, bytes.length],
    [qualityFile, 1024],
    [reportFile, 1024],
  ]);
  disk.exists.mockResolvedValue(true);
  disk.lstat.mockImplementation(async (path: string) => ({
    isDirectory: !sizes.has(path),
    isFile: sizes.has(path),
    isSymlink: links.has(path),
    size: sizes.get(path),
  }));
  disk.readDir.mockImplementation(async (path: string) => {
    if (path === cwd) return projects;
    if (path === exportsDir) return files;
    throw new Error("unexpected directory");
  });
  const extra = new Map<string, unknown>();
  function put(path: string, value: unknown) {
    extra.set(path, value);
    sizes.set(path, ArrayBuffer.isView(value) ? value.byteLength : 1024);
  }
  disk.readFile.mockImplementation(async (path: string) => {
    if (path === pptx) return bytes;
    if (path === qualityFile) return new TextEncoder().encode(JSON.stringify(quality));
    if (path === reportFile) return new TextEncoder().encode(JSON.stringify(report));
    if (extra.has(path)) {
      const value = extra.get(path);
      return ArrayBuffer.isView(value) ? value : new TextEncoder().encode(JSON.stringify(value));
    }
    throw new Error("unexpected file");
  });
  const read = async (expected?: Parameters<typeof readMasterDelivery>[2]) =>
    readMasterDelivery(await outputDependencies(root), cwd, expected);
  return { quality, report, projects, files, links, sizes, pptx, read, cwd, project, validation, put };
}

function nativeFixture() {
  const job = fixture(undefined, deck, "labweave_native");
  const { quality, project, validation, report, put, cwd } = job;
  quality.canonical_authoring = false;
  const documents = [1, 3, 3, 4].map((source_slide, i) => ({ source_slide, file: "page_" + i + ".svg" }));
  const plan = {
    schema: "ppt-master.roundtrip-page-plan.v1",
    output_pages: 4,
    pages: documents.map(({ file, source_slide }, i) => ({ output_index: i + 1, source_slide, svg: file })),
  };
  const native = {
    schema: "ppt-master.authoring-roundtrip-materialization.v1",
    authoring_root: project + "/authoring-svg-flat",
    materialized_slide_count: 4,
    page_plan: plan,
    documents,
    source_slide_passthrough: { count: 3, slides: [1, 2, 4] },
    export_summary: { output_pages: 4, passthrough: 0, cloned_passthrough: 2, patched: 1, rebuilt: 1 },
  };
  Object.assign(report.source, { authoring_roundtrip: native });
  Object.assign(report, { quality: { source_match: "passed" } });
  Object.assign(report.checks, { authoring_roundtrip: "materialized-from-flat-authoring" });
  const delivery = {
    schema: "ppt-master.pptx-delivery-check.v1",
    status: "passed",
    file: { ...report.output },
    package: { zip_integrity: "passed" },
    slides: { count: 4 },
    errors: [] as string[],
    advisories: [] as string[],
  };
  const profile = {
    schema: "ppt-master.source_to_md.profile.v1",
    converter: "ppt_to_md.py",
    source: { path: job.pptx, size_bytes: deck.length },
    outputs: { markdown: "readback.md" },
    warnings: [] as string[],
  };
  put(cwd + "/reference.pptx", deck);
  put(project + "/sources/source.pptx", deck);
  put(validation + "/" + stem + ".delivery.json", delivery);
  put(validation + "/readback.conversion_profile.json", profile);
  put(validation + "/readback.md", new TextEncoder().encode("- Source: `" + filename + "`\n- Total slides: 4\n"));
  return { ...job, native, plan, delivery, profile };
}

describe("PPT Master Edit Native PPTX", () => {
  it("records page provenance in output order, including a duplicated page and a patched page", async () => {
    const job = nativeFixture();
    job.delivery.status = "passed-with-advisories";
    const result = await job.read({ route: "native", reference: deck });
    expect(result?.warnings).toBe(true);
    expect(result?.nativePages).toEqual([
      { source: 1, status: "reused" },
      { source: 3, status: "reused" },
      { source: 3, status: "edited" },
      { source: 4, status: "reused" },
    ]);
    expect((await job.read())?.nativePages).toEqual(result?.nativePages);
  });

  it("accepts the original order without a page plan only for an unchanged roster", async () => {
    const job = nativeFixture();
    Object.assign(job.native, { page_plan: null });
    expect(await job.read()).toBeUndefined();
    job.native.documents[1].source_slide = 2;
    expect((await job.read())?.nativePages?.[1]).toEqual({ source: 2, status: "reused" });
  });

  it("requires the selected route and the exact original package", async () => {
    expect(await fixture().read({ route: "native", reference: deck })).toBeUndefined();
    const job = nativeFixture();
    expect(await job.read({ route: "generate" })).toBeUndefined();
    expect(await job.read({ route: "native", reference: deck.slice().reverse() })).toBeUndefined();
    job.links.add(job.project + "/sources/source.pptx");
    await expect(job.read()).rejects.toThrow("researchReport.unsafeOutput");
  });

  it("rejects wrong counts, plans, source mappings and foreign authoring roots", async () => {
    const job = nativeFixture();
    job.native.export_summary.rebuilt = 0;
    expect(await job.read()).toBeUndefined();
    job.native.export_summary.rebuilt = 1;
    job.plan.pages[0].source_slide = 2;
    expect(await job.read()).toBeUndefined();
    job.plan.pages[0].source_slide = job.native.documents[0].source_slide = 99;
    expect(await job.read()).toBeUndefined();
    job.plan.pages[0].source_slide = job.native.documents[0].source_slide = 1;
    job.native.authoring_root = "/other/authoring-svg-flat";
    expect(await job.read()).toBeUndefined();
    expect(disk.readFile).not.toHaveBeenCalledWith(job.pptx);
  });

  it("requires successful delivery and matching read-back checks from this exact export", async () => {
    const job = nativeFixture();
    job.delivery.errors.push("invalid relationship");
    await expect(job.read()).rejects.toThrow();
    job.delivery.errors = [];
    job.delivery.file.bytes++;
    expect(await job.read()).toBeUndefined();
    job.delivery.file.bytes--;
    job.profile.source.path = "/other/export.pptx";
    expect(await job.read()).toBeUndefined();
    job.profile.source.path = job.pptx;
    job.put(job.validation + "/readback.md", new TextEncoder().encode("old export"));
    expect(await job.read()).toBeUndefined();
    expect(disk.readFile).not.toHaveBeenCalledWith(job.pptx);
  });
});

describe("PPT Master delivery", () => {
  it("reads the latest checked package and preserves its notes and warnings", async () => {
    const job = fixture();
    job.report.status = "passed-with-warnings";
    job.projects.push(directory("unrelated"), file("reference.pptx"));
    job.files.push(file("labweave_20261218_122300.pptx"), file("unrelated.pptx"));
    const result = await job.read();
    expect(result?.bytes).toBe(deck);
    expect(result?.receipt).toBe(stem);
    expect(result?.warnings).toBe(true);
    expect(result?.notes[2]).toContain("两次实验均使用相同设置。");
  });

  it.each([
    ["/var/work", "/private/var/work"],
    ["/private/tmp/work", "/tmp/work"],
    ["C:/Lab", "c:\\lab"],
    ["C:/Lab", "\\\\?\\C:\\Lab"],
    ["//server/Share", "\\\\?\\UNC\\server\\Share"],
  ])("recognizes a resolved export path for %s as %s", async (root, canonical) => {
    const job = fixture(root);
    const output = job.pptx.replace(root, canonical);
    job.report.output.path = canonical.includes("\\") ? output.replaceAll("/", "\\") : output;
    expect((await job.read())?.receipt).toBe(stem);
    expect(disk.readFile).toHaveBeenLastCalledWith(job.pptx);
  });

  it.each(["/other/exports/", "../exports/", "C:/unrelated/", "/var/work/job/other/../" + folder + "/exports/", ""])(
    "rejects a receipt from another location even with the same filename (%s)",
    async (prefix) => {
      const job = fixture();
      job.report.output.path = prefix + filename;
      expect(await job.read()).toBeUndefined();
      expect(disk.readFile).not.toHaveBeenCalledWith(job.pptx);
    },
  );

  it("rejects ambiguous projects and ignores symlinks or traversal names in directory listings", async () => {
    const job = fixture();
    job.projects.push(directory("labweave_other"));
    expect(await job.read()).toBeUndefined();
    job.projects[1].isSymlink = true;
    job.files[0].isSymlink = true;
    job.files.push(file("labweave_../../secret.pptx"), file("labweave_..\\secret.pptx"));
    expect(await job.read()).toBeUndefined();
    expect(disk.readFile).not.toHaveBeenCalled();
  });

  it.each(["exports", "validation", "validation/svg_quality_report.json", "exports/" + filename])(
    "checks symlinks again before reading %s",
    async (path) => {
      const job = fixture();
      job.links.add("/var/work/job/" + folder + "/" + path);
      await expect(job.read()).rejects.toThrow("researchReport.unsafeOutput");
      expect(disk.readFile).not.toHaveBeenCalledWith(job.pptx);
    },
  );

  it("rejects failed and preliminary checks before opening the export", async () => {
    const { quality, report, read, pptx } = fixture();
    quality.stage = "early";
    await expect(read()).rejects.toThrow();
    quality.stage = "final";
    quality.canonical_authoring = false;
    await expect(read()).rejects.toThrow();
    quality.canonical_authoring = true;
    quality.categories.blocking.count = 1;
    await expect(read()).rejects.toThrow();
    quality.categories.blocking.count = 0;
    report.status = "failed";
    await expect(read()).rejects.toThrow();
    report.status = "passed";
    for (const key of ["zip_integrity", "slide_count", "quality_gate"] as const) {
      report.checks[key] = "failed";
      await expect(read()).rejects.toThrow();
      report.checks[key] = "passed";
    }
    expect(disk.readFile).not.toHaveBeenCalledWith(pptx);
  });

  it("rejects mismatched sources, changed output sizes, or inaccurate page counts", async () => {
    const { quality, report, read, pptx } = fixture();
    report.source.fingerprint.digest = "b".repeat(64);
    expect(await read()).toBeUndefined();
    report.source.fingerprint.digest = quality.source_fingerprint.digest;
    report.source.fingerprint.file_count++;
    expect(await read()).toBeUndefined();
    expect(disk.readFile).not.toHaveBeenCalledWith(pptx);
    report.source.fingerprint.file_count--;
    report.output.bytes++;
    expect(await read()).toBeUndefined();
    report.output.bytes--;
    report.source.svg_slide_count++;
    expect(await read()).toBeUndefined();
  });

  it("limits file size before loading and rejects corrupt PPTX bytes", async () => {
    const job = fixture(undefined, new Uint8Array([1, 2, 3]));
    job.sizes.set(job.pptx, MAX_MASTER_PPTX_BYTES + 1);
    await expect(job.read()).rejects.toThrow("researchReport.invalidDraft");
    expect(disk.readFile).not.toHaveBeenCalledWith(job.pptx);
    job.sizes.set(job.pptx, 3);
    await expect(job.read()).rejects.toThrow("slidesUnreadable");
  });
});

// 可选回放官方脚本导出的样例。只把测试项目名映射为应用约定的名字，原包和检查字段保持原样。
const sample = process.env.LABWEAVE_MASTER_PPTX;
it.skipIf(!sample)("accepts an official PPT Master export and its two validation reports", async () => {
  const validation = join(dirname(dirname(sample!)), "validation");
  const bytes = new Uint8Array(await readFile(sample!));
  const job = fixture(undefined, bytes);
  const quality = await readFile(join(validation, "svg_quality_report.json"));
  const report = JSON.parse(await readFile(join(validation, basename(sample!, ".pptx") + ".report.json"), "utf8"));
  expect(basename(report.output.path)).toBe(basename(sample!));
  report.output.path = job.pptx;
  disk.readFile.mockImplementation(async (path: string) => {
    if (path === job.pptx) return bytes;
    if (basename(path) === "svg_quality_report.json") return quality;
    if (basename(path) === stem + ".report.json") return new TextEncoder().encode(JSON.stringify(report));
    throw new Error("unexpected file");
  });
  const result = await job.read();
  expect(result?.bytes).toBe(bytes);
  expect(result?.notes).toHaveLength(report.source.svg_slide_count);
  expect(result?.warnings).toBe(report.status === "passed-with-warnings");
});

// 直接回放官方 Edit Native 输出，不映射路径，不改写导出或校验报告。
const nativeSample = process.env.LABWEAVE_NATIVE_PPTX;
it.skipIf(!nativeSample)("verifies an official round-trip export, checks and Markdown read-back", async () => {
  const cwd = dirname(dirname(dirname(nativeSample!)));
  const reference = new Uint8Array(await readFile(join(cwd, "reference.pptx")));
  disk.exists.mockImplementation(async (path: string) => !!(await lstat(path).catch(() => undefined)));
  disk.lstat.mockImplementation(async (path: string) => {
    const info = await lstat(path);
    return {
      isDirectory: info.isDirectory(),
      isFile: info.isFile(),
      size: info.size,
      isSymlink: info.isSymbolicLink(),
    };
  });
  disk.readDir.mockImplementation(async (path: string) =>
    (await readdir(path, { withFileTypes: true })).map((entry) => ({
      name: entry.name,
      isDirectory: entry.isDirectory(),
      isFile: entry.isFile(),
      isSymlink: entry.isSymbolicLink(),
    })),
  );
  disk.readFile.mockImplementation(async (path: string) => new Uint8Array(await readFile(path)));
  const result = await readMasterDelivery(await outputDependencies(dirname(cwd)), cwd, { route: "native", reference });
  expect(result?.receipt).toBe(basename(nativeSample!, ".pptx"));
  expect(result?.nativePages?.length).toBeGreaterThan(0);
  expect(result?.notes).toHaveLength(result!.nativePages!.length);
  expect(result?.bytes).toEqual(new Uint8Array(await readFile(nativeSample!)));
});
