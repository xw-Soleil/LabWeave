import { longestFittingPrefix, splitIntoBreakableTokens } from "@/utils/textWrapping";
import type { FormulaSegment, MathSegment } from "./InlineMath";
import type { MathMetrics } from "./MathImage";

/**
 * 一行里的一小段。文字段的 height 就是它的字号，粗体段带 bold；
 * 公式段的 scale 是相对正文字号的倍数（写在标题里的公式跟着变大）。
 */
export type RichTextFragment = MathSegment & MathMetrics & { x: number; bold?: boolean; scale?: number };

export interface RichTextLine {
  fragments: RichTextFragment[];
  width: number;
  height: number;
  baseline: number;
  y: number;
  /** 标题行是几级；正文没有 */
  heading?: HeadingLevel;
}

export interface RichTextLayout {
  lines: RichTextLine[];
  width: number;
  height: number;
}

export interface RichTextLayoutOptions {
  segments: readonly MathSegment[];
  fontSize: number;
  lineHeight: number;
  maxWidth: number;
  measureText: (text: string, fontSize: number, bold: boolean) => number;
  getMathMetrics: (segment: FormulaSegment) => MathMetrics | null;
  // 只有量宽函数时使用 em 框；画布调用方可传入当前字体实测的下降部。
  textDescent?: number;
  /**
   * 认「# 标题」「- 列表」「1. 列表」「**加粗**」，并把这些符号藏起来。
   * "source" 是编辑时的样子：标题照样变大、加粗照样变粗，符号都留着
   */
  markdown?: boolean | "source";
  /** 贴着文字：折过行就占满 maxWidth（一列框一样宽），没折过就按最长的一行 */
  hug?: boolean;
}

/** 几级标题：1 大、2 中、3 小 */
export type HeadingLevel = 1 | 2 | 3;

/** 标题的字号、上面空多少，都是正文字号的倍数。第一行上面不空 */
export const HEADINGS = {
  1: { size: 22 / 16, before: 10 / 16 },
  2: { size: 18 / 16, before: 8 / 16 },
  3: { size: 1, before: 6 / 16 },
} as const;
export const HEADING_LINE_HEIGHT = 1.4;
/** 列表里的字往里缩多少，正文字号的倍数 */
const LIST_INDENT = 1.4;
/** 存盘时坐标只留两位小数：正好放得下的一行，再打开时不能因为少了这么一点就折下去 */
const ROUNDING = 0.02;
/** 井号后面必须有空格：#AND# 这样的逻辑节点名和 #标签 不是标题 */
const HEADING = /^(#{1,6})[ \t]+(?=\S)/;
/** 正在打字时，「# 」后面还没有字就先按标题显示 */
const HEADING_BEING_TYPED = /^(#{1,6})[ \t]+/;
const LIST_ITEM = /^([ \t]*)([-*]|\d{1,3}[.)])[ \t]+(?=\S)/;
const LIST_ITEM_BEING_TYPED = /^([ \t]*)([-*]|\d{1,3}[.)])[ \t]+/;
const BOLD = /\*\*(?=[^\s*])([^\n]*?[^\s*])\*\*/g;
/** 公式在整行里占的位置，配对加粗符号时用 */
const FORMULA_MARK = "\ufffc";

type Piece = { formula: FormulaSegment; metrics: MathMetrics } | { text: string; bold: boolean };
interface Row {
  pieces: Piece[];
  heading?: HeadingLevel;
  /** 列表的圆点或编号 */
  marker?: string;
  indent: number;
}

/** 按换行切成一行一行；图还没好的公式先当普通文字 */
function splitRows(segments: readonly MathSegment[], getMathMetrics: RichTextLayoutOptions["getMathMetrics"]): Row[] {
  const rows: Row[] = [{ pieces: [], indent: 0 }];
  const append = (text: string) => {
    if (!text) return;
    const { pieces } = rows.at(-1)!;
    const last = pieces.at(-1);
    if (last && "text" in last) last.text += text;
    else pieces.push({ text, bold: false });
  };
  for (const segment of segments) {
    const metrics = segment.type === "text" ? null : getMathMetrics(segment);
    if (segment.type !== "text" && metrics) {
      rows.at(-1)!.pieces.push({ formula: segment, metrics });
      continue;
    }
    const [first, ...rest] = (segment.type === "text" ? segment.text : segment.raw).split("\n");
    append(first);
    for (const line of rest) {
      rows.push({ pieces: [], indent: 0 });
      append(line);
    }
  }
  return rows;
}

export interface LineMarks {
  heading?: HeadingLevel;
  /** 列表的圆点或编号 */
  marker?: string;
  /** 列表缩进几层 */
  indent: number;
  /** 行首的「# 」「- 」一共占几个字 */
  prefix: number;
  /** 加粗的几段，连两头的 ** 一起算 */
  bold: { from: number; to: number }[];
}

/** 这一行里有哪些 Markdown 符号。typing 是正在编辑这一行：「# 」「- 」后面还没有字也算 */
export function readLineMarks(line: string, typing = false): LineMarks {
  const heading = (typing ? HEADING_BEING_TYPED : HEADING).exec(line);
  const item = heading ? null : (typing ? LIST_ITEM_BEING_TYPED : LIST_ITEM).exec(line);
  const prefix = (heading ?? item)?.[0].length ?? 0;
  return {
    ...(heading && { heading: Math.min(3, heading[1].length) as HeadingLevel }),
    ...(item && { marker: /\d/.test(item[2]) ? item[2] : "•" }),
    indent: item ? Math.min(4, Math.floor(item[1].replaceAll("\t", "  ").length / 2)) : 0,
    prefix,
    bold: [...line.slice(prefix).matchAll(BOLD)].map(({ index, 0: { length } }) => ({
      from: prefix + index,
      to: prefix + index + length,
    })),
  };
}

function readMarkdown(row: Row, showMarks: boolean): Row {
  const whole = row.pieces.map((piece) => ("text" in piece ? piece.text : FORMULA_MARK)).join("");
  const { heading, marker, indent, prefix, bold } = readLineMarks(whole, showMarks);
  // 从左到右每一段到哪里为止、粗不粗；null 是要藏起来的符号
  const mark = showMarks ? false : null;
  const spans: { end: number; bold: boolean | null }[] = [
    { end: prefix, bold: mark },
    ...bold.flatMap(({ from, to }) => [
      { end: from, bold: !!heading },
      { end: from + 2, bold: mark },
      { end: to - 2, bold: true },
      { end: to, bold: mark },
    ]),
    { end: whole.length, bold: !!heading },
  ];
  let at = 0;
  const pieces = row.pieces.flatMap((piece): Piece[] => {
    if (!("text" in piece)) {
      at++;
      return [piece];
    }
    const parts: Piece[] = [];
    const start = at;
    at += piece.text.length;
    for (let from = start; from < at; ) {
      const span = spans.find(({ end }) => end > from)!;
      const to = Math.min(span.end, at);
      if (span.bold !== null) parts.push({ text: piece.text.slice(from - start, to - start), bold: span.bold });
      from = to;
    }
    return parts;
  });
  return showMarks ? { pieces, heading, indent: 0 } : { pieces, heading, marker, indent };
}

/** 去掉标题、列表和加粗的符号，只留看得见的字：拿文字框的内容去当名字时用。「1. 」这样的编号留着，它也是内容 */
export function withoutMarks(text: string): string {
  return splitRows([{ type: "text", text }], () => null)
    .map((row) => {
      const { marker, pieces } = readMarkdown(row, false);
      const words = pieces.map((piece) => ("text" in piece ? piece.text : "")).join("");
      return marker && marker !== "•" ? `${marker} ${words}` : words;
    })
    .join("\n");
}

/** 文字框的内容导出成第 level 级标题：第一行当标题，框里自己写的标题跟着往下排 */
export function textUnderHeading(text: string, level: number): string {
  const [first, ...rest] = text.split("\n");
  const shift = level - (HEADING.exec(first)?.[1].length ?? 0);
  const title = withoutMarks(first);
  return [
    level <= 6 ? `${"#".repeat(level)} ${title}` : `**${title}**`,
    ...rest.map((line) =>
      line.replace(HEADING, (_, { length }: string) => {
        return `${"#".repeat(Math.min(6, Math.max(level + 1, length + shift)))} `;
      }),
    ),
  ].join("\n");
}

/** 把一行改成几级标题，0 是正文。行首原来的 # 或列表符号换掉 */
export function withHeading(line: string, level: HeadingLevel | 0): string {
  const { heading, prefix } = readLineMarks(line, true);
  if (!level) return heading ? line.slice(prefix) : line;
  return `${"#".repeat(level)} ${line.slice(prefix).trimStart()}`;
}

/** 在列表里换行时下一条开头写什么；这一条还空着返回 ""，不是列表返回 null */
export function continueList(line: string): string | null {
  const item = LIST_ITEM_BEING_TYPED.exec(line);
  if (!item) return null;
  if (item[0].length === line.length) return "";
  return item[0].replace(/\d+/, (number) => String(Number(number) + 1));
}

/** 这几行改成列表，或者从列表改回正文。标题和空行不动，除非没有别的行 */
export function withList(lines: readonly string[], isList: boolean): string[] {
  const rows = lines.map((line) => ({ line, ...readLineMarks(line, true) }));
  const filled = rows.filter(({ line }) => line.trim());
  const body = filled.filter(({ heading }) => !heading);
  const targets = [body, filled, rows].find((group) => group.length > 0) ?? [];
  return rows.map((row) => {
    if (!targets.includes(row) || !!row.marker === isList) return row.line;
    const text = row.line.slice(row.prefix).trimStart();
    return isList ? `- ${text}` : text;
  });
}

/**
 * 按标题把一段文字分开：后面最大的那一级标题，每个连它下面的字各成一段，前面的字是 title。
 * 第一行就是同一级的标题时没有 title。没有能分的标题返回 null
 */
export function splitAtHeadings(text: string): { title: string; parts: string[] } | null {
  const lines = text.split("\n");
  const levels = lines.map((line) => HEADING.exec(line)?.[1].length ?? Infinity);
  const level = Math.min(...levels.slice(1));
  if (level === Infinity) return null;
  const starts = lines.flatMap((_, index) => (levels[index] === level ? [index] : []));
  const parts = starts.map((start, index) =>
    lines
      .slice(start, starts[index + 1])
      .join("\n")
      .trimEnd(),
  );
  return { title: lines.slice(0, starts[0]).join("\n").trimEnd(), parts };
}

export function layoutRichText({
  segments,
  fontSize,
  lineHeight,
  maxWidth,
  measureText,
  getMathMetrics,
  textDescent = fontSize * 0.2,
  markdown = false,
  hug = false,
}: RichTextLayoutOptions): RichTextLayout {
  const lines: RichTextLine[] = [];
  let height = 0;
  let wrapped = false;

  for (const source of splitRows(segments, getMathMetrics)) {
    const row = markdown ? readMarkdown(source, markdown === "source") : source;
    const style = row.heading && HEADINGS[row.heading];
    const scale = style?.size ?? 1;
    const size = fontSize * scale;
    const descent = textDescent * scale;
    const rowLineHeight = style ? HEADING_LINE_HEIGHT : lineHeight;
    const measure = (text: string, bold: boolean) => measureText(text, size, bold);
    if (style && lines.length > 0) height += fontSize * style.before;

    // 折下来的行和圆点后面的字对齐；圆点靠着字，不贴着框边
    const markerWidth = row.marker ? measure(`${row.marker} `, false) : 0;
    const left = row.marker ? row.indent * fontSize + Math.max(fontSize * LIST_INDENT, markerWidth) : 0;
    const markerX = left - markerWidth;
    const limit = Math.max(maxWidth - left, size) + ROUNDING;
    let fragments: RichTextFragment[] = [];
    let width = 0;
    let isFirstLine = true;

    const finishLine = (isWrapping = false) => {
      const last = fragments.at(-1);
      // 折行处的空格不占宽度
      if (isWrapping && last?.type === "text") {
        last.text = last.text.trimEnd();
        if (!last.text) fragments.pop();
      }
      let x = left;
      for (const fragment of fragments) {
        // 逐块量的宽度只用来决定在哪里折，画的时候以整段量出来的为准
        if (fragment.type === "text") fragment.width = measure(fragment.text, !!fragment.bold);
        fragment.x = x;
        x += fragment.width;
      }
      if (row.marker && isFirstLine) {
        const marker = row.marker;
        fragments.unshift({
          type: "text",
          text: marker,
          x: markerX,
          width: measure(marker, false),
          height: size,
          descent,
        });
      }
      isFirstLine = false;
      const hasText = fragments.length === 0 || fragments.some((fragment) => fragment.type === "text");
      let ascent = hasText ? size - descent : 0;
      let below = hasText ? descent : 0;
      for (const fragment of fragments) {
        ascent = Math.max(ascent, fragment.height - fragment.descent);
        below = Math.max(below, fragment.descent);
      }
      // 不同公式的最高点、最低点可能不在同一个公式上，必须容下整行的基线两侧。
      const rowHeight = Math.max(size * rowLineHeight, ascent + below);
      lines.push({
        fragments,
        width: x,
        height: rowHeight,
        baseline: (rowHeight - ascent - below) / 2 + ascent,
        y: height,
        ...(row.heading && { heading: row.heading }),
      });
      height += rowHeight;
      fragments = [];
      width = 0;
    };
    const wrap = () => {
      wrapped = true;
      finishLine(true);
    };

    const append = (text: string, bold: boolean) => {
      const last = fragments.at(-1);
      if (last?.type === "text" && !!last.bold === bold) last.text += text;
      else {
        fragments.push({ type: "text", text, x: 0, width: 0, height: size, descent, ...(bold && { bold }) });
      }
    };
    /**
     * 这一行接上几块字（或一个公式）还放不放得下。逐块量再加起来会比整段量的多一点：
     * 两块交界处的字会靠拢，一行里标点多时能差出一两个字。所以放不下时按整段再量一次才算数
     */
    const fits = (parts: { text: string; bold: boolean }[], needed: number, isFormula = false) => {
      if (width + needed <= limit) return true;
      let total = 0;
      let run = { text: "", bold: false };
      const add = (next: { text: string; bold: boolean }) => {
        if (next.bold === run.bold) run.text += next.text;
        else {
          total += measure(run.text, run.bold);
          run = { ...next };
        }
      };
      for (const fragment of fragments) {
        if (fragment.type === "text") add({ text: fragment.text, bold: !!fragment.bold });
        else {
          total += measure(run.text, run.bold) + fragment.width;
          run = { text: "", bold: false };
        }
      }
      for (const part of parts) add(part);
      total += isFormula ? measure(run.text, run.bold) + needed : measure(run.text.trimEnd(), run.bold);
      if (total > limit) return false;
      width = total - needed;
      return true;
    };
    /** 一小块不能再分的文字，里面可能一半粗一半不粗 */
    const place = (parts: { text: string; bold: boolean }[]) => {
      const text = parts.map((part) => part.text).join("");
      const room = parts.map((part, index) =>
        measure(index === parts.length - 1 ? part.text.trimEnd() : part.text, part.bold),
      );
      const needed = room.reduce((sum, value) => sum + value, 0);
      if (fragments.length > 0 && !fits(parts, needed)) wrap();
      // 换到新的一行后，行首不留空格
      const atWrappedStart = fragments.length === 0 && !isFirstLine;
      if (atWrappedStart && !text.trim()) return;
      if (needed <= limit) {
        for (const part of parts) {
          append(part.text, part.bold);
          width += measure(part.text, part.bold);
        }
        return;
      }
      // 一个词比一整行还长，只能从中间断开
      for (const part of parts) {
        let rest = Array.from(part.text);
        while (rest.length) {
          let length = longestFittingPrefix(rest, limit - width, (n) =>
            measure(rest.slice(0, n).join("").trimEnd(), part.bold),
          );
          if (length === 0 && fragments.length > 0) {
            wrap();
            continue;
          }
          length = Math.max(1, length);
          const piece = rest.slice(0, length).join("");
          append(piece, part.bold);
          width += measure(piece, part.bold);
          rest = rest.slice(length);
          if (rest.length) wrap();
        }
      }
    };
    const flow = (parts: { text: string; bold: boolean }[]) => {
      if (!Number.isFinite(maxWidth)) {
        for (const part of parts) append(part.text, part.bold);
        return;
      }
      // 整段一起切词，粗细交界处的标点才不会跑到行首
      let index = 0;
      let offset = 0;
      for (const token of splitIntoBreakableTokens(parts.map((part) => part.text).join(""))) {
        const taken: { text: string; bold: boolean }[] = [];
        for (let missing = token.length; missing > 0; ) {
          const { text, bold } = parts[index];
          const piece = text.slice(offset, offset + missing);
          taken.push({ text: piece, bold });
          missing -= piece.length;
          offset += piece.length;
          if (offset === text.length) {
            index++;
            offset = 0;
          }
        }
        place(taken);
      }
    };

    let texts: { text: string; bold: boolean }[] = [];
    const flush = () => {
      if (texts.length) flow(texts);
      texts = [];
    };
    let afterBlock = false;
    for (const piece of row.pieces) {
      if ("text" in piece) {
        texts.push(piece);
        afterBlock = false;
        continue;
      }
      flush();
      const { formula } = piece;
      const metrics = {
        width: piece.metrics.width * scale,
        height: piece.metrics.height * scale,
        descent: piece.metrics.descent * scale,
      };
      if (fragments.length > 0) {
        if (formula.type === "display") finishLine();
        else if (!fits([], metrics.width, true)) wrap();
      }
      fragments.push({ ...formula, ...metrics, x: 0, ...(style && { scale }) });
      width += metrics.width;
      afterBlock = formula.type === "display";
      if (afterBlock) finishLine();
    }
    flush();
    // 独占一行的公式后面没有别的内容时，不多出一个空行
    if (fragments.length > 0 || !afterBlock) finishLine();
  }

  const naturalWidth = lines.reduce((maximum, line) => Math.max(maximum, line.width), 0);
  let totalWidth = hug && wrapped ? Math.max(naturalWidth, maxWidth) : naturalWidth;
  const available = hug || !Number.isFinite(maxWidth) ? totalWidth : maxWidth;
  for (const line of lines) {
    if (line.fragments.length === 1 && line.fragments[0].type === "display") {
      line.fragments[0].x = (Math.max(available, line.width) - line.width) / 2;
      totalWidth = Math.max(totalWidth, available, line.width);
    }
  }
  return { lines, width: totalWidth, height };
}
