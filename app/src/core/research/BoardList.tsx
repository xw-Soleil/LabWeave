import { Button } from "@/components/ui/button";
import { FileName } from "@/components/ui/file-name";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { activeResourceTabAtom, store, tabsAtom } from "@/state";
import { cn } from "@/utils/cn";
import { atom, useAtomValue } from "jotai";
import { Check, Folder, FolderInput, LoaderCircle, Plus, Search, Waypoints } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  listResearchWorkspaces,
  openResearchWorkspace,
  researchFilesVersionAtom,
  type ResearchWorkspaceItem,
} from "./ResearchSession";
import { emitResearchEvent, onResearchEvent } from "./ResearchShell";
import { projectPathKey } from "./ResearchWorkspace";

const pickerAtom = atom<{ anchor: HTMLElement | null; returnTo: HTMLElement | null } | null>(null);
export const boardPickerOpenAtom = atom((get) => !!get(pickerAtom));

function dismiss() {
  store.set(pickerAtom, null);
}

export function toggleBoardPicker(anchor?: HTMLElement) {
  if (store.get(pickerAtom)) return dismiss();
  const tab =
    anchor?.closest<HTMLElement>('[role="tab"]') ??
    document.querySelector('[data-pg-board-trigger="tab"]')?.closest<HTMLElement>('[role="tab"]');
  const button = anchor ?? document.querySelector<HTMLElement>('[data-pg-board-trigger="rail"]');
  store.set(pickerAtom, {
    anchor: tab ?? button,
    returnTo: anchor ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null),
  });
}

// 点击标签和竖栏共用一份菜单。两侧都固定时优先留出文件树，窗口实在太窄才允许重叠。
function pickerPosition(anchor: HTMLElement | null) {
  const panel = (edge: string) =>
    document.querySelector<HTMLElement>(`[data-pg-side-panel="${edge}"][data-pg-side-shown="true"]`);
  const besideRail = anchor?.matches('[data-pg-board-trigger="rail"]');
  const files = panel("left");
  const width = window.innerWidth;
  const left = (files?.getBoundingClientRect().right ?? 0) + 8;
  const right = width - (panel("right")?.getBoundingClientRect().left ?? width) + 8;
  const keepLeft = width - left >= 224 + 8;
  return {
    target: besideRail && keepLeft && files ? files : anchor,
    side: besideRail ? ("right" as const) : ("bottom" as const),
    padding: { top: 8, bottom: 8, left: keepLeft ? left : 8, right: width - left - right >= 224 ? right : 8 },
  };
}

export function BoardPicker() {
  const { t } = useTranslation("research");
  const picker = useAtomValue(pickerAtom);
  useEffect(() => onResearchEvent("focusWorkspace", () => toggleBoardPicker()), []);
  if (!picker) return null;
  const { target, side, padding } = pickerPosition(picker.anchor);

  return (
    <Popover open onOpenChange={(open) => !open && dismiss()}>
      {target ? (
        <PopoverAnchor virtualRef={{ current: target }} />
      ) : (
        <PopoverAnchor className="pointer-events-none absolute top-10 left-2" />
      )}
      <PopoverContent
        align="start"
        side={side}
        sideOffset={8}
        sticky="always"
        collisionPadding={padding}
        aria-label={t("workspace.title")}
        className="border-border/70 w-56 max-w-[var(--radix-popover-content-available-width)] rounded-xl p-1.5 shadow-lg"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          dismiss();
          picker.returnTo?.focus({ preventScroll: true });
        }}
        onInteractOutside={(event) => {
          // 触发按钮会在 click 时切换，避免 pointerdown 提前收起又重新打开。
          if (event.target instanceof Element && event.target.closest("[data-pg-board-trigger]"))
            event.preventDefault();
        }}
        onKeyDown={(event) => {
          if (event.ctrlKey || event.metaKey) return;
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
            event.currentTarget.querySelector<HTMLButtonElement>("button[data-board]")?.click();
          }
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          const controls = [...event.currentTarget.querySelectorAll<HTMLElement>("input,button")];
          const index = controls.indexOf(document.activeElement as HTMLElement);
          const next = event.key === "ArrowDown" ? index + 1 : Math.max(0, index) - 1;
          controls.at(next % controls.length)?.focus();
        }}
      >
        <BoardList />
      </PopoverContent>
    </Popover>
  );
}

function BoardList() {
  const { t } = useTranslation("research");
  const listRef = useRef<HTMLDivElement>(null);
  const [root] = Settings.use("researchFolderPath");
  const folderName = root.split(/[\\/]/).filter(Boolean).pop() ?? root;
  const active = useAtomValue(activeResourceTabAtom);
  const activePath = active instanceof Project && active.uri.scheme === "file" ? projectPathKey(active.uri.fsPath) : "";
  const filesVersion = useAtomValue(researchFilesVersionAtom);
  // 打开或关闭白板需要刷新列表，仅切换当前页时不重新扫描目录。
  const openPaths = useAtomValue(tabsAtom)
    .filter((tab): tab is Project => tab instanceof Project && !tab.closing && tab.uri.scheme === "file")
    .map((tab) => tab.uri.fsPath)
    .join("\0");
  const [items, setItems] = useState<ResearchWorkspaceItem[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    setQuery("");
    setItems(null);
  }, [root]);
  useEffect(() => {
    let disposed = false;
    setError("");
    listResearchWorkspaces().then(
      (result) => !disposed && setItems(result),
      (reason: unknown) => !disposed && setError(String(reason)),
    );
    return () => {
      disposed = true;
    };
  }, [root, filesVersion, openPaths]);

  useEffect(() => {
    const list = listRef.current;
    if (!list || list.parentElement !== document.activeElement || (!items && !error)) return;
    const first =
      list.querySelector("input") ??
      list.querySelector<HTMLButtonElement>('[aria-current="page"]') ??
      list.querySelector("button");
    first?.focus();
  }, [items, error]);

  const needle = query.trim().toLocaleLowerCase();
  const visible = items?.filter((item) => !needle || item.relPath.toLocaleLowerCase().includes(needle));
  const changeFolder = t(root ? "workspace.changeFolder" : "workspace.chooseFolder");
  return (
    <div
      ref={listRef}
      className="flex max-h-[min(25rem,calc(var(--radix-popover-content-available-height)-1rem))] min-w-0 flex-col text-[13px]"
    >
      {root && (
        <div className="text-muted-foreground flex h-7 shrink-0 items-center gap-2 px-2 text-xs" title={root}>
          <Folder className="size-3.5 shrink-0" />
          <span className="truncate">{folderName}</span>
        </div>
      )}
      {((items?.length ?? 0) > 8 || query) && (
        <div className="relative mx-1 mb-1">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
          <Input
            type="search"
            placeholder={t("workspace.search")}
            aria-label={t("workspace.search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="bg-foreground/[0.045] focus:bg-background h-7.5 border-transparent pl-7 text-xs shadow-none md:text-xs"
          />
        </div>
      )}
      <div className="min-h-0 space-y-0.5 overflow-y-auto overscroll-contain">
        {error ? (
          <p role="alert" className="text-destructive px-2 py-1 text-xs">
            {t("workspace.listFailed", { message: error })}
          </p>
        ) : !visible ? (
          <LoaderCircle className="text-muted-foreground m-2 size-4 animate-spin" />
        ) : !visible.length ? (
          <p className="text-muted-foreground px-2 py-1 text-xs">
            {t(needle ? "workspace.noMatch" : root ? "workspace.empty" : "workspace.noFolder")}
          </p>
        ) : (
          visible.map((item) => {
            const current = activePath === projectPathKey(item.absPath);
            const parent = item.relPath.slice(0, Math.max(0, item.relPath.lastIndexOf("/")));
            return (
              <button
                key={item.absPath}
                type="button"
                data-board
                aria-current={current ? "page" : undefined}
                title={item.absPath}
                className={cn(
                  "hover:bg-foreground/[0.055] focus-visible:bg-foreground/[0.075] flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left",
                  current && "font-medium",
                )}
                onClick={() => {
                  dismiss();
                  void openResearchWorkspace(item.absPath).catch((reason: unknown) =>
                    toast.error(t("workspace.failed", { message: String(reason) })),
                  );
                }}
              >
                <Waypoints className="text-muted-foreground size-3.5 shrink-0" />
                <FileName name={item.name} title={item.absPath} keepExtension={false} />
                {parent && (
                  <span className="text-muted-foreground max-w-[42%] truncate text-xs font-normal">{parent}</span>
                )}
                {current ? (
                  <Check className="ml-auto size-3.5 shrink-0" />
                ) : (
                  item.open && (
                    <span
                      role="img"
                      aria-label={t("workspace.opened")}
                      title={t("workspace.opened")}
                      className="bg-muted-foreground/70 ml-auto size-1.5 shrink-0 rounded-full"
                    />
                  )
                )}
              </button>
            );
          })
        )}
      </div>
      <div className="border-border/70 mx-1 my-1 border-t" />
      <Button
        variant="ghost"
        size="sm"
        className="justify-start gap-2 text-[13px] font-normal has-[>svg]:px-2"
        onClick={() => {
          dismiss();
          emitResearchEvent("newWorkspace");
        }}
      >
        <Plus className="text-muted-foreground size-3.5" />
        {t("workspace.new")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="justify-start gap-2 text-[13px] font-normal has-[>svg]:px-2"
        onClick={() => {
          dismiss();
          emitResearchEvent("chooseFolder");
        }}
      >
        <FolderInput className="text-muted-foreground size-3.5" />
        {changeFolder}
      </Button>
    </div>
  );
}
