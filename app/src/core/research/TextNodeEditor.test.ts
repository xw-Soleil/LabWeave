// @vitest-environment jsdom
import type { Project } from "@/core/Project";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({
  Project: class {},
  ProjectState: { Saved: 0, Stashed: 1, Unsaved: 2 },
  service: () => (value: unknown) => value,
}));
vi.mock("@/core/render/canvas2d/renderer", () => ({ Renderer: { FONT_SIZE: 32, NODE_PADDING: 14 } }));
vi.mock("@/core/stage/stageObject/tools/entityDetailsManager", () => ({ DetailsManager: class {} }));
vi.mock("@/core/service/controlService/shortcutKeysEngine/KeyBindsUI", () => ({
  KeyBindsUI: { getUIKeyBind: (id: string) => (id === "generateNodeTreeWithDeepMode" ? { key: "tab" } : undefined) },
}));
vi.mock("@/core/service/feedbackService/effectEngine/concrete/EntityShakeEffect", () => ({ EntityShakeEffect: {} }));
vi.mock("@/core/service/feedbackService/effectEngine/concrete/RectangleLittleNoteEffect", () => ({
  RectangleLittleNoteEffect: {},
}));
vi.mock("@/core/service/Settings", () => ({
  Settings: {
    defaultFontFamily: "sans-serif",
    textNodeContentLineBreak: "enter",
    textNodeExitEditMode: "ctrlEnter",
    textNodeExitEditModeOnWheel: false,
    textNodeBackspaceDeleteWhenEmpty: false,
    enableTabGenerateNodeInInput: false,
    watch: vi.fn(),
  },
}));
vi.mock("@/utils/font", () => ({
  getFontIdentity: () => "",
  getTextSize: (text: string, size: number) => new Vector((text.length * size) / 2, size),
  resolveFontFamily: (family?: string) => family || "sans-serif",
}));

import { InputElement } from "@/core/render/domElement/inputElement";
import { Settings } from "@/core/service/Settings";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { EditorView } from "@codemirror/view";
import { openTextNodeEditor, textNodeEditorOf, type TextNodeEditor } from "./TextNodeEditor";

let close: (() => void)[] = [];
beforeEach(() => {
  // jsdom 不排版，没有这个方法
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});
afterEach(() => {
  for (const each of close) each();
  close = [];
  vi.restoreAllMocks();
  Object.assign(Settings, { textNodeExitEditModeOnWheel: false, enableTabGenerateNodeInInput: false });
});

function open(text: string, { selectAll = false, scale = 1 } = {}) {
  const canvas = document.body.appendChild(document.createElement("canvas"));
  const project = {
    canvas: { element: canvas, viewToClientScale: () => new Vector(1, 1), viewToClient: (at: Vector) => at },
    camera: { currentScale: scale, isDefaultZoom: () => false, panByViewDelta: vi.fn() },
    renderer: { transformWorld2View: (at: Vector) => at.multiply(project.camera.currentScale) },
    controller: { resetCountdownTimer: vi.fn() },
    stageStyleManager: { currentStyle: { Background: Color.White, StageObjectBorder: Color.Black } },
    syncAssociationManager: { syncFrom: vi.fn() },
    textNodeRenderer: { renderTextNode: vi.fn() },
    keyboardOnlyTreeEngine: { onDeepGenerateNode: vi.fn() },
    inputElement: null as unknown as InputElement,
  };
  project.inputElement = new InputElement(project as unknown as Project);
  const node = new TextNode(project as unknown as Project, {
    text,
    collisionBox: new CollisionBox([new Rectangle(new Vector(100, 50), new Vector(0, 0))]),
  });
  node.isEditing = true;
  const onChange = vi.fn((editor: TextNodeEditor) => node.rename(editor.value));
  const onFinish = vi.fn();
  const editor = openTextNodeEditor(project as unknown as Project, node, { selectAll, onChange, onFinish });
  close.push(() => {
    editor.finish();
    canvas.remove();
  });
  const host = document.getElementById("pg-text-editor")!;
  const view = EditorView.findFromDOM(host)!;
  /** 光标放到第几个字后面；给两个数就是选中这一段 */
  const select = (anchor: number, head = anchor) => view.dispatch({ selection: { anchor, head } });
  const type = (inserted: string) => {
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: inserted },
      selection: { anchor: from + inserted.length },
      userEvent: "input.type",
    });
  };
  const press = (key: string, more: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true, ...more });
    view.contentDOM.dispatchEvent(event);
    return event;
  };
  const lines = () => [...host.querySelectorAll(".cm-line")];
  return { project, node, editor, host, view, onChange, onFinish, select, type, press, lines };
}

describe("在框上直接改字", () => {
  it("行首打「# 」当场变成标题，符号留在原处，加粗也看得见", () => {
    const { type, press, lines } = open("");
    type("# 方法");
    press("Enter");
    type("先**切碎**");
    const [title, body] = lines();
    expect(title.classList).toContain("pg-md-h1");
    expect(title.textContent).toBe("# 方法");
    expect(title.querySelector(".pg-md-mark")!.textContent).toBe("# ");
    expect(body.className).not.toContain("pg-md-h");
    expect(body.querySelector(".pg-md-strong")!.textContent).toBe("切碎");
  });

  it("压在框上，位置、大小、字号跟着框和画布的缩放走", async () => {
    const { host, node, project } = open("方法", { scale: 0.5 });
    const place = () => [host.style.left, host.style.top, host.style.minWidth, host.style.fontSize].map(parseFloat);
    expect(place()).toEqual([50, 25, node.rectangle.width / 2, 16]);
    expect(host.style.getPropertyValue("--pg-box-padding")).toBe("7.00px 7.00px");
    project.camera.currentScale = 1;
    await vi.waitFor(() => expect(place()).toEqual([100, 50, node.rectangle.width, 32]));
  });

  it("选区随整段文字上下居中，拉高后增行或缩放仍平分留白", async () => {
    const { host, lines, node, project, type } = open("第一行\n第二行", { selectAll: true });
    const padding = () => host.style.getPropertyValue("--pg-box-padding");
    expect(["", "auto", "0px"]).toContain(getComputedStyle(lines()[0]).top);
    expect(padding()).toBe("14.00px 14.00px");
    node.resizeTo(new Vector(node.rectangle.width, 200), { x: 0, y: 1 });
    await vi.waitFor(() => expect(padding()).toBe("52.00px 14.00px"));
    type("第一行\n第二行\n第三行");
    await vi.waitFor(() => expect(padding()).toBe("28.00px 14.00px"));
    project.camera.currentScale = 0.5;
    await vi.waitFor(() => expect(padding()).toBe("14.00px 7.00px"));
    type("\n第四行");
    await vi.waitFor(() => expect(padding()).toBe("7.00px 7.00px"));
  });

  it("回车换行；列表里接着写下一条，空着的一条再按一下就回到正文", () => {
    const { editor, type, press } = open("正文");
    expect(press("Enter").defaultPrevented).toBe(true);
    type("1. 切碎");
    press("Enter");
    expect(editor.value).toBe("正文\n1. 切碎\n2. ");
    press("Enter");
    expect(editor.value).toBe("正文\n1. 切碎\n");
    press("Enter");
    expect(editor.value).toBe("正文\n1. 切碎\n\n");
  });

  it("光标在列表符号前面时，回车只是换行", () => {
    const { editor, select, press } = open("- 切碎");
    select(0);
    press("Enter");
    expect(editor.value).toBe("\n- 切碎");
  });

  it("输入法选字时按回车，既不换行也不结束；字上屏以后回车才换行", async () => {
    const { editor, view, lines, press, onFinish } = open("正文");
    const compose = (type: string) => view.contentDOM.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
    compose("compositionstart");
    // 输入法直接改网页里的字，编辑器随后读回来
    const typed = lines()[0].firstChild as Text;
    typed.data = "正文fa";
    getSelection()!.collapse(typed, 4);
    compose("compositionupdate");
    await vi.waitFor(() => expect(editor.value).toBe("正文fa"));
    press("Enter");
    press("Enter", { ctrlKey: true });
    press("Escape");
    expect(editor.value).toBe("正文fa");
    expect(onFinish).not.toHaveBeenCalled();
    compose("compositionend");
    // jsdom 自称是苹果的浏览器：Mac 上选字的那一下回车在上屏以后才到，也不能算换行
    press("Enter");
    expect(editor.value).toBe("正文fa");
    press("Enter");
    expect(editor.value).toBe("正文fa\n");
  });

  it.each([
    ["Escape", {}],
    ["Enter", { ctrlKey: true }],
  ])("按 %s 写完，只通知一次，编辑层拆掉", (key, more) => {
    const { node, host, type, press, editor, onFinish } = open("正文");
    type("后面");
    expect(textNodeEditorOf(node)).toBe(editor);
    press(key, more);
    editor.finish();
    expect(onFinish).toHaveBeenCalledExactlyOnceWith("正文后面");
    expect(host.isConnected).toBe(false);
    expect(textNodeEditorOf(node)).toBeUndefined();
  });

  it("点别处就写完；切到别的窗口不算，回来接着写", () => {
    const { view, onFinish } = open("正文");
    const focus = vi.spyOn(view, "focus");
    vi.mocked(document.hasFocus).mockReturnValue(false);
    view.contentDOM.dispatchEvent(new FocusEvent("blur"));
    expect(onFinish).not.toHaveBeenCalled();
    window.dispatchEvent(new FocusEvent("focus"));
    expect(focus).toHaveBeenCalledOnce();
    vi.mocked(document.hasFocus).mockReturnValue(true);
    view.contentDOM.dispatchEvent(new FocusEvent("blur"));
    expect(onFinish).toHaveBeenCalledExactlyOnceWith("正文");
  });

  it("白板被切走时写完，字不丢", async () => {
    const { project, type, onFinish } = open("正文");
    type("后面");
    project.canvas.element.remove();
    await vi.waitFor(() => expect(onFinish).toHaveBeenCalledExactlyOnceWith("正文后面"));
  });

  it("撤销先退回打的字，没有可退的了再按就写完", () => {
    const { editor, type, press, onFinish } = open("正文");
    type("后面");
    press("z", { ctrlKey: true, code: "KeyZ" });
    expect(editor.value).toBe("正文");
    expect(onFinish).not.toHaveBeenCalled();
    press("z", { ctrlKey: true, code: "KeyZ" });
    expect(onFinish).toHaveBeenCalledExactlyOnceWith("正文");
  });

  it("Tab 不跳到别的按钮；开了「Tab 新建」时，光标后面的字挪进新框", () => {
    const kept = open("一二三四");
    expect(kept.press("Tab").defaultPrevented).toBe(true);
    expect(kept.onFinish).not.toHaveBeenCalled();
    kept.editor.finish();

    Settings.enableTabGenerateNodeInInput = true;
    const { project, select, press, onFinish } = open("一二三四");
    select(2);
    press("Tab");
    expect(onFinish).toHaveBeenCalledExactlyOnceWith("一二");
    expect(project.keyboardOnlyTreeEngine.onDeepGenerateNode).toHaveBeenCalledExactlyOnceWith("三四", false);
  });

  it("滚轮只有开了设置才会结束编辑", async () => {
    const off = open("正文");
    await new Promise((resolve) => setTimeout(resolve, 30));
    document.body.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    expect(off.onFinish).not.toHaveBeenCalled();
    off.editor.finish();

    Settings.textNodeExitEditModeOnWheel = true;
    const on = open("正文");
    await new Promise((resolve) => setTimeout(resolve, 30));
    document.body.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    expect(on.onFinish).toHaveBeenCalledOnce();
  });

  it("工具条改光标所在的几行，光标留在原来的字旁边", () => {
    const { editor, select, onChange } = open("方法\n切碎\n再拼");
    select(4);
    expect(editor.lines).toEqual(["切碎"]);
    editor.changeLines((lines) => lines.map((line) => `## ${line}`));
    expect(editor.value).toBe("方法\n## 切碎\n再拼");
    expect(editor.selectionEnd).toBe(4 + 3);
    expect(onChange).toHaveBeenLastCalledWith(editor, true);

    // 选到下一行的行首为止，那一行不算
    select(0, editor.value.indexOf("再拼"));
    expect(editor.lines).toEqual(["方法", "## 切碎"]);
  });

  it("程序换掉全文也通知一声，但不算用户在打字", () => {
    const { editor, onChange, node } = open("#AND", { selectAll: true });
    expect([editor.selectionStart, editor.selectionEnd]).toEqual([0, 4]);
    editor.value = "#AND#";
    expect(onChange).toHaveBeenLastCalledWith(editor, false);
    expect(node.text).toBe("#AND#");
    expect(editor.selectionStart).toBe(5);
  });
});
