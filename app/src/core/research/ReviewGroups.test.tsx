// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResearchSidecar, ResearchSidecarCard } from "./AiSidecarBuilder";
import { followReportLink } from "./ReportLinks";
import { ReviewGroups } from "./ReviewGroups";
import { setReviewDropped, type ReviewItem } from "./StageReview";

vi.mock("./StageReview", () => ({ setReviewDropped: vi.fn() }));
vi.mock("./ReportLinks", () => ({ followReportLink: vi.fn() }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { title?: string }) => (values?.title ? key + " " + values.title : key),
  }),
}));

const node = (id: string, x: number, sectionId?: string): ResearchSidecarCard => ({
  id,
  type: "TextNode",
  title: id,
  text: "",
  notes: "",
  rect: { x, y: 20, w: 48, h: 24 },
  color: null,
  sectionId,
});
const board: ResearchSidecar = {
  schema: "research-workbench.sidecar/1",
  workspace: { file: "study.prg", id: "", savedAt: "", prgVersion: "" },
  cards: [node("a", -80, "G"), node("b", 50, "G"), node("context", 100, "G"), node("c", 300)],
  sections: [
    {
      id: "G",
      title: "对比实验",
      children: ["a", "b", "context"],
      rect: { x: -90, y: 0, w: 250, h: 70 },
      notes: "",
      color: null,
    },
  ],
  edges: [
    { id: "line", type: "LineEdge", from: "a", to: "b", label: "" },
    { id: "outside", type: "LineEdge", from: "a", to: "c", label: "" },
  ],
  hyperedges: [],
  tags: [],
};
const cards: ReviewItem[] = [
  {
    id: "a",
    kind: "card",
    title: "模型收敛",
    mark: "progress",
    link: "rwb://open?project=test&path=study.prg&target=a",
  },
  {
    id: "b",
    kind: "card",
    title: "误差偏高",
    mark: "problem",
    link: "rwb://open?project=test&path=study.prg&target=b",
  },
  { id: "G", kind: "card", title: "分组改名", change: "edited" },
  { id: "c", kind: "card", title: "增大样本", mark: "idea", link: "rwb://open?project=test&path=study.prg&target=c" },
];
const records: ReviewItem[] = [
  { id: "note", kind: "record", title: "扫描数据", record: { kind: "task", done: false, tags: [], links: [] } },
];

let root: Root;
let host: HTMLDivElement;
const button = (name: string) =>
  host.querySelector<HTMLButtonElement>(`[aria-label="stageReview.reviewGroups.${name}"]`)!;
const render = async (dropped: string[], map?: ResearchSidecar) => {
  await act(async () =>
    root.render(
      <ReviewGroups
        board={map}
        cards={cards}
        records={records}
        dropped={new Set(dropped)}
        row={(item) => <li key={item.id}>{item.title}</li>}
      />,
    ),
  );
};
describe("ReviewGroups", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });
  it("draws in-group connections and unchanged context, and locates the section rather than a child", async () => {
    await render([], board);
    const preview = button("locate 对比实验");
    expect(preview.querySelectorAll("rect")).toHaveLength(3);
    const lines = preview.querySelectorAll("line");
    expect(lines).toHaveLength(1);
    expect(Number(lines[0].getAttribute("x1"))).toBeLessThan(Number(lines[0].getAttribute("x2")));
    await act(async () => preview.click());
    expect(followReportLink).toHaveBeenCalledWith("rwb://open?project=test&path=study.prg&target=G");
    await act(async () => button("details 对比实验").click());
    expect([...host.querySelectorAll("li")].map((row) => row.textContent)).toEqual([
      "模型收敛",
      "误差偏高",
      "分组改名",
    ]);
  });
  it("toggles a mixed group without changing unrelated cards or records", async () => {
    await render(["a", "c", "note"], board);
    expect(button("include 对比实验").getAttribute("aria-checked")).toBe("mixed");
    await act(async () => button("include 对比实验").click());
    expect(setReviewDropped).toHaveBeenLastCalledWith(new Set(["c", "note"]));
    await render(["c", "note"], board);
    await act(async () => button("include 对比实验").click());
    expect(setReviewDropped).toHaveBeenLastCalledWith(new Set(["a", "b", "G", "c", "note"]));
  });
  it("highlights included marks and tasks only, with a collapsible list even without geometry", async () => {
    await render(["b", "G"]);
    expect(host.textContent).toContain("模型收敛");
    expect(host.textContent).toContain("增大样本");
    expect(host.textContent).not.toContain("误差偏高");
    expect(host.textContent).toContain("扫描数据");
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')!.click());
    expect(host.textContent).not.toContain("扫描数据");
    await act(async () => button("details stageReview.reviewGroups.ungrouped").click());
    expect(host.querySelectorAll("li")).toHaveLength(4);
  });
});
