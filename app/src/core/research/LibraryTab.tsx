import { Tab } from "@/core/Tab";
import { TabWorkspace } from "@/core/TabWorkspace";
import { Settings } from "@/core/service/Settings";
import { store, tabsAtom } from "@/state";
import i18next from "i18next";
import { atom } from "jotai";
import { Library } from "lucide-react";
import { lazy, memo, Suspense, type ComponentType, type CSSProperties } from "react";
import { URI } from "vscode-uri";

export interface LibraryWorkspaceProps {
  floating?: boolean;
  focused?: boolean;
  chatShown?: boolean;
  onHideChat?: () => void;
}

/** 文献库页的代码读好之后放在这里（见 warmLibrary） */
let loadedView: ComponentType<LibraryWorkspaceProps> | undefined;
const loadView = () =>
  import("./LibraryView").then((module) => {
    loadedView = module.default;
    return module;
  });
const LibraryView = lazy(loadView);

/**
 * 程序启动后空闲时调一次：先把文献库页的代码和内容都读好。
 * 不然第一次点开要现加载这一页的代码、再读一遍库，会先看到一个空的文献库。
 */
export function warmLibrary() {
  void loadView();
  const root = Settings.literatureLibraryPath;
  if (root) void import("./Library").then((library) => library.preloadLibrary(root));
}

/** 文献库页：整个程序只开一个，放在文档区 */
export class LibraryTab extends Tab {
  // 带 uri 才算「资源标签」，和白板、文档一样开在中间的主区域，不会被塞进当前选中的侧栏
  readonly uri = URI.parse("labweave:library");
  // 预读完就直接显示，省去懒加载的空白帧。一个标签始终用同一种组件，避免重挂后丢失分组。
  private readonly component = memo(
    loadedView ??
      function LazyLibrary(props: LibraryWorkspaceProps) {
        return (
          <Suspense fallback={null}>
            <LibraryView {...props} />
          </Suspense>
        );
      },
  );

  constructor() {
    super({});
    this.closeOnEscape = false;
  }

  override get title() {
    return i18next.t("library.title", { ns: "research" });
  }
  override get icon() {
    return Library;
  }
  getComponent() {
    return this.component;
  }
}

/** 窗口里只有一个文献库。切去读论文时只隐藏，关闭标签时才卸载列表。 */
export function KeptLibraryTab({
  tabs,
  activeTab,
  style,
  ...workspace
}: LibraryWorkspaceProps & {
  tabs: Tab[];
  activeTab: Tab | undefined;
  style: CSSProperties;
}) {
  const tab = tabs.find((candidate): candidate is LibraryTab => candidate instanceof LibraryTab && !candidate.closing);
  if (!tab) return null;
  const View = tab.getComponent();
  const hidden = tab !== activeTab;
  return (
    <div
      key={tab.id}
      className="absolute"
      style={{ ...style, visibility: hidden ? "hidden" : undefined }}
      inert={hidden}
    >
      <View {...workspace} />
    </div>
  );
}

/** 别处要文献库「按编号添加」一篇（比如灵感卡片上的 arXiv 链接）：文献库页读到后弹出添加框，填好这个编号 */
export const libraryAddRequestAtom = atom<{ input: string } | null>(null);

export function openLibraryTab(options?: { addById?: string }) {
  if (options?.addById) store.set(libraryAddRequestAtom, { input: options.addById });
  const existing = store.get(tabsAtom).find((tab) => tab instanceof LibraryTab && !tab.closing);
  if (existing) TabWorkspace.focus(existing.id);
  else TabWorkspace.open(new LibraryTab());
}
