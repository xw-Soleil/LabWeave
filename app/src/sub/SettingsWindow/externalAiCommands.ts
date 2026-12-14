/** Rust 端 external_ai_mcp_launch 返回的东西 */
export type ExternalAiMcpLaunch = {
  /** 安装包里是随包带的 Node；开发版是电脑上装的那个 */
  node: string | null;
  /** 命令行入口；安装包里没带上时为空 */
  script: string | null;
  /** 程序用的 HOME；开发版改过，MCP 要跟它用同一个 */
  appHome: string | null;
  /** 安装包里归属助手在程序旁边，命令行找不到，要在命令里指明；开发版的命令行自己会找，为空 */
  ownershipHelper: string | null;
};

/** 启动命令行 MCP 服务的参数（不含 node 本身）；没有命令行入口时为空 */
export function externalAiMcpArguments(launch: ExternalAiMcpLaunch): string[] | null {
  if (!launch.script) return null;
  return [
    launch.script,
    "mcp",
    ...(launch.appHome ? ["--app-home", launch.appHome] : []),
    ...(launch.ownershipHelper ? ["--ownership-helper", launch.ownershipHelper] : []),
  ];
}

export type ExternalAiMcpCommands = {
  claudeCode: string;
  codex: string;
  /** Claude Desktop、Cursor 等用的 JSON 配置 */
  json: string;
};

export const EXTERNAL_AI_MCP_NAME = "research-workbench";

/** 只在需要时加单引号，让命令能原样粘进 zsh / bash */
export function shellQuote(argument: string): string {
  return /^[\w@%+=:,./-]+$/.test(argument) ? argument : `'${argument.replace(/'/g, `'\\''`)}'`;
}

export function buildExternalAiMcpCommands(launch: ExternalAiMcpLaunch): ExternalAiMcpCommands | null {
  const args = externalAiMcpArguments(launch);
  if (!args) return null;
  const command = launch.node ?? "node";
  const line = [command, ...args].map(shellQuote).join(" ");
  return {
    // user：在任何文件夹里打开 Claude Code 都能用
    claudeCode: `claude mcp add --scope user ${EXTERNAL_AI_MCP_NAME} -- ${line}`,
    codex: `codex mcp add ${EXTERNAL_AI_MCP_NAME} -- ${line}`,
    json: JSON.stringify({ mcpServers: { [EXTERNAL_AI_MCP_NAME]: { command, args } } }, null, 2),
  };
}
