/**
 * 此文件记录各种关于舞台场景的特性
 */

import type { Vector } from "@graphif/data-structures";

/** 拖的是框的哪个角、哪条边：x 是 -1 左、1 右、0 不动；y 是 -1 上、1 下、0 不动 */
export type ResizeHandle = { x: -1 | 0 | 1; y: -1 | 0 | 1 };

/** 卡片和分组共用屏幕尺寸。缩小时收小手柄，50% 以上保持 9 像素。 */
export function resizeHandleSize(scale: number) {
  return Math.min(9, 4 + 10 * scale);
}

/** 在手柄外多留 2.5 像素可按范围，换算为白板坐标。 */
export function resizeHandleReach(scale: number) {
  return (resizeHandleSize(scale) / 2 + 2.5) / scale;
}

/** 选中以后能拖四个角、四条边调大小（见 BoxResize） */
export interface ResizeAble {
  /** 只能整个放大缩小，长宽比不变：图片、视频 */
  readonly keepsRatio: boolean;

  /**
   * 把整个框调成尽量接近 size 的大小，左上角不动。
   * 各自管住下限：文字框不会矮过里面的字，卡片不会小到看不了。
   */
  resizeTo(size: Vector, handle: ResizeHandle): void;

  /** 双击角或边时：回到自动定的大小。本来就是的返回 false */
  resetSize?(): boolean;
}

/** 长宽比不变时该有多宽：拖左右两边看宽，拖上下两边看高，拖角看哪个大。ratio 是宽除以高 */
export function widthKeepingRatio(size: Vector, handle: ResizeHandle, ratio: number): number {
  if (handle.y === 0) return size.x;
  if (handle.x === 0) return size.y * ratio;
  return Math.max(size.x, size.y * ratio);
}
