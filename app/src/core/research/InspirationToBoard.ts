import { Project, ProjectState } from "@/core/Project";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { InspirationCardNode } from "@/core/stage/stageObject/entity/InspirationCardNode";
import { TabWorkspace } from "@/core/TabWorkspace";
import { activeTabAtom, store, tabsAtom } from "@/state";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import i18next from "i18next";
import { toast } from "sonner";
import { URI } from "vscode-uri";
import { trackActivityBoards } from "./ActivityLog";
import { boardName, openBoards, resolveBoard, type BoardChoice } from "./BoardPicker";
import { documentText } from "./DocumentTab";
import { makeImageThumbnail } from "./FileCardContent";
import {
  clearInspirationPlaced,
  INSPIRATION_CHANGED_EVENT,
  syncBoardPlacements,
  type Inspiration,
  type InspirationPlacement,
} from "./Inspiration";
import { describeSource } from "./InspirationLinks";
import { LINK_PREVIEW_EVENT, linkPreviewState, loadLinkPreview } from "./InspirationPreview";
import { readProjectImage } from "./NodeRecordMedia";
import { nudgeEntitiesOutOfOverlap } from "./OverlapResolver";
import { findBoardAtClientPoint, resolveDropTarget } from "./ResearchDrop";
import { ResearchFolder } from "./ResearchFolder";

const CARD_SIZE = new Vector(InspirationCardNode.width, InspirationCardNode.height);
/** 封面最长边：卡片上画出来宽 280，放大两倍看也不糊 */
const COVER_MAX_SIDE = 640;
/** 白板改完停这么久再去和灵感库对，拖动、连着删几张时不必每一下都读写一遍灵感库 */
const SYNC_DELAY_MS = 300;

const text = (key: string, options?: Record<string, unknown>) =>
  i18next.t(`inspiration.${key}`, { ns: "research", ...options, interpolation: { escapeValue: false } });

/** 白板文件相对项目文件夹的路径；草稿、项目外的白板记成 "" */
function storedBoardPath(project: Project): string {
  if (project.isDraft || project.uri.scheme !== "file") return "";
  const path = project.uri.fsPath;
  return ResearchFolder.isInside(path) ? ResearchFolder.toRelative(path) : "";
}

const escapeLinkText = (value: string) => value.replace(/[[\]\\]/g, (match) => `\\${match}`);

/** 卡片的备注：出处、原文、标签、相关链接。白板的 AI 文字版会带上，AI 也就看得到 */
export function inspirationBoardNotes(item: Inspiration): string {
  const lines: string[] = [];
  if (item.source) {
    const source = describeSource(item.source, text);
    const label = [source.name, source.detail, source.time].filter(Boolean).join(" · ");
    lines.push(`${text("board.source")}${source.href ? `[${escapeLinkText(label)}](${source.href})` : label}`);
    if (item.source.quote) lines.push("", ...item.source.quote.split(/\r?\n/).map((line) => `> ${line}`));
  }
  if (item.tags.length) lines.push("", `${text("board.tags")}${item.tags.map((tag) => `#${tag}`).join(" ")}`);
  if (item.links.length) {
    lines.push("", text("board.links"));
    for (const link of item.links) lines.push(`- [${escapeLinkText(link.title || link.url)}](${link.url})`);
  }
  return lines.join("\n").trim();
}

/** 出处（网页、视频）或第一个相关链接：卡片的封面从它来 */
function previewUrl(item: Inspiration): string | undefined {
  const source = item.source;
  return (source && (source.kind === "web" || source.kind === "video") ? source.ref : "") || item.links[0]?.url;
}

/** 卡片底下那行出处：「Study With Me · YouTube · 1:30」。网页没写标题时用取到的网页标题 */
export function inspirationSourceLine(root: string, item: Inspiration): string {
  if (!item.source) return "";
  const url = previewUrl(item);
  const state = item.source.title || !url ? undefined : linkPreviewState(root, url);
  const title = state?.status === "ready" ? state.preview.title : "";
  const source = describeSource(title ? { ...item.source, title } : item.source, text);
  return [source.name, source.detail, source.time].filter(Boolean).join(" · ");
}

/** 白板卡片上抄的那一份。卡片没写字时用出处或第一个链接当标题 */
export function inspirationCardFields(root: string, item: Inspiration) {
  return {
    inspirationId: item.id,
    kind: item.kind,
    text: item.text || item.source?.title || item.links[0]?.title || item.links[0]?.url || "",
    source: inspirationSourceLine(root, item),
    tags: [...item.tags],
    notes: inspirationBoardNotes(item),
    done: item.done,
  };
}

/**
 * 封面用哪张图（项目里的相对路径）：卡片自己的第一张图，没有就用网页、视频的封面，和灵感库里一样。
 * 没有封面是 ""；网页封面还在取、或者这次打开程序还没取过时是 undefined，先不动卡片上的
 */
export function inspirationCoverPath(root: string, item: Inspiration): string | undefined {
  if (item.images.length) return item.images[0].path;
  const url = previewUrl(item);
  if (!url) return "";
  const state = linkPreviewState(root, url);
  if (!state || state.status === "loading") return undefined;
  return state.status === "ready" ? (state.preview.image?.path ?? "") : "";
}

async function coverAttachment(project: Project, root: string, path: string): Promise<string> {
  const image = await readProjectImage(root, path);
  const { thumbnail } = await makeImageThumbnail(
    new Blob([new Uint8Array(image.bytes)], { type: image.type }),
    COVER_MAX_SIDE,
  );
  return project.addAttachment(thumbnail);
}

/** 封面还不知道时去取一次（先读存在项目里的，没有才联网）；取到了 LINK_PREVIEW_EVENT 会让白板再对一遍 */
function fetchCoverLater(root: string, item: Inspiration) {
  const url = previewUrl(item);
  if (url && !item.images.length && !linkPreviewState(root, url)) void loadLinkPreview(root, url);
}

/**
 * 在白板上放一张灵感卡片：封面、种类、文字、出处、标签都在这一张卡上。
 * 落在分组框里就算进那个框；放好以后和灵感库对一遍，这张卡就记成「已上白板」
 */
async function placeCard(root: string, item: Inspiration, project: Project, topLeft: Vector, nudge: boolean) {
  // 先把封面做好，读不了图就整张卡都不放，免得放了个半截的
  const coverOf = inspirationCoverPath(root, item);
  const attachmentId = coverOf ? await coverAttachment(project, root, coverOf) : "";
  const node = new InspirationCardNode(project, {
    ...inspirationCardFields(root, item),
    attachmentId,
    coverOf: coverOf ?? "",
    collisionBox: new CollisionBox([new Rectangle(topLeft, CARD_SIZE)]),
  });
  project.stageManager.add(node);
  if (nudge) nudgeEntitiesOutOfOverlap(project, [node]);
  const section = project.sectionMethods.getSectionsByInnerLocation(node.geometryCenter)[0];
  if (section) project.stageManager.goInSection([node], section);
  // 只有 recordStep 会把工程标成未保存，自动保存才会存它
  project.historyManager.recordStep();
  if (coverOf === undefined) fetchCoverLater(root, item);
  await syncInspirationBoard(project, root);
}

/**
 * 把一张灵感卡发到用户在菜单里选的那块白板：摆在它当前视野中间，挤开压住的卡片。
 * 那块白板没打开就先在后台打开，不把用户从眼前的页面带走。卡片留在库里，标成已上白板。
 */
export async function sendInspirationToBoard(root: string, item: Inspiration, board: BoardChoice): Promise<boolean> {
  const project = await resolveBoard(board);
  if (!project || project.closing) {
    toast.warning(documentText("toBoard.boardGone", { board: board.name }));
    return false;
  }
  // 后台刚打开的白板，先让活动记录记下修改前的基准，免得新加的节点被算进初始状态里漏记
  trackActivityBoards(store.get(tabsAtom).filter((tab): tab is Project => tab instanceof Project && !tab.closing));
  await placeCard(root, item, project, project.camera.location.subtract(CARD_SIZE.multiply(0.5)), true);
  toast.success(documentText("toBoard.sent", { board: boardName(project) }), {
    action: { label: documentText("toBoard.show"), onClick: () => TabWorkspace.focus(project.id) },
  });
  return true;
}

/** 鼠标下面是不是一块白板（和灵感库分屏时）。拖卡片时只有这时才提示、才放上去 */
export const isBoardAtClientPoint = (clientX: number, clientY: number) => !!findBoardAtClientPoint(clientX, clientY);

/** 从灵感库把卡片拖到白板上：鼠标下面有白板就落在鼠标位置，否则放到当前白板的视野中心 */
export async function dropInspirationAtClientPoint(
  root: string,
  item: Inspiration,
  clientX: number,
  clientY: number,
): Promise<boolean> {
  const target = resolveDropTarget(clientX, clientY);
  if (!target) {
    toast.warning(i18next.t("drop.noBoard", { ns: "research" }));
    return false;
  }
  const { project, worldPos } = target;
  if (store.get(activeTabAtom) !== project) TabWorkspace.focus(project.id);
  await placeCard(root, item, project, worldPos, false);
  return true;
}

/*
 * 白板和灵感库对上：
 * - 白板上的灵感卡片删掉了（撤销放上去那一步也算），灵感库里这块白板的「已上白板」记录跟着去掉；撤销删除、粘贴出来的补上。
 * - 灵感库里改了卡片（文字、标签、图……），白板上的卡片跟着改。
 * 白板改了（停手一会儿）、灵感库变了、网页封面取到了、白板刚打开时各对一次。只读的回看白板不对。
 */

/** 每块白板上以前见过的节点：草稿没有路径，靠这个认出哪些记录是这块白板的 */
const seenNodes = new WeakMap<Project, Set<string>>();

/** 和灵感库对一遍这块白板，见上面。没有项目文件夹时什么都不做 */
export async function syncInspirationBoard(project: Project, root = ResearchFolder.getRoot()): Promise<void> {
  if (!root || project.closing) return;
  const cards = project.stageManager.getInspirationCardNodes();
  const present = new Set(project.stage.map((object) => object.uuid));
  const seen = seenNodes.get(project) ?? new Set<string>();
  seenNodes.set(project, seen);
  const items = await syncBoardPlacements(root, {
    board: boardName(project),
    path: storedBoardPath(project),
    cards: cards.map((card) => ({ inspirationId: card.inspirationId, nodeId: card.uuid })),
    has: (nodeId) => present.has(nodeId),
    had: (nodeId) => seen.has(nodeId),
  });
  for (const card of cards) seen.add(card.uuid);
  for (const item of items)
    for (const placement of item.placed) if (present.has(placement.nodeId)) seen.add(placement.nodeId);
  if (!project.closing) await refreshCards(project, root, items);
}

/** 灵感库里改了的，白板上的卡片跟着改。不记进撤销：撤销的是用户在白板上做的事；只标成未保存，让自动保存存下来 */
async function refreshCards(project: Project, root: string, items: Inspiration[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  let changed = false;
  for (const card of project.stageManager.getInspirationCardNodes()) {
    const item = byId.get(card.inspirationId);
    if (!item) continue;
    const fields = inspirationCardFields(root, item);
    if (
      card.kind !== fields.kind ||
      card.text !== fields.text ||
      card.source !== fields.source ||
      card.notes !== fields.notes ||
      card.done !== fields.done ||
      card.tags.join("\n") !== fields.tags.join("\n")
    ) {
      Object.assign(card, fields);
      changed = true;
    }
    const cover = inspirationCoverPath(root, item);
    if (cover === undefined) {
      if (!card.attachmentId) fetchCoverLater(root, item);
      continue;
    }
    if (cover === card.coverOf) continue;
    card.coverOf = cover;
    card.attachmentId = cover
      ? await coverAttachment(project, root, cover).catch((error: unknown) => {
          // 图读不了就不放封面，说一声；记下是哪张图，不每次都再试
          toast.warning(text("board.coverFailed", { reason: error instanceof Error ? error.message : String(error) }));
          return "";
        })
      : "";
    changed = true;
  }
  if (changed && !project.closing) project.projectState = ProjectState.Unsaved;
}

const tracked = new Map<Project, () => void>();
const timers = new Map<Project, ReturnType<typeof setTimeout>>();
const running = new Map<Project, Promise<void>>();

function reportSyncError(error: unknown) {
  // 灵感库文件坏了之类，每改一下白板都会遇到：同一条提示只留一个
  void import("./InspirationCard").then(({ inspirationErrorText }) =>
    toast.error(text("board.syncFailed", { reason: inspirationErrorText(error) }), { id: "inspiration-board-sync" }),
  );
}

function schedule(project: Project) {
  clearTimeout(timers.get(project));
  timers.set(
    project,
    setTimeout(() => {
      timers.delete(project);
      if (!tracked.has(project)) return;
      // 一块白板同时只对一遍，免得两次交叉
      const next = (running.get(project) ?? Promise.resolve())
        .then(() => syncInspirationBoard(project))
        .catch(reportSyncError);
      running.set(project, next);
      void next.then(() => {
        if (running.get(project) === next) running.delete(project);
      });
    }, SYNC_DELAY_MS),
  );
}

const scheduleAll = () => tracked.forEach((_, project) => schedule(project));

/** 程序启动时调一次：灵感库变了、网页封面取到了，开着的白板都对一遍。返回的函数用来停掉 */
export function startInspirationBoardSync(): () => void {
  window.addEventListener(INSPIRATION_CHANGED_EVENT, scheduleAll);
  window.addEventListener(LINK_PREVIEW_EVENT, scheduleAll);
  return () => {
    window.removeEventListener(INSPIRATION_CHANGED_EVENT, scheduleAll);
    window.removeEventListener(LINK_PREVIEW_EVENT, scheduleAll);
    trackInspirationBoards([]);
  };
}

/** 开着的白板变了（开了一块、关了一块）时调：新开的先对一遍，之后它一改就对；关掉的不再管 */
export function trackInspirationBoards(boards: readonly Project[]): void {
  const editable = boards.filter((board) => !board.closing && !board.tabName);
  for (const [project, stop] of tracked) {
    if (editable.includes(project)) continue;
    stop();
    tracked.delete(project);
  }
  for (const project of editable) {
    if (tracked.has(project)) continue;
    const changed = () => schedule(project);
    project.on("stage-commit", changed);
    project.on("history-change", changed);
    tracked.set(project, () => {
      project.off("stage-commit", changed);
      project.off("history-change", changed);
      clearTimeout(timers.get(project));
      timers.delete(project);
    });
    schedule(project);
  }
}

/**
 * 「已上白板」里点白板名：打开那块白板，对准当时生成的节点。
 * 节点已经被删了就提示一句，可以把卡片标回待整理。
 */
export async function revealPlacedInspiration(
  root: string,
  item: Inspiration,
  placement: InspirationPlacement,
): Promise<void> {
  let project: Project | undefined;
  if (placement.path) {
    const { onOpenFile } = await import("@/core/service/GlobalMenu");
    project = await onOpenFile(URI.file(ResearchFolder.toAbsolute(placement.path)), "Inspiration");
  } else {
    // 还没存过的草稿只能在开着的白板里找
    project = openBoards().find((board) =>
      board.stageManager.getEntities().some((entity) => entity.uuid === placement.nodeId),
    );
    if (project) TabWorkspace.focus(project.id);
  }
  const found = project?.stageManager.getEntities().some((entity) => entity.uuid === placement.nodeId);
  if (!project || !found) {
    toast.warning(text(project ? "nodeGone" : "boardGone", { board: placement.board }), {
      action: {
        label: text("unplace"),
        // InspirationCard 引用了这个文件，提示函数用到时再加载，免得互相引用
        onClick: () =>
          void clearInspirationPlaced(root, item.id).catch(async (error) =>
            (await import("./InspirationCard")).showInspirationError(error),
          ),
      },
    });
    return;
  }
  const { focusCard } = await import("./ReportLinks");
  await focusCard(project, placement.nodeId);
}
