import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import type { StageObject } from "@/core/stage/stageObject/abstract/StageObject";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import type { FileCardNode } from "@/core/stage/stageObject/entity/FileCardNode";
import type { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import type { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";
import { clampTextLines, getTextSize } from "@/utils/font";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { cardLookOf, DEFAULT_TEXT_SIZE, pictureRadius, renderFilledCard, TEXT_PADDING } from "./CardLook";
import { cardText } from "./FileCardContent";

export const imageLabelCorners = ["topLeft", "topRight", "bottomLeft", "bottomRight"] as const;
export type ImageLabelCorner = (typeof imageLabelCorners)[number];
type Picture = ImageNode | FileCardNode | SvgNode;
const lineSpacing = 1.4;
const titleEdge = 6;
const gap = 4;
// 编辑期间给输入框留出一行，不把临时占位写入白板文件。
const editingRows = new WeakMap<StageObject, { bottom: boolean; height: number }>();

/** 文件卡片的原图可能比卡片窄，按原始宽高比居中。 */
export function pictureBounds(node: Picture): Rectangle {
  if (!("rectangle" in node)) return node.collisionBox.getRectangle();
  const rect = node.rectangle;
  if (!("canCaption" in node) || !node.bitmap) return rect;
  const { width, height } = node.bitmap;
  const size = new Vector(width, height).multiply(Math.min(rect.width / width, rect.height / height));
  return new Rectangle(rect.center.subtract(size.multiply(0.5)), size);
}

function alignment(corner: ImageLabelCorner) {
  return {
    right: corner === "topRight" || corner === "bottomRight",
    bottom: corner === "bottomLeft" || corner === "bottomRight",
  };
}

function titleInset(width: number) {
  return Math.min(TEXT_PADDING.x, Math.max(0, (width - DEFAULT_TEXT_SIZE) / 2));
}

/** 只在标题一侧加一行。左右对齐和窄图折行都不能改变图片框的宽度。 */
function pictureFrame(bounds: Rectangle, bottom: boolean, contentHeight: number) {
  const height = titleEdge + contentHeight + gap;
  const top = bottom ? bounds.bottom : bounds.top - height;
  const rect = new Rectangle(new Vector(bounds.left, top), new Vector(bounds.width, height));
  const cardRect = new Rectangle(
    new Vector(bounds.left, bottom ? bounds.top : top),
    new Vector(bounds.width, bounds.height + height),
  );
  return { rect, cardRect };
}

/** 标题、原图和已有的图下说明共用一个外框。只扩展外框，原图的坐标和比例不变。 */
export function imageLabelLayout(project: Project, node: StageObject, frame?: Rectangle) {
  if (!("imageLabel" in node) || !("imageLabelCorner" in node) || Settings.protectingPrivacy) return;
  const editing = editingRows.get(node);
  if (!node.imageLabel && !editing) return;
  const picture = node as Picture;
  const bounds = frame ?? node.collisionBox.getRectangle();
  if (!(bounds.width > 0 && bounds.height > 0)) return;
  const size = Math.min(DEFAULT_TEXT_SIZE, bounds.width);
  if (editing) return { ...pictureFrame(bounds, editing.bottom, editing.height), size, lines: [] };
  const { right, bottom } = alignment(picture.imageLabelCorner);
  const inset = titleInset(bounds.width);
  const maxWidth = bounds.width - 2 * inset;
  const lineHeight = size * lineSpacing;
  const measure = (line: string) => getTextSize(line, size).x;
  // 载入分组时可能还未创建文字渲染器。
  const lines =
    project.textRenderer?.layoutClampedLines(picture.imageLabel, size, maxWidth, 2) ??
    clampTextLines(picture.imageLabel, maxWidth, 2, measure);
  if (!lines.length) return;
  const { rect, cardRect } = pictureFrame(bounds, bottom, lineHeight * lines.length);
  const top = rect.top + (bottom ? gap : titleEdge);
  return {
    rect,
    cardRect,
    size,
    lines: lines.map((line, i) => ({
      line,
      center: new Vector(
        right ? bounds.right - inset - measure(line) / 2 : bounds.left + inset + measure(line) / 2,
        top + (i + 0.5) * lineHeight,
      ),
    })),
  };
}

/** 视口、分组、自动连线和导出按整张卡片计算。 */
export function boundsWithImageLabel(project: Project, node: StageObject): Rectangle {
  const frame = node.collisionBox.getRectangle();
  return imageLabelLayout(project, node, frame)?.cardRect ?? frame;
}

/** 0.01、0.99 表示自动停在边的中点，见 Edge.getExactEdgePositionByRate。 */
export function automaticImageEndpoint(rate: Vector): boolean {
  return (rate.x === 0.5 && rate.y === 0.5) || rate.x === 0.01 || rate.x === 0.99 || rate.y === 0.01 || rate.y === 0.99;
}

export function renderImageLabel(
  project: Project,
  layout: NonNullable<ReturnType<typeof imageLabelLayout>>,
  text: Color,
) {
  const scale = project.camera.currentScale;
  for (const { line, center } of layout.lines) {
    project.textRenderer.renderTextFromCenter(
      line,
      project.renderer.transformWorld2View(center),
      layout.size * scale,
      text,
    );
  }
}

/** 粘贴图片与 SVG 共用卡片的绘制、裁剪和选中轮廓。无标题的 SVG 和背景图保持无框。 */
export function renderBoardPicture(project: Project, node: ImageNode | SvgNode, renderImage: () => void) {
  const bounds = node.collisionBox.getRectangle();
  const label = imageLabelLayout(project, node, bounds);
  const frame = label?.cardRect ?? bounds;
  const bare = !label && (!("isBackground" in node) || node.isBackground);
  const radius = bare ? 0 : pictureRadius(project);
  if (bare) renderImage();
  else {
    const look = cardLookOf(project, Color.Transparent);
    renderFilledCard(project, project.renderer.transformWorld2View(frame), look, { radius }, () => {
      renderImage();
      if (label) renderImageLabel(project, label, look.text);
    });
  }
  if (node.isSelected) {
    project.collisionBoxRenderer.render(
      label ? new CollisionBox([frame]) : node.collisionBox,
      project.stageStyleManager.currentStyle.CollideBoxSelected,
      false,
      radius,
    );
  }
}

function saveLabelChange(project: Project, node: Picture) {
  for (let parent = node.parentSection; parent; parent = parent.parentSection) parent.adjustLocationAndSize();
  project.historyManager.recordStep();
}

export function setImageLabelCorner(project: Project, node: Picture, corner: ImageLabelCorner) {
  if (node.imageLabelCorner === corner) return;
  node.imageLabelCorner = corner;
  saveLabelChange(project, node);
}

export async function editImageLabel(project: Project, node: Picture) {
  if (Settings.protectingPrivacy) return;
  project.camera.stopImmediately();
  project.entityMoveManager.stopImmediately();
  const bounds = node.collisionBox.getRectangle();
  const { right, bottom } = alignment(node.imageLabelCorner);
  const toClient = (point: Vector) => project.canvas.viewToClient(project.renderer.transformWorld2View(point));
  const start = toClient(bounds.leftTop);
  const end = toClient(bounds.rightBottom);
  const scale = project.camera.currentScale * project.canvas.viewToClientScale().y;
  const fontSize = Math.max(14, Math.min(DEFAULT_TEXT_SIZE * scale, 40));
  const inset = (titleInset(bounds.width) * scale) / 2;
  const left = Math.max(8, start.x + inset);
  const width = Math.max(1, Math.min(window.innerWidth - 8, end.x - inset) - left);
  const height = Math.ceil(fontSize * lineSpacing);
  const above = start.y - height - gap * scale;
  const below = end.y + gap * scale;
  const fitsBelow = below + height <= window.innerHeight - 8;
  const useBottom = below >= 8 && fitsBelow && (bottom || above < 8);
  const top = Math.max(8, Math.min(useBottom ? below : above, window.innerHeight - height - 8));
  const look = cardLookOf(project, Color.Transparent);
  const wasLocked = project.controller.isCameraLocked;
  project.controller.isCameraLocked = true;
  editingRows.set(node, { bottom: useBottom, height: height / scale });
  let value: string;
  try {
    value = await project.inputElement.textarea(
      node.imageLabel,
      undefined,
      {
        position: "fixed",
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
        boxSizing: "border-box",
        resize: "none",
        padding: `0 ${Math.max(0, inset - 1)}px`,
        borderRadius: "0.4em",
        border: `1px solid ${look.border.toString()}`,
        fontFamily: Settings.defaultFontFamily,
        fontWeight: "normal",
        whiteSpace: "pre",
        maxHeight: `${height}px`,
        overflow: "hidden",
        fontSize: `${fontSize}px`,
        lineHeight: `${height - 2}px`,
        textAlign: right ? "right" : "left",
        backgroundColor: look.fill.toString(),
        color: look.text.toString(),
      },
      true,
      true,
      width,
      { label: cardText("imageLabel.hint"), maxLength: 80 },
    );
  } finally {
    editingRows.delete(node);
    project.controller.isCameraLocked = wasLocked;
  }
  const next = value.replace(/[\r\n]+/g, " ").trim();
  if (node.imageLabel !== next) {
    node.imageLabel = next;
    saveLabelChange(project, node);
  }
}
