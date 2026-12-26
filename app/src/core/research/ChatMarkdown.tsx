import { code } from "@streamdown/code";
import { memo, type ComponentProps } from "react";
import rehypeKatex from "rehype-katex";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { Streamdown } from "streamdown";
import { unified } from "unified";
import { chatLinkRehypePlugins } from "./ChatFileLink";
import { splitInlineMath } from "./InlineMath";
import { katexCompatible } from "./ObsidianMarkdown";
import "katex/dist/katex.min.css";
import "streamdown/styles.css";

const plugins = {
  code,
  math: {
    name: "katex",
    type: "math",
    remarkPlugin: remarkMath,
    rehypePlugin: [rehypeKatex, { output: "html", maxSize: 20 }],
  },
} satisfies ComponentProps<typeof Streamdown>["plugins"];

function normalizeMath(source: string, start = 0, end = source.length) {
  let offset = start;
  return splitInlineMath(source.slice(start, end))
    .map((part) => {
      const from = offset;
      offset += part.type === "text" ? part.text.length : part.raw.length;
      // 未配对的美元符号（如价格）不能再被 remark-math 两两配对。
      if (part.type === "text") return part.text.replace(/(?<!\\)\$/g, "\\$");
      const tex = katexCompatible(part.source.trim());
      // 只在公式独占一行时插入块分隔符，避免把列表、引用和表格拆开。
      if (part.type === "display") {
        const prefix = source.slice(source.lastIndexOf("\n", from - 1) + 1, from);
        const after = source.indexOf("\n", offset);
        if (!prefix.trim() && !source.slice(offset, after < 0 ? source.length : after).trim()) {
          return `$$\n${tex}\n$$`;
        }
        return `$\\displaystyle ${tex}$`;
      }
      return `$${tex}$`;
    })
    .join("");
}

const markdown = unified().use(remarkParse);

// Markdown 会先把 \( 和 \[ 当转义符吞掉。按源码位置跳过代码和链接，保留它们的原始写法。
function prepareChatMarkdown(source: string) {
  if (!/\$|\\[[(]/.test(source)) return source;
  if (!/[`~<]|\]\(|^ {4}/m.test(source)) return normalizeMath(source);
  const tree = markdown.parse(source);
  let result = "";
  let offset = 0;
  function visit(node: (typeof tree.children)[number]) {
    if (["code", "inlineCode", "link", "image", "html", "definition"].includes(node.type)) {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start === undefined || end === undefined) return;
      result += normalizeMath(source, offset, start) + source.slice(start, end);
      offset = end;
    } else if ("children" in node) {
      node.children.forEach(visit);
    }
  }
  tree.children.forEach(visit);
  return result + normalizeMath(source, offset);
}

export const ChatMarkdown = memo(function ChatMarkdown({
  children,
  components,
  isAnimating = false,
  showCaret,
}: {
  children: string;
  components?: ComponentProps<typeof Streamdown>["components"];
  isAnimating?: boolean;
  showCaret?: boolean;
}) {
  return (
    <Streamdown
      // 切换白板时，同一段文字可能要取消对象链接。Streamdown 会缓存内容没变的块。
      key={components?.inlineCode ? "board" : "plain"}
      className="pg-ai-markdown ai-md"
      plugins={plugins}
      rehypePlugins={chatLinkRehypePlugins}
      components={components}
      parseIncompleteMarkdown={isAnimating}
      animated={isAnimating}
      isAnimating={isAnimating}
      caret={showCaret ? "circle" : undefined}
    >
      {prepareChatMarkdown(children)}
    </Streamdown>
  );
});
