import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runProjectGraphCliProcess } from "./ProjectGraphCli";

declare const __PROJECT_GRAPH_CLI_VERSION__: string;

// 单独发布的命令行自带一份归属助手，就在旁边，一律用它。
// 随安装包发布的没有（助手在程序旁边），由 mcp 的 --ownership-helper 指明；指明后记在环境变量里，
// 读白板时另起的工作进程也从这个入口进来，靠它拿到同一个位置，所以这里不能清掉
const ownershipHelper = join(
  dirname(fileURLToPath(import.meta.url)),
  process.platform === "win32" ? "project-graph-ownership-helper.exe" : "project-graph-ownership-helper",
);
if (existsSync(ownershipHelper)) process.env.PROJECT_GRAPH_OWNERSHIP_HELPER_PATH = ownershipHelper;

await runProjectGraphCliProcess({
  version: __PROJECT_GRAPH_CLI_VERSION__,
  loadRuntime: () => import("./ProjectGraphCliProductionRuntime"),
});
