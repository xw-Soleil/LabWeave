import type { Project } from "@/core/Project";
import { store } from "@/state";
import { flushActivityLog, noteSummary } from "./ActivityLog";
import type { ResearchSidecar } from "./AiSidecarBuilder";
import { listSnapshots, localTime, type NodeType, type Snapshot } from "./ProjectRecord";
import { reportErrorText } from "./ReportTask";
import { ResearchFolder } from "./ResearchFolder";
import { exportSlideDraft, modelImage, slideBrief, type ReportMaterials } from "./ResearchReport";
import type { ReportMeta } from "./ResearchReportExport";
import { nodeTitle, snapshotFiles } from "./Snapshot";
import { boardInSnapshot, nodesOf } from "./SnapshotBoard";
import { collectStageMaterials, stageReportMeta, stageReportSources } from "./StageReport";
import { boardSidecar, readStageReview, reviewCards, stageReviewAtom } from "./StageReview";

/*
 * agent 做 PPT 用的三个工具（定义在 BuiltInToolRegistry.ts）背后的逻辑。借鉴 ppt-master 的做法，分几步走：
 * 取材料（和定格时交给 AI 的是同一份）→ 看图 → 先把提纲给用户确认 → 写整份稿子交上来。
 * 程序只核对、不替它改：格式、编号、版面有一处不合格，逐条退回，什么文件都不写；全部合格才导出。
 * 版式、字数、配色和定格出的 PPT 是同一套，导出也走同一段代码。
 *
 * 取到的材料放在内存里，程序关了就没了，重新取一次就行。只能在程序里开着这块白板时用。
 *
 * 默认讲上个节点到现在；用户可以指定从哪次定格到哪次定格（过去那一段从那次定格的快照里取，白板不用回看），
 * 也可以只讲白板上的某一片（几个分组，或者画布上选中的）。
 */

const PAGE_CHARS = 12_000;
export const IMAGES_PER_CALL = 4;
const KEPT_JOBS = 4;

interface SlideJob {
  id: string;
  root: string;
  meta: ReportMeta;
  materials: ReportMaterials;
}

const jobs = new Map<string, SlideJob>();

const STEPS = [
  "做 PPT 分四步，一步一步来：",
  "1. 读完材料：返回里有 next 时，带上同一个 job、offset 填 next 再调 prepare_slides，读到没有 next 为止。",
  `2. 看图：用 view_slide_images 看「可用图片」里的图，一次最多 ${IMAGES_PER_CALL} 张。`,
  "3. 先把提纲给用户看：讲的是哪一段（返回里的 range）、封面标题、配色、目录，每页一句话说讲什么、用哪种图示、配哪张图。用户同意或者改完再写整份稿子；用户说了直接做，就跳过这一步。",
  "4. 写整份稿子交给 export_slides：程序核对编号和版面，不合格的逐条退回、什么文件都不写，照着改完把整份再交一次；合格了才生成 PPT 和报告。",
].join("\n");

const EXPIRED = "这份材料已经不在了（程序重启过，或者之后又取了好几份）。重新调用 prepare_slides 取一次。";

const fail = (error: string) => ({ success: false as const, error });

export interface PrepareSlidesInput {
  type?: NodeType;
  title?: string;
  note?: string;
  /** 从哪次定格算起：快照的名字（2026-12-04 1030）或者节点的名字（2026-12-04 组会）。不给是上个节点 */
  from?: string;
  /** 到哪次定格为止，写法同 from。不给是到现在 */
  to?: string;
  /** 只讲这块白板上的这几个分组：分组的名字或编号，套在里面的分组一起算 */
  sections?: string[];
  /** 只讲画布上现在选中的；选中的是分组就连同里面的 */
  selected?: boolean;
  job?: string;
  offset?: number;
}

/** 写给 agent 看的一次定格：「2026-12-04 组会」（2026-12-04 10:30） */
const snapshotLabel = ({ name, manifest }: Snapshot) =>
  `「${manifest.node?.title ?? name}」（${manifest.at.slice(0, 16).replace("T", " ")}）`;

/** 快照的名字，或者节点的名字（同一天定格过几次的取最后一次）。snapshots 最新的在前 */
const findSnapshot = (snapshots: readonly Snapshot[], name: string) =>
  snapshots.find((snapshot) => snapshot.name === name.trim()) ??
  snapshots.find((snapshot) => snapshot.manifest.node?.title === name.trim());

/** 用户说的时间段对上快照；对不上的给 error，列出最近的几次定格 */
function pickRange(
  snapshots: readonly Snapshot[],
  board: string,
  input: Pick<PrepareSlidesInput, "from" | "to">,
): { error: string } | { from?: Snapshot; to?: Snapshot } {
  if (snapshots.length === 0) {
    return { error: "这个项目还没有定格过，指定不了从哪到哪。不填 from、to 就是从头讲到现在。" };
  }
  const recent = nodesOf(snapshots).slice(-8).reverse().map(snapshotLabel).join("、");
  const named = (name: string | undefined) => (name === undefined ? undefined : findSnapshot(snapshots, name));
  for (const name of [input.from, input.to]) {
    if (name !== undefined && !named(name)) {
      return {
        error: `没有叫「${name}」的定格。最近的几次：${recent || "（还没有节点）"}。名字照 list_snapshots 给的填。`,
      };
    }
  }
  const from = named(input.from);
  const to = named(input.to);
  if (from && to && from.name >= to.name) return { error: "from 要比 to 早。" };
  if (to && !boardInSnapshot(to, board)) {
    return { error: `${snapshotLabel(to)}那次定格时还没有这块白板（或者它当时叫别的名字）。` };
  }
  return { ...(from && { from }), ...(to && { to }) };
}

/**
 * 只讲的那一片：点了名的分组（名字或编号）和选中的，分组连同套在里面的。
 * 点了名却找不到的给 error，列出白板上有的分组
 */
function pickArea(
  sidecar: Pick<ResearchSidecar, "cards" | "sections">,
  sections: readonly string[],
  selected: ReadonlySet<string> | undefined,
  when: string,
): { error: string } | { area: Set<string>; sections: string[]; selected: number } {
  const roots: string[] = [];
  const matched: string[] = [];
  const unknown: string[] = [];
  for (const name of sections) {
    const found = sidecar.sections.filter((section) => section.id === name || section.title.trim() === name.trim());
    if (found.length === 0) unknown.push(name);
    for (const section of found) {
      roots.push(section.id);
      matched.push(section.title || section.id);
    }
  }
  if (unknown.length > 0) {
    const titles = sidecar.sections.map((section) => section.title).filter(Boolean);
    return {
      error: `${when}白板上没有叫「${unknown.join("」「")}」的分组。${
        titles.length > 0 ? `有的分组：${titles.slice(0, 40).join("、")}。` : "白板上没有分组。"
      }`,
    };
  }
  const exists = new Set([...sidecar.cards, ...sidecar.sections].map((item) => item.id));
  const picked = [...(selected ?? [])].filter((id) => exists.has(id));
  if (selected && picked.length === 0) return { error: `选中的那些${when}还不在白板上。` };
  const children = new Map(sidecar.sections.map((section) => [section.id, section.children]));
  const area = new Set<string>();
  const add = (id: string) => {
    if (area.has(id)) return;
    area.add(id);
    for (const child of children.get(id) ?? []) add(child);
  };
  for (const id of [...roots, ...picked]) add(id);
  return { area, sections: matched, selected: picked.length };
}

/**
 * 取做 PPT 的材料。不带 job 是重新取：和定格时一样，这段时间的改动、记录、别的白板和论文在前，
 * 这块白板上其余的内容当背景，图片一起取好；带 job 是接着读那一份的下一页。
 * 只讲某一片时，这一片以外的卡片不当重点也不当背景，别的白板、论文和笔记不取；原话和手记照样取。
 */
export async function prepareSlides(project: Project, input: PrepareSlidesInput) {
  if (input.job !== undefined) {
    const job = jobs.get(input.job);
    return job ? materialsPage(job, input.offset ?? 0) : fail(EXPIRED);
  }
  const root = ResearchFolder.getRoot();
  if (!root) return fail("还没有选研究文件夹，请用户先在程序里选一个。");
  if (project.uri.scheme !== "file" || !ResearchFolder.isInside(project.uri.fsPath, root)) {
    return fail("这块白板不在研究文件夹里，做不了汇报。请用户把它存进研究文件夹再试。");
  }
  const file = ResearchFolder.toRelative(project.uri.fsPath, root);
  let range: { from?: Snapshot; to?: Snapshot } = {};
  let snapshots: Snapshot[] = [];
  if (input.from !== undefined || input.to !== undefined) {
    snapshots = await listSnapshots(snapshotFiles, root);
    const picked = pickRange(snapshots, file, input);
    if ("error" in picked) return fail(picked.error);
    range = picked;
  }
  const { from, to } = range;
  // 整理时画布上压暗、描边的那些会截进分组截图里；用户在整理，按钮也就在手边。过去那一段不截眼前的白板
  if (!to && store.get(stageReviewAtom)?.project === project) {
    return fail(
      "用户正在「阶段回顾」里整理这块白板。请用户直接点那里的「保存快照并生成汇报」，或者先退出整理再让你做。",
    );
  }
  const selected = input.selected
    ? new Set(project.stageManager.getSelectedEntities().map((entity) => entity.uuid))
    : undefined;
  if (selected?.size === 0) {
    return fail("画布上什么都没选中。请用户先在白板上选中要讲的那一片，再让你做。");
  }

  let past: Project | undefined;
  if (to) {
    const { loadSnapshotBoard } = await import("./LookbackBoard");
    try {
      past = await loadSnapshotBoard(root, file, snapshots, to);
    } catch (error) {
      return fail(`读不出${snapshotLabel(to)}那次定格时的白板：${reportErrorText(error)}`);
    }
    if (!past) return fail(`${snapshotLabel(to)}那次定格时的白板打不开：文件读不出来，或者用户没同意升级旧格式。`);
  }
  try {
    return await collectSlides(
      project,
      input,
      root,
      file,
      { from, to: to && past && { snapshot: to, board: past } },
      selected,
    );
  } finally {
    await past?.dispose();
  }
}

async function collectSlides(
  project: Project,
  input: PrepareSlidesInput,
  root: string,
  file: string,
  range: { from?: Snapshot; to?: { snapshot: Snapshot; board: Project } },
  selected: ReadonlySet<string> | undefined,
) {
  const { from, to } = range;
  const when = to ? `${snapshotLabel(to.snapshot)}那次定格时，` : "";
  let area: Extract<ReturnType<typeof pickArea>, { area: Set<string> }> | undefined;
  const sidecar = boardSidecar({ project: to?.board ?? project, root, board: file });
  if (input.sections?.length || selected) {
    const picked = pickArea(sidecar, input.sections ?? [], selected, when);
    if ("error" in picked) return fail(picked.error);
    area = picked;
  }

  const type = input.type ?? to?.snapshot.manifest.node?.type ?? "meeting";
  const { state, baseBoard } = await readStageReview(project, type, input.note, range);
  const cards = reviewCards(state, baseBoard).filter((item) => !area || area.area.has(item.id));
  const others = area ? [] : state.others;
  const all = [...cards, ...state.records, ...others];
  const picked = all.filter((item) => !state.dropped.has(item.id));
  // 这一片以外的：当成去掉的交给取材料那一步，就不当背景、不配图、不截图
  const outside = area
    ? [...sidecar.cards, ...sidecar.sections].map((item) => item.id).filter((id) => !area.area.has(id))
    : [];
  const now = new Date();
  const until = to?.snapshot.manifest.at ?? localTime(now);
  const title =
    input.title?.trim() ||
    (to ? (to.snapshot.manifest.node?.title ?? nodeTitle(type, new Date(until))) : nodeTitle(type, now));
  const meta = stageReportMeta(state, title, type, until, to?.snapshot.name);
  const { input: source, io } = stageReportSources(
    { ...state, dropped: new Set([...state.dropped, ...outside]) },
    picked,
    title,
    state.note,
    { recordsStay: true, ...(to && { until }) },
  );
  const materials = await collectStageMaterials(source, io);
  const skip = all.filter((item) => state.dropped.has(item.id)).map((item) => item.title);
  const job: SlideJob = { id: crypto.randomUUID(), root, meta, materials };
  jobs.set(job.id, job);
  for (const id of [...jobs.keys()].slice(0, -KEPT_JOBS)) jobs.delete(id);
  const quiet = cards.length + state.records.length + others.length === 0;
  return {
    ...materialsPage(job, 0),
    range: {
      from: state.base ? snapshotLabel(state.base) : "项目里最早的时候（白板上的都算新加的）",
      to: to ? snapshotLabel(to.snapshot) : "现在",
    },
    ...(area && { area: { sections: area.sections, selected: area.selected } }),
    ...(quiet && {
      hint: `这段时间${area ? "这一片" : "这块白板上"}没有新加、改过、标记过的卡片，也没有手记${
        area ? "" : "和别的记录"
      }，材料里只有白板${to ? "当时" : "现在"}的样子。${
        to || from ? "" : "用户要讲的如果是已经定格过的那一段，用 list_snapshots 找到那次定格，to 填它的名字再取一次。"
      }`,
    }),
    steps: STEPS,
    brief: slideBrief(materials, { meta, skip }),
  };
}

function materialsPage(job: SlideJob, offset: number) {
  const { evidence, images } = job.materials;
  if (!Number.isInteger(offset) || offset < 0 || (offset > 0 && offset >= evidence.length)) {
    return fail(`offset 要在 0 到 ${Math.max(0, evidence.length - 1)} 之间。`);
  }
  const page: { id: string; label: string; text: string }[] = [];
  let used = 0;
  let index = offset;
  for (; index < evidence.length; index++) {
    const { id, label, text } = evidence[index];
    if (page.length > 0 && used + label.length + text.length > PAGE_CHARS) break;
    page.push({ id, label, text });
    used += label.length + text.length;
  }
  return {
    success: true as const,
    job: job.id,
    total: evidence.length,
    materials: page,
    ...(index < evidence.length && { next: index }),
    // 图片清单只在第一页给一次
    ...(offset === 0 && {
      images: images.map(({ id, sourceId }) => ({ id, sourceId, label: labelOf(job, sourceId) })),
    }),
  };
}

const labelOf = (job: SlideJob, sourceId: string) =>
  job.materials.evidence.find((item) => item.id === sourceId)?.label ?? "";

/** 给 agent 看图：缩到最长边 1024 的 JPEG，一次最多 4 张。不给 ids 是从第一张起 */
export async function viewSlideImages(input: { job: string; ids?: string[] }) {
  const job = jobs.get(input.job);
  if (!job) return fail(EXPIRED);
  const all = job.materials.images;
  const ids = input.ids?.length ? input.ids : all.slice(0, IMAGES_PER_CALL).map((image) => image.id);
  const unknown = ids.filter((id) => !all.some((image) => image.id === id));
  if (unknown.length)
    return fail(
      `${unknown.join("、")} 不是可用图片的编号；可用的是 ${all.map(({ id }) => id).join("、") || "（没有图片）"}。`,
    );
  const shown = all.filter((image) => ids.includes(image.id)).slice(0, IMAGES_PER_CALL);
  const modelImages = [];
  for (const image of shown) {
    const url = await modelImage(image.bytes);
    modelImages.push({ id: image.id, mediaType: "image/jpeg", data: url.slice(url.indexOf(",") + 1) });
  }
  const seen = new Set(shown.map(({ id }) => id));
  return {
    success: true as const,
    images: shown.map(({ id, sourceId }) => ({ id, sourceId, label: labelOf(job, sourceId) })),
    notShown: all.filter(({ id }) => !seen.has(id)).map(({ id }) => id),
    modelImages,
  };
}

/** 交稿：核对不过的逐条退回；过了导出到 汇报/<名字>/，在标签页里打开报告，活动记录里记一笔 */
export async function exportSlides(input: { job: string; draft: unknown; clip?: boolean }) {
  const job = jobs.get(input.job);
  if (!job) return fail(EXPIRED);
  let result;
  try {
    result = await exportSlideDraft({ root: job.root, meta: job.meta }, job.materials, input.draft, input.clip);
  } catch (error) {
    return fail(`导出没有成功：${reportErrorText(error)}`);
  }
  if ("problems" in result) {
    return {
      success: false as const,
      problems: result.problems,
      next: "照着改，改完把整份稿子再交一次。实在改不短时可以带上 clip: true，程序截短并在待核对项里写明。",
    };
  }
  noteSummary(job.root, result.markdownPath, {
    ...(job.meta.since && { since: job.meta.since }),
    until: job.meta.until,
    ...(job.meta.snapshot && { snapshot: job.meta.snapshot }),
  });
  void flushActivityLog();
  const { openDocumentFile } = await import("./DocumentTab");
  await openDocumentFile(result.markdownPath);
  return {
    success: true as const,
    pptx: result.pptxPath,
    report: result.markdownPath,
    folder: result.directory,
    warnings: result.warnings,
    next: "告诉用户 PPT 和报告放在哪（报告已经在标签页里打开）；warnings 里的是讲之前要核对的地方，挑要紧的说。",
  };
}
