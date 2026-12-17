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
 * 也可以只讲白板上的某一片：一张卡片和顺着连线从它连出去的整支、几个分组，或者画布上选中的。
 * 点了某一片时，这一片里的卡片全都当要讲的交出去，不看是不是这段时间改过的。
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
  "做 PPT 分四步，一步一步来（完整的规范在 read_skill 的 meeting-slides 里，没读过先读）：",
  "1. 读完材料：返回里有 next 时，带上同一个 job、offset 填 next 再调 prepare_slides，读到没有 next 为止。",
  `2. 看图：用 view_slide_images 把「可用图片」里的图都看一遍，一次最多 ${IMAGES_PER_CALL} 张。`,
  "3. 先把提纲给用户看：讲的是哪一段（返回里的 range）、哪一片（返回里的 area）、封面标题、配色、目录，每页一句话说讲什么、用哪种图示、配哪张图。用户同意或者改完再写整份稿子；用户说了直接做，就跳过这一步。",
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
  /** 只讲这几张卡片和顺着连线从它们连出去的整支：卡片的标题或编号 */
  cards?: string[];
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

type Board = Pick<ResearchSidecar, "cards" | "sections" | "edges" | "hyperedges">;

const sameName = (title: string, name: string) => title.trim().toLowerCase() === name.trim().toLowerCase();

/** 点名的是哪张卡片：先认编号和一字不差的标题；没有的话认标题里带这几个字的，只有一张时才算 */
function namedCards(board: Board, name: string): { found: string[] } | { several: string[] } {
  const exact = board.cards.filter((card) => card.id === name || (card.title && sameName(card.title, name)));
  if (exact.length > 0) return { found: exact.map((card) => card.id) };
  const key = name.trim().toLowerCase();
  const loose = key ? board.cards.filter((card) => card.title.toLowerCase().includes(key)) : [];
  return loose.length > 1 ? { several: loose.map((card) => card.title) } : { found: loose.map((card) => card.id) };
}

/**
 * 从一张卡片顺着连线连出去的整支：箭头指向的一路跟下去，碰到分组连同里面的，
 * 不分方向的连线（一条线连着好几张）连着的也算。
 * 这张卡片一条往外的线都没有、只有指向它的（有人习惯把箭头画向主题），就反过来跟指向它的那些
 */
function branchOf(board: Board, root: string): Set<string> {
  const children = new Map(board.sections.map((section) => [section.id, section.children]));
  const walk = (next: (id: string) => string[]) => {
    const seen = new Set<string>();
    const queue = [root];
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push(...(children.get(id) ?? []), ...next(id));
      for (const hyperedge of board.hyperedges) {
        if (hyperedge.members.includes(id)) queue.push(...hyperedge.members);
      }
    }
    return seen;
  };
  const down = walk((id) => board.edges.filter((edge) => edge.from === id).map((edge) => edge.to));
  if (down.size > 1) return down;
  return walk((id) => board.edges.filter((edge) => edge.to === id).map((edge) => edge.from));
}

/**
 * 只讲的那一片：点了名的卡片各带它连出去的整支，点了名的分组连同套在里面的，再加上选中的。
 * 名字写在 cards 里先当卡片找、找不到再当分组，写在 sections 里反过来：AI 分不清是哪种时两边都认。
 * 找不到的给 error，列出白板上有的分组和带头的卡片
 */
function pickArea(
  board: Board,
  names: { sections: readonly string[]; cards: readonly string[] },
  selected: ReadonlySet<string> | undefined,
  when: string,
): { error: string } | { area: Set<string>; sections: string[]; cards: string[]; selected: number } {
  const titleOf = (id: string) =>
    board.cards.find((card) => card.id === id)?.title ||
    board.sections.find((section) => section.id === id)?.title ||
    id;
  const sectionsNamed = (name: string) =>
    board.sections
      .filter((section) => section.id === name || (section.title && sameName(section.title, name)))
      .map((section) => section.id);
  const roots = { sections: new Set<string>(), cards: new Set<string>() };
  const unknown: string[] = [];
  const several: string[] = [];
  const resolve = (name: string, cardFirst: boolean) => {
    const asSections = sectionsNamed(name);
    if (!cardFirst && asSections.length > 0) return asSections.forEach((id) => roots.sections.add(id));
    const asCards = namedCards(board, name);
    if ("found" in asCards && asCards.found.length > 0) return asCards.found.forEach((id) => roots.cards.add(id));
    if (asSections.length > 0) return asSections.forEach((id) => roots.sections.add(id));
    if ("several" in asCards) {
      several.push(`「${name}」对得上好几张卡片：${asCards.several.slice(0, 12).join("、")}`);
    } else {
      unknown.push(name);
    }
  };
  for (const name of names.cards) resolve(name, true);
  for (const name of names.sections) resolve(name, false);
  if (several.length > 0) return { error: `${several.join("；")}。填完整的标题，或者填卡片的编号。` };
  if (unknown.length > 0) {
    const groups = board.sections.map((section) => section.title).filter(Boolean);
    // 带头的卡片：有线连出去、自己不被别的卡片指着的，多半是一支的起点
    const pointed = new Set(board.edges.map((edge) => edge.to));
    const heads = board.cards
      .filter((card) => card.title && !pointed.has(card.id) && board.edges.some((edge) => edge.from === card.id))
      .map((card) => card.title);
    return {
      error: [
        `${when}白板上没有叫「${unknown.join("」「")}」的卡片或分组。`,
        groups.length > 0 ? `有的分组：${groups.slice(0, 40).join("、")}。` : "白板上没有分组。",
        heads.length > 0 && `有线连出去的带头卡片：${heads.slice(0, 40).join("、")}。`,
        "照白板上的标题填；还找不到就用 dump_workspace 看整块白板。",
      ]
        .filter(Boolean)
        .join(""),
    };
  }
  const exists = new Set([...board.cards, ...board.sections].map((item) => item.id));
  const picked = [...(selected ?? [])].filter((id) => exists.has(id));
  if (selected && picked.length === 0) return { error: `选中的那些${when}还不在白板上。` };
  const children = new Map(board.sections.map((section) => [section.id, section.children]));
  const area = new Set<string>();
  const add = (id: string) => {
    if (area.has(id) || !exists.has(id)) return;
    area.add(id);
    for (const child of children.get(id) ?? []) add(child);
  };
  for (const id of [...roots.sections, ...picked]) add(id);
  for (const root of roots.cards) for (const id of branchOf(board, root)) add(id);
  return {
    area,
    sections: [...roots.sections].map(titleOf),
    cards: [...roots.cards].map(titleOf),
    selected: picked.length,
  };
}

/**
 * 取做 PPT 的材料。不带 job 是重新取：和定格时一样，这段时间的改动、记录、别的白板和论文在前，
 * 这块白板上其余的内容当背景，图片一起取好；带 job 是接着读那一份的下一页。
 * 只讲某一片时，这一片里的卡片全都当要讲的（不看这段时间改没改过），这一片以外的卡片不当重点也不当背景，
 * 别的白板、论文和笔记不取；原话和手记照样取。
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
  if (input.sections?.length || input.cards?.length || selected) {
    const picked = pickArea(sidecar, { sections: input.sections ?? [], cards: input.cards ?? [] }, selected, when);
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
    { recordsStay: true, ...(to && { until }), ...(area && { focus: [...area.area] }) },
  );
  const materials = await collectStageMaterials(source, io);
  const skip = all.filter((item) => state.dropped.has(item.id)).map((item) => item.title);
  const job: SlideJob = { id: crypto.randomUUID(), root, meta, materials };
  jobs.set(job.id, job);
  for (const id of [...jobs.keys()].slice(0, -KEPT_JOBS)) jobs.delete(id);
  // 点了某一片时这一片本身就是要讲的，不提「这段时间没有改动」
  const quiet = !area && cards.length + state.records.length + others.length === 0;
  const inArea = area ? sidecar.cards.filter((card) => area.area.has(card.id)) : [];
  return {
    ...materialsPage(job, 0),
    range: {
      from: state.base ? snapshotLabel(state.base) : "项目里最早的时候（白板上的都算新加的）",
      to: to ? snapshotLabel(to.snapshot) : "现在",
    },
    ...(area && {
      area: {
        ...(area.cards.length > 0 && { cards: area.cards }),
        ...(area.sections.length > 0 && { sections: area.sections }),
        ...(area.selected > 0 && { selected: area.selected }),
        count: inArea.length,
        titles: inArea.map((card) => card.title || "（没有标题）").slice(0, 60),
        note: `这一片一共 ${inArea.length} 张卡片，都在材料里，全都是用户点名要讲的，不看是不是这段时间改过的；这一片以外的没有取。${
          area.cards.length > 0 ? "点名的卡片是顺着连线取的整支；" : ""
        }把 titles 给用户看一眼，少了哪一支请用户说。`,
      },
    }),
    ...(quiet && {
      hint: `这段时间这块白板上没有新加、改过、标记过的卡片，也没有手记和别的记录，材料里只有白板${
        to ? "当时" : "现在"
      }的样子。${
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

/** 交稿：核对不过的逐条退回；过了导出到 汇报/<名字>/，在标签页里打开报告和 PPT 预览，活动记录里记一笔 */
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
  await openDocumentFile(result.pptxPath);
  return {
    success: true as const,
    pptx: result.pptxPath,
    report: result.markdownPath,
    folder: result.directory,
    warnings: result.warnings,
    next: "告诉用户 PPT 和报告放在哪（都已经在标签页里打开，PPT 那一页是预览，可以直接翻看）；warnings 里的是讲之前要核对的地方，挑要紧的说。",
  };
}
