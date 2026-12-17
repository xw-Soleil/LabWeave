// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Streamdown } from "streamdown";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  settings: { researchFolderPath: "/project" },
  inspect: vi.fn(),
  document: vi.fn(),
  board: vi.fn(),
  reveal: vi.fn(),
  follow: vi.fn(async (url: string) => url.startsWith("rwb:")),
  confirm: vi.fn(async () => true),
  external: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/core/service/Settings", () => ({ Settings: mocks.settings }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (_name: string, { path }: { path: string }) => path }));
vi.mock("@tauri-apps/plugin-fs", () => ({ lstat: mocks.inspect }));
vi.mock("./DocumentTab", () => ({ openDocumentFile: mocks.document }));
vi.mock("./ResearchSession", () => ({ openResearchWorkspace: mocks.board }));
vi.mock("@/sub/FileManagerWindow", () => ({ default: { reveal: mocks.reveal } }));
vi.mock("./ReportLinks", () => ({ followReportLink: mocks.follow, reportLinkError: (e: Error) => e.message }));
vi.mock("@/components/ui/dialog", () => ({ Dialog: { confirm: mocks.confirm } }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: mocks.external }));
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));

import { ChatLinkAnchor, chatLinkRehypePlugins } from "./ChatFileLink";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  mocks.settings.researchFolderPath = "/project";
  mocks.inspect.mockImplementation(async (path: string) => ({
    isSymlink: path.endsWith("/shortcut"),
    isFile: /\.\w+$/.test(path),
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const components: Record<string, React.ComponentType<any>> = {
  a: ChatLinkAnchor,
  inlineCode: ({ children }: React.ComponentProps<"code">) => <code data-object-ref>{children}</code>,
};

async function show(text: string) {
  await act(async () => {
    root.render(
      <Streamdown rehypePlugins={chatLinkRehypePlugins} components={components}>
        {text}
      </Streamdown>,
    );
  });
  return [...host.querySelectorAll<HTMLButtonElement>("button[data-chat-file]")];
}

describe("chat files", () => {
  it("opens Markdown, PDF pages, inline code and standalone paths without reading while rendering", async () => {
    const buttons = await show(
      "[笔记](笔记/分析%20方法.md#讨论) 和 [PDF](file:///project/papers/summary.pdf#page=12) 的 `图表/示例 1.png`，以及 `test`。白板：示例.prg。",
    );
    expect(buttons.map((button) => button.textContent)).toEqual(["笔记", "PDF", "图表/示例 1.png", "示例.prg"]);
    expect(host.querySelector("code[data-object-ref]")?.textContent).toBe("图表/示例 1.png");
    expect(mocks.inspect).not.toHaveBeenCalled();
    for (const button of buttons) await act(async () => button.click());
    await vi.waitFor(() => expect(mocks.board).toHaveBeenCalledWith("/project/示例.prg"));
    expect(mocks.document).toHaveBeenCalledWith("/project/笔记/分析 方法.md", { heading: "讨论" });
    expect(mocks.document).toHaveBeenCalledWith("/project/papers/summary.pdf", { pdf: { page: 12 } });
    expect(mocks.document).toHaveBeenCalledWith("/project/图表/示例 1.png", undefined);
    expect(mocks.external).not.toHaveBeenCalled();
  });

  it("opens generated slide decks in a tab from chat and only reveals legacy PowerPoint files", async () => {
    const buttons = await show("[组会](汇报/本周%20进展.pptx) 和 演示.PPTX、`旧版.ppt`");
    expect(buttons).toHaveLength(3);
    for (const button of buttons) await act(async () => button.click());
    await vi.waitFor(() => expect(mocks.reveal).toHaveBeenCalledWith("/project/旧版.ppt"));
    expect(mocks.document).toHaveBeenCalledWith("/project/汇报/本周 进展.pptx", undefined);
    expect(mocks.document).toHaveBeenCalledWith("/project/演示.PPTX", undefined);
    expect(mocks.external).not.toHaveBeenCalled();
  });

  it("keeps punctuation around filenames and leaves unrelated words and URLs untouched", async () => {
    const source = "(figure.jpg), 方法：笔记.md，见【draft.prg】。book.pdf. `n1` config.key model.py example.com";
    const buttons = await show(source);
    expect(buttons.map((button) => button.textContent)).toEqual(["figure.jpg", "笔记.md", "draft.prg", "book.pdf"]);
    expect(host.textContent).toContain(source.replaceAll("`", ""));
    expect(host.querySelector("code[data-object-ref]")?.textContent).toBe("n1");
  });

  it("reveals explicit links for other formats in the file tree without launching them", async () => {
    const [file] = await show("[原始数据](results/test.csv)");
    await act(async () => file.click());
    await vi.waitFor(() => expect(mocks.reveal).toHaveBeenCalledWith("/project/results/test.csv"));
    expect(mocks.external).not.toHaveBeenCalled();
    expect(mocks.document).not.toHaveBeenCalled();
  });

  it("locates code and data paths in inline code without linking domains and object properties", async () => {
    const buttons = await show("`data.csv` `notes.txt` `src/model.py:12:3` `config.name` `example.com`");
    expect(buttons.map((button) => button.textContent)).toEqual(["data.csv", "notes.txt", "src/model.py:12:3"]);
    for (const button of buttons) await act(async () => button.click());
    await vi.waitFor(() => expect(mocks.reveal).toHaveBeenCalledWith("/project/src/model.py"));
    expect(mocks.reveal).toHaveBeenCalledWith("/project/data.csv");
    expect(mocks.reveal).toHaveBeenCalledWith("/project/notes.txt");
    expect(mocks.external).not.toHaveBeenCalled();
  });

  it("leaves code blocks and existing board and web links alone", async () => {
    const buttons = await show(
      "[paper.pdf](https://example.com/paper.pdf) 和 [file.md](rwb://open?project=a&path=file.md)\n\n~~~\nexample.md\n~~~",
    );
    expect(buttons).toHaveLength(0);
    const [web, board] = host.querySelectorAll("button");
    await act(async () => web.click());
    await act(async () => board.click());
    expect(mocks.external).toHaveBeenCalledWith("https://example.com/paper.pdf");
    expect(mocks.follow).toHaveBeenCalledWith("rwb://open?project=a&path=file.md");
    expect(mocks.inspect).not.toHaveBeenCalled();
  });

  it("rejects paths outside the current project and symlink escapes", async () => {
    const buttons = await show(
      "[越界](../other/a.md) [编码](%2e%2e%2fpriv.pdf) [绝对路径](/private/note.md) `shortcut/secret.md` `.workbench/hidden.md`",
    );
    expect(buttons).toHaveLength(5);
    for (const button of buttons) await act(async () => button.click());
    expect(mocks.error).toHaveBeenCalledTimes(5);
    expect(mocks.inspect.mock.calls).toEqual([["/project/shortcut"]]);
    expect(mocks.document).not.toHaveBeenCalled();
    expect(mocks.board).not.toHaveBeenCalled();
    expect(mocks.external).not.toHaveBeenCalled();
  });

  it("does not launch unsupported programs or treat URLs as filenames", async () => {
    expect(await show("`javascript:bad.pdf` `file://host/shared.md` `run.app` `ftp://public/file.md`")).toHaveLength(0);
  });
});
