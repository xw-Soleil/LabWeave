import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import type { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { resolveFontFamily } from "@/utils/font";
import { history, redo, standardKeymap, undo, undoDepth } from "@codemirror/commands";
import { EditorState, Prec, type Range } from "@codemirror/state";
import { Decoration, EditorView, keymap } from "@codemirror/view";
import { Vector } from "@graphif/data-structures";
import i18next from "i18next";
import { continueList, HEADING_LINE_HEIGHT, HEADINGS, readLineMarks, type HeadingLevel } from "./RichTextLayout";
import { textColorOf } from "./RichTextRenderer";
import { getNameEdges, getViewInsets } from "./ViewInsets";

/*
 * 在画布上原位改文字框。压在框上面的是一层透明的 CodeMirror，只管字和光标，底色和边线还是画布画的。
 * 标题边打边变大，#、** 这些符号用浅色留在原处；哪里是标题、哪里加粗和画布用同一套规则（RichTextLayout）。
 */

export interface TextNodeEditor {
  /** 现在的全文。从外面换掉它也会通知 onChange，但不算用户在打字 */
  value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  /** 光标所在的行；选了一段时是选中的那几行 */
  readonly lines: string[];
  /** 改这几行，光标留在原来的字旁边 */
  changeLines(change: (lines: string[]) => string[]): void;
  finish(value?: string): void;
}

const editors = new WeakMap<TextNode, TextNodeEditor>();

/** 这个框正在改的话，返回它的编辑层 */
export function textNodeEditorOf(node: TextNode): TextNodeEditor | undefined {
  return editors.get(node);
}

const mark = Decoration.mark({ class: "pg-md-mark" });
const strong = Decoration.mark({ class: "pg-md-strong" });
const headingLines = {
  1: Decoration.line({ class: "pg-md-h1" }),
  2: Decoration.line({ class: "pg-md-h2" }),
  3: Decoration.line({ class: "pg-md-h3" }),
};

const markdownLook = EditorView.decorations.compute(["doc"], ({ doc }) => {
  const found: Range<Decoration>[] = [];
  for (let number = 1; number <= doc.lines; number++) {
    const { from, text } = doc.line(number);
    const { heading, prefix, bold } = readLineMarks(text, true);
    if (heading) found.push(headingLines[heading].range(from));
    if (prefix) found.push(mark.range(from, from + prefix));
    for (const range of bold) {
      const start = from + range.from;
      const end = from + range.to;
      found.push(mark.range(start, start + 2), strong.range(start + 2, end - 2), mark.range(end - 2, end));
    }
  }
  return Decoration.set(found, true);
});

const headingLook = (level: HeadingLevel) => {
  const { size, before } = HEADINGS[level];
  return { fontSize: `${size}em`, paddingTop: `${before / size}em` };
};

const theme = EditorView.theme({
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "inherit", overflow: "visible" },
  ".cm-content": {
    boxSizing: "border-box",
    padding: "var(--pg-box-padding)",
    minHeight: "var(--pg-box-height)",
    caretColor: "currentColor",
  },
  // 折行处的空格挂在行尾，不占宽度，和画布一样
  ".cm-lineWrapping": { whiteSpace: "pre-wrap" },
  ".cm-line": { padding: "0", position: "relative", top: "calc(-1em * var(--pg-text-drop))" },
  ".pg-md-h1, .pg-md-h2, .pg-md-h3": {
    fontFamily: "var(--pg-bold-font)",
    fontWeight: "bold",
    lineHeight: String(HEADING_LINE_HEIGHT),
  },
  ".pg-md-h1": headingLook(1),
  ".pg-md-h2": headingLook(2),
  ".pg-md-h3": headingLook(3),
  ".cm-line:first-child": { paddingTop: "0" },
  ".pg-md-strong": { fontFamily: "var(--pg-bold-font)", fontWeight: "bold" },
  ".pg-md-mark": { fontFamily: "var(--pg-plain-font)", fontWeight: "var(--pg-plain-weight)", opacity: "0.55" },
});

/** 网页把字体的上下留白居中，画布把字身居中，同一行字在网页上低一点。这是低了几个 em，编辑层要抬回来 */
function textDropOf(fontFamily: string) {
  const measuring = document.createElement("canvas").getContext("2d");
  if (!measuring) return 0;
  measuring.font = `100px ${fontFamily}`;
  measuring.textBaseline = "middle";
  const { fontBoundingBoxAscent, fontBoundingBoxDescent } = measuring.measureText("");
  return (fontBoundingBoxAscent - fontBoundingBoxDescent) / 200;
}

/** 换行。列表里接着写下一条；空着的一条再按一下，去掉符号回到正文 */
function breakLine(view: EditorView) {
  const { from, to, empty } = view.state.selection.main;
  const line = view.state.doc.lineAt(from);
  const next = continueList(line.text);
  const isAfterMark = next !== null && from - line.from >= readLineMarks(line.text, true).prefix;
  if (next === "" && empty && isAfterMark) {
    view.dispatch({ changes: { from: line.from, to: line.to }, userEvent: "delete" });
    return;
  }
  const insert = `\n${isAfterMark ? next : ""}`;
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    userEvent: "input",
  });
}

export function openTextNodeEditor(
  project: Project,
  node: TextNode,
  {
    selectAll,
    at,
    onChange,
    onFinish,
  }: {
    selectAll: boolean;
    /** 光标放在哪里（世界坐标）；不传就放在末尾 */
    at?: Vector;
    /** isTyping 为 false 时是程序换的字，不是用户打的 */
    onChange: (editor: TextNodeEditor, isTyping: boolean) => void;
    onFinish: (text: string) => void;
  },
): TextNodeEditor {
  const host = document.createElement("div");
  host.id = "pg-text-editor";
  // 盖在画布上面，压在工具条、侧栏和各种窗口下面
  Object.assign(host.style, { position: "fixed", zIndex: "5", lineHeight: "1.5" });
  const listeners = new AbortController();
  let isFinished = false;
  let isReplacing = false;

  const editor: TextNodeEditor = {
    get value() {
      return view.state.doc.toString();
    },
    set value(text) {
      isReplacing = true;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        selection: { anchor: text.length },
      });
      isReplacing = false;
    },
    get selectionStart() {
      return view.state.selection.main.from;
    },
    get selectionEnd() {
      return view.state.selection.main.to;
    },
    get lines() {
      return selectedLines().map(({ text }) => text);
    },
    changeLines(change) {
      const lines = selectedLines();
      const next = change(lines.map(({ text }) => text));
      const changes = view.state.changes(
        lines.flatMap(({ from, to, text }, index) => {
          // 只换行首那几个字，后面的字和光标都不动
          let kept = 0;
          while (kept < Math.min(text.length, next[index].length) && text.at(-1 - kept) === next[index].at(-1 - kept)) {
            kept++;
          }
          return { from, to: to - kept, insert: next[index].slice(0, next[index].length - kept) };
        }),
      );
      const { anchor, head } = view.state.selection.main;
      view.dispatch({
        changes,
        selection: { anchor: changes.mapPos(anchor, 1), head: changes.mapPos(head, 1) },
        userEvent: "input",
      });
      view.focus();
    },
    finish(text = view.state.doc.toString()) {
      if (isFinished) return;
      isFinished = true;
      listeners.abort();
      editors.delete(node);
      view.destroy();
      host.remove();
      onFinish(text);
    },
  };

  const undoOrFinish = () => {
    // 没有可以撤销的了，再按就是想退出
    if (undoDepth(view.state) > 0) undo(view);
    else editor.finish();
    return true;
  };

  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: node.text,
      extensions: [
        Prec.highest(
          EditorView.domEventHandlers({
            keydown: (event) =>
              project.inputElement.handleTypingKey(event, {
                value: editor.value,
                selectionEnd: editor.selectionEnd,
                breakLine: () => breakLine(view),
                finish: editor.finish,
              }),
            blur: () => {
              if (document.hasFocus()) {
                editor.finish();
                return;
              }
              // 切到别的窗口不算改完，回来接着写
              window.addEventListener("focus", () => view.focus(), { once: true, signal: listeners.signal });
            },
          }),
        ),
        history(),
        keymap.of([
          { key: "Mod-z", run: undoOrFinish, preventDefault: true },
          { key: "Mod-y", run: redo, preventDefault: true },
          { key: "Mod-Shift-z", run: redo, preventDefault: true },
          ...standardKeymap,
        ]),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          "aria-label": i18next.t("textNodeEditor.label", { ns: "research" }),
        }),
        markdownLook,
        theme,
        // CodeMirror 默认只把错误写进控制台，用户看不到
        EditorView.exceptionSink.of((error) => window.dispatchEvent(new ErrorEvent("error", { error }))),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            project.controller.resetCountdownTimer();
            onChange(editor, !isReplacing);
            place();
          }
          const isByMouse = update.transactions.some((transaction) => transaction.isUserEvent("select.pointer"));
          if (editors.has(node) && (update.docChanged || (update.selectionSet && !isByMouse))) keepCaretInSight();
        }),
      ],
    }),
  });

  const selectedLines = () => {
    const { doc, selection } = view.state;
    const { from, to } = selection.main;
    const first = doc.lineAt(from).number;
    let last = doc.lineAt(to).number;
    // 选到下一行的行首为止，那一行不算
    if (last > first && doc.line(last).from === to) last--;
    return Array.from({ length: last - first + 1 }, (_, index) => doc.line(first + index));
  };

  const fontFamily = resolveFontFamily(node.fontFamily, node.fontWeight);
  const textDrop = String(textDropOf(fontFamily));
  let placed = "";
  /** 跟着框走：位置、大小、字号、颜色都从框上取 */
  const place = () => {
    const unit = project.camera.currentScale * project.canvas.viewToClientScale().x;
    const { x, y } = project.canvas.viewToClient(project.renderer.transformWorld2View(node.rectangle.location));
    const px = (length: number) => `${length.toFixed(2)}px`;
    const width = px(node.rectangle.size.x * unit);
    const isManual = node.sizeAdjust === "manual";
    const padding = node.getPadding();
    const style = {
      left: px(x),
      top: px(y),
      width: isManual ? width : "max-content",
      minWidth: width,
      // 网页量的字宽可能比画布多一点点，留两个像素，不然刚好放得下的一行会折下去
      maxWidth: isManual ? "none" : px((node.wrapWidth + padding.x * 2) * unit + 2),
      fontSize: px(node.getFontSize() * unit),
      fontWeight: node.fontWeight || "normal",
      fontFamily,
      textAlign: node.textAlign,
      color: textColorOf(project, node).toHexStringWithoutAlpha(),
    };
    const variables = {
      "--pg-box-padding": `${px(padding.y * unit)} ${px(padding.x * unit)}`,
      "--pg-box-height": px(node.rectangle.size.y * unit),
      "--pg-text-drop": textDrop,
      "--pg-plain-font": fontFamily,
      "--pg-plain-weight": style.fontWeight,
      "--pg-bold-font": resolveFontFamily(node.fontFamily, node.getFontWeight(true)),
    };
    const next = JSON.stringify([style, variables]);
    if (next === placed) return;
    placed = next;
    Object.assign(host.style, style);
    for (const [name, value] of Object.entries(variables)) host.style.setProperty(name, value);
    view.requestMeasure();
  };

  /** 光标打到画面外面了，画布跟着挪 */
  const keepCaretInSight = () =>
    view.requestMeasure({
      key: keepCaretInSight,
      read: () => view.coordsAtPos(view.state.selection.main.head),
      write: (caret) => {
        if (!caret || isFinished) return;
        const canvas = project.canvas.element.getBoundingClientRect();
        const scale = project.canvas.viewToClientScale();
        const insets = getViewInsets(project);
        const beyond = (start: number, end: number, low: number, high: number) =>
          start < low ? start - low : Math.max(0, end - high);
        const delta = new Vector(
          beyond(
            caret.left,
            caret.right,
            canvas.left + insets.left * scale.x + 24,
            canvas.right - insets.right * scale.x - 24,
          ),
          beyond(
            caret.top,
            caret.bottom,
            canvas.top + (getNameEdges(project)?.top ?? 0) * scale.y + 24,
            canvas.bottom - 80,
          ),
        );
        if (delta.x === 0 && delta.y === 0) return;
        project.camera.panByViewDelta(new Vector(delta.x / scale.x, delta.y / scale.y));
        place();
      },
    });

  host.addEventListener("keydown", (event) => event.stopPropagation());
  // 右键拖到空白处连线会新建框并打开这里，松开右键时不能弹出系统菜单
  host.addEventListener("contextmenu", (event) => event.preventDefault());
  // 触控板的惯性滚动可能还没停，晚一点再听
  setTimeout(() => {
    if (!Settings.textNodeExitEditModeOnWheel) return;
    document.body.addEventListener("wheel", () => editor.finish(), { signal: listeners.signal });
  }, 20);

  place();
  document.body.append(host);
  const end = view.state.doc.length;
  const clicked = at && view.posAtCoords(project.canvas.viewToClient(project.renderer.transformWorld2View(at)), false);
  view.dispatch({ selection: selectAll ? { anchor: 0, head: end } : { anchor: clicked ?? end } });
  view.focus();
  editors.set(node, editor);
  if (!selectAll) keepCaretInSight();

  const follow = () => {
    if (isFinished) return;
    // 白板被切走了
    if (!project.canvas.element.isConnected) {
      editor.finish();
      return;
    }
    place();
    requestAnimationFrame(follow);
  };
  requestAnimationFrame(follow);
  return editor;
}
