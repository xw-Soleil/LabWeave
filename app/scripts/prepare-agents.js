/* eslint-disable */
/**
 * 把本机 AI 的转接器放进 src-tauri/agents/，随安装包发出去。
 * tauri build 之前自动跑（tauri.conf.json 的 beforeBuildCommand）。
 *
 * 放进去的东西：
 * - Codex、Claude Code 两个转接器的 JS。版本钉在 scripts/bundled-agents/package-lock.json。
 *   --omit=optional 不装各平台的本体（每个二三百 MB）：运行时用的是用户自己装的 codex、claude，
 *   程序通过 CODEX_PATH、CLAUDE_CODE_EXECUTABLE 把位置告诉转接器（src-tauri/src/local_agent.rs）。
 * - 跑转接器用的 Node：nodejs.org 的官方版本，下载后核对 SHA-256。
 * - 给外部 AI（终端里的 Claude Code、Codex 等）接入用的命令行，放在 agents/cli/：从仓库源码打成一个 JS 入口，
 *   它要的 jsdom 和 sharp 版本钉在 scripts/bundled-cli/package-lock.json。sharp 带目标平台的图片处理库。
 *   它用的归属助手不放进来，安装包里在程序旁边，由程序给出的接入命令指明（--ownership-helper）。
 *
 * AI 程序本体（Codex、Claude Code、Antigravity 等）不放进来，由用户自己安装。
 *
 * 用法：
 *   node scripts/prepare-agents.js            转接器和 Node 已是最新就不动；命令行每次都重打
 *   node scripts/prepare-agents.js --force    全部重新生成
 *   node scripts/prepare-agents.js --no-node  不带 Node，运行时用电脑上装的（开发时试用；正式打包不要加）
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NODE_VERSION = "v26.15.0";
// 取自 https://nodejs.org/dist/v26.15.0/SHASUMS256.txt，换版本时一起换
const NODE_BUILDS = {
  "aarch64-apple-darwin": [
    "node-v26.15.0-darwin-arm64.tar.gz",
    "6de622de10ad1bd66a25d6d5d9cef09aafc9b9985a79e83dfa0d52f0c93be406",
  ],
  "x86_64-apple-darwin": [
    "node-v26.15.0-darwin-x64.tar.gz",
    "4cb7bb2d4757f21159359588d340a77df31c6055af4948e0891de910474f7f06",
  ],
  "aarch64-unknown-linux-gnu": [
    "node-v26.15.0-linux-arm64.tar.gz",
    "7fee839b2ac4e5f1ed4cf56c2e484b317e9ca8e06b7829fa10ba465a98251e67",
  ],
  "x86_64-unknown-linux-gnu": [
    "node-v26.15.0-linux-x64.tar.gz",
    "a531f5c08156828506cb0db029ef0ed4c4411482a2961763bcb1408ff2dbc0c0",
  ],
  "aarch64-pc-windows-msvc": [
    "node-v26.15.0-win-arm64.zip",
    "bc314197252db356d936f0e3d9c5e6f7fe3440769d1e34360994dae99cbdf32b",
  ],
  "x86_64-pc-windows-msvc": [
    "node-v26.15.0-win-x64.zip",
    "879421a4c4fc4c77a55c8e12ac1e1dadb3c4d4a52292d89d86a853468ba97f53",
  ],
};
// 转接器要求的最低 Node 版本（claude-agent-acp 的 engines）。没带 Node 时，程序按它挑电脑上的 Node
const NODE_MIN_MAJOR = 22;

// manifest.json 里的名字 → npm 包。名字要和 local_agent.rs 程序目录里的 bundled 对上
const ADAPTERS = {
  codex: "@agentclientprotocol/codex-acp",
  claude: "@agentclientprotocol/claude-agent-acp",
};

// 运行时用不到的：类型声明、源码映射、TypeScript 源码，占装出来的一多半
const UNUSED = /\.(map|tsbuildinfo|[cm]?ts)$/;
// 放进来的只该是 JS。混进了哪个平台的二进制，说明 --omit=optional 没起作用
const NATIVE = /\.(node|dylib|dll|so|exe)$/i;
const MAX_BYTES = 60 * 1024 * 1024;

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pinsDir = path.join(appDir, "scripts", "bundled-agents");
const outDir = path.join(appDir, "src-tauri", "agents");
const workDir = path.join(
  process.env.CARGO_TARGET_DIR ? path.resolve(process.env.CARGO_TARGET_DIR) : path.join(appDir, "src-tauri", "target"),
  "bundled-agents",
);
const KEPT_IN_OUT = "README.txt";
const cliPinsDir = path.join(appDir, "scripts", "bundled-cli");
const CLI_ENTRY = "cli/project-graph.mjs";
// 命令行的依赖里只有 sharp 该带二进制，都在 @img 下面
const CLI_NATIVE_HOME = `${path.sep}node_modules${path.sep}@img${path.sep}`;
const CLI_MAX_BYTES = 120 * 1024 * 1024;

function log(text) {
  console.log(`[prepare-agents] ${text}`);
}

function fail(text) {
  console.error(`[prepare-agents] ${text}`);
  process.exit(1);
}

function sha256(file) {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function isFile(file) {
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
}

function targetTriple() {
  if (process.env.TAURI_ENV_TARGET_TRIPLE) return process.env.TAURI_ENV_TARGET_TRIPLE;
  const arch = { arm64: "aarch64", x64: "x86_64" }[process.arch];
  const os = { darwin: "apple-darwin", linux: "unknown-linux-gnu", win32: "pc-windows-msvc" }[process.platform];
  return `${arch}-${os}`;
}

function readManifest() {
  try {
    return JSON.parse(fs.readFileSync(path.join(outDir, "manifest.json"), "utf8"));
  } catch {
    return null;
  }
}

function isCurrent(wanted) {
  const manifest = readManifest();
  if (!manifest) return false;
  for (const key of Object.keys(wanted)) if (manifest[key] !== wanted[key]) return false;
  if (manifest.node && !isFile(path.join(outDir, manifest.node))) return false;
  return Object.keys(ADAPTERS).every((name) => {
    const entry = manifest.adapters?.[name]?.entry;
    return entry && isFile(path.join(outDir, entry));
  });
}

/** 按钉死的版本装两个转接器，返回装好的 node_modules 和各自的入口 */
function installAdapters() {
  const installDir = path.join(workDir, "install");
  fs.rmSync(installDir, { recursive: true, force: true });
  fs.mkdirSync(installDir, { recursive: true });
  for (const file of ["package.json", "package-lock.json"])
    fs.copyFileSync(path.join(pinsDir, file), path.join(installDir, file));

  log("npm ci（只装 JS，不装各平台的本体，不跑安装脚本）");
  execFileSync(
    "npm",
    ["ci", "--omit=optional", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"],
    { cwd: installDir, stdio: "inherit", shell: process.platform === "win32" },
  );

  const modules = path.join(installDir, "node_modules");
  // .bin 里是指向入口的软链接，程序直接用 node 跑入口，用不到
  fs.rmSync(path.join(modules, ".bin"), { recursive: true, force: true });
  fs.rmSync(path.join(modules, ".package-lock.json"), { force: true });

  let bytes = 0;
  const walk = (dir) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      if (item.isSymbolicLink()) fail(`转接器里有软链接，打包后会失效：${full}`);
      if (item.isDirectory()) {
        walk(full);
        if (fs.readdirSync(full).length === 0) fs.rmdirSync(full);
      } else if (UNUSED.test(item.name)) {
        fs.rmSync(full);
      } else if (NATIVE.test(item.name)) {
        fail(`转接器里混进了平台相关的文件：${full}`);
      } else {
        bytes += fs.statSync(full).size;
      }
    }
  };
  walk(modules);
  if (bytes > MAX_BYTES) fail(`转接器有 ${(bytes / 1024 / 1024).toFixed(1)} MB，超过上限，先查清楚多了什么`);

  const adapters = {};
  for (const [name, packageName] of Object.entries(ADAPTERS)) {
    const packageDir = path.join("node_modules", ...packageName.split("/"));
    const info = JSON.parse(fs.readFileSync(path.join(installDir, packageDir, "package.json"), "utf8"));
    const bin = typeof info.bin === "string" ? info.bin : Object.values(info.bin ?? {})[0];
    if (!bin) fail(`${packageName} 没有声明入口`);
    const entry = path.posix.join(...packageDir.split(path.sep), ...bin.split("/"));
    if (!isFile(path.join(installDir, entry))) fail(`找不到 ${packageName} 的入口：${entry}`);
    adapters[name] = { package: packageName, version: info.version, entry };
    log(`${packageName}@${info.version}`);
  }
  log(`转接器共 ${(bytes / 1024 / 1024).toFixed(1)} MB`);
  return { modules, adapters };
}

/** 下载官方 Node 并核对哈希（下载过的不再下），返回解出来的可执行文件和许可文件 */
function fetchNode(target) {
  const build = NODE_BUILDS[target];
  if (!build) fail(`没有给 ${target} 准备 Node。支持的平台：${Object.keys(NODE_BUILDS).join("、")}`);
  const [file, expected] = build;
  const downloads = path.join(workDir, "downloads");
  const archive = path.join(downloads, file);
  if (!isFile(archive) || sha256(archive) !== expected) {
    fs.mkdirSync(downloads, { recursive: true });
    const url = `https://nodejs.org/dist/${NODE_VERSION}/${file}`;
    log(`下载 ${url}`);
    const partial = `${archive}.part`;
    // 几十 MB 的文件经代理下载常在半路断开：断了从断点接着下，最多试 6 次。
    // 用 HTTP/1.1 是因为有的代理会把 HTTP/2 的长连接掐断
    for (let attempt = 1; ; attempt++) {
      try {
        execFileSync(
          "curl",
          [
            "--fail",
            "--location",
            "--silent",
            "--show-error",
            "--http1.1",
            "--continue-at",
            "-",
            "--output",
            partial,
            url,
          ],
          { stdio: "inherit" },
        );
        break;
      } catch (error) {
        if (attempt === 6) throw error;
        log(`下载中断，接着下（第 ${attempt + 1} 次）`);
      }
    }
    const actual = sha256(partial);
    if (actual !== expected) {
      fs.rmSync(partial);
      fail(`${file} 的哈希对不上，没有使用。应为 ${expected}，实际 ${actual}`);
    }
    fs.renameSync(partial, archive);
  }

  const windows = target.includes("windows");
  const root = file.replace(/\.(tar\.gz|zip)$/, "");
  const binary = windows ? `${root}/node.exe` : `${root}/bin/node`;
  const license = `${root}/LICENSE`;
  const extractDir = path.join(workDir, "node");
  fs.rmSync(extractDir, { recursive: true, force: true });
  fs.mkdirSync(extractDir, { recursive: true });
  // Windows 自带的 tar 能解 zip；Git 带的那个不能，所以写全路径
  const tar = windows ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  execFileSync(tar, ["-xf", archive, "-C", extractDir, binary, license], { stdio: "inherit" });
  return { binary: path.join(extractDir, binary), license: path.join(extractDir, license) };
}

/**
 * 外部 AI 接入用的命令行：按钉死的版本装它的两个依赖（sharp 只装目标平台的那份），
 * 再把命令行本身从仓库源码打成一个 JS 入口。返回装好的文件夹和版本号。
 */
function buildCli(target) {
  const dir = path.join(workDir, "cli");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const file of ["package.json", "package-lock.json"])
    fs.copyFileSync(path.join(cliPinsDir, file), path.join(dir, file));

  const os = target.includes("windows") ? "win32" : target.includes("darwin") ? "darwin" : "linux";
  const cpu = target.startsWith("aarch64") ? "arm64" : "x64";
  log(`npm ci（命令行的依赖，${os}-${cpu}，不跑安装脚本）`);
  execFileSync(
    "npm",
    [
      "ci",
      "--omit=dev",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--loglevel=error",
      `--os=${os}`,
      `--cpu=${cpu}`,
      ...(os === "linux" ? ["--libc=glibc"] : []),
    ],
    { cwd: dir, stdio: "inherit", shell: process.platform === "win32" },
  );
  const modules = path.join(dir, "node_modules");
  fs.rmSync(path.join(modules, ".bin"), { recursive: true, force: true });
  fs.rmSync(path.join(modules, ".package-lock.json"), { force: true });
  for (const file of ["package.json", "package-lock.json"]) fs.rmSync(path.join(dir, file));

  let bytes = 0;
  let natives = 0;
  const walk = (folder) => {
    for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, item.name);
      if (item.isSymbolicLink()) fail(`命令行的依赖里有软链接，打包后会失效：${full}`);
      if (item.isDirectory()) {
        walk(full);
        if (fs.readdirSync(full).length === 0) fs.rmdirSync(full);
      } else if (UNUSED.test(item.name)) {
        fs.rmSync(full);
      } else {
        if (NATIVE.test(item.name)) {
          if (!full.includes(CLI_NATIVE_HOME)) fail(`命令行的依赖里混进了意料之外的二进制：${full}`);
          natives++;
        }
        bytes += fs.statSync(full).size;
      }
    }
  };
  walk(modules);
  if (natives === 0) fail(`没装上 ${os}-${cpu} 的 sharp，图片处理会用不了`);

  const version = JSON.parse(fs.readFileSync(path.join(appDir, "src-tauri", "tauri.conf.json"), "utf8")).version;
  log("打包命令行（vite，只打命令行这一个入口）");
  execFileSync("pnpm", ["exec", "vite", "build", "--config", "vite.cli.config.ts", "--outDir", dir], {
    cwd: appDir,
    env: { ...process.env, PROJECT_GRAPH_CLI_VERSION: version },
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  const entry = path.join(dir, path.basename(CLI_ENTRY));
  if (!isFile(entry)) fail(`命令行没打出来：${entry}`);
  const addSize = (folder) => {
    for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
      if (item.isDirectory()) addSize(path.join(folder, item.name));
      else bytes += fs.statSync(path.join(folder, item.name)).size;
    }
  };
  bytes += fs.statSync(entry).size;
  if (fs.existsSync(path.join(dir, "chunks"))) addSize(path.join(dir, "chunks"));
  if (bytes > CLI_MAX_BYTES) fail(`命令行有 ${(bytes / 1024 / 1024).toFixed(1)} MB，超过上限，先查清楚多了什么`);
  log(`命令行 ${version} 共 ${(bytes / 1024 / 1024).toFixed(1)} MB`);
  return { dir, version };
}

function main() {
  const withNode = !process.argv.includes("--no-node");
  const target = targetTriple();
  const wanted = {
    lock: sha256(path.join(pinsDir, "package-lock.json")),
    target,
    node: withNode ? (target.includes("windows") ? "node.exe" : "node") : null,
    nodeVersion: withNode ? NODE_VERSION : null,
    nodeMajor: NODE_MIN_MAJOR,
  };
  let adapters = readManifest()?.adapters;
  if (process.argv.includes("--force") || !isCurrent(wanted)) {
    const installed = installAdapters();
    adapters = installed.adapters;
    const node = withNode ? fetchNode(target) : null;

    // 先删清单再换内容：中途失败的话没有清单，程序不会去用半截的东西
    fs.mkdirSync(outDir, { recursive: true });
    for (const name of fs.readdirSync(outDir))
      if (name !== KEPT_IN_OUT) fs.rmSync(path.join(outDir, name), { recursive: true, force: true });
    fs.cpSync(installed.modules, path.join(outDir, "node_modules"), { recursive: true });
    if (node) {
      const binary = path.join(outDir, wanted.node);
      fs.copyFileSync(node.binary, binary);
      fs.chmodSync(binary, 0o755);
      fs.copyFileSync(node.license, path.join(outDir, "NODE-LICENSE.txt"));
      log(`Node ${NODE_VERSION}（${target}）`);
    } else {
      log("没带 Node：运行时用电脑上装的 Node");
    }
  } else {
    log("转接器和 Node 已是最新（--force 重新生成）");
  }

  // 命令行是从仓库源码打出来的，源码改没改从外面看不出来，所以每次都重打
  const cli = buildCli(target);
  fs.rmSync(path.join(outDir, "manifest.json"), { force: true });
  const cliOut = path.join(outDir, path.dirname(CLI_ENTRY));
  fs.rmSync(cliOut, { recursive: true, force: true });
  fs.cpSync(cli.dir, cliOut, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    `${JSON.stringify({ ...wanted, adapters, cli: { entry: CLI_ENTRY, version: cli.version } }, null, 2)}\n`,
  );
  log(`已生成 ${outDir}`);
}

main();
