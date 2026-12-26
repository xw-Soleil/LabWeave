// 这个模块不能 import Settings / FeatureFlags 等服务：命令行也会加载它，引入服务会造成循环依赖。

export const WORKBENCH_DIR = ".workbench";
export const SIDECAR_JSON_SUFFIX = ".ai.json";
export const SIDECAR_MD_SUFFIX = ".ai.md";

/** Linux 的两个目录可以仅大小写、组合字符不同；Finder 则常用 NFD 返回同一名称。 */
export function sameResearchPathPart(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\bLinux\b/i.test(globalThis.window?.navigator?.userAgent ?? "")) return false;
  return a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();
}

export type FileKind = "pdf" | "image" | "markdown";

export const FILE_KIND_EXTENSIONS: Record<FileKind, string[]> = {
  pdf: ["pdf"],
  image: ["png", "jpg", "jpeg", "webp", "gif"],
  markdown: ["md", "markdown"],
};

export function fileKindOf(path: string): FileKind | null {
  const name = path.split(/[\\/]/).pop() ?? "";
  const dotIndex = name.lastIndexOf(".");
  if (dotIndex <= 0) return null;
  const extension = name.slice(dotIndex + 1).toLowerCase();
  for (const kind of Object.keys(FILE_KIND_EXTENSIONS) as FileKind[]) {
    if (FILE_KIND_EXTENSIONS[kind].includes(extension)) return kind;
  }
  return null;
}

export type DocumentKind = FileKind | "slides";

/** 能在标签页里打开的文件是哪一种；.pptx 只在这里认，白板上的文件卡片、AI 读的文字版不管它 */
export const documentKindOf = (path: string): DocumentKind | null =>
  /\.pptx$/i.test(path) ? "slides" : fileKindOf(path);

/**
 * 文件面板里不显示、也不往里走的名字：
 * - 点开头的：.workbench、.DS_Store、iCloud 占位文件（.论文.pdf.icloud）、命令行写的临时文件（.名字.uuid.tmp）
 * - 备份文件、临时文件、Office 锁文件、AI 读的文字版
 */
export function isHiddenResearchName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    name.startsWith(".") ||
    name.startsWith("~$") ||
    lower.includes("_backup") ||
    lower.endsWith(".tmp") ||
    lower.endsWith(".icloud") ||
    lower.endsWith(SIDECAR_JSON_SUFFIX) ||
    lower.endsWith(SIDECAR_MD_SUFFIX)
  );
}

export const RESEARCH_EVENTS = {
  toggleFiles: "research:toggle-files",
  toggleAI: "research:toggle-ai",
  toggleTasks: "research:toggle-tasks",
  openInspiration: "research:open-inspiration",
  quickCapture: "research:quick-capture",
  snipCapture: "research:snip-capture",
  focusWorkspace: "research:focus-workspace",
  newWorkspace: "research:new-workspace",
  chooseFolder: "research:choose-folder",
  switchProject: "research:switch-project",
} as const;

export type ResearchEventName = keyof typeof RESEARCH_EVENTS;

export function emitResearchEvent(name: ResearchEventName, detail?: unknown): void {
  window.dispatchEvent(new CustomEvent(RESEARCH_EVENTS[name], { detail }));
}

export function onResearchEvent(name: ResearchEventName, handler: (detail: unknown) => void): () => void {
  const listener = (event: Event) => handler((event as CustomEvent).detail);
  window.addEventListener(RESEARCH_EVENTS[name], listener);
  return () => window.removeEventListener(RESEARCH_EVENTS[name], listener);
}
