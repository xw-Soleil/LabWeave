import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import {
  resizeHandleReach,
  resizeHandleSize,
  type ResizeAble,
  type ResizeHandle,
} from "@/core/stage/stageObject/abstract/StageObjectInterface";
import { CursorNameEnum } from "@/types/cursors";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { findEndpointHandle } from "./ImageEdgeEndpoints";
import { boundsWithImageLabel } from "./ImageLabel";
import { holdSections } from "./SectionMembership";

/*
 * 选中一个框以后，拖它的四个角、四条边调大小。文字框、各种卡片、图片、链接都走这里；
 * 分组还要管哪些卡片进出，自己有一套（Section.beginResize），只共用小方块的画法和鼠标样式。
 */

type ResizableEntity = Entity & ResizeAble;

// 以下都是屏幕像素
/** 边上能拖的那一条：大半在框外，里面只占一点，免得想挪框却拖了边 */
const EDGE_OUTSIDE = 7;
const EDGE_INSIDE = 4;
/** 边够长时，中点也放一个小方块 */
const MIDDLE_ROOM = 64;
/** 框比这还小时只留右下角那一个，不然想挪它总是点到边上 */
const TINY = 24;
/** 手抖一两个像素不算拖 */
const DRAG_START = 4;

/** 现在能拖着调大小的那个框：只选中了它一个，没锁住、没被分组的名字蒙住，也不在改里面的字 */
function resizableEntity(project: Project): ResizableEntity | null {
  if (Settings.viewerMode || Settings.mouseLeftMode !== "selectAndMove") return null;
  const selected = project.stageManager.getSelectedEntities();
  if (selected.length !== 1) return null;
  const entity = selected[0] as Entity & Partial<ResizeAble> & { isEditing?: boolean; isEditingTitle?: boolean };
  if (!entity.resizeTo || entity.isEditing || entity.isEditingTitle) return null;
  if (entity.isHiddenBySectionCollapse || entity.nearestLockedAncestorSection) return null;
  if (project.sectionMethods.isEntityCoveredByBigTitleSection(entity)) return null;
  return entity as ResizableEntity;
}

const isTiny = (project: Project, rect: Rectangle) =>
  Math.min(rect.width, rect.height) * project.camera.currentScale < TINY;

function handlesOf(project: Project, rect: Rectangle): { handle: ResizeHandle; location: Vector }[] {
  const steps = (length: number) =>
    length * project.camera.currentScale >= MIDDLE_ROOM ? ([-1, 0, 1] as const) : ([-1, 1] as const);
  const handles: ResizeHandle[] = isTiny(project, rect)
    ? [{ x: 1, y: 1 }]
    : steps(rect.width).flatMap((x) => steps(rect.height).map((y) => ({ x, y })));
  return handles
    .filter(({ x, y }) => x !== 0 || y !== 0)
    .map((handle) => ({
      handle,
      location: rect.center.add(new Vector((handle.x * rect.width) / 2, (handle.y * rect.height) / 2)),
    }));
}

/** 这个位置按在选中那个框的哪个角、哪条边上。连线端点的圆点、详情按钮和它叠在一起时让给它们 */
export function findBoxHandle(
  project: Project,
  point: Vector,
): { entity: ResizableEntity; handle: ResizeHandle } | null {
  const entity = resizableEntity(project);
  if (!entity) return null;
  const rect = boundsWithImageLabel(project, entity);
  const pixel = 1 / project.camera.currentScale;
  const reach = resizeHandleReach(project.camera.currentScale);
  const outside = EDGE_OUTSIDE * pixel;
  const side = (value: number, low: number, high: number) => {
    const inside = Math.min(EDGE_INSIDE * pixel, (high - low) * 0.1);
    return value <= low + inside ? -1 : value >= high - inside ? 1 : 0;
  };
  let handle = handlesOf(project, rect).find(
    ({ location }) => Math.abs(location.x - point.x) <= reach && Math.abs(location.y - point.y) <= reach,
  )?.handle;
  if (!handle && !isTiny(project, rect) && rect.expandFromCenter(outside).isPointIn(point)) {
    handle = { x: side(point.x, rect.left, rect.right), y: side(point.y, rect.top, rect.bottom) };
  }
  if (!handle || (handle.x === 0 && handle.y === 0)) return null;
  if (findEndpointHandle(project, point)) return null;
  if (entity.details.length && entity.isMouseInDetailsButton(point)) return null;
  return { entity, handle };
}

/**
 * 开始拖一个角或一条边：对面的角、对面的边不动。
 * 外面的分组跟着变大变小，但松手才推开旁边的分组，拖出去又拖回来时别的东西不会被挪走。
 * @param point 按下的位置
 */
export function beginBoxResize(
  project: Project,
  { entity, handle }: { entity: ResizableEntity; handle: ResizeHandle },
  point: Vector,
) {
  const start = entity.collisionBox.getRectangle().clone();
  let isDragging = false;
  return {
    update: (location: Vector) => {
      const x = (location.x - point.x) * handle.x;
      const y = (location.y - point.y) * handle.y;
      if (!isDragging && Math.max(Math.abs(x), Math.abs(y)) * project.camera.currentScale < DRAG_START) return;
      isDragging = true;
      holdSections(project, () => {
        entity.resizeTo(new Vector(Math.max(1, start.width + x), Math.max(1, start.height + y)), handle);
        const { size } = entity.collisionBox.getRectangle();
        const grown = size.subtract(start.size);
        // 没拖的那个方向：图片跟着比例变，从中间往两边长；文字折成几行，往下长
        const shift = (step: -1 | 0 | 1, by: number) =>
          step < 0 ? by : step === 0 && entity.keepsRatio && by !== 0 ? by / 2 : 0;
        entity.moveTo(start.location.subtract(new Vector(shift(handle.x, grown.x), shift(handle.y, grown.y))));
      });
      for (let section = entity.parentSection; section; section = section.parentSection) {
        section.adjustLocationAndSize();
      }
    },
    /** 大小没变时返回 false */
    finish: (): boolean => {
      const end = entity.collisionBox.getRectangle();
      if (!isDragging || (end.size.equals(start.size) && end.location.equals(start.location))) return false;
      for (let section = entity.parentSection; section; section = section.parentSection) {
        project.sectionCollisionSolver.solveOverlaps(section);
      }
      return true;
    },
  };
}

export function resizeCursor({ x, y }: ResizeHandle): CursorNameEnum {
  if (x === 0) return CursorNameEnum.NsResize;
  if (y === 0) return CursorNameEnum.EwResize;
  return x === y ? CursorNameEnum.NwseResize : CursorNameEnum.NeswResize;
}

/** 保持手柄中心与实际拖动位置重合。 */
export function renderResizeHandles(project: Project, locations: Vector[]): void {
  const style = project.stageStyleManager.currentStyle;
  const size = resizeHandleSize(project.camera.currentScale);
  for (const location of locations) {
    const corner = project.renderer.transformWorld2View(location).subtract(Vector.same(size / 2));
    project.shapeRenderer.renderRect(
      new Rectangle(corner, Vector.same(size)),
      style.Background,
      style.CollideBoxSelected.toNewAlpha(1),
      Math.max(1, size / 6),
      size * (2 / 9),
    );
  }
}

export function renderBoxHandles(project: Project): void {
  const entity = resizableEntity(project);
  if (!entity) return;
  const handles = handlesOf(project, boundsWithImageLabel(project, entity)).filter(
    ({ location }) => !entity.details.length || !entity.isMouseInDetailsButton(location),
  );
  renderResizeHandles(
    project,
    handles.map(({ location }) => location),
  );
}
