import { describe, expect, it, vi } from "vitest";
import { rankAssets, recommendedAssets, requestedAssets } from "./ReportAssets";
import { buildAiSidecar, type ResearchSidecar } from "./AiSidecarBuilder";
import { diffItems, sidecarItems } from "./ProjectRecord";
import type { ReviewItem } from "./StageReview";

const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
const sidecar = {
  cards: ids.map((id) => ({ id, title: id })),
  sections: [],
  edges: [{ from: "b", to: "g" }],
} as unknown as ResearchSidecar;
const cards = ids
  .slice(0, 7)
  .map((id) => ({ id, kind: "card", title: id, mark: id === "f" ? "progress" : undefined })) as ReviewItem[];
const attachment = (value: string) => ({ blob: new Blob([value]), rotation: 0 as const });
const images = () => new Map(ids.map((id) => [id, attachment(id === "a" ? "b" : id)]));
describe("report image selection", () => {
  it("counts a relabeled image as a change and passes the new title to selection, ignoring its corner", async () => {
    const board = (imageLabel: string, imageLabelCorner = "topLeft") =>
      buildAiSidecar({
        workspaceFile: "实验.prg",
        serializedStage: [{ _: "ImageNode", uuid: "a", imageLabel, imageLabelCorner }],
      }).json;
    const current = board("精度对比");
    expect(diffItems(sidecarItems(board("损失曲线")), sidecarItems(current)).edited).toEqual(["a"]);
    expect(diffItems(sidecarItems(current), sidecarItems(board("精度对比", "bottomRight"))).edited).toEqual([]);
    const ranked = await rankAssets(current, cards, images());
    expect(ranked).toMatchObject([{ id: "a", title: "精度对比", mode: "lead" }]);
  });

  it("prioritizes marked and linked changes, de-duplicates copies and keeps background out", async () => {
    const data = images();
    const read = vi.spyOn(data.get("h")!.blob, "arrayBuffer");
    const ranked = await rankAssets(sidecar, cards, data);
    expect(ranked).toHaveLength(6);
    expect(ranked.filter((i) => i.mode === "lead").map((i) => i.id)).toEqual(["f", "b", "g", "c"]);
    expect(ranked[1].copies).toBe(2);
    expect(read).not.toHaveBeenCalled();
    const gallery = await rankAssets(sidecar, cards, data, new Map(), undefined, true);
    expect(gallery.at(-1)).toMatchObject({ id: "h", background: true, mode: "exclude" });
    const selected = await rankAssets(sidecar, cards, data, new Map([[gallery.at(-1)!.key, "must"]]));
    expect(selected[0]).toMatchObject({ id: "h", mode: "must" });
    expect(selected.slice(1).every((i) => i.mode === "exclude")).toBe(true);
    data.set("h", attachment("replacement"));
    await expect(rankAssets(sidecar, cards, data, new Map([[selected[0].key, "must"]]))).rejects.toThrow(
      "assetUnavailable",
    );
  });
  it("isolates model recommendations from user overrides and unrelated identifiers", async () => {
    const candidates = await rankAssets(sidecar, cards, images());
    expect(recommendedAssets("[3,1]", candidates)).toEqual(new Set(["g", "f"]));
    for (const answer of ["[]", "[123]", "[1,1]", "[0]", '["1"]', "null", "[1,2,3,4,5]"])
      expect(() => recommendedAssets(answer, candidates)).toThrow();
    expect(requestedAssets("看I2、[I3]，I3。SI4 I5x I007 I6_2")).toEqual(new Set(["I2", "I3"]));
  });
  it("stops work before reading images on cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(rankAssets(sidecar, cards, images(), new Map(), controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});
