// 没开白板时 AI 面板也能用：面板背后放一块不显示、不进标签栏的空白板承载对话。
// 对话记录按研究文件夹存，一个文件夹一份；发给 AI 的内容只有文件清单和正在读的文档，不带白板。

import type { Project } from "@/core/Project";
import { ResearchFolder } from "./ResearchFolder";

const folderChatProjects = new WeakSet<Project>();
let current: { root: string; project: Promise<Project> } | undefined;

export function isFolderChatProject(project: Project): boolean {
  return folderChatProjects.has(project);
}

/** 当前研究文件夹的那一块；换了文件夹就换一块，旧的留着不动（里面没有内容，只占一点内存） */
export function getFolderChatProject(): Promise<Project> {
  const root = ResearchFolder.getRoot();
  if (current?.root === root) return current.project;
  const project = (async () => {
    // 用到时才加载：这个文件也会被命令行用到的工具代码引用，那边不需要整个白板
    const [{ Project }, { loadAllServicesAfterInit, loadAllServicesBeforeInit }, { URI }] = await Promise.all([
      import("@/core/Project"),
      import("@/core/loadAllServices"),
      import("vscode-uri"),
    ]);
    const board = new Project(URI.from({ scheme: "draft", path: "labweave-folder-chat" }));
    folderChatProjects.add(board);
    // 对话按工作区 id 存（AIChatSessionStore），这里用文件夹路径当 id，重启后还能接上
    board.metadata = { ...board.metadata, workbench: { id: `folder-chat:${root}`, createdAt: Date.now() } };
    loadAllServicesBeforeInit(board);
    await board.init();
    loadAllServicesAfterInit(board);
    return board;
  })();
  current = { root, project };
  project.catch(() => {
    if (current?.project === project) current = undefined;
  });
  return project;
}
