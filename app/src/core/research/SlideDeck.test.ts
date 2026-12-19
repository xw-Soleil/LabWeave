// @vitest-environment jsdom
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { describe, expect, it } from "vitest";
import { createReportPptx, type ReportDocument, type SlideVisual } from "./ResearchReportExport";
import { readSlideCount, readSlideDeck, type DeckShape } from "./SlideDeck";

const visuals: SlideVisual[] = [
  { kind: "image", imageIds: ["I1"], captions: ["B 方法的误差曲线"] },
  {
    kind: "flow",
    steps: [
      { title: "造数据", detail: "" },
      { title: "训练", detail: "200 轮" },
      { title: "评估", detail: "" },
    ],
  },
  {
    kind: "tree",
    root: "数据集",
    branches: [
      { title: "IV-2a", items: ["四分类", "9 人"] },
      { title: "IV-2b", items: [] },
    ],
  },
  {
    kind: "layers",
    layers: [
      { title: "应用层", detail: "意图识别" },
      { title: "算法层", detail: "" },
    ],
  },
  {
    kind: "cycle",
    steps: [
      { title: "推理", detail: "" },
      { title: "取伪标签", detail: "" },
      { title: "更新权重", detail: "" },
    ],
    center: "自适应",
  },
  {
    kind: "table",
    columns: ["数据集", "算法"],
    rows: [
      ["IV-2a", "82.52%"],
      ["IV-2b", "91.20%"],
    ],
  },
  { kind: "metrics", metrics: [{ value: "-12%", label: "测试集误差" }] },
  { kind: "points", points: [{ title: "先换损失函数", detail: "边界条件会炸" }] },
];

const document: ReportDocument = {
  meta: {
    title: "2026-11-21 组会",
    type: "组会",
    project: "课题",
    since: "2026-11-14T10:00:00+08:00",
    until: "2026-11-21T10:30:00+08:00",
    snapshot: "2026-11-21 1030",
  },
  draft: {
    title: "这周的进展",
    summary: "试了 B 方法。",
    palette: "navy",
    chapters: ["本周进展", "下一步计划"],
    slides: visuals.map((visual, index) => ({
      chapter: index < 6 ? "本周进展" : "下一步计划",
      lead: [`第 ${index + 1} 个要点`, "补一句说明"],
      visual,
      notes: index === 0 ? "在小数据上跑了三次。" : "",
      sourceIds: ["S1"],
    })),
  },
  evidence: [{ id: "S1", path: "白板.prg#c1", label: "B 方法的结果", text: "跑通了" }],
  images: [{ id: "I1", filename: "I1.png", bytes: new Uint8Array([1, 2, 3]), width: 800, height: 600, sourceId: "S1" }],
  warnings: [],
};

const textOf = (shapes: DeckShape[]) =>
  shapes
    .flatMap((shape) => (shape.kind === "box" ? (shape.text?.paragraphs ?? []) : []))
    .map((paragraph) => paragraph.runs.map((run) => run.text).join(""));

describe("reading a deck this program made", () => {
  it("draws every page of every diagram kind with nothing left out", async () => {
    const deck = await readSlideDeck(await createReportPptx(document));
    // 封面、目录、八页正文、结尾
    expect(deck.slides).toHaveLength(visuals.length + 3);
    expect([Math.round(deck.width), Math.round(deck.height)]).toEqual([1280, 720]);
    expect(deck.slides.map((slide) => slide.skipped)).toEqual(deck.slides.map(() => 0));
    for (const slide of deck.slides) expect(slide.shapes.some((shape) => shape.kind === "missing")).toBe(false);
  });

  it("keeps the text, sizes, colours and the cover's background", async () => {
    const deck = await readSlideDeck(await createReportPptx(document));
    const [cover, , first] = deck.slides;
    expect(cover.background).toBe("rgb(27, 58, 107)");
    expect(textOf(cover.shapes).join("\n")).toContain("这周的进展");
    expect(first.background).toBe("rgb(255, 255, 255)");
    const lead = first.shapes.find(
      (shape) => shape.kind === "box" && shape.text?.paragraphs.some((p) => p.runs[0]?.text.includes("第 1 个要点")),
    );
    if (lead?.kind !== "box" || !lead.text) throw new Error("没读到导语");
    const run = lead.text.paragraphs[0].runs[0];
    expect(run.size).toBeGreaterThanOrEqual(16);
    expect(run.bold).toBe(true);
    expect(run.color).toMatch(/^rgb\(/);
    // 导语那一块的位置：左边距 0.6 英寸
    expect(Math.round(lead.x)).toBe(Math.round(0.6 * 96));
  });

  it("reads pictures, arrows and the speaker notes", async () => {
    const deck = await readSlideDeck(await createReportPptx(document));
    const picture = deck.slides[2].shapes.find((shape) => shape.kind === "picture");
    if (picture?.kind !== "picture") throw new Error("没读到图片");
    expect(deck.images.get(picture.image)?.type).toBe("image/png");
    expect(picture.w / picture.h).toBeCloseTo(800 / 600, 2);
    expect(deck.slides[2].notes).toContain("在小数据上跑了三次。");
    const arrows = deck.slides[3].shapes.filter((shape) => shape.kind === "line" && shape.end);
    expect(arrows).toHaveLength(2);
    // 半透明的方块（封面右下角）读成带透明度的颜色
    expect(deck.slides[0].shapes.some((shape) => shape.kind === "box" && shape.fill?.startsWith("rgba("))).toBe(true);
  });
});

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relations = (items: [string, string, string][]) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`)
    .join("")}</Relationships>`;

async function pack(files: Record<string, string | Uint8Array>) {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (const [name, value] of Object.entries(files))
    await writer.add(name, new Uint8ArrayReader(typeof value === "string" ? new TextEncoder().encode(value) : value));
  return writer.close();
}

it("counts large reference decks from the manifest alone without the style preview limit", async () => {
  const ids = Array.from({ length: 301 }, (_, i) => "s" + i);
  const bytes = await pack({
    "ppt/presentation.xml": `<p:presentation ${NS}><p:sldIdLst>${ids.map((id) => `<p:sldId r:id="${id}"/>`).join("")}</p:sldIdLst></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": relations(ids.map((id) => [id, "slide", "slides/" + id + ".xml"])),
    ...Object.fromEntries(ids.map((id) => ["ppt/slides/" + id + ".xml", "unparsed data"])),
  });
  await expect(readSlideCount(bytes)).resolves.toBe(301);
  await expect(readSlideDeck(bytes, { metadataOnly: true })).rejects.toThrow("styleSize");
});

it("rejects a missing reference page or a link that is not a local slide", async () => {
  const main = `<p:presentation ${NS}><p:sldIdLst><p:sldId r:id="r"/></p:sldIdLst></p:presentation>`;
  for (const table of [
    relations([["r", "slide", "slides/missing.xml"]]),
    relations([["r", "image", "slides/s.xml"]]),
    relations([["r", "slide", "slides/s.xml"]]).replace('Id="r"', 'Id="r" TargetMode="External"'),
  ]) {
    await expect(
      readSlideCount(
        await pack({
          "ppt/presentation.xml": main,
          "ppt/_rels/presentation.xml.rels": table,
          "ppt/slides/s.xml": "<sld/>",
        }),
      ),
    ).rejects.toThrow("slidesUnreadable");
  }
});

it("keeps legacy and modern comment threads with their own pages, excluding external and orphaned parts", async () => {
  const slides = await readSlideDeck(
    await pack({
      "ppt/presentation.xml": `<p:presentation ${NS}><p:sldIdLst><p:sldId r:id="b"/><p:sldId r:id="a"/></p:sldIdLst></p:presentation>`,
      "ppt/_rels/presentation.xml.rels": relations([
        ["a", "slide", "slides/a.xml"],
        ["b", "slide", "slides/b.xml"],
      ]),
      "ppt/slides/a.xml": `<p:sld ${NS}/>`,
      "ppt/slides/b.xml": `<p:sld ${NS}/>`,
      "ppt/slides/_rels/a.xml.rels": relations([
        ["a", "comments", "../comments/old.xml"],
        ["x", "comments", "../comments/external.xml"],
      ]).replace('Id="x"', 'Id="x" TargetMode="External"'),
      "ppt/slides/_rels/b.xml.rels": relations([["b", "comments", "../comments/new.xml"]]).replace(
        REL + "/comments",
        "http://schemas.microsoft.com/office/2018/10/relationships/comments",
      ),
      "ppt/comments/old.xml": `<p:cmLst ${NS}><p:cm authorId="private"><p:text>有基线吗？</p:text></p:cm></p:cmLst>`,
      "ppt/comments/new.xml": `<m:cmLst ${NS} xmlns:m="http://schemas.microsoft.com/office/powerpoint/2018/8/main">
      <m:cm><m:txBody><a:p><a:r><a:t>重复</a:t></a:r><a:r><a:t>几次？</a:t></a:r></a:p></m:txBody>
      <m:replyLst><m:reply><m:txBody><a:p><a:r><a:t>三次</a:t></a:r></a:p></m:txBody></m:reply></m:replyLst></m:cm>
      <m:cm><m:txBody><a:p><a:r><a:t>标准差？</a:t></a:r></a:p></m:txBody></m:cm></m:cmLst>`,
      "ppt/comments/orphan.xml": `<p:cmLst ${NS}><p:cm><p:text>删除的批注</p:text></p:cm></p:cmLst>`,
      "ppt/comments/external.xml": `<p:cmLst ${NS}><p:cm><p:text>外部</p:text></p:cm></p:cmLst>`,
    }),
  );
  expect(slides.slides.map((slide) => slide.comments)).toEqual([["重复几次？\n↳ 三次", "标准差？"], ["有基线吗？"]]);
});

/** 一份别的软件做的 PPT 的样子：标题和正文是占位框，位置写在版式里；颜色用主题色 */
const foreign = (slide: string) =>
  pack({
    "_rels/.rels": relations([["rId1", "officeDocument", "ppt/presentation.xml"]]),
    "ppt/presentation.xml": `<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": relations([["rId2", "slide", "slides/slide1.xml"]]),
    "ppt/slides/slide1.xml": `<p:sld ${NS}><p:cSld><p:spTree>${slide}</p:spTree></p:cSld></p:sld>`,
    "ppt/slides/_rels/slide1.xml.rels": relations([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"]]),
    "ppt/slideLayouts/slideLayout1.xml": `<p:sldLayout ${NS}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="914400" y="457200"/><a:ext cx="7315200" cy="914400"/></a:xfrm></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle><a:lvl1pPr algn="ctr"><a:defRPr b="1"/></a:lvl1pPr></a:lstStyle><a:p/></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Logo"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></p:spPr></p:sp></p:spTree></p:cSld></p:sldLayout>`,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": relations([
      ["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"],
    ]),
    "ppt/slideMasters/slideMaster1.xml": `<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="914400" y="1828800"/><a:ext cx="7315200" cy="3657600"/></a:xfrm></p:spPr></p:sp></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2"/><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4000"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr marL="342900" indent="-342900"><a:buChar char="•"/><a:defRPr sz="2400"/></a:lvl1pPr></p:bodyStyle></p:txStyles></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": relations([["rId1", "theme", "../theme/theme1.xml"]]),
    "ppt/theme/theme1.xml": `<a:theme ${NS}><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="111111"/></a:dk1><a:lt1><a:srgbClr val="FAFAFA"/></a:lt1><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`,
  });

const placeholder = (type: string, text: string, index = "") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="9" name="x"/><p:cNvSpPr/><p:nvPr><p:ph type="${type}"${index}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;

describe("reading a deck from elsewhere", () => {
  it("places placeholders where the layout and master say, with their default sizes and theme colours", async () => {
    const deck = await readSlideDeck(
      await foreign(placeholder("title", "别处做的标题") + placeholder("body", "第一条", ' idx="1"')),
    );
    const [slide] = deck.slides;
    expect(Math.round(deck.width)).toBe(960);
    expect(slide.background).toBe("rgb(250, 250, 250)");
    const boxes = slide.shapes.filter((shape) => shape.kind === "box");
    // 版式上的装饰垫在最下面，用的是主题里的强调色
    expect(boxes[0]).toMatchObject({ x: 0, y: 0, fill: "rgb(68, 114, 196)" });
    const title = boxes.find((shape) => shape.text?.paragraphs[0].runs[0].text === "别处做的标题")!;
    expect(title).toMatchObject({ x: 96, y: 48, w: 768 });
    // 字号是母版定的，加粗、居中、上下居中是版式上那个占位框定的
    expect(title.text!.paragraphs[0].runs[0]).toMatchObject({ size: 40, color: "rgb(17, 17, 17)", bold: true });
    expect(title.text).toMatchObject({ anchor: "middle", paragraphs: [{ align: "center" }] });
    const body = boxes.find((shape) => shape.text?.paragraphs[0].runs[0].text === "第一条")!;
    expect(body).toMatchObject({ x: 96, y: 192 });
    expect(body.text!.paragraphs[0]).toMatchObject({ bullet: { text: "•" }, marginLeft: 36, indent: -36 });
    expect(body.text!.paragraphs[0].runs[0].size).toBe(24);
    expect(slide.skipped).toBe(0);
  });

  it("scales shapes inside a group and lays a table out as cells", async () => {
    const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="4" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="1828800" cy="914400"/><a:chOff x="0" y="0"/><a:chExt cx="3657600" cy="1828800"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="5" name="in"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="1828800" y="0"/><a:ext cx="1828800" cy="1828800"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FF0000"><a:alpha val="50000"/></a:srgbClr></a:solidFill></p:spPr></p:sp></p:grpSp>`;
    const table = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="6" name="t"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="2743200"/><a:ext cx="1828800" cy="457200"/></p:xfrm><a:graphic><a:graphicData><a:tbl><a:tblGrid><a:gridCol w="914400"/><a:gridCol w="914400"/></a:tblGrid><a:tr h="457200"><a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>甲</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc><a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>乙</a:t></a:r></a:p></a:txBody><a:tcPr><a:lnB w="9525"><a:solidFill><a:srgbClr val="CFDAE7"/></a:solidFill></a:lnB></a:tcPr></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    const [slide] = (await readSlideDeck(await foreign(group + table))).slides;
    const circle = slide.shapes.find((shape) => shape.kind === "box" && shape.radius === "ellipse");
    // 分组在页面上占 2×1 英寸，里面的坐标是 4×2 英寸：缩一半，再挪到分组的位置
    expect(circle).toMatchObject({ x: 192, y: 96, w: 96, h: 96, fill: "rgba(255, 0, 0, 0.5)" });
    const cells = slide.shapes.filter((shape) => shape.kind === "box" && shape.text);
    expect(textOf(cells)).toEqual(["甲", "乙"]);
    expect(cells[1]).toMatchObject({ x: 96, y: 288, w: 96, h: 48 });
    // 格子的边线：写了颜色的照写的画，没写的用白色细线
    expect(cells.map((cell) => cell.kind === "box" && cell.stroke?.color)).toEqual([
      "rgb(255, 255, 255)",
      "rgb(207, 218, 231)",
    ]);
    expect(slide.skipped).toBe(0);
  });

  it("draws an elbow connector as an elbow", async () => {
    const connector = `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="8" name="c"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm flipV="1"><a:off x="914400" y="914400"/><a:ext cx="1828800" cy="914400"/></a:xfrm><a:prstGeom prst="bentConnector3"><a:avLst/></a:prstGeom><a:ln w="12700"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>`;
    const [slide] = (await readSlideDeck(await foreign(connector))).slides;
    expect(slide.shapes.find((shape) => shape.kind === "line")).toMatchObject({
      x1: 96,
      y1: 192,
      x2: 288,
      y2: 96,
      end: true,
      via: [
        { x: 192, y: 192 },
        { x: 192, y: 96 },
      ],
    });
    expect(slide.skipped).toBe(0);
  });

  it("draws the bullet of a paragraph that holds nothing but a space", async () => {
    // 有的模版拿「只有一个空格、带 Wingdings 项目符号」的文本框当小方块用
    const marker = `<p:sp><p:nvSpPr><p:cNvPr id="7" name="m"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="457200" cy="457200"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:pPr marL="285750" indent="-285750"><a:buFont typeface="Wingdings"/><a:buChar char="p"/></a:pPr><a:r><a:rPr sz="2000"/><a:t> </a:t></a:r></a:p></p:txBody></p:sp>`;
    const [slide] = (await readSlideDeck(await foreign(marker))).slides;
    const box = slide.shapes.find((shape) => shape.kind === "box" && shape.text);
    expect(box?.kind === "box" && box.text?.paragraphs[0].bullet?.text).toBe("□");
  });

  it("marks what it cannot draw instead of leaving it out silently", async () => {
    const chart = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="6" name="c"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>`;
    const arrow = `<p:sp><p:nvSpPr><p:cNvPr id="7" name="a"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="457200"/></a:xfrm><a:prstGeom prst="rightArrow"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></p:spPr></p:sp>`;
    const [slide] = (await readSlideDeck(await foreign(chart + arrow))).slides;
    expect(slide.skipped).toBe(2);
    expect(slide.shapes.some((shape) => shape.kind === "missing" && shape.w === 96)).toBe(true);
    expect(slide.shapes.some((shape) => shape.kind === "box" && shape.fill === "rgb(0, 255, 0)")).toBe(true);
  });

  it("refuses a file that is not a deck", async () => {
    await expect(readSlideDeck(new TextEncoder().encode("不是压缩包"))).rejects.toThrow("slidesUnreadable");
    await expect(readSlideDeck(await pack({ "hello.txt": "x" }))).rejects.toThrow("slidesUnreadable");
  });
});
