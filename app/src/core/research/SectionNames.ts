import type { Project } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import type { Section } from "@/core/stage/stageObject/entity/Section";
import { clampTextLines, ellipsizeEnd, getFontIdentity, getTextSize } from "@/utils/font";
import { splitIntoBreakableTokens } from "@/utils/textWrapping";
import { LruCache, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { getNameEdges } from "./ViewInsets";

/*
 * 画布放大缩小时，分组的名字放在哪里、多大。长度都是屏幕像素。
 * - 近处：名字在框上边的条里，跟着画布一起放大缩小，缩到 16 像素就不再变小。
 * - 框的上边滑出视野：名字条停在画布上边，里层的排在外层下面，最后被框的下边推走。
 * - 缩到里面的字已经认不出、框又不大：整个框蒙一层半透明的底色，名字写在中间，里面的结构照样看得见。
 */

/** 蒙上去的底色有多不透明 */
export const WASH_ALPHA = 0.45;
const NAME_MIN = 16;
/** 缩得很远时，给各层标题相同的目标字号，再按可用宽度调整。 */
const NAME_FAR = 22;
/** 名字在框里放不下时最小缩到这么大 */
const NAME_LAST = 13;
/** 进出蒙住的状态用两个界线，停在边上不会来回跳 */
const WASH_SCALE = { enter: 0.25, leave: 0.28 };
const WASH_SIDE = { enter: 200, leave: 225 };

export const SECTION_LABEL_LINE_HEIGHT = 1.3;
export const SECTION_TITLE_WEIGHT = "bold";

export function measureSectionTitle(text: string, size = Renderer.FONT_SIZE) {
  return getTextSize(text, size, undefined, SECTION_TITLE_WEIGHT);
}

export interface SectionBar {
  /** 从框的上边一直到名字下面。框的上边滑出视野时，条也一直铺到框的上边 */
  rect: Rectangle;
  left: number;
  middle: number;
  size: number;
  text: string;
  /** 停在了画布上边：不透明，盖住从下面经过的卡片，点它归分组 */
  raised: boolean;
  /** 没停住，只是缩小以后比平时的标题条高，会压着第一排卡片：半透明，卡片照样看得见、点得到 */
  veiled: boolean;
}

export interface SectionLabel {
  center: Vector;
  lines: string[];
  size: number;
}

export interface SectionName {
  weight: string;
  /** 平时写在条里的名字。没起名字、放不下、蒙着时是 null */
  bar: SectionBar | null;
  /** 蒙着时写在中间的名字。框太小写不下时是 null */
  label: SectionLabel | null;
  /** 名字没写全：鼠标移上去要显示全名 */
  cut: boolean;
}

/** 每个分组上一次蒙没蒙 */
const washed = new WeakMap<Section, boolean>();

/** 这个分组现在是不是缩成了「蒙一层底色 + 中间写名字」的样子。没起名字的不蒙：蒙住了也没有名字可看 */
export function isSectionWashed(project: Project, section: Section): boolean {
  // 导出的图片会被放大了看，不蒙
  if (section.isCollapsed || section.isHiddenBySectionCollapse || project.renderer.forSnapshot) return false;
  // 缩略图是在另一块没显示出来的画布上画的，不能动屏幕上记着的样子
  const isOnScreen = project.canvas.element.isConnected;
  const before = isOnScreen && (washed.get(section) ?? false);
  const edge = before ? "leave" : "enter";
  const scale = project.camera.currentScale;
  // 正在改名字、暂时删空了也算有名字，免得一删空就换样子
  const named = section.text.trim() !== "" || (before && section.isEditingTitle);
  let now = named && scale < WASH_SCALE[edge];
  if (now) {
    const { size } = section.rectangle;
    now = Math.sqrt(size.x * size.y) * scale < WASH_SIDE[edge];
  }
  if (isOnScreen && now !== before) washed.set(section, now);
  return now;
}

/** 蒙住这个实体的那个分组；一层套一层都蒙着时是最外面的那个，只有它写名字 */
export function washingSectionOf(project: Project, entity: Entity): Section | null {
  let found: Section | null = null;
  for (let parent = entity.parentSection; parent; parent = parent.parentSection) {
    if (isSectionWashed(project, parent)) found = parent;
  }
  return found;
}

const emOf = (text: string, weight: string) => getTextSize(text, 100, undefined, weight).x / 100;

const splits = new LruCache<string, string[] | null>(500);

/** 把名字分成 rows 行，尽量一样长，优先在标点后面断，不拆开单词。分不出这么多行时是 null */
function splitName(name: string, rows: number, weight: string): string[] | null {
  if (rows === 1) return [name];
  const key = JSON.stringify([name, rows, getFontIdentity(undefined, weight)]);
  const cached = splits.get(key);
  if (cached !== undefined) return cached;
  const tokens = splitIntoBreakableTokens(name);
  let lines: string[] | null = null;
  if (tokens.length >= rows) {
    const share = emOf(name, weight) / rows;
    let best = 1;
    let gap = Infinity;
    for (let count = 1; count <= tokens.length - rows + 1; count++) {
      const head = tokens.slice(0, count).join("");
      const off = Math.abs(emOf(head.trimEnd(), weight) - share) - (/[：，、；。\s]$/.test(head) ? 1.6 : 0);
      if (off < gap) [best, gap] = [count, off];
    }
    const rest = splitName(tokens.slice(best).join("").trimStart(), rows - 1, weight);
    if (rest) lines = [tokens.slice(0, best).join("").trimEnd(), ...rest];
  }
  splits.set(key, lines);
  return lines;
}

/** 框中间的名字：先用标准大小，不够折行，再不够小一号，最后省略 */
function fitLabel(name: string, width: number, height: number, cap: number, weight: string) {
  const room = (size: number) => width - (size > NAME_LAST ? 14 : Math.min(14, width * 0.09));
  const lineRoom = height - 4;
  const em = emOf(name, weight);
  const tries: [size: number, rows: number][] = [
    [cap, 1],
    [cap, 2],
    [NAME_MIN, 1],
    [14, 1],
    [NAME_MIN, 2],
    [NAME_MIN, 3],
    [NAME_LAST, 1],
    [NAME_LAST, 2],
    [NAME_LAST, 3],
  ];
  /** 短名字不为了大一号去折行，长名字不为了少折一行去缩小 */
  const suits = (size: number, rows: number) =>
    size === 14
      ? em < 8
      : rows === 3
        ? em > (size > NAME_LAST ? 8 : 6)
        : rows === 2 && size > NAME_LAST
          ? em > 4
          : true;
  for (const [size, rows] of tries) {
    if (!suits(size, rows) || size * SECTION_LABEL_LINE_HEIGHT * rows > lineRoom) continue;
    const lines = splitName(name, rows, weight);
    if (lines && Math.max(...lines.map((line) => emOf(line, weight))) * size <= room(size)) return { lines, size };
  }
  const rows = Math.min(3, Math.floor(lineRoom / (NAME_LAST * SECTION_LABEL_LINE_HEIGHT)));
  const lines = clampTextLines(name, room(NAME_LAST) / NAME_LAST, rows, (text) => emOf(text, weight));
  // 只剩一两个字时不如不写
  return emOf(lines.join(""), weight) >= 2.5 ? { lines, size: NAME_LAST } : null;
}

/** 0 到 1 的平滑过渡 */
function ramp(value: number, from: number, to: number): number {
  const rate = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return rate * rate * (3 - 2 * rate);
}

interface Floor {
  /** 名字条最高只能到这里：再往上是悬浮的标签栏，或者外层分组的名字条 */
  at: number;
  /** 外层有名字条停在画布上边 */
  raised: boolean;
}

function layoutName(project: Project, section: Section, { at: floor, raised: outerRaised }: Floor): SectionName {
  const scale = project.camera.currentScale;
  const outer = section.parentSection === null;
  const weight = SECTION_TITLE_WEIGHT;
  const name = section.text.replace(/\s+/g, " ").trim();
  const result: SectionName = { weight, bar: null, label: null, cut: false };
  if (!name && !section.isEditingTitle) return result;

  const frame = new Rectangle(
    project.renderer.transformWorld2View(section.rectangle.location),
    section.rectangle.size.multiply(scale),
  );
  const { left: x, top: y, width, right, bottom } = frame;
  const cap = Math.max(Renderer.FONT_SIZE * scale, NAME_MIN + (NAME_FAR - NAME_MIN) * ramp(scale, 0.3, 0.22));

  if (isSectionWashed(project, section)) {
    const top = Math.max(y, Math.min(floor, bottom));
    const fitted = fitLabel(name, width, bottom - top, cap, weight);
    if (fitted) result.label = { ...fitted, center: new Vector(x + width / 2, (top + bottom) / 2) };
    result.cut = fitted?.lines.join("").replace(/\s/g, "") !== name.replace(/\s/g, "");
    return result;
  }

  // 停在上边时收矮，最后被框的下边推走
  const usual = (Renderer.FONT_SIZE + Renderer.NODE_PADDING * 2) * scale;
  const tall = Math.max(usual, cap * 1.5);
  const start = Math.max(y, floor);
  const barHeight = Math.min(tall, Math.max(NAME_MIN * 1.5, y + tall - start));
  const top = Math.min(start, bottom - barHeight);
  // 里层的名字整条被推到外层的条下面以后就不写了
  if (!outer && top <= floor - 3) return result;
  const pad = Math.max(8, Renderer.NODE_PADDING * scale);
  const left = Math.max(x + pad, getNameEdges(project)?.left ?? -Infinity);
  const em = Math.max(emOf(name, weight), 1);
  const room = right - 8 - left;
  const size = Math.max(
    NAME_LAST,
    Math.min(cap, barHeight / 1.5, (width - pad - 8) / em, Math.max(0, room) / Math.min(6, em)),
  );
  const text = room > 0 ? ellipsizeEnd(name, room / size, (part) => emOf(part, weight)) : "";
  result.cut = text !== name;
  if (text === name || emOf(text, weight) >= 2.5 || section.isEditingTitle) {
    const pushed = top > y + 0.5;
    // 只是被外层变高的条往下推了一点，不算停在画布上边
    const raised = pushed && (outerRaised || y < (getNameEdges(project)?.top ?? -Infinity));
    result.bar = {
      rect: new Rectangle(new Vector(x, y), new Vector(width, top + barHeight - y)),
      left,
      middle: top + barHeight / 2,
      size,
      text,
      raised,
      veiled: !raised && (pushed || barHeight > usual + 0.5),
    };
  }
  return result;
}

/** 里层的名字条从哪里往下排 */
function floorOf(project: Project, section: Section): Floor {
  const parent = section.parentSection;
  // 画布不在屏幕上（导出、缩略图）时没有「停在上边」
  if (!parent) return { at: getNameEdges(project)?.top ?? -Infinity, raised: false };
  const floor = floorOf(project, parent);
  const { bar } = layoutName(project, parent, floor);
  return bar ? { at: Math.max(floor.at, bar.rect.bottom), raised: bar.raised } : floor;
}

/** 这个分组的名字现在怎么放。在蒙住的分组里面的不写名字，用 washingSectionOf 先问 */
export function sectionNameOf(project: Project, section: Section): SectionName {
  return layoutName(project, section, floorOf(project, section));
}

/** 这个位置（画布坐标）压在哪个分组停住的名字条上。底下的卡片看不见，点的是分组 */
export const findRaisedBar = (project: Project, location: Vector) => findNameBar(project, location, "raised");

/** 压在哪个分组半透明的名字条上。底下的卡片看得见，没点到卡片时才算点了分组 */
export const findVeiledBar = (project: Project, location: Vector) => findNameBar(project, location, "veiled");

function findNameBar(project: Project, location: Vector, kind: "raised" | "veiled"): Section | null {
  let found: Section | null = null;
  for (const section of project.stageManager.getSections()) {
    if (section.isCollapsed || section.isHiddenBySectionCollapse || !section.rectangle.isPointIn(location)) continue;
    // 叠在一起时外层的画在上面，同一层的后面的画在上面
    if (found && found.sectionDepth < section.sectionDepth) continue;
    if (washingSectionOf(project, section)) continue;
    const { bar } = sectionNameOf(project, section);
    if (bar?.[kind] && bar.rect.isPointIn(project.renderer.transformWorld2View(location))) found = section;
  }
  return found;
}

export interface SectionNameInput {
  location: Vector;
  width: number;
  size: number;
  align: "left" | "center";
}

/** 改名字的输入框放在哪里：对准名字现在的位置，字不小于 16，框再窄也够打几个字 */
export function sectionNameInput(project: Project, section: Section): SectionNameInput {
  const scale = project.camera.currentScale;
  const { location, size: extent } = section.rectangle;
  const corner = project.renderer.transformWorld2View(location);
  const width = extent.x * scale;
  const { bar, label } = sectionNameOf(project, section);
  if (isSectionWashed(project, section)) {
    const size = Math.max(NAME_MIN, label?.size ?? 0);
    const wide = Math.max(160, width - 8);
    const center = label?.center ?? corner.add(new Vector(width / 2, (extent.y * scale) / 2));
    return { location: center.subtract(new Vector(wide / 2, size * 0.75)), width: wide, size, align: "center" };
  }
  const size = Math.max(NAME_MIN, bar?.size ?? Renderer.FONT_SIZE * scale);
  const left = bar?.left ?? corner.x + Renderer.NODE_PADDING * scale;
  // 没起名字的框还没有标题条，写上第一个字以后框会往上长出一条
  const middle =
    section.text === "" ? corner.y - 20 * scale : (bar?.middle ?? corner.y + (Renderer.FONT_SIZE * scale) / 2);
  return {
    location: new Vector(left, middle - size * 0.75),
    width: Math.max(160, corner.x + width - left - 8),
    size,
    align: "left",
  };
}
