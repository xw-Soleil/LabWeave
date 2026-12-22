// 折行用的纯函数单独放这里，避免纯排版和命令行导入 Canvas、设置等界面依赖。

/** 不能出现在行首的标点：跟着前一个字走 */
const NO_LINE_START = new Set(Array.from("，。、；：？！）》」』】〕〉…,.;:?!)]}%’”"));
/** 不能出现在行尾的标点：跟着后一个字走 */
const NO_LINE_END = new Set(Array.from("（《「『【〔〈([{‘“"));
/** 中日韩文字和全角标点：任意两个字之间都能换行 */
const CJK_CHARACTER =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u{3000}-\u{303f}\u{ff00}-\u{ffef}]/u;

function isOpeningOnly(text: string): boolean {
  return text.length > 0 && Array.from(text).every((character) => NO_LINE_END.has(character));
}

/**
 * 把一段（不含换行）切成不可再分的小块，块与块之间可以换行：
 * 拉丁文在空格、「_」「-」之后断开，中日韩文字每个字一块。
 */
export function splitIntoBreakableTokens(paragraph: string): string[] {
  const tokens: string[] = [];
  let current = "";
  const flush = () => {
    if (current) tokens.push(current);
    current = "";
  };
  for (const character of paragraph) {
    if (NO_LINE_START.has(character)) {
      if (current) current += character;
      else if (tokens.length > 0) tokens[tokens.length - 1] += character;
      else current = character;
      if (CJK_CHARACTER.test(character)) flush();
    } else if (NO_LINE_END.has(character)) {
      if (!isOpeningOnly(current)) flush();
      current += character;
    } else if (character === " " || character === "\t" || character === "-" || character === "_") {
      current += character;
      flush();
    } else if (CJK_CHARACTER.test(character)) {
      if (!isOpeningOnly(current)) flush();
      current += character;
      flush();
    } else {
      current += character;
    }
  }
  flush();
  return tokens;
}

/** 二分找最长的前缀（按码点），使 measure(前缀) 不超过 limitWidth；一个字都放不下时返回 0 */
export function longestFittingPrefix(
  characters: string[],
  limitWidth: number,
  measure: (length: number) => number,
): number {
  let low = 0;
  let high = characters.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(middle) <= limitWidth) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** 按码点折行：不管词和标点，放得下多少字就放多少 */
export function wrapTextByCharacters(
  text: string,
  limitWidth: number,
  measure: (text: string) => number,
  firstLineWidth = limitWidth,
): string[] {
  const lines: string[] = [];
  const paragraphs = text.split("\n");

  for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex++) {
    const paragraph = paragraphs[paragraphIndex];
    const characters = Array.from(paragraph);
    let start = 0;
    let isFirstWrappedLine = true;

    while (start < characters.length) {
      const widthLimit = lines.length === 0 ? firstLineWidth : limitWidth;
      const remaining = characters.slice(start);
      const remainingText = remaining.join("");
      if (measure(remainingText) <= widthLimit) {
        lines.push(remainingText);
        start = characters.length;
        break;
      }

      let low = 1;
      let high = remaining.length;
      let fittingLength = 0;
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        const width = measure(remaining.slice(0, middle).join(""));
        if (width <= widthLimit) {
          fittingLength = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }

      if (fittingLength === 0) {
        if (isFirstWrappedLine) {
          lines.push("");
          // 混排的第一行可能被公式占满，换行后应重新按整行宽度量剩余文字。
          if (widthLimit !== limitWidth) {
            isFirstWrappedLine = false;
            continue;
          }
        }
        fittingLength = 1;
      }
      lines.push(remaining.slice(0, fittingLength).join(""));
      start += fittingLength;
      isFirstWrappedLine = false;
    }

    if (paragraphIndex < paragraphs.length - 1 && paragraph.length === 0) {
      lines.push("");
    } else if (paragraphIndex < paragraphs.length - 1 && start === 0) {
      lines.push(paragraph);
    }
  }

  return lines;
}
