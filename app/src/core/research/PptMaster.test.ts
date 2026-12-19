import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateWithPptMaster } from "./PptMaster";
import type { ReportStudio } from "./ReportModel";
import type { ReportMaterials, ReportProgress } from "./ResearchReport";

const mock = vi.hoisted(() => ({
  invoke: vi.fn(),
  stat: vi.fn(),
  file: vi.fn(),
  result: vi.fn(),
  read: vi.fn(),
  session: vi.fn(),
  send: vi.fn(),
  mkdir: vi.fn(),
  write: vi.fn(),
  exists: vi.fn(),
  mark: vi.fn(),
}));
vi.mock("./PptMasterCleanup", () => ({ markMasterDelivery: mock.mark }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mock.invoke }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  lstat: mock.stat,
  readFile: mock.file,
  writeFile: mock.write,
  mkdir: mock.mkdir,
  exists: mock.exists,
}));
vi.mock("./SlideDeck", () => ({ readSlideCount: mock.read }));
vi.mock("./ReportModel", () => ({ runReportAgent: mock.session }));
vi.mock("./PptMasterDelivery", () => ({ MAX_MASTER_PPTX_BYTES: 96 * 1024 * 1024, readMasterDelivery: mock.result }));

const model = { backend: "localAgent", agentId: "codex", model: "test", effort: "high" } as const;
const meta = { title: "研究组会", type: "组会", project: "project", until: "2026-12-18" };
const materials: ReportMaterials = {
  evidence: [
    { id: "S1", label: "本次进展", text: "这次记录", path: "/private/path" },
    { id: "S2", label: "背景", text: "旧结论", path: "other", background: true },
  ],
  images: [{ id: "I1", filename: "I1.png", bytes: new Uint8Array([3]), width: 1, height: 1, sourceId: "S1" }],
  conflicts: [],
  warnings: [],
};
const saved = new Map<string, Uint8Array>();
const delivery = { receipt: "first", notes: ["来源 S1"], bytes: new Uint8Array([10, 11]), warnings: false };
const find = (suffix: string) => [...saved.keys()].find((path) => path.endsWith("/" + suffix))!;
const content = (suffix: string) => new TextDecoder().decode(saved.get(find(suffix)));
const start = (signal: AbortSignal, onProgress: (p: ReportProgress) => void) =>
  generateWithPptMaster({ meta, model, signal, onProgress, root: "/workspace", skip: ["暂不汇报"] }, materials, {
    reference: "/elsewhere/old.pptx",
    preferences: "论文字体",
  });
beforeEach(() => {
  vi.resetAllMocks();
  saved.clear();
  mock.invoke.mockResolvedValue({ skill: "/external/skill", python: "/tools/python", version: "7.3.0" });
  mock.stat.mockResolvedValue({ isFile: true, isSymlink: false, size: 2 });
  mock.file.mockResolvedValue(new Uint8Array([1, 2]));
  mock.read.mockResolvedValue(1);
  mock.write.mockImplementation(async (path: string, bytes: Uint8Array, options: unknown) => {
    expect(options).toEqual({ createNew: true });
    expect(saved.has(path)).toBe(false);
    saved.set(path, bytes);
  });
  mock.exists.mockImplementation(async (path: string) => path.endsWith("/汇报.pptx"));
  mock.result.mockResolvedValue(delivery);
  mock.send.mockResolvedValue("研究草稿");
  mock.session.mockImplementation(
    async (
      _model: unknown,
      signal: AbortSignal,
      request: { studio: ReportStudio; onText: (delta: string) => void },
    ) => {
      expect(request.studio.cwd).toMatch(/^\/workspace\/\.workbench\/report-jobs\/[a-f0-9-]+$/);
      await request.studio.run(async (m) => {
        const text = await mock.send(m);
        request.studio.onTool("读取材料");
        request.onText(text);
        return text;
      }, signal);
      return { model };
    },
  );
});

describe("PPT Master conversation", () => {
  it("copies only staged files and waits twice, supports revisions and publishes verified bytes as a new version", async () => {
    const states: ReportProgress[] = [];
    mock.send.mockResolvedValueOnce("初次分析").mockResolvedValueOnce("再次分析").mockResolvedValueOnce("演讲大纲");
    const pending = start(new AbortController().signal, (p) => states.push(p));
    const chat = () => states.at(-1)?.conversation;
    await vi.waitFor(() => expect(chat()?.gate?.draft).toBe("初次分析"));
    expect(mock.invoke).toHaveBeenCalledWith("prepare_ppt_master");
    expect(mock.send).toHaveBeenCalledOnce();
    expect(mock.send.mock.calls[0][0]).toContain("论文字体");
    expect(mock.send.mock.calls[0][0]).not.toContain("/elsewhere");
    expect(mock.send.mock.calls[0][0]).toContain("Edit Native PPTX");
    expect(content("materials.json")).not.toContain("/private/path");
    expect(JSON.parse(content("materials.json"))).toMatchObject({
      excludedTitles: ["暂不汇报"],
      evidence: [{ id: "S1" }, { id: "S2", background: true }],
    });
    expect(saved.get(find("I1.png"))).toEqual(materials.images[0].bytes);
    expect(saved.get(find("reference.pptx"))).toEqual(new Uint8Array([1, 2]));
    chat()!.gate!.respond("补过的初稿", "增加对照");
    await vi.waitFor(() => expect(chat()?.gate?.draft).toBe("再次分析"));
    expect(mock.send.mock.calls[1][0]).toContain("增加对照");
    chat()!.gate!.respond("确认的进展");
    await vi.waitFor(() => expect(chat()?.gate?.draft).toBe("演讲大纲"));
    expect(mock.send.mock.calls[2][0]).toContain("确认的进展");
    expect(mock.result).not.toHaveBeenCalled();
    expect(mock.mark).not.toHaveBeenCalled();
    chat()!.gate!.respond("确认的大纲");
    const result = await pending;
    expect(mock.send.mock.calls[3][0]).toContain("确认的大纲");
    expect(mock.send.mock.calls.flat().join("\n")).not.toMatch(
      /project_manager\.py init|spec_lock\.md|finalize_svg\.py|generate-pptx\.md/,
    );
    expect(mock.result).toHaveBeenCalledWith(expect.anything(), expect.any(String), {
      route: "native",
      reference: new Uint8Array([1, 2]),
    });
    expect(mock.session).toHaveBeenCalledOnce();
    expect(result.pptxPath).toMatch(/汇报-2\.pptx$/);
    expect(saved.get(result.pptxPath)).toEqual(delivery.bytes);
    expect(mock.mark).toHaveBeenCalledWith("/workspace", result.jobId, result.pptxPath, delivery.bytes);
    expect(mock.mark.mock.invocationCallOrder[0]).toBeGreaterThan(mock.write.mock.invocationCallOrder.at(-1)!);
    expect(content("报告-2.md")).toContain("确认的大纲");
    expect(JSON.parse(content("来源-2.json"))).toMatchObject({
      engine: "ppt-master",
      cleanupVersion: 1,
      jobId: result.jobId,
      model,
      used: [{ id: "S1" }],
      unused: [{ id: "S2" }],
    });
    expect(chat()?.messages.some((m) => m.role === "assistant" && m.text === "演讲大纲")).toBe(true);
  });
  it("uses only the selected workspace, stages the full data file and loads requested images after approval", async () => {
    const csv = "step,value\n" + "1,2\n".repeat(5000);
    const load = vi.fn(async () => ({ ...materials.images[0], id: "I2", filename: "I2.png" }));
    const never = vi.fn();
    mock.send.mockResolvedValueOnce("本周实验").mockResolvedValueOnce("## 01 结果\n对照图 I2，略去 I3");
    const pending = generateWithPptMaster(
      {
        meta,
        model,
        signal: new AbortController().signal,
        root: "/workspace",
        onProgress: ({ conversation: c }) => {
          if (!c?.gate) return;
          expect(load).not.toHaveBeenCalled();
          expect(find("I2.png")).toBeUndefined();
          expect(c.gate.reserve?.map((item) => item.id)).toEqual(["I2", "I3"]);
          c.gate.respond(c.gate.draft, undefined, c.phase === "outline" ? ["I2"] : []);
        },
      },
      {
        ...materials,
        files: [{ sourceId: "S1", filename: "S1.csv", text: csv }],
        reserve: [
          { id: "I2", sourceId: "S1", load },
          { id: "I3", sourceId: "S2", load: never },
        ],
      },
      { preferences: "", layout: "presentation_core" },
    );
    await pending;
    expect(load).toHaveBeenCalledOnce();
    expect(never).not.toHaveBeenCalled();
    expect(find("I2.png")).toBeDefined();
    expect(content("S1.csv")).toBe(csv);
    expect(content("report_plot.py")).toContain("matplotlib");
    expect(content("materials.json")).not.toContain(csv);
    expect(JSON.parse(content("materials.json")).evidence[0].file).toBe("S1.csv");
    expect(mock.send.mock.calls[0][0]).toContain("/external/skill/templates/layouts/presentation_core");
    expect(mock.send.mock.calls[2][0]).toContain("report_plot.py");
    expect(mock.send.mock.calls[2][0]).toContain("I2.png");
    expect(mock.send.mock.calls.flat().join("\n")).not.toMatch(/labweave_native|--roundtrip/);
    expect(mock.result).toHaveBeenCalledWith(expect.anything(), expect.any(String), { route: "generate" });
  });
  it("rejects path traversal before handing files to the agent", async () => {
    await expect(
      generateWithPptMaster(
        { meta, model, signal: new AbortController().signal, root: "/workspace", onProgress: vi.fn() },
        { ...materials, files: [{ sourceId: "S1", filename: "../S1.csv", text: "unsafe" }] },
        { preferences: "" },
      ),
    ).rejects.toThrow("unsafeOutput");
    expect(mock.session).not.toHaveBeenCalled();
    expect(saved.size).toBe(0);
  });
  it("asks for a corrected deck when a required image is absent from both the media and notes", async () => {
    mock.result.mockResolvedValueOnce({ ...delivery, unverified: ["I1"] });
    let retries = 0;
    await generateWithPptMaster(
      {
        meta,
        model,
        signal: new AbortController().signal,
        root: "/workspace",
        onProgress: ({ conversation: c }) => {
          if (!c?.gate) return;
          if (c.phase === "produce") {
            expect(c.gate.draft).toContain("I1");
            expect(mock.mark).not.toHaveBeenCalled();
            retries++;
          }
          c.gate.respond("继续");
        },
      },
      { ...materials, requiredImages: ["I1"] },
      { preferences: "" },
    );
    expect(retries).toBe(1);
    expect(mock.send.mock.calls[3][0]).toContain("必用图");
    expect(mock.mark).toHaveBeenCalledOnce();
  });
  it("keeps successfully delivered files if registering the job fails", async () => {
    mock.mark.mockRejectedValueOnce(new Error("disk full"));
    const result = await start(new AbortController().signal, (progress) =>
      progress.conversation?.gate?.respond("确认"),
    );
    expect(saved.get(result.pptxPath)).toEqual(delivery.bytes);
    expect(result.warnings).toHaveLength(1);
  });

  it("does not accept an old receipt after a supplement or a message claiming success", async () => {
    mock.result
      .mockResolvedValueOnce(delivery)
      .mockResolvedValueOnce(delivery)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ ...delivery, receipt: "second", bytes: new Uint8Array([7]) });
    let added = false,
      retries = 0;
    const result = await start(new AbortController().signal, ({ conversation: c }) => {
      if (!c) return;
      if (c.gate && c.phase === "produce") {
        retries++;
        c.gate.respond("再检查");
      } else if (c.gate) c.gate.respond(c.gate.draft);
      if (c.supplement && !added) {
        added = true;
        c.supplement("第 2 页加图");
      }
    });
    expect(retries).toBe(2);
    expect(mock.send.mock.calls[3][0]).toContain("第 2 页加图");
    expect(saved.get(result.pptxPath)).toEqual(new Uint8Array([7]));
  });
  it("cancels at approval without sending an outline or exporting", async () => {
    const controller = new AbortController();
    await expect(
      start(controller.signal, (p) => {
        if (p.conversation?.gate) controller.abort();
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(mock.send).toHaveBeenCalledOnce();
    expect(mock.result).not.toHaveBeenCalled();
  });
  it("never reads linked references and never falls back to another agent after setup fails", async () => {
    mock.stat.mockResolvedValueOnce({ isSymlink: true });
    await expect(start(new AbortController().signal, vi.fn())).rejects.toThrow("masterReference");
    expect(mock.file).not.toHaveBeenCalled();
    mock.invoke.mockRejectedValueOnce("researchReport.masterIntegrity");
    await expect(start(new AbortController().signal, vi.fn())).rejects.toThrow("masterIntegrity");
    expect(mock.session).not.toHaveBeenCalled();
    expect(mock.write).not.toHaveBeenCalled();
  });
});
