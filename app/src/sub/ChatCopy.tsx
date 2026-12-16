import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { useEffect, useState, type ReactElement, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import i18next from "i18next";

export async function copyChatText(text: string) {
  try {
    await writeText(text);
    return true;
  } catch (error) {
    toast.error(
      i18next.t("ai.composer.copyFailed", {
        ns: "research",
        detail: String(error),
        interpolation: { escapeValue: false },
      }),
    );
    return false;
  }
}

export function selectedChatText(feed: HTMLElement | null) {
  if (!feed || feed.closest('[hidden], [inert], [aria-hidden="true"]')) return "";
  const selection = window.getSelection();
  if (
    !selection ||
    selection.isCollapsed ||
    !feed.contains(selection.anchorNode) ||
    !feed.contains(selection.focusNode)
  )
    return "";
  return selection.toString();
}

// WebKit 选中文字后键盘焦点可能仍在 body 上，不能只监听消息节点的 keydown。
export function useChatCopy(feed: RefObject<HTMLElement | null>) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.shiftKey ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "c"
      )
        return;
      if (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable=true]")) return;
      const text = selectedChatText(feed.current);
      if (!text) return;
      event.preventDefault();
      event.stopPropagation();
      void copyChatText(text);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [feed]);
}

export function MessageCopyMenu({ children, text }: { children: ReactElement; text: string }) {
  const { t } = useTranslation("research");
  const [selection, setSelection] = useState("");
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger
        asChild
        onContextMenuCapture={(event) => {
          // 菜单拿到焦点时 WebKit 会清空选区，先把文字保留下来。
          const feed = event.currentTarget.closest<HTMLElement>(".ai-feed");
          setSelection(selectedChatText(feed));
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent>
        {selection && (
          <ContextMenuItem onSelect={() => void copyChatText(selection)}>
            {t("ai.composer.copySelection")}
          </ContextMenuItem>
        )}
        <ContextMenuItem disabled={!text} onSelect={() => void copyChatText(text)}>
          {t("ai.composer.copy")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
