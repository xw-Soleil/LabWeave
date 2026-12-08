import { Project } from "@/core/Project";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import { DetailsManager } from "@/core/stage/stageObject/tools/entityDetailsManager";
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
import {
  clearInspirationPlaced,
  markInspirationPlaced,
  type Inspiration,
  type InspirationPlacement,
} from "./Inspiration";
import { describeSource, parseWebUrl, urlAtTime } from "./InspirationLinks";
import { readProjectImage } from "./NodeRecordMedia";
import { nudgeEntitiesOutOfOverlap } from "./OverlapResolver";
import { findBoardAtClientPoint, resolveDropTarget } from "./ResearchDrop";
import { ResearchFolder } from "./ResearchFolder";

// 和从别的程序拖一段文字进来生成的文本节点一样大：宽度定住，文字多了往下长
const CARD_SIZE = new Vector(300, 150);
const GAP = 24;
const IMAGE_SIZE = 300;

const text = (key: string, options?: Record<string, unknown>) =>
  i18next.t(`inspiration.${key}`, { ns: "research", ...options, interpolation: { escapeValue: false } });

/** 白板文件相对项目文件夹的路径；草稿、项目外的白板记成 "" */
function storedBoardPath(project: Project): string {
  if (project.isDraft || project.uri.scheme !== "file") return "";
  const path = project.uri.fsPath;
  return ResearchFolder.isInside(path) ? ResearchFolder.toRelative(path) : "";
}

const escapeLinkText = (value: string) => value.replace(/[[\]\\]/g, (match) => `\\${match}`);

/** 节点备注：出处、原文、标签、相关链接。白板的 AI 文字版会带上备注，AI 也就看得到 */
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

/** 卡片上带的网页、视频：出处在前，相关链接在后 */
function webLinks(item: Inspiration): { title: string; url: string }[] {
  const links: { title: string; url: string }[] = [];
  // 链接节点双击就交给系统打开，所以只收 http(s)；灵感库文件里写的别的地址（file: 等）不上白板
  const add = (link: { title: string; url: string }) => {
    if (parseWebUrl(link.url) && !links.some((other) => other.url === link.url)) links.push(link);
  };
  const source = item.source;
  if (source && (source.kind === "web" || source.kind === "video") && source.ref) {
    const described = describeSource(source, text);
    add({ title: source.title || described.name, url: urlAtTime(source.ref, source.time) });
  }
  for (const link of item.links) add(link);
  return links;
}

/**
 * 在白板上生成这张卡：文字节点；有图的在它下面排开图片节点；有链接的在右边生成链接节点。
 * 落在分组框里就算进那个框，并记下它去了哪
 */
async function placeCard(root: string, item: Inspiration, project: Project, topLeft: Vector, nudge: boolean) {
  // 先把图都读出来，读不了就整张卡都不放，免得放了一半
  const images = await Promise.all(item.images.map((image) => readProjectImage(root, image.path)));
  const notes = inspirationBoardNotes(item);
  const node = new TextNode(project, {
    text: item.text || item.source?.title || item.links[0]?.title || item.links[0]?.url || text("board.untitled"),
    details: notes ? DetailsManager.markdownToDetails(notes) : [],
    collisionBox: new CollisionBox([new Rectangle(topLeft, CARD_SIZE)]),
    sizeAdjust: "manual",
  });
  project.stageManager.add(node);
  const added: Entity[] = [node];
  const textBox = node.collisionBox.getRectangle();

  // 图片三张一行排在文字下面
  let rowTop = textBox.location.y + Math.max(textBox.size.y, CARD_SIZE.y) + GAP;
  for (let start = 0; start < images.length; start += 3) {
    let left = textBox.location.x;
    let rowHeight = 0;
    for (const image of images.slice(start, start + 3)) {
      // 图片节点读出图后会把缩放拉到至少 0.1，排版按同样的下限算，不然很大的图会压住旁边的
      const scale = Math.max(0.1, Math.min(1, IMAGE_SIZE / Math.max(image.width, image.height)));
      const size = new Vector(image.width * scale, image.height * scale);
      const imageNode = new ImageNode(project, {
        attachmentId: project.addAttachment(new Blob([new Uint8Array(image.bytes)], { type: image.type })),
        collisionBox: new CollisionBox([new Rectangle(new Vector(left, rowTop), size)]),
        scale,
      });
      project.stageManager.add(imageNode);
      added.push(imageNode);
      left += size.x + GAP;
      rowHeight = Math.max(rowHeight, size.y);
    }
    rowTop += rowHeight + GAP;
  }

  let linkTop = textBox.location.y;
  for (const link of webLinks(item)) {
    const urlNode = new UrlNode(project, {
      title: link.title || link.url,
      url: link.url,
      collisionBox: new CollisionBox([
        new Rectangle(
          new Vector(textBox.location.x + textBox.size.x + GAP, linkTop),
          new Vector(UrlNode.width, UrlNode.height),
        ),
      ]),
    });
    project.stageManager.add(urlNode);
    added.push(urlNode);
    linkTop += UrlNode.height + GAP;
  }

  if (nudge) nudgeEntitiesOutOfOverlap(project, added);
  const section = project.sectionMethods.getSectionsByInnerLocation(node.geometryCenter)[0];
  if (section) project.stageManager.goInSection(added, section);
  // 只有 recordStep 会把工程标成未保存，自动保存才会存它
  project.historyManager.recordStep();
  await markInspirationPlaced(root, item.id, {
    board: boardName(project),
    path: storedBoardPath(project),
    nodeId: node.uuid,
  });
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
