import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import KeyBind from "@/components/ui/key-bind";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { keyBindI18nKey, RESEARCH_KEYBIND_IDS } from "@/core/research/ResearchMenu";
import { KeyBindsUI } from "@/core/service/controlService/shortcutKeysEngine/KeyBindsUI";
import { allKeyBinds, getKeyBindTypeById } from "@/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister";
import Fuse from "fuse.js";
import { AlertCircle, AlignStartVertical, Focus, LineSquiggle, TextCursorInput } from "lucide-react";

import { transEmacsKeyWinToMac } from "@/utils/emacs";
import { formatKeyBindSequenceToString } from "@/utils/keyDisplay";
import { isMac } from "@/utils/platform";
import { ToggleRight } from "lucide-react";
import {
  AppWindow,
  Dot,
  FileOutput,
  FileQuestion,
  Image,
  Keyboard,
  KeyboardOff,
  MousePointer,
  Move,
  Network,
  PanelsTopLeft,
  RotateCw,
  Scan,
  Search as SearchIcon,
  SendToBack,
  Spline,
  Split,
  SquareAsterisk,
  SquareDashed,
  SquareRoundCorner,
  SquareStack,
  SunMoon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

interface KeyBindData {
  id: string;
  key: string;
  isEnabled: boolean;
}

const commonShortcuts = [
  "newResearchWorkspace",
  "researchFocusWorkspace",
  "researchToggleFileManager",
  "researchToggleAIChat",
  "researchQuickCapture",
  "saveFile",
  "undo",
  "redo",
];

// 使用已经完成平台键位转换和旧版本迁移的配置，避免设置窗口再逐项读取磁盘。
function readShortcuts(): KeyBindData[] {
  return allKeyBinds
    .filter((kb) => !kb.isGlobal)
    .map((kb) => {
      const active = KeyBindsUI.getUIKeyBind(kb.id);
      return {
        id: kb.id,
        key: active?.key ?? (isMac ? transEmacsKeyWinToMac(kb.defaultKey) : kb.defaultKey),
        isEnabled: active?.isEnabled ?? kb.defaultEnabled !== false,
      };
    });
}

export default function KeyBindsPage() {
  const [data, setData] = useState(readShortcuts);
  const [currentGroup, setCurrentGroup] = useState("search");
  const [searchKeyword, setSearchKeyword] = useState("");
  const [conflictDialogOpen, setConflictDialogOpen] = useState(false);
  const [currentConflicts, setCurrentConflicts] = useState<KeyBindData[]>([]);
  const [currentConflictKey, setCurrentConflictKey] = useState("");
  const { t } = useTranslation("keyBinds");
  const { t: t2 } = useTranslation("keyBindsGroup");
  const { t: ui } = useTranslation("research", { keyPrefix: "settings.shortcuts" });

  const resetOptions = [
    { id: "resetAll", reset: KeyBindsUI.resetAllKeyBinds, icon: RotateCw },
    { id: "resetKeys", reset: KeyBindsUI.resetAllKeyBindsValues, icon: Keyboard },
    { id: "resetEnabled", reset: KeyBindsUI.resetAllKeyBindsEnabledState, icon: ToggleRight },
  ] as const;

  const fuse = useMemo(
    () =>
      new Fuse(
        data.map((item) => ({
          ...item,
          displayKey: formatKeyBindSequenceToString(item.key, "+", ","),
          title: t(`${keyBindI18nKey(item.id)}.title`, { defaultValue: item.id }),
          description: t(`${keyBindI18nKey(item.id)}.description`, { defaultValue: "" }),
        })),
        { keys: ["id", "key", "displayKey", "title", "description"], useExtendedSearch: true },
      ),
    [data, t],
  );
  const query = searchKeyword.trim();
  const searchResult = query
    ? fuse.search(query).map(({ item }) => item.id)
    : commonShortcuts.filter((id) => data.some((item) => item.id === id));
  const getUnGroupedKeys = () =>
    data.filter((item) => !shortcutKeysGroups.some((group) => group.keys.includes(item.id))).map((item) => item.id);

  // 判断两个快捷键是否重叠（完全相同，或一方是另一方的序列前缀，如 "q" 与 "q e"）
  const isKeyOverlap = (key1: string, key2: string) => {
    if (key1 === key2) return true;
    // 序列快捷键：一方是另一方的前缀则重叠（先按 q 再按 e 与 单按 q 会冲突）
    return key2.startsWith(key1 + " ") || key1.startsWith(key2 + " ");
  };

  // 检测快捷键冲突（含完全一致 + 序列前缀重叠）
  // 持续型与序列型监听路径不同，互不冲突，只在同类型之间检测
  const detectKeyConflicts = (targetKey: string, targetId: string) => {
    const targetKeyBind = allKeyBinds.find((kb) => kb.id === targetId);
    const targetIsContinuous = targetKeyBind?.isContinuous ?? false;
    return data.filter((item) => {
      if (item.id === targetId) return false;
      if (!item.isEnabled) return false;
      const itemKeyBind = allKeyBinds.find((kb) => kb.id === item.id);
      const itemIsContinuous = itemKeyBind?.isContinuous ?? false;
      // 不同类型不冲突
      if (targetIsContinuous !== itemIsContinuous) return false;
      return isKeyOverlap(item.key, targetKey);
    });
  };

  // 处理冲突提示点击
  const handleConflictClick = (conflicts: KeyBindData[], key: string) => {
    setCurrentConflicts(conflicts);
    setCurrentConflictKey(key);
    setConflictDialogOpen(true);
  };

  const allGroups = [
    ...shortcutKeysGroups.map((group) => ({
      title: group.title,
      icon: group.icon,
      keys: group.keys,
      isOther: false,
    })),
    {
      title: "otherKeys",
      icon: <FileQuestion />,
      keys: getUnGroupedKeys(),
      isOther: true,
    },
  ];

  // 渲染快捷键项
  const renderKeyFields = (keys: string[]) =>
    keys.map((id) => {
      const keyBindData = data.find((item) => item.id === id);
      const keyBind = allKeyBinds.find((kb) => kb.id === id);
      const conflicts = keyBindData?.key && keyBindData.isEnabled ? detectKeyConflicts(keyBindData.key, id) : [];

      // 确定显示的图标
      const getKeyBindIcon = () => {
        // 如果 shortcutKeysRegister 里的 allKeyBinds 有定义图标，优先使用
        if (keyBind?.icon) {
          const IconComponent = keyBind.icon;
          return <IconComponent />;
        }
        // 未绑定快捷键
        if (!keyBindData?.key || keyBindData.key.trim() === "") {
          return <Dot />;
        }
        if (!keyBindData?.isEnabled) {
          return <KeyboardOff />;
        }
        if (keyBind?.isContinuous) {
          return <SquareAsterisk />;
        }
        const keyParts = keyBindData.key.trim().split(" ");
        if (keyParts.length > 1) {
          return <SquareStack />;
        } else {
          const hasModifiers = keyParts[0].includes("-");
          return hasModifiers ? <Keyboard /> : <SquareRoundCorner />;
        }
      };

      return (
        <Field
          key={id}
          icon={getKeyBindIcon()}
          title={t(`${keyBindI18nKey(id)}.title`, { defaultValue: id })}
          description={t(`${keyBindI18nKey(id)}.description`, { defaultValue: "" })}
          className="border-border/70 gap-1 rounded-none border-b px-1 py-3 text-[13px] last:border-0 [&>div:first-child]:flex-wrap [&>div:first-child>div:first-child]:flex-[1_1_200px] [&>div:first-child>div:nth-child(2)]:hidden"
          extra={
            conflicts.length > 0 && (
              <button
                type="button"
                className="bg-muted text-muted-foreground hover:text-foreground flex items-center gap-1 rounded-md px-2 py-1 text-xs"
                onClick={() => handleConflictClick(conflicts, keyBindData?.key || "")}
              >
                <AlertCircle className="size-3" />
                {ui("overlap", { count: conflicts.length })}
              </button>
            )
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={t("resetToDefault.title")}
                  className="text-muted-foreground hover:bg-accent rounded-md p-1 opacity-0 group-hover/field:opacity-100 focus-visible:opacity-100"
                  onClick={() => {
                    if (!keyBind) return;
                    const defaultValue = isMac ? transEmacsKeyWinToMac(keyBind.defaultKey) : keyBind.defaultKey;
                    setData((data) => data.map((item) => (item.id === id ? { ...item, key: defaultValue } : item)));
                    KeyBindsUI.changeOneUIKeyBind(id, defaultValue);
                  }}
                >
                  <RotateCw className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>
                <p>{t("resetToDefault.title")}</p>
              </TooltipContent>
            </Tooltip>
            <KeyBind
              key={keyBindData?.key}
              defaultValue={keyBindData?.key}
              isContinuous={keyBind?.isContinuous}
              onChange={(value) => {
                setData((data) =>
                  data.map((item) => {
                    if (item.id === id) {
                      return { ...item, key: value };
                    }
                    return item;
                  }),
                );
                const keyBindType = getKeyBindTypeById(id);
                if (keyBindType === "global") {
                  Dialog.confirm(ui("restart", { key: value }), "");
                } else {
                  KeyBindsUI.changeOneUIKeyBind(id, value);
                }
              }}
            />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-xs">{ui("enabled")}</span>
              <Switch
                aria-label={ui("toggle", { name: t(`${keyBindI18nKey(id)}.title`, { defaultValue: id }) })}
                checked={keyBindData?.isEnabled || false}
                onCheckedChange={async (checked) => {
                  setData((data) =>
                    data.map((item) => {
                      if (item.id === id) {
                        return { ...item, isEnabled: checked };
                      }
                      return item;
                    }),
                  );
                  await KeyBindsUI.toggleEnabled(id);
                }}
              />
            </div>
          </div>
        </Field>
      );
    });

  return (
    <div className="flex h-full min-h-0">
      <aside className="bg-sidebar w-48 shrink-0 overflow-y-auto border-r p-2">
        <SidebarMenu className="gap-0.5 [&_button]:text-[13px]">
          <SidebarMenuItem>
            <SidebarMenuButton isActive={currentGroup === "search"} onClick={() => setCurrentGroup("search")}>
              <SearchIcon />
              <span>{ui("search")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {allGroups.map((group) => (
            <SidebarMenuItem key={group.title}>
              <SidebarMenuButton isActive={currentGroup === group.title} onClick={() => setCurrentGroup(group.title)}>
                {group.icon}
                <span>{t2(`${group.title}.title`)}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
        <SidebarMenu className="text-muted-foreground mt-2 gap-0.5 border-t pt-2">
          {resetOptions.map(({ id, reset, icon: Icon }) => (
            <SidebarMenuItem key={id}>
              <SidebarMenuButton
                className="text-[13px]"
                onClick={async () => {
                  if (!(await Dialog.confirm(ui(id), ui(`${id}Confirm`)))) return;
                  await reset();
                  setData(readShortcuts());
                }}
              >
                <Icon />
                <span>{ui(id)}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </aside>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-4">
        {currentGroup === "search" ? (
          <>
            <div className="relative">
              <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
              <Input
                type="search"
                data-pg-settings-search=""
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && searchKeyword) {
                    event.preventDefault();
                    setSearchKeyword("");
                  }
                }}
                placeholder={ui("placeholder")}
                aria-label={ui("placeholder")}
                autoFocus
                className="bg-muted/60 h-8 rounded-lg border-0 pl-8 text-[13px] shadow-none"
              />
            </div>
            <details className="text-muted-foreground my-3 text-xs">
              <summary className="hover:text-foreground w-fit cursor-pointer select-none">{ui("advanced")}</summary>
              <p className="bg-muted/50 mt-2 rounded-lg px-3 py-2 leading-5 whitespace-pre-line">{ui("syntax")}</p>
            </details>
            <h2 className="text-[13px] font-semibold">
              {query ? ui("results", { count: searchResult.length }) : ui("common")}
            </h2>
            {searchResult.length > 0 ? (
              renderKeyFields(searchResult)
            ) : (
              <p className="text-muted-foreground py-5 text-sm">{ui("empty")}</p>
            )}
          </>
        ) : (
          <>
            <h2 className="text-sm font-semibold">{t2(`${currentGroup}.title`)}</h2>
            <p className="text-muted-foreground mt-1 text-xs">
              {t2(`${currentGroup}.description`, { defaultValue: "" })}
            </p>
            {renderKeyFields(allGroups.find((g) => g.title === currentGroup)?.keys ?? [])}
          </>
        )}
      </div>
      {/* 重叠详情对话框 */}
      <Dialog open={conflictDialogOpen} onOpenChange={setConflictDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{ui("overlapTitle", { key: formatKeyBindSequenceToString(currentConflictKey) })}</DialogTitle>
            <DialogDescription>{ui("overlapHelp")}</DialogDescription>
          </DialogHeader>
          <div className="max-h-96 overflow-y-auto">
            {currentConflicts.map((conflict) => {
              const conflictGroup = shortcutKeysGroups.find((group) => group.keys.includes(conflict.id));
              return (
                <div key={conflict.id} className="border-border border-b p-2 last:border-0">
                  <div className="font-medium">
                    {t(`${keyBindI18nKey(conflict.id)}.title`, { defaultValue: conflict.id })}
                  </div>
                  <div className="text-muted-foreground text-sm">
                    {formatKeyBindSequenceToString(conflict.key)}
                    {conflictGroup && ` · ${t2(`${conflictGroup.title}.title`)}`}
                  </div>
                </div>
              );
            })}
          </div>
          <DialogClose asChild>
            <button className="bg-muted hover:bg-accent mt-4 rounded-lg px-4 py-2 text-sm">{ui("close")}</button>
          </DialogClose>
        </DialogContent>
      </Dialog>
    </div>
  );
}
type ShortcutKeysGroup = {
  title: string;
  icon: React.ReactNode;
  keys: string[];
};

export const shortcutKeysGroups: ShortcutKeysGroup[] = [
  // 分组名按 `${title}.title` 去 keyBindsGroup 命名空间里找；带命名空间前缀后会去 research 命名空间里找
  { title: "research:menu.keyBindsGroup", icon: <PanelsTopLeft />, keys: [...RESEARCH_KEYBIND_IDS] },
  {
    title: "basic",
    icon: <Keyboard />,
    keys: [
      "saveFile",
      "openFile",
      "openCurrentProjectFileFolder",
      "newDraft",
      "newFileAtCurrentProjectDir",
      "undo",
      "redo",
      "selectAll",
      "searchText",
      "copy",
      "cut",
      "paste",
      "pasteWithOriginLocation",
      "deleteSelectedStageObjects",
      "openCursorChat",
    ],
  },
  {
    title: "camera",
    icon: <Scan />,
    keys: [
      "resetView",
      "restoreCameraState",
      "resetCameraScale",
      "cameraCenterOnSelection",
      "masterBrakeCheckout",
      "masterBrakeControl",
      "CameraScaleZoomIn",
      "CameraScaleZoomOut",
      "CameraMoveUp",
      "CameraMoveDown",
      "CameraMoveLeft",
      "CameraMoveRight",
      "CameraPageMoveUp",
      "CameraPageMoveDown",
      "CameraPageMoveLeft",
      "CameraPageMoveRight",
    ],
  },
  {
    title: "app",
    icon: <AppWindow />,
    keys: ["switchDebugShow", "exitSoftware", "checkoutProtectPrivacy", "reload"],
  },
  {
    title: "ui",
    icon: <PanelsTopLeft />,
    keys: [
      "checkoutClassroomMode",
      "checkoutWindowOpacityMode",
      "windowOpacityAlphaIncrease",
      "windowOpacityAlphaDecrease",
      "openColorPanel",
      "clickAppMenuSettingsButton",
      "clickTagPanelButton",
      "openOutlineWindow",
      "clickAppMenuRecentFileButton",
      "clickStartFilePanelButton",
      "switchActiveProject",
      "switchActiveProjectReversed",
      "closeCurrentProjectTab",
      "switchStealthMode",
      "closeAllSubWindows",
      "toggleFullscreen",
      "toggleWindowMaximize",
      "setWindowToMiniSize",
    ],
  },
  {
    title: "draw",
    icon: <LineSquiggle />,
    keys: ["selectEntityByPenStroke", "penStrokeWidthIncrease", "penStrokeWidthDecrease"],
  },
  {
    title: "select",
    icon: <Focus />,
    keys: [
      "selectUp",
      "selectDown",
      "selectLeft",
      "selectRight",
      "selectAdditionalUp",
      "selectAdditionalDown",
      "selectAdditionalLeft",
      "selectAdditionalRight",
      "selectAtCrosshair",
      "addSelectAtCrosshair",
    ],
  },
  {
    title: "expandSelect",
    icon: <Split className="rotate-90" />,
    keys: [
      "expandSelectEntity",
      "expandSelectEntityReversed",
      "expandSelectEntityKeepLastSelected",
      "expandSelectEntityReversedKeepLastSelected",
      "expandSelectEntityWithEdge",
      "expandSelectEntityReversedWithEdge",
      "expandSelectEntityKeepLastSelectedWithEdge",
      "expandSelectEntityReversedKeepLastSelectedWithEdge",
    ],
  },
  {
    title: "moveEntity",
    icon: <Move />,
    keys: [
      "moveUpSelectedEntities",
      "moveDownSelectedEntities",
      "moveLeftSelectedEntities",
      "moveRightSelectedEntities",
      "jumpMoveUpSelectedEntities",
      "jumpMoveDownSelectedEntities",
      "jumpMoveLeftSelectedEntities",
      "jumpMoveRightSelectedEntities",
    ],
  },
  {
    title: "generateTextNodeInTree",
    icon: <Network className="-rotate-90" />,
    keys: [
      "generateNodeTreeWithDeepMode",
      "generateNodeTreeWithDeepModeEditEdge",
      "generateNodeTreeWithBroadMode",
      "generateNodeGraph",
      "generateNodeGraphMoveUp",
      "generateNodeGraphMoveDown",
      "generateNodeGraphMoveLeft",
      "generateNodeGraphMoveRight",
      "treeGraphAdjust",
      "treeGraphAdjustSelectedAsRoot",
      "treeGraphAdjustSelectedAsRootToLeft",
      "treeGraphAdjustSelectedAsRootToRight",
      "treeGraphAdjustSelectedAsRootToUp",
      "treeGraphAdjustSelectedAsRootToDown",
      "setNodeTreeDirectionUp",
      "setNodeTreeDirectionDown",
      "setNodeTreeDirectionLeft",
      "setNodeTreeDirectionRight",
      "textNodeTreeToSection",
      "textNodeTreeToSectionNoDeep",
    ],
  },
  {
    title: "generateTextNodeRoundedSelectedNode",
    icon: <SendToBack />,
    keys: [
      "createTextNodeFromSelectedTop",
      "createTextNodeFromSelectedDown",
      "createTextNodeFromSelectedLeft",
      "createTextNodeFromSelectedRight",
    ],
  },
  {
    title: "aboutTextNode",
    icon: <TextCursorInput />,
    keys: [
      "createTextNodeFromCameraLocation",
      "createTextNodeFromMouseLocation",
      "toggleTextNodeSizeMode",
      "splitTextNodes",
      "mergeTextNodes",
      "swapTextAndDetails",
      "createTwinTextNode",
      "decreaseFontSize",
      "increaseFontSize",
      "adjustSelectedTextNodeWidthMin",
      "adjustSelectedTextNodeWidthAverage",
      "adjustSelectedTextNodeWidthMax",
      "generateTreeBySelectedTextNodeTextWithAI",
      "generateNetBySelectedTextNodeTextWithAI",
      "generateSummaryBySelectedTextNodeTextWithAI",
      "setFontFamily",
      "setFontWeight",
    ],
  },
  {
    title: "section",
    icon: <SquareDashed />,
    keys: ["folderSection", "packEntityToSection", "unpackEntityFromSection", "textNodeToSection", "toggleSectionLock"],
  },
  {
    title: "leftMouseModeCheckout",
    icon: <MousePointer />,
    keys: [
      "checkoutLeftMouseToSelectAndMove",
      "checkoutLeftMouseToDrawing",
      "checkoutLeftMouseToConnectAndCutting",
      "checkoutLeftMouseToConnectAndCuttingOnlyPressed",
    ],
  },
  {
    title: "edge",
    icon: <Spline />,
    keys: [
      "reverseEdges",
      "straightenSelectedEdges",
      "createUndirectedEdgeFromEntities",
      "createMTUEdgeConvex",
      "selectAllEdges",
      "createConnectPointWhenDragConnecting",
      "createConnectPointFromMouseLocation",
      "setSelectedEdgesToDashed",
      "setSelectedEdgesToSolid",
      "setSelectedEdgesToDouble",
      "setSelectedEdgesArrowDefault",
      "setSelectedEdgesArrowHollowTriangle",
      "setSelectedEdgesArrowFilledTriangle",
      "setSelectedEdgesArrowHollowDiamond",
      "setSelectedEdgesArrowFilledDiamond",
      "switchEdgeToUndirectedEdge",
      "switchEdgeToArcEdge",
      "switchUndirectedEdgeToEdge",
      "setMTUEdgeArrowOuter",
      "setMTUEdgeArrowInner",
      "setMTUEdgeArrowNone",
      "switchMTUEdgeRenderType",
      "resetMTUEdgeEndpointLocations",
      "setSelectedEdgeToRight",
      "setSelectedEdgeToLeft",
      "setSelectedEdgeToUp",
      "setSelectedEdgeToDown",
      "setSelectedEdgeToCenter",
      "setSelectedEdgeSourceConnectLocationUp",
      "setSelectedEdgeSourceConnectLocationDown",
      "setSelectedEdgeSourceConnectLocationLeft",
      "setSelectedEdgeSourceConnectLocationRight",
      "setSelectedEdgeSourceConnectLocationCenter",
      "setSelectedEdgeTargetConnectLocationRight",
      "setSelectedEdgeTargetConnectLocationLeft",
      "setSelectedEdgeTargetConnectLocationUp",
      "setSelectedEdgeTargetConnectLocationDown",
      "setSelectedEdgeTargetConnectLocationCenter",
    ],
  },
  {
    title: "node",
    icon: <Network />,
    keys: [
      "graftNodeToTree",
      "removeNodeFromTree",
      "connectTopToBottom",
      "connectLeftToRight",
      "connectAllSelectedEntities",
      "editUrlNodeLink",
    ],
  },
  {
    title: "themes",
    icon: <SunMoon />,
    keys: [
      "switchToDarkTheme",
      "switchToLightTheme",
      "switchToParkTheme",
      "switchToMacaronTheme",
      "switchToMorandiTheme",
    ],
  },
  {
    title: "align",
    icon: <AlignStartVertical />,
    keys: [
      "alignTop",
      "alignBottom",
      "alignLeft",
      "alignRight",
      "alignHorizontalSpaceBetween",
      "alignVerticalSpaceBetween",
      "alignCenterHorizontal",
      "alignCenterVertical",
      "alignLeftToRightNoSpace",
      "alignTopToBottomNoSpace",
    ],
  },
  { title: "image", icon: <Image />, keys: ["reverseImageColors", "compressImage"] },
  {
    title: "export",
    icon: <FileOutput />,
    keys: [
      "exportSelectedTreeStructureToPlainText",
      "exportSelectedTreeStructureToMarkdown",
      "exportSelectedNetStructureToPlainText",
      "exportSelectedNetStructureToMermaid",
    ],
  },
];
