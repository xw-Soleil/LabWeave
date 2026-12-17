// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/core/Project", () => ({ Project: class {} }));
vi.mock("@/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister", () => ({ allKeyBinds: [] }));
vi.mock("@/utils/platform", () => ({ isMac: true }));
vi.mock("@/utils/store", () => ({ createStore: vi.fn() }));
vi.mock("@/core/service/Settings", () => ({ Settings: {} }));
vi.mock("@/core/service/Telemetry", () => ({ Telemetry: {} }));
import { KeyBindsUI } from "@/core/service/controlService/shortcutKeysEngine/KeyBindsUI";
import { bindPdfZoom, pdfPanelMotion, zoomPdf } from "./PdfZoom";

let container: HTMLDivElement;
let controller: AbortController;
let active: boolean;
let viewer: Parameters<typeof zoomPdf>[0];
let globalInput: ReturnType<typeof vi.fn<() => boolean>>;
let removeInterceptor: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div");
  container.tabIndex = 0;
  document.body.append(container);
  vi.spyOn(container, "getBoundingClientRect").mockReturnValue({
    left: 240,
    top: 120,
    width: 600,
    height: 800,
  } as DOMRect);
  viewer = {
    container,
    currentScale: 1,
    requestZoom: vi.fn((scale: number) => {
      viewer.currentScale = Math.round(scale * 100) / 100;
    }),
  } as unknown as typeof viewer;
  globalInput = vi.fn(() => true);
  removeInterceptor = KeyBindsUI.registerInputInterceptor({ onInput: globalInput });
  KeyBindsUI.uiStartListen();
  active = true;
  controller = new AbortController();
  bindPdfZoom(
    container,
    () => viewer,
    () => active,
    controller.signal,
  );
});
afterEach(() => {
  controller.abort();
  KeyBindsUI.uiStopListen();
  removeInterceptor();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function wheel(options: WheelEventInit) {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 400, clientY: 300, ...options });
  container.dispatchEvent(event);
  return event;
}
function key(options: KeyboardEventInit, target: EventTarget = container) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...options });
  target.dispatchEvent(event);
  return event;
}

describe("PDF zoom input", () => {
  it("animates the visible document for a file panel toggle, respecting reduced motion and hidden tabs", () => {
    const viewport = document.createElement("div");
    viewport.className = "pg-document-pdf";
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel }));
    Object.defineProperty(viewport, "animate", { value: animate });
    container.append(viewport);
    container.dataset.pgPdfPanels = "open";
    const motion = pdfPanelMotion(container);
    const refit = vi.fn(() => 0.75);
    const toggle = (open: boolean) => {
      container.dataset.pgPdfPanels = open ? "open" : "closed";
      vi.mocked(container.getBoundingClientRect).mockReturnValue({
        left: open ? 240 : 40,
        top: 120,
        width: open ? 600 : 800,
        height: 800,
      } as DOMRect);
      motion.resize(refit);
    };
    toggle(false);
    expect(animate).toHaveBeenCalledWith(
      [{ transform: "translate(100px, 0px) scale(0.75)" }, { transform: "none" }],
      expect.anything(),
    );
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    toggle(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(animate).toHaveBeenCalledOnce();
    expect(refit).toHaveBeenCalledTimes(2);
    container.setAttribute("inert", "");
    toggle(false);
    expect(refit).toHaveBeenCalledTimes(2);
    expect(animate).toHaveBeenCalledOnce();
  });

  it.each(["ctrlKey", "metaKey"])("anchors %s wheel and consumes the shortcut", (modifier) => {
    const event = wheel({ [modifier]: true, deltaY: -30 });
    expect(event.defaultPrevented).toBe(true);
    expect(globalInput).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
    expect(viewer.currentScale).toBeGreaterThan(1);
    expect(viewer.requestZoom).toHaveBeenCalledWith(expect.any(Number), { vx: 160, vy: 180 });
  });

  it("coalesces bursts into one frame and retains fractional pinch deltas across frames", () => {
    for (let i = 0; i < 10; i++) wheel({ ctrlKey: true, deltaY: -0.1 });
    vi.advanceTimersByTime(20);
    expect(viewer.requestZoom).toHaveBeenCalledOnce();
    expect(viewer.currentScale).toBe(1.01);
    for (let i = 0; i < 10; i++) {
      wheel({ ctrlKey: true, deltaY: -0.1 });
      vi.advanceTimersByTime(20);
    }
    expect(viewer.currentScale).toBe(1.02);
  });

  it.each([0, 1, 2])("bounds pixel/line/page wheel zoom like the toolbar (mode %i)", (deltaMode) => {
    viewer.currentScale = 3.99;
    wheel({ ctrlKey: true, deltaY: -120, deltaMode });
    vi.advanceTimersByTime(20);
    expect(viewer.currentScale).toBe(4);
    viewer.currentScale = 0.26;
    wheel({ metaKey: true, deltaY: 120, deltaMode });
    vi.advanceTimersByTime(20);
    expect(viewer.currentScale).toBe(0.25);
    expect(wheel({ ctrlKey: true, deltaY: 120 }).defaultPrevented).toBe(true);
  });

  it.each(["ctrlKey", "metaKey"])("consumes %s plus, minus and reset", (modifier) => {
    for (const name of ["+", "="]) {
      expect(key({ key: name, [modifier]: true }).defaultPrevented).toBe(true);
    }
    expect(viewer.currentScale).toBe(1.44);
    key({ key: "-", [modifier]: true });
    expect(viewer.currentScale).toBe(1.2);
    key({ key: "0", [modifier]: true });
    expect(viewer.currentScale).toBe(1);
    expect(globalInput).not.toHaveBeenCalled();
  });

  it("leaves ordinary scrolling and unrelated keyboard input alone", () => {
    expect(wheel({ deltaY: 20 }).defaultPrevented).toBe(false);
    active = false;
    expect(key({ key: "+", ctrlKey: true }).defaultPrevented).toBe(false);
    active = true;
    expect(key({ key: "+" }).defaultPrevented).toBe(false);
    expect(key({ key: "+", ctrlKey: true, altKey: true }).defaultPrevented).toBe(false);
    const input = document.createElement("textarea");
    document.body.append(input);
    expect(key({ key: "+", metaKey: true }, input).defaultPrevented).toBe(false);
    expect(viewer.requestZoom).not.toHaveBeenCalled();
  });

  it("does not take shortcuts from a sidebar, dialog or another split pane", () => {
    const button = document.createElement("button");
    document.body.append(button);
    expect(key({ key: "+", ctrlKey: true }, button).defaultPrevented).toBe(false);
    expect(key({ key: "0", metaKey: true }, document.body).defaultPrevented).toBe(false);
    expect(viewer.requestZoom).not.toHaveBeenCalled();
  });

  it("focuses clicked page content without taking focus from an editable PDF field", () => {
    const page = document.createElement("div");
    const input = document.createElement("input");
    container.append(page, input);
    page.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(document.activeElement).toBe(container);
    input.focus();
    input.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(document.activeElement).toBe(input);
    expect(key({ key: "0", ctrlKey: true }, input).defaultPrevented).toBe(false);
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "");
    container.append(editable);
    expect(key({ key: "+", metaKey: true }, editable).defaultPrevented).toBe(false);
  });

  it("recomputes the anchor after a split pane moves without changing its offset parent", () => {
    wheel({ ctrlKey: true, deltaY: -10 });
    vi.advanceTimersByTime(20);
    vi.mocked(container.getBoundingClientRect).mockReturnValue({ left: 80, top: 50 } as DOMRect);
    wheel({ ctrlKey: true, deltaY: -10 });
    vi.advanceTimersByTime(20);
    expect(viewer.requestZoom).toHaveBeenLastCalledWith(expect.any(Number), { vx: 320, vy: 250 });
  });

  it("cancels pending zoom and removes listeners when the tab closes", () => {
    wheel({ ctrlKey: true, deltaY: -1 });
    controller.abort();
    vi.advanceTimersByTime(20);
    expect(viewer.requestZoom).not.toHaveBeenCalled();
    expect(wheel({ ctrlKey: true, deltaY: -1 }).defaultPrevented).toBe(false);
    expect(key({ key: "+", metaKey: true }).defaultPrevented).toBe(false);
  });

  it("anchors keyboard zoom at the last mouse position and falls back to the center on leave", () => {
    container.dispatchEvent(new MouseEvent("pointermove", { clientX: 400, clientY: 300 }));
    key({ key: "+", metaKey: true });
    expect(viewer.requestZoom).toHaveBeenLastCalledWith(1.2, { vx: 160, vy: 180 });
    container.dispatchEvent(new MouseEvent("pointerleave"));
    key({ key: "0", metaKey: true });
    expect(viewer.requestZoom).toHaveBeenLastCalledWith(1, { vx: 300, vy: 400 });
  });

  it("handles WebKit pinch scale without counting synthetic ctrl-wheel a second time", () => {
    const gesture = (type: string, scale: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { scale, clientX: 400, clientY: 300 });
      container.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    };
    gesture("gesturestart", 1);
    gesture("gesturechange", 1.5);
    wheel({ ctrlKey: true, deltaY: -30 });
    vi.advanceTimersByTime(20);
    expect(viewer.currentScale).toBe(1.5);
    gesture("gestureend", 2);
    vi.advanceTimersByTime(20);
    expect(viewer.currentScale).toBe(2);
    wheel({ ctrlKey: true, deltaY: -10 });
    vi.advanceTimersByTime(20);
    expect(viewer.currentScale).toBeGreaterThan(2);
  });
});
