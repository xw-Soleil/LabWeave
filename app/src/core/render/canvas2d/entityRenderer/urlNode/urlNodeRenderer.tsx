import { Project, service } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { cardLookOf, renderCard } from "@/core/research/CardLook";
import { renderTextBar } from "@/core/research/RichTextRenderer";
import { MouseLocation } from "@/core/service/controlService/MouseLocation";
import { Settings } from "@/core/service/Settings";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import { getTextSize } from "@/utils/font";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";

@service("urlNodeRenderer")
export class UrlNodeRenderer {
  constructor(private readonly project: Project) {}

  render(urlNode: UrlNode): void {
    const look = cardLookOf(this.project, urlNode.color);
    renderCard(
      this.project,
      new Rectangle(
        this.project.renderer.transformWorld2View(urlNode.rectangle.location),
        urlNode.rectangle.size.multiply(this.project.camera.currentScale),
      ),
      look,
    );
    const scale = this.project.camera.currentScale;
    const titleFontSize = Renderer.FONT_SIZE * scale;
    const { titleHeight } = urlNode;
    // 标题、网址各一行，框里放不下的省略
    const room = urlNode.rectangle.size.x - Renderer.NODE_PADDING * 2;
    // 视野缩放过小就不渲染内部文字和分界线，标题和网址各画一条横条
    if (titleFontSize <= Settings.ignoreTextNodeTextRenderLessThanFontSize) {
      const renderBar = (text: string, top: number, fontSize: number, heading: boolean) => {
        const location = urlNode.rectangle.location.add(new Vector(Renderer.NODE_PADDING, top + Renderer.NODE_PADDING));
        const size = new Vector(Math.min(room, getTextSize(text, fontSize).x), fontSize);
        renderTextBar(this.project, new Rectangle(location, size), fontSize, look.text, heading);
      };
      renderBar(urlNode.title, 0, Renderer.FONT_SIZE, true);
      renderBar(urlNode.url, titleHeight, Renderer.FONT_SIZE * 0.5, false);
    } else {
      // 绘制标题
      if (!urlNode.isEditingTitle) {
        this.project.textRenderer.renderFittedText(
          urlNode.title,
          this.project.renderer.transformWorld2View(urlNode.rectangle.location.add(Vector.same(Renderer.NODE_PADDING))),
          titleFontSize,
          // 正好放得下时，不因为取整少了一点点就省略
          (room + 0.5) * scale,
          look.text,
        );
      }
      // 绘制分界线
      this.project.curveRenderer.renderDashedLine(
        this.project.renderer.transformWorld2View(urlNode.titleRectangle.leftBottom),
        this.project.renderer.transformWorld2View(urlNode.titleRectangle.rightBottom),
        look.text.toNewAlpha(0.35),
        1 * scale,
        4 * scale,
      );
      // 绘制url
      this.project.textRenderer.renderFittedText(
        urlNode.url,
        this.project.renderer.transformWorld2View(
          urlNode.rectangle.location.add(new Vector(Renderer.NODE_PADDING, titleHeight + Renderer.NODE_PADDING)),
        ),
        Renderer.FONT_SIZE * 0.5 * scale,
        room * scale,
        look.text.toNewAlpha(0.7),
      );
    }
    if (urlNode.isSelected) {
      this.project.collisionBoxRenderer.render(
        urlNode.collisionBox,
        this.project.stageStyleManager.currentStyle.CollideBoxSelected,
      );
    }
    // 绘制特效
    this.renderHoverState(urlNode);
  }

  private renderHoverState(urlNode: UrlNode): void {
    if (this.project.sectionMethods.isEntityCoveredByBigTitleSection(urlNode)) return;
    const mouseLocation = this.project.renderer.transformView2World(MouseLocation.vector());
    if (urlNode.titleRectangle.isPointIn(mouseLocation)) {
      // 鼠标在标题上
      this.project.shapeRenderer.renderRect(
        this.project.renderer.transformWorld2View(urlNode.titleRectangle),
        this.project.stageStyleManager.currentStyle.CollideBoxPreSelected,
        this.project.stageStyleManager.currentStyle.CollideBoxSelected,
        2 * this.project.camera.currentScale,
        0,
      );
    } else if (urlNode.urlRectangle.isPointIn(mouseLocation)) {
      // 鼠标在url上
      this.project.shapeRenderer.renderRect(
        this.project.renderer.transformWorld2View(urlNode.urlRectangle),
        this.project.stageStyleManager.currentStyle.CollideBoxPreSelected,
        this.project.stageStyleManager.currentStyle.CollideBoxSelected,
        2 * this.project.camera.currentScale,
        0,
      );
      // 绘制提示
      this.project.textRenderer.renderText(
        "双击打开链接",
        this.project.renderer.transformWorld2View(urlNode.rectangle.leftBottom.add(new Vector(0, 20))),
        Renderer.FONT_SIZE * 0.5 * this.project.camera.currentScale,
        this.project.stageStyleManager.currentStyle.StageObjectBorder,
      );
    }
  }
}
