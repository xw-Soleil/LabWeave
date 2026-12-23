import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { getMultiLineTextSize, resolveFontFamily } from "@/utils/font";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import type { ReactNode } from "react";
import { cardLookOf, edgeTextColorOf } from "./CardLook";

/*
 * 连线上的字：垫一个带淡边的圆条，把线断开。压在分组的底色上、和别的线交叉时也看得清。
 */

interface Labelled {
  text: string;
  textFontSize: number;
  color: Color;
}

const LINE_HEIGHT = 1.2;
/** 圆条的高是一行字的 1.7 倍，两头是半圆 */
const RADIUS = 0.85;

/** 圆条占的地方，世界坐标 */
export function edgeLabelBox({ text, textFontSize: size }: Omit<Labelled, "color">, center: Vector): Rectangle {
  const box = getMultiLineTextSize(text, size, LINE_HEIGHT).add(new Vector(size * 1.4, size * 0.5));
  return new Rectangle(center.subtract(box.divide(2)), box);
}

const colorsOf = (project: Project) => ({
  fill: project.stageStyleManager.currentStyle.Background,
  border: cardLookOf(project, Color.Transparent).border,
});

/** 要画在线的后面，才压得住线。center 是字的中心，世界坐标 */
export function renderEdgeLabel(
  project: Project,
  edge: Labelled,
  center: Vector,
  color: Color = edgeTextColorOf(project, edge),
): void {
  if (!edge.text.trim()) return;
  const scale = project.camera.currentScale;
  const size = edge.textFontSize * scale;
  const box = edgeLabelBox(edge, center);
  const { fill, border } = colorsOf(project);
  const { x, y } = project.renderer.transformWorld2View(box.location);
  const right = x + box.width * scale;
  const bottom = y + box.height * scale;
  const { ctx } = project.canvas;
  // 不用 renderRect：它的圆角偏方，画不出半圆的两头
  ctx.beginPath();
  ctx.moveTo((x + right) / 2, y);
  ctx.arcTo(right, y, right, bottom, size * RADIUS);
  ctx.arcTo(right, bottom, x, bottom, size * RADIUS);
  ctx.arcTo(x, bottom, x, y, size * RADIUS);
  ctx.arcTo(x, y, right, y, size * RADIUS);
  ctx.closePath();
  ctx.fillStyle = fill.toString();
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = border.toString();
  ctx.stroke();
  project.textRenderer.renderMultiLineTextFromCenter(
    edge.text,
    project.renderer.transformWorld2View(center),
    size,
    Infinity,
    color,
    LINE_HEIGHT,
  );
}

/** 改字时的输入框：正好盖在圆条上，字变多变少都从中间往两头长 */
export function edgeLabelInputStyle(
  project: Project,
  edge: Labelled & { textRectangle: Rectangle },
): Partial<CSSStyleDeclaration> {
  const { x, y } = project.canvas.viewToClient(project.renderer.transformWorld2View(edge.textRectangle.center));
  const fontSize = edge.textFontSize * project.camera.currentScale * project.canvas.viewToClientScale().x;
  return {
    position: "fixed",
    left: `${x.toFixed(2)}px`,
    top: `${y.toFixed(2)}px`,
    transform: "translate(-50%, -50%)",
    boxSizing: "border-box",
    minWidth: "3em",
    padding: "0.25em 0.7em",
    resize: "none",
    overflow: "hidden",
    whiteSpace: "pre",
    textAlign: "center",
    // 画布缩得很小时圆条上的字看不清，改的时候放大到能看清
    fontSize: `${Math.max(12, fontSize).toFixed(2)}px`,
    lineHeight: String(LINE_HEIGHT),
    fontFamily: resolveFontFamily(),
    color: edgeTextColorOf(project, edge).toString(),
    backgroundColor: colorsOf(project).fill.toString(),
    borderRadius: `${RADIUS}em`,
    outline: `2px solid ${project.stageStyleManager.currentStyle.CollideBoxSelected.toString()}`,
  };
}

export function edgeLabelSvg(project: Project, edge: Labelled, center: Vector): ReactNode {
  if (!edge.text.trim()) return null;
  const { location, size } = edgeLabelBox(edge, center);
  const { fill, border } = colorsOf(project);
  const fontSize = edge.textFontSize;
  const lines = edge.text.split("\n");
  const firstLine = center.y - ((lines.length - 1) * fontSize * LINE_HEIGHT) / 2;
  return (
    <>
      <rect
        x={location.x}
        y={location.y}
        width={size.x}
        height={size.y}
        rx={fontSize * RADIUS}
        fill={fill.toString()}
        stroke={border.toString()}
      />
      <text
        fill={edgeTextColorOf(project, edge).toString()}
        fontSize={fontSize}
        fontFamily={Settings.defaultFontFamily}
        textAnchor="middle"
      >
        {lines.map((line, index) => (
          <tspan key={index} x={center.x} y={firstLine + index * fontSize * LINE_HEIGHT + fontSize * 0.35}>
            {line}
          </tspan>
        ))}
      </text>
    </>
  );
}
