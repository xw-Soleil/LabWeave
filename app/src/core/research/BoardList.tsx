import { Button } from "@/components/ui/button";
import { FileName } from "@/components/ui/file-name";
import { Input } from "@/components/ui/input";
import { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { TabWorkspace } from "@/core/TabWorkspace";
import { activeResourceTabAtom, tabsAtom } from "@/state";
import { cn } from "@/utils/cn";
import i18next from "i18next";
import { useAtomValue } from "jotai";
import { ArrowLeftRight, FolderOpen, LayoutDashboard, LoaderCircle, Plus, Search, Waypoints, X } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  findResearchPanelTab,
  listResearchWorkspaces,
  markResearchPanelTab,
  openResearchWorkspace,
  researchFilesVersionAtom,
  type ResearchWorkspaceItem,
} from "./ResearchSession";
import { emitResearchEvent } from "./ResearchShell";
import { projectPathKey } from "./ResearchWorkspace";
import { panelChromeContext, setSidePanelPinned } from "./SidePanels";

export function openBoardList() {
  const existing = findResearchPanelTab("boards");
  if (existing) {
    TabWorkspace.focus(existing.id);
    return;
  }
  const tab = TabWorkspace.create({
    title: i18next.t("workspace.title", { ns: "research" }),
    icon: LayoutDashboard,
    layout: "docked",
    splitEdge: "left",
    canDock: false,
    closable: false,
    closeOnEscape: false,
    children: <BoardList />,
  });
  markResearchPanelTab("boards", tab.id);
}

export function BoardList() {
  const { t } = useTranslation("research");
  const side = useContext(panelChromeContext);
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

  const needle = query.trim().toLocaleLowerCase();
  const visible = items?.filter((item) => !needle || item.relPath.toLocaleLowerCase().includes(needle));
  const changeFolder = t(root ? "workspace.changeFolder" : "workspace.chooseFolder");
  return (
    <section className="flex h-full min-w-0 flex-col text-[13px]" aria-label={t("workspace.title")}>
      <header className="border-border/70 flex h-10 shrink-0 items-center gap-1 border-b pr-2 pl-4">
        <h2 className="flex-1 font-medium">{t("workspace.title")}</h2>
        <Button
          size="icon"
          variant="ghost"
          className="text-muted-foreground size-7"
          title={t("workspace.new")}
          aria-label={t("workspace.new")}
          onClick={() => emitResearchEvent("newWorkspace")}
        >
          <Plus />
        </Button>
        {(side === "left" || side === "right") && (
          <Button
            size="icon"
            variant="ghost"
            className="text-muted-foreground size-7"
            title={t("shell.closeSidePanel")}
            aria-label={t("shell.closeSidePanel")}
            onClick={() => setSidePanelPinned(side, false)}
          >
            <X />
          </Button>
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-1 px-2 pt-2">
        <button
          type="button"
          className="text-muted-foreground hover:bg-accent hover:text-foreground flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs"
          onClick={() => emitResearchEvent("chooseFolder")}
          title={root ? changeFolder + "\n" + root : changeFolder}
          aria-label={root ? changeFolder + " · " + folderName : changeFolder}
        >
          <FolderOpen className="size-3.5 shrink-0" />
          <span className="flex-1 truncate">{folderName || changeFolder}</span>
          {root && <ArrowLeftRight className="size-3.5 shrink-0" />}
        </button>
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
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pb-2">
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
                  aria-current={current ? "page" : undefined}
                  title={item.absPath}
                  className={cn(
                    "flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left",
                    current ? "bg-foreground/[0.075] font-medium" : "hover:bg-foreground/[0.045]",
                  )}
                  onClick={() =>
                    void openResearchWorkspace(item.absPath).catch((reason: unknown) =>
                      toast.error(t("workspace.failed", { message: String(reason) })),
                    )
                  }
                >
                  <Waypoints className="text-muted-foreground size-3.5 shrink-0" />
                  <FileName name={item.name} title={item.absPath} keepExtension={false} />
                  {parent && (
                    <span className="text-muted-foreground max-w-[42%] truncate text-xs font-normal">{parent}</span>
                  )}
                  {item.open && !current && (
                    <span
                      role="img"
                      aria-label={t("workspace.opened")}
                      title={t("workspace.opened")}
                      className="bg-muted-foreground/70 ml-auto size-1.5 shrink-0 rounded-full"
                    />
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}
