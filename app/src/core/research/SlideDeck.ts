import { BlobWriter, Uint8ArrayReader, Uint8ArrayWriter, ZipReader, type Entry } from "@zip.js/zip.js";

/*
 * 把一份 .pptx 读成能在页面上画出来的样子（SlidesView.tsx 照着画）。
 * 我们自己做的组会 PPT（SlideDraw.ts）用到的东西全都认；别处来的 PPT 尽量画，
 * 画不出来或者只画了大概的记进每页的 skipped，由界面跟用户说明。
 */

const EMU_PER_INCH = 914400;
const PX_PER_INCH = 96;
const px = (emu: number) => (emu / EMU_PER_INCH) * PX_PER_INCH;
/** 磅换成页面上的像素 */
export const pointsToPx = (points: number) => (points * PX_PER_INCH) / 72;

export interface DeckRun {
  text: string;
  /** 字号，磅 */
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  /** 字距，磅 */
  spacing: number;
  font?: string;
}

export interface DeckParagraph {
  runs: DeckRun[];
  align: "left" | "center" | "right" | "justify";
  /** 整段左边缩进多少、第一行再缩多少（负数是悬挂缩进），像素 */
  marginLeft: number;
  indent: number;
  /** 段前、段后，磅 */
  before: number;
  after: number;
  /** 行距是字号的几倍；不给用字体自己的 */
  lineHeight?: number;
  bullet?: { text: string; color?: string; scale: number };
}

export interface DeckText {
  paragraphs: DeckParagraph[];
  anchor: "top" | "middle" | "bottom";
  inset: { left: number; top: number; right: number; bottom: number };
  wrap: boolean;
}

interface Frame {
  /** 仅标识幻灯片自身的独立对象，母版、组合及复杂对象保持只读。 */
  editId?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 顺时针转多少度 */
  rotate: number;
}

export type DeckShape =
  | (Frame & {
      kind: "box";
      placeholder?: "title" | "body" | "other";
      pageNumber?: boolean;
      /** 圆角的像素；"ellipse" 是椭圆 */
      radius: number | "ellipse";
      fill?: string;
      stroke?: { color: string; width: number; dashed: boolean };
      text?: DeckText;
    })
  | {
      kind: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
      width: number;
      start: boolean;
      end: boolean;
      /** 折线连接线中间拐的弯；直线没有 */
      via?: { x: number; y: number }[];
    }
  | (Frame & { kind: "picture"; image: string; alt: string })
  /** 画不了的东西（图表、SmartArt、读不了的图片格式）占的位置 */
  | (Frame & { kind: "missing" });

export interface DeckSlide {
  part?: string;
  notesPart?: string;
  relationId?: string;
  background: string;
  shapes: DeckShape[];
  /** 备注里的讲稿 */
  notes: string;
  /** 保留问题和回复的顺序，不读取批注作者资料。 */
  comments?: string[];
  /** 这一页有几处画不出来或者只画了大概 */
  skipped: number;
}

export interface SlideDeck {
  main?: string;
  width: number;
  height: number;
  slides: DeckSlide[];
  /** 页面上用到的图片，按包里的路径存 */
  images: Map<string, Blob>;
}

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
};

const kids = (element: Element | undefined, name?: string) =>
  element ? [...element.children].filter((child) => !name || child.localName === name) : [];
const kid = (element: Element | undefined, name: string) => kids(element, name)[0] as Element | undefined;
const path = (element: Element | undefined, ...names: string[]) =>
  names.reduce<Element | undefined>((current, name) => kid(current, name), element);
const num = (element: Element | undefined, name: string) => {
  const value = element?.getAttribute(name);
  return value === null || value === undefined || value === "" ? undefined : Number(value);
};

interface Relation {
  type: string;
  target: string;
}

function resolve(part: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = part.split("/").slice(0, -1);
  for (const piece of target.split("/")) {
    if (piece === "..") parts.pop();
    else if (piece !== ".") parts.push(piece);
  }
  return parts.join("/");
}

class Package {
  private readonly documents = new Map<string, Promise<Document | undefined>>();
  private readonly relations = new Map<string, Promise<Map<string, Relation>>>();
  private remaining = 48 * 1024 * 1024;
  constructor(
    private readonly entries: Map<string, Entry>,
    readonly metadataOnly: boolean,
  ) {}

  has(name: string) {
    return this.entries.get(name)?.directory === false;
  }

  async blob(name: string, type: string): Promise<Blob | undefined> {
    const entry = this.entries.get(name);
    return entry && !entry.directory ? entry.getData!(new BlobWriter(type)) : undefined;
  }

  async bytes(name: string): Promise<Uint8Array | undefined> {
    const entry = this.entries.get(name);
    if (entry && this.metadataOnly) {
      this.remaining -= entry.uncompressedSize;
      if (entry.uncompressedSize > 12 * 1024 * 1024 || this.remaining < 0) throw new Error("styleSize");
    }
    return entry && !entry.directory ? entry.getData!(new Uint8ArrayWriter()) : undefined;
  }

  xml(name: string): Promise<Document | undefined> {
    let task = this.documents.get(name);
    if (!task) {
      task = this.bytes(name).then((bytes) => {
        if (!bytes) return undefined;
        const parsed = new DOMParser().parseFromString(new TextDecoder().decode(bytes), "application/xml");
        return parsed.getElementsByTagName("parsererror").length ? undefined : parsed;
      });
      this.documents.set(name, task);
    }
    return task;
  }

  /** 一个部件引用的别的部件：编号 → 类型（只留最后一段）和包里的路径；指向包外面的不要 */
  rels(part: string): Promise<Map<string, Relation>> {
    let task = this.relations.get(part);
    if (!task) {
      const slash = part.lastIndexOf("/");
      const file = `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
      task = this.xml(file).then((parsed) => {
        const result = new Map<string, Relation>();
        for (const relation of kids(parsed?.documentElement, "Relationship")) {
          if (relation.getAttribute("TargetMode") === "External") continue;
          const id = relation.getAttribute("Id");
          const target = relation.getAttribute("Target");
          if (id && target)
            result.set(id, {
              type: (relation.getAttribute("Type") ?? "").split("/").pop() ?? "",
              target: resolve(part, target),
            });
        }
        return result;
      });
      this.relations.set(part, task);
    }
    return task;
  }

  async related(part: string, type: string): Promise<string | undefined> {
    return [...(await this.rels(part)).values()].find((relation) => relation.type === type)?.target;
  }
}

interface Rgb {
  r: number;
  g: number;
  b: number;
  a: number;
}

function hex(value: string | null | undefined): Rgb | undefined {
  if (!value || !/^[0-9a-f]{6}$/i.test(value)) return undefined;
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
    a: 1,
  };
}

const PRESET_COLORS: Record<string, string> = {
  black: "000000",
  white: "FFFFFF",
  red: "FF0000",
  green: "008000",
  blue: "0000FF",
  yellow: "FFFF00",
  gray: "808080",
  grey: "808080",
};

function toHsl({ r, g, b }: Rgb) {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === red
      ? (green - blue) / d + (green < blue ? 6 : 0)
      : max === green
        ? (blue - red) / d + 2
        : (red - green) / d + 4;
  return { h: h / 6, s, l };
}

function fromHsl(h: number, s: number, l: number, a: number): Rgb {
  const channel = (t: number) => {
    const k = (t + h * 12) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return { r: channel(0), g: channel(8), b: channel(4), a };
}

const css = ({ r, g, b, a }: Rgb) =>
  a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;

/** 主题里的十二个颜色，和「bg1、tx1 这些名字指哪个」 */
interface Theme {
  colors: Map<string, Rgb>;
  map: Map<string, string>;
  fonts?: Element;
}

/** 读 solidFill 这类元素里的颜色：直接写的、主题里的、系统的，加上变亮变暗和透明度 */
function colorIn(element: Element | undefined, theme: Theme, placeholder?: Rgb): Rgb | undefined {
  const source = kids(element).find((child) => /Clr$/.test(child.localName));
  if (!source) return undefined;
  let color: Rgb | undefined;
  const value = source.getAttribute("val");
  if (source.localName === "srgbClr") color = hex(value);
  else if (source.localName === "sysClr") color = hex(source.getAttribute("lastClr"));
  else if (source.localName === "prstClr") color = hex(PRESET_COLORS[value ?? ""]);
  else if (source.localName === "schemeClr")
    color = value === "phClr" ? placeholder : theme.colors.get(theme.map.get(value ?? "") ?? value ?? "");
  if (!color) return undefined;
  color = { ...color };
  for (const change of kids(source)) {
    const amount = (num(change, "val") ?? 100000) / 100000;
    if (change.localName === "alpha") color.a = amount;
    else if (change.localName === "tint") {
      color.r = Math.round(color.r * amount + 255 * (1 - amount));
      color.g = Math.round(color.g * amount + 255 * (1 - amount));
      color.b = Math.round(color.b * amount + 255 * (1 - amount));
    } else if (change.localName === "shade") {
      color.r = Math.round(color.r * amount);
      color.g = Math.round(color.g * amount);
      color.b = Math.round(color.b * amount);
    } else if (change.localName === "lumMod" || change.localName === "lumOff") {
      const { h, s, l } = toHsl(color);
      const next = change.localName === "lumMod" ? l * amount : l + amount;
      color = fromHsl(h, s, Math.max(0, Math.min(1, next)), color.a);
    }
  }
  return color;
}

interface Placeholder {
  frame?: Frame;
  anchor?: DeckText["anchor"];
  /** 这个占位框自己定的各级文字样式（lstStyle） */
  styles?: Element;
}

/** 一页往上找得到的东西：版式和母版 */
interface Context {
  part: string;
  rels: Map<string, Relation>;
  theme: Theme;
  /** 母版给标题、正文两类占位框定的各级文字样式 */
  styles: { title?: Element; body?: Element };
  /** 版式、母版里的占位框，按 idx:数字 和 type:名字 存 */
  placeholders: Map<string, Placeholder>[];
  images: SlideDeck["images"];
  pack: Package;
  tally: { skipped: number };
}
/** 分组里的形状用的是分组自己的坐标，换成页面上的 */
type Place = (frame: Frame) => Frame;

function frameOf(xfrm: Element | undefined): Frame | undefined {
  const off = kid(xfrm, "off");
  const ext = kid(xfrm, "ext");
  if (!off || !ext) return undefined;
  return {
    x: px(num(off, "x") ?? 0),
    y: px(num(off, "y") ?? 0),
    w: px(num(ext, "cx") ?? 0),
    h: px(num(ext, "cy") ?? 0),
    rotate: (num(xfrm, "rot") ?? 0) / 60000,
  };
}

const ANCHORS: Record<string, DeckText["anchor"]> = { t: "top", ctr: "middle", b: "bottom" };
const ALIGNS: Record<string, DeckParagraph["align"]> = { l: "left", ctr: "center", r: "right", just: "justify" };
// Wingdings 里常当项目符号用的几个字，换成普通字体里长得一样的
const WINGDINGS: Record<string, string> = {
  n: "■",
  l: "●",
  "§": "▪",
  ü: "✓",
  Ø: "➢",
  o: "□",
  p: "□",
  q: "❑",
  u: "◆",
  v: "❖",
};

function fillOf(properties: Element | undefined, style: Element | undefined, context: Context): string | undefined {
  if (kid(properties, "noFill")) return undefined;
  const solid = kid(properties, "solidFill");
  if (solid) {
    const color = colorIn(solid, context.theme);
    return color && css(color);
  }
  const gradient = kid(properties, "gradFill");
  if (gradient) {
    // 渐变只取第一个颜色
    context.tally.skipped++;
    const color = colorIn(path(gradient, "gsLst", "gs"), context.theme);
    return color && css(color);
  }
  if (kid(properties, "blipFill") || kid(properties, "pattFill")) {
    context.tally.skipped++;
    return undefined;
  }
  const reference = kid(style, "fillRef");
  if (reference && num(reference, "idx")) {
    const color = colorIn(reference, context.theme);
    return color && css(color);
  }
  return undefined;
}

function strokeOf(properties: Element | undefined, style: Element | undefined, context: Context) {
  const line = kid(properties, "ln");
  if (kid(line, "noFill")) return undefined;
  const reference = kid(style, "lnRef");
  const color =
    colorIn(kid(line, "solidFill"), context.theme) ??
    (reference && num(reference, "idx") ? colorIn(reference, context.theme) : undefined);
  if (!color) return undefined;
  const dash = kid(line, "prstDash")?.getAttribute("val");
  return { color: css(color), width: pointsToPx((num(line, "w") ?? 9525) / 12700), dashed: !!dash && dash !== "solid" };
}

interface TextContext {
  /** 占位框的种类：title、body、其他；不是占位框就是 undefined */
  role?: "title" | "body" | "other";
  /** 形状样式里指定的字色（python-pptx 画的形状靠它出白字） */
  styleColor?: Rgb;
  /** 版式、母版上的同一个占位框，近的在前 */
  inherited?: Placeholder[];
  /** 文字框自己没写上下怎么对齐时用的（表格的格子写在别处） */
  anchor?: DeckText["anchor"];
}

function themeFont(theme: Theme, family: string | undefined, eastAsian: boolean) {
  if (!family || !family.startsWith("+")) return family;
  const font = kid(theme.fonts, family.startsWith("+mj-") ? "majorFont" : "minorFont");
  return (
    (eastAsian &&
      (kid(font, "ea")?.getAttribute("typeface") ||
        kids(font, "font")
          .find((item) => item.getAttribute("script") === "Hans")
          ?.getAttribute("typeface"))) ||
    kid(font, "latin")?.getAttribute("typeface") ||
    undefined
  );
}

function textOf(body: Element | undefined, context: Context, text: TextContext): DeckText | undefined {
  if (!body) return undefined;
  const properties = kid(body, "bodyPr");
  const scale = (num(kid(properties, "normAutofit"), "fontScale") ?? 100000) / 100000;
  const own = kid(body, "lstStyle");
  const master = text.role === "title" ? context.styles.title : text.role === "body" ? context.styles.body : undefined;
  let ordinal = 0;
  const paragraphs = kids(body, "p").map((paragraph): DeckParagraph => {
    const settings = kid(paragraph, "pPr");
    const level = `lvl${(num(settings, "lvl") ?? 0) + 1}pPr`;
    // 一段的样式一层层往上找：这一段自己写的、这个框的、版式和母版上同一个占位框的、母版给这类占位框定的
    const chain = [
      settings,
      kid(own, level),
      kid(own, "defPPr"),
      ...(text.inherited ?? []).map((item) => kid(item.styles, level)),
      kid(master, level),
    ].filter((item): item is Element => !!item);
    const first = <T>(pick: (element: Element) => T | undefined | null): T | undefined => {
      for (const element of chain) {
        const value = pick(element);
        if (value !== undefined && value !== null) return value;
      }
      return undefined;
    };
    const fallback = (name: string) => first((element) => kid(element, "defRPr")?.getAttribute(name));
    const fallbackSize = Number(fallback("sz") ?? 1800);
    const fallbackColor = first((element) => colorIn(path(element, "defRPr", "solidFill"), context.theme)) ??
      text.styleColor ??
      context.theme.colors.get(context.theme.map.get("tx1") ?? "dk1") ?? { r: 0, g: 0, b: 0, a: 1 };
    const run = (properties: Element | undefined, value: string): DeckRun => {
      const underline = properties?.getAttribute("u") ?? fallback("u");
      let font = (kid(properties, "ea") ?? kid(properties, "latin"))?.getAttribute("typeface") ?? undefined;
      if (context.pack.metadataOnly) {
        const eastAsian = /[\u3000-\u9fff\uf900-\ufaff]/.test(value);
        const name = (props: Element | undefined) =>
          kid(props, eastAsian ? "ea" : "latin")?.getAttribute("typeface") ||
          kid(props, eastAsian ? "latin" : "ea")?.getAttribute("typeface") ||
          undefined;
        font = themeFont(context.theme, name(properties) ?? first((item) => name(kid(item, "defRPr"))), eastAsian);
      }
      return {
        text: value,
        size: ((num(properties, "sz") ?? fallbackSize) / 100) * scale,
        color: css(colorIn(kid(properties, "solidFill"), context.theme) ?? fallbackColor),
        bold: (properties?.getAttribute("b") ?? fallback("b")) === "1",
        italic: (properties?.getAttribute("i") ?? fallback("i")) === "1",
        underline: !!underline && underline !== "none",
        spacing: (num(properties, "spc") ?? 0) / 100,
        font,
      };
    };
    const runs: DeckRun[] = [];
    for (const piece of kids(paragraph)) {
      if (piece.localName === "r" || piece.localName === "fld")
        runs.push(run(kid(piece, "rPr"), kid(piece, "t")?.textContent ?? ""));
      else if (piece.localName === "br") runs.push(run(kid(piece, "rPr"), "\n"));
    }
    // 只有一个空格的段落 PowerPoint 也画项目符号（有人拿它当小方块、对勾用）
    const written = runs.some((item) => item.text !== "" && item.text !== "\n");
    // 空段也占一行的高度
    if (runs.length === 0) runs.push(run(kid(paragraph, "endParaRPr"), "​"));
    // 段前段后：写磅数的照磅数，写百分比的按一行的高度算
    const spacing = (name: string) =>
      first((element) => {
        const points = num(path(element, name, "spcPts"), "val");
        if (points !== undefined) return points / 100;
        const percent = num(path(element, name, "spcPct"), "val");
        return percent === undefined ? undefined : (percent / 100000) * runs[0].size * 1.2;
      }) ?? 0;
    const percent = first((element) => num(path(element, "lnSpc", "spcPct"), "val"));
    const decides = chain.find(
      (element) => kid(element, "buNone") || kid(element, "buChar") || kid(element, "buAutoNum"),
    );
    const mark = kid(decides, "buChar");
    const numbered = kid(decides, "buAutoNum");
    if (!numbered) ordinal = 0;
    let bullet: DeckParagraph["bullet"];
    if (written && (mark || numbered)) {
      const color = first((element) => colorIn(kid(element, "buClr"), context.theme));
      const font = first((element) => kid(element, "buFont")?.getAttribute("typeface")) ?? "";
      const char = mark?.getAttribute("char") ?? "•";
      if (numbered) ordinal++;
      bullet = {
        text: numbered
          ? `${ordinal + (num(numbered, "startAt") ?? 1) - 1}.`
          : /wingdings/i.test(font)
            ? (WINGDINGS[char] ?? "•")
            : char,
        color: color && css(color),
        scale: (first((element) => num(kid(element, "buSzPct"), "val")) ?? 100000) / 100000,
      };
    }
    return {
      runs,
      align: ALIGNS[first((element) => element.getAttribute("algn")) ?? ""] ?? "left",
      marginLeft: px(first((element) => num(element, "marL")) ?? 0),
      indent: px(first((element) => num(element, "indent")) ?? 0),
      before: spacing("spcBef"),
      after: spacing("spcAft"),
      ...(percent !== undefined && { lineHeight: (percent / 100000) * 1.2 }),
      bullet,
    };
  });
  if (!paragraphs.some((paragraph) => paragraph.bullet || paragraph.runs.some((item) => item.text.trim())))
    return undefined;
  const inset = (name: string, fallback: number) => px(num(properties, name) ?? fallback);
  return {
    paragraphs,
    anchor:
      ANCHORS[properties?.getAttribute("anchor") ?? ""] ??
      text.inherited?.find((item) => item.anchor)?.anchor ??
      text.anchor ??
      "top",
    inset: {
      left: inset("lIns", 91440),
      top: inset("tIns", 45720),
      right: inset("rIns", 91440),
      bottom: inset("bIns", 45720),
    },
    wrap: properties?.getAttribute("wrap") !== "none",
  };
}

const placeholderKeys = (holder: Element) => {
  const type = holder.getAttribute("type");
  const index = holder.getAttribute("idx");
  const kind = type === "ctrTitle" ? "title" : type === "subTitle" ? "body" : (type ?? "body");
  return [...(index ? [`idx:${index}`] : []), `type:${kind}`];
};

const roleOf = (holder: Element | undefined): TextContext["role"] => {
  if (!holder) return undefined;
  const type = holder.getAttribute("type");
  if (type === "title" || type === "ctrTitle") return "title";
  if (!type || type === "body" || type === "obj") return "body";
  return "other";
};

/** 版式或母版里的占位框各在哪 */
function placeholdersOf(tree: Element | undefined): Map<string, Placeholder> {
  const result = new Map<string, Placeholder>();
  for (const shape of kids(tree, "sp")) {
    const holder = path(shape, "nvSpPr", "nvPr", "ph");
    if (!holder) continue;
    const value: Placeholder = {
      frame: frameOf(path(shape, "spPr", "xfrm")),
      anchor: ANCHORS[path(shape, "txBody", "bodyPr")?.getAttribute("anchor") ?? ""],
      styles: path(shape, "txBody", "lstStyle"),
    };
    for (const key of placeholderKeys(holder)) if (!result.has(key)) result.set(key, value);
  }
  return result;
}

const ROUNDED = /^(roundRect|round1Rect|round2SameRect|round2DiagRect|flowChartAlternateProcess)$/;
const ROUND = /^(ellipse|flowChartConnector)$/;
const PLAIN = /^(rect|flowChartProcess)$/;
const STRAIGHT = /^(line|straightConnector1)$/;

function lineOf(shape: Element, frame: Frame, preset: string | undefined, context: Context): DeckShape | undefined {
  const properties = kid(shape, "spPr");
  const stroke = strokeOf(properties, kid(shape, "style"), context);
  if (!stroke) return undefined;
  const transform = kid(properties, "xfrm");
  const flipH = transform?.getAttribute("flipH") === "1";
  const flipV = transform?.getAttribute("flipV") === "1";
  const end = (name: string) => {
    const type = path(properties, "ln", name)?.getAttribute("type");
    return !!type && type !== "none";
  };
  const x1 = flipH ? frame.x + frame.w : frame.x;
  const y1 = flipV ? frame.y + frame.h : frame.y;
  const x2 = flipH ? frame.x : frame.x + frame.w;
  const y2 = flipV ? frame.y : frame.y + frame.h;
  // 折线连接线：一个弯的先横后竖；三段的横着走到中间（可调的那个位置）再竖、再横。转过的、更多段的只画成直线
  let via: { x: number; y: number }[] | undefined;
  if (preset === "bentConnector2" && !frame.rotate) via = [{ x: x2, y: y1 }];
  else if (preset === "bentConnector3" && !frame.rotate) {
    const adjust = path(properties, "prstGeom", "avLst", "gd")?.getAttribute("fmla");
    const middle = x1 + (x2 - x1) * (adjust?.startsWith("val ") ? Number(adjust.slice(4)) / 100000 : 0.5);
    via = [
      { x: middle, y: y1 },
      { x: middle, y: y2 },
    ];
  } else if (preset && !STRAIGHT.test(preset)) context.tally.skipped++;
  return {
    kind: "line",
    x1,
    y1,
    x2,
    y2,
    color: stroke.color,
    width: stroke.width,
    start: end("headEnd"),
    end: end("tailEnd"),
    ...(via && { via }),
  };
}

async function pictureOf(
  embed: string | null | undefined,
  frame: Frame,
  alt: string,
  context: Context,
): Promise<DeckShape> {
  const target = embed ? context.rels.get(embed)?.target : undefined;
  // 仅统计矩形占比和位置，避免把多份历史汇报的媒体资源解压到内存。
  if (context.pack.metadataOnly && target && context.pack.has(target)) {
    return { kind: "picture", ...frame, image: "", alt: "" };
  }
  const type = target ? IMAGE_TYPES[target.split(".").pop()?.toLowerCase() ?? ""] : undefined;
  if (!target || !type) {
    context.tally.skipped++;
    return { kind: "missing", ...frame };
  }
  if (!context.images.has(target)) {
    const blob = await context.pack.blob(target, type);
    if (!blob) {
      context.tally.skipped++;
      return { kind: "missing", ...frame };
    }
    context.images.set(target, blob);
  }
  return { kind: "picture", ...frame, image: target, alt };
}

function tableOf(table: Element, frame: Frame, context: Context): DeckShape[] {
  const widths = kids(kid(table, "tblGrid"), "gridCol").map((column) => px(num(column, "w") ?? 0));
  const shapes: DeckShape[] = [];
  let y = frame.y;
  for (const row of kids(table, "tr")) {
    const h = px(num(row, "h") ?? 0);
    let column = 0;
    for (const cell of kids(row, "tc")) {
      const span = num(cell, "gridSpan") ?? 1;
      const x = frame.x + widths.slice(0, column).reduce((sum, width) => sum + width, 0);
      const w = widths.slice(column, column + span).reduce((sum, width) => sum + width, 0);
      column += span;
      if (cell.getAttribute("hMerge") === "1" || cell.getAttribute("vMerge") === "1") continue;
      const settings = kid(cell, "tcPr");
      // 格子的边线：四边里有写明颜色的用它；都没写时照最常见的表格样式用白色细线
      const edge = ["lnL", "lnR", "lnT", "lnB"]
        .map((side) => colorIn(path(settings, side, "solidFill"), context.theme))
        .find(Boolean);
      const border = { color: edge ? css(edge) : "rgb(255, 255, 255)", width: 1, dashed: false };
      shapes.push({
        kind: "box",
        x,
        y,
        w,
        h: h * (num(cell, "rowSpan") ?? 1),
        rotate: 0,
        radius: 0,
        fill: fillOf(settings, undefined, context),
        stroke: border,
        text: textOf(kid(cell, "txBody"), context, { anchor: ANCHORS[settings?.getAttribute("anchor") ?? ""] }),
      });
    }
    y += h;
  }
  return shapes;
}

/** 把一棵形状树（页面、版式、母版或分组）里的东西一个个读出来；onlyFixed 时不要占位框（版式和母版上的装饰） */
async function shapesOf(
  tree: Element | undefined,
  context: Context,
  place: Place,
  onlyFixed: boolean,
): Promise<DeckShape[]> {
  const shapes: DeckShape[] = [];
  for (const element of kids(tree)) {
    const name = element.localName;
    const direct = !onlyFixed && tree?.localName === "spTree";
    if (name === "AlternateContent") {
      shapes.push(...(await shapesOf(kid(element, "Fallback") ?? kid(element, "Choice"), context, place, onlyFixed)));
      continue;
    }
    if (name === "grpSp") {
      const transform = path(element, "grpSpPr", "xfrm");
      const outer = frameOf(transform);
      const origin = kid(transform, "chOff");
      const extent = kid(transform, "chExt");
      // 分组里的形状用分组自己的坐标：按分组在页面上的位置和大小换算
      const inner = origin &&
        extent && {
          x: px(num(origin, "x") ?? 0),
          y: px(num(origin, "y") ?? 0),
          w: px(num(extent, "cx") ?? 0) || 1,
          h: px(num(extent, "cy") ?? 0) || 1,
        };
      const within: Place =
        outer && inner
          ? (frame) =>
              place({
                x: outer.x + ((frame.x - inner.x) * outer.w) / inner.w,
                y: outer.y + ((frame.y - inner.y) * outer.h) / inner.h,
                w: (frame.w * outer.w) / inner.w,
                h: (frame.h * outer.h) / inner.h,
                rotate: frame.rotate,
              })
          : place;
      shapes.push(...(await shapesOf(element, context, within, onlyFixed)));
      continue;
    }
    if (name === "sp" || name === "cxnSp") {
      const holder = path(element, "nvSpPr", "nvPr", "ph");
      if (holder && onlyFixed) continue;
      const properties = kid(element, "spPr");
      const style = kid(element, "style");
      // 版式上先按编号对、再按种类对；母版上的编号和页面上的不是一回事，只按种类对
      const inherited = holder
        ? context.placeholders.flatMap((level, depth) => {
            const found = placeholderKeys(holder)
              .filter((key) => depth === 0 || key.startsWith("type:"))
              .map((key) => level.get(key))
              .find(Boolean);
            return found ? [found] : [];
          })
        : [];
      const own = frameOf(kid(properties, "xfrm"));
      const frame = own ? place(own) : inherited.find((item) => item.frame)?.frame;
      const text = textOf(kid(element, "txBody"), context, {
        role: roleOf(holder),
        styleColor: colorIn(kid(style, "fontRef"), context.theme),
        inherited,
      });
      // 没写字的占位框放映时不显示
      if (holder && !text) continue;
      if (!frame) {
        context.tally.skipped++;
        continue;
      }
      const preset = kid(properties, "prstGeom")?.getAttribute("prst") ?? (holder ? "rect" : undefined);
      if (name === "cxnSp" || (preset && STRAIGHT.test(preset))) {
        const line = lineOf(element, frame, preset, context);
        if (line) shapes.push(line);
        continue;
      }
      const drawn = !!preset && !kid(properties, "custGeom");
      // 认不出的形状：有预设名字的画成方框，自己画的只留字
      if (!preset || !(PLAIN.test(preset) || ROUNDED.test(preset) || ROUND.test(preset))) context.tally.skipped++;
      const adjust = path(properties, "prstGeom", "avLst", "gd")?.getAttribute("fmla");
      const ratio = adjust?.startsWith("val ") ? Number(adjust.slice(4)) / 100000 : 0.16667;
      shapes.push({
        kind: "box",
        ...frame,
        ...(context.pack.metadataOnly && { placeholder: roleOf(holder) }),
        ...(direct &&
          own &&
          !frame.rotate &&
          text &&
          !element.getElementsByTagNameNS("*", "oMath").length &&
          !element.getElementsByTagNameNS("*", "fld").length && {
            editId: path(element, "nvSpPr", "cNvPr")?.getAttribute("id") ?? undefined,
            ...(path(element, "nvSpPr", "cNvPr")?.getAttribute("name") === "LabWeave Page number" && {
              pageNumber: true,
            }),
          }),
        radius: !preset
          ? 0
          : ROUND.test(preset)
            ? "ellipse"
            : ROUNDED.test(preset)
              ? ratio * Math.min(frame.w, frame.h)
              : 0,
        fill: drawn ? fillOf(properties, style, context) : undefined,
        stroke: drawn ? strokeOf(properties, style, context) : undefined,
        text,
      });
      continue;
    }
    if (name === "pic") {
      if (path(element, "nvPicPr", "nvPr", "ph") && onlyFixed) continue;
      const own = frameOf(path(element, "spPr", "xfrm"));
      if (!own) {
        context.tally.skipped++;
        continue;
      }
      const frame = place(own);
      const describe = path(element, "nvPicPr", "cNvPr");
      if (direct && !frame.rotate) frame.editId = describe?.getAttribute("id") ?? undefined;
      shapes.push(
        await pictureOf(
          path(element, "blipFill", "blip")?.getAttributeNS(
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
            "embed",
          ),
          frame,
          describe?.getAttribute("descr") || describe?.getAttribute("name") || "",
          context,
        ),
      );
      const stroke = strokeOf(kid(element, "spPr"), kid(element, "style"), context);
      if (stroke) shapes.push({ kind: "box", ...frame, editId: undefined, radius: 0, stroke });
      continue;
    }
    if (name === "graphicFrame") {
      const own = frameOf(kid(element, "xfrm"));
      if (!own) {
        context.tally.skipped++;
        continue;
      }
      const frame = place(own);
      const table = path(element, "graphic", "graphicData", "tbl");
      if (table) shapes.push(...tableOf(table, frame, context));
      else {
        context.tally.skipped++;
        shapes.push({ kind: "missing", ...frame });
      }
    }
  }
  return shapes;
}

/** 背景：纯色、渐变的第一个颜色，或者一张铺满的图 */
async function backgroundOf(
  root: Element | undefined,
  context: Context,
  size: { width: number; height: number },
): Promise<{ color?: string; picture?: DeckShape } | undefined> {
  const background = path(root, "cSld", "bg");
  if (!background) return undefined;
  const properties = kid(background, "bgPr");
  const image = path(properties, "blipFill", "blip");
  if (image) {
    const picture = await pictureOf(
      image.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "embed"),
      { x: 0, y: 0, w: size.width, h: size.height, rotate: 0 },
      "",
      context,
    );
    return picture.kind === "picture" ? { picture } : {};
  }
  const color =
    colorIn(kid(properties, "solidFill"), context.theme) ??
    colorIn(path(properties, "gradFill", "gsLst", "gs"), context.theme) ??
    colorIn(kid(background, "bgRef"), context.theme);
  return color ? { color: css(color) } : {};
}

async function themeOf(pack: Package, master: string | undefined, root: Element | undefined): Promise<Theme> {
  const colors = new Map<string, Rgb>();
  const themePart = master ? await pack.related(master, "theme") : undefined;
  const elements = kid((await (themePart ? pack.xml(themePart) : undefined))?.documentElement, "themeElements");
  const scheme = kid(elements, "clrScheme");
  for (const entry of kids(scheme)) {
    const color = colorIn(entry, { colors, map: new Map() });
    if (color) colors.set(entry.localName, color);
  }
  const map = new Map<string, string>();
  const mapping = kid(root, "clrMap");
  for (const attribute of mapping ? [...mapping.attributes] : []) map.set(attribute.name, attribute.value);
  return { colors, map, fonts: kid(elements, "fontScheme") };
}

const bodyText = (shape: Element) =>
  kids(kid(shape, "txBody"), "p")
    .map((paragraph) =>
      kids(paragraph)
        .map((piece) => (piece.localName === "br" ? "\n" : (kid(piece, "t")?.textContent ?? "")))
        .join(""),
    )
    .join("\n")
    .trim();

const notesText = (root: Element | undefined) =>
  kids(path(root, "cSld", "spTree"), "sp")
    .filter((shape) => path(shape, "nvSpPr", "nvPr", "ph")?.getAttribute("type") === "body")
    .map(bodyText)
    .join("\n")
    .trim();

/** 只跟随本页的内部关系。传统批注用 p:text，新版用 DrawingML 文本框并可含回复。 */
async function slideComments(pack: Package, part: string) {
  const result: string[] = [];
  for (const { type, target } of (await pack.rels(part)).values()) {
    if (!["comments", "comment", "modernComments"].includes(type)) continue;
    const root = (await pack.xml(target))?.documentElement;
    for (const comment of kids(root, "cm")) {
      const thread = [comment, ...kids(kid(comment, "replyLst"), "reply")]
        .map((item) => kid(item, "text")?.textContent?.trim() || bodyText(item))
        .filter(Boolean);
      if (thread.length) result.push(thread.join("\n↳ "));
    }
  }
  return result;
}

const relationship = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
async function openPresentation(bytes: Uint8Array, metadataOnly: boolean) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  try {
    const pack = new Package(
      new Map((await reader.getEntries()).map((entry) => [entry.filename, entry])),
      metadataOnly,
    );
    const main = (await pack.related("", "officeDocument")) ?? "ppt/presentation.xml";
    const presentation = (await pack.xml(main))?.documentElement;
    if (!presentation || presentation.localName !== "presentation") throw new Error("slidesUnreadable");
    const relations = await pack.rels(main);
    const pages = kids(kid(presentation, "sldIdLst"), "sldId");
    return { reader, pack, main, presentation, relations, pages };
  } catch (cause) {
    await reader.close();
    if (cause instanceof Error && cause.message === "styleSize") throw cause;
    throw new Error("slidesUnreadable", { cause });
  }
}

/** 核对原稿页数只需要主文档及关系表，不打开幻灯片 XML、图片或讲稿。 */
export async function readSlideCount(bytes: Uint8Array): Promise<number> {
  const { reader, pack, pages, relations } = await openPresentation(bytes, true);
  try {
    for (const page of pages) {
      const rel = relations.get(page.getAttributeNS(relationship, "id") ?? "");
      if (!rel || rel.type !== "slide" || !pack.has(rel.target)) throw new Error("slidesUnreadable");
    }
    return pages.length;
  } finally {
    await reader.close();
  }
}

/** 读一份 .pptx。不是 pptx（解不开、没有演示文稿那一份）时抛 slidesUnreadable */
export async function readSlideDeck(
  bytes: Uint8Array,
  { metadataOnly = false }: { metadataOnly?: boolean } = {},
): Promise<SlideDeck> {
  const { reader, pack, main, presentation, relations, pages } = await openPresentation(bytes, metadataOnly);
  try {
    const size = kid(presentation, "sldSz");
    const deck: SlideDeck = {
      main,
      width: px(num(size, "cx") ?? 12192000),
      height: px(num(size, "cy") ?? 6858000),
      slides: [],
      images: new Map(),
    };
    if (metadataOnly && pages.length > 300) throw new Error("styleSize");
    for (const item of pages) {
      const part = relations.get(item.getAttributeNS(relationship, "id") ?? "")?.target;
      const slide = part ? (await pack.xml(part))?.documentElement : undefined;
      if (!part || !slide) continue;
      const layoutPart = await pack.related(part, "slideLayout");
      const layout = layoutPart ? (await pack.xml(layoutPart))?.documentElement : undefined;
      const masterPart = layoutPart ? await pack.related(layoutPart, "slideMaster") : undefined;
      const master = masterPart ? (await pack.xml(masterPart))?.documentElement : undefined;
      const theme = await themeOf(pack, masterPart, master);
      const layoutTree = path(layout, "cSld", "spTree");
      const masterTree = path(master, "cSld", "spTree");
      const tally = { skipped: 0 };
      // 页面、版式、母版各有各的引用表（图片编号按所在的那一份查）
      const contextFor = async (owner: string): Promise<Context> => ({
        part: owner,
        rels: await pack.rels(owner),
        theme,
        styles: { title: path(master, "txStyles", "titleStyle"), body: path(master, "txStyles", "bodyStyle") },
        placeholders: [placeholdersOf(layoutTree), placeholdersOf(masterTree)],
        images: deck.images,
        pack,
        tally,
      });
      const levels = [
        { root: slide, part, tree: path(slide, "cSld", "spTree"), fixed: false },
        { root: layout, part: layoutPart, tree: layoutTree, fixed: true },
        { root: master, part: masterPart, tree: masterTree, fixed: true },
      ];
      // 背景：页面自己没写就用版式的，再没有用母版的
      let background: Awaited<ReturnType<typeof backgroundOf>>;
      for (const level of levels) {
        if (level.part) background ??= await backgroundOf(level.root, await contextFor(level.part), deck);
      }
      // 母版、版式上的装饰垫在下面；页面或版式说了不要母版上的就不画
      const shapes: DeckShape[] = [];
      for (const level of [...levels].reverse()) {
        if (!level.part || !level.tree) continue;
        if (level.fixed && slide.getAttribute("showMasterSp") === "0") continue;
        if (level.root === master && layout?.getAttribute("showMasterSp") === "0") continue;
        shapes.push(...(await shapesOf(level.tree, await contextFor(level.part), (frame) => frame, level.fixed)));
      }
      const notesPart = metadataOnly ? undefined : await pack.related(part, "notesSlide");
      const notesRoot = notesPart ? (await pack.xml(notesPart))?.documentElement : undefined;
      const comments = metadataOnly ? [] : await slideComments(pack, part);
      const bodies = kids(path(notesRoot, "cSld", "spTree"), "sp").filter(
        (s) => path(s, "nvSpPr", "nvPr", "ph")?.getAttribute("type") === "body" && kid(s, "txBody"),
      );
      deck.slides.push({
        part,
        relationId: item.getAttributeNS(relationship, "id") ?? undefined,
        ...(bodies.length === 1 && { notesPart }),
        background: background?.color ?? "rgb(255, 255, 255)",
        shapes: background?.picture ? [background.picture, ...shapes] : shapes,
        notes: notesText(notesRoot),
        ...(comments.length && { comments }),
        skipped: tally.skipped,
      });
    }
    return deck;
  } finally {
    await reader.close();
  }
}
