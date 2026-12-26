import { Project, service } from "@/core/Project";
import { renderBoardPicture } from "@/core/research/ImageLabel";
import { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";

/**
 * 渲染SVG节点
 */
@service("svgNodeRenderer")
export class SvgNodeRenderer {
  constructor(private readonly project: Project) {}

  // 渲染SVG节点
  render(svgNode: SvgNode) {
    renderBoardPicture(this.project, svgNode, () =>
      this.project.imageRenderer.renderImageElement(
        svgNode.image,
        this.project.renderer.transformWorld2View(svgNode.collisionBox.getRectangle().location),
        svgNode.scale,
      ),
    );
  }
}
