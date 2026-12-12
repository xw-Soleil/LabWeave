import type { Project } from "@/core/Project";
import { Color } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { sameBoard } from "./NodeRecord";

/*
 * 「任务」页签里鼠标停在一条上时，把画布上和它无关的卡片压暗，看得出这一条关联的是哪几张。
 * 卡片上不画任务的标记（12-11 定的：原来右上角那粒「完成几项/共几项」的小徽标去掉了）。
 */

let hover: readonly { board: string; card: string }[] = [];

/** 「任务」页签里鼠标停在一条上：给这一条关联的卡片（board 是白板的完整路径）。移开了给 null */
export function setTaskHover(cards: readonly { board: string; card: string }[] | null): void {
  hover = cards ?? [];
}

const childrenOf = (entity: unknown): unknown[] => {
  const children = (entity as { children?: unknown }).children;
  return Array.isArray(children) ? children : [];
};

/** 悬停的那一条关联的卡片；关联的是分组框时，框里的卡片（一层层往里）也算 */
function litCards(project: Project, cards: readonly string[]): Set<string> {
  const lit = new Set<string>();
  const add = (entity: unknown) => {
    const id = (entity as { uuid?: unknown }).uuid;
    if (typeof id !== "string" || lit.has(id)) return;
    lit.add(id);
    childrenOf(entity).forEach(add);
  };
  for (const id of cards) {
    const entity = project.stageManager.get(id);
    if (entity) add(entity);
  }
  return lit;
}

const VEIL_ALPHA = 0.62;

/** 画完卡片以后调 */
export function renderTaskHover(project: Project, view: Rectangle) {
  if (hover.length === 0) return;
  const lit = litCards(
    project,
    hover.filter(({ board }) => sameBoard(board, project.uri.fsPath)).map(({ card }) => card),
  );
  // 这块白板上一张都没有（关联的是别的白板，或者卡片删了）就不压暗，免得整块白板无缘无故变灰
  if (lit.size === 0) return;
  const scale = project.camera.currentScale;
  const veil = project.stageStyleManager.currentStyle.Background.toNewAlpha(VEIL_ALPHA);
  for (const entity of project.stageManager.getEntities()) {
    // 分组框不压：压了会把框里亮着的卡片一起盖住
    if (lit.has(entity.uuid) || childrenOf(entity).length > 0 || entity.isHiddenBySectionCollapse) continue;
    const rect = entity.collisionBox.getRectangle();
    if (!view.isCollideWith(rect)) continue;
    project.shapeRenderer.renderRect(
      project.renderer.transformWorld2View(rect.expandFromCenter(2)),
      veil,
      Color.Transparent,
      0,
      12 * scale,
    );
  }
}
