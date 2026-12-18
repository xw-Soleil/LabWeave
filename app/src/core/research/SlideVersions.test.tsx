// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveSlideVersion, SlideVersions } from "./SlideVersions";

const disk = vi.hoisted(() => ({
  root: "/Research",
  names: [] as string[],
  readDir: vi.fn(),
  lstat: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  open: vi.fn(),
  readDeck: vi.fn(),
  changed: vi.fn(),
  error: vi.fn(),
  translate: (key: string) => key,
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  readDir: disk.readDir,
  lstat: disk.lstat,
  readFile: disk.readFile,
  writeFile: disk.writeFile,
  exists: async () => false,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: disk.open }));
vi.mock("./SlideDeck", () => ({ readSlideDeck: disk.readDeck }));
vi.mock("./ResearchFolder", () => ({
  ResearchFolder: {
    getRoot: () => disk.root,
    ensureRootRegistered: async () => {},
    isInside: (path: string) => path.toLowerCase().startsWith(disk.root.toLowerCase() + "/"),
  },
  RESEARCH_FILES_CHANGED_EVENT: "research:files-changed",
  notifyResearchFilesChanged: disk.changed,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: disk.translate }) }));
vi.mock("i18next", () => ({ default: { t: disk.translate } }));
vi.mock("sonner", () => ({ toast: { error: disk.error } }));
vi.mock("@/core/service/feedbackService/SoundService", () => ({
  SoundService: { play: new Proxy({}, { get: () => () => {} }) },
}));

const original = "/Research/会议/汇报.pptx";
const bytes = new Uint8Array([80, 75, 45, 34]);
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  disk.root = "/Research";
  disk.names = ["汇报.pptx", "汇报-3.pptx", "其他汇报-8.pptx", "汇报-4.md", "~$汇报.pptx"];
  disk.readDir.mockImplementation(async () => disk.names.map((name) => ({ name, isFile: true, isSymlink: false })));
  disk.lstat.mockResolvedValue({ isDirectory: true, isSymlink: false });
  disk.readDeck.mockResolvedValue({});
  disk.open.mockResolvedValue("/外部/老师的批注.pptx");
  disk.readFile.mockResolvedValue(bytes);
});
afterEach(() => vi.unstubAllGlobals());

describe("slide versions", () => {
  it("continues a report from an older version without filling holes or touching existing files", async () => {
    const next = await saveSlideVersion(original, bytes);
    expect(next).toBe("/Research/会议/汇报-4.pptx");
    expect(disk.writeFile).toHaveBeenCalledWith(next, bytes, { createNew: true });
    expect(disk.changed).toHaveBeenCalledOnce();
    disk.names.push("汇报-4.pptx");
    expect(await saveSlideVersion(next, bytes)).toBe("/Research/会议/汇报-5.pptx");
  });

  it("preserves a date in the filename and normalizes Windows paths", async () => {
    disk.root = "C:/Research";
    disk.names = ["Lab-2026-12-17.PPTX"];
    const next = await saveSlideVersion("C:\\Research\\Lab-2026-12-17.PPTX", bytes);
    expect(next.toLowerCase()).toBe("c:/research/lab-2026-12-17-2.pptx");
  });

  it("retries concurrent name collisions and reports other filesystem errors immediately", async () => {
    disk.writeFile.mockRejectedValueOnce(new Error("File exists (os error 17)"));
    expect(await saveSlideVersion(original, bytes)).toBe("/Research/会议/汇报-5.pptx");
    expect(disk.writeFile).toHaveBeenCalledTimes(2);
    disk.writeFile.mockRejectedValueOnce(new Error("disk full"));
    await expect(saveSlideVersion(original, bytes)).rejects.toThrow("disk full");
    expect(disk.writeFile).toHaveBeenCalledTimes(3);
  });

  it("refuses traversal, linked ancestors and a missing source", async () => {
    await expect(saveSlideVersion("/Research/../Other/汇报.pptx", bytes)).rejects.toThrow("outside");
    disk.lstat.mockResolvedValueOnce({ isDirectory: true, isSymlink: true });
    await expect(saveSlideVersion(original, bytes)).rejects.toThrow("outside");
    await expect(saveSlideVersion("/Research/会议/不存在.pptx", bytes)).rejects.toThrow("missing");
    expect(disk.writeFile).not.toHaveBeenCalled();
  });

  it("lists only this series, opens older files and imports an external edit byte for byte", async () => {
    const host = document.createElement("div");
    const view = createRoot(host);
    const onOpen = vi.fn();
    try {
      await act(async () => view.render(<SlideVersions path={original} onOpen={onOpen} />));
      expect(host.textContent).not.toContain("其他汇报");
      expect(host.querySelector('[aria-current="true"]')?.textContent).toContain("汇报.pptx");
      await act(async () => host.querySelector<HTMLButtonElement>('[title="汇报-3.pptx"]')!.click());
      expect(onOpen).toHaveBeenCalledWith("/Research/会议/汇报-3.pptx");
      const importButton = [...host.querySelectorAll("button")].find((item) => item.textContent === "import")!;
      disk.open.mockResolvedValueOnce(null);
      await act(async () => importButton.click());
      expect(disk.writeFile).not.toHaveBeenCalled();
      disk.readDeck.mockRejectedValueOnce(new Error("corrupt"));
      await act(async () => importButton.click());
      expect(disk.error).toHaveBeenCalledOnce();
      expect(disk.writeFile).not.toHaveBeenCalled();
      await act(async () => importButton.click());
      expect(disk.readFile).toHaveBeenCalledWith("/外部/老师的批注.pptx");
      expect(disk.writeFile).toHaveBeenCalledWith("/Research/会议/汇报-4.pptx", bytes, { createNew: true });
      expect(onOpen).toHaveBeenLastCalledWith("/Research/会议/汇报-4.pptx");
    } finally {
      act(() => view.unmount());
    }
  });
});
