// @vitest-environment jsdom
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../../../flash/browser/capture.js?raw";
import selector from "../../../flash/browser/select.js?raw";
import page from "../../../flash/browser/select.html?raw";
import { browserClipSource } from "./FlashClipboard";

const bili = "https://www.bilibili.com/video/BV1DJd7YEEdj/";
const extension = "chrome-extension://labweave/";
const original = "data:image/png;base64,AAAA";
type Payload = { image?: string; source?: { title: string; url: string; time?: number }; error?: string };
type Tab = { active: boolean; id: number; windowId: number; url: string };
type Listener = (msg: string, sender: { id: string; url: string }, send: (value: Payload | null) => void) => void;

// 每次执行真实的扩展脚本，浏览器 API 和页面均在内存中模拟。
function capturePage(url: string) {
  const tab: Tab = { id: 42, active: true, url, windowId: 8 };
  const location = { href: url };
  let onClick!: (tab: Tab) => Promise<void>;
  let onMessage!: Listener;
  const captureVisibleTab = vi
    .fn<(windowId: number, options: { format: string }) => Promise<string>>()
    .mockResolvedValue(original);
  const create = vi.fn<(input: { url: string }) => Promise<void>>().mockResolvedValue(undefined);
  const executeScript = vi.fn(async ({ func }: { func: () => unknown }) => [{ result: func(), documentId: "doc1" }]);
  const chrome = {
    action: {
      onClicked: {
        addListener: (callback: typeof onClick) => {
          onClick = callback;
        },
      },
    },
    runtime: {
      id: "labweave",
      getURL: (path: string) => extension + path,
      onMessage: {
        addListener: (callback: Listener) => {
          onMessage = callback;
        },
      },
    },
    scripting: { executeScript },
    tabs: { get: async () => tab, captureVisibleTab, create },
  };
  runInNewContext(worker, {
    chrome,
    URL,
    URLSearchParams,
    crypto,
    document,
    location,
    innerWidth: 1100,
    innerHeight: 700,
    setTimeout,
  });
  return {
    tab,
    location,
    captureVisibleTab,
    click: () => onClick(tab),
    read(id = "labweave", path?: string) {
      let received: Payload | null | undefined;
      onMessage("read-once", { id, url: path ?? create.mock.calls[0][0].url }, (clip) => {
        received = clip;
      });
      return received;
    },
  };
}

function video(seconds: number, left: number, width: number) {
  const player = document.createElement("video");
  Object.defineProperties(player, {
    currentTime: { value: seconds },
    readyState: { value: 4 },
    videoWidth: { value: 1920 },
    getBoundingClientRect: { value: () => new DOMRect(left, 0, width, 500) },
  });
  document.body.append(player);
}

async function selectPage(clip: Payload | null) {
  document.body.innerHTML = new DOMParser().parseFromString(page, "text/html").body.innerHTML;
  const frame = document.getElementById("frame")!;
  const image = document.querySelector("img")!;
  const bounds = new DOMRect(60, 80, 400, 300);
  frame.getBoundingClientRect = () => bounds;
  frame.setPointerCapture = vi.fn();
  Object.defineProperties(image, {
    naturalWidth: { value: 800 },
    naturalHeight: { value: 600 },
    getBoundingClientRect: { value: () => bounds },
    decode: { value: async () => undefined },
  });
  const drawImage = vi.fn();
  const encoded = vi.fn();
  Object.defineProperties(HTMLCanvasElement.prototype, {
    getContext: { configurable: true, value: () => ({ drawImage }) },
    toBlob: {
      configurable: true,
      value(this: HTMLCanvasElement, resolve: (image: Blob) => void) {
        encoded(this.width, this.height);
        resolve(new Blob(["crop"], { type: "image/png" }));
      },
    },
  });
  const win = Object.assign(new EventTarget(), { close: vi.fn() });
  class FakeClipboardItem {
    constructor(public readonly formats: { "text/plain": Blob; "image/png": Promise<Blob> }) {}
  }
  const write = vi.fn<(items: FakeClipboardItem[]) => Promise<void>>().mockResolvedValue(undefined);
  runInNewContext(selector, {
    window: win,
    document,
    URL,
    Blob,
    ClipboardItem: FakeClipboardItem,
    setTimeout,
    chrome: { runtime: { sendMessage: async (message: string) => (message === "read-once" ? clip : null) } },
    navigator: { clipboard: { write } },
  });
  await vi.advanceTimersByTimeAsync(0);
  const pointer = (x: number, y: number) =>
    ({ clientX: x, clientY: y, isPrimary: true, pointerId: 1, button: 0 }) as PointerEvent;
  return {
    win,
    write,
    encoded,
    drawImage,
    image,
    down: (x: number, y: number) => frame.onpointerdown!(pointer(x, y)),
    move: (x: number, y: number) => frame.onpointermove!(pointer(x, y)),
    up: (x: number, y: number) => frame.onpointerup!(pointer(x, y)),
    cancel: () => frame.onpointercancel!(pointer(0, 0)),
  };
}

const getContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext")!;
const toBlob = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "toBlob")!;
beforeEach(() => {
  vi.useFakeTimers();
  document.title = "ColorOS";
  document.body.innerHTML = '<span class="up-name">OPPO陈希</span>';
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperties(HTMLCanvasElement.prototype, { getContext, toBlob });
  document.body.replaceChildren();
});

describe("web flash capture", () => {
  it("selects the largest visible video, keeps its part and exact whole second, and sends only the crop", async () => {
    const ctx = capturePage(bili + "?p=2&t=2&vd_source=tracking&share_source=copy_web&utm_medium=source");
    video(11, 0, 200);
    video(200, 1200, 1000);
    video(115.98, 100, 600);
    await ctx.click();
    expect(ctx.captureVisibleTab).toHaveBeenCalledWith(8, { format: "png" });
    expect(ctx.read("untrusted")).toBeUndefined();
    expect(ctx.read("labweave", "https://example.com/select.html#key")).toBeUndefined();
    const clip = ctx.read()!;
    expect(ctx.read()).toBeNull();
    expect(clip.source).toEqual({ title: "ColorOS · OPPO陈希", url: bili + "?p=2&t=115", time: 115 });
    const ui = await selectPage(clip);
    expect(document.querySelector("#title")?.textContent).toContain("1:55");
    ui.down(220, 170);
    ui.move(100, 100);
    await ui.up(100, 100);
    expect(ui.drawImage).toHaveBeenCalledWith(ui.image, -80, -40);
    expect(ui.encoded).toHaveBeenCalledWith(240, 140);
    expect(ui.write).toHaveBeenCalledTimes(1);
    const formats = ui.write.mock.calls[0][0][0].formats;
    expect((await formats["image/png"]).type).toBe("image/png");
    const reader = new FileReader();
    const metadata = new Promise<string>((resolve) => {
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(formats["text/plain"]);
    });
    await vi.runAllTimersAsync();
    expect(browserClipSource(await metadata)).toEqual({
      title: "ColorOS · OPPO陈希",
      kind: "video",
      ref: bili + "?p=2&t=115",
      time: 115,
    });
  });

  it("leaves the timestamp absent when there is no visible player and expires an unread capture", async () => {
    const ctx = capturePage(bili);
    video(55, 4100, 900);
    await ctx.click();
    const clip = ctx.read()!;
    expect(clip.image).toBe(original);
    expect(clip.source?.time).toBeUndefined();
    const abandoned = capturePage(bili);
    await abandoned.click();
    await vi.advanceTimersByTimeAsync(16000);
    expect(abandoned.read()).toBeNull();
    const ui = await selectPage(null);
    ui.down(100, 100);
    await ui.up(180, 200);
    expect(ui.write).not.toHaveBeenCalled();
  });

  it.each([
    "chrome://settings/",
    "file:///private",
    "https://user:pw@example.com/",
    bili + "?access_token=private",
    bili + "#access_token=private",
    bili + "#/route?id_token=private",
  ])("rejects a restricted page or credentials before the capture API runs (%s)", async (url) => {
    const ctx = capturePage(url);
    await ctx.click();
    expect(ctx.captureVisibleTab).not.toHaveBeenCalled();
    expect(ctx.read()).toEqual({ error: expect.any(String) });
    expect(browserClipSource("LabWeave/1\n" + JSON.stringify({ url, title: "Test" }))).toBeUndefined();
  });
  it("discards the frame if the page navigates or the tab is switched during capture", async () => {
    for (const change of ["navigation", "tab"]) {
      const ctx = capturePage(bili);
      ctx.captureVisibleTab.mockImplementationOnce(async () => {
        if (change === "navigation") ctx.location.href = "https://example.net/";
        else ctx.tab.active = false;
        return original;
      });
      await ctx.click();
      expect(ctx.captureVisibleTab).toHaveBeenCalledOnce();
      expect(ctx.read()).toEqual({ error: expect.any(String) });
    }
  });
  it("never writes to the clipboard on pointer cancellation, accidental click or Escape", async () => {
    const ctx = capturePage(bili);
    await ctx.click();
    const ui = await selectPage(ctx.read()!);
    ui.down(100, 100);
    ui.move(220, 200);
    ui.cancel();
    await ui.up(220, 200);
    ui.down(120, 100);
    await ui.up(123, 101);
    ui.down(130, 140);
    ui.win.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(ui.win.close).toHaveBeenCalledTimes(1);
    expect(ui.encoded).not.toHaveBeenCalled();
    expect(ui.write).not.toHaveBeenCalled();
  });
});
