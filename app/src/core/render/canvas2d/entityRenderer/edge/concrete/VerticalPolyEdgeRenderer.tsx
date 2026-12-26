import { Color, ProgressNumber, Vector } from "@graphif/data-structures";
import { Line } from "@graphif/shapes";
import { Project, service } from "@/core/Project";
import { ConnectionPulseEffect } from "@/core/service/feedbackService/effectEngine/concrete/ConnectionPulseEffect";
import { CircleFlameEffect } from "@/core/service/feedbackService/effectEngine/concrete/CircleFlameEffect";
import { LineCuttingEffect } from "@/core/service/feedbackService/effectEngine/concrete/LineCuttingEffect";
import { Effect } from "@/core/service/feedbackService/effectEngine/effectObject";
import { edgeColorOf, edgeWidthOf } from "@/core/research/CardLook";
import { edgeLabelSvg, renderEdgeLabel } from "@/core/research/EdgeLabel";
import { Settings } from "@/core/service/Settings";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { LineEdge } from "@/core/stage/stageObject/association/LineEdge";
import { Edge } from "@/core/stage/stageObject/association/Edge";
import { ConnectPoint } from "@/core/stage/stageObject/entity/ConnectPoint";
import { SvgUtils } from "@/core/render/svg/SvgUtils";
import { EdgeRendererClass } from "@/core/render/canvas2d/entityRenderer/edge/EdgeRendererClass";

/**
 * 折线渲染器
 */
@service("verticalPolyEdgeRenderer")
export class VerticalPolyEdgeRenderer extends EdgeRendererClass {
  constructor(private readonly project: Project) {
    super();
  }

  getCuttingEffects(edge: LineEdge): Effect[] {
    const midLocation = edge.bodyLine.midPoint();
    return [
      new LineCuttingEffect(
        new ProgressNumber(0, 15),
        midLocation,
        edge.bodyLine.start,
        new Color(255, 0, 0, 1),
        new Color(255, 0, 0, 1),
        20,
      ),
      new LineCuttingEffect(
        new ProgressNumber(0, 15),
        midLocation,
        edge.bodyLine.end,
        new Color(255, 0, 0, 1),
        new Color(255, 0, 0, 1),
        20,
      ),
      new CircleFlameEffect(new ProgressNumber(0, 15), edge.bodyLine.midPoint(), 50, new Color(255, 0, 0, 1)),
    ];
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

  /**
   * 起始点在目标点的哪个区域，返回起始点朝向终点的垂直向量
   *    上
   * 左 end 右
   *    下
   * 如果起点在左侧，返回 "->" 即 new Vector(1, 0)
   */
  private getVerticalDirection(startLocation: Vector, endLocation: Vector): Vector {
    const startToEnd = endLocation.subtract(startLocation);
    if (startLocation.x < endLocation.x) {
      // |左侧
      if (startLocation.y < endLocation.y) {
        // |左上
        if (Math.abs(startToEnd.y) > Math.abs(startToEnd.x)) {
          // ↓
          return new Vector(0, 1);
        } else {
          // →
          return new Vector(1, 0);
        }
      } else {
        // |左下
        if (Math.abs(startToEnd.y) > Math.abs(startToEnd.x)) {
          // ↑
          return new Vector(0, -1);
        } else {
          // →
          return new Vector(1, 0);
        }
      }
    } else {
      // |右侧
      if (startLocation.y < endLocation.y) {
        // |右上
        if (Math.abs(startToEnd.y) > Math.abs(startToEnd.x)) {
          // ↓
          return new Vector(0, 1);
        } else {
          // ←
          return new Vector(-1, 0);
        }
      } else {
        // |右下
        if (Math.abs(startToEnd.y) > Math.abs(startToEnd.x)) {
          // ↑
          return new Vector(0, -1);
        } else {
          // ←
          return new Vector(-1, 0);
        }
      }
    }
  }

  /**
   * 固定长度
   */
  fixedLength: number = 100;

  // debug 测试
  renderTest(edge: LineEdge) {
    for (let i = 0; i < 4; i++) {
      this.project.curveRenderer.renderSolidLine(
        this.project.renderer.transformWorld2View(edge.target.collisionBox.getRectangle().center),
        this.project.renderer.transformWorld2View(
          edge.target.collisionBox.getRectangle().center.add(new Vector(100, 0).rotateDegrees(45 + 90 * i)),
        ),
        Color.Green,
        1,
      );
    }
  }
  gaussianFunction(x: number) {
    // e ^(-x^2)
    return Math.exp(-(x * x) / 10000);
  }

  public renderNormalState(edge: LineEdge): void {
    // this.renderTest(edge);
    const edgeColor = edgeColorOf(this.project, edge);
    // 直线绘制
    if (edge.text.trim() === "") {
      const source = edge.source.connectionRectangleAt(edge.sourceRectangleRate);
      const target = edge.target.connectionRectangleAt(edge.targetRectangleRate);
      const verticalDirection = this.getVerticalDirection(source.center, target.center);
      if (verticalDirection.x === 0) {
        // 左右偏离程度

        const rate = 1 - this.gaussianFunction(target.center.x - source.center.x);
        // 左右偏离距离 恒正
        const distance = (rate * target.width) / 2;
        // 根据偏移距离计算附加高度  恒正
        const h = (target.width / 2) * (1 - rate);
        // 终点
        const p1 = new Vector(
          target.center.x + distance * (source.center.x > target.center.x ? 1 : -1),
          verticalDirection.y > 0 ? target.top : target.bottom,
        );
        const length = (this.fixedLength + h) * (verticalDirection.y > 0 ? -1 : 1);
        const p2 = p1.add(new Vector(0, length));

        const p4 = new Vector(source.center.x, verticalDirection.y > 0 ? source.bottom : source.top);

        const p3 = new Vector(p4.x, p2.y);
        this.project.curveRenderer.renderSolidLineMultiple(
          [
            this.project.renderer.transformWorld2View(p1),
            this.project.renderer.transformWorld2View(p2),
            this.project.renderer.transformWorld2View(p3),
            this.project.renderer.transformWorld2View(p4),
          ],
          edgeColor,
          edgeWidthOf(this.project, 2),
        );

        if (this.shouldRenderTargetArrow(edge)) {
          this.project.edgeRenderer.renderArrowByType(
            p1,
            edge.bodyLine.start.clone(),
            verticalDirection,
            15,
            edgeColor,
            edge.arrowType || "default",
            2,
          );
        }
      } else if (verticalDirection.y === 0) {
        // 左右
        const rate = 1 - this.gaussianFunction(target.center.y - source.center.y);
        // 偏离距离 恒正
        const distance = (rate * target.height) / 2;
        // 根据偏移距离计算附加高度
        const h = (target.height / 2) * (1 - rate);
        // 终点
        const p1 = new Vector(
          verticalDirection.x > 0 ? target.left : target.right,
          target.center.y + distance * (source.center.y > target.center.y ? 1 : -1),
        );
        // length 是固定长度+h
        const length = (this.fixedLength + h) * (verticalDirection.x > 0 ? -1 : 1);
        const p2 = p1.add(new Vector(length, 0));

        const p4 = new Vector(verticalDirection.x > 0 ? source.right : source.left, source.center.y);

        const p3 = new Vector(p2.x, p4.y);

        this.project.curveRenderer.renderSolidLineMultiple(
          [
            this.project.renderer.transformWorld2View(p1),
            this.project.renderer.transformWorld2View(p2),
            this.project.renderer.transformWorld2View(p3),
            this.project.renderer.transformWorld2View(p4),
          ],
          edgeColor,
          edgeWidthOf(this.project, 2),
        );

        if (this.shouldRenderTargetArrow(edge)) {
          this.project.edgeRenderer.renderArrowByType(
            p1,
            edge.bodyLine.start.clone(),
            verticalDirection,
            15,
            edgeColor,
            edge.arrowType || "default",
            2,
          );
        }
      } else {
        // 不会出现的情况
      }

      // 没有文字的边
      // this.project.curveRenderer.renderSolidLine(
      //  this.project.renderer.transformWorld2View(edge.bodyLine.start),
      //  this.project.renderer.transformWorld2View(edge.bodyLine.end),
      //   new Color(204, 204, 204),
      //   2 * this.project.camera.currentScale,
      // );
    } else {
      // 有文字的边
      this.project.curveRenderer.renderSolidLine(
        this.project.renderer.transformWorld2View(edge.bodyLine.start),
        this.project.renderer.transformWorld2View(edge.bodyLine.end),
        edgeColor,
        edgeWidthOf(this.project, 2),
      );
      renderEdgeLabel(this.project, edge, edge.bodyLine.midPoint());
      // 画箭头
      if (this.shouldRenderTargetArrow(edge)) {
        const size = 15;
        const direction = edge.target.collisionBox
          .getRectangle()
          .getCenter()
          .subtract(edge.source.collisionBox.getRectangle().getCenter())
          .normalize();
        const endPoint = edge.bodyLine.end.clone();
        this.project.edgeRenderer.renderArrowByType(
          endPoint,
          edge.bodyLine.start.clone(),
          direction,
          size,
          edgeColor,
          edge.arrowType || "default",
          2,
        );
      }
    }
  }
  public renderShiftingState(edge: LineEdge): void {
    const shiftingMidPoint = edge.shiftingMidPoint;
    // 从source.Center到shiftingMidPoint的线
    const source = edge.source.connectionRectangleAt(edge.sourceRectangleRate);
    const target = edge.target.connectionRectangleAt(edge.targetRectangleRate);
    const startLine = new Line(source.center, shiftingMidPoint);
    const endLine = new Line(shiftingMidPoint, target.center);
    const startPoint = source.getLineIntersectionPoint(startLine);
    const endPoint = target.getLineIntersectionPoint(endLine);
    const edgeColor = edgeColorOf(this.project, edge);

    this.project.curveRenderer.renderSolidLine(
      this.project.renderer.transformWorld2View(startPoint),
      this.project.renderer.transformWorld2View(shiftingMidPoint),
      edgeColor,
      edgeWidthOf(this.project, 2),
    );
    this.project.curveRenderer.renderSolidLine(
      this.project.renderer.transformWorld2View(shiftingMidPoint),
      this.project.renderer.transformWorld2View(endPoint),
      edgeColor,
      edgeWidthOf(this.project, 2),
    );
    renderEdgeLabel(this.project, edge, shiftingMidPoint);
    if (this.shouldRenderTargetArrow(edge)) {
      this.renderArrowHead(edge, target.center.subtract(shiftingMidPoint).normalize(), endPoint);
    }
  }
  private shouldRenderTargetArrow(edge: LineEdge): boolean {
    return !(Settings.hideArrowWhenPointingToConnectPoint && edge.target instanceof ConnectPoint);
  }
  private renderArrowHead(edge: LineEdge, direction: Vector, endPoint = edge.bodyLine.end.clone()) {
    const size = 15;
    const edgeWidth = size / 8; // size = 8 * edgeWidth，此渲染器固定 edgeWidth=2 → size=16，但保持一致
    const startPoint = edge.bodyLine.start.clone();
    this.project.edgeRenderer.renderArrowByType(
      endPoint,
      startPoint,
      direction,
      size,
      edgeColorOf(this.project, edge),
      edge.arrowType || "default",
      edgeWidth,
    );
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
    {
      if (this.shouldRenderTargetArrow(edge)) {
        const size = 15;
        const direction = new Vector(1, 0).rotateDegrees(15);
        const endPoint = edge.target.collisionBox.getRectangle().leftCenter;
        this.project.edgeRenderer.renderArrowByType(
          endPoint,
          endPoint,
          direction,
          size,
          edgeColorOf(this.project, edge),
          edge.arrowType || "default",
          2,
        );
      }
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
          edge.target.collisionBox
            .getRectangle()
            .getCenter()
            .subtract(edge.source.collisionBox.getRectangle().getCenter())
            .normalize(),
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
    const colorStart = new Color(255, 255, 255, 0);
    const colorEnd = new Color(255, 255, 255, 0.5);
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

    const colorStart = new Color(0, 255, 0, 0);
    const colorEnd = new Color(0, 255, 0, 0.5);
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
