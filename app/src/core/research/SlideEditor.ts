import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader, ZipWriter } from "@zip.js/zip.js";
import type { DeckShape, DeckSlide, DeckText, SlideDeck } from "./SlideDeck";

export type EditableShape = Extract<DeckShape, { kind: "box" | "picture" }> & { editId: string };
export const canEditShape = (shape: DeckShape | undefined): shape is EditableShape =>
  !!shape && (shape.kind === "picture" || (shape.kind === "box" && !!shape.text)) && !!shape.editId;

export const boxText = (text: DeckText) =>
  text.paragraphs
    .map((p) => p.runs.map((r) => r.text).join(""))
    .join("\n")
    .replaceAll("\u200b", "");

/** 普通文本按段落调整。只重写改变的段落，其余富文本保留原来的 run。 */
export function changeBoxText(text: DeckText, value: string): DeckText {
  return {
    ...text,
    paragraphs: value.split("\n").map((line, i) => {
      const p = text.paragraphs[Math.min(i, text.paragraphs.length - 1)];
      if (p.runs.map((r) => r.text).join("") === line) return p;
      return { ...p, runs: [{ ...p.runs[0], text: line }] };
    }),
  };
}

type Slides = DeckSlide[];
/** 每次操作只复制当前页。连续拖动和同一个输入框的一次输入各占一个撤销步骤。 */
export class SlideEditor {
  private undoStack: Slides[] = [];
  private redoStack: Slides[] = [];
  private mergeKey?: string;
  private saved: Slides;
  slides: Slides;
  externalChange = false;
  constructor(
    readonly original: SlideDeck,
    readonly bytes: Uint8Array,
    public modified: number,
  ) {
    this.slides = this.saved = original.slides;
  }
  get dirty() {
    return this.slides !== this.saved;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  markSaved(saved: Slides) {
    this.saved = saved;
    this.mergeKey = undefined;
  }
  endGesture() {
    this.mergeKey = undefined;
  }
  private replace(next: Slides, key?: string) {
    if (!key || key !== this.mergeKey) {
      this.undoStack.push(this.slides);
      if (this.undoStack.length > 80) this.undoStack.shift();
    }
    this.mergeKey = key;
    this.redoStack = [];
    this.slides = next;
  }
  edit(page: number, change: Partial<Pick<DeckSlide, "shapes" | "notes">>, key?: string) {
    this.replace(
      this.slides.map((s, i) => (i === page ? { ...s, ...change } : s)),
      key && page + "-" + key,
    );
  }
  shape(page: number, index: number, value: EditableShape, key?: string) {
    const shapes = this.slides[page].shapes.slice();
    if (!canEditShape(shapes[index]) || shapes[index].editId !== value.editId) throw new Error("slidesUnreadable");
    shapes[index] = value;
    this.edit(page, { shapes }, key && index + "-" + key);
  }
  move(from: number, to: number) {
    if (from === to || !this.slides[from] || !this.slides[to]) return;
    const next = this.slides.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    // 只调整本应用生成且未被用户改写的页码。同步更新缩略图和输出文件。
    this.replace(
      next.map((slide, page) => {
        if (page < Math.min(from, to) || page > Math.max(from, to)) return slide;
        const oldIndex = this.slides.indexOf(slide);
        const shapes = slide.shapes.map((s) => {
          if (s.kind !== "box" || !s.pageNumber || !s.text || !s.editId || boxText(s.text) !== String(oldIndex + 1))
            return s;
          return { ...s, text: changeBoxText(s.text, String(page + 1)) };
        });
        return shapes.some((s, i) => s !== slide.shapes[i]) ? { ...slide, shapes } : slide;
      }),
    );
  }
  undo() {
    const before = this.undoStack.pop();
    if (before) {
      this.redoStack.push(this.slides);
      this.slides = before;
      this.endGesture();
    }
  }
  redo() {
    const next = this.redoStack.pop();
    if (next) {
      this.undoStack.push(this.slides);
      this.slides = next;
      this.endGesture();
    }
  }
}

const drawing = "http://schemas.openxmlformats.org/drawingml/2006/main";
const relationship = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const children = (el: Element, name: string) => Array.from(el.children).filter((s) => s.localName === name);
const requireOne = <T>(values: T[]) => {
  if (values.length !== 1) throw new Error("slidesUnreadable");
  return values[0];
};
const path = (el: Element, ...keys: string[]): Element =>
  keys.reduce((node, key) => requireOne(children(node, key)), el);
const create = (el: Element, name: string) => el.ownerDocument.createElementNS(drawing, "a:" + name);
const properties = (el: Element, key: string) => {
  const existing = children(el, key)[0];
  if (existing) return existing;
  return el.insertBefore(create(el, key), el.firstChild);
};
const align = { left: "l", right: "r", center: "ctr", justify: "just" };

function writeText(body: Element, text: DeckText | string, previous?: DeckText) {
  // 预览中的字号已经乘过 PowerPoint 自动适应系数。写回时恢复设计字号。
  const raw =
    Number(children(body, "bodyPr")[0]?.getElementsByTagNameNS(drawing, "normAutofit")[0]?.getAttribute("fontScale")) /
    100000;
  const scale = Number.isFinite(raw) && raw > 0 ? raw : 1;
  const originals = children(body, "p");
  const notes = typeof text === "string";
  const paragraphs = notes ? text.split("\n") : text.paragraphs;
  const output = paragraphs.map((line, i) => {
    const template = originals[Math.min(i, originals.length - 1)];
    const p = template ? (template.cloneNode(true) as Element) : create(body, "p");
    if (typeof line !== "string" && previous?.paragraphs[i] === line) return p;
    if (typeof line !== "string") properties(p, "pPr").setAttribute("algn", align[line.align]);
    const runs = children(p, "r");
    for (const el of Array.from(p.children)) if (["r", "br", "fld"].includes(el.localName)) el.remove();
    const tail = children(p, "endParaRPr")[0] ?? null;
    const items = typeof line === "string" ? [line] : line.runs;
    items.forEach((run, j) => {
      if (typeof run !== "string" && run.text === "\n") {
        p.insertBefore(create(p, "br"), tail);
        return;
      }
      const src = runs[j] ?? runs[0];
      const r = src ? (src.cloneNode(true) as Element) : create(body, "r");
      const t = children(r, "t")[0] ?? r.appendChild(create(body, "t"));
      t.textContent = typeof run === "string" ? run : run.text;
      if (typeof run !== "string") {
        const props = properties(r, "rPr");
        props.setAttribute("sz", String(Math.round((run.size * 100) / scale)));
        props.setAttribute("b", run.bold ? "1" : "0");
      }
      p.insertBefore(r, tail);
    });
    return p;
  });
  for (const p of originals) p.remove();
  for (const p of output) body.appendChild(p);
}

function patchSlide(root: Element, before: DeckSlide, after: DeckSlide) {
  const tree = path(root, "cSld", "spTree");
  const objects = Array.from(tree.children).filter((el) => el.localName === "sp" || el.localName === "pic");
  after.shapes.forEach((shape, index) => {
    const original = before.shapes[index];
    if (original === shape) return;
    if (!canEditShape(shape) || !canEditShape(original) || shape.editId !== original.editId)
      throw new Error("slidesUnreadable");
    const tag = shape.kind === "box" ? "sp" : "pic";
    const node = requireOne(
      objects.filter(
        (el) =>
          el.localName === tag &&
          path(el, tag === "sp" ? "nvSpPr" : "nvPicPr", "cNvPr").getAttribute("id") === shape.editId,
      ),
    );
    const transform = path(node, "spPr", "xfrm");
    for (const [key, attr] of [
      ["x", "x"],
      ["y", "y"],
      ["w", "cx"],
      ["h", "cy"],
    ] as const) {
      if (shape[key] === original[key]) continue;
      if (!Number.isFinite(shape[key])) throw new Error("slidesUnreadable");
      path(transform, attr.length === 1 ? "off" : "ext").setAttribute(attr, String(Math.round(shape[key] * 9525)));
    }
    if (shape.kind === "box" && original.kind === "box" && shape.text && shape.text !== original.text)
      writeText(path(node, "txBody"), shape.text, original.text);
  });
}

/** 从打开时的原件另存。页面顺序只改引用，媒体、关系、母版及未改页面均按原字节保留。 */
export async function encodeSlideChanges(editor: SlideEditor, slides = editor.slides): Promise<Uint8Array> {
  const { original, bytes } = editor;
  const patches = new Map<string, (root: Element) => void>();
  function add(part: string | undefined, fn: (root: Element) => void) {
    if (!part || patches.has(part)) throw new Error("slidesUnreadable");
    patches.set(part, fn);
  }
  for (const slide of slides) {
    const before = requireOne(original.slides.filter((s) => s.part === slide.part));
    if (slide.shapes !== before.shapes) add(slide.part, (root) => patchSlide(root, before, slide));
    if (slide.notes !== before.notes)
      add(slide.notesPart, (root) => {
        const shape = requireOne(
          children(path(root, "cSld", "spTree"), "sp").filter(
            (el) => children(path(el, "nvSpPr", "nvPr"), "ph")[0]?.getAttribute("type") === "body",
          ),
        );
        writeText(path(shape, "txBody"), slide.notes);
      });
  }
  if (slides.some((s, i) => s.part !== original.slides[i].part)) {
    add(original.main, (root) => {
      const list = path(root, "sldIdLst");
      const ids = children(list, "sldId");
      if (ids.length !== slides.length) throw new Error("slidesUnreadable");
      for (const slide of slides)
        list.appendChild(requireOne(ids.filter((el) => el.getAttributeNS(relationship, "id") === slide.relationId)));
    });
  }
  if (!patches.size) return bytes;
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  const out = new ZipWriter(new Uint8ArrayWriter(), { dataDescriptor: false });
  try {
    const entries = await reader.getEntries();
    if (
      entries.length > 20000 ||
      entries.reduce((n, e) => n + e.uncompressedSize, 0) > 512 * 1024 * 1024 ||
      entries.some((e) => e.filename.toLowerCase().startsWith("_xmlsignatures/"))
    )
      throw new Error("slidesUnreadable");
    for (const entry of entries) {
      if (entry.directory) continue;
      let data = await entry.getData!(new Uint8ArrayWriter());
      const change = patches.get(entry.filename);
      if (change) {
        const doc = new DOMParser().parseFromString(new TextDecoder().decode(data), "application/xml");
        if (doc.getElementsByTagName("parsererror").length || doc.doctype) throw new Error("slidesUnreadable");
        change(doc.documentElement);
        data = new TextEncoder().encode(new XMLSerializer().serializeToString(doc));
        patches.delete(entry.filename);
      }
      await out.add(entry.filename, new Uint8ArrayReader(data), { level: 0 });
    }
    if (patches.size) throw new Error("slidesUnreadable");
    return await out.close();
  } finally {
    await reader.close();
  }
}
