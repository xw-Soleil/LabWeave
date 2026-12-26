import type { Project } from "@/core/Project";
import type { MasterOptions } from "./PptMaster";
import { rankAssets, type AssetSelection, type ImagePlan } from "./ReportAssets";
import type { ReportExtra } from "./ReportSources";
import { assertImageSize } from "./ReportImageSafety";
import { store } from "@/state";
import { exists, readTextFile } from "@tauri-apps/plugin-fs";
import i18next from "i18next";
import { flushActivityLog, noteSummary, type ActivityMark } from "./ActivityLog";
import type { ResearchSidecar } from "./AiSidecarBuilder";
import { imageRotationOf, rotatedImageBlob, type ImageRotation } from "./ImageRotation";
import { recordPath, resolveRecordLinkPath } from "./NodeRecord";
import { localTime, under, type NodeType } from "./ProjectRecord";
import { readAnnotations, recordLink } from "./ReportTools";
import { reportBusy, startReportTask } from "./ReportTask";
import {
  assertReportAiConfigured,
  collectReportMaterials,
  normalizeReportImage,
  generateResearchReport,
  reportMaterialSummary,
  reportExcludedTitles,
  type ReportProgress,
  type ReportStrategy,
  type ReportMaterials,
} from "./ResearchReport";
import type { ReportMeta } from "./ResearchReportExport";
import { ResearchFolder } from "./ResearchFolder";
import {
  boardSidecar,
  freezeNode,
  leaveStageReview,
  recordFiles,
  stageReviewAtom,
  type ComparedBoard,
  type ReviewItem,
  type StageReviewState,
} from "./StageReview";

/*
 * 阶段小结的汇报：整理时勾选的条目和敲的原话编成材料（S1、S2……），这块白板上没勾的卡片、图片、链接、连线
 * 也一起交给 AI 当背景，再交给汇报引擎（ResearchReport.ts）在后台生成报告和 PPT。
 * 这里管两件事：材料怎么取；定格以后怎么把任务跑起来。
 *
 * 报告是给人看的中文文档，材料的标签、待核对项这些直接写中文，不走文案文件。
 */

const MARK_LABEL: Record<ActivityMark, string> = { progress: "进展", problem: "问题", idea: "想法" };
const CHANGE_LABEL = { added: "新加", edited: "改过" } as const;
const MAX_PAPER_ANNOTATIONS = 40;
const MAX_SECTION_SHOTS = 6;

/** 一条批注里这里用得到的几样（read_annotations 给的就是这个样子） */
export interface ReportAnnotation {
  page?: number;
  pageLabel?: unknown;
  text?: string;
  comment?: string;
  created?: string;
  modified?: string;
  link?: string;
}

export interface StageReportInput {
  imagePlan?: readonly ImagePlan[];
  extras?: readonly ReportExtra[];
  root: string;
  /** 这块白板相对项目文件夹的路径 */
  board: string;
  /** 这块白板现在的文字版 */
  sidecar: ResearchSidecar;
  /** 节点的名字 */
  title: string;
  /** 勾着要讲的条目：这块白板的卡片，加上手填的记录、别的白板、论文、笔记 */
  picked: readonly ReviewItem[];
  /** 整理时去掉不讲的条目编号：白板上的这些也不当背景交给 AI */
  dropped?: readonly string[];
  /**
   * 用户点名要讲的那一片（卡片和分组的编号）：里面没勾的也当要讲的交给 AI，不标【白板】、不算背景。
   * 不给是讲整块白板：没勾的都是背景
   */
  focus?: readonly string[];
  /** 用户敲的原话 */
  note: string;
  /** 别的白板和基准比出来的细节 */
  boards: readonly ComparedBoard[];
  /** 基准那份快照的时间：论文只取这之后动过的批注 */
  since?: string;
  /** 做的是过去的一段时：那一段结束的时间。论文不取这之后才加的批注 */
  until?: string;
  /**
   * agent 做 PPT 不定格，手记不会封存进这个节点：链接指向它们现在在的那一份。
   * 不给是定格的那条路：手记跟着封存进这个节点的那份
   */
  recordsStay?: boolean;
}

export interface StageReportIO {
  /** 读项目里的一篇笔记，path 相对项目文件夹 */
  readNote(path: string): Promise<string>;
  /** 读一篇论文的批注；读不出来给 undefined */
  annotations(place: { file: string } | { library: string }): Promise<ReportAnnotation[] | undefined>;
  /** 图片卡片的原图；不是图片卡片给 undefined */
  cardImage(id: string): Promise<Uint8Array | undefined>;
  /** 给一个分组截一张图 */
  sectionImage(id: string, maxDimension?: number, mathAsText?: boolean): Promise<Uint8Array | undefined>;
  /** 项目里的一个文件还在不在，path 相对项目文件夹 */
  exists(path: string): Promise<boolean>;
}

const pathKey = (path: string) => path.replace(/\\/g, "/").normalize("NFC").toLowerCase();

// 相对链接要放进 Markdown 的 [文字](链接) 里：空格、括号这些会把它截断。中文不转，报告的源文件还看得懂
const linkPath = (path: string) =>
  path
    .replace(/\\/g, "/")
    .replace(/[\s%&=+#?()<>[\]"'`]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

const withoutFrontmatter = (text: string) => text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, "");

/**
 * 把勾选的条目编成材料。顺序就是编号的顺序，也是超过上限时谁先占额度的顺序：
 * 原话 → 手填的记录 → 勾着的卡片（标记过的在前）→ 它们之间的连线 → 它们的图 → 分组截图 →
 * 别的白板 → 论文的批注 → 笔记 → 白板上没勾的卡片和它们的图（标【白板】；用户点名要讲的那一片里的不标，排在前面）
 * → 白板上别的连线。
 * 整理时去掉的不放。取的时候顺带查一样：手记里关联的卡片、文件还在不在，不在的记成「对不上的地方」。
 */
export async function collectStageMaterials(
  input: StageReportInput,
  io: StageReportIO,
  signal?: AbortSignal,
  onProgress?: (progress: ReportProgress) => void,
): Promise<ReportMaterials> {
  const { root, board, sidecar, imagePlan } = input;
  const materials = collectReportMaterials(signal);
  const dropped = new Set(input.dropped ?? []);
  const picked = input.picked.filter((item) => !dropped.has(item.id));
  const files: NonNullable<ReportMaterials["files"]> = [];
  if (input.extras?.length) {
    const { checkExtra } = await import("./ReportSources");
    for (const [index, extra] of input.extras.entries()) {
      if (checkExtra(extra, input.extras.slice(0, index))) throw new Error("researchReport.invalidExtra");
      const extension = extra.kind === "data" ? extra.extension : "txt";
      if (!extension || !/^(?:csv|tsv|json|txt|log)$/.test(extension)) throw new Error("researchReport.invalidExtra");
      const sourceId = materials.add({
        path: "extra:" + extra.kind,
        label: extra.label,
        text: extra.kind + " · " + extension,
      });
      if (!sourceId) throw new Error("researchReport.invalidExtra");
      files.push({ sourceId, filename: sourceId + "." + extension, text: extra.text });
    }
  }
  const focus = new Set(input.focus ?? []);
  const note = input.note.trim();
  if (note) materials.add({ path: `阶段：${input.title}`, label: "这次想讲的", text: note });

  const cardsById = new Map(sidecar.cards.map((card) => [card.id, card]));
  const sectionsById = new Map(sidecar.sections.map((section) => [section.id, section]));

  // 手填的记录紧跟在原话后面：都是用户自己说的，先占额度。定格以后它们封存在这个阶段的那份记录里
  const sealed = recordPath(input.title);
  for (const item of picked.filter((candidate) => candidate.kind === "record")) {
    const { kind, done, tags, links, file } = item.record!;
    const state = kind === "note" ? "备注" : `任务·${done ? "已完成" : "未完成"}`;
    const title = item.title || "（没有标题）";
    const recordFile = input.recordsStay && file ? file : sealed;
    const id = materials.add({
      path: recordFile,
      label: `【手记·${state}】${title}`,
      text: [
        item.text || title,
        tags.length > 0 && `标签：${tags.join("、")}`,
        links.length > 0 && `关联：${links.map((link) => link.label || link.href).join("、")}`,
      ]
        .filter(Boolean)
        .join("\n"),
      link: `../../${linkPath(recordFile)}`,
      byHand: true,
    });
    if (!id) continue;
    // 程序自己能查的一样：手记里关联的卡片、文件还在不在
    for (const link of links) {
      signal?.throwIfAborted();
      const target = resolveRecordLinkPath(recordFile, link.href);
      if (!target) continue;
      const card = target.fragment?.startsWith("node=") ? target.fragment.slice("node=".length) : undefined;
      const name = link.label || target.path;
      if (card && pathKey(target.path) === pathKey(board)) {
        if (!cardsById.has(card) && !sectionsById.has(card)) {
          materials.conflict(`手记「${title}」关联的卡片「${name}」已经不在白板上了`, [id]);
        }
      } else if (!(await io.exists(target.path))) {
        materials.conflict(`手记「${title}」关联的文件找不到了：${target.path}`, [id]);
      }
    }
  }
  const titleOf = (id: string) => cardsById.get(id)?.title || sectionsById.get(id)?.title || "（没有标题）";
  /** 一张卡片（或分组）交给 AI 的文字：内容、备注、所在分组、来源文件、链接 */
  const describe = (id: string, fallback?: string, change?: ReviewItem["change"]) => {
    const card = cardsById.get(id);
    const section = sectionsById.get(id);
    const group = card?.sectionId && !dropped.has(card.sectionId) ? sectionsById.get(card.sectionId)?.title : undefined;
    const children = section?.children.filter((child) => !dropped.has(child));
    return [
      change && `（本阶段${CHANGE_LABEL[change]}的）`,
      card ? card.text : fallback,
      children?.length && `分组里有：${children.map(titleOf).join("、")}`,
      (card?.notes || section?.notes) && `备注：${card?.notes || section?.notes}`,
      group && `所在分组：${group}`,
      card?.file && `来源文件：${card.file.path}${card.file.page ? ` 第 ${card.file.page} 页` : ""}`,
      card?.url && `链接：${card.url}`,
    ]
      .filter(Boolean)
      .join("\n");
  };
  /** 卡片编号 → 它那条材料的编号 */
  const sources = new Map<string, string>();
  const priorities = new Map(imagePlan?.map((item, i) => [item.id, i]));
  const priority = (id: string) => priorities.get(id) ?? Infinity;
  const cards = picked.filter((item) => item.kind === "card").sort((a, b) => priority(a.id) - priority(b.id));
  for (const item of cards) {
    const card = cardsById.get(item.id);
    const section = sectionsById.get(item.id);
    const title = card?.title || section?.title || item.title || "（没有标题）";
    const text = describe(item.id, item.text, item.change);
    const id = materials.add({
      path: `${board}#${item.id}`,
      label: `${item.mark ? `【${MARK_LABEL[item.mark]}】` : ""}${title}`,
      text: text || title,
      link: item.link ?? recordLink(root, { board, card: item.id }),
    });
    if (id) sources.set(item.id, id);
  }

  const relations = sidecar.edges
    .filter((edge) => sources.has(edge.from) && sources.has(edge.to))
    .map((edge) => `${titleOf(edge.from)} → ${titleOf(edge.to)}${edge.label ? `：${edge.label}` : ""}`);
  if (relations.length > 0) {
    materials.add({
      path: board,
      label: "卡片之间的连线",
      text: relations.join("\n"),
      link: recordLink(root, { board }),
    });
  }

  for (const item of imagePlan ? [] : cards) {
    const source = sources.get(item.id);
    if (!source) continue;
    signal?.throwIfAborted();
    const bytes = await io.cardImage(item.id);
    if (bytes) await materials.addImage(bytes, source, titleOf(item.id));
  }
  // 一个分组里有两张以上的卡片，给它截一张图：卡片怎么摆、怎么连，一眼能看到。要讲的多的分组先截
  const ranked = sidecar.sections
    .filter((section) => !dropped.has(section.id))
    .map((section, index) => {
      const inside = section.children.filter((id) => !dropped.has(id) && (cardsById.has(id) || sectionsById.has(id)));
      return { section, index, inside, ticked: inside.filter((id) => sources.has(id)) };
    })
    .filter(({ inside }) => inside.length >= 2)
    .sort((x, y) => y.ticked.length - x.ticked.length || x.index - y.index);
  let shots = 0;
  for (const { section, inside, ticked } of ranked) {
    if (shots >= MAX_SECTION_SHOTS) {
      materials.warn(`分组比较多，只给前 ${MAX_SECTION_SHOTS} 个配了截图。`);
      break;
    }
    signal?.throwIfAborted();
    const background = ticked.length === 0 && !sources.has(section.id) && !focus.has(section.id);
    const label = `${background ? "【白板】" : ""}分组「${section.title || "没有标题"}」`;
    const rest = inside.filter((id) => !sources.has(id));
    // 这个分组自己也勾着，图就配给它那一条；没有就另加一条
    const source =
      sources.get(section.id) ??
      materials.add(
        {
          path: `${board}#${section.id}`,
          label,
          text: [
            ticked.length > 0 && `这个分组里这次要讲的：${ticked.map(titleOf).join("、")}`,
            rest.length > 0 && `${ticked.length > 0 ? "分组里还有" : "这个分组里有"}：${rest.map(titleOf).join("、")}`,
            section.notes && `备注：${section.notes}`,
          ]
            .filter(Boolean)
            .join("\n"),
          link: recordLink(root, { board, card: section.id }),
        },
        { background },
      );
    if (!source) continue;
    if (imagePlan) continue;
    const bytes = await captureSection(io, section.id, label, materials.warn, signal, onProgress);
    if (bytes?.length) {
      await materials.addImage(bytes, source, label, { background });
      shots++;
    }
  }

  for (const item of picked.filter((candidate) => candidate.kind === "board")) {
    const compared = input.boards.find((candidate) => candidate.board === item.id);
    const counts = compared?.counts ?? { added: 0, edited: 0, removed: 0 };
    const listed = (name: string, list: ComparedBoard["added"]) =>
      list?.length
        ? [
            `${name}：`,
            ...list.map(
              (card) =>
                `- ${[card.title, card.text, card.notes && `备注：${card.notes}`].filter(Boolean).join("｜") || "（没有文字）"}`,
            ),
          ]
        : [];
    materials.add({
      path: item.id,
      label: `白板「${item.title}」`,
      text: [
        `本阶段变更：新加 ${counts.added} 张、改了 ${counts.edited} 张、删了 ${counts.removed} 张。`,
        ...listed("新加的", compared?.added),
        ...listed("改过的", compared?.edited),
        ...(compared?.truncated ? ["（卡片太多，只列了一部分）"] : []),
      ].join("\n"),
      link: item.link,
    });
  }

  const sinceMs = input.since ? Date.parse(input.since) : Number.NaN;
  const untilMs = input.until ? Date.parse(input.until) : Number.NaN;
  for (const item of picked.filter((candidate) => candidate.kind === "paper")) {
    signal?.throwIfAborted();
    const inLibrary = item.id.startsWith("library:");
    const path = inLibrary ? item.id.slice("library:".length) : item.id;
    const all = await io.annotations(inLibrary ? { library: path } : { file: path });
    if (!all) {
      materials.warn(`论文的批注读不出来，未纳入：${item.title}`);
      continue;
    }
    const recent = all.filter((annotation) => {
      if (!annotation.text && !annotation.comment) return false;
      const at = Date.parse(annotation.modified ?? annotation.created ?? "");
      // 批注只存着现在的样子：这段时间结束以后才加的不算；这段时间里加的、后来又改过的照样算
      const added = Date.parse(annotation.created ?? annotation.modified ?? "");
      if (!Number.isNaN(untilMs) && !Number.isNaN(added) && added > untilMs) return false;
      // 没记时间的分不清是哪段时间的：这篇论文这段时间确实动过，算进来
      return Number.isNaN(sinceMs) || Number.isNaN(at) || at >= sinceMs;
    });
    if (recent.length === 0) {
      materials.warn(`论文这段时间没有带文字的批注，未纳入：${item.title}`);
      continue;
    }
    for (const annotation of recent.slice(0, MAX_PAPER_ANNOTATIONS)) {
      const page = typeof annotation.pageLabel === "string" ? annotation.pageLabel : annotation.page;
      materials.add({
        path: `${path}${annotation.page ? `#page=${annotation.page}` : ""}`,
        label: `${item.title}${page ? ` · 第 ${page} 页` : ""}`,
        text: [annotation.text, annotation.comment && `批注：${annotation.comment}`].filter(Boolean).join("\n"),
        link: annotation.link ?? item.link,
      });
    }
    if (recent.length > MAX_PAPER_ANNOTATIONS) {
      materials.warn(`论文的批注比较多，只放了前 ${MAX_PAPER_ANNOTATIONS} 条：${item.title}`);
    }
  }

  for (const item of picked.filter((candidate) => candidate.kind === "note")) {
    signal?.throwIfAborted();
    let text: string;
    try {
      text = await io.readNote(item.id);
    } catch {
      // 笔记被删了、挪走了：这一篇不放，在待核对项里说一声
      materials.warn(`笔记读不出来，未纳入：${item.title}`);
      continue;
    }
    // 报告在 汇报/节点名/ 里，往上两级是项目文件夹
    materials.add({
      path: item.id,
      label: item.title,
      text: withoutFrontmatter(text),
      link: `../../${linkPath(item.id)}`,
    });
  }

  // 白板上没勾的也交给 AI 当背景：补上下文、找配图。排在最后，放不下的合成一句。
  // 用户点名要讲的那一片里的不算背景，排在别的背景前面
  const ticked = new Set(sources.keys());
  const unticked = sidecar.cards
    .filter((card) => !sources.has(card.id) && !dropped.has(card.id))
    .sort((a, b) => priority(a.id) - priority(b.id));
  for (const card of [...unticked.filter(({ id }) => focus.has(id)), ...unticked.filter(({ id }) => !focus.has(id))]) {
    const background = !focus.has(card.id);
    signal?.throwIfAborted();
    const bytes = imagePlan ? undefined : await io.cardImage(card.id);
    const picture = bytes || priorities.has(card.id);
    if (!picture && !card.title && !card.text && !card.notes && !card.url && !card.file) continue;
    const title = card.title || (picture ? "图片" : "（没有标题）");
    const text = [
      picture && !card.text && (bytes ? "白板上的一张图，内容见图片" : "白板图片，仅以实际提供的图片为准"),
      describe(card.id),
    ]
      .filter(Boolean)
      .join("\n");
    const id = materials.add(
      {
        path: `${board}#${card.id}`,
        label: `${background ? "【白板】" : ""}${title}`,
        text: text || title,
        link: recordLink(root, { board, card: card.id }),
      },
      { background },
    );
    if (!id) continue;
    sources.set(card.id, id);
    if (bytes) await materials.addImage(bytes, id, title, { background });
  }
  const others = sidecar.edges.filter(
    (edge) => sources.has(edge.from) && sources.has(edge.to) && !(ticked.has(edge.from) && ticked.has(edge.to)),
  );
  const line = (edge: (typeof others)[number]) =>
    `${titleOf(edge.from)} → ${titleOf(edge.to)}${edge.label ? `：${edge.label}` : ""}`;
  const named = others.filter((edge) => focus.has(edge.from) && focus.has(edge.to));
  if (named.length > 0) {
    materials.add({
      path: board,
      label: "这一片里的连线",
      text: named.map(line).join("\n"),
      link: recordLink(root, { board }),
    });
  }
  const rest = others.filter((edge) => !named.includes(edge));
  if (rest.length > 0) {
    materials.add(
      { path: board, label: "【白板】别的连线", text: rest.map(line).join("\n"), link: recordLink(root, { board }) },
      { background: true },
    );
  }
  const reserve: NonNullable<ReportMaterials["reserve"]> = [];
  const requiredImages: string[] = [];
  let index = 0;
  for (const item of imagePlan ?? []) {
    signal?.throwIfAborted();
    if (item.mode === "exclude" || dropped.has(item.id)) continue;
    const sourceId = sources.get(item.id);
    if (item.mode === "reserve") {
      if (!sourceId) continue;
      const id = "I" + ++index;
      reserve.push({
        id,
        sourceId,
        async load() {
          const raw = await io.cardImage(item.id);
          if (!raw || raw.length > 8 * 1024 * 1024) throw new Error("researchReport.assetUnavailable");
          const { bytes, width, height, extension } = await normalizeReportImage(raw);
          if (bytes.length > 8 * 1024 * 1024) throw new Error("researchReport.assetUnavailable");
          return { id, sourceId, filename: id + "." + extension, bytes, width, height };
        },
      });
      continue;
    }
    let raw: Uint8Array | undefined;
    try {
      if (sourceId) raw = await io.cardImage(item.id);
    } catch {
      signal?.throwIfAborted();
      materials.warn("未能读取图片：" + item.title);
    }
    const id = raw && sourceId && (await materials.addImage(raw, sourceId, item.title));
    if (id) index++;
    if (item.mode === "must") {
      if (!id) throw new Error("researchReport.assetUnavailable");
      requiredImages.push(id);
    }
  }
  return {
    ...materials.done(),
    ...(files.length && { files }),
    ...(requiredImages.length && { requiredImages }),
    ...(reserve.length && { reserve }),
  };
}

// —— 下面是和程序接起来的部分 ——

async function captureSection(
  io: StageReportIO,
  id: string,
  label: string,
  warn: (text: string) => void,
  signal?: AbortSignal,
  onProgress?: (progress: ReportProgress) => void,
) {
  let mathAsText = false;
  for (const retry of [false, true]) {
    signal?.throwIfAborted();
    onProgress?.({ stage: "collecting", detail: retry ? "retryScreenshot" : "screenshot", section: label });
    try {
      const bytes = await io.sectionImage(id, retry ? 960 : 1600, mathAsText);
      if (!bytes?.length) throw new Error("screenshot.empty");
      if (mathAsText) warn(`${label}的截图已重试，部分公式可能以原文显示。`);
      return bytes;
    } catch (cause) {
      signal?.throwIfAborted();
      // WebKit 可能拒绝导出使用 SVG foreignObject 绘制公式的画布。
      const restricted =
        typeof cause === "object" && cause !== null && "name" in cause && cause.name === "SecurityError";
      mathAsText ||= restricted;
      if (!retry) continue;
      const reason = restricted
        ? "浏览器限制导出"
        : cause instanceof Error && cause.message === "screenshot.empty"
          ? "图片为空或分组已移除"
          : cause instanceof Error && cause.message === "screenshot.bounds"
            ? "分组尺寸异常"
            : cause instanceof Error && cause.message === "screenshot.context"
              ? "画布不可用"
              : "图片导出失败";
      warn(`${label}的截图重试后仍未生成（${reason}），已保留文字材料。`);
    }
  }
  return undefined;
}

async function regionImage(
  project: Project,
  id: string,
  maxDimension = 1600,
  mathAsText = false,
): Promise<Uint8Array | undefined> {
  const entity = project.stageManager.getEntities().find((candidate) => candidate.uuid === id);
  if (!entity) return undefined;
  const { GenerateScreenshot } = await import("@/core/service/dataGenerateService/generateScreenshot");
  const blob = await GenerateScreenshot.generateFromActiveProject(
    project,
    entity.collisionBox.getRectangle(),
    maxDimension,
    { mathAsText },
  );
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * 白板上带图的卡片（图片卡片、图片文件卡片、PDF 框选的摘录、灵感卡片的封面），整理时去掉的除外：
 * 卡片编号 → 图和转过的角度。趁白板还开着先拿到手
 */
export function attachedImages(
  project: Project,
  dropped: ReadonlySet<string>,
): Map<string, { blob: Blob; rotation: ImageRotation }> {
  const found = new Map<string, { blob: Blob; rotation: ImageRotation }>();
  for (const entity of project.stageManager.getEntities()) {
    if (dropped.has(entity.uuid)) continue;
    const { attachmentId, rotation, fileKind, pdfPage } = entity as {
      attachmentId?: unknown;
      rotation?: unknown;
      fileKind?: unknown;
      pdfPage?: unknown;
    };
    // PDF 文件卡片上挂的是第一页的缩略图，不是要讲的图
    if (fileKind === "pdf" && !(typeof pdfPage === "number" && pdfPage > 0)) continue;
    const blob = typeof attachmentId === "string" ? project.attachments.get(attachmentId) : undefined;
    // SVG 放不进 PPT
    if (blob && /^image\/(?!svg)/.test(blob.type)) {
      found.set(entity.uuid, { blob, rotation: imageRotationOf(rotation) });
    }
  }
  return found;
}

async function libraryAnnotations(path: string): Promise<unknown> {
  const [{ Settings }, { annotationIO, annotationTarget }] = await Promise.all([
    import("@/core/service/Settings"),
    import("./PdfAnnotationStore"),
  ]);
  const library = Settings.literatureLibraryPath;
  if (!library) return [];
  const target = await annotationTarget(ResearchFolder.toAbsolute(path, library));
  return (await annotationIO.load(target)).annotations;
}

const projectNameOf = (root: string) => root.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? "";

/** 汇报封面上的那些：名字、类型、项目、范围（从基准快照到 until），定格了的带快照名 */
export function stageReportMeta(
  state: Pick<StageReviewState, "root" | "base">,
  title: string,
  type: NodeType,
  until: string,
  snapshot?: string,
): ReportMeta {
  return {
    title,
    type: i18next.t(`stageNode.types.${type}`, { ns: "research" }),
    project: projectNameOf(state.root),
    ...(state.base && { since: state.base.manifest.at }),
    until,
    ...(snapshot && { snapshot }),
  };
}

/**
 * 取材料的输入和读文件、截图的接口：定格和 agent 做 PPT 共用。
 * 图片在这时候就从白板上取好；分组截图要等调用的时候才截，截之前要先退出整理。
 */
export function stageReportSources(
  state: Pick<StageReviewState, "project" | "root" | "board" | "base" | "boards" | "dropped">,
  picked: readonly ReviewItem[],
  title: string,
  note: string,
  more: Pick<StageReportInput, "until" | "recordsStay" | "focus"> = {},
): { input: StageReportInput; io: StageReportIO; images: ReturnType<typeof attachedImages> } {
  const { project, root, board, base } = state;
  const input: StageReportInput = {
    root,
    board,
    sidecar: boardSidecar(state),
    title,
    picked,
    dropped: [...state.dropped],
    note,
    boards: state.boards,
    ...(base && { since: base.manifest.at }),
    ...more,
  };
  const images = attachedImages(project, state.dropped);
  const io: StageReportIO = {
    readNote: (path) => readTextFile(under(root, path)),
    async annotations(place) {
      const result = await readAnnotations({ root, reader: recordFiles }, place, { library: libraryAnnotations });
      return result.success && "annotations" in result ? (result.annotations as ReportAnnotation[]) : undefined;
    },
    async cardImage(id) {
      const image = images.get(id);
      if (image?.rotation) {
        if (image.blob.size > 8 * 1024 * 1024) throw new Error("researchReport.assetUnavailable");
        assertImageSize(new Uint8Array(await image.blob.arrayBuffer()));
      }
      return image && new Uint8Array(await (await rotatedImageBlob(image.blob, image.rotation)).arrayBuffer());
    },
    sectionImage: (id, limit, mathAsText) => regionImage(project, id, limit, mathAsText),
    exists: (path) => exists(under(root, path)),
  };
  return { input, io, images };
}

/**
 * 保存草稿并在后台生成汇报。只有用户明确结束阶段，才推进白板对比起点、封存手记。
 * AI 接口没配好抛 researchReport.aiNotConfigured，已经有一份在生成抛 researchReport.busy，
 * 什么都没勾也没敲话抛 researchReport.nothingPicked——这三种都不会定格。
 */
export async function freezeAndReport(
  cards: readonly ReviewItem[],
  strategy: ReportStrategy = "auto",
  reviewBeforeSending = false,
  master?: MasterOptions,
  selection?: AssetSelection,
): Promise<void> {
  const state = store.get(stageReviewAtom);
  if (!state) return;
  if (reportBusy()) throw new Error("researchReport.busy");
  const { getReportModel } = await import("./ReportModel");
  const model = getReportModel();
  if (master && model.backend !== "localAgent") throw new Error("researchReport.masterLocal");
  await assertReportAiConfigured(model);
  const { root } = state;
  const all = [...cards, ...state.records, ...state.others];
  const picked = all.filter((item) => !state.dropped.has(item.id));
  if (
    picked.length === 0 &&
    !state.note.trim() &&
    !master?.extras?.length &&
    ![...(selection?.values() ?? [])].some((mode) => mode === "must" || mode === "lead")
  )
    throw new Error("researchReport.nothingPicked");
  const skip = all.filter((item) => state.dropped.has(item.id)).map((item) => item.title);

  await flushActivityLog();
  if (state !== store.get(stageReviewAtom) || reportBusy()) throw new Error("researchReport.busy");
  const { node, snapshot } = await freezeNode(state, cards, false);
  const until = localTime(new Date());
  const meta = stageReportMeta(state, node.title, node.type, until, snapshot?.name);
  if (state !== store.get(stageReviewAtom) || reportBusy()) throw new Error("researchReport.busy");
  const { input, io, images } = stageReportSources(state, picked, node.title, state.note, { recordsStay: true });
  leaveStageReview();

  startReportTask({
    model,
    root,
    title: node.title,
    async run(signal, onProgress) {
      onProgress({ stage: "collecting" });
      const imagePlan = (await rankAssets(input.sidecar, picked, images, selection, signal)).filter(
        (item) => item.mode !== "exclude" && (master || item.mode !== "reserve"),
      );
      const materials = await collectStageMaterials(
        { ...input, imagePlan, extras: master?.extras },
        io,
        signal,
        onProgress,
      );
      signal.throwIfAborted();
      if (reviewBeforeSending) {
        await new Promise<void>((resolve, reject) => {
          const cancel = () => reject(signal.reason);
          const send = () => {
            signal.removeEventListener("abort", cancel);
            resolve();
          };
          signal.addEventListener("abort", cancel, { once: true });
          onProgress({
            stage: "reviewing",
            summary: reportMaterialSummary(materials),
            review: { materials, excludedTitles: reportExcludedTitles(skip), send },
          });
        });
        signal.throwIfAborted();
      }
      if (master && model.backend === "localAgent") {
        const { generateWithPptMaster } = await import("./PptMaster");
        return generateWithPptMaster({ root, meta, skip, signal, onProgress, model }, materials, master);
      }
      return generateResearchReport({ root, meta, skip, signal, onProgress, model, strategy }, materials);
    },
    onDone(result) {
      // 活动记录里记一行：哪天出了哪份汇报
      noteSummary(root, result.markdownPath, {
        ...(meta.since && { since: meta.since }),
        until,
        ...(meta.snapshot && { snapshot: meta.snapshot }),
      });
      void flushActivityLog();
    },
  });
}
