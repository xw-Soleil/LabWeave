import { Color, Vector } from "@graphif/data-structures";
import { Circle, CubicCatmullRomSpline, Line, Rectangle, SymmetryCurve } from "@graphif/shapes";
import { Project, service } from "@/core/Project";
import { cornerRadius } from "@/core/research/CardLook";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { Settings } from "@/core/service/Settings";

/**
 * 碰撞箱渲染器
 */
@service("collisionBoxRenderer")
export class CollisionBoxRenderer {
  constructor(private readonly project: Project) {}

  private get dynamicScale() {
    if (!Settings.enableCollisionBoxAutoWidth) return 1;
    const camera = this.project.camera;
    // 缩到 10% 以下也跟着画布缩小，避免选框突然恢复到 100% 的宽度。
    return camera.currentScale < 1 || camera.isDefaultZoom() ? camera.currentScale : 1;
  }

  private strokeWidth(width: number) {
    return Math.max(1, width * this.dynamicScale);
  }

  private renderRectangleOutline(shape: Rectangle, color: Color, dashed: boolean, radius: number) {
    // 常规视图沿卡片外边缘描 2 像素，缩到 20% 以下逐渐减到 1 像素。
    const zoom = this.project.camera.currentScale;
    const width = Settings.enableCollisionBoxAutoWidth ? Math.min(2, Math.max(1, zoom * 10)) : 2;
    const padding = width / 2;
    const viewRect = new Rectangle(
      this.project.renderer.transformWorld2View(shape.location),
      shape.size.multiply(zoom),
    ).expandFromCenter(padding);
    // 主题里这几种颜色是给粗描边用的，比较透；线细了就要实一点
    const stroke = color.toNewAlpha(Math.min(1, color.a * 1.6));
    if (dashed) {
      this.project.shapeRenderer.renderDashedRect(
        viewRect,
        Color.Transparent,
        stroke,
        width,
        radius + padding,
        2.5 * width,
      );
    } else {
      this.project.shapeRenderer.renderRect(viewRect, Color.Transparent, stroke, width, radius + padding);
    }
  }

  /** radius 是被描的框自己的圆角，屏幕像素 */
  render(collideBox: CollisionBox, color: Color, dashed = false, radius = cornerRadius(this.project)) {
    if (collideBox.shapes.length > 0 && collideBox.shapes.every((shape) => shape instanceof Line)) {
      const ctx = this.project.canvas.ctx;
      ctx.save();
      ctx.beginPath();
      let previousEnd: Vector | undefined;
      for (const line of collideBox.shapes) {
        const start = this.project.renderer.transformWorld2View(line.start);
        const end = this.project.renderer.transformWorld2View(line.end);
        if (!previousEnd || previousEnd.x !== start.x || previousEnd.y !== start.y) {
          ctx.moveTo(start.x, start.y);
        }
        ctx.lineTo(end.x, end.y);
        previousEnd = end;
      }
      ctx.lineWidth = this.strokeWidth(8);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.strokeStyle = color.toString();
      const dash = Math.max(2, 5 * this.dynamicScale);
      ctx.setLineDash(dashed ? [dash, dash] : []);
      // 一次描边避免半透明线段的端点反复叠色。
      ctx.stroke();
      ctx.restore();
      return;
    }
    const hasRectangle = collideBox.shapes.some((s) => s instanceof Rectangle);
    const hasLine = collideBox.shapes.some((s) => s instanceof Line);
    if (hasRectangle && hasLine) {
      this.renderRectangleOutline(collideBox.getRectangle(), color, dashed, radius);
      return;
    }
    for (const shape of collideBox.shapes) {
      if (shape instanceof Rectangle) {
        this.renderRectangleOutline(shape, color, dashed, radius);
      } else if (shape instanceof Circle) {
        this.project.shapeRenderer.renderCircle(
          this.project.renderer.transformWorld2View(shape.location),
          (shape.radius + 7.5) * this.project.camera.currentScale,
          Color.Transparent,
          color,
          this.strokeWidth(10),
        );
      } else if (shape instanceof Line) {
        this.project.curveRenderer.renderSolidLine(
          this.project.renderer.transformWorld2View(shape.start),
          this.project.renderer.transformWorld2View(shape.end),
          color,
          this.strokeWidth(24),
        );
      } else if (shape instanceof SymmetryCurve) {
        // shape.endDirection = shape.endDirection.normalize();
        // const size = 15; // 箭头大小
        // shape.end = shape.end.subtract(shape.endDirection.multiply(size / -2));
        this.project.worldRenderUtils.renderSymmetryCurve(shape, color, this.strokeWidth(10));
        // this.project.curveRenderer.renderBezierCurve(shape.bezier, color, 10 * this.dynamicScale);
      } else if (shape instanceof CubicCatmullRomSpline) {
        this.project.worldRenderUtils.renderCubicCatmullRomSpline(shape, color, this.strokeWidth(10));
      }
    }
  }
}
