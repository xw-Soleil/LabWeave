import type { Project } from "@/core/Project";
import { getFontIdentity, getTextSize } from "@/utils/font";
import { LruCache, Vector } from "@graphif/data-structures";
import { quietInk, type CardInk } from "./CardMarks";
import { layoutRichText, type RichTextLayout } from "./RichTextLayout";
import { renderLineBar } from "./RichTextRenderer";

/*
 * 笔记卡片上的开头几行：笔记里的标题、列表、加粗照着排，和文字框里一个样子。尺寸是世界坐标。
 */
const FONT_SIZE = 13;
const LINE_HEIGHT = 20 / 13;
const BOLD = "600";
/** 卡片只放得下几行，不必拿整段去排 */
const PREVIEW_LENGTH = 600;

const layouts = new LruCache<string, RichTextLayout>(200);

/** 卡片上面已经写着标题了，正文开头要是同一行标题就不再写一遍 */
export function noteBody(excerpt: string, title: string): string {
  const heading = /^#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*(?:\n|$)/.exec(excerpt);
  const body = heading?.[1].trim() === title.trim() ? excerpt.slice(heading[0].length) : excerpt;
  return body.trim().slice(0, PREVIEW_LENGTH);
}

function layoutNote(text: string, width: number): RichTextLayout {
  const key = JSON.stringify([text, width, getFontIdentity(), getFontIdentity(undefined, BOLD)]);
  let layout = layouts.get(key);
  if (!layout) {
    layout = layoutRichText({
      segments: [{ type: "text", text }],
      fontSize: FONT_SIZE,
      lineHeight: LINE_HEIGHT,
      maxWidth: width,
      measureText: (part, size, bold) => getTextSize(part, size, undefined, bold ? BOLD : undefined).x,
      getMathMetrics: () => null,
      markdown: true,
    });
    layouts.set(key, layout);
  }
  return layout;
}

/** 从 location 起画 text 的开头几行，height 里放得下几行画几行 */
export function renderNotePreview(
  project: Project,
  text: string,
  location: Vector,
  { x: width, y: height }: Vector,
  look: CardInk,
): void {
  if (!text) return;
  const scale = project.camera.currentScale;
  const quiet = quietInk(look);
  for (const line of layoutNote(text, width).lines) {
    if (line.y + line.height > height + 0.5) return;
    if (look.bars) {
      renderLineBar(project, location, line, FONT_SIZE, look.text);
      continue;
    }
    for (const part of line.fragments) {
      if (part.type !== "text") continue;
      project.textRenderer.renderText(
        part.text,
        project.renderer.transformWorld2View(
          location.add(new Vector(part.x, line.y + line.baseline - part.height + part.descent)),
        ),
        part.height * scale,
        line.heading ? look.text : quiet,
        undefined,
        part.bold ? BOLD : undefined,
      );
    }
  }
}
