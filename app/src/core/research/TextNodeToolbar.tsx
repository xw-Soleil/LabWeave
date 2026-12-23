import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { cn } from "@/utils/cn";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { ChevronDown, Ellipsis, List, Sparkle } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cardLook } from "./CardLook";
import { changeCards } from "./CardReflow";
import { LookbackBoard } from "./LookbackBoard";
import { HEADINGS, readLineMarks, splitAtHeadings, withHeading, withList, type HeadingLevel } from "./RichTextLayout";
import { textNodeEditorOf } from "./TextNodeEditor";
import { splitTextNode } from "./TextNodeSplit";
import { getNameEdges, getViewInsets } from "./ViewInsets";

/*
 * 选中文字框（可以一次选好几个）或者正在改它的时候，框上面的一条：标题级别、列表、颜色、按标题拆开、问 AI。
 * 不用记 # 这些符号，点一下就行；点下去和自己打的符号是一回事。
 */

const LEVELS: { level: HeadingLevel | 0; name: "heading1" | "heading2" | "heading3" | "body"; mark: string }[] = [
  { level: 1, name: "heading1", mark: "#" },
  { level: 2, name: "heading2", mark: "##" },
  { level: 3, name: "heading3", mark: "###" },
  { level: 0, name: "body", mark: "" },
];

const COLORS = [
  { name: "white", color: Color.Transparent },
  { name: "blue", color: new Color(207, 226, 247) },
  { name: "green", color: new Color(201, 232, 213) },
] as const;

const colorKey = (color: Color) => (color.a === 0 ? "" : color.toHexStringWithoutAlpha());

interface Shown {
  nodes: TextNode[];
  isEditing: boolean;
  /** 都是同一级时是那一级，0 是正文；有好几种时没有 */
  level?: HeadingLevel | 0;
  isList: boolean;
  /** 都是同一种颜色时是那种颜色 */
  color?: string;
  canSplit: boolean;
}

/** 工具条现在该显示什么；选中的不全是文字框、正在拖动或框选、浏览模式不让改时是 null */
export function readTextNodeSelection(project: Project): Shown | null {
  if (Settings.viewerMode || project.controller.isMouseDown.some(Boolean)) return null;
  const selected = project.stageManager.getSelectedEntities();
  const nodes = selected.filter(
    (entity): entity is TextNode =>
      entity instanceof TextNode && !project.autoComputeUtils.isNameIsLogicNode(entity.text),
  );
  if (nodes.length === 0 || nodes.length < selected.length) return null;

  const editor = nodes.length === 1 ? textNodeEditorOf(nodes[0]) : undefined;
  const texts = nodes.map((node) => node.text.split("\n"));
  // 没在改字时，改的是第一行的级别
  const levels = new Set(
    (editor?.lines ?? texts.map(([first]) => first)).map((line) => readLineMarks(line, !!editor).heading ?? 0),
  );
  const body = (editor?.lines ?? texts.flat())
    .filter((line) => line.trim())
    .map((line) => readLineMarks(line, !!editor))
    .filter(({ heading }) => !heading);
  const colors = new Set(nodes.map((node) => colorKey(node.color)));
  return {
    nodes,
    isEditing: !!editor,
    level: levels.size === 1 ? [...levels][0] : undefined,
    isList: body.length > 0 && body.every(({ marker }) => marker),
    color: colors.size === 1 ? [...colors][0] : undefined,
    canSplit: nodes.length === 1 && splitAtHeadings(nodes[0].text) !== null,
  };
}

function isSame(a: Shown | null, b: Shown | null) {
  if (!a || !b) return a === b;
  return (
    a.isEditing === b.isEditing &&
    a.level === b.level &&
    a.isList === b.isList &&
    a.color === b.color &&
    a.canSplit === b.canSplit &&
    a.nodes.length === b.nodes.length &&
    a.nodes.every((node, index) => node === b.nodes[index])
  );
}

/** 改标题级别、改列表：正在改字时改光标所在的几行，没在改时每个框都改 */
export function changeTextNodeLines(project: Project, change: (lines: string[]) => string[], only?: "first") {
  const shown = readTextNodeSelection(project);
  if (!shown) return;
  const editor = shown.isEditing ? textNodeEditorOf(shown.nodes[0]) : undefined;
  if (editor) {
    editor.changeLines(change);
    return;
  }
  changeCards(project, () => {
    for (const node of shown.nodes) {
      const lines = node.text.split("\n");
      const changed = only === "first" ? [...change(lines.slice(0, 1)), ...lines.slice(1)] : change(lines);
      node.rename(changed.join("\n"));
    }
    return [];
  });
  project.historyManager.recordStep();
}

const GAP = 14;

/** 工具条的左上角：框的上面、和框左对齐；上面放不下就放到框的下面。area 是没被别的面板挡住的那块画布 */
export function toolbarPlace(box: Rectangle, bar: Vector, area: Rectangle, below = GAP): Vector {
  const x = Math.max(area.left, Math.min(box.left, area.right - bar.x));
  const above = box.top - GAP - bar.y;
  const under = box.bottom + below;
  return new Vector(x, above >= area.top ? above : under + bar.y <= area.bottom ? under : area.top);
}

function moveToNodes(bar: HTMLElement, project: Project, { nodes, isEditing }: Shown) {
  const canvas = project.canvas.element.getBoundingClientRect();
  const scale = project.canvas.viewToClientScale();
  const insets = getViewInsets(project);
  const left = canvas.left + insets.left * scale.x + 12;
  const right = canvas.right - insets.right * scale.x - 12;
  const top = canvas.top + (getNameEdges(project)?.top ?? 0) * scale.y + 8;
  const area = new Rectangle(new Vector(left, top), new Vector(right - left, canvas.bottom - 56 - top));
  const view = project.renderer.transformWorld2View(
    Rectangle.getBoundingRectangle(nodes.map((node) => node.rectangle)),
  );
  const box = new Rectangle(
    project.canvas.viewToClient(view.location),
    new Vector(view.width * scale.x, view.height * scale.y),
  );
  const isInSight = box.isCollideWith(area);
  // 正在改字时，框下面还有一行提示
  const { x, y } = toolbarPlace(box, new Vector(bar.offsetWidth, bar.offsetHeight), area, isEditing ? 40 : GAP);
  bar.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  bar.style.visibility = isInSight ? "visible" : "hidden";
}

/** 回看历史的白板不能改，不显示 */
export function TextNodeToolbar({ project }: { project: Project }) {
  return project instanceof LookbackBoard ? null : <Toolbar project={project} />;
}

const keepFocus = (event: Event) => event.preventDefault();

function Toolbar({ project }: { project: Project }) {
  const { t } = useTranslation("research", { keyPrefix: "textNodeToolbar" });
  const [shown, setShown] = useState<Shown | null>(null);
  const [isChoosing, setChoosing] = useState(false);
  const latest = useRef<Shown | null>(null);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const follow = () => {
      frame = requestAnimationFrame(follow);
      const next = readTextNodeSelection(project);
      if (!isSame(latest.current, next)) {
        latest.current = next;
        setShown(next);
        if (!next) setChoosing(false);
      }
      if (next && bar.current) moveToNodes(bar.current, project, next);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [project]);

  // 刚显示出来、按钮多了少了，都要马上摆好，不能先在别处闪一下
  useLayoutEffect(() => {
    if (shown && bar.current) moveToNodes(bar.current, project, shown);
  }, [project, shown]);

  if (!shown) return null;
  const { CollideBoxSelected } = project.stageStyleManager.currentStyle;
  const levelName = LEVELS.find(({ level }) => level === shown.level)?.name ?? "mixed";
  // 白板可能因为打开了别的窗口暂停了渲染，改完要让它马上重画
  const act = (action: () => void) => () => {
    action();
    project.loop();
  };

  return (
    // 按下时不抢焦点：正在改字的话，点工具条不能让它结束
    <div
      ref={bar}
      role="toolbar"
      aria-label={t("title")}
      className="pg-board-bar pointer-events-auto invisible fixed top-0 left-0 z-10 flex items-center gap-0.5 p-[5px] text-[14px] select-none"
      onMouseDown={(event) => event.preventDefault()}
    >
      <TooltipProvider>
        <Popover open={isChoosing} onOpenChange={setChoosing}>
          <PopoverTrigger asChild>
            <Button variant="ghost" aria-label={t("level")} className={cn(TOOL, "gap-1.5 px-2.5 has-[>svg]:px-2.5")}>
              {t(levelName)}
              <ChevronDown className="size-3.5" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            alignOffset={-5}
            sideOffset={12}
            className="border-border/70 w-[260px] rounded-xl p-1.5 shadow-lg"
            onOpenAutoFocus={keepFocus}
            onCloseAutoFocus={keepFocus}
          >
            {LEVELS.map(({ level, name, mark }) => (
              <button
                key={name}
                type="button"
                aria-pressed={level === shown.level}
                className="hover:bg-accent flex h-12 w-full cursor-pointer items-center justify-between rounded-lg px-3.5"
                style={
                  level === shown.level
                    ? { backgroundColor: CollideBoxSelected.toNewAlpha(0.12).toString() }
                    : undefined
                }
                onClick={act(() => {
                  setChoosing(false);
                  changeTextNodeLines(project, (lines) => lines.map((line) => withHeading(line, level)), "first");
                })}
              >
                <span
                  className={level ? "font-bold" : undefined}
                  style={{ fontSize: 16 * (level ? HEADINGS[level].size : 1) }}
                >
                  {t(name)}
                </span>
                <span className="text-muted-foreground text-sm">{mark}</span>
              </button>
            ))}
          </PopoverContent>
        </Popover>
        <Tool
          label={t("list")}
          pressed={shown.isList}
          onClick={act(() => changeTextNodeLines(project, (lines) => withList(lines, !shown.isList)))}
        >
          <List />
        </Tool>
        <Divider />
        {COLORS.map(({ name, color }) => {
          const look = cardLook(project.stageStyleManager.currentStyle, color);
          const isCurrent = shown.color === colorKey(color);
          return (
            <Tool
              key={name}
              label={t(name)}
              pressed={isCurrent}
              className="aria-pressed:bg-transparent"
              onClick={act(() => project.stageObjectColorManager.setSelectedStageObjectColor(color.clone()))}
            >
              <span
                className="size-5 rounded-full border [corner-shape:round]!"
                style={{
                  backgroundColor: look.fill.toString(),
                  borderColor: look.border.toString(),
                  boxShadow: isCurrent
                    ? `0 0 0 2px var(--background), 0 0 0 4px ${CollideBoxSelected.toNewAlpha(1).toString()}`
                    : undefined,
                }}
              />
            </Tool>
          );
        })}
        <Divider />
        {shown.canSplit && (
          <Button
            variant="ghost"
            className={cn(TOOL, "px-2.5")}
            onClick={act(() => {
              const [node] = shown.nodes;
              textNodeEditorOf(node)?.finish();
              splitTextNode(project, node);
            })}
          >
            {t("split")}
          </Button>
        )}
        {/* 选中的框会自动带进聊天框 */}
        <Tool
          label={t("askAi")}
          onClick={() => void import("@/sub/AIWindow").then(({ default: AIWindow }) => AIWindow.open())}
        >
          <Sparkle />
        </Tool>
        <Tool
          label={t("more")}
          onClick={(event) => {
            const { left, bottom } = event.currentTarget.getBoundingClientRect();
            project.emit("contextmenu", new Vector(left, bottom + 8));
          }}
        >
          <Ellipsis />
        </Tool>
      </TooltipProvider>
    </div>
  );
}

const TOOL =
  "text-foreground hover:bg-accent dark:hover:bg-accent h-8 min-w-8 rounded-[7px] p-0 text-[14px] font-normal has-[>svg]:px-0 [&_svg]:stroke-[1.75] [&_svg:not([class*='size-'])]:size-[17px]";

function Tool({
  label,
  pressed,
  className,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  className?: string;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger>
        <Button
          variant="ghost"
          aria-label={label}
          aria-pressed={pressed}
          className={cn(TOOL, "aria-pressed:bg-foreground/[0.075]", className)}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

function Divider() {
  return <span className="bg-border mx-1 h-5 w-px shrink-0" />;
}
