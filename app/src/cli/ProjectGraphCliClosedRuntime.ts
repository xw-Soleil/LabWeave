import { JSDOM } from "jsdom";
import { finalizeRuntimeCleanup } from "../core/RuntimeCleanup";
import type { ClosedProjectInvocationResult } from "./ClosedProjectInvocation";

/** 命令行里没有字体，按 100 像素的字号估：中日韩文字和全角标点一个字宽，其余半个。估得准，写进文件的框高才和界面上差不多 */
const FULL_WIDTH = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
function estimatedWidth(text: string): number {
  return Array.from(text).reduce((sum, char) => sum + (char.length > 1 || FULL_WIDTH.test(char) ? 100 : 50), 0);
}

export async function runClosedProjectRuntime(
  execute: () => Promise<ClosedProjectInvocationResult>,
  cleanupTasks: readonly (() => void | Promise<void>)[] = [],
): Promise<ClosedProjectInvocationResult> {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost" });
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  Object.defineProperty(dom.window.HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: () => ({ measureText: (text: string) => ({ width: estimatedWidth(text) }) }),
  });

  let result: ClosedProjectInvocationResult;
  try {
    result = await execute();
  } catch {
    result = {
      ok: false,
      error: { code: "TOOL_EXECUTION_FAILED", message: "Built-in tool execution failed." },
    };
  }
  return finalizeRuntimeCleanup(result, [
    ...cleanupTasks,
    () => dom.window.close(),
    () => Object.assign(globalThis, { window: previousWindow, document: previousDocument }),
  ]);
}
