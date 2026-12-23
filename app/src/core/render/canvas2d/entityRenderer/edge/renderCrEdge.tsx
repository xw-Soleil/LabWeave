import { Color, Vector } from "@graphif/data-structures";

import { CubicCatmullRomSplineEdge } from "@/core/stage/stageObject/association/CubicCatmullRomSplineEdge";
import { Project } from "@/core/Project";
import { edgeColorOf, edgeTextColorOf } from "@/core/research/CardLook";
import { renderEdgeLabel } from "@/core/research/EdgeLabel";

export function renderCrEdge(
  project: Project,
  edge: CubicCatmullRomSplineEdge,
  renderArrowHead: (endPoint: Vector, direction: Vector, size: number, color: Color) => void,
) {
  if (edge.source.isHiddenBySectionCollapse && edge.target.isHiddenBySectionCollapse) {
    return;
  }
  const crShape = edge.getShape();
  const selectedColor = edge.isSelected && project.stageStyleManager.currentStyle.CollideBoxSelected;
  const edgeColor = selectedColor || edgeColorOf(project, edge);
  // 画曲线
  project.worldRenderUtils.renderCubicCatmullRomSpline(crShape, edgeColor, 2);
  // 画控制点们
  for (const point of crShape.controlPoints) {
    project.shapeRenderer.renderCircle(
      project.renderer.transformWorld2View(point),
      5 * project.camera.currentScale,
      Color.Transparent,
      edgeColor,
      2 * project.camera.currentScale,
    );
  }
  renderEdgeLabel(project, edge, edge.textRectangle.center, selectedColor || edgeTextColorOf(project, edge));
  // 画箭头
  const { location, direction } = edge.getArrowHead();
  renderArrowHead(location, direction.normalize(), 15, edgeColor);
}
