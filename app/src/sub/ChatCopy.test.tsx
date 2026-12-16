// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyChatText, MessageCopyMenu, useChatCopy } from "./ChatCopy";

const mocks = vi.hoisted(() => ({ write: vi.fn(), error: vi.fn() }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: mocks.write }));
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));
vi.mock("i18next", () => ({ default: { t: (key: string) => key } }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

function Feed() {
  const ref = useRef<HTMLDivElement>(null);
  useChatCopy(ref);
  return (
    <>
      <div ref={ref} className="ai-feed">
        <MessageCopyMenu text="这段**回答**">
          <div className="ai-msg">这段回答</div>
        </MessageCopyMenu>
      </div>
      <textarea />
      <p>白板文字</p>
    </>
  );
}

let host: HTMLDivElement;
let message: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Feed />));
  message = host.querySelector(".ai-msg")!;
  window.getSelection()!.setBaseAndExtent(message.firstChild!, 2, message.firstChild!, 4);
});

afterEach(() => {
  window.getSelection()!.removeAllRanges();
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function key(target: HTMLElement, options: KeyboardEventInit = { metaKey: true }) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "c", ...options });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("chat copy", () => {
  it("copies only the selected part with either shortcut even if WebKit targets the body", () => {
    expect(key(document.body)).toBe(true);
    expect(key(message, { ctrlKey: true })).toBe(true);
    expect(mocks.write.mock.calls).toEqual([["回答"], ["回答"]]);
  });

  it("leaves inputs, hidden panels, out-of-panel selections and other shortcuts alone", () => {
    expect(key(host.querySelector("textarea")!)).toBe(false);
    expect(key(message, { metaKey: true, shiftKey: true })).toBe(false);
    host.hidden = true;
    expect(key(document.body)).toBe(false);
    host.hidden = false;
    window.getSelection()!.extend(host.querySelector("p")!.firstChild!, 2);
    expect(key(document.body)).toBe(false);
    window.getSelection()!.removeAllRanges();
    expect(key(document.body)).toBe(false);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it.each([
    ["copySelection", "回答"],
    ["copy", "这段**回答**"],
  ])("keeps the %s action available after focus changes", async (action, expected) => {
    await act(async () => {
      message.dispatchEvent(new MouseEvent("contextmenu", { button: 2, bubbles: true, cancelable: true }));
    });
    window.getSelection()!.removeAllRanges();
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const item = items.find((element) => element.textContent === "ai.composer." + action);
    expect(item).toBeDefined();
    await act(async () => item!.click());
    expect(mocks.write).toHaveBeenCalledWith(expected);
  });

  it("reports a failed clipboard write without claiming success", async () => {
    mocks.write.mockRejectedValueOnce(new Error("clipboard unavailable"));
    expect(await copyChatText("测试")).toBe(false);
    expect(mocks.error).toHaveBeenCalledWith("ai.composer.copyFailed");
  });
});
