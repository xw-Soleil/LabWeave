// @vitest-environment jsdom
import { store } from "@/state";
import i18next from "i18next";
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { reportTaskAtom, ReportTaskBar, startReportTask } from "./ReportTask";
import {
  reportMaterialSummary,
  type ReportMaterials,
  type ReportProgress,
  type ResearchReportResult,
} from "./ResearchReport";

const mock = vi.hoisted(() => ({ open: vi.fn(), retry: vi.fn(), revoke: vi.fn(), cleanup: vi.fn() }));
vi.mock("./PptMasterCleanup", () => ({ canCleanupMaster: async () => true, cleanupMaster: mock.cleanup }));
vi.mock("@/state", async () => ({ store: (await import("jotai")).createStore() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("./DocumentTab", () => ({ openDocumentFile: mock.open }));
vi.mock("./ResearchReport", async (original) => ({
  ...(await original<typeof import("./ResearchReport")>()),
  retryResearchReportExport: mock.retry,
}));

const materials: ReportMaterials = {
  evidence: [
    { id: "S1", path: "test#1", label: "实验进展", text: "新的实验结果" },
    { id: "S2", path: "test#2", label: "【白板】对照组", text: "旧实验仅作为参考", background: true },
  ],
  images: [{ id: "I1", sourceId: "S1", filename: "I1.png", bytes: new Uint8Array([1]), width: 1, height: 1 }],
  warnings: ["另一个分组截图失败"],
  conflicts: [],
};
const config = { title: "组会", root: "/test", model: { backend: "api", model: "test-model" } } as const;
const result: ResearchReportResult = {
  jobId: "job-1",
  directory: "/test",
  pptxPath: "/test/report.pptx",
  markdownPath: "/test/report.md",
  warnings: [],
};

let root: Root;
let host: HTMLDivElement;
const status = () => host.querySelector('[role="status"]')?.textContent;
const step = () => host.querySelector('[aria-current="step"]')?.textContent;
const click = (label: string) =>
  act(async () => {
    const element = [...host.querySelectorAll<HTMLElement>("button, summary")].find(
      (item) => item.getAttribute("aria-label") === label || item.textContent?.includes(label),
    );
    expect(element, label).toBeDefined();
    element!.click();
  });

beforeAll(async () => {
  const locale = parse(readFileSync("app/src/locales/zh_CN.yml", "utf8"));
  await i18next.init({ lng: "zh_CN", resources: { zh_CN: { research: locale.research } } });
});
beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = () => "blob:preview";
      static revokeObjectURL = mock.revoke;
    },
  );
  store.set(reportTaskAtom, null);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <I18nextProvider i18n={i18next}>
        <ReportTaskBar />
      </I18nextProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function startReview() {
  let progress!: (event: ReportProgress) => void;
  let complete!: (value: ResearchReportResult) => void;
  let signal!: AbortSignal;
  const send = vi.fn(() => progress({ stage: "analyzing" }));
  await act(async () => {
    startReportTask({
      ...config,
      run: (current, onProgress) => {
        signal = current;
        progress = onProgress;
        return new Promise<ResearchReportResult>((resolve, reject) => {
          complete = resolve;
          current.addEventListener("abort", () => reject(current.reason), { once: true });
        });
      },
    });
  });
  expect(step()).toBe("收集材料");
  await click("收起汇报进度");
  await act(async () =>
    progress({
      stage: "reviewing",
      summary: reportMaterialSummary(materials),
      review: { materials, excludedTitles: ["旧草稿"], send },
    }),
  );
  return { progress, send, complete, signal };
}

describe("report task panel", () => {
  it("shows real messages, keeps edits while collapsed and asks for approval before making slides", async () => {
    const { progress } = await startReview();
    await click("确认发送并生成");
    const respond = vi.fn();
    const messages = [
      { role: "user" as const, text: "分析材料\n完整提示文本" },
      { role: "tool" as const, text: "读取材料" },
      { role: "assistant" as const, text: "发现两个新结果" },
    ];
    await act(async () =>
      progress({
        stage: "analyzing",
        conversation: {
          phase: "summary",
          messages,
          gate: {
            draft:
              "## 进展初稿\n\n| 项目 | 结论 |\n| --- | --- |\n| **听众** | 导师 |\n\n- 第一项\n\n![图](https://example.org/test.png) [本地](file:///test) <script>bad()</script>",
            respond,
          },
        },
      }),
    );
    expect(status()).toContain("研究进展");
    expect(host.querySelector("article h2")?.textContent).toBe("进展初稿");
    expect(host.querySelector("article td strong")?.textContent).toBe("听众");
    expect(host.querySelector("article li")?.textContent).toBe("第一项");
    expect(host.querySelector("article img, article a, article script")).toBeNull();
    expect(host.querySelector('[role="log"]')).toBeNull();
    expect(host.querySelectorAll("textarea")).toHaveLength(1);
    await click("制作对话");
    expect(host.querySelector('[role="log"]')?.textContent).toContain("发现两个新结果");
    expect(host.textContent).toContain("读取材料");
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
    await click("编辑");
    const draft = host.querySelector('textarea[aria-label="可编辑草稿"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(draft, "修改后的结果");
      draft.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("收起汇报进度");
    await click("展开汇报进度");
    await click("预览");
    expect(host.querySelector("article p")?.textContent).toBe("修改后的结果");
    await click("确认进展，拟定大纲");
    expect(respond).toHaveBeenCalledWith("修改后的结果");
    await act(async () =>
      progress({
        stage: "analyzing",
        conversation: { phase: "outline", messages, gate: { draft: "### 实验对照", respond } },
      }),
    );
    expect(host.querySelector("article h3")?.textContent).toBe("实验对照");
    await click("确认大纲，开始制作");
    expect(respond).toHaveBeenLastCalledWith("### 实验对照");
    await click("取消");
    expect(store.get(reportTaskAtom)?.progress.conversation?.gate).toBeUndefined();
  });

  it("asks for a revision without approving and keeps finalization separate from production", async () => {
    const { progress, complete } = await startReview();
    await click("确认发送并生成");
    const respond = vi.fn();
    const messages = [{ role: "assistant" as const, text: "## 对照实验" }];
    await act(async () =>
      progress({
        stage: "analyzing",
        conversation: { phase: "outline", messages, gate: { draft: "## 对照实验", respond } },
      }),
    );
    const input = host.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "补充数据");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("请 AI 修改");
    expect(respond).toHaveBeenCalledWith("## 对照实验", "补充数据");
    await act(async () => progress({ stage: "exporting", conversation: { phase: "produce", messages } }));
    expect(host.querySelector('[role="log"] h2')?.textContent).toBe("对照实验");
    expect(host.textContent).not.toContain("定稿并清理");
    await act(async () => complete(result));
    await click("定稿并清理过程文件");
    expect(mock.cleanup).not.toHaveBeenCalled();
    await click("确认定稿并清理");
    expect(mock.cleanup).toHaveBeenCalledWith(config.root, result.pptxPath);
    expect(host.textContent).toContain("本次 PPT Master 过程文件已清理");
  });

  it("shows readable excerpts as structured quick replies stream in", async () => {
    const { progress } = await startReview();
    await click("确认发送并生成");
    await act(async () =>
      progress({
        stage: "analyzing",
        conversation: {
          messages: [
            { role: "assistant", text: '{"title":"混合求解","slides":[{"lead":["迭代次数减少"],"notes":"未完成' },
          ],
        },
      }),
    );
    expect(host.querySelector("article p")?.textContent).toBe("混合求解\n\n迭代次数减少");
    expect(host.querySelector("article details")?.textContent).toContain("未完成");
    await click("取消");
  });
  it("expands for review, shows the material list and skipped titles, and releases previews on cancel", async () => {
    const { signal, send } = await startReview();
    expect(status()).toContain("尚未发送");
    expect(host.textContent).toContain("另一个分组截图失败");
    expect(host.textContent).not.toContain("新的实验结果");
    await click("文字 2 条（含背景 1 条） · 图片 1 张");
    expect(host.querySelector("details summary")?.textContent).toContain("I1");
    await click("S1 · 实验进展");
    expect(host.querySelector("details[open] p")?.textContent).toBe("新的实验结果");
    expect(host.querySelector("img")?.getAttribute("alt")).toBe("实验进展");
    await click("仅用于提醒 AI 跳过的标题");
    expect([...host.querySelectorAll("details[open] p")].map((element) => element.textContent)).toContain("旧草稿");
    await click("取消");
    expect(signal.aborted).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect(status()).toContain("已取消");
    expect(store.get(reportTaskAtom)?.progress.review).toBeUndefined();
    expect(mock.revoke).toHaveBeenCalledWith("blob:preview");
    expect(mock.open).not.toHaveBeenCalled();
  });

  it("shows the real draft, text-only retry and export progress after confirmation", async () => {
    const { progress, send, complete } = await startReview();
    await click("确认发送并生成");
    expect(send).toHaveBeenCalledOnce();
    expect(step()).toBe("AI 写稿");
    expect(host.textContent).not.toContain("确认发送并生成");
    await click("收起汇报进度");
    await act(async () =>
      progress({ stage: "analyzing", detail: "textOnly", summary: reportMaterialSummary(materials, 0) }),
    );
    expect(status()).toContain("正在用文字重试");
    await click("展开汇报进度");
    expect(host.textContent).toContain("图片 0 张");
    expect(host.textContent).toContain("排版仍可使用 1 张图");
    await act(async () => progress({ stage: "exporting" }));
    expect(step()).toBe("导出文件");
    await act(async () => complete(result));
    expect(status()).toContain("汇报已生成");
    expect(mock.open).toHaveBeenCalledWith(result.pptxPath);
    await click("关闭");
    expect(host.childElementCount).toBe(0);
  });

  it("disables cancel while waiting for a worker to stop and ignores late completion", async () => {
    let finish!: (result: ResearchReportResult) => void;
    await act(async () => {
      startReportTask({
        ...config,
        run: (_signal, progress) => {
          progress({ stage: "collecting", detail: "retryScreenshot", section: "实验组" });
          return new Promise((resolve) => {
            finish = resolve;
          });
        },
      });
    });
    expect(status()).toContain("实验组");
    await click("取消");
    expect(status()).toContain("正在取消");
    expect(host.querySelector("button:disabled")?.textContent).toContain("取消");
    await act(async () => finish(result));
    expect(status()).toContain("已取消");
    expect(mock.open).not.toHaveBeenCalled();
  });

  it("keeps the saved job available after an export error and retries without invoking the producer", async () => {
    const run = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("researchReport.exportFailed"), { jobId: result.jobId }));
    mock.retry.mockResolvedValue(result);
    await act(async () => {
      startReportTask({ ...config, run });
    });
    expect(status()).toContain("只重新导出");
    await click("重新导出");
    expect(mock.retry).toHaveBeenCalledWith(config.root, result.jobId, expect.any(AbortSignal));
    expect(run).toHaveBeenCalledOnce();
    expect(status()).toContain("汇报已生成");
  });
});
