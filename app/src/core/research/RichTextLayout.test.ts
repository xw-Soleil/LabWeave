import { describe, expect, it } from "vitest";
import { wrapTextByCharacters } from "@/utils/textWrapping";
import { splitInlineMath } from "./InlineMath";
import {
  continueList,
  layoutRichText,
  readLineMarks,
  splitAtHeadings,
  textUnderHeading,
  withHeading,
  withList,
  withoutMarks,
  type RichTextLayoutOptions,
} from "./RichTextLayout";

const measureText = (text: string) => Array.from(text).length * 10;
const layout = (text: string, options: Partial<RichTextLayoutOptions> = {}) =>
  layoutRichText({
    segments: splitInlineMath(text),
    fontSize: 10,
    lineHeight: 1.2,
    maxWidth: Infinity,
    measureText,
    getMathMetrics: () => ({ width: 25, height: 20, descent: 5 }),
    ...options,
  });
const contents = (result: ReturnType<typeof layout>) =>
  result.lines.map((line) => line.fragments.map((part) => (part.type === "text" ? part.text : part.raw)).join(""));

describe("layoutRichText", () => {
  it("runs without a document and keeps explicit, blank and trailing lines", () => {
    expect(typeof document).toBe("undefined");
    expect(contents(layout("a\n\nb"))).toEqual(["a", "", "b"]);
    expect(contents(layout("a\n"))).toEqual(["a", ""]);
    expect(layout("").height).toBe(12);
  });

  it.each([
    ["超级长的中文", 40, ["超级长的", "中文"]],
    // 标点不跑到行首，左括号不留在行尾
    ["一二三四，五六", 40, ["一二三", "四，五六"]],
    ["一二三（四五）", 40, ["一二三", "（四五）"]],
    // 英文按词折，不从单词中间断开；折行处的空格不占宽度
    ["one two six", 70, ["one two", "six"]],
    ["one two six", 60, ["one", "two", "six"]],
    ["a_long-name", 60, ["a_", "long-", "name"]],
    // 一个词比整行还长才从中间断
    ["averylongword", 40, ["aver", "ylon", "gwor", "d"]],
    ["中文 English😀标点，", 40, ["中文", "Engl", "ish😀", "标点，"]],
  ])("wraps %s at %d by words and punctuation", (text, maxWidth, expected) => {
    expect(contents(layout(text, { maxWidth }))).toEqual(expected);
  });

  it("keeps a line that just fits when the saved width was rounded, or when words sit closer together in a run", () => {
    expect(contents(layout("one two", { maxWidth: 69.995 }))).toEqual(["one two"]);
    expect(contents(layout("one two", { maxWidth: 69.9 }))).toEqual(["one", "two"]);
    // 整段量时空格后面的 t 往前靠 3：整行正好是 67 宽
    const kerned = (text: string) => measureText(text) - (text.includes(" t") ? 3 : 0);
    expect(contents(layout("one two", { maxWidth: 67, measureText: kerned }))).toEqual(["one two"]);
    expect(contents(layout("one two", { maxWidth: 66, measureText: kerned }))).toEqual(["one", "two"]);
    const mixed = layout("$x$one **two** six", { maxWidth: 25 + 110 - 3, measureText: kerned, markdown: true });
    expect(contents(mixed)).toEqual(["$x$one two", "six"]);
    const formulaLast = layout("one two $x$", { maxWidth: 80 - 3 + 25, measureText: kerned });
    expect(contents(formulaLast)).toEqual(["one two $x$"]);
    // 相邻的全角标点各让出半个字：一行里有好几对时，逐块加起来会多出一个多字
    const closeUp = (text: string) => measureText(text) - (text.match(/》、|、《/g)?.length ?? 0) * 5;
    const titles = "《背影》、《故乡》、《边城》、《活着》";
    const whole = closeUp(titles);
    expect(contents(layout(titles, { maxWidth: whole, measureText: closeUp }))).toEqual([titles]);
    expect(contents(layout(titles, { maxWidth: whole - 5, measureText: closeUp })).length).toBe(2);
  });

  it("hugs short text and fills the limit once any line had to wrap", () => {
    expect(layout("短", { maxWidth: 40, hug: true }).width).toBe(10);
    expect(layout("短\n一二三", { maxWidth: 40, hug: true }).width).toBe(30);
    expect(layout("一二三四五", { maxWidth: 40, hug: true }).width).toBe(40);
    const display = layout("ab$$x$$", { maxWidth: 100, hug: true });
    expect(display.width).toBe(25);
    expect(display.lines[1].fragments[0].x).toBe(0);
  });

  it("keeps auto-sized text unwrapped and measures complete text runs", () => {
    const measure = (text: string) => (text === "AV" ? 15 : measureText(text));
    const result = layout("AV$x$中文", { measureText: measure });
    expect(contents(result)).toEqual(["AV$x$中文"]);
    expect(result.lines[0].fragments.map(({ x, width }) => [x, width])).toEqual([
      [0, 15],
      [15, 25],
      [40, 20],
    ]);
    expect(result.width).toBe(60);
  });

  it("moves an inline formula as a whole and fills the remaining width with text", () => {
    const result = layout("abc$x$中文后", { maxWidth: 50 });
    expect(contents(result)).toEqual(["abc", "$x$中文", "后"]);
    expect(result.lines[1].fragments.map(({ x }) => x)).toEqual([0, 25]);
    expect(result.lines.map(({ y }) => y)).toEqual([0, 12, 32]);
    expect(result.height).toBe(44);
  });

  it("uses the full next line when no character fits after a formula", () => {
    expect(contents(layout("$x$abcd", { maxWidth: 30 }))).toEqual(["$x$", "abc", "d"]);
  });

  it("puts an over-wide formula alone without clipping or an extra blank line", () => {
    const result = layout("a$x$b", { maxWidth: 20 });
    expect(contents(result)).toEqual(["a", "$x$", "b"]);
    expect(result.width).toBe(25);
    expect(contents(layout("$x$", { maxWidth: 20 }))).toEqual(["$x$"]);
  });

  it("centres a display formula within manual width or the widest auto-sized line", () => {
    const manual = layout("a$$x$$b", { maxWidth: 100 });
    expect(contents(manual)).toEqual(["a", "$$x$$", "b"]);
    expect(manual.lines[1].fragments[0].x).toBe(37.5);
    expect(manual.width).toBe(100);
    const auto = layout("abcdef$$x$$b");
    expect(auto.lines[1].fragments[0].x).toBe(17.5);
    expect(auto.width).toBe(60);
    expect(contents(layout("a\n$$x$$\nb"))).toEqual(["a", "$$x$$", "b"]);
    expect(contents(layout("$$x$$$$y$$"))).toEqual(["$$x$$", "$$y$$"]);
    expect(contents(layout("$$x$$\n\nb"))).toEqual(["$$x$$", "", "b"]);
  });

  it("aligns text and math at one baseline and centres the baseline box in the line", () => {
    const line = layout("a$x$", { lineHeight: 3, textDescent: 3 }).lines[0];
    expect(line.height).toBe(30);
    expect(line.baseline).toBe(20);
    const top = (fragment: (typeof line.fragments)[number]) => line.baseline - fragment.height + fragment.descent;
    expect(top(line.fragments[0])).toBe(13);
    expect(top(line.fragments[1])).toBe(5);
    for (const fragment of line.fragments) {
      expect(top(fragment) + fragment.height - fragment.descent).toBe(line.baseline);
    }
  });

  it("contains the greatest ascent and descent even when they belong to different formulas", () => {
    const line = layout("$a$ $b$", {
      getMathMetrics: ({ source }) => ({ width: 20, height: 30, descent: source === "a" ? 2 : 20 }),
    }).lines[0];
    expect(line.height).toBe(48);
    expect(line.baseline).toBe(28);
    for (const fragment of line.fragments) {
      expect(line.baseline - fragment.height + fragment.descent).toBeGreaterThanOrEqual(0);
      expect(line.baseline + fragment.descent).toBeLessThanOrEqual(line.height);
    }
  });

  it("falls back to the complete source, including display delimiters, as one text run", () => {
    const text = "a$x$中$$y$$文";
    const result = layout(text, { maxWidth: 40, getMathMetrics: () => null });
    expect(contents(result).join("")).toBe(text);
    expect(result.lines.flatMap(({ fragments }) => fragments).every(({ type }) => type === "text")).toBe(true);
    expect(result.height).toBe(result.lines.length * 12);
  });

  it("keeps the extracted wrapper's old empty-paragraph and over-wide-character behavior", () => {
    expect(wrapTextByCharacters("", 40, measureText)).toEqual([]);
    expect(wrapTextByCharacters("a\n", 40, measureText)).toEqual(["a"]);
    expect(wrapTextByCharacters("\na\n\n", 40, measureText)).toEqual(["", "a", ""]);
    expect(wrapTextByCharacters("😀a", 1, measureText)).toEqual(["", "😀", "a"]);
  });
});

describe("layoutRichText with light Markdown", () => {
  const styled = (text: string, options: Partial<RichTextLayoutOptions> = {}) =>
    layout(text, { fontSize: 16, lineHeight: 1.5, markdown: true, ...options });
  const bold = (result: ReturnType<typeof layout>, line = 0) =>
    result.lines[line].fragments.map((fragment) => !!fragment.bold);

  it("hides heading marks and gives the three levels their own size and weight", () => {
    const result = styled("# 大\n正文\n## 中\n### 小\n#### 更小");
    expect(contents(result)).toEqual(["大", "正文", "中", "小", "更小"]);
    expect(result.lines.map((line) => line.fragments[0].height)).toEqual([22, 16, 18, 16, 16]);
    expect(result.lines.map((line) => line.heading)).toEqual([1, undefined, 2, 3, 3]);
    expect(result.lines.map((_, line) => bold(result, line)[0])).toEqual([true, false, true, true, true]);
    // 第一行上面不留空，后面的标题和上文隔开一点
    expect(result.lines[0].y).toBe(0);
    expect(result.lines[2].y).toBeGreaterThan(result.lines[1].y + result.lines[1].height);
  });

  it.each(["#标签", "#AND#", "# ", "价格 # 1", "-5 度", "*注", "2 ** 3", "****", "1.5 倍"])(
    "leaves %s as it is written",
    (text) => {
      const result = styled(text);
      expect(contents(result)).toEqual([text]);
      expect(result.lines[0].heading).toBeUndefined();
      expect(result.lines[0].fragments).toHaveLength(1);
    },
  );

  it("draws list marks in the margin and aligns wrapped lines with the text", () => {
    const result = styled("- 一二三四五\n  - 里层\n3. 编号", { maxWidth: 60 });
    expect(contents(result)).toEqual(["•一二三", "四五", "•里层", "3.编号"]);
    const [first, second, inner] = result.lines;
    // 字往里缩 1.4 个字，圆点紧靠着字，不贴框边
    expect(first.fragments[1].x).toBeCloseTo(16 * 1.4);
    expect(first.fragments[0].x).toBeCloseTo(16 * 1.4 - 20);
    expect(second.fragments[0].x).toBe(first.fragments[1].x);
    expect(inner.fragments[1].x).toBeCloseTo(16 + 16 * 1.4);
    expect(inner.fragments[0].x).toBeCloseTo(16 + 16 * 1.4 - 20);
  });

  it("keeps every mark while editing, with headings and bold already looking the part", () => {
    const text = "# 大\n- 切**碎**\n#";
    const result = styled(text, { markdown: "source" });
    expect(contents(result)).toEqual(text.split("\n"));
    const [title, item, typing] = result.lines;
    expect(title.heading).toBe(1);
    expect(title.fragments.map(({ height, bold }) => [height, !!bold])).toEqual([
      [22, false],
      [22, true],
    ]);
    expect(title.height).toBe(styled(text).lines[0].height);
    expect(item.fragments.map(({ bold }) => !!bold)).toEqual([false, true, false]);
    expect(item.fragments[0].x).toBe(0);
    expect(typing.heading).toBeUndefined();
    // 「# 」后面还没打字，就先按标题显示
    expect(styled("# ", { markdown: "source" }).lines[0].heading).toBe(1);
  });

  it("hides bold marks, splits the run and keeps following punctuation off the line start", () => {
    const result = styled("提升 **5 个点**，推理不变");
    expect(contents(result)).toEqual(["提升 5 个点，推理不变"]);
    expect(bold(result)).toEqual([false, true, false]);
    expect(contents(styled("一二**三四**，五", { maxWidth: 40 }))).toEqual(["一二三", "四，五"]);
    expect(contents(styled("**a** 和 **b**"))).toEqual(["a 和 b"]);
  });

  it("scales formulas with the heading they are written in and allows bold around them", () => {
    expect(styled("# 损失 $x$").lines[0].fragments[1]).toMatchObject({
      type: "inline",
      width: 25 * (22 / 16),
      scale: 22 / 16,
    });
    const result = styled("**权重 $x$ 取**中");
    expect(contents(result)).toEqual(["权重 $x$ 取中"]);
    expect(bold(result)).toEqual([true, false, true, false]);
  });
});

describe("text written with light Markdown, used elsewhere", () => {
  it("gives the plain words for a name, leaving logic nodes, tags and formulas alone", () => {
    expect(withoutMarks("# 方法\n- 先**切碎**\n再拼")).toBe("方法\n先切碎\n再拼");
    expect(withoutMarks("1. 背景\n2) **方法**")).toBe("1. 背景\n2) 方法");
    expect(withoutMarks("#AND#")).toBe("#AND#");
    expect(withoutMarks("#标签 $a_1$")).toBe("#标签 $a_1$");
  });

  it("nests a card under a heading of the export without doubling the marks", () => {
    expect(textUnderHeading("普通的一行", 2)).toBe("## 普通的一行");
    expect(textUnderHeading("# 损失\n正文 **重点**\n## 做法\n- 一条", 3)).toBe(
      "### 损失\n正文 **重点**\n#### 做法\n- 一条",
    );
    expect(textUnderHeading("普通的一行\n# 里面的标题", 2)).toBe("## 普通的一行\n### 里面的标题");
    expect(textUnderHeading("**深处**\n## 里面", 7)).toBe("**深处**\n###### 里面");
  });
});

describe("changing the marks for the user", () => {
  it("reads where the marks of a line are", () => {
    expect(readLineMarks("## 做**法**")).toEqual({ heading: 2, indent: 0, prefix: 3, bold: [{ from: 4, to: 9 }] });
    expect(readLineMarks("  - 里层")).toEqual({ marker: "•", indent: 1, prefix: 4, bold: [] });
    expect(readLineMarks("12) 编号")).toMatchObject({ marker: "12)", prefix: 4 });
    // 看的时候「# 」还只是字，正在打的时候已经是标题
    expect(readLineMarks("# ")).toEqual({ indent: 0, prefix: 0, bold: [] });
    expect(readLineMarks("# ", true)).toMatchObject({ heading: 1, prefix: 2 });
    expect(readLineMarks("#标签", true)).toMatchObject({ prefix: 0 });
  });

  it.each([
    ["方法", 1, "# 方法"],
    ["### 方法", 1, "# 方法"],
    ["- 方法", 2, "## 方法"],
    ["## 方法", 0, "方法"],
    // 变成正文时列表还是列表
    ["- 方法", 0, "- 方法"],
    ["", 3, "### "],
  ] as const)("turns %j into heading %d", (line, level, expected) => {
    expect(withHeading(line, level)).toBe(expected);
  });

  it("goes on with the next list item, and ends the list at an empty one", () => {
    expect(continueList("- 一")).toBe("- ");
    expect(continueList("  * 一")).toBe("  * ");
    expect(continueList("9. 九")).toBe("10. ");
    expect(continueList("- ")).toBe("");
    expect(continueList("正文")).toBeNull();
    expect(continueList("# 标题")).toBeNull();
  });

  it("turns lines into a list and back, leaving headings and blank lines alone", () => {
    const lines = ["# 方法", "切碎", "", "- 再拼"];
    const list = ["# 方法", "- 切碎", "", "- 再拼"];
    expect(withList(lines, true)).toEqual(list);
    expect(withList(list, false)).toEqual(["# 方法", "切碎", "", "再拼"]);
    // 只有标题时，标题自己变成列表
    expect(withList(["# 方法"], true)).toEqual(["- 方法"]);
    expect(withList([""], true)).toEqual(["- "]);
  });

  it("splits a text at its biggest headings after the first line", () => {
    expect(splitAtHeadings("# 方法\n一句话\n## 切碎\n小节一\n### 细节\n## 再拼\n\n")).toEqual({
      title: "# 方法\n一句话",
      parts: ["## 切碎\n小节一\n### 细节", "## 再拼"],
    });
    // 开头就是同一级的标题：没有总标题
    expect(splitAtHeadings("## 切碎\n一\n## 再拼\n二")).toEqual({ title: "", parts: ["## 切碎\n一", "## 再拼\n二"] });
    expect(splitAtHeadings("# 只有一个标题\n正文")).toBeNull();
    expect(splitAtHeadings("一行\n#标签")).toBeNull();
  });
});
