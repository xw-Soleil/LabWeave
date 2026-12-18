// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createReportPptx, type ReportDocument } from "./ResearchReportExport";

const mocks = vi.hoisted(() => ({ read: vi.fn(), stat: vi.fn(), open: vi.fn(), toast: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: mocks.read, stat: mocks.stat }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: mocks.open }));
vi.mock("sonner", () => ({ toast: { error: mocks.toast } }));
vi.mock("./DocumentTab", () => ({
  documentError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  documentText: (key: string, options?: { page?: number; total?: number }) =>
    key === "slides.page" ? `${options?.page} / ${options?.total}` : key,
}));

import type { DocumentTab } from "./DocumentTab";
import SlidesView from "./SlidesView";

const document: ReportDocument = {
  meta: { title: "组会", type: "组会", project: "课题", until: "2026-11-21T10:30:00+08:00" },
  draft: {
    title: "这周的进展",
    summary: "",
    palette: "navy",
    chapters: ["本周进展"],
    slides: [
      {
        chapter: "本周进展",
        lead: ["误差降了 12%"],
        visual: { kind: "metrics", metrics: [{ value: "-12%", label: "测试集误差" }] },
        notes: "这一页讲三分钟。",
        sourceIds: [],
      },
    ],
  },
  evidence: [],
  images: [],
  warnings: [],
};

let host: HTMLDivElement;
let root: Root;
let tab: DocumentTab;

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 60)));
const text = () => host.textContent ?? "";
const thumbnails = () => [...host.querySelectorAll<HTMLButtonElement>("button[data-slide]")];
const wheel = (options: WheelEventInit, time = 1000, target = host.querySelector("[data-edit-shape]")!) => {
  const event = new WheelEvent("wheel", { bubbles: true, ...options });
  Object.defineProperty(event, "timeStamp", { value: time });
  act(() => void target.dispatchEvent(event));
};

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom 不排版，量出来都是 0：给中间那块一个大小，当前页才画得出来
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
  globalThis.URL.createObjectURL = vi.fn(() => "blob:x");
  globalThis.URL.revokeObjectURL = vi.fn();
  mocks.read.mockReset().mockResolvedValue(await createReportPptx(document));
  mocks.stat.mockReset().mockResolvedValue({ mtime: new Date(1000) });
  mocks.open.mockReset().mockResolvedValue(undefined);
  tab = { path: "/课题/汇报/组会/汇报.pptx", slidesPage: 0 } as DocumentTab;
  host = globalThis.document.createElement("div");
  globalThis.document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const render = async () => {
  act(() => root.render(<SlidesView tab={tab} />));
  await settle();
};

describe("the slide preview", () => {
  it("turns a page per wheel notch over the slide, including in preview, and stops at either end", async () => {
    await render();
    wheel({ deltaMode: 1, deltaY: -3 });
    expect(tab.slidesPage).toBe(0);
    wheel({ deltaMode: 1, deltaY: 3 });
    wheel({ deltaMode: 1, deltaY: 3 }, 1040);
    expect(tab.slidesPage).toBe(2);
    expect(thumbnails()[2].getAttribute("aria-current")).toBe("true");
    act(() => [...host.querySelectorAll("button")].find((el) => el.textContent === "slides.preview")!.click());
    const preview = host.querySelector('[role="region"][aria-label="slides.slide"]')!;
    wheel({ deltaMode: 2, deltaY: 1 }, 1080, preview);
    expect(tab.slidesPage).toBe(3);
    wheel({ deltaMode: 2, deltaY: 1 }, 1090, preview);
    expect(tab.slidesPage).toBe(3);
    wheel({ deltaMode: 2, deltaY: -1 }, 1100, preview);
    expect(tab.slidesPage).toBe(2);
  });

  it("ignores trackpad jitter and consumes the entire inertia tail as one turn", async () => {
    await render();
    wheel({ deltaY: 8.5 });
    expect(tab.slidesPage).toBe(0);
    wheel({ deltaY: 22.5 }, 1020);
    expect(tab.slidesPage).toBe(1);
    for (const [i, deltaY] of [50, 40, 35, 29, 25, 19, 5, 1].entries()) wheel({ deltaY }, 1040 + i * 60);
    expect(tab.slidesPage).toBe(1);
    wheel({ deltaY: 70 }, 1800);
    expect(tab.slidesPage).toBe(2);
    wheel({ deltaY: -60 }, 1850);
    expect(tab.slidesPage).toBe(1);
  });

  it("leaves the rail, notes, inspector, editing, drags, horizontal swipes and modifier gestures alone", async () => {
    tab.slidesPage = 2;
    await render();
    const notes = host.querySelector("textarea")!;
    const down = { deltaY: 120 };
    wheel(down, 1000, thumbnails()[2]);
    wheel(down, 1000, notes);
    wheel(down, 1000, host.querySelector("aside")!);
    wheel({ ...down, buttons: 1 });
    wheel({ ...down, deltaX: 150 });
    for (const key of ["ctrlKey", "shiftKey", "metaKey", "altKey"]) wheel({ ...down, [key]: true });
    const shape = host.querySelector("[data-edit-shape]")!;
    act(() => void shape.dispatchEvent(new Event("gotpointercapture", { bubbles: true })));
    wheel(down);
    act(() => void shape.dispatchEvent(new Event("lostpointercapture", { bubbles: true })));
    notes.focus();
    wheel(down);
    expect(tab.slidesPage).toBe(2);
    expect(globalThis.document.activeElement).toBe(notes);
    notes.blur();
    wheel(down);
    expect(tab.slidesPage).toBe(3);
  });

  it("edits text, compares the original, and keeps local changes when PowerPoint updates the file", async () => {
    await render();
    const find = (key: string) =>
      [...host.querySelectorAll("button")].find((el) => el.textContent === "slides." + key)!;
    const title = host.querySelector<HTMLButtonElement>('[data-edit-shape][aria-label*="这周的进展"]')!;
    act(() => title.click());
    const field = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="slides.content"]')!;
    expect(field.value).toContain("这周的进展");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "已修改的研究进展");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(tab.slideEditor?.dirty).toBe(true);
    expect(text()).toContain("已修改的研究进展");
    act(() => find("compare").click());
    expect(text()).toContain("slides.original");
    expect(text()).toContain("这周的进展");
    act(() => find("back").click());
    act(() => find("preview").click());
    expect(host.querySelector("[data-edit-shape]")).toBeNull();
    act(() => find("back").click());
    mocks.stat.mockResolvedValue({ mtime: new Date(3000) });
    act(() => void window.dispatchEvent(new Event("focus")));
    await settle();
    expect(text()).toContain("slides.external");
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(find("reload").disabled).toBe(true);
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="slides.undo"]')!.click());
    expect(tab.slideEditor?.dirty).toBe(false);
    expect(text()).not.toContain("已修改的研究进展");
  });

  it("reorders slides and nudges an editable shape independently of slide navigation", async () => {
    await render();
    const part = tab.slideEditor!.slides[0].part;
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="slides.down"]')!.click());
    expect(tab.slideEditor!.slides[1].part).toBe(part);
    const title = host.querySelector<HTMLButtonElement>('[data-edit-shape][aria-label*="这周的进展"]')!;
    const x = parseFloat(title.style.left);
    act(() => title.click());
    act(() => void title.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(parseFloat(title.style.left)).toBeGreaterThan(x);
    expect(tab.slidesPage).toBe(1);
  });
  it("shows a thumbnail for every slide and the first one large", async () => {
    await render();
    // 封面、目录、一页正文、结尾
    expect(thumbnails()).toHaveLength(4);
    expect(text()).toContain("1 / 4");
    expect(thumbnails()[0].getAttribute("aria-current")).toBe("true");
    // 缩略图里一份、中间大的一份
    expect(text().split("这周的进展").length - 1).toBeGreaterThanOrEqual(2);
    expect(text()).toContain("slides.hint");
  });

  it("moves with the keyboard and by clicking, showing that slide's notes", async () => {
    await render();
    expect(text()).not.toContain("这一页讲三分钟。");
    const view = host.querySelector<HTMLElement>("[tabindex]")!;
    act(() => void view.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    act(() => void view.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true })));
    expect(text()).toContain("3 / 4");
    expect(text()).toContain("这一页讲三分钟。");
    expect(tab.slidesPage).toBe(2);
    act(() => thumbnails()[3].click());
    expect(text()).toContain("4 / 4");
    act(() => void view.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
    expect(tab.slidesPage).toBe(3);
    act(() => void view.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })));
    expect(text()).toContain("1 / 4");
  });

  it("comes back to the slide it was on", async () => {
    tab.slidesPage = 2;
    await render();
    expect(text()).toContain("3 / 4");
  });

  it("reads the file again when it changed while the window was away", async () => {
    await render();
    expect(mocks.read).toHaveBeenCalledTimes(1);
    act(() => void window.dispatchEvent(new Event("focus")));
    await settle();
    expect(mocks.read).toHaveBeenCalledTimes(1);
    mocks.stat.mockResolvedValue({ mtime: new Date(2000) });
    act(() => void window.dispatchEvent(new Event("focus")));
    await settle();
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(thumbnails()).toHaveLength(4);
  });

  it("says so when the file cannot be read, and still offers the system app", async () => {
    mocks.read.mockResolvedValue(new TextEncoder().encode("不是 pptx"));
    await render();
    expect(text()).toContain("slidesUnreadable");
    const button = [...host.querySelectorAll("button")].find((item) => item.textContent?.includes("openSystem"))!;
    act(() => button.click());
    expect(mocks.open).toHaveBeenCalledWith(tab.path);
  });
});
