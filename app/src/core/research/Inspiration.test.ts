import { describe, expect, it } from "vitest";
import {
  addInspiration,
  clearInspirationPlaced,
  flushInspirationWrites,
  inspirationPath,
  loadInspirations,
  markInspirationPlaced,
  parseInspirations,
  removeInspiration,
  serializeInspirations,
  updateInspiration,
  type InspirationFiles,
} from "./Inspiration";

const root = "/research/课题";
const file = `${root}/.workbench/灵感库.json`;

/** 假的磁盘：路径 → 内容 */
function memoryFiles(initial: Record<string, string> = {}) {
  const disk = new Map(Object.entries(initial));
  const writes: string[] = [];
  const io: InspirationFiles = {
    read: async (path) => disk.get(path),
    write: async (path, text) => {
      writes.push(path);
      disk.set(path, text);
    },
  };
  return { disk, io, writes };
}

describe("inspiration library file", () => {
  it("lives in the project's hidden folder, with forward slashes on Windows too", () => {
    expect(inspirationPath(root)).toBe(file);
    expect(inspirationPath("C:\\研究\\课题\\")).toBe("C:/研究/课题/.workbench/灵感库.json");
  });

  it("reads a missing or empty file as an empty library", async () => {
    const { io } = memoryFiles();
    expect(await loadInspirations(root, io)).toEqual([]);
    expect(parseInspirations("  \n")).toEqual([]);
    expect(await loadInspirations("", io)).toEqual([]);
  });

  it("refuses a file it did not write instead of treating it as empty", async () => {
    expect(() => parseInspirations("{ not json")).toThrow("inspiration.corrupt");
    expect(() => parseInspirations('{"version":2,"items":[]}')).toThrow("inspiration.corrupt");
    expect(() => parseInspirations('{"version":1,"items":[{"id":"a","kind":"dream"}]}')).toThrow("inspiration.corrupt");

    const { io, disk, writes } = memoryFiles({ [file]: "{ not json" });
    await expect(addInspiration(root, { kind: "idea", text: "新想法" }, io)).rejects.toThrow("inspiration.corrupt");
    expect(disk.get(file)).toBe("{ not json");
    expect(writes).toEqual([]);
  });

  it("fills in fields an older or hand-edited file leaves out", () => {
    const [item] = parseInspirations(
      JSON.stringify({
        version: 1,
        items: [{ id: "a", kind: "todo", text: "跑实验", createdAt: "t", updatedAt: "t" }],
      }),
    );
    expect(item.done).toBe(false);
    expect(item.placed).toEqual([]);
  });
});

describe("editing the inspiration library", () => {
  it("puts a new card first and trims its text", async () => {
    const { io, disk } = memoryFiles();
    const first = await addInspiration(root, { kind: "idea", text: "  换个损失函数  " }, io);
    const second = await addInspiration(root, { kind: "question", text: "为什么收敛慢？" }, io);

    expect(first.text).toBe("换个损失函数");
    expect(first.placed).toEqual([]);
    const items = await loadInspirations(root, io);
    expect(items.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(items.map((item) => item.kind)).toEqual(["question", "idea"]);
    expect(disk.get(file)).toBe(serializeInspirations(items));
  });

  it("rejects an empty card and a card without a project", async () => {
    const { io, writes } = memoryFiles();
    await expect(addInspiration(root, { kind: "idea", text: "   " }, io)).rejects.toThrow("inspiration.empty");
    await expect(addInspiration("", { kind: "idea", text: "想法" }, io)).rejects.toThrow("inspiration.noProject");
    expect(writes).toEqual([]);
  });

  it("keeps every card when several are added at once", async () => {
    const { io } = memoryFiles();
    await Promise.all(["一", "二", "三", "四"].map((text) => addInspiration(root, { kind: "idea", text }, io)));
    expect((await loadInspirations(root, io)).map((item) => item.text).sort()).toEqual(["一", "三", "二", "四"]);
  });

  it("applies a change on top of what another window wrote meanwhile", async () => {
    const { io, disk } = memoryFiles();
    const mine = await addInspiration(root, { kind: "idea", text: "我的" }, io);
    const theirs = { ...mine, id: "theirs", text: "别处加的" };
    disk.set(file, serializeInspirations([theirs, mine]));

    await updateInspiration(root, mine.id, { text: "我的（改过）" }, io);

    expect((await loadInspirations(root, io)).map((item) => item.text)).toEqual(["别处加的", "我的（改过）"]);
  });

  it("edits text, kind and the todo tick", async () => {
    const { io } = memoryFiles();
    const item = await addInspiration(root, { kind: "todo", text: "跑基线" }, io);

    const ticked = await updateInspiration(root, item.id, { done: true }, io);
    expect(ticked.done).toBe(true);
    expect(ticked.text).toBe("跑基线");

    const renamed = await updateInspiration(root, item.id, { text: " 跑两个基线 " }, io);
    expect(renamed.text).toBe("跑两个基线");
    expect(renamed.done).toBe(true);

    // 不是待办就没有勾选一说
    const asIdea = await updateInspiration(root, item.id, { kind: "idea" }, io);
    expect(asIdea.kind).toBe("idea");
    expect(asIdea.done).toBe(false);

    await expect(updateInspiration(root, item.id, { text: "  " }, io)).rejects.toThrow("inspiration.empty");
    await expect(updateInspiration(root, "gone", { text: "x" }, io)).rejects.toThrow("inspiration.missing");
  });

  it("removes a card, and removing one that is already gone is not an error", async () => {
    const { io } = memoryFiles();
    const keep = await addInspiration(root, { kind: "idea", text: "留着" }, io);
    const drop = await addInspiration(root, { kind: "idea", text: "不要了" }, io);

    await removeInspiration(root, drop.id, io);
    await removeInspiration(root, drop.id, io);

    expect((await loadInspirations(root, io)).map((item) => item.id)).toEqual([keep.id]);
  });

  it("records where a card was sent and keeps the card", async () => {
    const { io } = memoryFiles();
    const item = await addInspiration(root, { kind: "idea", text: "对比实验" }, io);

    await markInspirationPlaced(root, item.id, { board: "主线", path: "主线.prg", nodeId: "n1" }, io);
    const placed = await markInspirationPlaced(root, item.id, { board: "草稿", path: "", nodeId: "n2" }, io);

    expect(placed.placed.map((entry) => [entry.board, entry.path, entry.nodeId])).toEqual([
      ["主线", "主线.prg", "n1"],
      ["草稿", "", "n2"],
    ]);
    expect(placed.placed.every((entry) => !Number.isNaN(Date.parse(entry.at)))).toBe(true);
    expect((await loadInspirations(root, io))[0].text).toBe("对比实验");

    expect((await clearInspirationPlaced(root, item.id, io)).placed).toEqual([]);
  });

  it("keeps working after a failed write and finishes pending writes on flush", async () => {
    const { io, disk } = memoryFiles();
    let fail = true;
    const flaky: InspirationFiles = {
      read: io.read,
      write: async (path, text) => {
        if (fail) throw new Error("disk full");
        await io.write(path, text);
      },
    };
    await expect(addInspiration(root, { kind: "idea", text: "没写成" }, flaky)).rejects.toThrow("disk full");
    expect(disk.has(file)).toBe(false);

    fail = false;
    void addInspiration(root, { kind: "idea", text: "写成了" }, flaky);
    await flushInspirationWrites();
    expect((await loadInspirations(root, io)).map((item) => item.text)).toEqual(["写成了"]);
  });
});
