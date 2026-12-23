import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { StageObject } from "@/core/stage/stageObject/abstract/StageObject";
import { Color, type Vector } from "@graphif/data-structures";
import { serializable } from "@graphif/serializer";
import type { Rectangle } from "@graphif/shapes";

/**
 * 一切连接关系的抽象
 */
export abstract class Association extends StageObject {
  @serializable
  public associationList: StageObject[] = [];

  /**
   * 任何关系都应该有一个颜色用来标注
   */
  public color: Color = Color.Transparent;

  public isIntersectsWithLocation(location: Vector): boolean {
    return this.collisionBox.isContainsPoint(location);
  }
}

/**
 * 一切可被连接的关联
 */
export abstract class ConnectableAssociation extends Association {
  /** 没单独设过字号时，连线上的字多大：比框里的字（32）小一号 */
  static readonly LABEL_FONT_SIZE = 24;

  abstract text: string;
  abstract get textFontSize(): number;
  abstract get textRectangle(): Rectangle;

  @serializable
  public labelFontSize?: number;

  constructor(labelFontSize?: number) {
    super();
    if (labelFontSize !== undefined && Number.isFinite(labelFontSize) && labelFontSize > 0) {
      this.labelFontSize = labelFontSize;
    }
  }

  override isIntersectsWithLocation(location: Vector): boolean {
    return super.isIntersectsWithLocation(location) || (!!this.text.trim() && this.textRectangle.isPointIn(location));
  }

  @serializable
  public override associationList: ConnectableEntity[] = [];

  public reverse() {
    this.associationList.reverse();
  }

  get target(): ConnectableEntity {
    return this.associationList[1];
  }

  set target(value: ConnectableEntity) {
    this.associationList[1] = value;
  }

  get source(): ConnectableEntity {
    return this.associationList[0];
  }
  set source(value: ConnectableEntity) {
    this.associationList[0] = value;
  }
}
