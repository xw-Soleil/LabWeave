import { Vector } from "@graphif/data-structures";
import type { Rectangle } from "@graphif/shapes";
import { Entity } from "@/core/stage/stageObject/abstract/StageEntity";

/**
 * 一切可被Edge连接的东西，且会算入图分析算法的东西
 */
export abstract class ConnectableEntity extends Entity {
  /**
   * 几何中心点
   * 用于联动旋转等算法
   */
  abstract geometryCenter: Vector;

  public unknown = false;

  public get clipConnectionToBoundary(): boolean {
    return false;
  }

  /** 连线端点的位置存成比例，这里给出它是对哪个矩形说的。一般就是整个外框；带说明的图片见 FileCardNode */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  connectionRectangleAt(_rate: Vector): Rectangle {
    return this.collisionBox.getRectangle();
  }
}
