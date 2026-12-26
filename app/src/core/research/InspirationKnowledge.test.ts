import { describe, expect, it } from "vitest";
import { type Inspiration, type InspirationSource } from "./Inspiration";
import {
  collectionOrder,
  findIdeas,
  ideaCollections,
  ideaEvidence,
  parseAnswers,
  parseInsight,
  questionPrompt,
  relatedIdeas,
  sourceKey,
} from "./InspirationKnowledge";

function idea(id: string, patch: Partial<Inspiration> = {}): Inspiration {
  return {
    id,
    text: "",
    kind: "idea",
    tags: [],
    links: [],
    images: [],
    placed: [],
    createdAt: "",
    updatedAt: "",
    done: false,
    author: "user",
    forAi: false,
    ...patch,
  };
}

const video = (time?: number, part = 1): InspirationSource => ({
  kind: "video",
  title: "ColorOS",
  ref: `https://www.bilibili.com/video/BV1DJd7YEEdj/?p=${part}&t=${time ?? ""}&vd_source=private`,
  time,
});

describe("idea collections", () => {
  it("uses the video title even when the first image only has a URL", () => {
    const items = [
      idea("first", { source: { ...video(35, 5), title: "" } }),
      idea("second", { source: video(115, 5) }),
    ];
    expect(ideaCollections(items).get(sourceKey(video(35, 5)))?.label).toBe("ColorOS · P5");
  });

  it("orders clips by timestamp, keeps the manual order intact, and separates different parts", () => {
    const group = sourceKey(video(12));
    const items = [
      idea("no-time", { source: video() }),
      idea("second", { source: video(115) }),
      idea("other-part", { source: video(12, 2) }),
      idea("first", { images: [{ path: "x", width: 1, height: 1, source: video(45), alt: "" }] }),
    ];
    const index = ideaCollections(items);
    expect(index.size).toBe(2);
    expect(collectionOrder(items, index.get(group)!).map(({ id }) => id)).toEqual(["first", "second", "no-time"]);
    expect(items[0].id).toBe("no-time");
    expect(relatedIdeas(items[1], items, index).map(({ id }) => id)).toEqual(["no-time", "first"]);
  });

  it("groups PDF clips by earliest page per entry and merges topic tags from accepted summaries", () => {
    const pdf: InspirationSource = { kind: "pdf", ref: "paper.pdf", title: "Paper", page: 20 };
    const items = [
      idea("b", { source: { ...pdf, page: 5 }, tags: ["EEG/MI"] }),
      idea("a", {
        source: pdf,
        images: [{ path: "x", width: 1, height: 1, alt: "", source: { ...pdf, page: 2 } }],
        insight: { title: "title", summary: "text", tags: ["eeg"] },
      }),
    ];
    const index = ideaCollections(items);
    expect(collectionOrder(items, index.get(sourceKey(pdf))!).map(({ id }) => id)).toEqual(["a", "b"]);
    expect(index.get("topic:eeg")!.members.size).toBe(2);
  });

  it("does not group unrelated URLs that share a domain, owner or preview text", () => {
    const web = (ref: string) => ({ kind: "web" as const, title: "demo", ref });
    expect(sourceKey(web("https://github.com/u/r/issues/6"))).not.toBe(
      sourceKey(web("https://github.com/u/r/issues/7")),
    );
    expect(sourceKey(web("https://example.org/a?utm_source=search#title"))).toBe(
      sourceKey(web("https://example.org/a")),
    );
  });
});

describe("inbox answers and AI previews", () => {
  it("matches terms in long OCR and limits citations to verbatim excerpts from the correct entry", () => {
    const paper = idea("a", {
      images: [{ path: "X", width: 4, height: 3, alt: "", ocr: "人".repeat(3000) + "利用查找表替代乘法器" }],
    });
    const other = idea("b", { text: "一个乘法器" });
    const matches = findIdeas([other, paper], "哪篇文章利用了查找表代替乘法器？");
    expect(matches[0].item).toBe(paper);
    expect(matches[0].excerpt).toContain("利用查找表替代乘法器");
    const valid = { answer: "这是截图里的描述。", n: 1, quote: "查找表替代乘法器" };
    expect(parseAnswers(JSON.stringify({ answers: [valid] }), matches)).toEqual([valid]);
    for (const change of [{ n: 2 }, { n: 4 }, { quote: "编造的引文" }, { n: 0 }]) {
      expect(parseAnswers(JSON.stringify({ answers: [{ ...valid, ...change }] }), matches)).toBeUndefined();
    }
    expect(parseAnswers('{"answers":[]}', matches)).toEqual([]);
    expect(findIdeas([other], "颜色")).toEqual([]);
    expect(findIdeas([idea("eng", { text: "EEG design" })], "关于EEG的思路")).toHaveLength(1);
  });

  it("does not send URLs, file paths, credential fields, attachments, previous AI text or local IDs", () => {
    const item = idea("privateID", {
      text: "Alpha https://example.com/private?token=123 API_KEY=privateKey D:\\privateFolder\\private.txt",
      source: video(12),
      images: [{ path: "private/path", width: 1, height: 1, alt: "", ocr: "Beta Bearer privateHeader" }],
      insight: { title: "privateAI", summary: "privateSummary", tags: [] },
    });
    const prompt = questionPrompt("Alpha https://example.com/privateURL", findIdeas([item], "Alpha"));
    expect(prompt).toContain("Alpha");
    expect(prompt).toContain("Beta");
    expect(prompt).not.toMatch(/private|bilibili\.com|example\.com/);
    expect(ideaEvidence(item)).not.toContain("private");
  });

  it("ignores invalid or overlong summaries and normalizes tags without touching user text", () => {
    const valid = { title: "Title", summary: "Summary", tags: ["#EEG", "EEG"] };
    expect(parseInsight(JSON.stringify(valid))?.tags).toEqual(["EEG"]);
    expect(parseInsight(JSON.stringify({ ...valid, title: "a".repeat(81) }))).toBeUndefined();
    expect(parseInsight("bad data")).toBeUndefined();
  });
});
