import type { Project } from "@/core/Project";
import type { StageObject } from "@/core/stage/stageObject/abstract/StageObject";
import { FileCardNode } from "@/core/stage/stageObject/entity/FileCardNode";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { InspirationCardNode } from "@/core/stage/stageObject/entity/InspirationCardNode";
import { Rectangle } from "@graphif/shapes";
import { boundsWithImageLabel } from "./ImageLabel";

export type BoardSnapshotOptions = {
  /** 只画这些对象（连它们的连线要自己放进来）；不给就画整块白板 */
  objects?: StageObject[];
  /** 按白板坐标取景，已包含需要的留白 */
  region?: Rectangle;
  /** 公式图片导致浏览器拒绝导出时，重试可改用公式源码 */
  mathAsText?: boolean;
  /** 一个白板单位画成几个像素，默认 2：放大一倍，贴到别处不糊 */
  pixelsPerUnit?: number;
  /** 图片最长边不超过多少像素，超了就整体缩小，默认 4096 */
  maxSide?: number;
  /** 底是透明的；默认用白板的底色 */
  transparent?: boolean;
};

/** 四周留的空，白板单位 */
const MARGIN = 24;

/** 图片卡片的位图是第一次上屏时才解码的；没上过屏的要等它解出来，不然画出来是空框 */
function stillDecoding(project: Project, object: StageObject): boolean {
  if (object instanceof ImageNode) return object.state === "loading";
  if (object instanceof FileCardNode) {
    if (!object.attachmentId || !project.attachments.get(object.attachmentId)) return false;
    object.ensureThumbnail();
    return !object.bitmap;
  }
  if (object instanceof InspirationCardNode) {
    if (!object.attachmentId || !project.attachments.get(object.attachmentId)) return false;
    object.ensureCover();
    return !object.bitmap;
  }
  return false;
}

async function waitForImages(project: Project, objects: StageObject[]) {
  // 解不出来的图不能一直等，过了这个时间就照现在的样子画
  const deadline = performance.now() + 1500;
  while (objects.some((object) => stillDecoding(project, object)) && performance.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

/** 这张图画哪一块、放大多少、出来多大。没有东西可画时是 null */
function layout(project: Project, options: BoardSnapshotOptions) {
  const objects = options.objects ?? project.stage;
  if (objects.length === 0) return null;
  const bounds =
    options.region ??
    Rectangle.getBoundingRectangle(
      objects.map((object) => boundsWithImageLabel(project, object)),
      MARGIN,
    );
  const maxSide = options.maxSide ?? 4096;
  const scale = Math.min(options.pixelsPerUnit ?? 2, maxSide / bounds.width, maxSide / bounds.height);
  return {
    bounds,
    scale,
    width: Math.max(1, Math.round(bounds.width * scale)),
    height: Math.max(1, Math.round(bounds.height * scale)),
    /** 因为超过了最长边上限而缩小过 */
    shrunk: scale < (options.pixelsPerUnit ?? 2),
  };
}

/** 导出窗口里先告诉用户这张图会有多大 */
export function boardImageSize(project: Project, options: BoardSnapshotOptions = {}) {
  const plan = layout(project, options);
  return plan && { width: plan.width, height: plan.height, shrunk: plan.shrunk };
}

/**
 * 把白板（或其中一部分对象）画到一块新的画布上。
 * 借白板自己的渲染器画：临时把它的画布、镜头换成这次要的，画完一帧立刻换回来，中间不让出执行权，
 * 所以屏幕上看不出变化，也不用停掉白板的刷新。选中框不画进去。
 */
function drawBoard(project: Project, options: BoardSnapshotOptions): HTMLCanvasElement | null {
  const plan = layout(project, options);
  if (!plan) return null;
  const { bounds, scale } = plan;
  const canvas = document.createElement("canvas");
  canvas.width = plan.width;
  canvas.height = plan.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    if (options.region) throw new Error("screenshot.context");
    return null;
  }

  const { camera, renderer } = project;
  const saved = {
    element: project.canvas.element,
    ctx: project.canvas.ctx,
    w: renderer.w,
    h: renderer.h,
    scale: camera.currentScale,
    targetScale: camera.targetScale,
    location: camera.location,
  };
  const selected = project.stageManager.getSelectedStageObjects();
  try {
    project.canvas.element = canvas;
    project.canvas.ctx = ctx;
    renderer.w = canvas.width;
    renderer.h = canvas.height;
    camera.currentScale = scale;
    camera.targetScale = scale;
    camera.location = bounds.center;
    for (const object of selected) object.isSelected = false;
    renderer.renderStageForSnapshot(
      options.objects ? new Set(options.objects) : null,
      options.transparent ? null : project.stageStyleManager.currentStyle.Background.toNewAlpha(1),
      options.mathAsText,
    );
  } finally {
    for (const object of selected) object.isSelected = true;
    project.canvas.element = saved.element;
    project.canvas.ctx = saved.ctx;
    renderer.w = saved.w;
    renderer.h = saved.h;
    camera.currentScale = saved.scale;
    camera.targetScale = saved.targetScale;
    camera.location = saved.location;
  }
  return canvas;
}

/** 把白板或其中一部分对象画成一张 PNG。没有东西可画时返回 null */
export async function renderBoardImage(project: Project, options: BoardSnapshotOptions = {}): Promise<Blob | null> {
  const objects = options.objects ?? project.stage;
  const region = options.region;
  await waitForImages(
    project,
    region ? objects.filter((object) => region.isCollideWith(boundsWithImageLabel(project, object))) : objects,
  );
  const canvas = drawBoard(project, options);
  if (!canvas) return null;
  try {
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  } finally {
    // 连续截多组大图时及时释放离屏画布的像素缓冲区。
    canvas.width = canvas.height = 0;
  }
}
