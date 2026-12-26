/* eslint-disable */
import { spawn } from "child_process";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { prepareFlash } from "./prepare-flash.js";

// 从环境变量获取参数并分割成数组
const tauriBuildArgs = process.env.TAURI_BUILD_ARGS ? process.env.TAURI_BUILD_ARGS.split(" ") : [];

// 构造完整命令参数
const args = ["tauri", "build", ...tauriBuildArgs];
if (process.platform === "win32") {
  prepareFlash();
  args.push("--config", "src-tauri/tauri.flash.conf.json");
}

// Rust 依赖库的报错位置是打包那台电脑上的绝对路径（如 ~/.cargo/registry/…），会原样留进安装包，露出用户名和磁盘名。
// 打包时换成通用写法。rustc 以后写的规则为准，所以范围最大的 home 放最前面。
// 用 CARGO_ENCODED_RUSTFLAGS 而不是 RUSTFLAGS，路径里有空格也不会被拆开。
const home = os.homedir();
const remaps = [
  [home, "~"],
  [fileURLToPath(new URL("../..", import.meta.url)), "/labweave"],
  [process.env.CARGO_HOME || path.join(home, ".cargo"), "/cargo"],
  [process.env.RUSTUP_HOME || path.join(home, ".rustup"), "/rustup"],
];
const existingRustFlags = process.env.CARGO_ENCODED_RUSTFLAGS
  ? process.env.CARGO_ENCODED_RUSTFLAGS.split("\x1f")
  : (process.env.RUSTFLAGS ?? "").split(/\s+/).filter(Boolean);
const env = {
  ...process.env,
  CARGO_ENCODED_RUSTFLAGS: [
    ...existingRustFlags,
    ...remaps.map(([from, to]) => `--remap-path-prefix=${path.resolve(from)}=${to}`),
  ].join("\x1f"),
};

const pnpmBin = process.env.npm_execpath;

let child;

// 使用 spawn 执行命令
if (pnpmBin.endsWith("js")) {
  child = spawn("node", [pnpmBin, ...args], {
    stdio: "inherit",
    env,
  });
} else {
  child = spawn(pnpmBin, args, {
    stdio: "inherit",
    env,
  });
}

// 处理退出
child.on("exit", (code) => {
  process.exit(code || 0);
});
