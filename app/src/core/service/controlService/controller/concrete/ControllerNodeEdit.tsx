import { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { ControllerClass } from "@/core/service/controlService/controller/ControllerClass";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import { ReferenceBlockNode } from "@/core/stage/stageObject/entity/ReferenceBlockNode";
import { MediaNode } from "@/core/stage/stageObject/entity/MediaNode";
import { MediaPlaybackManager } from "@/core/service/mediaPlaybackService/MediaPlaybackManager";
import { isMac } from "@/utils/platform";
import { Vector } from "@graphif/data-structures";
import { open } from "@tauri-apps/plugin-shell";
import { MouseLocation } from "../../MouseLocation";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { FileCardNode } from "@/core/stage/stageObject/entity/FileCardNode";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";
import { InspirationCardNode } from "@/core/stage/stageObject/entity/InspirationCardNode";
import { cardText } from "@/core/research/FileCardContent";
import { refreshFileCardMissing, resolveFileCardPath } from "@/core/research/FileCardFactory";
import { editImageCardCaption } from "@/core/research/ImageCardCaption";
import { editImageLabel, imageLabelLayout } from "@/core/research/ImageLabel";
import { findEndpointHandle } from "@/core/research/ImageEdgeEndpoints";
import { openDocumentFile } from "@/core/research/DocumentTab";
import { findRaisedBar } from "@/core/research/SectionNames";
import { toast } from "sonner";
/**
 * 包含编辑节点文字，编辑详细信息等功能的控制器
 *
 * 当有节点编辑时，会把摄像机锁定住
 */
export class ControllerNodeEditClass extends ControllerClass {
  private lastMouseDownClientLocation: Vector | null = null;
  /** 按下时鼠标在哪张灵感卡片上（没按着 Shift、Ctrl 这些键）；在原地松开才算点了它 */
  private pressedInspirationCard: string | undefined;

  constructor(protected readonly project: Project) {
    super(project);
  }

  mousedown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    this.lastMouseDownClientLocation = new Vector(event.clientX, event.clientY);
    const pressed =
      event.shiftKey || event.ctrlKey || event.metaKey || event.altKey
        ? null
        : this.project.stageManager.findEntityByLocation(
            this.project.renderer.transformView2World(this.lastMouseDownClientLocation),
          );
    this.pressedInspirationCard = pressed instanceof InspirationCardNode ? pressed.uuid : undefined;
    if (MediaPlaybackManager.hasActive()) {
      const pressLocation = this.project.renderer.transformView2World(new Vector(event.clientX, event.clientY));
      const activeEnt = this.project.stageManager
        .getEntities()
        .find((e) => e instanceof MediaNode && MediaPlaybackManager.isActive(e as MediaNode));
      if (activeEnt instanceof MediaNode && !activeEnt.collisionBox.isContainsPoint(pressLocation)) {
        MediaPlaybackManager.stop();
      }
    }
  };

  mouseDoubleClick = async (event: MouseEvent) => {
    if (event.button !== 0) {
      return;
    }
    if (this.project.controller.camera.isPreGrabbingWhenSpace) {
      return;
    }

    const pressLocation = this.project.renderer.transformView2World(new Vector(event.clientX, event.clientY));
    if (findEndpointHandle(this.project, pressLocation)) {
      return;
    }
    const clickedEntity = this.project.stageManager.findEntityByLocation(pressLocation);

    if (clickedEntity === null) {
      return;
    }

    if (this.project.controller.pressingKeySet.has(isMac ? "meta" : "control")) {
      this.project.controllerUtils.editNodeDetails(clickedEntity);
      return;
    }

    if (clickedEntity instanceof TextNode) {
      this.project.controllerUtils.editTextNode(
        clickedEntity,
        Settings.textNodeSelectAllWhenStartEditByMouseClick,
        pressLocation,
      );
    } else if (clickedEntity instanceof UrlNode) {
      const diffNodeLeftTopLocation = pressLocation.subtract(clickedEntity.rectangle.leftTop);
      if (diffNodeLeftTopLocation.y < clickedEntity.titleHeight) {
        this.editUrlNodeTitle(clickedEntity);
      } else {
        // 跳转链接
        open(clickedEntity.url);
      }
    } else if (clickedEntity instanceof ReferenceBlockNode) {
      // 双击引用块跳转到源头
      clickedEntity.goToSource();
    } else if (clickedEntity instanceof MediaNode) {
      if (
        clickedEntity.mediaKind === "audio" &&
        MediaPlaybackManager.isActive(clickedEntity) &&
        clickedEntity.isInProgressBar(pressLocation)
      ) {
        return;
      }
      MediaPlaybackManager.togglePlay(this.project, clickedEntity);
    } else if (clickedEntity instanceof ImageNode || clickedEntity instanceof SvgNode) {
      void editImageLabel(this.project, clickedEntity);
    } else if (clickedEntity instanceof FileCardNode) {
      if (clickedEntity.canCaption && imageLabelLayout(this.project, clickedEntity)?.rect.isPointIn(pressLocation)) {
        void editImageLabel(this.project, clickedEntity);
      } else if (clickedEntity.captionRectangle?.isPointIn(pressLocation)) {
        void editImageCardCaption(this.project, clickedEntity);
      } else {
        await this.openFileCardSource(clickedEntity);
      }
    }
  };

  /** Markdown / PDF 在编辑区打开，其他文件交给系统。 */
  private async openFileCardSource(card: FileCardNode) {
    const absPath = resolveFileCardPath(this.project, card);
    if (await refreshFileCardMissing(this.project, card)) {
      toast.error(cardText("missingToast", { path: absPath }));
      return;
    }
    // PDF 摘录卡片跳回圈它的那条批注
    await openDocumentFile(
      absPath,
      card.pdfPage > 0 ? { pdf: { page: card.pdfPage, annotationId: card.pdfAnnotation } } : undefined,
    );
  }

  mouseup = (event: MouseEvent) => {
    if (event.button !== 0) {
      return;
    }
    if (this.project.controller.camera.isPreGrabbingWhenSpace) {
      return;
    }

    const pressLocation = this.project.renderer.transformView2World(new Vector(event.clientX, event.clientY));
    // 停住的分组名字条盖住了底下卡片角上的按钮，看不见的不能点到
    const bar = findRaisedBar(this.project, pressLocation);
    for (const entity of this.project.stageManager.getEntities()) {
      if (bar && entity !== bar) continue;
      if (this.project.sectionMethods.isEntityCoveredByBigTitleSection(entity)) continue;
      // 必须有详细信息才显示详细信息按钮，进而点进去，否则会误触
      if (
        entity.isMouseInDetailsButton(pressLocation) &&
        entity.details.length > 0 &&
        !entity.isHiddenBySectionCollapse
      ) {
        this.project.controllerUtils.editNodeDetails(entity);
        return;
      }
      if (
        entity instanceof MediaNode &&
        !entity.isHiddenBySectionCollapse &&
        entity.collisionBox.isContainsPoint(pressLocation)
      ) {
        const dragDistance = this.lastMouseDownClientLocation
          ? new Vector(event.clientX, event.clientY).subtract(this.lastMouseDownClientLocation).magnitude()
          : 0;
        if (
          dragDistance <= 5 &&
          entity.mediaKind === "audio" &&
          MediaPlaybackManager.isActive(entity) &&
          entity.isInProgressBar(pressLocation)
        ) {
          MediaPlaybackManager.seekToRatio(entity, entity.getProgressRatio(pressLocation));
        }
        return;
      }
    }
    // 点一下灵感卡片（没拖动）：在旁边打开它的详情。拖着走、按着 Shift 多选都不算
    const pressedCard = this.pressedInspirationCard;
    this.pressedInspirationCard = undefined;
    if (pressedCard && this.lastMouseDownClientLocation) {
      const dragDistance = new Vector(event.clientX, event.clientY)
        .subtract(this.lastMouseDownClientLocation)
        .magnitude();
      const card = this.project.stageManager.findEntityByLocation(pressLocation);
      if (dragDistance <= 5 && card instanceof InspirationCardNode && card.uuid === pressedCard) {
        void import("@/core/research/InspirationCardWindow").then(
          ({ openInspirationCardWindow }) => openInspirationCardWindow(card),
          (error) => window.dispatchEvent(new ErrorEvent("error", { error })),
        );
        return;
      }
    }
    if (bar) return;
    // 处理引用按钮点击事件
    this.project.referenceManager.onClickReferenceNumber(
      this.project.renderer.transformView2World(MouseLocation.vector()),
    );
  };

  mousemove = (event: MouseEvent) => {
    this.project.controller.resetCountdownTimer();
    /**
     * 如果一直显示详细信息，则不显示鼠标悬停效果
     */
    if (Settings.alwaysShowDetails) {
      return;
    }

    const location = this.project.renderer.transformView2World(new Vector(event.clientX, event.clientY));
    const isOnBar = findRaisedBar(this.project, location) !== null;
    for (const node of this.project.stageManager.getTextNodes()) {
      node.isMouseHover =
        !isOnBar &&
        node.collisionBox.isContainsPoint(location) &&
        !this.project.sectionMethods.isEntityCoveredByBigTitleSection(node);
    }
  };

  private editUrlNodeTitle(clickedUrlNode: UrlNode) {
    this.project.controller.isCameraLocked = true;
    // 停止摄像机漂移
    this.project.camera.stopImmediately();
    // 编辑节点
    clickedUrlNode.isEditingTitle = true;
    this.project.inputElement
      .input(
        this.project.renderer
          .transformWorld2View(clickedUrlNode.rectangle.location)
          .add(Vector.same(Renderer.NODE_PADDING).multiply(this.project.camera.currentScale)),
        clickedUrlNode.title,
        (text) => {
          clickedUrlNode?.rename(text);
        },
        {
          fontSize: `${Renderer.FONT_SIZE * this.project.camera.currentScale}px`,
          backgroundColor: "transparent",
          color: this.project.stageStyleManager.currentStyle.StageObjectBorder.toString(),
          outline: "none",
          marginTop: `${-8 * this.project.camera.currentScale}px`,
          width: "100vw",
        },
      )
      .then(() => {
        clickedUrlNode.isEditingTitle = false;
        this.project.controller.isCameraLocked = false;
        this.project.historyManager.recordStep();
      });
  }
}
