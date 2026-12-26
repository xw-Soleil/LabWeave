// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, vi, describe, it, expect } from "vitest";
import { ReportAssetPicker } from "./ReportAssetPicker";
import type { StageReviewState, ReviewItem } from "./StageReview";

const mock = vi.hoisted(() => ({ model: vi.fn(), ask: vi.fn(), images: vi.fn(), change: vi.fn(), revoke: vi.fn() }));
vi.mock("@/components/overlay-host", () => ({ OverlayHost: {} }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("./ReportModel", () => ({ getReportModel: mock.model, reportModelLabel: () => "test model" }));
vi.mock("./ReportTask", () => ({ reportErrorText: (e: Error) => e.message }));
vi.mock("./StageReport", () => ({ attachedImages: mock.images }));
vi.mock("./SnapshotBoard", () => ({ contentHash: async (bytes: Uint8Array) => String(bytes.at(-1)) }));
vi.mock("./StageReview", () => ({
  boardSidecar: () => ({
    cards: ["a", "b", "c", "hidden", "background"].map((id) => ({ id, title: id })),
    sections: [],
    edges: [],
  }),
}));
vi.mock("./ResearchReport", () => ({ assertReportAiConfigured: async () => {}, askReportModel: mock.ask }));
const host = document.createElement("div");
const state = { dropped: new Set(["hidden"]) } as unknown as StageReviewState;
const cards = ["a", "b", "c", "hidden"].map((id) => ({ kind: "card", id, title: id }) as ReviewItem);
let view: ReturnType<typeof createRoot>;
const button = (key: string) => [...document.querySelectorAll("button")].find((el) => el.textContent?.startsWith(key))!;
const select = (id: string) => document.querySelector<HTMLSelectElement>("select[aria-label='" + id + "']")!;
const click = async (key: string) => {
  await act(async () => button(key).click());
};
function makeBlob(value: number) {
  const buffer = new Uint8Array(33);
  buffer.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  buffer[19] = 100;
  buffer[23] = 100;
  buffer[32] = value;
  return { size: buffer.length, arrayBuffer: async () => buffer.buffer };
}
beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ width: 100, height: 100, close: vi.fn() })),
  );
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = () => "blob:preview";
      static revokeObjectURL = mock.revoke;
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillText: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((fn) => fn(makeBlob(9) as Blob));
  mock.model.mockReturnValue({ backend: "api", model: "selected" });
  mock.images.mockReturnValue(
    new Map(["a", "b", "c", "background"].map((id, index) => [id, { blob: makeBlob(index), rotation: 0 }])),
  );
  document.body.append(host);
  view = createRoot(host);
  await act(async () =>
    view.render(
      <ReportAssetPicker
        state={state}
        cards={cards}
        disabled={false}
        master
        selection={new Map()}
        onChange={mock.change}
      />,
    ),
  );
});
afterEach(() => {
  act(() => view.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe("report image picker", () => {
  it("never calls AI on open, preserves required images and keeps excluded and background labels out of the model request", async () => {
    await click("title");
    expect(mock.ask).not.toHaveBeenCalled();
    expect(select("background").value).toBe("exclude");
    expect(select("hidden")).toBeNull();
    act(() => {
      select("a").value = "must";
      select("a").dispatchEvent(new Event("change", { bubbles: true }));
    });
    mock.ask.mockResolvedValue("[2]");
    await click("ai");
    expect(mock.ask).toHaveBeenCalledExactlyOnceWith(
      { backend: "api", model: "selected" },
      expect.any(String),
      expect.any(AbortSignal),
      [expect.objectContaining({ id: "I1", width: 480, height: 240 })],
    );
    expect(mock.ask.mock.calls[0][1]).not.toMatch(/"a"|hidden|background/);
    expect(select("a").value).toBe("must");
    expect(select("b").value).toBe("reserve");
    expect(select("c").value).toBe("lead");
    expect(mock.change).not.toHaveBeenCalled();
    await click("apply");
    expect(mock.change).toHaveBeenCalledOnce();
    expect(mock.revoke).toHaveBeenCalledTimes(4);
  });
  it("keeps manual choices available while the model is unavailable", async () => {
    mock.model.mockImplementation(() => {
      throw new Error("offline");
    });
    await click("title");
    expect(button("ai").disabled).toBe(true);
    expect(document.body.textContent).toContain("offline");
    await click("apply");
    expect(mock.change).toHaveBeenCalledOnce();
  });
});
