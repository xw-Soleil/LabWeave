import { Project, service } from "@/core/Project";
import { ConnectableAssociation } from "@/core/stage/stageObject/abstract/Association";
import { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { StageObject } from "@/core/stage/stageObject/abstract/StageObject";
import { Edge } from "@/core/stage/stageObject/association/Edge";
import { MultiTargetUndirectedEdge } from "@/core/stage/stageObject/association/MutiTargetUndirectedEdge";
import { renderBoardImage } from "@/core/research/BoardSnapshot";
import { resolveSourcePath, rewriteSerializedFileCardPaths, toStoredSourcePath } from "@/core/research/FileCardFactory";
import { rotatedImageBlob } from "@/core/research/ImageRotation";
import { nudgeEntitiesOutOfOverlap } from "@/core/research/OverlapResolver";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { FileCardNode } from "@/core/stage/stageObject/entity/FileCardNode";
import { InspirationCardNode } from "@/core/stage/stageObject/entity/InspirationCardNode";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { MediaNode } from "@/core/stage/stageObject/entity/MediaNode";
import { PenStroke } from "@/core/stage/stageObject/entity/PenStroke";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { Serialized } from "@/types/node";
import { Color, ProgressNumber, Vector } from "@graphif/data-structures";
import { serialize } from "@graphif/serializer";
import { deserializeStageObjects } from "@/core/research/LegacyMathCards";
import { Rectangle } from "@graphif/shapes";
import { invoke } from "@tauri-apps/api/core";
import { Image as TauriImage } from "@tauri-apps/api/image";
import { readImage, readText, writeImage, writeText } from "@tauri-apps/plugin-clipboard-manager";
import i18next from "i18next";
import _ from "lodash";
import { toast } from "sonner";
import { v4 } from "uuid";
import { MouseLocation } from "../../controlService/MouseLocation";
import { EntityShrinkEffect } from "../../feedbackService/effectEngine/concrete/EntityShrinkEffect";
import { PenStrokeDeletedEffect } from "../../feedbackService/effectEngine/concrete/PenStrokeDeletedEffect";
import { RectangleNoteEffect } from "../../feedbackService/effectEngine/concrete/RectangleNoteEffect";
import { RectangleNoteReversedEffect } from "../../feedbackService/effectEngine/concrete/RectangleNoteReversedEffect";
import { RectanglePushInEffect } from "../../feedbackService/effectEngine/concrete/RectanglePushInEffect";
import { VirtualClipboard } from "./VirtualClipboard";
import { CopyEngineImage } from "./copyEngineImage";
import { CopyEngineText } from "./copyEngineText";
import { CopyEngineUtils } from "./copyEngineUtils";

/**
 * 专门用来管理节点复制的引擎
 */
@service("copyEngine")
export class CopyEngine {
  private copyEngineImage: CopyEngineImage;
  private copyEngineText: CopyEngineText;

  constructor(private readonly project: Project) {
    this.copyEngineImage = new CopyEngineImage(project);
    this.copyEngineText = new CopyEngineText(project);
  }

  /**
   * 用户按下了ctrl+c，
   * 将当前选中的节点复制到虚拟粘贴板
   * 也要将选中的部分复制到系统粘贴板
   */
  async copy() {
    if (await this.copySelectedEntities()) {
      // 最后清空所有选择
      this.project.stageManager.clearSelectAll();
    }
  }

  /**
   * 剪切：复制，然后删掉复制的实体。
   * 不能先调 copy()，它最后会清空选择，后面就不知道该删什么了。
   */
  async cut() {
    const copiedEntities = await this.copySelectedEntities();
    if (!copiedEntities) return;
    // 和 Delete 键一样跳过锁定分组框里的东西和背景图；复制要等附件读完，这期间可能已经被别的操作删掉了
    const stageObjects = new Set<StageObject>(this.project.stage);
    const deletableEntities = copiedEntities.filter(
      (entity) =>
        stageObjects.has(entity) &&
        !this.project.sectionMethods.isObjectBeLockedBySection(entity) &&
        !(entity instanceof ImageNode && entity.isBackground),
    );
    for (const entity of deletableEntities) {
      this.project.effects.addEffect(
        entity instanceof PenStroke
          ? PenStrokeDeletedEffect.fromPenStroke(entity)
          : EntityShrinkEffect.fromEntity(entity),
      );
    }
    // 复制不记历史，deleteEntities 记一步，所以撤销一次就能恢复
    this.project.stageManager.deleteEntities(deletableEntities);
  }

  /**
   * 把选中的实体复制到虚拟剪贴板和系统剪贴板，不改选择。
   * 返回复制了的实体；没选中实体时清空虚拟剪贴板并返回 null。
   */
  private async copySelectedEntities(): Promise<Entity[] | null> {
    // 获取所有选中的实体，不能包含关系
    const selectedEntities = this.project.stageManager.getSelectedEntities();
    if (selectedEntities.length === 0) {
      // 如果没有选中东西，就是清空虚拟粘贴板
      VirtualClipboard.clear();
      toast.info("当前没有选中任何实体，已清空了虚拟剪贴板");
      return null;
    }
    const copiedStageObjects = CopyEngineUtils.getAllStageObjectFromEntities(this.project, selectedEntities);
    // 系统剪贴板要在按键、点菜单的这一下里就开始写（WebView 只在用户操作的当下放行），所以放在最前面，等到后面再看结果
    const systemClipboardWritten = this.writeSystemClipboard(selectedEntities, copiedStageObjects);

    // 收集所有需要复制的附件（ImageNode 和 SvgNode 的附件）
    const attachmentMap = await CopyEngineUtils.collectAttachmentFromStageObjects(this.project, copiedStageObjects);

    // 深拷贝一下数据，只有在粘贴的时候才刷新uuid
    const serializedCopiedStageObjects = serialize(copiedStageObjects);
    // 文件卡片存的是相对本工程的路径，可能粘贴到别的文件夹里的工程，先换成绝对路径，粘贴时再换回来。
    // 选中 Section 时，里面的卡片内联在 Section 的 children 里，顶层只剩一个引用，所以要整棵树找
    rewriteSerializedFileCardPaths(serializedCopiedStageObjects, (sourcePath) =>
      resolveSourcePath(this.project, sourcePath),
    );

    // 将舞台对象和附件一起存储到虚拟粘贴板
    const copyGeneration = VirtualClipboard.copy({
      stageObjects: serialize(serializedCopiedStageObjects),
      attachments: Object.fromEntries(attachmentMap),
    });

    const rect = Rectangle.getBoundingRectangle(selectedEntities.map((it) => it.collisionBox.getRectangle()));
    this.project.effects.addEffect(new RectangleNoteReversedEffect(new ProgressNumber(0, 100), rect, Color.Green));

    await systemClipboardWritten;
    // 记下复制完成时系统剪贴板里是什么，粘贴时对比，就知道用户之后有没有在别处复制新东西
    VirtualClipboard.rememberSystemClipboardText(copyGeneration, await readSystemClipboardSnapshot());
    return selectedEntities;
  }

  /**
   * 系统剪贴板里放一张选中内容的图片，连同其中文本节点的文字：贴到聊天、文档里是图，贴到只收文字的地方是字。
   * 贴回白板不看这些，用的是虚拟剪贴板里的节点。
   */
  private async writeSystemClipboard(selectedEntities: Entity[], copiedStageObjects: StageObject[]) {
    // 没有叠字的单图直接复制原图。有图上文字时要把文字一起画到系统剪贴板。
    if (selectedEntities.length === 1 && selectedEntities[0] instanceof ImageNode && !selectedEntities[0].imageLabel) {
      const imageNode = selectedEntities[0] as ImageNode;
      const blob = this.project.attachments.get(imageNode.attachmentId);
      if (blob) {
        toast.success("已将选中的图片复制到系统剪贴板");
        const upright = await rotatedImageBlob(blob, imageNode.rotation);
        await writeImage(await TauriImage.fromBytes(await upright.arrayBuffer()));
      }
      return;
    }
    const text = selectedEntities
      .filter((it): it is TextNode => it instanceof TextNode)
      .map((it) => it.text)
      .join("\n\n");
    await writeImageAndText(renderBoardImage(this.project, { objects: copiedStageObjects }), text);
  }

  /** 右键「复制为图片」：只往系统剪贴板放一张选中内容的图片，之后在白板里粘贴，贴上来的也是这张图 */
  async copyAsImage() {
    const selectedEntities = this.project.stageManager.getSelectedEntities();
    if (selectedEntities.length === 0) return;
    const objects = CopyEngineUtils.getAllStageObjectFromEntities(this.project, selectedEntities);
    await writeImageAndText(renderBoardImage(this.project, { objects }), "");
    toast.success(i18next.t("clipboard.copiedAsImage", { ns: "research" }));
  }

  /**
   * 用户按下了ctrl+v，将粘贴板数据粘贴到画布上
   */
  async paste() {
    if (await this.hasFreshVirtualClipboardData()) {
      this.virtualClipboardPaste("pointer");
    } else {
      await this.pasteFromSystemClipboard();
    }
  }

  /**
   * 原位粘贴：坐标和复制时一模一样，用来剪切后贴回原处、或贴到另一块白板的同一位置。
   * 从别处复制来的文字和图片没有原位置，照常贴到鼠标处。
   */
  async pasteWithOriginLocation() {
    if (await this.hasFreshVirtualClipboardData()) {
      this.virtualClipboardPaste("origin");
    } else {
      await this.pasteFromSystemClipboard();
    }
  }

  /** 虚拟剪贴板可以反复粘贴；但用户在别处复制了新东西以后，就该贴新的了 */
  private async hasFreshVirtualClipboardData(): Promise<boolean> {
    if (!VirtualClipboard.hasData()) return false;
    if (VirtualClipboard.isOutdatedBy(await readSystemClipboardSnapshot())) {
      VirtualClipboard.clear();
    }
    return VirtualClipboard.hasData();
  }

  /**
   * pointer：贴到鼠标处（Cmd+V）；origin：贴在原坐标。
   * 粘贴后虚拟剪贴板留着，可以连续粘贴多份。
   */
  virtualClipboardPaste(placement: "pointer" | "origin") {
    this.pasteAt(this.instantiateVirtualClipboard(), placement);
  }

  /** 把虚拟剪贴板里的数据变成一份新的舞台对象：新的 uuid、新的附件，文件卡片路径换成相对本工程 */
  private instantiateVirtualClipboard(): StageObject[] {
    const clipboardData = VirtualClipboard.paste();

    // 兼容旧格式：如果直接是序列化数据，则没有附件
    let pastDataSerialized: any;
    let attachmentsData: Record<string, { data: ArrayBuffer; type: string }> | undefined;

    if (clipboardData && typeof clipboardData === "object" && "stageObjects" in clipboardData) {
      // 新格式：包含附件数据
      pastDataSerialized = clipboardData.stageObjects;
      attachmentsData = clipboardData.attachments;
    } else {
      // 旧格式：只有序列化数据
      pastDataSerialized = clipboardData;
    }

    // deserialize 会就地把传进去的数据换成实例，不先拷贝的话，下一次粘贴会和这次共用碰撞箱等对象
    const pasteData: StageObject[] = deserializeStageObjects(_.cloneDeep(pastDataSerialized), this.project);

    // 处理附件：将附件添加到新项目中，并建立 oldAttachmentId -> newAttachmentId 的映射
    const attachmentIdMap = new Map<string, string>();
    if (attachmentsData) {
      for (const [oldAttachmentId, attachmentInfo] of Object.entries(attachmentsData)) {
        // 将 ArrayBuffer 转换回 Blob
        const blob = new Blob([attachmentInfo.data], { type: attachmentInfo.type });
        // 添加到新项目并生成新的 UUID
        const newAttachmentId = this.project.addAttachment(blob);
        attachmentIdMap.set(oldAttachmentId, newAttachmentId);
      }
    }

    // 粘贴的时候刷新UUID
    for (const stageObject of pasteData) {
      if (stageObject instanceof Entity) {
        // @ts-expect-error 没办法，只能这么做了，否则会出现移动速度2倍甚至n倍的bug
        stageObject.project = this.project;
        const newUUID = v4();
        const oldUUID = stageObject.uuid;
        stageObject.uuid = newUUID;

        // 更新附件ID（如果是 ImageNode 或 SvgNode）
        if (stageObject instanceof ImageNode) {
          const oldAttachmentId = stageObject.attachmentId;
          if (oldAttachmentId && attachmentIdMap.has(oldAttachmentId)) {
            const newAttachmentId = attachmentIdMap.get(oldAttachmentId)!;
            stageObject.attachmentId = newAttachmentId;
            // 重新加载图片附件
            const blob = this.project.attachments.get(newAttachmentId);
            if (blob) {
              createImageBitmap(blob).then((bitmap) => {
                stageObject.bitmap = bitmap;
                stageObject.state = "success";
                // 设置碰撞箱
                stageObject.scaleUpdate(0);
              });
            }
          }
        } else if (stageObject instanceof SvgNode) {
          const oldAttachmentId = stageObject.attachmentId;
          if (oldAttachmentId && attachmentIdMap.has(oldAttachmentId)) {
            const newAttachmentId = attachmentIdMap.get(oldAttachmentId)!;
            stageObject.attachmentId = newAttachmentId;
            // 重新加载 SVG 附件
            const blob = this.project.attachments.get(newAttachmentId);
            if (blob) {
              const url = URL.createObjectURL(blob);
              stageObject.image = new Image();
              stageObject.image.src = url;
              stageObject.image.onload = () => {
                stageObject.originalSize = new Vector(stageObject.image.naturalWidth, stageObject.image.naturalHeight);
                stageObject.collisionBox = new CollisionBox([
                  new Rectangle(
                    stageObject.collisionBox.getRectangle().location,
                    stageObject.originalSize.multiply(stageObject.scale),
                  ),
                ]);
              };
            }
          }
        } else if (stageObject instanceof MediaNode) {
          const oldAttachmentId = stageObject.attachmentId;
          if (oldAttachmentId && attachmentIdMap.has(oldAttachmentId)) {
            const newAttachmentId = attachmentIdMap.get(oldAttachmentId)!;
            stageObject.attachmentId = newAttachmentId;
            stageObject.reload();
          }
        } else if (stageObject instanceof FileCardNode) {
          // 缩略图在渲染时按新的 attachmentId 重新解码
          const oldAttachmentId = stageObject.attachmentId;
          if (oldAttachmentId && attachmentIdMap.has(oldAttachmentId)) {
            stageObject.attachmentId = attachmentIdMap.get(oldAttachmentId)!;
          }
          stageObject.sourcePath = toStoredSourcePath(
            this.project,
            resolveSourcePath(this.project, stageObject.sourcePath),
          );
        } else if (stageObject instanceof InspirationCardNode) {
          // 封面在渲染时按新的 attachmentId 重新解码
          const oldAttachmentId = stageObject.attachmentId;
          if (oldAttachmentId && attachmentIdMap.has(oldAttachmentId)) {
            stageObject.attachmentId = attachmentIdMap.get(oldAttachmentId)!;
          }
        }

        // 开始遍历所有关联，更新uuid
        for (const stageObject2 of pasteData) {
          if (stageObject2 instanceof ConnectableAssociation) {
            // 更新这个关系对象本身的uuid,因为目前还没有关系的关系，所以可以直接更新。
            stageObject2.uuid = v4();

            if (stageObject2 instanceof Edge) {
              if (stageObject2.source.uuid === oldUUID) {
                stageObject2.source.uuid = newUUID;
              }
              if (stageObject2.target.uuid === oldUUID) {
                stageObject2.target.uuid = newUUID;
              }
            } else if (stageObject2 instanceof MultiTargetUndirectedEdge) {
              for (const associationListItem of stageObject2.associationList) {
                if (associationListItem.uuid === oldUUID) {
                  associationListItem.uuid = newUUID;
                }
              }
            }
          }
        }
      }
    }
    return pasteData;
  }

  /**
   * 把粘贴内容的外接矩形中心对到鼠标处（pointer），或者原样留在原坐标（origin）。
   * 落点在分组框里就放进那个框；pointer 时最后把它整体挪到最近的空位，不推开别的卡片。整个粘贴记一步历史。
   */
  private pasteAt(pasteData: StageObject[], placement: "pointer" | "origin") {
    const pastedEntities = pasteData.filter((it) => it instanceof Entity) as Entity[];
    if (pastedEntities.length === 0) return;
    const bounds = Rectangle.getBoundingRectangle(pastedEntities.map((it) => it.collisionBox.getRectangle()));
    const dropLocation = placement === "pointer" ? this.pointerPasteLocation() : bounds.center;
    const offset =
      placement === "pointer" ? CopyEngineUtils.computePasteOffset(bounds, dropLocation) : Vector.getZero();
    // 要在放上舞台之前找，否则粘贴出来的分组框自己也会被找到
    const dropSection = this.findDropSection(dropLocation, bounds.translate(offset));
    // 放上舞台之前直接改坐标：放上去以后再 move()，会把原有的卡片一路推开
    if (!offset.isZero()) {
      for (const entity of pastedEntities) {
        CopyEngineUtils.rawShiftEntity(entity, offset);
      }
    }

    this.project.stageManager.clearSelectAll();
    this.project.stage.push(...pasteData);
    // 粘贴出的 Section / Edge 需要先重建运行时引用和层级树，分组框也在这一步按挪过的孩子重算大小
    this.project.stageManager.updateReferences();
    const pastedEntitySet = new Set<Entity>(pastedEntities);
    const topLevelEntities = pastedEntities.filter(
      (it) => it.parentSection === null || !pastedEntitySet.has(it.parentSection),
    );
    topLevelEntities.forEach((it) => (it.isSelected = true));
    if (dropSection) {
      this.project.sectionInOutManager.goInSection(topLevelEntities, dropSection);
    }
    if (placement === "pointer") {
      nudgeEntitiesOutOfOverlap(this.project, topLevelEntities);
      // 挪动锁定的分组框时它自己的碰撞箱不会跟着走，重建一次让所有分组框按孩子重新贴合
      this.project.stageManager.updateReferences();
    }

    const effectRect = Rectangle.getBoundingRectangle(topLevelEntities.map((it) => it.collisionBox.getRectangle()));
    this.project.effects.addEffect(new RectangleNoteEffect(new ProgressNumber(0, 50), effectRect, Color.Green));
    if (dropSection) {
      this.project.effects.addEffect(
        RectanglePushInEffect.sectionGoInGoOut(effectRect, dropSection.collisionBox.getRectangle()),
      );
    }
    this.project.historyManager.recordStep();
  }

  /**
   * 鼠标在这块白板的画布上就贴到鼠标处，否则贴到视野中心。
   * MouseLocation.x/y 只在鼠标落在画布上时更新，移到文件面板上以后还是旧值，所以用 clientX/clientY 判断鼠标现在在哪；
   * 从右键菜单点粘贴时菜单盖在画布上，x/y 停在右键的位置，正好贴到那里。
   */
  private pointerPasteLocation(): Vector {
    const rect = this.project.canvas.element.getBoundingClientRect();
    const { clientX, clientY } = MouseLocation;
    const isPointerOverCanvas =
      rect.width > 0 &&
      rect.height > 0 &&
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom;
    return isPointerOverCanvas
      ? this.project.renderer.transformView2World(MouseLocation.vector())
      : this.project.camera.location.clone();
  }

  private findDropSection(location: Vector, pastedBounds: Rectangle): Section | null {
    let section = this.project.sectionMethods.getInnermostSectionByLocation(location);
    // 会被粘贴内容整个盖住的框不当容器：比如原位粘贴一个分组框，落点正好在原来那个框里，应该放进它的父框
    while (section && section.collisionBox.getRectangle().isAbsoluteIn(pastedBounds)) {
      section = section.parentSection;
    }
    // 锁定的分组框不能往里放东西
    if (!section || this.project.sectionMethods.isObjectBeLockedBySection(section)) return null;
    return section;
  }

  /**
   * 走原生剪贴板读取。macOS 的 WebView 用网页剪贴板接口读别的程序复制的内容时，会先弹一个「粘贴」按钮让用户再点一次。
   * 先看有没有复制的文件，再读文字，最后读图片：访达复制文件时剪贴板里也有文件名文字和图标；
   * Word、Excel 复制文字时剪贴板里也附带一张渲染图，先读图片会把文字贴成图片。
   */
  private async pasteFromSystemClipboard() {
    // ResearchDrop 连着界面和标签页那一大串模块，用到时再加载
    const { pasteClipboardFiles } = await import("@/core/research/ResearchDrop");
    if (await pasteClipboardFiles(this.project, this.pointerPasteLocation())) return;
    const text = await readSystemClipboardText();
    if (text) {
      await this.copyEngineText.copyEnginePastePlainText(text);
      return;
    }
    try {
      await this.copyEngineImage.pasteImageFromSystemClipboard();
    } catch (err) {
      // 剪贴板空着、或者是贴不上来的东西时，原生接口只给一句英文报错
      toast.error(i18next.t("clipboard.nothingToPaste", { ns: "research" }), {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

/**
 * 往系统剪贴板放一张图，有文字时一并放上。
 * 先用网页的剪贴板接口，它能两样一起放；WebView 不放行（没赶上用户操作的那一下）或没有这个接口时退回原生接口，
 * 原生接口一次只能放一样，放图片；连图片也画不出来才只放文字。
 */
async function writeImageAndText(image: Promise<Blob | null>, text: string) {
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "image/png": image.then((blob) => blob ?? Promise.reject(new Error("nothingToDraw"))),
        ...(text ? { "text/plain": new Blob([text], { type: "text/plain" }) } : {}),
      }),
    ]);
    return;
  } catch {
    // 走下面的原生接口
  }
  const blob = await image;
  if (blob) await writeImage(await TauriImage.fromBytes(await blob.arrayBuffer()));
  else if (text) await writeText(text);
}

/**
 * 剪贴板里没有文字（比如是图片）时 arboard 会报错，这里当作空文字。
 */
async function readSystemClipboardText(): Promise<string> {
  try {
    return await readText();
  } catch {
    return "";
  }
}

function hashBytes(bytes: ArrayLike<number>): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    h1 = Math.imul(h1 ^ byte, 0x01000193);
    h2 = Math.imul(h2 ^ byte, 0x85ebca6b);
  }
  return `${bytes.length}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}

async function readSystemClipboardImageDigest(): Promise<string | null> {
  let image: Awaited<ReturnType<typeof readImage>>;
  try {
    image = await readImage();
  } catch {
    return null;
  }
  if (!image) return null;
  try {
    const { width, height } = await image.size();
    if (width <= 0 || height <= 0) return null;
    const rgba = await image.rgba();
    return `${width}x${height}:${hashBytes(rgba)}`;
  } finally {
    await image.close();
  }
}

/**
 * 按 pasteFromSystemClipboard 的同一顺序（文件 → 文字 → 图片）给系统剪贴板算一份指纹：
 * 白板里复制过图片以后，用户在别处又复制了另一张图、一段字或文件，都能看出来变了。
 */
async function readSystemClipboardSnapshot(): Promise<string> {
  const files = await invoke<string[]>("read_clipboard_file_paths");
  if (files.length > 0) return `files:${files.join("\n")}`;
  const text = await readSystemClipboardText();
  if (text) return `text:${text}`;
  const image = await readSystemClipboardImageDigest();
  if (image) return `image:${image}`;
  return "";
}

export function getRectangleFromSerializedEntities(serializedEntities: Serialized.Entity[]): Rectangle {
  const rectangles = [];
  for (const node of serializedEntities) {
    if (
      Serialized.isTextNode(node) ||
      Serialized.isSection(node) ||
      Serialized.isImageNode(node) ||
      Serialized.isUrlNode(node) ||
      Serialized.isPortalNode(node) ||
      Serialized.isSvgNode(node)
    ) {
      // 比较常规的矩形
      rectangles.push(new Rectangle(new Vector(...node.location), new Vector(...node.size)));
    }
    if (node.type === "core:connect_point") {
      rectangles.push(new Rectangle(new Vector(...node.location), new Vector(1, 1)));
    } else if (node.type === "core:pen_stroke") {
      // rectangles.push(new Rectangle(new Vector(...node.location), new Vector(1, 1)));
      // TODO: 画笔粘贴板矩形暂时不考虑
    }
  }
  return Rectangle.getBoundingRectangle(rectangles);
}
