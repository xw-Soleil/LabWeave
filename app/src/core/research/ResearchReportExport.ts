import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { SLIDE_PALETTES, type SlidePaletteId } from "./ReportGuide";

/*
 * 把一份汇报草稿导出成报告（Markdown）和 PPT（.pptx，不加库，自己拼）。
 * 出自同伴 cleverfool-rnh 的 PR（xw-Soleil/LabWeave 第 1 号），这里改了几处：
 * 报告开头加属性；每节后面的出处写成能点回原处的链接；素材文件夹的名字由调用方给；
 * PPT 照组会的版式出：封面、目录，正文一页一个要点（章节标题、横线、一两句导语、一大块图示、页码），
 * 讲稿和出处放进每页的备注。版式、字号、颜色都在这里定死，AI 只填内容。
 */

export interface ReportEvidence {
  /** S1、S2…… AI 引用时用的编号 */
  id: string;
  /** 这条材料在项目里的位置，写进「来源.json」 */
  path: string;
  label: string;
  text: string;
  /** 点了回到原处：卡片、批注是 rwb://，笔记是相对报告的路径。没有地方可回的不给 */
  link?: string;
  /** 用户自己手填的记录（进展记录里的事项）；别的是程序自动记下的 */
  byHand?: boolean;
}

/** 两边对不上的一处：手填的记录和别的材料说法不一样，或者手记里关联的东西已经不在了 */
export interface ReportConflict {
  text: string;
  sourceIds: string[];
}

export interface ReportImage {
  id: string;
  filename: string;
  bytes: Uint8Array;
  width: number;
  height: number;
  sourceId: string;
}

/** 一页下面那一大块：图、流程、数字、要点，四选一 */
export type SlideVisual =
  | { kind: "image"; imageIds: string[]; captions: string[] }
  | { kind: "flow"; steps: { title: string; detail: string }[] }
  | { kind: "metrics"; metrics: { value: string; label: string }[] }
  | { kind: "points"; points: { title: string; detail: string }[] };

/** 正文的一页：只讲一件事 */
export interface ReportSlide {
  /** 这一页属于目录里的哪一章，也是这一页的标题 */
  chapter: string;
  /** 一两句导语 */
  lead: string[];
  visual: SlideVisual;
  /** 讲稿：口头要讲的细节，放进这一页的备注，报告里当正文 */
  notes: string;
  sourceIds: string[];
}

export interface ReportDraft {
  title: string;
  /** 一两句话总述，放在报告开头和封面的备注里 */
  summary: string;
  palette: SlidePaletteId;
  /** 目录 */
  chapters: string[];
  slides: ReportSlide[];
  /** AI 列出来的对不上的地方，还没核对两头；核对过的在 ReportDocument.conflicts */
  conflicts?: ReportConflict[];
}

/** 这份汇报是哪个节点的 */
export interface ReportMeta {
  /** 节点的名字，也是汇报文件夹的名字：2026-11-21 组会 */
  title: string;
  /** 类型写给人看的名字：组会、周报、自己复盘 */
  type: string;
  project: string;
  /** 范围，带时区的时间。项目里第一次做小结时没有开头 */
  since?: string;
  until: string;
  /** 定格时拍的节点快照 */
  snapshot?: string;
}

export interface ReportDocument {
  draft: ReportDraft;
  evidence: ReportEvidence[];
  images: ReportImage[];
  meta: ReportMeta;
  warnings: string[];
  /** 核对过的对不上的地方：单独一节写在报告里。没有就不写这一节 */
  conflicts?: ReportConflict[];
}

const CONFLICTS_TITLE = "两边对不上的地方";
const day = (time: string) => time.slice(0, 10);
const rangeOf = ({ since, until }: ReportMeta) => (since ? `${day(since)} ~ ${day(until)}` : `到 ${day(until)}`);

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

/** 正文、对不上的地方里用到的材料 */
export function citedEvidence(document: ReportDocument): ReportEvidence[] {
  const ids = new Set([
    ...document.draft.slides.flatMap((slide) => slide.sourceIds),
    ...(document.conflicts ?? []).flatMap((conflict) => conflict.sourceIds),
  ]);
  return document.evidence.filter((source) => ids.has(source.id));
}

// —— PPT ——

const xml = (text: string) =>
  Array.from(text)
    .filter((character) => character.charCodeAt(0) >= 32 || "\t\n\r".includes(character))
    .join("")
    .replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const a = "http://schemas.openxmlformats.org/drawingml/2006/main";
const p = "http://schemas.openxmlformats.org/presentationml/2006/main";
const r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const namespaces = `xmlns:a="${a}" xmlns:r="${r}" xmlns:p="${p}"`;
const emu = (inches: number) => Math.round(inches * 914400);

const FONT = "Microsoft YaHei";
const TEXT = "262626";
const MUTED = "595959";
const WHITE = "FFFFFF";

/** 正文页的格子，照组会模板量的（英寸，页面 13.333 × 7.5） */
const TITLE_BOX = { x: 0.22, y: 0.22, w: 12.6, h: 0.6 };
const RULE = { x: 0.29, y: 0.89, w: 12.63 };
const LEAD_BOX = { x: 0.29, y: 1.07, w: 12.59, h: 0.95 };
const VISUAL_AREA = { x: 0.4, y: 2.38, w: 12.54, h: 4.42 };
const PAGE_BOX = { x: 11.66, y: 7.0, w: 1.4, h: 0.4 };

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
}

interface Paragraph {
  runs: Run[];
  align?: "l" | "ctr" | "r";
  /** 项目符号的颜色；不给就没有符号 */
  bullet?: string;
  /** 段后空多少磅 */
  after?: number;
}

const runXml = ({ text, size, color, bold }: Run) =>
  `<a:r><a:rPr lang="zh-CN" altLang="en-US" sz="${size * 100}" b="${bold ? 1 : 0}" dirty="0"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="${FONT}"/><a:ea typeface="${FONT}"/></a:rPr><a:t>${xml(text)}</a:t></a:r>`;

function paragraphXml({ runs, align, bullet, after }: Paragraph) {
  const attributes = [align && `algn="${align}"`, bullet && 'marL="285750" indent="-285750"'].filter(Boolean);
  const spacing = after ? `<a:spcAft><a:spcPts val="${after * 100}"/></a:spcAft>` : "";
  const mark = bullet
    ? `<a:buClr><a:srgbClr val="${bullet}"/></a:buClr><a:buFont typeface="Wingdings" pitchFamily="2" charset="2"/><a:buChar char="p"/>`
    : "<a:buNone/>";
  return `<a:p><a:pPr${attributes.length ? ` ${attributes.join(" ")}` : ""}>${spacing}${mark}</a:pPr>${runs.map(runXml).join("")}</a:p>`;
}

const xfrm = ({ x, y, w, h }: Box) =>
  `<a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>`;

function shapeXml(
  id: number,
  name: string,
  box: Box,
  options: {
    geometry?: "rect" | "roundRect" | "rightArrow";
    fill?: string;
    text?: Paragraph[];
    anchor?: "t" | "ctr" | "b";
    /** 左右留白（英寸） */
    inset?: number;
  },
) {
  const geometry = options.geometry ?? "rect";
  const adjust = geometry === "roundRect" ? '<a:gd name="adj" fmla="val 6000"/>' : "";
  const fill = options.fill ? `<a:solidFill><a:srgbClr val="${options.fill}"/></a:solidFill>` : "<a:noFill/>";
  const inset = emu(options.inset ?? 0.1);
  const body = options.text
    ? `<p:txBody><a:bodyPr wrap="square" lIns="${inset}" tIns="45720" rIns="${inset}" bIns="45720" anchor="${options.anchor ?? "t"}" rtlCol="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${options.text.map(paragraphXml).join("")}</p:txBody>`
    : "";
  const textBox = options.text && !options.fill ? ' txBox="1"' : "";
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xml(name)}"/><p:cNvSpPr${textBox}/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(box)}<a:prstGeom prst="${geometry}"><a:avLst>${adjust}</a:avLst></a:prstGeom>${fill}<a:ln><a:noFill/></a:ln></p:spPr>${body}</p:sp>`;
}

const ruleXml = (id: number, { x, y, w }: { x: number; y: number; w: number }, color: string) =>
  `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="Rule"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="0"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="38100"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:ln></p:spPr></p:cxnSp>`;

const pictureXml = (id: number, name: string, description: string, rel: string, box: Box) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${xml(name)}" descr="${xml(description)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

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

interface Palette {
  accent: string;
  soft: string;
}

interface Page {
  shapes: string;
  images: ReportImage[];
  notes: string;
}

/** 一页上的形状编号：1 留给整页那一组 */
function counter() {
  let next = 2;
  return () => next++;
}

const pageNumber = (id: number, number: number) =>
  shapeXml(id, "Page number", PAGE_BOX, {
    text: [{ align: "r", runs: [{ text: String(number), size: 16, color: TEXT, bold: true }] }],
  });

const header = (next: () => number, title: string, palette: Palette) =>
  shapeXml(next(), "Title", TITLE_BOX, { text: [{ runs: [{ text: title, size: 28, color: TEXT, bold: true }] }] }) +
  ruleXml(next(), RULE, palette.accent);

function coverPage(document: ReportDocument, palette: Palette): Page {
  const next = counter();
  const { meta, draft } = document;
  const shapes =
    shapeXml(
      next(),
      "Title",
      { x: 0.9, y: 1.9, w: 11.5, h: 1.95 },
      {
        anchor: "b",
        text: [{ runs: [{ text: draft.title, size: 40, color: TEXT, bold: true }] }],
      },
    ) +
    ruleXml(next(), { x: 0.95, y: 4.05, w: 11.45 }, palette.accent) +
    shapeXml(
      next(),
      "Subtitle",
      { x: 0.9, y: 4.25, w: 11.5, h: 0.55 },
      {
        text: [{ runs: [{ text: limit(`${meta.project} · ${meta.type}`, 40), size: 24, color: TEXT }] }],
      },
    ) +
    shapeXml(
      next(),
      "Range",
      { x: 0.9, y: 4.85, w: 11.5, h: 0.5 },
      {
        text: [{ runs: [{ text: rangeOf(meta), size: 20, color: MUTED }] }],
      },
    );
  const conflicts = document.conflicts ?? [];
  const notes = [
    draft.summary,
    ...(conflicts.length
      ? ["", "讲之前先核对这几处对不上的地方：", ...conflicts.map((c) => `- ${c.text}（${c.sourceIds.join("、")}）`)]
      : []),
  ].join("\n");
  return { shapes, images: [], notes };
}

function outlinePage(chapters: readonly string[], palette: Palette, number: number): Page {
  const next = counter();
  const row = 0.72;
  const gap = 0.18;
  const top = 1.2 + (5.7 - (chapters.length * row + (chapters.length - 1) * gap)) / 2;
  let shapes = header(next, "目录", palette);
  chapters.forEach((chapter, index) => {
    const y = top + index * (row + gap);
    shapes += shapeXml(
      next(),
      `Chapter number ${index + 1}`,
      { x: 1.2, y, w: 0.72, h: row },
      {
        geometry: "roundRect",
        fill: palette.accent,
        anchor: "ctr",
        inset: 0,
        text: [{ align: "ctr", runs: [{ text: String(index + 1), size: 22, color: WHITE, bold: true }] }],
      },
    );
    shapes += shapeXml(
      next(),
      `Chapter ${index + 1}`,
      { x: 2.15, y, w: 10, h: row },
      {
        anchor: "ctr",
        text: [{ runs: [{ text: chapter, size: 26, color: TEXT, bold: true }] }],
      },
    );
  });
  return { shapes: shapes + pageNumber(next(), number), images: [], notes: "" };
}

function visualXml(
  next: () => number,
  slide: ReportSlide,
  document: ReportDocument,
  palette: Palette,
): { shapes: string; images: ReportImage[] } {
  const { visual } = slide;
  const card = (box: Box, text: Paragraph[], align: "l" | "ctr") =>
    shapeXml(next(), "Card", box, {
      geometry: "roundRect",
      fill: palette.soft,
      anchor: "ctr",
      inset: align === "l" ? 0.3 : 0.12,
      text: text.map((paragraph) => ({ ...paragraph, align })),
    });
  switch (visual.kind) {
    case "image": {
      const images = visual.imageIds
        .map((id) => document.images.find((image) => image.id === id))
        .filter((image): image is ReportImage => !!image);
      let shapes = "";
      columns(VISUAL_AREA, Math.max(1, images.length), 0.4).forEach((column, index) => {
        const image = images[index];
        if (!image) return;
        const caption = visual.captions[index];
        const room = caption ? { ...column, h: column.h - 0.5 } : column;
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
            { x: column.x, y: column.y + column.h - 0.45, w: column.w, h: 0.45 },
            {
              text: [{ align: "ctr", runs: [{ text: caption, size: 16, color: MUTED }] }],
            },
          );
        }
      });
      return { shapes, images };
    }
    case "flow": {
      const arrow = 0.55;
      const boxes = columns(VISUAL_AREA, visual.steps.length, arrow, 2.6, 3.6);
      let shapes = "";
      boxes.forEach((box, index) => {
        const step = visual.steps[index];
        shapes += card(
          box,
          [
            { runs: [{ text: step.title, size: 20, color: palette.accent, bold: true }], after: step.detail ? 6 : 0 },
            ...(step.detail ? [{ runs: [{ text: step.detail, size: 16, color: TEXT }] }] : []),
          ],
          "ctr",
        );
        if (index < boxes.length - 1) {
          shapes += shapeXml(
            next(),
            "Arrow",
            { x: box.x + box.w + (arrow - 0.3) / 2, y: box.y + box.h / 2 - 0.18, w: 0.3, h: 0.36 },
            { geometry: "rightArrow", fill: palette.accent },
          );
        }
      });
      return { shapes, images: [] };
    }
    case "metrics": {
      const size = visual.metrics.length >= 3 ? 44 : 54;
      const shapes = columns(VISUAL_AREA, visual.metrics.length, 0.4, 3, 4.6)
        .map((box, index) =>
          card(
            box,
            [
              { runs: [{ text: visual.metrics[index].value, size, color: palette.accent, bold: true }], after: 8 },
              { runs: [{ text: visual.metrics[index].label, size: 20, color: TEXT }] },
            ],
            "ctr",
          ),
        )
        .join("");
      return { shapes, images: [] };
    }
    case "points": {
      const count = visual.points.length;
      const boxes =
        count === 4
          ? [0, 1].flatMap((row) => columns({ ...VISUAL_AREA, y: VISUAL_AREA.y + row * 2.21, h: 2.06 }, 2, 0.4))
          : columns(VISUAL_AREA, count, 0.4, 3);
      const shapes = boxes
        .map((box, index) => {
          const point = visual.points[index];
          return card(
            box,
            [
              {
                runs: [{ text: point.title, size: 22, color: palette.accent, bold: true }],
                after: point.detail ? 6 : 0,
              },
              ...(point.detail ? [{ runs: [{ text: point.detail, size: 18, color: TEXT }] }] : []),
            ],
            "l",
          );
        })
        .join("");
      return { shapes, images: [] };
    }
  }
}

function contentPage(slide: ReportSlide, document: ReportDocument, palette: Palette, number: number): Page {
  const next = counter();
  let shapes = header(next, slide.chapter, palette);
  shapes += shapeXml(next(), "Lead", LEAD_BOX, {
    text: slide.lead.map((line) => ({
      bullet: palette.accent,
      runs: [{ text: line, size: 24, color: TEXT, bold: true }],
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

function pagesOf(document: ReportDocument): Page[] {
  const palette = SLIDE_PALETTES[document.draft.palette] ?? SLIDE_PALETTES.crimson;
  const pages = [coverPage(document, palette), outlinePage(document.draft.chapters, palette, 2)];
  document.draft.slides.forEach((slide, index) => pages.push(contentPage(slide, document, palette, index + 3)));
  return pages;
}

const group =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const relations = (items: { id: string; type: string; target: string }[]) =>
  `${declaration}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map((item) => `<Relationship Id="${item.id}" Type="${r}/${item.type}" Target="${xml(item.target)}"/>`).join("")}</Relationships>`;
const colorMap =
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

function themeXml(palette: Palette) {
  const colors = {
    dk1: TEXT,
    lt1: WHITE,
    dk2: MUTED,
    lt2: palette.soft,
    accent1: palette.accent,
    accent2: MUTED,
    accent3: "A6A6A6",
    accent4: "7F7F7F",
    accent5: "BFBFBF",
    accent6: "404040",
    hlink: palette.accent,
    folHlink: MUTED,
  };
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  return `${declaration}<a:theme xmlns:a="${a}" name="LabWeave"><a:themeElements><a:clrScheme name="LabWeave">${Object.entries(
    colors,
  )
    .map(([name, color]) => `<a:${name}><a:srgbClr val="${color}"/></a:${name}>`)
    .join(
      "",
    )}</a:clrScheme><a:fontScheme name="LabWeave"><a:majorFont><a:latin typeface="${FONT}"/><a:ea typeface="${FONT}"/><a:cs typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="${FONT}"/><a:ea typeface="${FONT}"/><a:cs typeface="Arial"/></a:minorFont></a:fontScheme><a:fmtScheme name="LabWeave"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${[9525, 25400, 38100].map((w) => `<a:ln w="${w}">${fill}<a:prstDash val="solid"/></a:ln>`).join("")}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

const notesMasterXml = `${declaration}<p:notesMaster ${namespaces}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${group}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="381000" y="685800"/><a:ext cx="6096000" cy="3429000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="zh-CN"/><a:t>备注</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>${colorMap}<p:notesStyle><a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`;

function notesSlideXml(notes: string) {
  const paragraphs = notes
    .split("\n")
    .map((line) =>
      line
        ? `<a:p><a:r><a:rPr lang="zh-CN" altLang="en-US" dirty="0"/><a:t>${xml(line)}</a:t></a:r></a:p>`
        : '<a:p><a:endParaRPr lang="zh-CN" altLang="en-US" dirty="0"/></a:p>',
    )
    .join("");
  return `${declaration}<p:notes ${namespaces}><p:cSld><p:spTree>${group}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}

export async function createReportPptx(document: ReportDocument): Promise<Uint8Array> {
  const pages = pagesOf(document);
  const palette = SLIDE_PALETTES[document.draft.palette] ?? SLIDE_PALETTES.crimson;
  const writer = new ZipWriter(new Uint8ArrayWriter());
  const add = (path: string, value: string | Uint8Array) =>
    writer.add(path, new Uint8ArrayReader(typeof value === "string" ? new TextEncoder().encode(value) : value), {
      level: 0,
    });
  const usedImages = [...new Map(pages.flatMap((page) => page.images).map((image) => [image.id, image])).values()];
  const noted = pages.map((page) => page.notes.trim().length > 0);
  const slideType = "application/vnd.openxmlformats-officedocument.presentationml";
  await add(
    "[Content_Types].xml",
    `${declaration}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="${slideType}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${slideType}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${slideType}.slideLayout+xml"/><Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="${slideType}.notesMaster+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${pages.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${slideType}.slide+xml"/>`).join("")}${pages.map((_, i) => (noted[i] ? `<Override PartName="/ppt/notesSlides/notesSlide${i + 1}.xml" ContentType="${slideType}.notesSlide+xml"/>` : "")).join("")}</Types>`,
  );
  await add("_rels/.rels", relations([{ id: "rId1", type: "officeDocument", target: "ppt/presentation.xml" }]));
  await add(
    "ppt/presentation.xml",
    `${declaration}<p:presentation ${namespaces}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rIdNotesMaster"/></p:notesMasterIdLst><p:sldIdLst>${pages.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle/></p:presentation>`,
  );
  await add(
    "ppt/_rels/presentation.xml.rels",
    relations([
      { id: "rIdMaster", type: "slideMaster", target: "slideMasters/slideMaster1.xml" },
      { id: "rIdNotesMaster", type: "notesMaster", target: "notesMasters/notesMaster1.xml" },
      { id: "rIdTheme", type: "theme", target: "theme/theme1.xml" },
      ...pages.map((_, i) => ({ id: `rId${i + 1}`, type: "slide", target: `slides/slide${i + 1}.xml` })),
    ]),
  );
  await add(
    "ppt/slideMasters/slideMaster1.xml",
    `${declaration}<p:sldMaster ${namespaces}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${WHITE}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${group}</p:spTree></p:cSld>${colorMap}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rIdLayout"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`,
  );
  await add(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    relations([
      { id: "rIdLayout", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" },
      { id: "rIdTheme", type: "theme", target: "../theme/theme1.xml" },
    ]),
  );
  await add(
    "ppt/slideLayouts/slideLayout1.xml",
    `${declaration}<p:sldLayout ${namespaces} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${group}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  );
  await add(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    relations([{ id: "rIdMaster", type: "slideMaster", target: "../slideMasters/slideMaster1.xml" }]),
  );
  await add("ppt/notesMasters/notesMaster1.xml", notesMasterXml);
  await add(
    "ppt/notesMasters/_rels/notesMaster1.xml.rels",
    relations([{ id: "rIdTheme", type: "theme", target: "../theme/theme2.xml" }]),
  );
  await add("ppt/theme/theme1.xml", themeXml(palette));
  await add("ppt/theme/theme2.xml", themeXml(palette));
  for (const image of usedImages) await add(`ppt/media/${image.filename}`, image.bytes);
  for (const [index, page] of pages.entries()) {
    const number = index + 1;
    await add(
      `ppt/slides/slide${number}.xml`,
      `${declaration}<p:sld ${namespaces}><p:cSld><p:spTree>${group}${page.shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    );
    await add(
      `ppt/slides/_rels/slide${number}.xml.rels`,
      relations([
        { id: "rIdLayout", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" },
        ...page.images.map((image, i) => ({
          id: `rIdImage${i + 1}`,
          type: "image",
          target: `../media/${image.filename}`,
        })),
        ...(noted[index]
          ? [{ id: "rIdNotes", type: "notesSlide", target: `../notesSlides/notesSlide${number}.xml` }]
          : []),
      ]),
    );
    if (!noted[index]) continue;
    await add(`ppt/notesSlides/notesSlide${number}.xml`, notesSlideXml(page.notes.trim()));
    await add(
      `ppt/notesSlides/_rels/notesSlide${number}.xml.rels`,
      relations([
        { id: "rIdNotesMaster", type: "notesMaster", target: "../notesMasters/notesMaster1.xml" },
        { id: "rIdSlide", type: "slide", target: `../slides/slide${number}.xml` },
      ]),
    );
  }
  return writer.close();
}

// —— 报告 ——

const mdText = (value: string) =>
  Array.from(value)
    .map((character) => ("\\`*_{}[]<>".includes(character) ? "\\" + character : character))
    .join("");

// 属性里的值带 YAML 认的符号时加引号，免得读错
const yamlValue = (value: string) => (/[,[\]{}:#"'&*!|>%@`]/.test(value) ? JSON.stringify(value) : value);

/** 一条出处：能点的写成链接，文字是「编号 标签」 */
function sourceLink(source: ReportEvidence, labelLength: number): string {
  const text = mdText(`${source.id} ${limit(source.label.replace(/\s+/g, " "), labelLength)}`);
  return source.link ? `[${text}](${source.link})` : text;
}

/** 图示区写成报告里的样子 */
function visualMarkdown(slide: ReportSlide, document: ReportDocument, assets: string): string[] {
  const { visual } = slide;
  const joined = (title: string, detail: string) =>
    detail ? `**${mdText(title)}**：${detail}` : `**${mdText(title)}**`;
  switch (visual.kind) {
    case "image":
      return visual.imageIds.flatMap((id, index) => {
        const image = document.images.find((item) => item.id === id);
        if (!image) return [];
        const caption = visual.captions[index];
        return [
          `![${mdText(caption || slide.chapter)}](${assets}/${image.filename})`,
          ...(caption ? [caption] : []),
          "",
        ];
      });
    case "flow":
      return [...visual.steps.map((step, index) => `${index + 1}. ${joined(step.title, step.detail)}`), ""];
    case "metrics":
      return [...visual.metrics.map((metric) => `- **${mdText(metric.value)}** ${metric.label}`), ""];
    case "points":
      return [...visual.points.map((point) => `- ${joined(point.title, point.detail)}`), ""];
  }
}

/**
 * 报告的 Markdown。assets 是放图的文件夹名（和报告在同一个文件夹里）。
 * 开头是属性；正文照 PPT 的章节排，每一页一小节：导语、图示、讲稿，后面跟这一页的出处；
 * 最后列全部用到的材料和待核对项。
 */
export function createReportMarkdown(document: ReportDocument, assets = "素材"): string {
  const { meta, draft } = document;
  const lines = [
    "---",
    `类型: ${yamlValue(meta.type)}`,
    `日期: ${day(meta.until)}`,
    `范围: ${rangeOf(meta)}`,
    `项目: [${yamlValue(meta.project)}]`,
    ...(meta.snapshot ? [`快照: ${meta.snapshot}`] : []),
    "---",
    "",
    `# ${mdText(draft.title)}`,
    "",
    draft.summary,
    "",
  ];
  let chapter: string | undefined;
  for (const slide of draft.slides) {
    if (slide.chapter !== chapter) {
      chapter = slide.chapter;
      lines.push(`## ${mdText(chapter)}`, "");
    }
    const [first, ...rest] = slide.lead;
    lines.push(`### ${mdText(first)}`, "", ...rest.flatMap((line) => [line, ""]));
    lines.push(...visualMarkdown(slide, document, assets));
    if (slide.notes) lines.push(slide.notes, "");
    const sources = slide.sourceIds
      .map((id) => document.evidence.find((item) => item.id === id))
      .filter((item): item is ReportEvidence => !!item);
    lines.push(`出处：${sources.map((source) => sourceLink(source, 24)).join(" · ")}`, "");
  }
  if (document.conflicts?.length) {
    lines.push(`## ${CONFLICTS_TITLE}`, "");
    for (const conflict of document.conflicts) {
      const sources = conflict.sourceIds
        .map((id) => document.evidence.find((item) => item.id === id))
        .filter((item): item is ReportEvidence => !!item);
      lines.push(`- ${conflict.text} ${sources.map((source) => sourceLink(source, 24)).join(" · ")}`.trimEnd());
    }
    lines.push("");
  }
  lines.push("## 材料来源", "");
  for (const source of citedEvidence(document)) lines.push(`- ${sourceLink(source, 80)}`);
  if (document.warnings.length)
    lines.push("", "## 材料范围与待核对项", "", ...document.warnings.map((warning) => `- ${mdText(warning)}`));
  return lines.join("\n") + "\n";
}
