import { lstat } from "@tauri-apps/plugin-fs";
import type { ComponentProps } from "react";
import { toast } from "sonner";
import { ReportLinkAnchor, reportLinkRehypePlugins } from "./ReportLinkMarkdown";
import { reportLinkError } from "./ReportLinks";
import { ResearchFolder } from "./ResearchFolder";
import { documentKindOf, isHiddenResearchName } from "./ResearchShell";

const CHAT_FILE = "rwb://chat-file?ref=";
const fileHref = (text: string) => CHAT_FILE + encodeURIComponent(text);

/** Markdown 的 href 通常已转义，代码和正文中的路径也可能是直接从访达复制的。 */
function fileTarget(text: string, explicit = false) {
  const [name, fragment] = text.trim().split("#", 2);
  let path: string;
  let anchor: string;
  try {
    path = decodeURIComponent(name)
      .replace(/\\/g, "/")
      .replace(/:\d+(?::\d+)?$/, "");
    anchor = decodeURIComponent(fragment ?? "");
  } catch {
    return;
  }
  if (/^file:\/\/\//i.test(path)) path = path.replace(/^file:\/\/(\/(?=[a-z]:\/))?/i, "");
  if (path.startsWith("//") || (path.includes(":") && !/^[a-z]:\/[^:]+$/i.test(path))) return;
  const kind = /\.prg$/i.test(path) ? "board" : documentKindOf(path);
  // 其他后缀只认明确的 Markdown 链接，避免把正文中的域名、代码里的对象属性当文件。
  if (!kind && (!explicit || !/\.[a-z0-9][\w-]*$/i.test(path))) return;
  return { path, kind, anchor };
}

/** 只在点击时访问磁盘。聊天文字不能通过系统打开命令启动程序，也不能借项目内的软链接跳出去。 */
async function openChatFile(text: string) {
  const target = fileTarget(text, true);
  if (!target) throw new Error("reportLink.unsupported");
  await ResearchFolder.ensureRootRegistered();
  const root = ResearchFolder.getRoot();
  if (!root) throw new Error("reportLink.noProject");
  const absolute = ResearchFolder.toAbsolute(target.path, root);
  if (!ResearchFolder.isInside(absolute, root)) throw new Error("reportLink.outside");
  const parts = ResearchFolder.toRelative(absolute, root).split("/");
  let path = root;
  for (const [index, part] of parts.entries()) {
    if (
      !part ||
      isHiddenResearchName(part) ||
      /[<>:"|?*]|\p{Cc}|[. ]$/u.test(part) ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)
    )
      throw new Error("reportLink.outside");
    path = ResearchFolder.toAbsolute(part, path);
    const info = await lstat(path);
    if (info.isSymlink) throw new Error("reportLink.outside");
    if (index === parts.length - 1 && !info.isFile) throw new Error("reportLink.missing");
  }
  if (ResearchFolder.getRoot() !== root) throw new Error("reportLink.noProject");
  if (!target.kind) {
    // openDocumentFile 遇到未知格式会启动系统应用。聊天里的链接仅定位到文件树。
    const { default: files } = await import("@/sub/FileManagerWindow");
    files.reveal(path);
    return;
  }
  if (target.kind === "board") {
    const { openResearchWorkspace } = await import("./ResearchSession");
    await openResearchWorkspace(path);
    return;
  }
  const { openDocumentFile } = await import("./DocumentTab");
  const page = Number(/^page=(\d+)/i.exec(target.anchor)?.[1]);
  await openDocumentFile(
    path,
    target.kind === "pdf" && Number.isSafeInteger(page) && page > 0
      ? { pdf: { page } }
      : target.kind === "markdown" && target.anchor
        ? { heading: target.anchor }
        : undefined,
  );
}

type MarkdownNode = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: MarkdownNode[];
};

function fileNode(path: string, child: MarkdownNode): MarkdownNode {
  return { type: "element", tagName: "a", properties: { href: fileHref(path) }, children: [child] };
}

// 只处理独立的文件名。路径带空格时可用行内代码或 Markdown 链接明确范围。
const pathToken = /[^\s"'()（）【】[\]《》“”，。；、：,;！？!]+/gu;
// 行内代码常用于标出文件名和源码位置。无目录、无行号时只认常见后缀，避免匹配对象属性。
const inlinePath =
  /[/\\]|:\d+(?::\d+)?$|\.(?:csv|tsv|txt|tex|bib|docx?|xlsx?|pptx?|json|ya?ml|ipynb|py|tsx?|jsx?|rs|cpp|m|r)$/i;

function linkify(node: MarkdownNode): MarkdownNode[] {
  if (node.tagName === "a") {
    const href = node.properties?.href;
    if (typeof href === "string" && fileTarget(href, true))
      node.properties = { ...node.properties, href: fileHref(href) };
  } else if (node.tagName === "code") {
    // remark-math 的公式在 KaTeX 渲染前也是 code 节点。
    const classes = node.properties?.className;
    if (Array.isArray(classes) && classes.includes("language-math")) return [node];
    const text = node.children?.[0]?.value;
    if (node.children?.length === 1 && text && fileTarget(text, inlinePath.test(text))) return [fileNode(text, node)];
  } else if (node.type === "text" && node.value?.includes(".")) {
    const value = node.value;
    const out: MarkdownNode[] = [];
    let start = 0;
    for (const match of value.matchAll(pathToken)) {
      const path = match[0].replace(/[.:?]$/, "");
      if (!fileTarget(path)) continue;
      const index = match.index;
      if (index > start) out.push({ type: "text", value: value.slice(start, index) });
      out.push(fileNode(path, { type: "text", value: path }));
      start = index + path.length;
    }
    if (start > 0) {
      if (start < value.length) out.push({ type: "text", value: value.slice(start) });
      return out;
    }
  } else if (node.tagName !== "pre" && node.children) {
    node.children = node.children.flatMap(linkify);
  }
  return [node];
}

// 在解析 HTML 和清理链接之间把本地文件转成内部地址，保留 Streamdown 的协议白名单和过滤器。
export const chatLinkRehypePlugins = [
  reportLinkRehypePlugins[0],
  () => (tree: MarkdownNode) => {
    linkify(tree);
  },
  ...reportLinkRehypePlugins.slice(1),
] as typeof reportLinkRehypePlugins;

export function ChatLinkAnchor(props: ComponentProps<"a">) {
  const { href, children } = props;
  if (!href?.startsWith(CHAT_FILE)) return <ReportLinkAnchor {...props} />;
  const text = new URL(href).searchParams.get("ref") ?? "";
  return (
    <button
      type="button"
      data-chat-file
      title={fileTarget(text, true)?.path}
      className="text-primary cursor-pointer appearance-none text-left break-words underline underline-offset-2 select-text"
      onClick={(event) => {
        const selection = window.getSelection();
        if (event.detail && selection && !selection.isCollapsed && selection.containsNode(event.currentTarget, true))
          return;
        void openChatFile(text).catch((error) => toast.error(reportLinkError(error)));
      }}
    >
      {children}
    </button>
  );
}
