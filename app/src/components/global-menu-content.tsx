import {
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarShortcut,
  MenubarSub,
  MenubarSubContent,
  MenubarSubTrigger,
  MenubarTrigger,
} from "@/components/ui/menubar";
import { Project } from "@/core/Project";
import { isRecentFileVisible, RESEARCH_GLOBAL_MENU, researchMenuTitleKey } from "@/core/research/ResearchMenu";
import { KeyBindsUI } from "@/core/service/controlService/shortcutKeysEngine/KeyBindsUI";
import { allKeyBinds } from "@/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister";
import { RecentFileManager } from "@/core/service/dataFileService/RecentFileManager";
import { onOpenFile } from "@/core/service/GlobalMenu";
import { Settings } from "@/core/service/Settings";
import { activeResourceTabAtom } from "@/state";
import { formatKeyBindSequenceToString } from "@/utils/keyDisplay";
import { PathString } from "@/utils/pathString";
import { isMac } from "@/utils/platform";
import NativeMacosMenu, { nativeMacosMenuIds } from "./native-macos-menu";
import { useAtom } from "jotai";
import type { LucideProps } from "lucide-react";
import * as LucideIcons from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

type GlobalMenuConfigItem = (typeof Settings)["globalMenuConfig"][number];

const Content = MenubarContent;
const Item = MenubarItem;
const Menu = MenubarMenu;
const Separator = MenubarSeparator;
const Sub = MenubarSub;
const SubContent = MenubarSubContent;
const SubTrigger = MenubarSubTrigger;
const Trigger = MenubarTrigger;

function resolveIcon(itemId: string, iconName?: string): ReactNode {
  if (iconName) {
    const Comp = (LucideIcons as unknown as Record<string, ComponentType<LucideProps>>)[iconName];
    if (Comp) return <Comp />;
  }
  const kb = allKeyBinds.find((k) => k.id === itemId);
  if (kb?.icon) {
    const Comp = kb.icon;
    return <Comp />;
  }
  return null;
}

// ----------------- 特殊节点 -----------------

function RecentFilesSection() {
  const { t } = useTranslation("research");
  const [recentFiles, setRecentFiles] = useState<RecentFileManager.RecentFile[]>([]);
  const refresh = async () => {
    await RecentFileManager.sortTimeRecentFiles();
    setRecentFiles((await RecentFileManager.getRecentFiles()).filter((file) => isRecentFileVisible(file.uri)));
  };
  useEffect(() => {
    refresh();
  }, []);
  return (
    <>
      {recentFiles.slice(0, 12).map((file) => (
        <Item
          key={file.uri.toString()}
          onClick={async () => {
            await onOpenFile(file.uri, "GlobalMenu最近打开的文件");
            await refresh();
          }}
        >
          <LucideIcons.File />
          {PathString.absolute2file(decodeURI(file.uri.toString()))}
        </Item>
      ))}
      {recentFiles.length > 12 && (
        <>
          <Separator />
          <span className="text-muted-foreground p-2 text-xs">{t("menu.recentLimit", { count: 12 })}</span>
        </>
      )}
    </>
  );
}

// ----------------- 主组件 -----------------

export default function GlobalMenuContent() {
  const [nativeMenuReady, setNativeMenuReady] = useState(false);
  const [tab] = useAtom(activeResourceTabAtom);
  const activeProject = tab instanceof Project ? tab : undefined;
  const [config] = Settings.use("globalMenuConfig");
  const [showFullMenu] = Settings.use("researchShowFullMenu");
  const { t } = useTranslation("keyBinds");
  const researchMenu = !showFullMenu;
  const menuConfig = researchMenu ? RESEARCH_GLOBAL_MENU : config;

  const isVisible = (item: GlobalMenuConfigItem): boolean => {
    if (item.visible === false) return false;
    return true;
  };

  const titleOf = (item: GlobalMenuConfigItem): string => {
    if (researchMenu && !isMac && item.id === "openCurrentProjectFileFolder") {
      return t("research:menu.showInFolder");
    }
    return t(researchMenu ? researchMenuTitleKey(item.id) : `${item.id}.title`, item.label ?? item.id);
  };

  const renderItem = (item: GlobalMenuConfigItem): ReactNode => {
    if (!isVisible(item)) return null;

    if (item.type === "separator") {
      return <Separator key={item.id} />;
    }

    if (item.type === "recentFiles") {
      return <RecentFilesSection key={item.id} />;
    }

    if (item.type === "sub" || item.type === "topMenu") {
      const uiKb = KeyBindsUI.getUIKeyBind(item.id);
      const staticKb = allKeyBinds.find((k) => k.id === item.id);
      const whenFn = uiKb?.when ?? staticKb?.when;
      const whenOk = whenFn ? whenFn(activeProject) : true;
      const enabled = whenOk !== false;
      return (
        <Sub key={item.id}>
          <SubTrigger disabled={!enabled}>
            {resolveIcon(item.id, item.icon)}
            {titleOf(item)}
          </SubTrigger>
          <SubContent className="max-h-[var(--radix-menubar-content-available-height)] overflow-y-auto">
            {item.children?.map(renderItem)}
          </SubContent>
        </Sub>
      );
    }

    if (item.type === "item") {
      const uiKb = KeyBindsUI.getUIKeyBind(item.id);
      const staticKb = allKeyBinds.find((k) => k.id === item.id);
      const onClick = uiKb?.onPress ?? staticKb?.onPress;
      const shortcut = uiKb?.key ? formatKeyBindSequenceToString(uiKb.key, "+", ",") : undefined;
      const whenFn = uiKb?.when ?? staticKb?.when;
      // when 异步时简单处理：true 为可用，Promise 视为可用
      const whenOk = whenFn ? whenFn(activeProject) : true;
      const enabled = !!onClick && whenOk !== false;
      return (
        <Item key={item.id} disabled={!enabled} onClick={() => onClick?.(activeProject)}>
          {resolveIcon(item.id, item.icon)}
          {titleOf(item)}
          {shortcut && <MenubarShortcut>{shortcut}</MenubarShortcut>}
        </Item>
      );
    }

    return null;
  };

  const topMenus = menuConfig.filter(
    (item) =>
      item.type === "topMenu" && isVisible(item) && !(isMac && nativeMenuReady && nativeMacosMenuIds.has(item.id)),
  );
  const menuTitle = t("research:menu.title");
  return (
    <>
      {isMac && <NativeMacosMenu onReady={setNativeMenuReady} />}
      {topMenus.length > 0 && (
        <Menubar className="pg-board-bar h-[34px] shrink-0 self-start p-[3px] sm:rounded-xl sm:p-[3px]">
          <Menu>
            <Trigger
              aria-label={menuTitle}
              title={menuTitle}
              className="text-muted-foreground size-7 justify-center rounded-lg sm:px-0 sm:[&_svg]:mr-0"
            >
              <LucideIcons.Menu aria-hidden="true" />
            </Trigger>
            <Content
              alignOffset={-3}
              sideOffset={6}
              className="max-h-[var(--radix-menubar-content-available-height)] overflow-y-auto"
            >
              {topMenus.map((top) => {
                // 科研菜单中设置和关于只有一个命令，直接打开对应页面。保留用户自定义菜单的层级。
                if (researchMenu && top.children?.length === 1 && top.children[0].type === "item") {
                  return renderItem(top.children[0]);
                }
                return renderItem(top);
              })}
            </Content>
          </Menu>
        </Menubar>
      )}
    </>
  );
}
