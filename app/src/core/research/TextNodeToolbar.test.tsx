// @vitest-environment jsdom
import type { Project } from "@/core/Project";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({
  Project: class {},
  ProjectState: { Saved: 0, Unsaved: 2 },
  service: () => (value: unknown) => value,
}));
vi.mock("@/core/render/canvas2d/renderer", () => ({ Renderer: { FONT_SIZE: 32, NODE_PADDING: 14 } }));
vi.mock("@/core/service/Settings", () => ({
  Settings: { watch: vi.fn(), defaultFontFamily: "sans-serif", viewerMode: false },
}));
vi.mock("@/core/stage/stageObject/tools/entityDetailsManager", () => ({ DetailsManager: class {} }));
vi.mock("./CardReflow", () => ({ changeCards: vi.fn((_project: unknown, change: () => unknown) => void change()) }));
vi.mock("./LookbackBoard", () => ({ LookbackBoard: class {} }));
vi.mock("./TextNodeEditor", () => ({ textNodeEditorOf: vi.fn() }));
vi.mock("./TextNodeSplit", () => ({ splitTextNode: vi.fn() }));
vi.mock("@/sub/AIWindow", () => ({ default: { open: vi.fn() } }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/utils/font", () => ({
  getFontIdentity: () => "",
  getTextSize: (text: string, size: number) => new Vector(text.length * size, size),
}));

import { Settings } from "@/core/service/Settings";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { LookbackBoard } from "./LookbackBoard";
import { textNodeEditorOf, type TextNodeEditor } from "./TextNodeEditor";
import { splitTextNode } from "./TextNodeSplit";
import { changeTextNodeLines, readTextNodeSelection, TextNodeToolbar, toolbarPlace } from "./TextNodeToolbar";

function setup(...texts: string[]) {
  const nodes: TextNode[] = [];
  const project = {
    stageManager: { getSelectedEntities: () => nodes.filter((node) => node.isSelected) as unknown[] },
    controller: { isMouseDown: [false, false, false] },
    autoComputeUtils: { isNameIsLogicNode: (name: string) => name === "#AND#" },
    historyManager: { recordStep: vi.fn() },
    syncAssociationManager: { syncFrom: vi.fn() },
    stageObjectColorManager: { setSelectedStageObjectColor: vi.fn() },
    stageStyleManager: {
      currentStyle: { Background: Color.White, StageObjectBorder: Color.Black, CollideBoxSelected: Color.Blue },
    },
    canvas: {
      element: document.createElement("canvas"),
      viewToClientScale: () => new Vector(1, 1),
      viewToClient: (at: Vector) => at,
    },
    renderer: { transformWorld2View: (value: unknown) => value },
    loop: vi.fn(),
    emit: vi.fn(),
  };
  vi.spyOn(project.canvas.element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1200, 800));
  for (const text of texts) {
    const node = new TextNode(project as unknown as Project, {
      text,
      collisionBox: new CollisionBox([new Rectangle(new Vector(100, 300), new Vector(0, 0))]),
    });
    node.isSelected = true;
    nodes.push(node);
  }
  return { project, nodes, board: project as unknown as Project };
}

afterEach(() => {
  vi.mocked(textNodeEditorOf).mockReset();
  vi.mocked(splitTextNode).mockReset();
  Settings.viewerMode = false;
});

describe("工具条显示什么", () => {
  it("看第一行是几级、正文是不是列表、是什么颜色、能不能拆开", () => {
    const { board, nodes } = setup("## 方法\n- 切碎\n- 再拼");
    expect(readTextNodeSelection(board)).toEqual({
      nodes,
      isEditing: false,
      level: 2,
      isList: true,
      color: "",
      canSplit: false,
    });
    nodes[0].rename("# 方法\n## 切碎");
    nodes[0].color = Color.Red;
    expect(readTextNodeSelection(board)).toMatchObject({
      level: 1,
      isList: false,
      color: Color.Red.toHexStringWithoutAlpha(),
      canSplit: true,
    });
  });

  it("选了好几个框、几种都有时，不说是哪一级、哪种颜色", () => {
    const { board, nodes } = setup("# 方法", "正文");
    nodes[1].color = Color.Red;
    expect(readTextNodeSelection(board)).toMatchObject({ level: undefined, color: undefined, canSplit: false });
  });

  it("没选、选了别的东西、正在拖动、浏览模式、逻辑节点，都不显示", () => {
    const { board, project, nodes } = setup("方法");
    expect(readTextNodeSelection(board)).not.toBeNull();
    project.controller.isMouseDown[0] = true;
    expect(readTextNodeSelection(board)).toBeNull();
    project.controller.isMouseDown[0] = false;
    Settings.viewerMode = true;
    expect(readTextNodeSelection(board)).toBeNull();
    Settings.viewerMode = false;
    project.stageManager.getSelectedEntities = () => [...nodes, { text: "图片" }];
    expect(readTextNodeSelection(board)).toBeNull();
    project.stageManager.getSelectedEntities = () => [];
    expect(readTextNodeSelection(board)).toBeNull();
    expect(readTextNodeSelection(setup("#AND#").board)).toBeNull();
  });
});

describe("改级别和列表", () => {
  it("没在改字时，选中的每个框都改，算一步操作", () => {
    const { board, project, nodes } = setup("方法\n一句话", "结果");
    changeTextNodeLines(board, (lines) => lines.map((line) => `# ${line}`), "first");
    expect(nodes.map(({ text }) => text)).toEqual(["# 方法\n一句话", "# 结果"]);
    changeTextNodeLines(board, (lines) => lines.map((line) => `${line}。`));
    expect(nodes.map(({ text }) => text)).toEqual(["# 方法。\n一句话。", "# 结果。"]);
    expect(project.historyManager.recordStep).toHaveBeenCalledTimes(2);
  });

  it("正在改字时只改光标所在的几行，交给编辑层去改", () => {
    const { board, project, nodes } = setup("方法\n切碎");
    const editor = { lines: ["切碎"], changeLines: vi.fn() } as unknown as TextNodeEditor;
    vi.mocked(textNodeEditorOf).mockReturnValue(editor);
    expect(readTextNodeSelection(board)).toMatchObject({ isEditing: true, level: 0 });
    const change = (lines: string[]) => lines;
    changeTextNodeLines(board, change, "first");
    expect(editor.changeLines).toHaveBeenCalledExactlyOnceWith(change);
    expect(nodes[0].text).toBe("方法\n切碎");
    expect(project.historyManager.recordStep).not.toHaveBeenCalled();
  });
});

describe("工具条放在哪里", () => {
  const area = new Rectangle(new Vector(20, 60), new Vector(960, 640));
  const bar = new Vector(300, 42);
  const box = (x: number, y: number, width = 200, height = 80) =>
    new Rectangle(new Vector(x, y), new Vector(width, height));

  it("在框的上面，和框左对齐；上面放不下就到下面，上下都放不下就贴着画布上边", () => {
    expect(toolbarPlace(box(200, 300), bar, area)).toEqual(new Vector(200, 300 - 14 - 42));
    expect(toolbarPlace(box(200, 80), bar, area)).toEqual(new Vector(200, 160 + 14));
    expect(toolbarPlace(box(200, 80), bar, area, 40)).toEqual(new Vector(200, 160 + 40));
    expect(toolbarPlace(box(200, 0, 200, 900), bar, area)).toEqual(new Vector(200, 60));
  });

  it("不伸到两边的面板下面", () => {
    expect(toolbarPlace(box(-100, 300), bar, area).x).toBe(20);
    expect(toolbarPlace(box(900, 300), bar, area).x).toBe(980 - 300);
  });
});

describe("在界面上点", () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const show = (project: Project) => act(async () => root.render(<TextNodeToolbar project={project} />));
  const nextFrame = () => act(async () => void (await new Promise((resolve) => requestAnimationFrame(resolve))));
  const button = (name: string) =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (each) => each.getAttribute("aria-label") === name || each.textContent!.startsWith(name),
    )!;
  const click = (name: string) => act(async () => button(name).click());

  it("选好级别，框里的第一行就变成标题，画布马上重画", async () => {
    const { board, project, nodes } = setup("方法\n一句话");
    await show(board);
    expect(button("level").textContent).toBe("body");
    await click("level");
    await click("heading2");
    expect(nodes[0].text).toBe("## 方法\n一句话");
    expect(project.loop).toHaveBeenCalledOnce();
    await nextFrame();
    expect(button("level").textContent).toBe("heading2");
    await click("list");
    expect(nodes[0].text).toBe("## 方法\n- 一句话");
  });

  it("按下工具条不抢焦点，正在改的字不会因此结束", async () => {
    await show(setup("方法").board);
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    button("list").dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it("颜色给选中的框，有小节的才能拆开，取消选中就收起来", async () => {
    const { board, project, nodes } = setup("# 方法\n## 切碎");
    await show(board);
    await click("blue");
    expect(project.stageObjectColorManager.setSelectedStageObjectColor).toHaveBeenCalledOnce();
    await click("split");
    expect(splitTextNode).toHaveBeenCalledExactlyOnceWith(board, nodes[0]);
    nodes[0].rename("方法");
    await nextFrame();
    expect(button("split")).toBeUndefined();
    nodes[0].isSelected = false;
    await nextFrame();
    expect(document.querySelector('[role="toolbar"]')).toBeNull();
  });

  it("回看历史的白板不能改，不显示", async () => {
    const board = Object.assign(new LookbackBoard(null as never, null as never), setup("方法").project);
    await show(board as unknown as Project);
    expect(document.querySelector('[role="toolbar"]')).toBeNull();
  });
});
