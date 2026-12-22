import { loadAllServicesBeforeInit } from "@/core/loadAllServices";
import { Project } from "@/core/Project";
import { PathString } from "@/utils/pathString";
import { RecentFileManager } from "../dataFileService/RecentFileManager";
import { ReferenceFileScanner } from "../dataFileService/ReferenceFileScanner";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { URI } from "vscode-uri";
import { sleep } from "@/utils/sleep";
import { Rectangle } from "@graphif/shapes";

/**
 * 从一个文件中生成截图
 */
export namespace GenerateScreenshot {
  /**
   * 创建临时Canvas并渲染Project
   * @param project 项目实例
   * @param targetRect 目标矩形区域
   * @param maxDimension 自定义最大边长度，默认为1920
   * @returns 截图的Blob对象
   */
  async function renderProjectToBlob(
    project: Project,
    targetRect: Rectangle,
    maxDimension: number = 1920,
  ): Promise<Blob> {
    // 计算缩放比例，确保最终截图宽高不超过maxDimension
    let scaleFactor = 1;
    if (targetRect.width > maxDimension || targetRect.height > maxDimension) {
      const widthRatio = maxDimension / targetRect.width;
      const heightRatio = maxDimension / targetRect.height;
      scaleFactor = Math.min(widthRatio, heightRatio);
    }
    project.camera.currentScale = scaleFactor;
    project.camera.targetScale = scaleFactor;

    // 设置相机位置到目标矩形的中心
    project.camera.location = targetRect.center;

    // 创建临时Canvas
    const tempCanvas = document.createElement("canvas");
    const deviceScale = window.devicePixelRatio;
    const canvasWidth = Math.min(targetRect.width * scaleFactor + 2, maxDimension + 2);
    const canvasHeight = Math.min(targetRect.height * scaleFactor + 2, maxDimension + 2);
    tempCanvas.width = canvasWidth * deviceScale;
    tempCanvas.height = canvasHeight * deviceScale;
    tempCanvas.style.width = `${canvasWidth}px`;
    tempCanvas.style.height = `${canvasHeight}px`;
    const tempCtx = tempCanvas.getContext("2d")!;
    tempCtx.scale(deviceScale, deviceScale);

    // 保存原Canvas和渲染器尺寸
    const originalCanvas = project.canvas.element;
    const originalRendererWidth = project.renderer.w;
    const originalRendererHeight = project.renderer.h;

    try {
      // 设置临时Canvas
      project.canvas.element = tempCanvas;
      project.canvas.ctx = tempCtx;
      // 更新渲染器尺寸
      project.renderer.w = canvasWidth;
      project.renderer.h = canvasHeight;
      project.renderer.forSnapshot = true;

      // 渲染
      project.loop();
      await sleep(1000); // 1s
      project.pause();

      // 将Canvas内容转换为Blob
      const blob = await new Promise<Blob>((resolve, reject) => {
        tempCanvas.toBlob((blob) => {
          if (blob?.size) {
            resolve(blob);
          } else {
            reject(new Error("screenshot.empty"));
          }
        }, "image/png");
      });

      return blob;
    } finally {
      // 恢复原Canvas
      project.canvas.element = originalCanvas;
      project.canvas.ctx = originalCanvas.getContext("2d")!;
      project.renderer.forSnapshot = false;
      // 恢复渲染器尺寸
      project.renderer.w = originalRendererWidth;
      project.renderer.h = originalRendererHeight;

      // 清理临时资源
      tempCanvas.remove();
    }
  }

  /**
   * 根据文件名查找对应的 URI
   *
   * 查找优先级：
   * 1. 若提供了 currentProjectPath，优先在当前项目的引用文件夹中查找
   * 2. 兜底：从最近打开文件列表中查找
   *
   * @returns 找到时返回 URI，否则返回 undefined
   */
  async function resolveFileUri(fileName: string, currentProjectPath?: string): Promise<URI | undefined> {
    if (currentProjectPath) {
      const foundPath = await ReferenceFileScanner.findFileInReferenceFolder(currentProjectPath, fileName);
      if (foundPath) return URI.file(foundPath);
    }
    const recentFiles = await RecentFileManager.getRecentFiles();
    const file = recentFiles.find((f) => PathString.getFileNameFromPath(f.uri.fsPath) === fileName);
    return file?.uri;
  }

  async function renderReference(
    uri: URI,
    maxDimension: number,
    region: (project: Project) => Rectangle | undefined,
  ): Promise<Blob | undefined> {
    const project = new Project(uri);
    try {
      loadAllServicesBeforeInit(project);
      await project.init();
      const rect = region(project);
      if (rect) return await renderProjectToBlob(project, rect, maxDimension);
    } finally {
      // 缺少目标分组或 PNG 编码失败时也要释放临时白板上的资源和监听。
      await project.dispose();
    }
  }

  /**
   * 根据文件名和分组框名生成截图
   *
   * @param fileName 文件名
   * @param sectionName 分组框名
   * @param maxDimension 自定义最大边长度，默认为1920
   * @param currentProjectPath 当前项目路径（用于在引用文件夹中优先查找）
   * @returns 截图的Blob对象
   */
  export async function generateSection(
    fileName: string,
    sectionName: string,
    maxDimension: number = 1920,
    currentProjectPath?: string,
  ): Promise<Blob | undefined> {
    try {
      const fileUri = await resolveFileUri(fileName, currentProjectPath);
      if (!fileUri) return undefined;

      return await renderReference(fileUri, maxDimension, (project) => {
        const section = project.stage.find((obj) => obj instanceof Section && obj.text === sectionName);
        if (!section) console.error(`分组框 【${sectionName}】 没有发现 in file ${fileName}`);
        return section?.collisionBox.getRectangle();
      });
    } catch (error) {
      console.error("根据Section生成截图失败", error);
      return undefined;
    }
  }

  /**
   * 生成整个文件内容的广视野截图
   *
   * @param fileName 文件名
   * @param maxDimension 自定义最大边长度，默认为1920
   * @param currentProjectPath 当前项目路径（用于在引用文件夹中优先查找）
   * @returns 截图的Blob对象
   */
  export async function generateFullView(
    fileName: string,
    maxDimension: number = 1920,
    currentProjectPath?: string,
  ): Promise<Blob | undefined> {
    try {
      const fileUri = await resolveFileUri(fileName, currentProjectPath);
      if (!fileUri) return undefined;

      return await renderReference(fileUri, maxDimension, (project) => {
        project.camera.reset();
        const size = project.stageManager.getSize();
        return new Rectangle(project.stageManager.getCenter().subtract(size.divide(2)), size);
      });
    } catch (error) {
      console.error("生成广视野截图失败", error);
      return undefined;
    }
  }

  /**
   * 活动白板仍可能接收输入。用同步的单帧离屏绘制，避免等 PNG 编码时占用用户的画布和相机。
   * maxDimension 限制实际像素数，不随设备像素比放大。
   */
  export async function generateFromActiveProject(
    project: Project,
    targetRect: Rectangle,
    maxDimension: number = 1920,
    options: { mathAsText?: boolean } = {},
  ): Promise<Blob> {
    if (
      ![targetRect.left, targetRect.top, targetRect.right, targetRect.bottom, maxDimension].every(Number.isFinite) ||
      targetRect.width <= 0 ||
      targetRect.height <= 0 ||
      maxDimension < 1
    ) {
      throw new Error("screenshot.bounds");
    }
    const { renderBoardImage } = await import("@/core/research/BoardSnapshot");
    const blob = await renderBoardImage(project, {
      region: Rectangle.getBoundingRectangle([targetRect], 40),
      maxSide: maxDimension,
      mathAsText: options.mathAsText,
    });
    if (!blob?.size) throw new Error("screenshot.empty");
    return blob;
  }
}
