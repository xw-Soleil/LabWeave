import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { Project } from "@/core/Project";
import { ACTIVITY_MARKS, noteCardMarks } from "@/core/research/ActivityLog";
import { BOARD_MENU } from "@/core/research/BoardContextMenu";
import {
  edgeLabelFontSize,
  selectedLabeledEdges,
  setSelectedEdgeLabelFontSize,
  stepSelectedEdgeLabelFontSize,
} from "@/core/research/EdgeLabelFontSize";
import { refreshFileCard, resolveFileCardPath } from "@/core/research/FileCardFactory";
import { editImageCardCaption } from "@/core/research/ImageCardCaption";
import { editImageLabel, imageLabelCorners, setImageLabelCorner } from "@/core/research/ImageLabel";
import { moveSelectedOutOfSection, selectedEntitiesInSection } from "@/core/research/SectionMembership";
import { KeyBindsUI } from "@/core/service/controlService/shortcutKeysEngine/KeyBindsUI";
import { allKeyBinds } from "@/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister";
import { TextNodeSmartTools } from "@/core/service/dataManageService/textNodeSmartTools";
import { ColorManager } from "@/core/service/feedbackService/ColorManager";
import { Settings } from "@/core/service/Settings";
import { FileCardNode } from "@/core/stage/stageObject/entity/FileCardNode";
import { ImageNode, rotateSelectedImageNodes } from "@/core/stage/stageObject/entity/ImageNode";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";
import { TextNode, type TextNodeAlign } from "@/core/stage/stageObject/entity/TextNode";
import { activeResourceTabAtom } from "@/state";
import BoardExportWindow from "@/sub/BoardExportWindow";
import ColorPaletteWindow from "@/sub/ColorPaletteWindow";
import ColorWindow from "@/sub/ColorWindow";
import { cn } from "@/utils/cn";
import { formatMenuShortcut } from "@/utils/keyDisplay";
import { Color } from "@graphif/data-structures";
import { open } from "@tauri-apps/plugin-shell";
import { useAtom } from "jotai";
import {
  AArrowDown,
  AArrowUp,
  ALargeSmall,
  AlignCenter,
  AlignCenterHorizontal,
  AlignLeft,
  AlignRight,
  Bold,
  Captions,
  Check,
  ChevronDown,
  CircleDot,
  Ellipsis,
  ExternalLink,
  FileImage,
  Flag,
  ImageIcon,
  ListTodo,
  Minimize2,
  Minus,
  MoveHorizontal,
  MoveRight,
  Network,
  Palette,
  PenLine,
  Pipette,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Slash,
  Spline,
  SquareDashed,
  SunMedium,
  Target,
  Type,
  Ungroup,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import KeyTooltip from "./key-tooltip";
import { Button } from "./ui/button";

// 简化色盘：红绿各有低饱和度行 + 高饱和度行，其余色系各4个 + 黑白灰
// 排列：grid-cols-4，每行4个色块
const SIMPLE_PALETTE: Color[] = [
  // 红（低饱和度，亮→暗）
  new Color(235, 205, 205),
  new Color(200, 145, 145),
  new Color(155, 85, 85),
  new Color(100, 45, 45),
  // 红（高饱和度，亮→暗）
  new Color(240, 160, 155),
  new Color(210, 80, 75),
  new Color(150, 35, 30),
  new Color(47, 14, 15),
  // 橙
  new Color(235, 215, 195),
  new Color(210, 170, 130),
  new Color(165, 120, 80),
  new Color(110, 75, 45),
  // 黄
  new Color(235, 230, 190),
  new Color(210, 200, 120),
  new Color(165, 150, 60),
  new Color(110, 95, 30),
  // 绿（低饱和度，亮→暗）
  new Color(200, 225, 200),
  new Color(135, 185, 135),
  new Color(80, 140, 80),
  new Color(40, 85, 40),
  // 绿（高饱和度，亮→暗）
  new Color(155, 220, 140),
  new Color(90, 165, 75),
  new Color(65, 101, 57),
  new Color(30, 55, 25),
  // 青
  new Color(195, 225, 225),
  new Color(120, 180, 180),
  new Color(65, 130, 130),
  new Color(30, 80, 80),
  // 蓝
  new Color(200, 210, 235),
  new Color(130, 150, 200),
  new Color(70, 95, 160),
  new Color(35, 50, 105),
  // 紫
  new Color(220, 205, 235),
  new Color(170, 140, 205),
  new Color(115, 80, 160),
  new Color(65, 40, 105),
  // 消色
  new Color(255, 255, 255),
  new Color(180, 180, 180),
  new Color(90, 90, 90),
  new Color(0, 0, 0),
];

// 色盘横着排：一列一个色系，从上到下由浅到深（和常见软件的色板一个方向），不再是窄窄一竖条
const PALETTE_GRID = "grid w-fit grid-flow-col grid-rows-4 gap-0.5 bg-transparent!";
// 细边是给白色和很浅的颜色用的，不然在菜单的底色上看不出这一格
const PALETTE_SWATCH = "size-4 rounded-[3px] border border-black/10 -outline-offset-1 dark:border-white/15";

const Content = ContextMenuContent;
const Item = ContextMenuItem;
const Separator = ContextMenuSeparator;
const Sub = ContextMenuSub;
const SubTrigger = ContextMenuSubTrigger;
const SubContent = ContextMenuSubContent;

/** 一段一段的菜单项拼起来，段和段之间放分隔线；一项都没有的段连分隔线一起略掉 */
function separated(groups: ReactNode[][]): ReactNode[] {
  return groups
    .map((group) => group.filter((item) => item !== null && item !== undefined && item !== false))
    .filter((group) => group.length > 0)
    .flatMap((group, index) => (index === 0 ? group : [<Separator key={`separator-${index}`} />, ...group]));
}

/**
 * 菜单里不是菜单项的一行：左边图标和名字跟普通菜单项对齐，右边放控件。
 * 点里面的控件不关菜单，可以看着白板连着调；菜单会把字母键当成「跳到某一项」、方向键当成换项，这一行里的键盘输入不往上传。
 */
function ToolRow({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div
      className="flex items-center gap-2 px-2 py-1 [&>svg]:size-4 [&>svg]:shrink-0"
      onKeyDown={(event) => event.stopPropagation()}
    >
      {icon}
      <span className="flex-1 text-sm">{label}</span>
      {children}
    </div>
  );
}

/**
 * 字号这一行（照 Word）：一个显示当前字号的框，能直接填数字，点箭头展开常用字号；旁边两个按钮一档一档调。
 * 选中的几个对象字号不一样时框里留空。文本节点和连线标注共用这一行，各自传读写的办法；
 * 只有文本节点的「大一档 / 小一档」有快捷键，所以只有它的按钮提示快捷键。
 */
function FontSizeRow({
  project,
  label,
  readSizes,
  onSet,
  onStep,
  shortcuts = false,
}: {
  project: Project;
  label: string;
  readSizes: () => number[];
  onSet: (size: number) => void;
  onStep: (direction: "increase" | "decrease") => void;
  shortcuts?: boolean;
}) {
  const { t } = useTranslation("contextMenu");
  const [, redraw] = useState(0);
  const [listOpen, setListOpen] = useState(false);
  const [draft, setDraft] = useState<string>();
  const sizes = new Set(readSizes());
  const shared = sizes.size === 1 ? [...sizes][0] : undefined;
  const apply = (change: () => void) => {
    project.controller.resetCountdownTimer();
    change();
    setDraft(undefined);
    redraw((count) => count + 1);
  };
  const commit = () => {
    const size = Number(draft);
    // 半截数字（想填 48 才敲了个 4）不当真
    if (draft !== undefined && Number.isFinite(size) && size >= 6 && size <= 512) {
      apply(() => onSet(size));
    } else setDraft(undefined);
  };
  const stepButton = (direction: "increase" | "decrease") => {
    const keyId = direction === "increase" ? "increaseFontSize" : "decreaseFontSize";
    const button = (
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label={t(keyId)}
        title={shortcuts ? undefined : t(keyId)}
        onClick={() => apply(() => onStep(direction))}
      >
        {direction === "increase" ? <AArrowUp /> : <AArrowDown />}
      </Button>
    );
    return shortcuts ? <KeyTooltip keyId={keyId}>{button}</KeyTooltip> : button;
  };
  return (
    <>
      <ToolRow icon={<ALargeSmall />} label={label}>
        <div className="border-input focus-within:border-ring flex h-7 items-center rounded-md border">
          <input
            aria-label={label}
            inputMode="numeric"
            className="w-9 bg-transparent pl-1.5 text-center text-sm tabular-nums outline-none"
            value={draft ?? shared ?? ""}
            placeholder="—"
            onChange={(event) => setDraft(event.target.value.replace(/[^\d.]/g, ""))}
            onFocus={(event) => event.target.select()}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") commit();
              else if (event.key === "Escape") setDraft(undefined);
            }}
          />
          <button
            type="button"
            aria-label={t("fontSizeList")}
            title={t("fontSizeList")}
            aria-expanded={listOpen}
            className="text-muted-foreground hover:text-foreground flex h-full cursor-pointer items-center px-1"
            onClick={() => setListOpen((open) => !open)}
          >
            <ChevronDown className={cn("size-3.5 transition-transform", listOpen && "rotate-180")} />
          </button>
        </div>
        {stepButton("increase")}
        {stepButton("decrease")}
      </ToolRow>
      {listOpen && (
        <div className="grid grid-cols-6 gap-0.5 px-2 pb-1" onKeyDown={(event) => event.stopPropagation()}>
          {TextNode.FONT_SIZES.map((size) => (
            <button
              key={size}
              type="button"
              aria-pressed={size === shared}
              className={cn(
                "hover:bg-accent cursor-pointer rounded px-1 py-1 text-xs tabular-nums",
                size === shared && "bg-accent font-medium",
              )}
              onClick={() => apply(() => onSet(size))}
            >
              {size}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

const TEXT_ALIGNS = [
  { align: "left", icon: AlignLeft, label: "textAlignLeft" },
  { align: "center", icon: AlignCenter, label: "textAlignCenter" },
  { align: "right", icon: AlignRight, label: "textAlignRight" },
] as const;

/** 文本对齐这一行：左、中、右三个按钮，当前的那个按下去。选中的几个节点对齐方式不一样时都不按下 */
function TextAlignRow({ project, nodes }: { project: Project; nodes: TextNode[] }) {
  const { t } = useTranslation("contextMenu");
  const [, redraw] = useState(0);
  const shared: TextNodeAlign | undefined = nodes.every((node) => node.textAlign === nodes[0].textAlign)
    ? nodes[0].textAlign
    : undefined;
  return (
    <ToolRow icon={<AlignLeft />} label={t("textAlign")}>
      <div className="flex gap-0.5">
        {TEXT_ALIGNS.map(({ align, icon: Icon, label }) => (
          <Button
            key={align}
            variant={shared === align ? "secondary" : "ghost"}
            size="icon"
            className="size-7"
            aria-label={t(label)}
            title={t(label)}
            aria-pressed={shared === align}
            onClick={() => {
              project.controller.resetCountdownTimer();
              TextNodeSmartTools.setSelectedTextNodesAlign(project, align);
              redraw((count) => count + 1);
            }}
          >
            <Icon />
          </Button>
        ))}
      </div>
    </ToolRow>
  );
}

/**
 * 白板的右键菜单。只有这一份，顺序固定：先是剪切复制粘贴，再是选中的东西自己的项（文字、图片、分组框、连线各一段），
 * 然后标记和颜色、排版、分组、更多。空白处右键是另一份短的。哪些命令在哪一段见 core/research/BoardContextMenu.ts。
 */
export default function MyContextMenuContent() {
  const [tab] = useAtom(activeResourceTabAtom);
  const p = tab instanceof Project ? tab : undefined;
  const { t } = useTranslation("contextMenu");
  const { t: tResearch } = useTranslation("research");

  const [userColorList, setUserColorList] = useState<Color[]>([]);
  useEffect(() => {
    ColorManager.getUserEntityFillColors().then(setUserColorList);
    const unsub = ColorManager.subscribe(() => {
      ColorManager.getUserEntityFillColors().then(setUserColorList);
    });
    return unsub;
  }, []);

  if (!p) return <></>;

  /** 一条快捷键命令做成的菜单项。它自己的出现条件不成立时不显示；always 的（剪切复制粘贴这类）改成置灰 */
  const command = (id: string, options: { always?: boolean; destructive?: boolean } = {}): ReactNode => {
    const definition = allKeyBinds.find((keyBind) => keyBind.id === id);
    const bound = KeyBindsUI.getUIKeyBind(id);
    const keyBind = bound ?? definition;
    if (!keyBind) return null;
    const enabled = definition?.when(p) !== false;
    if (!enabled && !options.always) return null;
    const Icon = definition?.icon;
    const shortcut = bound ? formatMenuShortcut(bound.key) : undefined;
    return (
      <Item
        key={id}
        disabled={!enabled}
        variant={options.destructive ? "destructive" : "default"}
        onSelect={() => {
          keyBind.onPress(p);
          if (keyBind.onRelease) setTimeout(() => keyBind.onRelease?.(p), 100);
        }}
      >
        {Icon && <Icon />}
        {t(`command.${id}`)}
        {shortcut && <ContextMenuShortcut>{shortcut}</ContextMenuShortcut>}
      </Item>
    );
  };
  const commands = (ids: readonly string[]) => ids.map((id) => command(id));

  /** 子菜单；里面一项都不出现时整个不显示 */
  const submenu = (id: string, label: string, icon: ReactNode, ...groups: ReactNode[][]): ReactNode => {
    const content = separated(groups);
    if (content.length === 0) return null;
    return (
      <Sub key={id}>
        <SubTrigger>
          {icon}
          {t(`sub.${label}`)}
        </SubTrigger>
        <SubContent>{content}</SubContent>
      </Sub>
    );
  };

  /** 开关项：图标照旧在左边，开着时右边打勾（不用带缩进的勾选项，免得这一段比别的段缩进一格） */
  const toggle = (id: string, icon: ReactNode, label: string, checked: boolean, onSelect: () => void): ReactNode => (
    <Item key={id} role="menuitemcheckbox" aria-checked={checked} onSelect={onSelect}>
      {icon}
      {label}
      {checked && <Check className="ml-auto" />}
    </Item>
  );

  const swatches = (colors: Color[], pick: (color: Color, preview: boolean) => void, className: string) =>
    colors.map((color) => (
      <div
        key={color.toString()}
        className={cn("hover:outline-accent-foreground shrink-0 hover:outline-2", className)}
        style={{ backgroundColor: color.toString() }}
        onMouseEnter={() => {
          if (!Settings.colorPanelMouseEnterPreview) return;
          p.controller.resetCountdownTimer();
          pick(color, true);
        }}
        onClick={() => {
          p.controller.resetCountdownTimer();
          pick(color, false);
        }}
      />
    ));

  const colorMenu = (): ReactNode => {
    if (!p.stageManager.getSelectedStageObjects().some((it) => "color" in it)) return null;
    const pick = (color: Color, preview: boolean) =>
      p.stageObjectColorManager.setSelectedStageObjectColor(color, preview);
    return (
      <Sub key="color">
        <SubTrigger>
          <Palette />
          {t("sub.color")}
        </SubTrigger>
        <SubContent>
          <Item onClick={() => pick(Color.Transparent, false)}>
            <Slash />
            {t("colorNone")}
          </Item>
          {userColorList.length > 0 && (
            <Item className="bg-transparent! p-0">
              <div
                className="flex w-54 flex-row gap-0 overflow-x-hidden whitespace-nowrap"
                onWheelCapture={(event) => {
                  event.stopPropagation();
                  event.currentTarget.scrollLeft += event.deltaY;
                }}
              >
                {swatches(userColorList, pick, "size-3 -outline-offset-1")}
              </div>
            </Item>
          )}
          <Item className={PALETTE_GRID}>{swatches(SIMPLE_PALETTE, pick, PALETTE_SWATCH)}</Item>
          <Item onClick={() => pick(new Color(11, 45, 14, 0), false)}>
            <SquareDashed />
            {t("colorTransparent")}
          </Item>
          <Separator />
          <Item onClick={() => ColorWindow.open()}>
            <Pipette />
            {t("colorMore")}
          </Item>
          <Item onClick={() => ColorPaletteWindow.open()}>
            <Palette />
            {t("colorUsage")}
          </Item>
          {submenu("colorAdjust", "colorAdjust", <SunMedium />, commands(BOARD_MENU.colorAdjust))}
        </SubContent>
      </Sub>
    );
  };

  const penColorMenu = (): ReactNode => {
    const pick = (color: Color) => (Settings.autoFillPenStrokeColor = color.toArray());
    return (
      <Sub key="penColor">
        <SubTrigger>
          <PenLine />
          {t("sub.penColor")}
        </SubTrigger>
        <SubContent>
          <Item onClick={() => pick(Color.Transparent)}>
            <Slash />
            {t("colorNone")}
          </Item>
          <Item className={PALETTE_GRID}>{swatches(SIMPLE_PALETTE, pick, PALETTE_SWATCH)}</Item>
          <Separator />
          <Item onClick={() => ColorWindow.open()}>
            <Pipette />
            {t("colorMore")}
          </Item>
        </SubContent>
      </Sub>
    );
  };

  if (p.stageManager.getSelectedStageObjects().length === 0) {
    return (
      <Content>
        {separated([
          [command("paste", { always: true }), command("selectAll")],
          commands(BOARD_MENU.create),
          BOARD_MENU.history.map((id) => command(id, { always: true })),
          [
            p.stage.length > 0 && (
              <Item key="exportBoard" onSelect={() => BoardExportWindow.open(p, "all")}>
                <FileImage />
                {t("exportBoard")}
              </Item>
            ),
          ],
          [Settings.mouseLeftMode === "draw" && penColorMenu()],
        ])}
      </Content>
    );
  }

  const selected = p.stageManager.getSelectedEntities();
  const textNodes = selected.filter((entity): entity is TextNode => entity instanceof TextNode);
  const imageNodes = selected.filter((entity): entity is ImageNode => entity instanceof ImageNode);
  const labeledEdges = selectedLabeledEdges(p);
  const manualSections = selected.filter(
    (entity): entity is Section => entity instanceof Section && entity.hasManualBounds,
  );
  const single = selected.length === 1 ? selected[0] : undefined;
  const fileCard = single instanceof FileCardNode ? single : undefined;
  // PDF 里框下来的图也算图片卡片，可以写说明
  const imageCard = fileCard?.canCaption ? fileCard : undefined;
  const picture = Settings.protectingPrivacy
    ? undefined
    : single instanceof ImageNode || single instanceof SvgNode
      ? single
      : imageCard;
  const allBold = textNodes.every((node) => node.isBold());
  const allFixedWidth = textNodes.every((node) => node.sizeAdjust === "manual");
  const canRotateImages = imageNodes.some((node) => node.canRotate());

  return (
    <Content>
      {separated([
        [
          command("cut", { always: true }),
          command("copy", { always: true }),
          selected.length > 0 && (
            <Item key="copyAsImage" onSelect={() => void p.copyEngine.copyAsImage()}>
              <ImageIcon />
              {t("copyAsImage")}
            </Item>
          ),
          command("paste", { always: true }),
          command("deleteSelectedStageObjects", { always: true, destructive: true }),
        ],
        [
          fileCard && (
            <Item
              key="openSystem"
              onClick={() => void open(resolveFileCardPath(p, fileCard)).catch((error) => toast.error(String(error)))}
            >
              <ExternalLink />
              {tResearch("document.openSystem")}
            </Item>
          ),
          fileCard?.fileKind === "pdf" && !fileCard.pdfPage && (
            <Item key="refreshCard" onClick={() => void refreshFileCard(p, fileCard)}>
              <RefreshCw />
              {tResearch("card.refresh")}
            </Item>
          ),
          picture && (
            <Item key="imageLabel" onSelect={() => setTimeout(() => void editImageLabel(p, picture), 120)}>
              <Type />
              {tResearch(picture.imageLabel ? "card.imageLabel.edit" : "card.imageLabel.add")}
            </Item>
          ),
          picture?.imageLabel && (
            <Sub key="imageLabelCorner">
              <SubTrigger>
                <MoveHorizontal />
                {tResearch("card.imageLabel.position")}
              </SubTrigger>
              <SubContent>
                {imageLabelCorners.map((corner) => (
                  <Item key={corner} onSelect={() => setImageLabelCorner(p, picture, corner)}>
                    {tResearch(`card.imageLabel.${corner}`)}
                    {picture.imageLabelCorner === corner && <Check className="ml-auto" />}
                  </Item>
                ))}
              </SubContent>
            </Sub>
          ),
          imageCard && (
            // 等菜单收起、焦点还回去以后再开输入框，不然输入框刚出来就失去焦点，等于没开
            <Item key="caption" onClick={() => setTimeout(() => void editImageCardCaption(p, imageCard), 120)}>
              <Captions />
              {tResearch(imageCard.caption ? "card.caption.editMenu" : "card.caption.menu")}
            </Item>
          ),
        ],
        textNodes.length > 0
          ? [
              <FontSizeRow
                key="fontSize"
                project={p}
                label={t("fontSize")}
                readSizes={() => textNodes.map((node) => node.getFontSize())}
                onSet={(size) => TextNodeSmartTools.setSelectedTextNodesFontSize(p, size)}
                onStep={(direction) => TextNodeSmartTools.stepSelectedTextNodesFontSize(p, direction)}
                shortcuts
              />,
              <TextAlignRow key="textAlign" project={p} nodes={textNodes} />,
              toggle("bold", <Bold />, t("toggleBold"), allBold, () =>
                TextNodeSmartTools.toggleSelectedTextNodesBold(p),
              ),
              toggle("fixedWidth", <MoveHorizontal />, t("fixedWidth"), allFixedWidth, () =>
                TextNodeSmartTools.setSelectedTextNodesFixedWidth(p, !allFixedWidth),
              ),
              submenu("textBorder", "border", <SquareDashed />, commands(BOARD_MENU.textBorder)),
            ]
          : [],
        imageNodes.length > 0
          ? [
              <Item key="rotateRight" disabled={!canRotateImages} onSelect={() => rotateSelectedImageNodes(p, "cw")}>
                <RotateCw />
                {t("rotateClockwise90")}
              </Item>,
              <Item key="rotateLeft" disabled={!canRotateImages} onSelect={() => rotateSelectedImageNodes(p, "ccw")}>
                <RotateCcw />
                {t("rotateCounterClockwise90")}
              </Item>,
            ]
          : [],
        [
          ...commands(BOARD_MENU.section),
          manualSections.length > 0 && (
            <Item
              key="fitSection"
              onSelect={() => {
                for (const section of manualSections) section.fitToContent();
                p.historyManager.recordStep();
              }}
            >
              <Minimize2 />
              {t("fitSectionToContent")}
            </Item>
          ),
          submenu("sectionBorder", "border", <SquareDashed />, commands(BOARD_MENU.sectionBorder)),
        ],
        commands(BOARD_MENU.link),
        [
          labeledEdges.length > 0 && (
            <FontSizeRow
              key="edgeLabelFontSize"
              project={p}
              label={t("edgeLabelFontSize")}
              readSizes={() => labeledEdges.map(edgeLabelFontSize)}
              onSet={(size) => setSelectedEdgeLabelFontSize(p, size)}
              onStep={(direction) => stepSelectedEdgeLabelFontSize(p, direction)}
            />
          ),
          submenu("edgeLine", "lineStyle", <Minus />, commands(BOARD_MENU.edgeLine)),
          submenu("edgeArrow", "arrow", <MoveRight />, commands(BOARD_MENU.edgeArrow)),
          submenu("edgeSource", "sourceAnchor", <CircleDot />, commands(BOARD_MENU.edgeSource)),
          submenu("edgeTarget", "targetAnchor", <Target />, commands(BOARD_MENU.edgeTarget)),
          ...commands(BOARD_MENU.edge),
        ],
        [
          submenu("undirectedArrow", "arrow", <MoveRight />, commands(BOARD_MENU.undirectedArrow)),
          ...commands(BOARD_MENU.undirected),
        ],
        [
          // 给选中的卡片或分组框添一项任务：打开右侧栏的「任务」页签，输入框跟着选中的走，记下的那一条就关联到它们
          selected.length > 0 && (
            // 等菜单收起、焦点还回去以后再把光标放进输入框，不然刚放进去就被抢走
            <Item
              key="addTask"
              onClick={() =>
                setTimeout(
                  () =>
                    void import("@/core/research/TaskPanel")
                      .then(({ openTaskPanel }) => openTaskPanel())
                      .catch((error) => toast.error(String(error))),
                  120,
                )
              }
            >
              <ListTodo />
              {tResearch("nodeRecord.tasks.add")}
            </Item>
          ),
          // 给选中的卡片记一笔：做阶段小结时，标过的会优先写进去。只记在活动记录里，卡片本身不变
          selected.length > 0 && (
            <Sub key="mark">
              <SubTrigger>
                <Flag />
                {tResearch("activityLog.mark.menu")}
              </SubTrigger>
              <SubContent>
                {ACTIVITY_MARKS.map((mark) => (
                  <Item
                    key={mark}
                    onClick={() => {
                      if (noteCardMarks(p, selected, mark)) {
                        toast.success(
                          tResearch("activityLog.mark.done", {
                            mark: tResearch(`activityLog.mark.${mark}`),
                            count: selected.length,
                          }),
                        );
                      } else toast.warning(tResearch("activityLog.mark.outside"));
                    }}
                  >
                    {tResearch(`activityLog.mark.${mark}`)}
                  </Item>
                ))}
              </SubContent>
            </Sub>
          ),
          selected.length > 0 && command("changeTagBySelected"),
          colorMenu(),
        ],
        selected.length > 0
          ? [
              submenu(
                "align",
                "align",
                <AlignCenterHorizontal />,
                commands(BOARD_MENU.align),
                commands(BOARD_MENU.distribute),
                commands(BOARD_MENU.pack),
                [textNodes.length > 1 && submenu("width", "width", <MoveHorizontal />, commands(BOARD_MENU.width))],
              ),
              submenu("layout", "layout", <Network />, commands(BOARD_MENU.layout), commands(BOARD_MENU.arrange)),
              submenu("connect", "connect", <Spline />, commands(BOARD_MENU.connect), commands(BOARD_MENU.connectMore)),
            ]
          : [],
        [
          selected.length > 0 && command("packEntityToSection"),
          selectedEntitiesInSection(p).length > 0 && (
            <Item key="moveOutOfSection" onSelect={() => moveSelectedOutOfSection(p)}>
              <Ungroup />
              {t("moveOutOfSection")}
            </Item>
          ),
        ],
        [
          selected.length > 0 && (
            <Item key="exportSelection" onSelect={() => BoardExportWindow.open(p, "selected")}>
              <FileImage />
              {t("exportSelection")}
            </Item>
          ),
        ],
        [
          submenu(
            "more",
            "more",
            <Ellipsis />,
            commands(BOARD_MENU.moreText),
            commands(BOARD_MENU.moreConvert),
            commands(BOARD_MENU.moreImage),
          ),
        ],
      ])}
    </Content>
  );
}
