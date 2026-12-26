// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FlashData, FlashEdit, FlashReply } from "./core/research/FlashDesktop";
import { FlashNote } from "./FlashNote";

const mocks = vi.hoisted(() => ({
  emit: vi.fn<(target: string, event: string, message: FlashEdit) => Promise<void>>(async () => undefined),
  window: {
    label: "flash-abc",
    show: vi.fn(async () => undefined),
    setFocus: vi.fn(async () => undefined),
    destroy: vi.fn(async () => undefined),
    listen: vi.fn<(name: string, callback: (event: { payload: FlashReply }) => void) => Promise<() => void>>(async () =>
      vi.fn<() => void>(),
    ),
    onCloseRequested: vi.fn<(callback: (event: { preventDefault: () => void }) => void) => Promise<() => void>>(
      async () => vi.fn<() => void>(),
    ),
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ emitTo: mocks.emit }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ getCurrentWebviewWindow: () => mocks.window }));

const data: FlashData = {
  dark: true,
  preview: "data:image/png;base64,aA==",
  count: 1,
  folder: "Research",
  inbox: false,
  labels: {
    "snip.undo": "Undo",
    "snip.close": "Close",
    "kinds.question": "Question",
    previewRetry: "Retry",
    "flash.discard": "Discard",
    attachImage: "Image",
    "flash.timeout": "Timeout",
  },
  source: { kind: "video", ref: "https://www.bilibili.com/video/BV1DJd7YEEdj/?t=75", title: "视频", time: 75 },
};
let host: HTMLDivElement;
let root: Root;
const reply = async (payload: FlashReply) => act(async () => mocks.window.listen.mock.calls[0][1]({ payload }));
const last = () => mocks.emit.mock.calls.at(-1)![2];
const box = () => host.querySelector("textarea")!;
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label)!;
const type = async (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
const advance = async (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

describe("desktop flash note", () => {
  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    vi.clearAllMocks();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<FlashNote />));
    expect(mocks.window.show).not.toHaveBeenCalled();
    expect(mocks.emit).toHaveBeenCalledWith("main", "flash-edit", { id: "abc", action: "ready", seq: 0 });
    await reply({ seq: 0, data });
    expect(mocks.window.show).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(box());
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("debounces edits and waits for the latest revision before a native close", async () => {
    await type("first #notes");
    await act(async () => button("Question").click());
    await advance(499);
    expect(mocks.emit).toHaveBeenCalledOnce();
    await advance(1);
    expect(last()).toEqual({
      id: "abc",
      action: "save",
      seq: 1,
      kind: "question",
      text: "first #notes",
      position: "1:15",
    });
    await type("second");
    const preventDefault = vi.fn();
    await act(async () => mocks.window.onCloseRequested.mock.calls[0][0]({ preventDefault }));
    expect(preventDefault).toHaveBeenCalledOnce();
    await reply({ seq: 1, data });
    expect(box().value).toBe("second");
    expect(last()).toMatchObject({ action: "save", seq: 2, text: "second" });
    await reply({ seq: 1, error: "late" });
    expect(mocks.window.destroy).not.toHaveBeenCalled();
    await reply({ seq: 2, data });
    expect(mocks.window.destroy).toHaveBeenCalledOnce();
  });

  it("keeps the draft after a failed save and retries without losing input", async () => {
    await type("笔记");
    for (const options of [{ isComposing: true }, { shiftKey: true }]) {
      await act(
        async () => void box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...options })),
      );
    }
    expect(mocks.emit).toHaveBeenCalledOnce();
    await act(async () => void box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await reply({ seq: 1, error: "conflict" });
    expect(host.textContent).toContain("conflict");
    expect(box().value).toBe("笔记");
    expect(mocks.window.destroy).not.toHaveBeenCalled();
    await act(async () => button("Retry").click());
    await advance(500);
    expect(last()).toMatchObject({ action: "save", seq: 2, text: "笔记" });
    await reply({ seq: 2, data });
    await act(async () => void box().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(mocks.window.destroy).toHaveBeenCalledOnce();
    expect(mocks.emit).toHaveBeenCalledTimes(3);
  });

  it("lets the user explicitly discard an unsaved draft after timeout", async () => {
    await type("unsaved");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
    await advance(20000);
    expect(host.textContent).toContain("Timeout");
    expect(mocks.window.destroy).not.toHaveBeenCalled();
    await act(async () => button("Discard").click());
    await advance(1000);
    expect(mocks.window.destroy).toHaveBeenCalledOnce();
    expect(mocks.emit).toHaveBeenCalledTimes(2);
    expect(last().action).toBe("save");
  });

  it("updates the attachment count and closes only after undo is acknowledged", async () => {
    await act(async () => button("Image").click());
    expect(last().action).toBe("attach");
    await reply({ seq: 1, data: { ...data, count: 3 } });
    expect(host.textContent).toContain("+2");
    await act(async () => button("Undo").click());
    expect(last().action).toBe("undo");
    expect(mocks.window.destroy).not.toHaveBeenCalled();
    await reply({ seq: 2 });
    expect(mocks.window.destroy).toHaveBeenCalledOnce();
  });
});
