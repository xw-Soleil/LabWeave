import { describe, expect, it } from "vitest";
import {
  addInspiration,
  clearInspirationPlaced,
  extractTags,
  flushInspirationWrites,
  hasTag,
  inspirationPath,
  inspirationSearchText,
  inspirationStatus,
  loadInspirations,
  markInspirationPlaced,
  moveInspiration,
  normalizeTag,
  parseInspirations,
  removeInspiration,
  serializeInspirations,
  storeImageText,
  syncBoardPlacements,
  updateInspiration,
  type BoardPlacements,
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
  it("keeps OCR from later writes and rejects stale floating edits and undo after placement", async () => {
    const { io } = memoryFiles();
    const image = { path: "capture.png", width: 42, height: 42, alt: "" };
    const initial = await addInspiration(root, { kind: "idea", text: "", images: [image] }, io);
    await storeImageText(root, initial.id, image.path, "可搜索", io);
    const saved = await updateInspiration(
      root,
      initial.id,
      {
        expectedUpdate: initial.updatedAt,
        images: [image],
        followImage: image.path,
        source: { kind: "pdf", ref: "文档.pdf", title: "论文", page: 4 },
      },
      io,
    );
    expect(saved.images[0]).toMatchObject({ ocr: "可搜索", source: { page: 4 } });
    await expect(updateInspiration(root, initial.id, { text: "stale", expectedUpdate: "older" }, io)).rejects.toThrow(
      "inspiration.changed",
    );
    await markInspirationPlaced(root, initial.id, { board: "白板", path: "board.prg", nodeId: "a" }, io);
    await expect(removeInspiration(root, initial.id, io, saved.updatedAt)).rejects.toThrow("inspiration.changed");
    expect(await loadInspirations(root, io)).toHaveLength(1);
  });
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
    expect(() => parseInspirations('{"version":"2","items":[]}')).toThrow("inspiration.corrupt");
    expect(() => parseInspirations('{"version":1,"items":[{"id":"a","kind":"dream"}]}')).toThrow("inspiration.corrupt");
    // 更新版本的程序写的：说清楚是版本问题，同样不覆盖
    expect(() => parseInspirations('{"version":4,"items":[]}')).toThrow("inspiration.newer");

    const { io, disk, writes } = memoryFiles({ [file]: "{ not json" });
    await expect(addInspiration(root, { kind: "idea", text: "新想法" }, io)).rejects.toThrow("inspiration.corrupt");
    expect(disk.get(file)).toBe("{ not json");
    expect(writes).toEqual([]);
  });

  it("reads a version 1 file by filling in the later fields, and writes version 2", async () => {
    const [item] = parseInspirations(
      JSON.stringify({
        version: 1,
        items: [{ id: "a", kind: "todo", text: "跑实验", createdAt: "t", updatedAt: "t" }],
      }),
    );
    expect(item).toEqual({
      id: "a",
      kind: "todo",
      text: "跑实验",
      createdAt: "t",
      updatedAt: "t",
      done: false,
      placed: [],
      tags: [],
      images: [],
      links: [],
      forAi: false,
      author: "user",
    });

    const { io, disk } = memoryFiles({ [file]: JSON.stringify({ version: 1, items: [item] }) });
    await addInspiration(root, { kind: "idea", text: "新的" }, io);
    expect(JSON.parse(disk.get(file)!).version).toBe(2);
  });
});

describe("shared library with the 0.3.6 desktop client", () => {
  const side = `${root}/.workbench/灵感库补充.json`;
  const source = { kind: "pdf" as const, ref: "paper.pdf", title: "Paper", page: 3, box: [1, 2, 3, 4] };
  const image = { path: "a.png", alt: "", width: 90, height: 50, source, ocr: "OCR" };
  const insight = { title: "Title", summary: "Summary", tags: ["test"] };
  async function shared() {
    const files = memoryFiles();
    files.io.compatibility = true;
    const item = await addInspiration(root, { kind: "idea", text: "original", source, images: [image] }, files.io);
    await updateInspiration(root, item.id, { insight }, files.io);
    return { ...files, id: item.id };
  }

  it("keeps version 2 clean while preserving searchable data through edits in the old client", async () => {
    const { disk, io } = await shared();
    expect(JSON.parse(disk.get(file)!).version).toBe(2);
    const [legacy] = parseInspirations(disk.get(file));
    expect(legacy.source?.box).toBeUndefined();
    expect(legacy.insight).toBeUndefined();
    expect(legacy.images[0].source).toBeUndefined();
    expect(legacy.images[0].ocr).toBeUndefined();
    disk.set(file, serializeInspirations([{ ...legacy, text: "old client edited" }]));
    const [merged] = await loadInspirations(root, io);
    expect(merged).toMatchObject({ text: "old client edited", source, images: [image], insight });
    expect(JSON.parse(serializeInspirations([merged])).version).toBe(3);
    expect(disk.get(side)).not.toContain("original");
  });
  it("splits an existing rich version 3 file on the next desktop edit without losing metadata", async () => {
    const { disk, io, id } = await shared();
    disk.set(file, serializeInspirations(await loadInspirations(root, io)));
    disk.delete(side);
    await updateInspiration(root, id, { text: "revised" }, io);
    expect(JSON.parse(disk.get(file)!).version).toBe(2);
    expect((await loadInspirations(root, io))[0]).toMatchObject({ text: "revised", source, images: [image], insight });
  });
  it("waits for a missing main file instead of replacing an existing supplement", async () => {
    const { disk, io, writes } = await shared();
    disk.delete(file);
    writes.length = 0;
    await expect(addInspiration(root, { kind: "idea", text: "new" }, io)).rejects.toThrow("inspiration.changed");
    expect(writes).toEqual([]);
  });
  it("never applies a box to a different page or OCR to a replaced image or recycled card", async () => {
    const { disk, io } = await shared();
    const [legacy] = parseInspirations(disk.get(file));
    legacy.images[0].path = "replace.png";
    legacy.source!.page = 4;
    disk.set(file, serializeInspirations([legacy]));
    const [merged] = await loadInspirations(root, io);
    expect(merged.images[0].ocr).toBeUndefined();
    expect(merged.images[0].source).toBeUndefined();
    expect(merged.source?.box).toBeUndefined();
    disk.set(file, serializeInspirations([{ ...legacy, createdAt: "new" }]));
    expect((await loadInspirations(root, io))[0].insight).toBeUndefined();
  });
  it.each([
    ["{", "inspiration.supplement"],
    ['{"version":2,"items":[]}', "inspiration.newer"],
  ])("rejects unsafe supplements %s", async (invalid, code) => {
    const { disk, io, writes, id } = await shared();
    disk.set(side, invalid);
    writes.length = 0;
    await expect(updateInspiration(root, id, { text: "new" }, io)).rejects.toThrow(code);
    expect(writes).toEqual([]);
    expect(disk.get(side)).toBe(invalid);
  });
  it.each(["write", "race"])("preserves prior supplemental data after a main file %s failure", async (mode) => {
    const { disk, io, id } = await shared();
    const before = disk.get(side);
    const write = io.write;
    io.write = async (path, text, check) => {
      if (path === file) {
        if (mode === "write") throw new Error("write failed");
        disk.set(file, disk.get(file)!.replace("original", "changed elsewhere"));
      }
      await check?.();
      await write(path, text);
    };
    await expect(updateInspiration(root, id, { text: "new", insight: null }, io)).rejects.toThrow(
      mode === "write" ? "write failed" : "inspiration.changed",
    );
    expect(disk.get(side)).toEqual(before);
    expect((await loadInspirations(root, io))[0]).toMatchObject({
      text: mode === "race" ? "changed elsewhere" : "original",
      insight,
    });
  });
});

describe("tags written in the text", () => {
  it("takes a trailing run of #tags out of the text, and only the # from tags inside a sentence", () => {
    expect(extractTags("这个热图画法可以拿来画 Fig.5 #可视化 #方法/注意力")).toEqual({
      text: "这个热图画法可以拿来画 Fig.5",
      tags: ["可视化", "方法/注意力"],
    });
    expect(extractTags("看看 #RoPE 的外推，#待验证")).toEqual({ text: "看看 RoPE 的外推，", tags: ["RoPE", "待验证"] });
    expect(extractTags("很好#可视化")).toEqual({ text: "很好", tags: ["可视化"] });
  });

  it("leaves alone what only looks like a tag: issue numbers, C#, anchors in links", () => {
    for (const text of ["修 #123", "用 C# 写", "见 https://example.com/page#part"]) {
      expect(extractTags(text)).toEqual({ text, tags: [] });
    }
  });

  it("cleans tags up: no leading #, no empty levels, at most 40 characters, no duplicates", () => {
    expect(normalizeTag(" ##方法//位置编码/ ")).toBe("方法/位置编码");
    expect(normalizeTag("a".repeat(50))).toHaveLength(40);
    expect(extractTags("x #方法 #方法").tags).toEqual(["方法"]);
  });
});

describe("editing the inspiration library", () => {
  it("merges delayed OCR without undoing edits or reviving removed pictures", async () => {
    const { io, writes } = memoryFiles();
    const image = { path: "a.png", width: 120, height: 50, alt: "" };
    const item = await addInspiration(root, { kind: "idea", text: "before", images: [image] }, io);
    await updateInspiration(root, item.id, { text: "after" }, io);
    await storeImageText(root, item.id, image.path, "PANDA", io);
    const [saved] = await loadInspirations(root, io);
    expect(saved.text).toBe("after");
    expect(saved.images[0].ocr).toBe("PANDA");
    await updateInspiration(root, item.id, { images: [] }, io);
    const count = writes.length;
    await storeImageText(root, item.id, image.path, "late", io);
    expect(writes).toHaveLength(count);
    expect((await loadInspirations(root, io))[0].images).toHaveLength(0);
  });
  it("retains independent figure positions, OCR and suggestions across edits without rewriting the user's words", async () => {
    const { disk, io } = memoryFiles();
    const image = { path: "a.png", width: 800, height: 520, alt: "" };
    const pdf = { kind: "pdf" as const, title: "PANDA", ref: "p.pdf", page: 4, box: [0, 3, 11, 15] };
    const video = {
      kind: "video" as const,
      title: "ColorOS",
      ref: "https://www.bilibili.com/video/BV1DJd7YEEdj/?p=2",
      time: 115,
    };
    const item = await addInspiration(
      root,
      {
        text: "为什么？",
        kind: "idea",
        source: pdf,
        images: [
          { ...image, source: pdf, ocr: "IFOS" },
          { ...image, path: "b.png", source: video },
        ],
      },
      io,
    );
    const insight = { title: "重访", summary: "图 1 和图 2", tags: ["对照"] };
    await updateInspiration(root, item.id, { insight, source: null }, io);
    const [saved] = await loadInspirations(root, io);
    expect(JSON.parse(disk.get(file)!).version).toBe(3);
    expect(saved.images.map((entry) => entry.source)).toEqual([pdf, video]);
    expect(saved.text).toBe("为什么？");
    for (const term of ["ifos", "panda", "coloros", "重访", "对照"])
      expect(inspirationSearchText(saved)).toContain(term);
    expect((await updateInspiration(root, item.id, { insight: null }, io)).insight).toBeUndefined();
    const before = disk.get(file);
    await expect(
      updateInspiration(
        root,
        item.id,
        {
          images: [{ ...image, source: { ...video, ref: "file:///bad" } }],
        },
        io,
      ),
    ).rejects.toThrow("inspiration.badLink");
    expect(disk.get(file)).toBe(before);
  });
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
    // 只有标签也算空的
    await expect(addInspiration(root, { kind: "idea", text: "#方法" }, io)).rejects.toThrow("inspiration.empty");
    await expect(addInspiration("", { kind: "idea", text: "想法" }, io)).rejects.toThrow("inspiration.noProject");
    expect(writes).toEqual([]);
  });

  it("does not write a change that the file could not be read back with", async () => {
    const { io, writes } = memoryFiles();
    // 30 个数学斜体字母：按字算没超 40，按 UTF-16 算是 60，读回来时会被判成坏文件
    const tag = "𝑅".repeat(30);
    await expect(addInspiration(root, { kind: "idea", text: "位置编码", tags: [tag] }, io)).rejects.toThrow(
      "inspiration.invalid",
    );
    expect(writes).toEqual([]);
  });

  it("keeps tags, images, a source and links with the card", async () => {
    const { io } = memoryFiles();
    const image = { path: ".workbench/灵感库附件/ab.png", width: 640, height: 360, alt: "" };
    const item = await addInspiration(
      root,
      {
        kind: "idea",
        text: "热图画法 #可视化",
        tags: ["方法/注意力", "可视化"],
        images: [image, image],
        source: { kind: "video", ref: "https://www.bilibili.com/video/BV1xx411c7mD?t=754", title: "", time: 754 },
        links: [
          { url: "https://zhihu.com/question/1", title: " 知乎 " },
          { url: "https://zhihu.com/question/1", title: "" },
          { url: "file:///etc/passwd", title: "" },
        ],
      },
      io,
    );
    expect(item.text).toBe("热图画法");
    expect(item.tags).toEqual(["方法/注意力", "可视化"]);
    expect(item.images).toEqual([image]);
    expect(item.source).toEqual({
      kind: "video",
      ref: "https://www.bilibili.com/video/BV1xx411c7mD?t=754",
      title: "",
      time: 754,
    });
    // 同一个网址只留一个；不是 http / https 的不收
    expect(item.links).toEqual([{ url: "https://zhihu.com/question/1", title: "知乎" }]);

    // 只有一张图、一个链接，没写字，也能记
    const picture = await addInspiration(root, { kind: "idea", text: "", images: [image] }, io);
    expect(picture.text).toBe("");
  });

  it("refuses a web source that is not a web address, and too many images or links", async () => {
    const { io, writes } = memoryFiles();
    await expect(
      addInspiration(
        root,
        { kind: "idea", text: "x", source: { kind: "web", ref: "javascript:alert(1)", title: "" } },
        io,
      ),
    ).rejects.toThrow("inspiration.badLink");
    const images = Array.from({ length: 10 }, (_, index) => ({ path: `${index}.png`, width: 1, height: 1, alt: "" }));
    await expect(addInspiration(root, { kind: "idea", text: "x", images }, io)).rejects.toThrow(
      "inspiration.tooManyImages",
    );
    const links = Array.from({ length: 11 }, (_, index) => ({ url: `https://example.com/${index}`, title: "" }));
    await expect(addInspiration(root, { kind: "idea", text: "x", links }, io)).rejects.toThrow(
      "inspiration.tooManyLinks",
    );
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

  it("adds #tags typed into edited text, changes the source, and archives", async () => {
    const { io } = memoryFiles();
    const item = await addInspiration(
      root,
      {
        kind: "idea",
        text: "相对位置编码",
        source: { kind: "pdf", ref: "论文/shaw.pdf", title: "Shaw 2018", page: 3 },
      },
      io,
    );

    const tagged = await updateInspiration(root, item.id, { text: "相对位置编码还掉点吗 #待验证" }, io);
    expect(tagged.text).toBe("相对位置编码还掉点吗");
    expect(tagged.tags).toEqual(["待验证"]);

    const sourceless = await updateInspiration(root, item.id, { source: null, tags: ["方法"] }, io);
    expect(sourceless.source).toBeUndefined();
    expect(sourceless.tags).toEqual(["方法"]);

    const archived = await updateInspiration(root, item.id, { archived: true }, io);
    expect(inspirationStatus(archived)).toBe("archived");
    // 再归档一次不改归档时间
    expect((await updateInspiration(root, item.id, { archived: true }, io)).archivedAt).toBe(archived.archivedAt);
    expect(inspirationStatus(await updateInspiration(root, item.id, { archived: false }, io))).toBe("open");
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

  describe("keeping 'on a board' in step with an open board", () => {
    const board = (
      cards: [string, string][],
      present: string[],
      options: { board?: string; path?: string; seen?: string[] } = {},
    ): BoardPlacements => ({
      board: options.board ?? "主线",
      path: options.path ?? "实验/主线.prg",
      cards: cards.map(([inspirationId, nodeId]) => ({ inspirationId, nodeId })),
      has: (nodeId) => present.includes(nodeId),
      had: (nodeId) => (options.seen ?? []).includes(nodeId),
    });
    const where = (items: { placed: { board: string; path: string; nodeId: string }[] }[]) =>
      items.map((item) => item.placed.map((entry) => `${entry.board}|${entry.path}|${entry.nodeId}`));

    it("records a card on the board, drops it when the card is deleted, and brings it back on undo", async () => {
      const { io, writes } = memoryFiles();
      const item = await addInspiration(root, { kind: "idea", text: "对比实验" }, io);
      writes.length = 0;

      const placed = await syncBoardPlacements(root, board([[item.id, "n1"]], ["n1"]), io);
      expect(where(placed)).toEqual([["主线|实验/主线.prg|n1"]]);
      // 再对一遍没有变化：不写文件
      await syncBoardPlacements(root, board([[item.id, "n1"]], ["n1"]), io);
      expect(writes).toHaveLength(1);

      // 白板上删了
      expect(where(await syncBoardPlacements(root, board([], []), io))).toEqual([[]]);
      // 撤销删除
      expect(where(await syncBoardPlacements(root, board([[item.id, "n1"]], ["n1"]), io))).toEqual([
        ["主线|实验/主线.prg|n1"],
      ]);
      expect(writes).toHaveLength(3);
    });

    it("leaves other boards' records alone, and keeps a text node sent by an older version", async () => {
      const { io } = memoryFiles();
      const item = await addInspiration(root, { kind: "idea", text: "对比实验" }, io);
      await markInspirationPlaced(root, item.id, { board: "旁支", path: "实验/旁支.prg", nodeId: "n9" }, io);
      await markInspirationPlaced(root, item.id, { board: "主线", path: "实验/主线.prg", nodeId: "text-node" }, io);
      await markInspirationPlaced(root, item.id, { board: "未命名 1", path: "", nodeId: "draft-node" }, io);

      const synced = await syncBoardPlacements(root, board([], ["text-node"]), io);
      expect(where(synced)).toEqual([
        ["旁支|实验/旁支.prg|n9", "主线|实验/主线.prg|text-node", "未命名 1||draft-node"],
      ]);

      // 早先的文字节点删了，也算不在白板上了
      expect(where(await syncBoardPlacements(root, board([], []), io))).toEqual([
        ["旁支|实验/旁支.prg|n9", "未命名 1||draft-node"],
      ]);
    });

    it("tells a draft's records apart by the nodes it has shown, and moves them along when the draft is saved", async () => {
      const { io } = memoryFiles();
      const item = await addInspiration(root, { kind: "idea", text: "对比实验" }, io);
      const draft = { board: "未命名 2", path: "" };
      await syncBoardPlacements(root, board([[item.id, "d1"]], ["d1"], draft), io);
      await markInspirationPlaced(root, item.id, { board: "未命名 1", path: "", nodeId: "other-draft" }, io);

      // 另一块草稿的记录不是这块的，不动；这块上删掉的（以前见过）去掉
      expect(where(await syncBoardPlacements(root, board([], [], { ...draft, seen: ["d1"] }), io))).toEqual([
        ["未命名 1||other-draft"],
      ]);

      // 撤销回来，再存成文件：记录跟着换成文件的名字和路径
      await syncBoardPlacements(root, board([[item.id, "d1"]], ["d1"], { ...draft, seen: ["d1"] }), io);
      expect(
        where(
          await syncBoardPlacements(
            root,
            board([[item.id, "d1"]], ["d1"], { board: "实验记录", path: "实验记录.prg" }),
            io,
          ),
        ),
      ).toEqual([["未命名 1||other-draft", "实验记录|实验记录.prg|d1"]]);
    });

    it("records a pasted copy as one more placement, and ignores cards whose inspiration is gone", async () => {
      const { io } = memoryFiles();
      const item = await addInspiration(root, { kind: "idea", text: "对比实验" }, io);
      const synced = await syncBoardPlacements(
        root,
        board(
          [
            [item.id, "n1"],
            [item.id, "n2"],
            ["deleted-card", "n3"],
          ],
          ["n1", "n2", "n3"],
        ),
        io,
      );
      expect(where(synced)).toEqual([["主线|实验/主线.prg|n1", "主线|实验/主线.prg|n2"]]);
    });
  });

  it("moves a card before or after another, keeping new cards first", async () => {
    const { io } = memoryFiles();
    const a = await addInspiration(root, { kind: "idea", text: "A" }, io);
    const b = await addInspiration(root, { kind: "idea", text: "B" }, io);
    const c = await addInspiration(root, { kind: "idea", text: "C" }, io);
    const texts = async () => (await loadInspirations(root, io)).map((item) => item.text);
    expect(await texts()).toEqual(["C", "B", "A"]);

    await moveInspiration(root, c.id, a.id, "after", io);
    expect(await texts()).toEqual(["B", "A", "C"]);
    await moveInspiration(root, c.id, b.id, "before", io);
    expect(await texts()).toEqual(["C", "B", "A"]);
    await addInspiration(root, { kind: "idea", text: "D" }, io);
    expect(await texts()).toEqual(["D", "C", "B", "A"]);

    await removeInspiration(root, b.id, io);
    await expect(moveInspiration(root, a.id, b.id, "before", io)).rejects.toThrow("inspiration.missing");
    expect(await texts()).toEqual(["D", "C", "A"]);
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

describe("sorting cards into inbox, on a board and archived", () => {
  const base = parseInspirations(
    JSON.stringify({
      version: 2,
      items: [
        { id: "a", kind: "todo", text: "跑基线", createdAt: "2026-12-01T10:00:00", updatedAt: "2026-12-01T10:00:00" },
      ],
    }),
  )[0];
  const now = new Date("2026-12-06T09:00:00");

  it("archives a ticked to-do once the day it was ticked is over", () => {
    expect(inspirationStatus(base, now)).toBe("open");
    expect(inspirationStatus({ ...base, done: true, updatedAt: "2026-12-06T08:00:00" }, now)).toBe("open");
    expect(inspirationStatus({ ...base, done: true, updatedAt: "2026-12-05T20:00:00" }, now)).toBe("archived");
  });

  it("puts archived before placed", () => {
    const placed = { ...base, placed: [{ board: "主线", path: "主线.prg", nodeId: "n", at: "t" }] };
    expect(inspirationStatus(placed, now)).toBe("placed");
    expect(inspirationStatus({ ...placed, archivedAt: "t" }, now)).toBe("archived");
  });

  it("matches a parent tag to its children, and searches quotes, sources and links too", () => {
    const item = {
      ...base,
      tags: ["方法/位置编码"],
      source: {
        kind: "web" as const,
        ref: "https://zhihu.com/question/1",
        title: "RoPE 外推",
        quote: "困惑度直接飙上去",
      },
      links: [{ url: "https://arxiv.org/abs/2104.09864", title: "" }],
    };
    expect(hasTag(item, "方法")).toBe(true);
    expect(hasTag(item, "方法/位置编码")).toBe(true);
    expect(hasTag(item, "方法/位置")).toBe(false);
    const text = inspirationSearchText(item);
    for (const needle of ["飙上去", "rope 外推", "zhihu.com", "2104.09864", "位置编码"]) expect(text).toContain(needle);
  });
});
