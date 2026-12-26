# Windows 桌面闪记助手

操作方法见 [使用说明](./使用说明.md)。Windows 版主程序只调用同一目录内的 LabWeaveFlash.exe。当前用户按 Ctrl+Shift+A 后，桌面助手读取当次前台窗口并显示选区。LabWeave 位于前台时，助手释放系统热键，由应用内的截图命令决定走 PDF 框选还是桌面框选。无需浏览器扩展，browser 文件夹保留可选的手动复制功能。

## 本地复现

Windows 安装包在仓库根目录依次运行 `pnpm build:no-tauri` 和 `pnpm --filter @graphif/project-graph tauri:build`，第二步设置环境变量 `TAURI_BUILD_ARGS=--bundles nsis`。打包脚本调用 .NET Framework 编译器和 Windows SDK 生成闪记助手，将助手和使用说明一起放到主程序旁。以下命令仅用于单独调试助手。

在仓库根目录打开 PowerShell，需要 .NET Framework 4.8、Windows SDK 和可用的 Windows OCR 语言包。示例 SDK 版本为 10.0.26100.0。先创建相邻的 lw-tmp 输出目录。若从本机原始 LabWeave 目录执行，可将下方路径中的 ..\lw-tmp 换成 ..\.build\lw-tmp。

```powershell
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /codepage:65001 /optimize+ /r:System.Web.dll /r:System.Web.Extensions.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Core.dll /r:System.Runtime.dll /r:System.Runtime.WindowsRuntime.dll /r:System.Runtime.InteropServices.WindowsRuntime.dll /r:"C:\Program Files (x86)\Windows Kits\10\UnionMetadata\10.0.26100.0\Windows.winmd" /r:"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\WPF\WindowsBase.dll" /r:"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\WPF\UIAutomationClient.dll" /r:"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\WPF\UIAutomationTypes.dll" /target:winexe /main:LabWeaveFlash.Flash /win32icon:app\src-tauri\icons\icon.ico /out:..\lw-tmp\LabWeaveFlash.exe app\flash\Flash.cs app\flash\FlashForms.cs app\flash\FlashStorage.cs app\flash\FlashOcr.cs app\flash\WindowSource.cs app\flash\CardControls.cs app\flash\CardIcons.cs app\flash\BiliPlayer.cs app\flash\PdfWindow.cs
```

将助手与使用说明.md 放到主程序旁，开发时使用 app/src-tauri/target/debug。可在助手旁放置 UTF-8 编码的已知出处.txt 供 B 站客户端按完整标题匹配。开发配置 dev.json 为体验版使用独立设置。

- 无参数时在托盘独立运行，读取最近的有效项目。
- `--follow <PID> <settings.json>` 跟随主程序读取项目设置，待主程序退出且无未完成截图时结束。
- `--once <项目目录>` 由应用内快捷键打开一次框选。显式传空目录时使用本机收件箱。
- `--ocr` 从标准输入读取图片，将 Windows 本地识别文字写入标准输出。该命令不会启动截图或访问项目。
- `--source-window <HWND> <PID>` 是每次截图单独启动的短时读取进程，只接受已识别的浏览器和哔哩哔哩窗口。进程和窗口标题变化时丢弃结果。父进程限制读取时长，某个窗口的自动化接口失去响应时，下一次截图仍可独立读取。

## 验证

以下测试使用合成图片和临时项目，检查自动保存、更新、撤销、视频地址、前台窗口匹配、版本兼容与 OCR。

```powershell
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /codepage:65001 /optimize+ /r:System.Web.dll /r:System.Web.Extensions.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Core.dll /r:System.Runtime.dll /r:System.Runtime.WindowsRuntime.dll /r:System.Runtime.InteropServices.WindowsRuntime.dll /r:"C:\Program Files (x86)\Windows Kits\10\UnionMetadata\10.0.26100.0\Windows.winmd" /r:"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\WPF\WindowsBase.dll" /r:"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\WPF\UIAutomationClient.dll" /r:"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\WPF\UIAutomationTypes.dll" /target:exe /main:LabWeaveFlash.FlashTests /define:FLASH_UI_TESTS /out:..\lw-tmp\FlashAutoTests.exe app\flash\Flash.cs app\flash\FlashForms.cs app\flash\FlashStorage.cs app\flash\FlashOcr.cs app\flash\WindowSource.cs app\flash\CardControls.cs app\flash\CardIcons.cs app\flash\tests\CardStorageTests.cs app\flash\BiliPlayer.cs app\flash\tests\PdfStorageTests.cs app\flash\PdfWindow.cs app\flash\tests\PdfWindowTests.cs app\flash\tests\FlashTests.cs app\flash\tests\WindowSourceTests.cs
if ($LASTEXITCODE -eq 0) { ..\lw-tmp\FlashAutoTests.exe }
```

运行主应用相关检查时，可按下列文件名筛选当前分支具备的用例。

```powershell
pnpm --filter @graphif/project-graph type-check
pnpm exec vitest run --maxWorkers=4 app/src/core/research/Inspiration app/src/core/research/Flash app/src/core/research/NodeRecordMedia.test.ts app/src/core/research/DocumentTab.test.tsx app/src/core/research/PdfView app/src/core/research/PdfScreenshot app/src/locales/Locales.test.ts
```

助手保留原有灵感库版本。新库以版本 2 创建，版本 2 的本地识别结果保存在图片 alt 中，版本 3 使用独立的 ocr 和图片出处。使用同目录临时文件替换灵感库，检测到其他进程改动时提示重试。避免同时使用多个版本编辑同一项目。
