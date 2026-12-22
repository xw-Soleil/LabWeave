import type { Project } from "@/core/Project";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { Section } from "@/core/stage/stageObject/entity/Section";
import type { Vector } from "@graphif/data-structures";
import { nudgeEntitiesOutOfOverlap } from "./OverlapResolver";
import { isSectionWashed } from "./SectionNames";

/** 选中的节点里能「移出分组」的：在某个分组框里，那个分组框没被一起选中，外面也没有锁住的分组框 */
export function selectedEntitiesInSection(project: Project): Entity[] {
  return project.stageManager
    .getSelectedEntities()
    .filter(
      (entity) => entity.parentSection && !entity.parentSection.isSelected && !entity.nearestLockedAncestorSection,
    );
}

/**
 * 把选中的节点从所在的分组框里拿到外面一层，再挪到最近的空位，免得还叠在原来的框上。
 * 分组框空了也留着（和拖出分组框时一样），不像按住 Alt 拖出去那样把空框变成文本节点。
 */
export function moveSelectedOutOfSection(project: Project): boolean {
  const leaving = selectedEntitiesInSection(project);
  if (leaving.length === 0) return false;
  const left = new Set<Section>();
  for (const entity of leaving) {
    const section = entity.parentSection!;
    left.add(section);
    if (section.parentSection) project.sectionInOutManager.attachEntityToSection(entity, section.parentSection);
    else project.sectionInOutManager.entityDropParent(entity, false);
  }
  project.stageManager.updateReferences();
  for (const section of left) {
    for (let current: Section | null = section; current; current = current.parentSection) {
      current.adjustLocationAndSize();
    }
  }
  nudgeEntitiesOutOfOverlap(project, leaving);
  project.historyManager.recordStep();
  return true;
}

/**
 * 鼠标拖动节点时分组框不跟着撑大：框是判断拖没拖出去的参照，跟着动就看不出哪里算框外。
 * 在这里面 move() 不连锁调整父框，松手后由 applyDrop 统一调整。
 */
export function holdSections(project: Project, move: () => void): void {
  project.sectionMoveDepth++;
  try {
    move();
  } finally {
    project.sectionMoveDepth--;
  }
}

function collectSubtree(entity: Entity, into: Set<Entity>): void {
  if (into.has(entity)) return;
  into.add(entity);
  if (entity instanceof Section) for (const child of entity.children) collectSubtree(child, into);
}

/** 父框也在里面的会被父框带着走，只留最外层的 */
function outermost(entities: readonly Entity[]): Entity[] {
  const set = new Set(entities);
  return [...set].filter((entity) => {
    for (let parent = entity.parentSection; parent; parent = parent.parentSection) {
      if (set.has(parent)) return false;
    }
    return true;
  });
}

/**
 * 这个位置落在哪个分组框里：最内层的那个，null 是画布顶层。
 * 被拖着走的框（连同里面的框）、折叠的框不算；落在锁住的框里时算锁住的框外面那一层。
 */
export function findDropSection(project: Project, dragged: readonly Entity[], point: Vector): Section | null {
  const carried = new Set<Entity>();
  for (const entity of dragged) collectSubtree(entity, carried);
  const hit = (section: Section): Section | null => {
    if (carried.has(section) || section.isCollapsed || section.isHiddenBySectionCollapse) return null;
    if (!section.collisionBox.getRectangle().isPointIn(point)) return null;
    // 蒙住时里层的框点不到，也不能往里放
    if (isSectionWashed(project, section)) return section;
    // 后画的盖在上面，叠在一起时先看它
    for (let index = section.children.length - 1; index >= 0; index--) {
      const child = section.children[index];
      const inner = child instanceof Section ? hit(child) : null;
      if (inner) return inner;
    }
    return section;
  };
  const roots = project.stageManager.getRootSections();
  let target: Section | null = null;
  for (let index = roots.length - 1; index >= 0 && !target; index--) target = hit(roots[index]);
  if (!target) return null;
  const locked = project.sectionMethods.getOutermostLockedAncestorSection(target) ?? (target.locked ? target : null);
  return locked ? locked.parentSection : target;
}

export interface DropPlan {
  /** 松手后归到哪个分组框，null 是画布顶层 */
  target: Section | null;
  /** 要换分组框的实体 */
  moving: Entity[];
}

/**
 * 拖动松手时谁换分组框，按被拖着的那个点（不锁轴时就是鼠标）落在哪个框里定。
 * 还在按下时的那个框里，就是在框里挪位置，谁也不换；进了别的框或出到框外，被拖的这一组都归到那里。
 * 不按各张卡片各自的位置定：两个框里各选一张一起挪一点，不该把其中一张拽进另一个框。
 * @param start 按下时那个点落在哪个框里（findDropSection）
 */
export function planDrop(project: Project, dragged: readonly Entity[], start: Section | null, point: Vector): DropPlan {
  const target = findDropSection(project, dragged, point);
  if (target === start) return { target, moving: [] };
  // 背景图垫在卡片底下，拖它挪位置不该把它塞进框里
  const moving = outermost(dragged).filter(
    (entity) => entity.parentSection !== target && !(entity instanceof ImageNode && entity.isBackground),
  );
  return { target, moving };
}

/** 松手后会被这一组当成父框的：目标框和它外面各层。拖动时它们不算被压住 */
export function dropAncestors(plan: DropPlan | null): Set<Entity> {
  const result = new Set<Entity>();
  if (!plan?.moving.length) return result;
  for (let current = plan.target; current; current = current.parentSection) result.add(current);
  return result;
}

/**
 * 按 plan 换分组框，再把动过的框（原来所在的、新进的，连同外面各层）调整到包住里面的内容。
 * 拖动时框没跟着变，所以没换框的也要调：露出框边的卡片这时才被框包住。不记录历史，由调用方记。
 */
export function applyDrop(project: Project, dragged: readonly Entity[], plan: DropPlan): void {
  const touched = new Set<Section>();
  for (const entity of outermost(dragged)) if (entity.parentSection) touched.add(entity.parentSection);
  if (plan.target) touched.add(plan.target);
  const inOut = project.sectionInOutManager;
  for (const entity of plan.moving) {
    // 不用 goOutSection：它在框空了以后会把分组框变成文本节点
    if (plan.target) inOut.attachEntityToSection(entity, plan.target);
    else inOut.entityDropParent(entity, false);
  }
  if (plan.moving.length) project.stageManager.updateReferences();
  for (const section of touched) {
    for (let current: Section | null = section; current; current = current.parentSection) {
      current.adjustLocationAndSize();
      project.sectionCollisionSolver.solveOverlaps(current);
    }
  }
}
