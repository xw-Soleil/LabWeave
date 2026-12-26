import { Vector } from "@graphif/data-structures";
import { Line } from "@graphif/shapes";
import { Project, service } from "@/core/Project";
import { edgeColorOf, edgeWidthOf } from "@/core/research/CardLook";
import { edgeLabelSvg, renderEdgeLabel } from "@/core/research/EdgeLabel";
import { ConnectionPulseEffect } from "@/core/service/feedbackService/effectEngine/concrete/ConnectionPulseEffect";
import { EdgeCutEffect } from "@/core/service/feedbackService/effectEngine/concrete/EdgeCutEffect";
import { Effect } from "@/core/service/feedbackService/effectEngine/effectObject";
import { Settings } from "@/core/service/Settings";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { LineEdge } from "@/core/stage/stageObject/association/LineEdge";
import { Edge } from "@/core/stage/stageObject/association/Edge";
import { ConnectPoint } from "@/core/stage/stageObject/entity/ConnectPoint";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { SvgUtils } from "@/core/render/svg/SvgUtils";
import { EdgeRendererClass } from "@/core/render/canvas2d/entityRenderer/edge/EdgeRendererClass";

/**
 * 直线渲染器
 */
@service("straightEdgeRenderer")
export class StraightEdgeRenderer extends EdgeRendererClass {
  constructor(private readonly project: Project) {
    super();
  }

  getCuttingEffects(edge: LineEdge): Effect[] {
    return [EdgeCutEffect.default(edge.bodyLine.start, edge.bodyLine.end, edgeColorOf(this.project, edge), 2)];
  }

  getConnectedEffects(
    startNode: ConnectableEntity,
    toNode: ConnectableEntity,
    sourceRectangleRate?: Vector,
    targetRectangleRate?: Vector,
  ): Effect[] {
    const sourceRate = sourceRectangleRate ?? Vector.same(0.5);
    const targetRate = targetRectangleRate ?? Vector.same(0.5);

    const isCenterRate = (r: Vector): boolean => r.x === 0.5 && r.y === 0.5;

    const sourceRect = startNode.connectionRectangleAt(sourceRate);
    const targetRect = toNode.connectionRectangleAt(targetRate);
    const sourceInner = sourceRect.getInnerLocationByRateVector(sourceRate);
    const targetInner = targetRect.getInnerLocationByRateVector(targetRate);
    const line = new Line(sourceInner, targetInner);

    let start: Vector;
    if (startNode instanceof ConnectPoint) {
      start = startNode.geometryCenter;
    } else if (!isCenterRate(sourceRate)) {
      start = Edge.getExactEdgePositionByRate(sourceRect, sourceRate) ?? sourceInner;
    } else {
      start = sourceRect.getLineIntersectionPoint(line);
    }

    let end: Vector;
    if (toNode instanceof ConnectPoint) {
      end = toNode.geometryCenter;
    } else if (!isCenterRate(targetRate)) {
      end = Edge.getExactEdgePositionByRate(targetRect, targetRate) ?? targetInner;
    } else {
      end = targetRect.getLineIntersectionPoint(line);
    }

    return [new ConnectionPulseEffect(start, end)];
  }

  private renderLine(start: Vector, end: Vector, edge: LineEdge, width: number): void {
    const edgeColor = edgeColorOf(this.project, edge);
    const warning = this.project.controller.cutting.warningAssociations.includes(edge);
    if (warning || this.project.mouseInteraction.hoverEdges.some((hovered) => hovered.uuid === edge.uuid)) {
      const ctx = this.project.canvas.ctx;
      ctx.save();
      ctx.lineCap = "round";
      this.project.curveRenderer.renderSolidLine(
        start,
        end,
        (warning
          ? this.project.stageStyleManager.currentStyle.effects.warningShadow
          : this.project.stageStyleManager.currentStyle.CollideBoxPreSelected
        ).toNewAlpha(0.35),
        width + 4,
      );
      ctx.restore();
    }

    const lineType = edge.lineType || "solid";
    if (lineType === "dashed") {
      this.project.curveRenderer.renderDashedLine(start, end, edgeColor, width, 10 * this.project.camera.currentScale);
    } else if (lineType === "double") {
      this.project.curveRenderer.renderDoubleLine(start, end, edgeColor, width, 5 * this.project.camera.currentScale);
    } else {
      this.project.curveRenderer.renderSolidLine(start, end, edgeColor, width);
    }
  }

  public renderNormalState(edge: LineEdge): void {
    let edgeWidth = 2;
    if (edge.source instanceof TextNode) {
      edgeWidth = edge.source.getBorderWidth();
    }
    const straightBodyLine = edge.bodyLine;
    const scaledWidth = edgeWidthOf(this.project, edgeWidth);
    const arrowType = edge.arrowType || "default";

    // 对空心/实心三角形，线体终点缩进到三角形底边，避免线穿入三角形内部
    const direction = straightBodyLine.end.subtract(straightBodyLine.start).normalize();
    const lineEnd = this.getAdjustedLineEnd(straightBodyLine.end, direction, arrowType, edgeWidth);

    this.renderLine(
      this.project.renderer.transformWorld2View(straightBodyLine.start),
      this.project.renderer.transformWorld2View(lineEnd),
      edge,
      scaledWidth,
    );

    renderEdgeLabel(this.project, edge, straightBodyLine.midPoint());
    if (this.shouldRenderTargetArrow(edge)) {
      // 画箭头
      this.renderArrowHead(edge, direction, straightBodyLine.end.clone(), 8 * edgeWidth);
    }
  }

  public getNormalStageSvg(edge: LineEdge): React.ReactNode {
    const edgeColor = edgeColorOf(this.project, edge);
    const lineBody = SvgUtils.line(edge.bodyLine.start, edge.bodyLine.end, edgeColor, 2);

    const textNode = edgeLabelSvg(this.project, edge, edge.bodyLine.midPoint());
    // 加箭头
    const arrowHead = this.shouldRenderTargetArrow(edge)
      ? this.project.edgeRenderer.generateArrowHeadSvg(
          edge.bodyLine.end.clone(),
          edge.bodyLine.end.subtract(edge.bodyLine.start).normalize(),
          15,
          edgeColor,
        )
      : null;
    return (
      <>
        {lineBody}
        {textNode}
        {arrowHead}
      </>
    );
  }
  public getCycleStageSvg(): React.ReactNode {
    return <></>;
  }
  public getShiftingStageSvg(): React.ReactNode {
    return <></>;
  }

  private renderArrowHead(edge: LineEdge, direction: Vector, endPoint = edge.bodyLine.end.clone(), size = 15) {
    const edgeColor = edgeColorOf(this.project, edge);
    const startPoint = edge.bodyLine.start.clone();
    // edgeWidth = size / 8（size = 8 * edgeWidth）
    const edgeWidth = size / 8;
    this.project.edgeRenderer.renderArrowByType(
      endPoint,
      startPoint,
      direction,
      size,
      edgeColor,
      edge.arrowType || "default",
      edgeWidth,
    );
  }

  /**
   * 对三角形箭头，将线体终点从节点边缘往回缩进到三角形底边，
   * 避免线体穿入空心三角形内部。
   * 缩进量 = triSize = size * 1.8，其中 size = 8 * edgeWidth（世界坐标）
   */
  private getAdjustedLineEnd(endPoint: Vector, direction: Vector, arrowType: string, edgeWidth: number): Vector {
    if (arrowType === "hollow-triangle" || arrowType === "filled-triangle") {
      const size = 8 * edgeWidth;
      const triSize = size * 1.8;
      return endPoint.subtract(direction.clone().multiply(triSize));
    }
    return endPoint;
  }

  private shouldRenderTargetArrow(edge: LineEdge): boolean {
    return !(Settings.hideArrowWhenPointingToConnectPoint && edge.target instanceof ConnectPoint);
  }

  public renderShiftingState(edge: LineEdge): void {
    const shiftingMidPoint = edge.shiftingMidPoint;
    // 从source.Center到shiftingMidPoint的线
    const sourceRectangle = edge.source.connectionRectangleAt(edge.sourceRectangleRate);
    const targetRectangle = edge.target.connectionRectangleAt(edge.targetRectangleRate);
    const startLine = new Line(
      sourceRectangle.getInnerLocationByRateVector(edge.sourceRectangleRate),
      shiftingMidPoint,
    );
    const endLine = new Line(shiftingMidPoint, targetRectangle.getInnerLocationByRateVector(edge.targetRectangleRate));
    const startPoint = sourceRectangle.getLineIntersectionPoint(startLine);
    const endPoint = targetRectangle.getLineIntersectionPoint(endLine);
    const scaledWidth = edgeWidthOf(this.project, 2);

    // 最后一段线体终点根据箭头类型缩进
    const arrowDirection = targetRectangle.center.subtract(shiftingMidPoint).normalize();
    const adjustedEndPoint = this.getAdjustedLineEnd(endPoint, arrowDirection, edge.arrowType || "default", 2);

    this.renderLine(
      this.project.renderer.transformWorld2View(startPoint),
      this.project.renderer.transformWorld2View(shiftingMidPoint),
      edge,
      scaledWidth,
    );
    this.renderLine(
      this.project.renderer.transformWorld2View(shiftingMidPoint),
      this.project.renderer.transformWorld2View(adjustedEndPoint),
      edge,
      scaledWidth,
    );

    renderEdgeLabel(this.project, edge, shiftingMidPoint);
    if (this.shouldRenderTargetArrow(edge)) {
      this.renderArrowHead(edge, arrowDirection, endPoint);
    }
  }

  public renderCycleState(edge: LineEdge): void {
    // 自环
    this.project.shapeRenderer.renderArc(
      this.project.renderer.transformWorld2View(edge.target.collisionBox.getRectangle().location),
      (edge.target.collisionBox.getRectangle().size.y / 2) * this.project.camera.currentScale,
      Math.PI / 2,
      0,
      edgeColorOf(this.project, edge),
      2 * this.project.camera.currentScale,
    );
    // 画箭头
    if (this.shouldRenderTargetArrow(edge)) {
      this.renderArrowHead(
        edge,
        new Vector(1, 0).rotateDegrees(15),
        edge.target.collisionBox.getRectangle().leftCenter,
      );
    }
    renderEdgeLabel(this.project, edge, edge.textCenter);
  }

  public renderVirtualEdge(startNode: ConnectableEntity, mouseLocation: Vector, sourceRectangleRate?: Vector): void {
    const rate = sourceRectangleRate ?? Vector.same(0.5);
    const startRect = startNode.connectionRectangleAt(rate);

    const isCenterRate = (r: Vector): boolean => r.x === 0.5 && r.y === 0.5;

    const startInner = startRect.getInnerLocationByRateVector(rate);
    let start: Vector;
    if (startNode instanceof ConnectPoint) {
      start = startNode.geometryCenter;
    } else if (!isCenterRate(rate)) {
      start = Edge.getExactEdgePositionByRate(startRect, rate) ?? startInner;
    } else {
      start = startRect.getLineIntersectionPoint(new Line(startInner, mouseLocation));
    }

    const end = mouseLocation;
    const color = this.project.stageStyleManager.currentStyle.StageObjectBorder;
    this.project.curveRenderer.renderGradientLine(
      this.project.renderer.transformWorld2View(start),
      this.project.renderer.transformWorld2View(end),
      color.toTransparent(),
      color,
      2,
    );

    const direction = end.subtract(start);
    if (direction.magnitude() > 0) {
      this.project.edgeRenderer.renderArrowHead(end, direction.normalize(), 15, color);
    }
  }

  public renderVirtualConfirmedEdge(
    startNode: ConnectableEntity,
    endNode: ConnectableEntity,
    sourceRectangleRate?: Vector,
    targetRectangleRate?: Vector,
  ): void {
    const sourceRate = sourceRectangleRate ?? Vector.same(0.5);
    const targetRate = targetRectangleRate ?? Vector.same(0.5);
    const startRect = startNode.connectionRectangleAt(sourceRate);
    const endRect = endNode.connectionRectangleAt(targetRate);

    const isCenterRate = (r: Vector): boolean => r.x === 0.5 && r.y === 0.5;

    const startInner = startRect.getInnerLocationByRateVector(sourceRate);
    const endInner = endRect.getInnerLocationByRateVector(targetRate);
    const line = new Line(startInner, endInner);

    let start: Vector;
    if (startNode instanceof ConnectPoint) {
      start = startNode.geometryCenter;
    } else if (!isCenterRate(sourceRate)) {
      start = Edge.getExactEdgePositionByRate(startRect, sourceRate) ?? startInner;
    } else {
      start = startRect.getLineIntersectionPoint(line);
    }

    let end: Vector;
    if (endNode instanceof ConnectPoint) {
      end = endNode.geometryCenter;
    } else if (!isCenterRate(targetRate)) {
      end = Edge.getExactEdgePositionByRate(endRect, targetRate) ?? endInner;
    } else {
      end = endRect.getLineIntersectionPoint(line);
    }

    const colorStart = this.project.stageStyleManager.currentStyle.effects.successShadow.toNewAlpha(0.5);
    const colorEnd = this.project.stageStyleManager.currentStyle.effects.successShadow.toSolid();
    this.project.curveRenderer.renderGradientLine(
      this.project.renderer.transformWorld2View(start),
      this.project.renderer.transformWorld2View(end),
      colorStart,
      colorEnd,
      2,
    );

    const direction = end.subtract(start);
    if (direction.magnitude() > 0) {
      this.project.edgeRenderer.renderArrowHead(end, direction.normalize(), 15, colorEnd);
    }
  }
}
