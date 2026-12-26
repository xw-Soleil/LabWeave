import { Settings } from "@/core/service/Settings";
import type { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import type { Color } from "@graphif/data-structures";
import { lineOffset, textBlockPadding } from "./RichTextRenderer";

const ANCHORS = { left: "start", center: "middle", right: "end" } as const;

/** 把文字框里的字导出成 SVG，折行、标题、列表和加粗跟画布上一样；公式仍写成源码 */
export function richTextSvg(node: TextNode, color: Color) {
  const { rectangle, textAlign } = node;
  const layout = node.getTextLayout();
  const padding = textBlockPadding(node, layout);
  const edge = { left: rectangle.left + padding.x, center: rectangle.center.x, right: rectangle.right - padding.x };
  return (
    <>
      {layout.lines.map((line, index) => {
        // 只有一段的行交给看图软件按它自己的字体去居中、靠右；有圆点、有粗有细的行每段各放各的位置
        const align = line.fragments.length > 1 || line.fragments[0]?.x ? "left" : textAlign;
        const start = edge.left + lineOffset(node, layout, line);
        return (
          <text
            key={index}
            x={edge[align].toFixed(1)}
            y={(rectangle.top + padding.y + line.y + line.baseline).toFixed(1)}
            fill={color.toString()}
            textAnchor={ANCHORS[align]}
            fontFamily={node.fontFamily || Settings.defaultFontFamily}
            xmlSpace="preserve"
          >
            {line.fragments.map(
              (fragment, part) =>
                fragment.type === "text" && (
                  <tspan
                    key={part}
                    x={align === "left" ? (start + fragment.x).toFixed(1) : undefined}
                    fontSize={fragment.height}
                    fontWeight={node.getFontWeight(fragment.bold) || undefined}
                  >
                    {fragment.text}
                  </tspan>
                ),
            )}
          </text>
        );
      })}
    </>
  );
}
