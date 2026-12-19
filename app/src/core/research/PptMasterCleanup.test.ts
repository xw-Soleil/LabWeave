import { beforeEach, describe, expect, it, vi } from "vitest";
import { canCleanupMaster, cleanupMaster, markMasterDelivery } from "./PptMasterCleanup";

const fs = vi.hoisted(() => ({
  exists: vi.fn(),
  readDir: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  lstat: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-fs", () => fs);
vi.mock("./SlideDeck", () => ({ readSlideDeck: async () => ({ slides: [{ notes: "S1" }] }) }));
beforeEach(() => vi.resetAllMocks());

const jobId = "b2447028-9a69-425f-8987-246d107baba0";
const other = "d750f223-91a9-4725-9e43-55eaa65bc970";
const bytes = new Uint8Array([42, 1, 3, 8]);
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

// 用内存目录模拟所有文件操作，不注册项目，也不调用本地磁盘。
function fixture(base = "/Lab", suffix = "-2") {
  const cwd = base + "/.workbench/report-jobs/" + jobId;
  const marker = cwd + "/labweave-delivery.json";
  const report = base + "/汇报/本周";
  const pptx = report + "/汇报" + suffix + ".pptx";
  const sources = report + "/来源" + suffix + ".json";
  const markdown = report + "/报告" + suffix + ".md";
  const project = cwd + "/labweave_ppt169_20261219";
  const exported = project + "/exports/labweave_20261219.pptx";
  const meta = { title: "本周", project: "Lab", until: "2026-12-19" };
  const source = { ...meta, engine: "ppt-master", jobId, cleanupVersion: 1 };
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>();
  const links = new Set<string>();
  const busy = new Set<string>();
  function put(path: string, value: Uint8Array = bytes) {
    files.set(path, value);
    for (let i = path.lastIndexOf("/"); i > 0; i = path.lastIndexOf("/", i - 1)) dirs.add(path.slice(0, i));
  }
  function info(path: string) {
    if (!dirs.has(path) && !files.has(path)) throw new Error("missing " + path);
    return {
      name: path.slice(path.lastIndexOf("/") + 1),
      isDirectory: dirs.has(path),
      isFile: files.has(path),
      isSymlink: links.has(path),
      size: files.get(path)?.length,
    };
  }
  fs.exists.mockImplementation(async (path: string) => files.has(path) || dirs.has(path));
  fs.lstat.mockImplementation(async (path: string) => info(path));
  fs.readFile.mockImplementation(async (path: string) => files.get(path));
  fs.readDir.mockImplementation(async (path: string) =>
    [...files.keys(), ...dirs].filter((key) => key.slice(0, key.lastIndexOf("/")) === path).map(info),
  );
  fs.writeFile.mockImplementation(async (path: string, data: Uint8Array, options: unknown) => {
    expect(options).toEqual({ createNew: true });
    if (files.has(path)) throw new Error("exists");
    put(path, data);
  });
  fs.remove.mockImplementation(async (path: string, options?: { recursive: boolean }) => {
    expect(options?.recursive).toBeFalsy();
    if (busy.has(path)) throw new Error("busy");
    info(path);
    if ([...files.keys(), ...dirs].some((key) => key.startsWith(path + "/"))) throw new Error("not empty");
    files.delete(path);
    dirs.delete(path);
  });
  put(pptx);
  put(sources, encode(source));
  put(markdown);
  put(report + "/汇报-7.pptx");
  put(report + "/素材-7/I1.png");
  put(base + "/原稿.pptx");
  put(base + "/.workbench/report-jobs/" + other + "/draft.json");
  put("/shared/ppt-master/skills/SKILL.md");
  const keep = new Map(files);
  put(cwd + "/materials.json", encode({ ...meta, images: [{ filename: "I1.png" }] }));
  put(cwd + "/I1.png");
  put(cwd + "/reference.pptx");
  put(project + "/svg_output/page.svg");
  put(exported);
  function legacy() {
    put(sources, encode({ ...source, cleanupVersion: undefined }));
    const fingerprint = { algorithm: "sha256", digest: "a".repeat(64), file_count: 1 };
    put(
      project + "/validation/svg_quality_report.json",
      encode({
        schema: "ppt-master.svg-quality-report.v1",
        stage: "final",
        canonical_authoring: true,
        categories: { blocking: { count: 0 } },
        source_fingerprint: fingerprint,
      }),
    );
    put(
      project + "/validation/labweave_20261219.report.json",
      encode({
        schema: "ppt-master.pptx-postflight-report.v1",
        status: "passed",
        output: { path: exported, bytes: bytes.length },
        source: { svg_slide_count: 1, fingerprint },
        checks: { zip_integrity: "passed", slide_count: "passed", quality_gate: "passed" },
      }),
    );
  }
  return {
    base,
    cwd,
    marker,
    sources,
    source,
    pptx,
    markdown,
    project,
    exported,
    links,
    files,
    dirs,
    keep,
    busy,
    legacy,
    mark: () => markMasterDelivery(base, jobId, pptx, bytes),
    eligible: () => canCleanupMaster(base, pptx),
    clean: () => cleanupMaster(base, pptx),
  };
}

describe("PPT Master delivery cleanup", () => {
  it("keeps every original, version, separate job and shared skill, and can be confirmed twice", async () => {
    const f = fixture();
    await f.mark();
    expect(fs.remove).not.toHaveBeenCalled();
    fs.readDir.mockClear();
    expect(await f.eligible()).toBe(true);
    expect(fs.readFile).not.toHaveBeenCalledWith(f.pptx);
    expect(fs.readDir).not.toHaveBeenCalled();
    await f.clean();
    expect(f.files).toEqual(f.keep);
    expect(f.dirs.has(f.cwd)).toBe(false);
    expect(await f.eligible()).toBe(false);
    fs.remove.mockClear();
    await f.clean();
    expect(fs.remove).not.toHaveBeenCalled();
  });

  it("recognizes a first delivery on Windows with mixed separators", async () => {
    const f = fixture("c:/Lab", "");
    await f.mark();
    await cleanupMaster("C:\\Lab\\", f.pptx.replaceAll("/", "\\"));
    expect(f.files).toEqual(f.keep);
  });

  it.each(["../shared", "C:\\Temp", other, undefined])("refuses a redirected job %s", async (id) => {
    const f = fixture();
    await f.mark();
    f.files.set(f.sources, encode({ ...f.source, jobId: id, cwd: "/shared" }));
    expect(await f.eligible()).toBe(false);
    await expect(f.clean()).rejects.toThrow("researchReport.masterCleanup");
    expect(fs.remove).not.toHaveBeenCalled();
  });

  it.each(["project", "title", "engine", "editedFrom"])("rejects the wrong %s in the manifest", async (field) => {
    const f = fixture();
    await f.mark();
    f.files.set(f.sources, encode({ ...f.source, [field]: "other" }));
    await expect(f.clean()).rejects.toThrow("researchReport.masterCleanup");
    expect(fs.remove).not.toHaveBeenCalled();
  });

  it.each(["base", "workbench", "cwd", "project", "marker", "exported", "markdown", "sources", "pptx"] as const)(
    "does not follow a symlink at %s",
    async (location) => {
      const f = fixture();
      await f.mark();
      f.links.add(location === "workbench" ? f.base + "/.workbench" : f[location]);
      await expect(f.clean()).rejects.toThrow("researchReport.masterCleanup");
      expect(fs.remove).not.toHaveBeenCalled();
    },
  );

  it.each(["marker", "markdown", "pptx", "sources"] as const)("rejects missing %s", async (key) => {
    const f = fixture();
    await f.mark();
    f.files.delete(f[key]);
    expect(await f.eligible()).toBe(false);
    await expect(f.clean()).rejects.toThrow("researchReport.masterCleanup");
    expect(fs.remove).not.toHaveBeenCalled();
  });

  it("fails closed on changed saved bytes, a redirected marker or extra files added after delivery", async () => {
    const f = fixture();
    await f.mark();
    const original = f.files.get(f.marker)!;
    f.files.set(f.marker, encode({ ...JSON.parse(new TextDecoder().decode(original)), pptx: "汇报/本周/汇报.pptx" }));
    await expect(f.clean()).rejects.toThrow("researchReport.masterCleanup");
    f.files.set(f.marker, original);
    f.files.set(f.pptx, bytes.slice().reverse());
    await expect(f.clean()).rejects.toThrow("researchReport.masterCleanup");
    f.files.set(f.pptx, bytes);
    f.files.set(f.project + "/user.pptx", bytes);
    await expect(f.clean()).rejects.toThrow("researchReport.masterCleanup");
    expect(fs.remove).not.toHaveBeenCalled();
  });

  it.each(["project", "marker", "cwd"] as const)("can retry an interrupted removal at %s", async (key) => {
    const f = fixture();
    await f.mark();
    f.busy.add(f[key]);
    await expect(f.clean()).rejects.toThrow("researchReport.masterCleanup");
    expect(await f.eligible()).toBe(true);
    f.busy.clear();
    await f.clean();
    expect(f.files).toEqual(f.keep);
  });

  it("checks an older export on demand and records ownership before removing any of its files", async () => {
    const f = fixture();
    f.legacy();
    expect(await f.eligible()).toBe(true);
    expect(fs.readFile).toHaveBeenCalledExactlyOnceWith(f.sources);
    f.busy.add(f.project);
    await expect(f.clean()).rejects.toThrow("researchReport.masterCleanup");
    expect(f.files.has(f.marker)).toBe(true);
    expect(f.files.has(f.exported)).toBe(false);
    f.busy.clear();
    await f.clean();
    expect(f.dirs.has(f.cwd)).toBe(false);
    expect(f.files.get(f.pptx)).toEqual(bytes);
  });

  it.each(["unverified", "different bytes", "different materials", "extra file"])(
    "rejects older exports with %s",
    async (problem) => {
      const f = fixture();
      f.legacy();
      if (problem === "unverified") f.files.delete(f.project + "/validation/svg_quality_report.json");
      if (problem === "different bytes") f.files.set(f.exported, bytes.slice().reverse());
      if (problem === "extra file") f.files.set(f.cwd + "/旧模板.pptx", bytes);
      if (problem === "different materials")
        f.files.set(f.cwd + "/materials.json", encode({ ...f.source, until: "x", images: [{ filename: "I1.png" }] }));
      await expect(f.clean()).rejects.toThrow("researchReport.masterCleanup");
      expect(fs.writeFile).not.toHaveBeenCalled();
      expect(fs.remove).not.toHaveBeenCalled();
    },
  );
});
