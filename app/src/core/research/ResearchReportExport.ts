import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import type { SlidePaletteId } from "./ReportGuide";
import {
  SLIDE_FONT,
  SLIDE_MUTED,
  SLIDE_TEXT,
  SLIDE_WHITE,
  slidePages,
  slidePalette,
  slideRange,
  xml,
  type SlidePalette,
} from "./SlideDraw";

export { clipSlideText, slideTextWidth } from "./SlideDraw";

/*
 * 把一份汇报草稿导出成报告（Markdown）和 PPT（.pptx，不加库，自己拼）。
 * 出自同伴 cleverfool-rnh 的 PR（xw-Soleil/LabWeave 第 1 号），这里改了几处：
 * 报告开头加属性；每节后面的出处写成能点回原处的链接；素材文件夹的名字由调用方给；
 * PPT 照组会的版式出：封面、目录，正文一页一个要点，结尾；讲稿和出处放进每页的备注。
 * 每一页怎么画在 SlideDraw.ts，这里把页拼成文件。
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

/**
 * 一页下面那一大块，八选一。image 是放图；别的都是程序照稿子画出来的：
 * flow 流程、tree 分支、layers 层次、cycle 闭环、table 对比表、metrics 数字、points 要点
 */
export type SlideVisual =
  | { kind: "image"; imageIds: string[]; captions: string[] }
  | { kind: "flow"; steps: { title: string; detail: string }[] }
  | { kind: "tree"; root: string; branches: { title: string; items: string[] }[] }
  | { kind: "layers"; layers: { title: string; detail: string }[] }
  | { kind: "cycle"; steps: { title: string; detail: string }[]; center: string }
  | { kind: "table"; columns: string[]; rows: string[][] }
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

const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const a = "http://schemas.openxmlformats.org/drawingml/2006/main";
const p = "http://schemas.openxmlformats.org/presentationml/2006/main";
const r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const namespaces = `xmlns:a="${a}" xmlns:r="${r}" xmlns:p="${p}"`;

const group =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const relations = (items: { id: string; type: string; target: string }[]) =>
  `${declaration}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map((item) => `<Relationship Id="${item.id}" Type="${r}/${item.type}" Target="${xml(item.target)}"/>`).join("")}</Relationships>`;
const colorMap =
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

function themeXml(palette: SlidePalette) {
  const colors = {
    dk1: SLIDE_TEXT,
    lt1: SLIDE_WHITE,
    dk2: SLIDE_MUTED,
    lt2: palette.soft,
    accent1: palette.accent,
    accent2: SLIDE_MUTED,
    accent3: "A6A6A6",
    accent4: "7F7F7F",
    accent5: "BFBFBF",
    accent6: "404040",
    hlink: palette.accent,
    folHlink: SLIDE_MUTED,
  };
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  return `${declaration}<a:theme xmlns:a="${a}" name="LabWeave"><a:themeElements><a:clrScheme name="LabWeave">${Object.entries(
    colors,
  )
    .map(([name, color]) => `<a:${name}><a:srgbClr val="${color}"/></a:${name}>`)
    .join(
      "",
    )}</a:clrScheme><a:fontScheme name="LabWeave"><a:majorFont><a:latin typeface="${SLIDE_FONT}"/><a:ea typeface="${SLIDE_FONT}"/><a:cs typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="${SLIDE_FONT}"/><a:ea typeface="${SLIDE_FONT}"/><a:cs typeface="Arial"/></a:minorFont></a:fontScheme><a:fmtScheme name="LabWeave"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${[9525, 25400, 38100].map((w) => `<a:ln w="${w}">${fill}<a:prstDash val="solid"/></a:ln>`).join("")}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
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

const backgroundXml = (color: string | undefined) =>
  color ? `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` : "";

export async function createReportPptx(document: ReportDocument): Promise<Uint8Array> {
  const pages = slidePages(document);
  const palette = slidePalette(document);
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
    `${declaration}<p:sldMaster ${namespaces}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${SLIDE_WHITE}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${group}</p:spTree></p:cSld>${colorMap}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rIdLayout"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`,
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
      `${declaration}<p:sld ${namespaces}><p:cSld>${backgroundXml(page.background)}<p:spTree>${group}${page.shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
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
  const cell = (text: string) => mdText(text).replace(/\|/g, "\\|") || " ";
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
    case "tree":
      return [
        `- **${mdText(visual.root)}**`,
        ...visual.branches.flatMap((branch) => [
          `  - **${mdText(branch.title)}**`,
          ...branch.items.map((item) => `    - ${item}`),
        ]),
        "",
      ];
    case "layers":
      return [...visual.layers.map((layer) => `- ${joined(layer.title, layer.detail)}`), ""];
    case "cycle":
      return [
        ...visual.steps.map((step, index) => `${index + 1}. ${joined(step.title, step.detail)}`),
        `${visual.steps.length + 1}. 回到第 1 步${visual.center ? `（${visual.center}）` : ""}`,
        "",
      ];
    case "table":
      return [
        `| ${visual.columns.map(cell).join(" | ")} |`,
        `| ${visual.columns.map(() => "---").join(" | ")} |`,
        ...visual.rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
        "",
      ];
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
    `范围: ${slideRange(meta)}`,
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
