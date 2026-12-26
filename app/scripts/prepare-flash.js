import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("../", import.meta.url));
const src = path.join(app, "flash");
const resources = path.join(app, "src-tauri");

/** Build from the same checkout as the desktop application. Never package an existing local helper. */
export function prepareFlash() {
  const framework = path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319");
  const sdk = path.join(process.env["ProgramFiles(x86)"], "Windows Kits", "10", "UnionMetadata");
  const version = fs
    .readdirSync(sdk)
    .filter((name) => /^10\.0\.\d+\.\d+$/.test(name) && fs.existsSync(path.join(sdk, name, "Windows.winmd")))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0];
  if (!version) throw new Error("Windows 10 or 11 SDK with Windows.winmd is required to build LabWeaveFlash.");
  const sources = fs.readdirSync(src).filter((name) => name.endsWith(".cs"));
  const refs = [
    "System.Web.dll",
    "System.Web.Extensions.dll",
    "System.Drawing.dll",
    "System.Windows.Forms.dll",
    "System.Core.dll",
    "System.Runtime.dll",
    "System.Runtime.WindowsRuntime.dll",
    "System.Runtime.InteropServices.WindowsRuntime.dll",
    path.join(sdk, version, "Windows.winmd"),
    ...["WindowsBase.dll", "UIAutomationClient.dll", "UIAutomationTypes.dll"].map((name) =>
      path.join(framework, "WPF", name),
    ),
  ];
  execFileSync(
    path.join(framework, "csc.exe"),
    [
      "/nologo",
      "/codepage:65001",
      "/optimize+",
      "/target:winexe",
      "/main:LabWeaveFlash.Flash",
      `/win32icon:${path.join(resources, "icons", "icon.ico")}`,
      `/out:${path.join(resources, "LabWeaveFlash.exe")}`,
      ...refs.map((item) => `/r:${item}`),
      ...sources,
    ],
    { cwd: src, stdio: "inherit" },
  );
  fs.copyFileSync(path.join(src, "使用说明.md"), path.join(resources, "使用说明.md"));
}
