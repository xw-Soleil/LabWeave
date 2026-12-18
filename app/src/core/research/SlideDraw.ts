import { SLIDE_PALETTES } from "./ReportGuide";
import type { ReportDocument, ReportEvidence, ReportImage, ReportSlide } from "./ResearchReportExport";

/*
 * 组会 PPT 每一页怎么画：封面、目录、正文（章节标题、横线、一两句导语、一大块图示、页码）、结尾。
 * 版式、字号、颜色都在这里定死，AI 只填内容。图示区除了放图，还能照稿子画简图：
 * 流程、分支、层次、闭环、对比表、数字、要点。页面上的字都不小于 16 号。
 * 这里只出每页的形状（DrawingML），拼成 .pptx 文件在 ResearchReportExport.ts。
 */

/** 一段字在版面上占多宽：汉字算 1，英文字母、数字和半角符号算半个多一点 */
export function slideTextWidth(text: string): number {
  let width = 0;
  for (const character of Array.from(text)) width += character.codePointAt(0)! <= 255 ? 0.55 : 1;
  return width;
}

/** 截到 max 宽以内，截了的末尾加「…」 */
export function clipSlideText(text: string, max: number): string {
  if (slideTextWidth(text) <= max) return text;
  let result = "";
  for (const character of Array.from(text)) {
    if (slideTextWidth(result + character) > max - 1) break;
    result += character;
  }
  return `${result}…`;
}

const limit = (text: string, length: number) =>
  Array.from(text).length > length
    ? Array.from(text)
        .slice(0, length - 1)
        .join("") + "…"
    : text;

export const xml = (text: string) =>
  Array.from(text)
    .filter((character) => character.charCodeAt(0) >= 32 || "\t\n\r".includes(character))
    .join("")
    .replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
const emu = (inches: number) => Math.round(inches * 914400);

export const SLIDE_FONT = "Microsoft YaHei";
/** 标题和要紧的字 */
export const SLIDE_TEXT = "1F2933";
/** 说明性的字 */
const BODY = "3D4852";
/** 页码、图注 */
export const SLIDE_MUTED = "66727F";
/** 细线、表格的格线 */
const LINE = "D5DBE1";
export const SLIDE_WHITE = "FFFFFF";

/** 页面 13.333 × 7.5 英寸，左右各留 0.6 */
const PAGE = { w: 13.333, h: 7.5 };
const MARGIN = 0.6;
const WIDTH = PAGE.w - MARGIN * 2;
const TITLE_MARK = { x: MARGIN, y: 0.55, w: 0.22, h: 0.22 };
const TITLE_BOX = { x: MARGIN + 0.38, y: 0.35, w: 9.4, h: 0.62 };
const RULE = { x: MARGIN, y: 1.08, w: WIDTH };
const LEAD_BOX = { x: MARGIN, y: 1.26, w: WIDTH, h: 1.02 };
const VISUAL_AREA = { x: MARGIN, y: 2.46, w: WIDTH, h: 4.28 };
const PAGE_BOX = { x: PAGE.w - MARGIN - 1.4, y: 6.92, w: 1.4, h: 0.4 };

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Run {
  text: string;
  size: number;
  color: string;
  bold?: boolean;
  /** 字距，百分之一磅 */
  spacing?: number;
}

interface Paragraph {
  runs: Run[];
  align?: "l" | "ctr" | "r";
  /** 项目符号的颜色；不给就没有符号 */
  bullet?: string;
  /** 段后空多少磅 */
  after?: number;
}

type Fill = string | { color: string; alpha: number };

const fillXml = (fill: Fill | undefined) => {
  if (!fill) return "<a:noFill/>";
  if (typeof fill === "string") return `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>`;
  return `<a:solidFill><a:srgbClr val="${fill.color}"><a:alpha val="${Math.round(fill.alpha * 1000)}"/></a:srgbClr></a:solidFill>`;
};

const runXml = ({ text, size, color, bold, spacing }: Run) =>
  `<a:r><a:rPr lang="zh-CN" altLang="en-US" sz="${size * 100}" b="${bold ? 1 : 0}"${spacing ? ` spc="${spacing}"` : ""} dirty="0"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="${SLIDE_FONT}"/><a:ea typeface="${SLIDE_FONT}"/></a:rPr><a:t>${xml(text)}</a:t></a:r>`;

function paragraphXml({ runs, align, bullet, after }: Paragraph) {
  const attributes = [align && `algn="${align}"`, bullet && 'marL="285750" indent="-285750"'].filter(Boolean);
  const spacing = after ? `<a:spcAft><a:spcPts val="${after * 100}"/></a:spcAft>` : "";
  const mark = bullet
    ? `<a:buClr><a:srgbClr val="${bullet}"/></a:buClr><a:buSzPct val="70000"/><a:buFont typeface="Wingdings" pitchFamily="2" charset="2"/><a:buChar char="n"/>`
    : "<a:buNone/>";
  return `<a:p><a:pPr${attributes.length ? ` ${attributes.join(" ")}` : ""}>${spacing}${mark}</a:pPr>${runs.map(runXml).join("")}</a:p>`;
}

const xfrm = ({ x, y, w, h }: Box, flip = "") =>
  `<a:xfrm${flip}><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>`;

function shapeXml(
  id: number,
  name: string,
  box: Box,
  options: {
    geometry?: "rect" | "roundRect" | "ellipse";
    fill?: Fill;
    /** 描边：颜色和磅数 */
    line?: { color: string; width: number };
    text?: Paragraph[];
    anchor?: "t" | "ctr" | "b";
    /** 左右留白（英寸） */
    inset?: number;
    /** 上下留白（英寸） */
    pad?: number;
  },
) {
  const geometry = options.geometry ?? "rect";
  // 圆角按短边的比例算：框子高矮不同，圆角看起来也差不多大
  const adjust =
    geometry === "roundRect"
      ? `<a:gd name="adj" fmla="val ${Math.round((0.09 / Math.min(box.w, box.h)) * 100000)}"/>`
      : "";
  const inset = emu(options.inset ?? 0.1);
  const pad = emu(options.pad ?? 0.05);
  const body = options.text
    ? `<p:txBody><a:bodyPr wrap="square" lIns="${inset}" tIns="${pad}" rIns="${inset}" bIns="${pad}" anchor="${options.anchor ?? "t"}" rtlCol="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${options.text.map(paragraphXml).join("")}</p:txBody>`
    : "";
  const textBox = options.text && !options.fill && !options.line ? ' txBox="1"' : "";
  const line = options.line
    ? `<a:ln w="${Math.round(options.line.width * 12700)}"><a:solidFill><a:srgbClr val="${options.line.color}"/></a:solidFill></a:ln>`
    : "<a:ln><a:noFill/></a:ln>";
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xml(name)}"/><p:cNvSpPr${textBox}/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(box)}<a:prstGeom prst="${geometry}"><a:avLst>${adjust}</a:avLst></a:prstGeom>${fillXml(options.fill)}${line}</p:spPr>${body}</p:sp>`;
}

interface Point {
  x: number;
  y: number;
}

/** 一条直线，可以带箭头（指向 to） */
function lineXml(id: number, from: Point, to: Point, color: string, width: number, arrow = false) {
  const box = {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    w: Math.abs(to.x - from.x),
    h: Math.abs(to.y - from.y),
  };
  const flip = `${to.x < from.x ? ' flipH="1"' : ""}${to.y < from.y ? ' flipV="1"' : ""}`;
  const head = arrow ? '<a:tailEnd type="triangle" w="med" len="med"/>' : "";
  return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="${arrow ? "Arrow" : "Line"}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(box, flip)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="${Math.round(width * 12700)}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>${head}</a:ln></p:spPr></p:cxnSp>`;
}

const pictureXml = (id: number, name: string, description: string, rel: string, box: Box) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${xml(name)}" descr="${xml(description)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln w="9525"><a:solidFill><a:srgbClr val="${LINE}"/></a:solidFill></a:ln></p:spPr></p:pic>`;

/** 图按原比例放进格子，居中 */
function fitted(image: ReportImage, box: Box): Box {
  const scale = Math.min(box.w / image.width, box.h / image.height);
  const w = image.width * scale;
  const h = image.height * scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** 一行排开的几个格子，在 area 里居中；widest 是一格最宽多少，格子少时不拉满一整行 */
function columns(area: Box, count: number, gap: number, height = area.h, widest = area.w): Box[] {
  const w = Math.min(widest, (area.w - gap * (count - 1)) / count);
  const left = area.x + (area.w - (w * count + gap * (count - 1))) / 2;
  const y = area.y + (area.h - height) / 2;
  return Array.from({ length: count }, (_, index) => ({ x: left + index * (w + gap), y, w, h: height }));
}

const center = (box: Box): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** 从 from 的中心连到 to 的中心，两头各停在框子外面一点 */
function between(from: Box, to: Box, gap = 0.1): [Point, Point] {
  const a = center(from);
  const b = center(to);
  const leave = (box: Box, origin: Point, toward: Point): Point => {
    const dx = toward.x - origin.x;
    const dy = toward.y - origin.y;
    const scale = Math.min(
      dx === 0 ? Infinity : (box.w / 2 + gap) / Math.abs(dx),
      dy === 0 ? Infinity : (box.h / 2 + gap) / Math.abs(dy),
    );
    return { x: origin.x + dx * scale, y: origin.y + dy * scale };
  };
  return [leave(from, a, b), leave(to, b, a)];
}

export interface SlidePalette {
  accent: string;
  soft: string;
}

export interface SlidePage {
  shapes: string;
  images: ReportImage[];
  notes: string;
  /** 整页的底色；不给是白底 */
  background?: string;
}

/** 一页上的形状编号：1 留给整页那一组 */
function counter() {
  let next = 2;
  return () => next++;
}

const pageNumber = (id: number, number: number) =>
  shapeXml(id, "LabWeave Page number", PAGE_BOX, {
    inset: 0,
    text: [{ align: "r", runs: [{ text: String(number), size: 16, color: SLIDE_MUTED }] }],
  });

/** 右上角一排小格：目录里有几章就几格，这一页所在的那章是主色 */
function progress(next: () => number, chapters: readonly string[], current: string, palette: SlidePalette) {
  if (chapters.length < 2) return "";
  const w = 0.42;
  const gap = 0.08;
  const left = PAGE.w - MARGIN - (chapters.length * w + (chapters.length - 1) * gap);
  return chapters
    .map((chapter, index) =>
      shapeXml(
        next(),
        `Chapter mark ${index + 1}`,
        { x: left + index * (w + gap), y: 0.63, w, h: 0.07 },
        {
          fill: chapter === current ? palette.accent : LINE,
        },
      ),
    )
    .join("");
}

const header = (next: () => number, title: string, palette: SlidePalette) =>
  shapeXml(next(), "Title mark", TITLE_MARK, { fill: palette.accent }) +
  shapeXml(next(), "Title", TITLE_BOX, {
    inset: 0,
    anchor: "ctr",
    text: [{ runs: [{ text: title, size: 28, color: SLIDE_TEXT, bold: true }] }],
  }) +
  lineXml(next(), { x: RULE.x, y: RULE.y }, { x: RULE.x + RULE.w, y: RULE.y }, palette.accent, 2.25);

/** 封面和结尾页右下角的一片方块：和正文里的小方块是同一个记号 */
function corner(next: () => number) {
  const size = 1.02;
  const gap = 0.12;
  const alphas = [
    [0, 0, 5],
    [0, 7, 11],
    [5, 11, 18],
  ];
  let shapes = "";
  alphas.forEach((row, rowIndex) =>
    row.forEach((alpha, columnIndex) => {
      if (!alpha) return;
      shapes += shapeXml(
        next(),
        "Corner",
        {
          x: PAGE.w - 0.5 - (3 - columnIndex) * size - (2 - columnIndex) * gap,
          y: PAGE.h - 0.5 - (3 - rowIndex) * size - (2 - rowIndex) * gap,
          w: size,
          h: size,
        },
        { fill: { color: SLIDE_WHITE, alpha } },
      );
    }),
  );
  return shapes;
}

const day = (time: string) => time.slice(0, 10);
export const slideRange = ({ since, until }: ReportDocument["meta"]) =>
  since ? `${day(since)} ~ ${day(until)}` : `到 ${day(until)}`;

function coverPage(document: ReportDocument, palette: SlidePalette): SlidePage {
  const next = counter();
  const { meta, draft } = document;
  const left = 0.95;
  const shapes =
    corner(next) +
    shapeXml(next(), "Kind mark", { x: left, y: 1.12, w: 0.2, h: 0.2 }, { fill: SLIDE_WHITE }) +
    shapeXml(
      next(),
      "Kind",
      { x: left + 0.36, y: 0.98, w: 10, h: 0.48 },
      {
        inset: 0,
        anchor: "ctr",
        text: [{ runs: [{ text: limit(`${meta.type} · ${meta.project}`, 40), size: 20, color: palette.soft }] }],
      },
    ) +
    shapeXml(
      next(),
      "Title",
      { x: left, y: 2.1, w: 10.4, h: 2.35 },
      {
        inset: 0,
        anchor: "b",
        text: [{ runs: [{ text: draft.title, size: 44, color: SLIDE_WHITE, bold: true }] }],
      },
    ) +
    shapeXml(next(), "Title rule", { x: left, y: 4.72, w: 1.1, h: 0.07 }, { fill: SLIDE_WHITE }) +
    shapeXml(
      next(),
      "Range",
      { x: left, y: 5.0, w: 10.4, h: 0.5 },
      {
        inset: 0,
        text: [{ runs: [{ text: slideRange(meta), size: 20, color: palette.soft }] }],
      },
    );
  const conflicts = document.conflicts ?? [];
  const notes = [
    draft.summary,
    ...(conflicts.length
      ? ["", "讲之前先核对这几处对不上的地方：", ...conflicts.map((c) => `- ${c.text}（${c.sourceIds.join("、")}）`)]
      : []),
  ].join("\n");
  return { shapes, images: [], notes, background: palette.accent };
}

function outlinePage(chapters: readonly string[], palette: SlidePalette, number: number): SlidePage {
  const next = counter();
  const panel = 4.3;
  const row = 0.9;
  const left = panel + 0.95;
  const right = PAGE.w - MARGIN;
  const top = (PAGE.h - chapters.length * row) / 2;
  let shapes =
    shapeXml(next(), "Panel", { x: 0, y: 0, w: panel, h: PAGE.h }, { fill: palette.accent }) +
    shapeXml(
      next(),
      "Title",
      { x: 0.95, y: 2.85, w: panel - 1.2, h: 0.9 },
      {
        inset: 0,
        anchor: "b",
        text: [{ runs: [{ text: "目录", size: 40, color: SLIDE_WHITE, bold: true }] }],
      },
    ) +
    shapeXml(next(), "Title rule", { x: 0.95, y: 3.95, w: 0.9, h: 0.07 }, { fill: SLIDE_WHITE }) +
    shapeXml(
      next(),
      "Title note",
      { x: 0.95, y: 4.15, w: panel - 1.2, h: 0.45 },
      {
        inset: 0,
        text: [{ runs: [{ text: "CONTENTS", size: 16, color: palette.soft, spacing: 300 }] }],
      },
    );
  chapters.forEach((chapter, index) => {
    const y = top + index * row;
    shapes += shapeXml(
      next(),
      `Chapter number ${index + 1}`,
      { x: left, y, w: 1.05, h: row },
      {
        inset: 0,
        anchor: "ctr",
        text: [{ runs: [{ text: String(index + 1).padStart(2, "0"), size: 28, color: palette.accent, bold: true }] }],
      },
    );
    shapes += shapeXml(
      next(),
      `Chapter ${index + 1}`,
      { x: left + 1.05, y, w: right - left - 1.05, h: row },
      {
        inset: 0,
        anchor: "ctr",
        text: [{ runs: [{ text: chapter, size: 24, color: SLIDE_TEXT, bold: true }] }],
      },
    );
    if (index < chapters.length - 1) {
      shapes += lineXml(next(), { x: left, y: y + row }, { x: right, y: y + row }, LINE, 0.75);
    }
  });
  return { shapes: shapes + pageNumber(next(), number), images: [], notes: "" };
}

function closingPage(palette: SlidePalette): SlidePage {
  const next = counter();
  const left = 0.95;
  const shapes =
    corner(next) +
    shapeXml(
      next(),
      "Title",
      { x: left, y: 2.5, w: 10, h: 1.3 },
      {
        inset: 0,
        anchor: "b",
        text: [{ runs: [{ text: "谢谢", size: 54, color: SLIDE_WHITE, bold: true }] }],
      },
    ) +
    shapeXml(next(), "Title rule", { x: left, y: 4.05, w: 1.1, h: 0.07 }, { fill: SLIDE_WHITE }) +
    shapeXml(
      next(),
      "Subtitle",
      { x: left, y: 4.33, w: 10, h: 0.55 },
      {
        inset: 0,
        text: [{ runs: [{ text: "请各位老师、同学批评指正", size: 24, color: palette.soft }] }],
      },
    );
  return { shapes, images: [], notes: "", background: palette.accent };
}

/** 一行字最多占 width 英寸：挑一个放得下的字号，不小于 least */
function sizeFor(text: string, width: number, most: number, least: number): number {
  const fits = Math.floor((width * 72) / Math.max(1, slideTextWidth(text)));
  return Math.max(least, Math.min(most, fits));
}

/** size 号的字在 width 英寸宽的格子里排几行、占多高（英寸）。粗体和标点会宽一点，按宽一成算 */
function textHeight(text: string, size: number, width: number): number {
  const lines = Math.max(1, Math.ceil((slideTextWidth(text) * 1.1 * size) / 72 / width));
  return (lines * size * 1.2) / 72;
}

function visualXml(
  next: () => number,
  slide: ReportSlide,
  document: ReportDocument,
  palette: SlidePalette,
): { shapes: string; images: ReportImage[] } {
  const { visual } = slide;
  const area = VISUAL_AREA;
  const titled = (title: string, detail: string, size: number, color = SLIDE_TEXT): Paragraph[] => [
    { runs: [{ text: title, size, color, bold: true }], after: detail ? 5 : 0 },
    ...(detail ? [{ runs: [{ text: detail, size: 16, color: BODY }] }] : []),
  ];
  const centered = (paragraphs: Paragraph[]) =>
    paragraphs.map((paragraph) => ({ ...paragraph, align: "ctr" as const }));
  const arrow = (from: Point, to: Point) => lineXml(next(), from, to, palette.accent, 2, true);
  switch (visual.kind) {
    case "image": {
      const images = visual.imageIds
        .map((id) => document.images.find((image) => image.id === id))
        .filter((image): image is ReportImage => !!image);
      let shapes = "";
      columns(area, Math.max(1, images.length), 0.4).forEach((column, index) => {
        const image = images[index];
        if (!image) return;
        const caption = visual.captions[index];
        const room = caption ? { ...column, h: column.h - 0.52 } : column;
        shapes += pictureXml(
          next(),
          image.filename,
          caption || slide.chapter,
          `rIdImage${index + 1}`,
          fitted(image, room),
        );
        if (caption) {
          shapes += shapeXml(
            next(),
            "Caption",
            { x: column.x, y: column.y + column.h - 0.44, w: column.w, h: 0.44 },
            {
              text: [{ align: "ctr", runs: [{ text: caption, size: 16, color: SLIDE_MUTED }] }],
            },
          );
        }
      });
      return { shapes, images };
    }
    case "flow": {
      const gap = 0.62;
      const badge = 0.56;
      const boxes = columns({ ...area, y: area.y + badge / 4 }, visual.steps.length, gap, 2.5, 3.3);
      let shapes = "";
      boxes.forEach((box, index) => {
        const step = visual.steps[index];
        shapes += shapeXml(next(), "Step", box, {
          geometry: "roundRect",
          fill: palette.soft,
          anchor: "ctr",
          inset: 0.14,
          pad: 0.3,
          text: centered(titled(step.title, step.detail, 20)),
        });
        shapes += shapeXml(
          next(),
          "Step number",
          { x: box.x + (box.w - badge) / 2, y: box.y - badge / 2, w: badge, h: badge },
          {
            geometry: "ellipse",
            fill: palette.accent,
            anchor: "ctr",
            inset: 0,
            pad: 0,
            text: [{ align: "ctr", runs: [{ text: String(index + 1), size: 18, color: SLIDE_WHITE, bold: true }] }],
          },
        );
        const following = boxes[index + 1];
        if (following) {
          const y = box.y + box.h / 2;
          shapes += arrow({ x: box.x + box.w + 0.1, y }, { x: following.x - 0.1, y });
        }
      });
      return { shapes, images: [] };
    }
    case "tree": {
      const most = Math.max(...visual.branches.map((branch) => branch.items.length));
      const leafy = most > 0;
      const node = 0.82;
      const drop = 0.62;
      // 条目框照最多的那一支定高：一条一行
      const leaves = leafy ? 0.34 + most * 0.36 : 0;
      const tall = node * 2 + drop + (leafy ? 0.22 + leaves : 0);
      const top = area.y + (area.h - tall) / 2;
      const root = { x: area.x + (area.w - 3.6) / 2, y: top, w: 3.6, h: node };
      const branches = columns({ ...area, y: top + node + drop, h: node }, visual.branches.length, 0.36, node, 3.6);
      const bus = top + node + drop / 2;
      const middle = root.x + root.w / 2;
      let shapes = "";
      const wire = (from: Point, to: Point) => (shapes += lineXml(next(), from, to, palette.accent, 1.5));
      wire({ x: middle, y: root.y + root.h }, { x: middle, y: bus });
      wire({ x: center(branches[0]).x, y: bus }, { x: center(branches.at(-1)!).x, y: bus });
      shapes += shapeXml(next(), "Root", root, {
        geometry: "roundRect",
        fill: palette.accent,
        anchor: "ctr",
        text: [{ align: "ctr", runs: [{ text: visual.root, size: 20, color: SLIDE_WHITE, bold: true }] }],
      });
      branches.forEach((box, index) => {
        const branch = visual.branches[index];
        const x = center(box).x;
        wire({ x, y: bus }, { x, y: box.y });
        shapes += shapeXml(next(), "Branch", box, {
          geometry: "roundRect",
          fill: palette.soft,
          anchor: "ctr",
          text: [{ align: "ctr", runs: [{ text: branch.title, size: 20, color: palette.accent, bold: true }] }],
        });
        if (branch.items.length === 0) return;
        wire({ x, y: box.y + box.h }, { x, y: box.y + box.h + 0.22 });
        shapes += shapeXml(
          next(),
          "Leaves",
          { x: box.x, y: box.y + box.h + 0.22, w: box.w, h: leaves },
          {
            geometry: "roundRect",
            fill: SLIDE_WHITE,
            line: { color: LINE, width: 1 },
            inset: 0.18,
            pad: 0.14,
            text: branch.items.map((item) => ({
              bullet: palette.accent,
              after: 4,
              runs: [{ text: item, size: 16, color: BODY }],
            })),
          },
        );
      });
      return { shapes, images: [] };
    }
    case "layers": {
      const count = visual.layers.length;
      const gap = 0.16;
      const height = Math.min(1.05, (area.h - gap * (count - 1)) / count);
      const width = 10.8;
      const tag = 2.9;
      const left = area.x + (area.w - width) / 2;
      const top = area.y + (area.h - (height * count + gap * (count - 1))) / 2;
      let shapes = "";
      visual.layers.forEach((layer, index) => {
        const y = top + index * (height + gap);
        shapes += shapeXml(
          next(),
          "Layer body",
          { x: left, y, w: width, h: height },
          {
            geometry: "roundRect",
            fill: palette.soft,
          },
        );
        shapes += shapeXml(
          next(),
          "Layer",
          { x: left, y, w: tag, h: height },
          {
            geometry: "roundRect",
            fill: palette.accent,
            anchor: "ctr",
            text: [{ align: "ctr", runs: [{ text: layer.title, size: 20, color: SLIDE_WHITE, bold: true }] }],
          },
        );
        if (layer.detail) {
          shapes += shapeXml(
            next(),
            "Layer detail",
            { x: left + tag, y, w: width - tag, h: height },
            {
              anchor: "ctr",
              inset: 0.32,
              text: [{ runs: [{ text: layer.detail, size: 18, color: SLIDE_TEXT }] }],
            },
          );
        }
      });
      return { shapes, images: [] };
    }
    case "cycle": {
      const count = visual.steps.length;
      const middle = center(area);
      const node = { w: 3.2, h: 1.05 };
      const boxes = visual.steps.map((_, index): Box => {
        const angle = (-90 + (index * 360) / count) * (Math.PI / 180);
        return {
          x: middle.x + 4.3 * Math.cos(angle) - node.w / 2,
          y: middle.y + 1.58 * Math.sin(angle) - node.h / 2,
          ...node,
        };
      });
      let shapes = "";
      boxes.forEach((box, index) => {
        const [from, to] = between(box, boxes[(index + 1) % count]);
        shapes += arrow(from, to);
      });
      boxes.forEach((box, index) => {
        const step = visual.steps[index];
        shapes += shapeXml(next(), "Step", box, {
          geometry: "roundRect",
          fill: palette.soft,
          anchor: "ctr",
          inset: 0.06,
          text: centered(titled(step.title, step.detail, 20, palette.accent)),
        });
      });
      if (visual.center) {
        shapes += shapeXml(
          next(),
          "Center",
          { x: middle.x - 1.6, y: middle.y - 0.4, w: 3.2, h: 0.8 },
          {
            anchor: "ctr",
            text: [{ align: "ctr", runs: [{ text: visual.center, size: 20, color: SLIDE_MUTED, bold: true }] }],
          },
        );
      }
      return { shapes, images: [] };
    }
    case "table": {
      const count = visual.columns.length;
      const head = 0.72;
      const row = Math.min(0.72, (area.h - head) / visual.rows.length);
      const width = Math.min(area.w, count * 3.7);
      const left = area.x + (area.w - width) / 2;
      const top = area.y + (area.h - (head + row * visual.rows.length)) / 2;
      const each = width / count;
      const small = count >= 4;
      const cell = (text: string, column: number, y: number, h: number, run: Omit<Run, "text">) =>
        shapeXml(
          next(),
          "Cell",
          { x: left + column * each, y, w: each, h },
          {
            anchor: "ctr",
            inset: column === 0 ? 0.26 : 0.1,
            text: [{ align: column === 0 ? "l" : "ctr", runs: [{ text, ...run }] }],
          },
        );
      let shapes = shapeXml(next(), "Table head", { x: left, y: top, w: width, h: head }, { fill: palette.accent });
      visual.columns.forEach((title, column) => {
        shapes += cell(title, column, top, head, { size: small ? 18 : 20, color: SLIDE_WHITE, bold: true });
      });
      visual.rows.forEach((cells, index) => {
        const y = top + head + index * row;
        if (index % 2 === 0) {
          shapes += shapeXml(next(), "Table row", { x: left, y, w: width, h: row }, { fill: palette.soft });
        }
        cells.forEach((text, column) => {
          if (!text) return;
          shapes += cell(text, column, y, row, {
            size: small ? 16 : 18,
            color: column === 0 ? SLIDE_TEXT : BODY,
            bold: column === 0,
          });
        });
      });
      const bottom = top + head + row * visual.rows.length;
      shapes += lineXml(next(), { x: left, y: bottom }, { x: left + width, y: bottom }, palette.accent, 1.5);
      return { shapes, images: [] };
    }
    case "metrics": {
      const boxes = columns(area, visual.metrics.length, 0.4, 2.9, 4.6);
      const shapes = boxes
        .map((box, index) => {
          const metric = visual.metrics[index];
          return shapeXml(next(), "Metric", box, {
            geometry: "roundRect",
            fill: palette.soft,
            anchor: "ctr",
            inset: 0.2,
            text: [
              {
                align: "ctr",
                after: 10,
                runs: [
                  {
                    text: metric.value,
                    size: sizeFor(metric.value, box.w - 0.8, 60, 20),
                    color: palette.accent,
                    bold: true,
                  },
                ],
              },
              { align: "ctr", runs: [{ text: metric.label, size: 20, color: SLIDE_TEXT }] },
            ],
          });
        })
        .join("");
      return { shapes, images: [] };
    }
    case "points": {
      const count = visual.points.length;
      const gap = 0.36;
      const inner = (area.w - gap * (count - 1)) / count - 0.68;
      // 一排的卡片照字最多的那张定高，字少时不留半张空白
      const tall = Math.max(
        ...visual.points.map(
          (point) =>
            1.2 + textHeight(point.title, 22, inner) + (point.detail ? textHeight(point.detail, 18, inner) : 0),
        ),
      );
      const boxes =
        count === 4
          ? [0, 1].flatMap((row) => columns({ ...area, y: area.y + row * 2.19, h: 2.09 }, 2, gap))
          : columns(area, count, gap, Math.min(3.1, Math.max(2.1, tall)));
      const shapes = boxes
        .map((box, index) => {
          const point = visual.points[index];
          return shapeXml(next(), "Point", box, {
            geometry: "roundRect",
            fill: palette.soft,
            anchor: count === 4 ? "ctr" : "t",
            inset: 0.34,
            pad: count === 4 ? 0.1 : 0.32,
            text: [
              {
                after: 6,
                runs: [{ text: String(index + 1).padStart(2, "0"), size: 20, color: palette.accent, bold: true }],
              },
              { after: point.detail ? 6 : 0, runs: [{ text: point.title, size: 22, color: SLIDE_TEXT, bold: true }] },
              ...(point.detail ? [{ runs: [{ text: point.detail, size: 18, color: BODY }] }] : []),
            ],
          });
        })
        .join("");
      return { shapes, images: [] };
    }
  }
}

function contentPage(slide: ReportSlide, document: ReportDocument, palette: SlidePalette, number: number): SlidePage {
  const next = counter();
  let shapes = header(next, slide.chapter, palette) + progress(next, document.draft.chapters, slide.chapter, palette);
  shapes += shapeXml(next(), "Lead", LEAD_BOX, {
    inset: 0,
    text: slide.lead.map((line, index) => ({
      bullet: palette.accent,
      after: 4,
      runs: [
        index === 0 ? { text: line, size: 24, color: SLIDE_TEXT, bold: true } : { text: line, size: 20, color: BODY },
      ],
    })),
  });
  const visual = visualXml(next, slide, document, palette);
  shapes += visual.shapes + pageNumber(next(), number);
  const sources = slide.sourceIds
    .map((id) => document.evidence.find((item) => item.id === id))
    .filter((item): item is ReportEvidence => !!item)
    .map((item) => `[${item.id}] ${limit(item.label.replace(/\s+/g, " "), 40)}`);
  const notes = [slide.notes, sources.length ? `出处：${sources.join("；")}` : ""].filter(Boolean).join("\n\n");
  return { shapes, images: visual.images, notes };
}

export const slidePalette = (document: ReportDocument): SlidePalette =>
  SLIDE_PALETTES[document.draft.palette] ?? SLIDE_PALETTES.crimson;

/** 整份 PPT 的页：封面、目录、正文、结尾 */
export function slidePages(document: ReportDocument): SlidePage[] {
  const palette = slidePalette(document);
  const pages = [coverPage(document, palette), outlinePage(document.draft.chapters, palette, 2)];
  document.draft.slides.forEach((slide, index) => pages.push(contentPage(slide, document, palette, index + 3)));
  pages.push(closingPage(palette));
  return pages;
}
