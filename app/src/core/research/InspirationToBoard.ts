import { Project } from "@/core/Project";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { TabWorkspace } from "@/core/TabWorkspace";
import { activeTabAtom, store, tabsAtom } from "@/state";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import i18next from "i18next";
import { toast } from "sonner";
import { trackActivityBoards } from "./ActivityLog";
import { boardName, resolveBoard, type BoardChoice } from "./BoardPicker";
import { documentText } from "./DocumentTab";
import { markInspirationPlaced, type Inspiration } from "./Inspiration";
import { nudgeEntitiesOutOfOverlap } from "./OverlapResolver";
import { resolveDropTarget } from "./ResearchDrop";
import { ResearchFolder } from "./ResearchFolder";

// 和从别的程序拖一段文字进来生成的文本节点一样大：宽度定住，文字多了往下长
const CARD_SIZE = new Vector(300, 150);

/** 白板文件相对项目文件夹的路径；草稿、项目外的白板记成 "" */
function storedBoardPath(project: Project): string {
  if (project.isDraft || project.uri.scheme !== "file") return "";
  const path = project.uri.fsPath;
  return ResearchFolder.isInside(path) ? ResearchFolder.toRelative(path) : "";
}

/** 在白板上生成这张卡的文本节点，落在分组框里就算进那个框，并记下它去了哪 */
async function placeCard(root: string, item: Inspiration, project: Project, topLeft: Vector, nudge: boolean) {
  const node = new TextNode(project, {
    text: item.text,
    collisionBox: new CollisionBox([new Rectangle(topLeft, CARD_SIZE)]),
    sizeAdjust: "manual",
  });
  project.stageManager.add(node);
  if (nudge) nudgeEntitiesOutOfOverlap(project, [node]);
  const section = project.sectionMethods.getSectionsByInnerLocation(node.geometryCenter)[0];
  if (section) project.stageManager.goInSection([node], section);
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
