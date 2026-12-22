import { Vector } from "@graphif/data-structures";
import { ControllerClass } from "@/core/service/controlService/controller/ControllerClass";
import { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import type { StageObject } from "@/core/stage/stageObject/abstract/StageObject";
import type { ResizeAble } from "@/core/stage/stageObject/abstract/StageObjectInterface";
import { FileCardNode } from "@/core/stage/stageObject/entity/FileCardNode";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { MediaNode } from "@/core/stage/stageObject/entity/MediaNode";
import { ReferenceBlockNode } from "@/core/stage/stageObject/entity/ReferenceBlockNode";
import { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";

export function isResizableEntity(entity: StageObject): entity is Entity & ResizeAble {
  if (entity instanceof FileCardNode) {
    return entity.canResize;
  }
  return (
    entity instanceof TextNode ||
    entity instanceof ImageNode ||
    entity instanceof SvgNode ||
    entity instanceof MediaNode ||
    entity instanceof ReferenceBlockNode
  );
}

export class ControllerEntityResizeClass extends ControllerClass {
  private changeSizeEntity: (Entity & ResizeAble) | null = null;
  private sizeBefore: Vector | null = null;

  private finishResize() {
    const entity = this.changeSizeEntity;
    const sizeBefore = this.sizeBefore;
    this.changeSizeEntity = null;
    this.sizeBefore = null;
    if (entity && sizeBefore && !entity.collisionBox.getRectangle().size.equals(sizeBefore)) {
      this.project.historyManager.recordStep();
    }
  }

  public mousedown: (event: MouseEvent) => void = (event) => {
    if (!(event.button == 0)) {
      return;
    }
    // 检查是否有选中的物体
    const selectedEntities = this.project.stageManager.getSelectedEntities();
    if (selectedEntities.length === 0) {
      return;
    }
    const pressWorldLocation = this.project.renderer.transformView2World(new Vector(event.clientX, event.clientY));
    this.lastMoveLocation = pressWorldLocation.clone();
    for (const selectedEntity of selectedEntities) {
      if (!isResizableEntity(selectedEntity)) {
        continue;
      }
      const resizeRect = selectedEntity.getResizeHandleRect();
      if (resizeRect.isPointIn(pressWorldLocation)) {
        this.changeSizeEntity = selectedEntity;
        this.sizeBefore = selectedEntity.collisionBox.getRectangle().size.clone();
        break;
      }
    }
  };

  /** 双击文字框右边的拖柄：宽度回到跟着文字走。双击的不是它时返回 false */
  public resetWidthAt(event: MouseEvent): boolean {
    if (event.button !== 0) return false;
    const location = this.project.renderer.transformView2World(new Vector(event.clientX, event.clientY));
    const node = this.project.stageManager
      .getSelectedEntities()
      .find(
        (entity): entity is TextNode => entity instanceof TextNode && entity.getResizeHandleRect().isPointIn(location),
      );
    if (!node) return false;
    if (node.fitWidthToText()) this.project.historyManager.recordStep();
    return true;
  }

  public mousemove: (event: MouseEvent) => void = (event) => {
    if (this.changeSizeEntity === null) {
      return;
    }
    const pressWorldLocation = this.project.renderer.transformView2World(new Vector(event.clientX, event.clientY));
    // 点一下时手会抖一两个像素，不能就这样把文字框的宽度定住
    if (
      this.changeSizeEntity instanceof TextNode &&
      this.changeSizeEntity.sizeAdjust !== "manual" &&
      Math.abs(pressWorldLocation.x - this.lastMoveLocation.x) * this.project.camera.currentScale < 4
    ) {
      return;
    }
    const diff = pressWorldLocation.subtract(this.lastMoveLocation);
    this.changeSizeEntity.resizeHandle(diff);
    this.lastMoveLocation = pressWorldLocation.clone();
  };

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  public mouseup: (event: MouseEvent) => void = (_event) => {
    if (this.changeSizeEntity === null) {
      return;
    }
    this.finishResize();
  };

  public mouseMoveOutWindowForcedShutdown(_outsideLocation: Vector) {
    super.mouseMoveOutWindowForcedShutdown(_outsideLocation);
    this.finishResize();
  }
}
