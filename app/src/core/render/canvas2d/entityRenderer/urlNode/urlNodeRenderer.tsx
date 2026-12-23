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
    const titleFontSize = Renderer.FONT_SIZE * this.project.camera.currentScale;
    const url = urlNode.url.length > 35 ? urlNode.url.slice(0, 35) + "..." : urlNode.url;
    // 视野缩放过小就不渲染内部文字和分界线，标题和网址各画一条横条
    if (titleFontSize <= Settings.ignoreTextNodeTextRenderLessThanFontSize) {
      const renderBar = (text: string, top: number, fontSize: number, heading: boolean) => {
        const location = urlNode.rectangle.location.add(new Vector(Renderer.NODE_PADDING, top + Renderer.NODE_PADDING));
        const size = new Vector(getTextSize(text, fontSize).x, fontSize);
        renderTextBar(this.project, new Rectangle(location, size), fontSize, look.text, heading);
      };
      renderBar(urlNode.title, 0, Renderer.FONT_SIZE, true);
      renderBar(url, UrlNode.titleHeight, Renderer.FONT_SIZE * 0.5, false);
    } else {
      // 绘制标题
      if (!urlNode.isEditingTitle) {
        this.project.textRenderer.renderText(
          urlNode.title,
          this.project.renderer.transformWorld2View(urlNode.rectangle.location.add(Vector.same(Renderer.NODE_PADDING))),
          titleFontSize,
          look.text,
        );
      }
      // 绘制分界线
      this.project.curveRenderer.renderDashedLine(
        this.project.renderer.transformWorld2View(urlNode.rectangle.location.add(new Vector(0, UrlNode.titleHeight))),
        this.project.renderer.transformWorld2View(
          urlNode.rectangle.location.add(new Vector(urlNode.rectangle.size.x, UrlNode.titleHeight)),
        ),
        look.text.toNewAlpha(0.35),
        1 * this.project.camera.currentScale,
        4 * this.project.camera.currentScale,
      );
      // 绘制url
      this.project.textRenderer.renderText(
        url,
        this.project.renderer.transformWorld2View(
          urlNode.rectangle.location.add(
            new Vector(Renderer.NODE_PADDING, UrlNode.titleHeight + Renderer.NODE_PADDING),
          ),
        ),
        Renderer.FONT_SIZE * 0.5 * this.project.camera.currentScale,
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
