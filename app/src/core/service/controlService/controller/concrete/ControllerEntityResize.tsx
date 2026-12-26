import { beginBoxResize, findBoxHandle, resizeCursor } from "@/core/research/BoxResize";
import { ControllerClass } from "@/core/service/controlService/controller/ControllerClass";
import { CursorNameEnum } from "@/types/cursors";
import { Vector } from "@graphif/data-structures";

export class ControllerEntityResizeClass extends ControllerClass {
  private resize: ReturnType<typeof beginBoxResize> | null = null;
  /** 鼠标样式是不是这里改成双向箭头的：是的话移开时要改回去，别的控制器改的不去动 */
  private showingResizeCursor = false;

  private worldLocation(event: MouseEvent): Vector {
    return this.project.renderer.transformView2World(new Vector(event.clientX, event.clientY));
  }

  public mousedown: (event: MouseEvent) => void = (event) => {
    if (event.button !== 0) return;
    const location = this.worldLocation(event);
    const hit = findBoxHandle(this.project, location);
    if (hit) this.resize = beginBoxResize(this.project, hit, location);
  };

  /** 双击角或边：回到自动定的大小。返回 false 表示照平常的双击处理 */
  public resetSizeAt(event: MouseEvent): boolean {
    if (event.button !== 0) return false;
    const location = this.worldLocation(event);
    const hit = findBoxHandle(this.project, location);
    if (!hit) return false;
    if (hit.entity.resetSize?.()) {
      this.project.historyManager.recordStep();
      return true;
    }
    // 没什么可恢复的：点在框里算双击这个框；点在框外一点点的不能算双击空白处，会在旁边新建一个
    return !hit.entity.collisionBox.isContainsPoint(location);
  }

  public mousemove: (event: MouseEvent) => void = (event) => {
    const location = this.worldLocation(event);
    if (this.resize) {
      this.resize.update(location);
      return;
    }
    const hit = findBoxHandle(this.project, location);
    if (hit) {
      this.project.controller.setCursorName(resizeCursor(hit.handle));
      this.showingResizeCursor = true;
    } else if (this.showingResizeCursor) {
      this.project.controller.setCursorName(CursorNameEnum.Default);
      this.showingResizeCursor = false;
    }
  };

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  public mouseup: (event: MouseEvent) => void = (_event) => {
    this.finishResize();
  };

  public mouseMoveOutWindowForcedShutdown(outsideLocation: Vector) {
    super.mouseMoveOutWindowForcedShutdown(outsideLocation);
    this.finishResize();
  }

  private finishResize() {
    const resize = this.resize;
    this.resize = null;
    if (resize?.finish()) this.project.historyManager.recordStep();
  }
}
