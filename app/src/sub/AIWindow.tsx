import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Project } from "@/core/Project";
import { chatSourceAtom } from "@/core/research/ReportModel";
import { isTabVisibleInWorkspace, markResearchPanelTab } from "@/core/research/ResearchSession";
import {
  AIChatSessionStore,
  getAIChatProjectKey,
  getAIChatViewKey,
  setAIChatProjectOpenCheck,
  type AIChatSessionProjectState,
  type AIChatSessionSummary,
  type StoredAIChatSession,
} from "@/core/service/dataManageService/aiEngine/AIChatSessionStore";
import type { AIConversation, AIMessageMetadata } from "@/core/service/dataManageService/aiEngine/AIEngine";
import {
  getAIConfigProblems,
  getEffectiveAIBaseUrl,
  type AIConfigProblem,
} from "@/core/service/dataManageService/aiEngine/AIProvider";
import {
  resolveAIModelContextWindow,
  type AIModelContextWindow,
} from "@/core/service/dataManageService/aiEngine/AIModelContextWindow";
import { AIObjectReferenceRegistry } from "@/core/service/dataManageService/aiEngine/AIObjectReferenceRegistry";
import { AIProjectReferenceStore } from "@/core/service/dataManageService/aiEngine/AIProjectReferenceStore";
import {
  aiErrorNeedsSettings,
  baseToolName,
  classifyAIError,
  getAIToolPartName,
  isAIToolPart,
  splitSelectionContext,
  summarizeToolInput,
} from "@/core/service/dataManageService/aiEngine/AIToolUIPart";
import { buildSelectedContext } from "@/core/service/dataManageService/aiEngine/ResearchContext";
import { ResearchFolder } from "@/core/research/ResearchFolder";
import { openDocumentFile } from "@/core/research/DocumentTab";
import { Settings } from "@/core/service/Settings";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { createSubWindow } from "@/core/subWindowOpen";
import { TabWorkspace } from "@/core/TabWorkspace";
import { activeResourceTabAtom, store, tabsAtom } from "@/state";
import { remoteImageUrl } from "@/core/research/DocumentFile";
import {
  includedReadingContextAtom,
  readingContextAtom,
  readingExclusionAtom,
  subscribeReadingAiDraft,
} from "@/core/research/ReadingContext";
import { getFolderChatProject, isFolderChatProject } from "@/core/research/FolderChatProject";
import { ChatLinkAnchor, chatLinkRehypePlugins } from "@/core/research/ChatFileLink";
import { cn } from "@/utils/cn";
import { AIRequestTraceView } from "@/sub/AIRequestTraceView";
import SettingsWindow from "@/sub/SettingsWindow";
import { setSettingsInitialPage } from "@/sub/SettingsWindow/settings";
import { useLocalAgentCatalog } from "@/sub/SettingsWindow/LocalAgentsPage";
import {
  AISourceMenu,
  composerMenuTriggerClass,
  isLocalAgentReady,
  LocalAgentContextPanel,
  LocalAgentModeMenu,
  LocalAgentModelMenu,
  LocalAgentNotice,
  LocalAgentPermissionCard,
  useLocalAgentControls,
  useLocalAgentPermission,
  useLocalAgentStatus,
} from "@/sub/AIWindowLocalAgent";
import { displayWorkspaceName } from "@/components/ui/file-name";
import {
  isLocalAgentCommand,
  LOCAL_AGENT_CONTEXT_COMMANDS,
  type LocalAgentCommand,
  type LocalAgentInfo,
} from "@/core/service/dataManageService/aiEngine/LocalAgent";
import { useChat } from "@ai-sdk/react";
import { copyChatText, MessageCopyMenu, useChatCopy } from "./ChatCopy";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@radix-ui/react-collapsible";
import { code } from "@streamdown/code";
import { lastAssistantMessageIsCompleteWithApprovalResponses, type UIMessage } from "ai";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  FileText,
  FolderOpen,
  History,
  ListChecks,
  ListOrdered,
  MoreHorizontal,
  MousePointerClick,
  NotebookPen,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Square,
  SquarePen,
  SquarePlus,
  TextQuote,
  Trash2,
  Waypoints,
  Workflow,
  Wrench,
  X,
} from "lucide-react";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { panelChromeContext, setSidePanelPinned } from "@/core/research/SidePanels";
import { startTabDrag } from "@/ProjectTabs";
import { FIXED_SIDE_GROUP_IDS } from "@/core/TabGroup";
import TabContextMenu from "@/components/tab-context-menu";
import { toast } from "sonner";
import { Streamdown } from "streamdown";
import "streamdown/styles.css";
import { getOriginalNameOf } from "virtual:original-class-name";

let pendingInitialText: string | null = null;
let pendingInitialPrompt: string | null = null;
// AI 面板是单例，已经打开的面板也要能收到新的预填文字
const pendingInitialTextListeners = new Set<() => void>();

export function setAIWindowInitialText(text: string, prompt?: string) {
  pendingInitialText = text;
  pendingInitialPrompt = prompt || null;
  pendingInitialTextListeners.forEach((listener) => listener());
}

function takePendingInitialInput(): string | null {
  if (!pendingInitialText) return null;
  const text = pendingInitialText;
  const prompt = pendingInitialPrompt;
  pendingInitialText = null;
  pendingInitialPrompt = null;
  return prompt ? `${prompt}\n\n---\n\n${text}` : text;
}

export default function AIWindow({ tabId }: { tabId: string }) {
  const panel = useContext(panelChromeContext);
  const [tab] = useAtom(activeResourceTabAtom);
  const [tabs] = useAtom(tabsAtom);
  // 用户正在看的白板：当前标签页是白板就是它；在看文档时是刚才那块；都没有就是最上面的一块
  const lastBoard = useRef<Project | undefined>(undefined);
  const board =
    tab instanceof Project
      ? tab
      : lastBoard.current && tabs.includes(lastBoard.current) && !lastBoard.current.closing
        ? lastBoard.current
        : tabs
            .filter((candidate): candidate is Project => candidate instanceof Project && !candidate.closing)
            .sort((a, b) => b.zIndex - a.zIndex)[0];
  lastBoard.current = board;
  const { t } = useTranslation("research");
  const [root] = Settings.use("researchFolderPath");
  // 对话归研究文件夹，不跟着哪一块白板：切标签页时面板不换，正在跑的任务也不停。
  // 背后放一块不显示的空白板承载对话，AI 读写的白板每条消息现取
  const [folderChat, setFolderChat] = useState<{ root: string; project?: Project; error?: string }>();
  const needsFolderChat = board !== undefined || root !== "";
  useEffect(() => {
    if (!needsFolderChat) return;
    let cancelled = false;
    getFolderChatProject().then(
      (value) => !cancelled && setFolderChat({ root, project: value }),
      (error) => !cancelled && setFolderChat({ root, error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, [needsFolderChat, root]);

  const host = folderChat?.root === root ? folderChat.project : undefined;
  if (!host) {
    const failed = folderChat?.root === root ? folderChat.error : undefined;
    return (
      <div className="relative flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        {(panel === "right" || panel === "left") && (
          <button
            type="button"
            className="ai-iconbtn absolute top-2 right-2"
            aria-label={t("shell.closeSidePanel")}
            onClick={() => setSidePanelPinned(panel, false)}
          >
            <X />
          </button>
        )}
        <FolderOpen className="text-muted-foreground size-10" />
        <div className="font-medium">{t(needsFolderChat ? "ai.folderChatLoading" : "ai.noWorkspace")}</div>
        <div className="text-muted-foreground max-w-64 text-sm">
          {failed ? t("ai.folderChatFailed", { message: failed }) : needsFolderChat ? "" : t("ai.noWorkspaceHint")}
        </div>
      </div>
    );
  }

  return <AIChatWorkspace key={getAIChatViewKey(host)} host={host} board={board} tabId={tabId} />;
}

function isBoardOpen(board: Project) {
  return store.get(tabsAtom).some((tab) => tab === board && !tab.closing);
}

// 判断两个工作区是否撞了 id 时，只和还开着的工程比
setAIChatProjectOpenCheck((project) => store.get(tabsAtom).some((tab) => tab === project && !tab.closing));

function AIConfigNotice({ problems }: { problems: AIConfigProblem[] }) {
  const { t } = useTranslation("research");
  return (
    <div className="text-muted-foreground mb-2 flex items-center justify-between gap-2 px-1 text-xs">
      <span
        title={t("ai.setupDescription", {
          missing: problems.map((problem) => t(`ai.setupMissing.${problem}`)).join(t("ai.setupMissingSeparator")),
        })}
      >
        {t("ai.setupTitle")}
      </span>
      <button
        type="button"
        className="hover:text-foreground flex shrink-0 cursor-pointer items-center gap-1"
        onClick={() => {
          setSettingsInitialPage("ai");
          SettingsWindow.open("settings");
        }}
      >
        <Settings2 className="size-3.5" />
        {t("ai.openSettings")}
      </button>
    </div>
  );
}

// 回答里的网络图片和笔记预览一样直接显示；不带来源页，免得图床按防盗链拒绝
function SafeMarkdownImage({ src, alt }: { src?: string; alt?: string }) {
  if (typeof src === "string" && /^(data:|blob:)/i.test(src)) return <img src={src} alt={alt ?? ""} />;
  const remote = remoteImageUrl(src);
  if (remote) return <img src={remote} alt={alt ?? ""} referrerPolicy="no-referrer" decoding="async" />;
  return <span className="text-muted-foreground">[{alt || "image"}]</span>;
}

function getContrastTextColor(bg: Color): string {
  const luminance = (0.299 * bg.r + 0.587 * bg.g + 0.114 * bg.b) / 255;
  return luminance > 0.6 ? "#000" : "#fff";
}

function isEntity(
  obj: unknown,
): obj is { isSelected: boolean; collisionBox: { getRectangle(): Rectangle }; color?: Color } {
  return typeof obj === "object" && obj !== null && "isSelected" in obj && "collisionBox" in obj;
}

type ContextWindowState =
  | { status: "loading" }
  | { status: "ready"; info: AIModelContextWindow }
  | { status: "unknown" }
  | { status: "error"; message: string };

/**
 * 「放到白板」：选中了一张卡片或一个分组时，放在它右边并连上线；没选或选了好几个时放在视野正中。
 */
function placeAnswerOnBoard(answerText: string, project: Project) {
  const selected = project.stageManager.getSelectedEntities();
  const source =
    selected.length === 1
      ? (selected.find((e) => e instanceof Section) ?? selected.find((e) => e instanceof ConnectableEntity))
      : undefined;
  const sourceRect = source?.collisionBox.getRectangle();
  const location = sourceRect
    ? new Vector(sourceRect.location.x + sourceRect.size.x + 100, sourceRect.location.y)
    : project.camera.location.subtract(new Vector(150, 40));
  const node = new TextNode(project, {
    text: answerText,
    color: new Color(0, 0, 0, 0),
    collisionBox: new CollisionBox([new Rectangle(location, new Vector(100, 50))]),
    sizeAdjust: "auto",
  });
  project.stageManager.add(node);
  if (source) project.nodeConnector.connectConnectableEntity(source, node);
  project.historyManager.recordStep();
  project.camera.bombMove(node.geometryCenter);
}

/** 「存为笔记」：问题当标题，回答当正文，存进研究文件夹最外层，存好就打开 */
async function saveAnswerAsNote(question: string, answerText: string): Promise<string> {
  const title = question.replace(/\s+/g, " ").trim().slice(0, 40) || "AI";
  const path = await ResearchFolder.saveNote(title, `# ${title}\n\n${answerText}\n`);
  await openDocumentFile(path);
  return path;
}

// 文案里带的标题、报错原文是给 React 显示的，不要再转义一遍
const RAW = { interpolation: { escapeValue: false } };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 输入法正在组字（拼音、假名选词）时按的回车、Esc 是给输入法的；WKWebView 里这时 keyCode 是 229 */
function isImeComposing(event: React.KeyboardEvent) {
  const native = event.nativeEvent as unknown as { isComposing?: boolean; keyCode?: number };
  return native.isComposing === true || native.keyCode === 229;
}

type ActiveChatController = {
  save: () => Promise<void>;
};

function formatSessionUpdatedAt(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(timestamp);
}

/**
 * host 承载这段对话（存记录、开本机程序），整个研究文件夹一份，不随标签页换。
 * board 是用户正在看的白板，跟着标签页走：界面上的「当前白板」、选中的卡片、下一条消息读写哪一块都看它。
 */
function AIChatWorkspace({ host, board, tabId }: { host: Project; board: Project | undefined; tabId: string }) {
  const project = board ?? host;
  const projectUri = getAIChatProjectKey(host);
  const viewKey = getAIChatViewKey(host);
  const [model] = Settings.use("aiModel");
  const [researchRoot] = Settings.use("researchFolderPath");
  const [sessionState, setSessionState] = useState<AIChatSessionProjectState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const panel = useContext(panelChromeContext);
  const side = panel === "right" || panel === "left" ? panel : undefined;
  const tab = useAtomValue(tabsAtom).find((candidate) => candidate.id === tabId);
  const [requesting, setRequesting] = useState(false);
  const [operationInProgress, setOperationInProgress] = useState(false);
  const operationInProgressRef = useRef(false);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deletingSession, setDeletingSession] = useState<AIChatSessionSummary | null>(null);
  const { t } = useTranslation("research");
  const activeChatController = useRef<ActiveChatController | null>(null);
  const references = useMemo(() => project.aiEngine.getProjectReferences(project), [project]);
  const [backend] = Settings.use("aiBackend");
  const [agentId] = Settings.use("aiLocalAgent");
  const [agentPaths] = Settings.use("aiLocalAgentPaths");
  const agentPath = agentPaths[agentId];
  const [catalog, refreshCatalog] = useLocalAgentCatalog();
  const contextWindowTokenLimitRef = useRef<number | undefined>(undefined);
  const conversationCount = useRef(0);
  const [conversation, setConversation] = useState<{ id: number; value: AIConversation } | null>(null);

  // 本机 AI 程序的进程跟着对话对象走：切换会话时沿用，换来源、换程序或关面板时结束。
  // 在 effect 里建而不是 useMemo，严格模式下重跑 effect 也不会拿到已经结束的那个
  const boardRef = useRef(board);
  boardRef.current = board;
  useEffect(() => {
    const value = host.aiEngine.createConversation(
      host,
      host.aiEngine.getProjectReferences(host),
      () => contextWindowTokenLimitRef.current,
      // 一轮里接着做时还用原来那块（它还开着的话），新的一条消息用现在看的这块
      (previous) => (previous && isBoardOpen(previous) ? previous : boardRef.current),
    );
    setConversation({ id: ++conversationCount.current, value });
    const unsubscribe = value.localAgent?.onControls?.((controls) => {
      if (controls.currentModel || controls.thoughtLevel)
        store.set(chatSourceAtom, { backend: "localAgent", agentId, controls });
    });
    return () => {
      unsubscribe?.();
      void value.localAgent?.dispose();
    };
  }, [host, backend, agentId, agentPath]);

  useEffect(
    () =>
      references.subscribe((snapshot) => {
        void AIProjectReferenceStore.save(project, snapshot).catch((saveError) => {
          toast.error(t("ai.chat.referencesSaveFailed", { message: errorText(saveError), ...RAW }));
        });
      }),
    [project, references],
  );

  useEffect(() => {
    let cancelled = false;
    setSessionState(null);
    setLoadError(null);
    AIChatSessionStore.initializeProject(getAIChatProjectKey(host))
      .then((initialSessionState) => {
        if (cancelled) return;
        setSessionState(initialSessionState);
      })
      .catch((error) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
    };
  }, [host, viewKey]);

  // 换到另一块白板：取回它的对象引用（n1、e1 对着哪张卡片）。取回之前不让发消息，免得新发的引用和旧的重号
  const [referencesReadyFor, setReferencesReadyFor] = useState<Project | null>(null);
  useEffect(() => {
    let cancelled = false;
    project.aiEngine.prepareProjectReferences(project).then(
      () => !cancelled && setReferencesReadyFor(project),
      (error) => !cancelled && setLoadError(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      cancelled = true;
    };
  }, [project]);

  // 以前对话按白板存。这块白板名下还有旧对话的话，并到研究文件夹的列表里，免得找不到
  const sessionsLoaded = sessionState !== null;
  useEffect(() => {
    if (!board || !sessionsLoaded) return;
    let cancelled = false;
    AIChatSessionStore.adoptSessions(getAIChatProjectKey(board), projectUri).then(
      (adopted) => {
        if (cancelled || adopted.length === 0) return;
        setSessionState(
          (state) =>
            state && {
              ...state,
              index: {
                ...state.index,
                sessions: [
                  ...state.index.sessions,
                  ...adopted.filter((summary) => !state.index.sessions.some((existing) => existing.id === summary.id)),
                ].sort((left, right) => right.updatedAt - left.updatedAt),
              },
            },
        );
      },
      (error) => !cancelled && toast.error(t("ai.chat.operationFailed", { message: errorText(error), ...RAW })),
    );
    return () => {
      cancelled = true;
    };
  }, [board, projectUri, sessionsLoaded]);

  async function saveCurrentSession() {
    await activeChatController.current?.save();
  }

  async function runSessionOperation(operation: () => Promise<void>) {
    if (requesting || operationInProgressRef.current) return;
    operationInProgressRef.current = true;
    setOperationInProgress(true);
    try {
      await operation();
    } catch (error) {
      toast.error(t("ai.chat.operationFailed", { message: errorText(error), ...RAW }));
    } finally {
      operationInProgressRef.current = false;
      setOperationInProgress(false);
    }
  }

  function handleCreateSession() {
    void runSessionOperation(async () => {
      await saveCurrentSession();
      const nextState = await AIChatSessionStore.createSession(projectUri);
      setSessionState(nextState);
      setHistoryOpen(false);
    });
  }

  function handleSwitchSession(sessionId: string) {
    if (!sessionState || sessionState.index.activeSessionId === sessionId) {
      setHistoryOpen(false);
      return;
    }
    void runSessionOperation(async () => {
      await saveCurrentSession();
      const nextState = await AIChatSessionStore.setActiveSession(projectUri, sessionId);
      setSessionState(nextState);
      setHistoryOpen(false);
    });
  }

  function startRenaming(session: AIChatSessionSummary) {
    setRenamingSessionId(session.id);
    setRenameDraft(session.title);
  }

  function handleRenameSession() {
    const sessionId = renamingSessionId;
    if (!sessionId || !renameDraft.trim()) return;
    void runSessionOperation(async () => {
      const nextState = await AIChatSessionStore.renameSession(projectUri, sessionId, renameDraft);
      setSessionState(nextState);
      setRenamingSessionId(null);
      setRenameDraft("");
    });
  }

  function handleDeleteRequest(session: AIChatSessionSummary) {
    if (session.messageCount > 0) {
      setDeletingSession(session);
      return;
    }
    deleteSession(session.id);
  }

  function deleteSession(sessionId: string) {
    void runSessionOperation(async () => {
      if (sessionState?.index.activeSessionId === sessionId) await saveCurrentSession();
      const nextState = await AIChatSessionStore.deleteSession(projectUri, sessionId);
      setSessionState(nextState);
      setDeletingSession(null);
      setRenamingSessionId(null);
    });
  }

  function handleClose() {
    void runSessionOperation(async () => {
      await saveCurrentSession();
      TabWorkspace.close(tabId);
    });
  }

  const handleCloseRef = useRef(handleClose);
  handleCloseRef.current = handleClose;
  useEffect(() => {
    aiWindowCloseHandlers.set(tabId, () => handleCloseRef.current());
    return () => {
      aiWindowCloseHandlers.delete(tabId);
    };
  }, [tabId]);

  const actionsDisabled = requesting || operationInProgress || !sessionState;

  // 标题栏说清这段对话存在哪：研究文件夹里。读写哪块白板看输入框上面的小标签
  const ownerName = researchRoot.split(/[\\/]/).filter(Boolean).pop() ?? researchRoot;

  const sessionTitle = sessionState?.activeSession.title || t("tabs.aiChat");
  const heading = (
    <div
      className="ai-head__where"
      data-pg-drag-region
      data-pg-docked-tab-id={side ? tabId : undefined}
      title={sessionTitle + "\n" + t("ai.chat.owner", { name: ownerName, ...RAW })}
      onMouseDown={(event) => {
        if (tab && side && event.button === 0) startTabDrag(tab, FIXED_SIDE_GROUP_IDS[side], event);
      }}
    >
      <span className="ai-head__title">{sessionTitle}</span>
    </div>
  );
  const closeLabel = t(side ? "shell.closeSidePanel" : "ai.chat.close");
  return (
    <div className="ai-panel">
      <div className="ai-head">
        {side && tab ? <TabContextMenu tab={tab}>{heading}</TabContextMenu> : heading}
        <AISourceMenu catalog={catalog} onOpen={refreshCatalog} model={model} disabled={actionsDisabled} />
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="ai-iconbtn"
              aria-label={t("ai.chat.history")}
              disabled={!sessionState}
              onClick={() => setHistoryOpen(true)}
            >
              <History />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t("ai.chat.history")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="ai-iconbtn"
              aria-label={t("ai.chat.new")}
              disabled={actionsDisabled}
              onClick={handleCreateSession}
            >
              <SquarePen />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t("ai.chat.new")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="ai-iconbtn"
              aria-label={closeLabel}
              disabled={!side && (requesting || operationInProgress)}
              onClick={() => (side ? setSidePanelPinned(side, false) : handleClose())}
            >
              <X />
            </button>
          </TooltipTrigger>
          <TooltipContent>{closeLabel}</TooltipContent>
        </Tooltip>
      </div>

      {loadError ? (
        <div className="text-destructive flex flex-1 items-center justify-center p-6 text-center text-sm">
          {t("ai.chat.loadFailed", { message: loadError, ...RAW })}
        </div>
      ) : !sessionState || !conversation ? (
        <div className="text-muted-foreground flex flex-1 items-center justify-center text-sm">
          {t("ai.chat.loading")}
        </div>
      ) : (
        <AIChatPanel
          key={`${sessionState.activeSession.id}:${conversation.id}`}
          host={host}
          project={project}
          referencesReady={referencesReadyFor === project}
          session={sessionState.activeSession}
          references={references}
          conversation={conversation.value}
          contextWindowTokenLimitRef={contextWindowTokenLimitRef}
          catalog={catalog}
          onControllerChange={(controller) => {
            activeChatController.current = controller;
          }}
          onRequestingChange={setRequesting}
          onSessionSaved={setSessionState}
        />
      )}

      <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
        <SheetContent side={side ?? "right"} className="w-80 sm:max-w-80">
          <SheetHeader>
            <SheetTitle>{t("ai.chat.history")}</SheetTitle>
            <SheetDescription>{t("ai.chat.historyHint")}</SheetDescription>
          </SheetHeader>
          <ScrollArea className="min-h-0 flex-1 px-3 pb-4">
            <div className="flex flex-col gap-1">
              {sessionState?.index.sessions.map((session) => {
                const isActive = session.id === sessionState.index.activeSessionId;
                const isRenaming = renamingSessionId === session.id;
                return (
                  <div
                    key={session.id}
                    className={cn("flex items-center rounded-md", isActive && "bg-accent text-accent-foreground")}
                  >
                    {isRenaming ? (
                      <div className="flex min-w-0 flex-1 items-center gap-1 p-1">
                        <Input
                          autoFocus
                          aria-label={t("ai.chat.titleLabel")}
                          value={renameDraft}
                          disabled={operationInProgress}
                          onChange={(event) => setRenameDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (isImeComposing(event)) return;
                            if (event.key === "Enter") handleRenameSession();
                            if (event.key === "Escape") setRenamingSessionId(null);
                          }}
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={t("ai.chat.saveTitle")}
                          disabled={!renameDraft.trim() || operationInProgress}
                          onClick={handleRenameSession}
                        >
                          <Check />
                        </Button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 rounded-md px-2 py-2 text-left disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={actionsDisabled}
                        onClick={() => handleSwitchSession(session.id)}
                      >
                        <span className="w-full truncate text-sm font-medium">{session.title}</span>
                        <span className="text-muted-foreground text-xs">
                          {formatSessionUpdatedAt(session.updatedAt)} ·{" "}
                          {t("ai.chat.messageCount", { count: session.messageCount })}
                        </span>
                      </button>
                    )}
                    {!isRenaming && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t("ai.chat.actions", { title: session.title, ...RAW })}
                            disabled={actionsDisabled}
                          >
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuGroup>
                            <DropdownMenuItem onSelect={() => startRenaming(session)}>
                              <Pencil />
                              {t("ai.chat.rename")}
                            </DropdownMenuItem>
                            <DropdownMenuItem variant="destructive" onSelect={() => handleDeleteRequest(session)}>
                              <Trash2 />
                              {t("ai.chat.delete")}
                            </DropdownMenuItem>
                          </DropdownMenuGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!deletingSession} onOpenChange={(open) => !open && setDeletingSession(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("ai.chat.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("ai.chat.deleteDescription", { title: deletingSession?.title ?? "", ...RAW })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("ai.chat.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={operationInProgress}
              onClick={() => deletingSession && deleteSession(deletingSession.id)}
            >
              {t("ai.chat.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function AIChatPanel({
  host,
  project,
  referencesReady,
  session,
  references,
  conversation,
  contextWindowTokenLimitRef,
  catalog,
  onControllerChange,
  onRequestingChange,
  onSessionSaved,
}: {
  /** 对话归谁：聊天记录按它存，不随标签页换 */
  host: Project;
  /** 用户正在看的白板；没开白板时就是 host */
  project: Project;
  /** project 的对象引用取回来了没有 */
  referencesReady: boolean;
  session: StoredAIChatSession;
  references: AIObjectReferenceRegistry;
  conversation: AIConversation;
  contextWindowTokenLimitRef: React.RefObject<number | undefined>;
  catalog: LocalAgentInfo[] | null;
  onControllerChange: (controller: ActiveChatController | null) => void;
  onRequestingChange: (requesting: boolean) => void;
  onSessionSaved: (state: AIChatSessionProjectState) => void;
}) {
  const [inputValue, setInputValue] = useState("");
  const messagesElRef = useRef<HTMLDivElement>(null);
  useChatCopy(messagesElRef);
  const [showTokenCount] = Settings.use("aiShowTokenCount");
  const [showDebug] = Settings.use("showDebug");
  const [apiBaseUrl] = Settings.use("aiApiBaseUrl");
  const [apiKey] = Settings.use("aiApiKey");
  const [model] = Settings.use("aiModel");
  const [manualContextWindow] = Settings.use("aiContextWindow");
  const [apiFormat] = Settings.use("aiApiFormat");
  const { t } = useTranslation("research");
  const localAgent = conversation.localAgent;
  const reportedAgentStatus = useLocalAgentStatus(localAgent, session.id);
  // 白板工具是按对话挂的，草稿白板没有文件照样用不了：现在看的是草稿时按「没有白板工具」提示
  const draftBoard = !isFolderChatProject(project) && !project.canonicalProjectPath;
  const agentStatus = useMemo(
    () =>
      reportedAgentStatus?.kind === "ready" && draftBoard
        ? { ...reportedAgentStatus, whiteboardTools: false }
        : reportedAgentStatus,
    [draftBoard, reportedAgentStatus],
  );
  const permission = useLocalAgentPermission(localAgent);
  const agentControls = useLocalAgentControls(localAgent, agentStatus?.kind === "ready");
  const [agentId] = Settings.use("aiLocalAgent");
  const [agentPaths] = Settings.use("aiLocalAgentPaths");
  const agentInfo = catalog?.find((agent) => agent.id === agentId);
  // 本机程序不用设置里的接口，接口没填也照常能用
  const configProblems = localAgent
    ? []
    : getAIConfigProblems({
        aiApiFormat: apiFormat,
        aiApiBaseUrl: apiBaseUrl,
        aiApiKey: apiKey,
        aiModel: model,
      });
  const [selection, setSelection] = useState({ count: 0, entityCount: 0, key: "" });
  // 点了「已选」小标签上的 ×，这一组选中就不随消息发；换了选中内容自动恢复
  const [excludedSelectionKey, setExcludedSelectionKey] = useState<string | null>(null);
  const includeSelection = selection.count > 0 && selection.key !== excludedSelectionKey;
  const noBoard = isFolderChatProject(project);
  // 正在读的文档和选中的那段字：显示成小标签，点 × 这条消息就不带
  const reading = useAtomValue(readingContextAtom);
  const includedReading = useAtomValue(includedReadingContextAtom);
  const setReadingExclusion = useSetAtom(readingExclusionAtom);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [contextWindowState, setContextWindowState] = useState<ContextWindowState>({ status: "loading" });
  const projectUri = getAIChatProjectKey(host);
  const boardKey = noBoard ? undefined : getAIChatProjectKey(project);
  const tabs = useAtomValue(tabsAtom);
  const messagesRef = useRef<UIMessage<AIMessageMetadata>[]>(session.messages);
  const lastSavedMessagesRef = useRef<UIMessage<AIMessageMetadata>[]>(session.messages);

  const persistMessages = useCallback(
    async (nextMessages: UIMessage<AIMessageMetadata>[]) => {
      // 引用还没取回来时手里的是空表，存了会把原来的盖掉
      if (referencesReady) await AIProjectReferenceStore.save(project, references.exportSnapshot());
      const nextState = await AIChatSessionStore.saveSession(projectUri, session.id, nextMessages);
      lastSavedMessagesRef.current = nextMessages;
      onSessionSaved(nextState);
    },
    [onSessionSaved, project, projectUri, references, referencesReady, session.id],
  );

  // 出错时在对话末尾显示一张说明卡片（出了什么事、为什么、怎么办），不再弹一闪而过的提示
  const { messages, setMessages, sendMessage, regenerate, stop, status, error, clearError, addToolApprovalResponse } =
    useChat<UIMessage<AIMessageMetadata>>({
      id: session.id,
      transport: conversation.transport,
      experimental_throttle: 50,
      sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    });
  // 本机程序的错误由输入框上方的提示说明，不再显示一遍
  const requestError = error && !(localAgent && error.message.startsWith("local-agent:")) ? error : undefined;
  const requesting = status === "submitted" || status === "streaming";
  const tokenUsage = useMemo(() => getTokenUsage(messages), [messages]);
  const contextUsage = useMemo(() => getCurrentContextUsage(messages), [messages]);
  const agentUsage = useMemo(() => getLocalAgentUsage(messages), [messages]);

  // 斜杠命令菜单：输入框里只有「/开头的一个词」时弹出，或点底栏的 / 按钮打开
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const commandListRef = useRef<HTMLDivElement>(null);
  const [commandPickerOpen, setCommandPickerOpen] = useState(false);
  const [commandMenuDismissed, setCommandMenuDismissed] = useState(false);
  const [commandIndex, setCommandIndex] = useState(0);
  const slashQuery = localAgent ? /^\/(\S*)$/.exec(inputValue)?.[1] : undefined;
  const commandQuery = slashQuery ?? (commandPickerOpen ? "" : undefined);
  const commandMatches = useMemo(
    () => (commandQuery === undefined ? [] : matchCommands(agentControls.commands, commandQuery)),
    [agentControls.commands, commandQuery],
  );
  const commandMenuOpen = commandMatches.length > 0 && !commandMenuDismissed;
  useEffect(() => {
    setCommandIndex(0);
    setCommandMenuDismissed(false);
  }, [commandQuery]);
  useEffect(() => {
    commandListRef.current?.querySelector(`[data-index="${commandIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }, [commandIndex]);

  // 看上下文用量的命令（Claude Code 的 /context、Codex 的 /status）不发进对话，改成弹层
  const contextCommand = localAgent ? LOCAL_AGENT_CONTEXT_COMMANDS[agentId] : undefined;
  const [contextPanelOpen, setContextPanelOpen] = useState(false);
  useEffect(() => {
    setContextPanelOpen(false);
  }, [localAgent, session.id]);

  function pickCommand(command: LocalAgentCommand) {
    if (command.name === contextCommand?.name) {
      if (slashQuery !== undefined) setInputValue("");
      setCommandPickerOpen(false);
      setContextPanelOpen(true);
      return;
    }
    // 从按钮打开时输入框里可能已经有字，命令放到最前面，后面的字当作命令参数
    const rest = slashQuery === undefined ? inputValue.trimStart() : "";
    setInputValue(`/${command.name} ${rest}`);
    setCommandPickerOpen(false);
    textareaRef.current?.focus();
  }

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // 停在底部时新内容出来就跟着往下走；往上翻看过去的内容时不再拽回去，改成显示「回到底部」
  const followRef = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  function handleFeedScroll() {
    const el = messagesElRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    followRef.current = near;
    setAtBottom(near);
  }
  function jumpToLatest() {
    const el = messagesElRef.current;
    if (!el) return;
    followRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }
  useLayoutEffect(() => {
    const el = messagesElRef.current;
    // 一帧一帧跟着长，不用平滑滚动：平滑滚到一半又来新字，会被当成用户往上翻了
    if (el && followRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, requesting, error]);

  useEffect(() => {
    let cancelled = false;
    contextWindowTokenLimitRef.current = undefined;
    if (localAgent) return;
    setContextWindowState({ status: "loading" });
    resolveAIModelContextWindow({
      apiBaseUrl: getEffectiveAIBaseUrl({ aiApiFormat: apiFormat, aiApiBaseUrl: apiBaseUrl }),
      apiKey,
      model,
      manualTokenLimit: manualContextWindow,
    })
      .then((info) => {
        if (cancelled) return;
        contextWindowTokenLimitRef.current = info?.tokenLimit;
        setContextWindowState(info ? { status: "ready", info } : { status: "unknown" });
      })
      .catch((contextWindowError) => {
        if (cancelled) return;
        contextWindowTokenLimitRef.current = undefined;
        setContextWindowState({
          status: "error",
          message: contextWindowError instanceof Error ? contextWindowError.message : String(contextWindowError),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, apiFormat, apiKey, contextWindowTokenLimitRef, localAgent, manualContextWindow, model]);

  useEffect(() => {
    // 引用快照找不回来时，新发的 n/e 引用不能和这段旧对话里出现过的重号；换了白板要对新的那块再留一次
    if (referencesReady) references.reserveRefsMentionedIn(JSON.stringify(messagesRef.current));
  }, [references, referencesReady, session.id]);

  // 这一轮用的是哪块白板：回答上记一笔，别的白板上的回答里 n1、e1 就不当成这块白板的卡片；白板中途被关掉就停下
  const runBoardRef = useRef<Project | undefined>(undefined);
  const wasRequesting = useRef(false);
  useEffect(() => {
    if (requesting === wasRequesting.current) return;
    wasRequesting.current = requesting;
    if (requesting) {
      // 等用户批准工具后接着做的那一轮，还是原来那块白板
      const last = messages.at(-1);
      const continued =
        last?.role === "assistant" && last.metadata?.board
          ? tabs.find(
              (tab): tab is Project =>
                tab instanceof Project && !tab.closing && getAIChatProjectKey(tab) === last.metadata?.board,
            )
          : undefined;
      runBoardRef.current = continued ?? (noBoard ? undefined : project);
      return;
    }
    const ran = runBoardRef.current;
    runBoardRef.current = undefined;
    if (!ran) return;
    const key = getAIChatProjectKey(ran);
    setMessages((current) => {
      const last = current.at(-1);
      if (!last || last.role !== "assistant" || last.metadata?.board === key) return current;
      return [...current.slice(0, -1), { ...last, metadata: { ...last.metadata, board: key } }];
    });
  }, [requesting]);
  useEffect(() => {
    const ran = runBoardRef.current;
    if (requesting && ran && !tabs.some((tab) => tab === ran && !tab.closing)) void stop();
  }, [requesting, stop, tabs]);

  useEffect(() => {
    setMessages(session.messages);
    messagesRef.current = session.messages;
    lastSavedMessagesRef.current = session.messages;
    setSessionLoaded(true);
  }, [session.id, setMessages]);

  useEffect(() => {
    onRequestingChange(requesting);
    return () => onRequestingChange(false);
  }, [onRequestingChange, requesting]);

  useEffect(() => {
    onControllerChange({
      save: async () => {
        await persistMessages(messagesRef.current);
      },
    });
    return () => onControllerChange(null);
  }, [onControllerChange, persistMessages]);

  useEffect(() => {
    if (!sessionLoaded || requesting || messages === lastSavedMessagesRef.current) return;
    const timeout = window.setTimeout(() => {
      void persistMessages(messages).catch((saveError) => {
        toast.error(t("ai.chat.saveFailed", { message: errorText(saveError), ...RAW }));
      });
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [messages, persistMessages, requesting, sessionLoaded]);

  useEffect(() => {
    const interval = setInterval(() => {
      const entities = project.stageManager.getSelectedEntities();
      const associations = project.stageManager.getSelectedAssociations();
      const key = selectionKey(project);
      setSelection((previous) =>
        previous.key === key
          ? previous
          : { count: entities.length + associations.length, entityCount: entities.length, key },
      );
    }, 300);
    return () => clearInterval(interval);
  }, [project]);

  // 打开面板或换会话时就启动本机程序，底栏的模型、模式下拉不必等发了第一条消息才出现
  useEffect(() => {
    if (!localAgent || !sessionLoaded) return;
    // 启动失败会经状态显示在输入框上方的提示里，这里不再重复弹
    localAgent.prepareSession(session.id).catch(() => undefined);
  }, [localAgent, session.id, sessionLoaded]);

  function switchAgentControl(action: "setMode" | "setModel" | "setThoughtLevel", id: string) {
    if (!localAgent) return;
    return localAgent[action](id).catch((error) =>
      toast.error(
        t("ai.composer.switchFailed", {
          detail: error instanceof Error ? error.message : String(error),
          interpolation: { escapeValue: false },
        }),
      ),
    );
  }

  useEffect(() => {
    const consume = () => {
      const initialInput = takePendingInitialInput();
      if (initialInput) setInputValue(initialInput);
    };
    consume();
    pendingInitialTextListeners.add(consume);
    return () => {
      pendingInitialTextListeners.delete(consume);
    };
  }, []);

  useEffect(() => {
    let frame = 0;
    const unsubscribe = subscribeReadingAiDraft((text) => {
      setInputValue((previous) => (previous ? `${previous}\n\n${text}` : text));
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const textarea = textareaRef.current;
        textarea?.focus();
        textarea?.setSelectionRange(textarea.value.length, textarea.value.length);
      });
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, []);

  function handleUserSend() {
    if (sendText(inputValue)) setInputValue("");
  }

  // 「阶段小结」「出 PPT」要发的话：会话读好、不在回答中时直接发出去；发不了就放进输入框，说明原因
  function sendText(rawText: string, withSelection = true): boolean {
    const text = rawText.trim();
    if (contextCommand && text === `/${contextCommand.name}`) {
      if (!sessionLoaded) return false;
      setContextPanelOpen(true);
      return true;
    }
    if (!text || requesting || !sessionLoaded || !referencesReady || configProblems.length > 0) return false;
    // 斜杠命令必须在提示词最前面程序才认，不加选中内容的前缀
    const isCommand = localAgent !== undefined && isLocalAgentCommand(text);
    const selectedObjects =
      !withSelection || isCommand || noBoard || selectionKey(project) === excludedSelectionKey
        ? []
        : [...project.stageManager.getSelectedEntities(), ...project.stageManager.getSelectedAssociations()];
    const refs = new Map(selectedObjects.map((object) => [object.uuid, references.getOrCreateRef(object)]));
    // 编号之外再带上选中对象的内容，AI 不用先调工具就知道选的是什么
    const cards = buildSelectedContext(project, selectedObjects, (uuid) => refs.get(uuid));
    const prefix = refs.size > 0 ? `[selected: ${[...refs.values()].join(" ")}]\n${cards ? `${cards}\n` : ""}` : "";
    const messageText = prefix + text;
    host.aiEngine.getRequestTraceBuffer().capturePendingInput(session.id, messageText);
    clearError();
    followRef.current = true;
    sendMessage({ text: messageText });
    return true;
  }

  function retry() {
    followRef.current = true;
    clearError();
    void regenerate();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (commandMenuOpen && !isImeComposing(e)) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setCommandIndex((index) => (index + step + commandMatches.length) % commandMatches.length);
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        pickCommand(commandMatches[Math.min(commandIndex, commandMatches.length - 1)]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setCommandMenuDismissed(true);
        setCommandPickerOpen(false);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      // 输入法选词时按的回车不算发送
      if (isImeComposing(e)) {
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      handleUserSend();
    }
  }

  const ObjectRefCode = useCallback(
    ({ children, ...props }: any) => {
      const text = typeof children === "string" ? children : String(children ?? "");
      const stageObject = references.tryResolve(text);
      if (!stageObject || !isEntity(stageObject)) {
        return <code {...props}>{children}</code>;
      }

      const hasColor = "color" in stageObject && stageObject.color instanceof Color;
      const bgColor = hasColor ? (stageObject.color as Color).toHexStringWithoutAlpha() : undefined;
      const textColor = hasColor ? getContrastTextColor(stageObject.color as Color) : undefined;

      const hasText = "text" in stageObject && typeof stageObject.text === "string";
      const textPreview = hasText
        ? `${(stageObject.text as string).split("\n")[0]} `
        : `${getOriginalNameOf(stageObject.constructor)} ${text}`;

      const handleClick = () => {
        project.stageManager.clearSelectAll();
        stageObject.isSelected = true;
        const center = stageObject.collisionBox.getRectangle().center;
        project.camera.bombMove(center);
      };

      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className="hover:ring-primary/50 inline-flex cursor-pointer items-center rounded px-1.5 py-0.5 text-xs transition-all hover:ring-2"
              style={bgColor ? { backgroundColor: bgColor, color: textColor } : undefined}
              onClick={handleClick}
            >
              {textPreview}
            </span>
          </TooltipTrigger>
          <TooltipContent>{text}</TooltipContent>
        </Tooltip>
      );
    },
    [project, references],
  );

  const markdownComponents = useMemo<Record<string, React.ComponentType<any>>>(
    () => ({ inlineCode: ObjectRefCode, img: SafeMarkdownImage, a: ChatLinkAnchor }),
    [ObjectRefCode],
  );
  // 在别的白板上得到的回答：里面的 n1、e1 不是这块白板的，照普通文字显示，不能点
  const otherBoardComponents = useMemo<Record<string, React.ComponentType<any>>>(
    () => ({ img: SafeMarkdownImage, a: ChatLinkAnchor }),
    [],
  );

  // 接口暂时不可用时仍能查看历史、复制内容和打开文件。
  const needsSetup = configProblems.length > 0;

  // 开头的几个常用问题按眼下有什么来给：开着白板、选了卡片、正在读文档
  const quickPrompts = (
    includedReading
      ? [
          ...(includedReading.selection ? [{ icon: TextQuote, text: t("ai.quickPrompts.explainExcerpt") }] : []),
          { icon: FileText, text: t("ai.quickPrompts.summarizeReading", { title: includedReading.title, ...RAW }) },
          {
            icon: ListChecks,
            text: t(includedReading.kind === "pdf" ? "ai.quickPrompts.explainPage" : "ai.quickPrompts.extractTasks"),
          },
          ...(!noBoard ? [{ icon: Workflow, text: t("ai.quickPrompts.relateBoard") }] : []),
        ]
      : noBoard
        ? [
            { icon: FolderOpen, text: t("ai.quickPrompts.folderOverview") },
            { icon: ListOrdered, text: t("ai.quickPrompts.readingList") },
          ]
        : [
            { icon: Workflow, text: t("ai.quickPrompts.lineOfThought") },
            { icon: ListChecks, text: t("ai.quickPrompts.whatIsMissing") },
            ...(includeSelection ? [{ icon: MousePointerClick, text: t("ai.quickPrompts.explainSelected") }] : []),
          ]
  ).slice(0, 4);
  const boardName = project.uri.scheme === "file" ? displayWorkspaceName(project.title) : project.title;
  const agentName = agentInfo?.name ?? agentId;
  const statusText = !sessionLoaded
    ? t("ai.composer.loadingMemory")
    : agentStatus?.kind === "starting"
      ? t("ai.localAgent.starting", { name: agentInfo?.name ?? agentId })
      : null;
  const working = requesting ? workingLabel(messages, t) : null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {localAgent && contextCommand && contextPanelOpen && (
        <LocalAgentContextPanel
          transport={localAgent}
          chatId={session.id}
          agentName={agentInfo?.name ?? agentId}
          command={contextCommand}
          usage={agentUsage}
          onClose={() => {
            setContextPanelOpen(false);
            textareaRef.current?.focus();
          }}
        />
      )}
      <div className="ai-feedwrap">
        <div ref={messagesElRef} className="ai-feed" onScroll={handleFeedScroll}>
          <div className={cn("ai-feed__inner", messages.length === 0 && "ai-feed__inner--empty")}>
            {messages.length === 0 ? (
              <div className="ai-empty">
                <div className="ai-empty__intro">
                  <h2 className="ai-empty__title">
                    {t(includedReading ? "ai.emptyReading" : noBoard ? "ai.emptyTitleFolder" : "ai.emptyTitle")}
                  </h2>
                  <p className="ai-empty__lead">
                    {includedReading
                      ? includedReading.page
                        ? t("ai.composer.readingPage", {
                            title: includedReading.title,
                            page: includedReading.page,
                            ...RAW,
                          })
                        : includedReading.title
                      : noBoard
                        ? t(localAgent ? "ai.emptyDescriptionFolderLocal" : "ai.emptyDescriptionFolder", {
                            name: agentName,
                          })
                        : localAgent
                          ? t("ai.emptyDescriptionLocal", { name: agentName })
                          : t("ai.emptyDescription")}
                  </p>
                </div>
                <div className="ai-start" role="group" aria-label={t("ai.startWith")}>
                  {quickPrompts.map(({ icon: Icon, text: prompt }) => (
                    <button
                      key={prompt}
                      type="button"
                      className="ai-start__item"
                      disabled={needsSetup || requesting || !sessionLoaded}
                      onClick={() => sendText(prompt)}
                    >
                      <Icon aria-hidden />
                      <span>{prompt}</span>
                      <ArrowRight aria-hidden />
                    </button>
                  ))}
                </div>
                {!includedReading && (
                  <p className="ai-empty__hint">{t(noBoard ? "ai.emptyHintFolder" : "ai.emptyHint")}</p>
                )}
              </div>
            ) : (
              <>
                {messages.map((message, index) => (
                  <MessageBubble
                    key={message.id}
                    message={message as any}
                    components={
                      message.metadata?.board && message.metadata.board !== boardKey
                        ? otherBoardComponents
                        : markdownComponents
                    }
                    project={project}
                    question={index > 0 ? userMessageText(messages[index - 1]) : ""}
                    isLast={index === messages.length - 1}
                    requesting={requesting}
                    onToolApproval={async (id, approved) => {
                      await addToolApprovalResponse({ id, approved });
                    }}
                  />
                ))}
                {working && (
                  <div className="ai-working" role="status">
                    <span className="ai-dots" aria-hidden>
                      {[0, 1, 2, 1, 2, 3, 2, 3, 4].map((delay, index) => (
                        <i key={index} style={{ "--d": delay } as React.CSSProperties} />
                      ))}
                    </span>
                    {working}
                  </div>
                )}
                {localAgent && permission && (
                  <LocalAgentPermissionCard
                    request={permission}
                    agentName={agentInfo?.name ?? permission.agentId}
                    onRespond={(optionId) => localAgent.respondPermission(permission.requestId, optionId)}
                  />
                )}
                {requestError && !requesting && <AIRequestErrorCard error={requestError} onRetry={retry} />}
              </>
            )}
          </div>
        </div>
        {!atBottom && messages.length > 0 && (
          <button type="button" className="ai-jump" onClick={jumpToLatest}>
            <ArrowDown />
            {t("ai.chat.jumpToLatest")}
          </button>
        )}
      </div>

      <div className="ai-dock">
        {needsSetup && <AIConfigNotice problems={configProblems} />}
        {localAgent && !requesting && (
          <LocalAgentNotice
            status={agentStatus}
            agent={agentInfo}
            agentId={agentId}
            missing={catalog !== null && !isLocalAgentReady(agentInfo, agentPaths[agentId])}
            noBoard={noBoard}
            onRetry={retry}
            onAcknowledge={() => localAgent.acknowledgeRecovery(session.id)}
          />
        )}
        {/* 一个圆角框，从上到下是这条消息会带上的东西（小胶囊）、打字区、底栏 */}
        <div className="ai-composer">
          {commandMenuOpen && (
            <div
              ref={commandListRef}
              role="listbox"
              aria-label={t("ai.composer.commands")}
              className="bg-popover text-popover-foreground absolute right-0 bottom-full left-0 z-20 mb-1 max-h-64 overflow-y-auto rounded-lg border p-1 shadow-md"
            >
              {commandMatches.map((command, index) => (
                <button
                  key={command.name}
                  type="button"
                  role="option"
                  aria-selected={index === commandIndex}
                  data-index={index}
                  className={cn(
                    "flex w-full cursor-pointer flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left",
                    index === commandIndex && "bg-accent text-accent-foreground",
                  )}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setCommandIndex(index)}
                  onClick={() => pickCommand(command)}
                >
                  <span className="flex w-full min-w-0 items-baseline gap-1.5 text-sm">
                    <span className="shrink-0 font-mono">/{command.name}</span>
                    {command.hint && <span className="text-muted-foreground truncate text-xs">{command.hint}</span>}
                  </span>
                  {command.description && (
                    <span className="text-muted-foreground line-clamp-1 text-xs">{command.description}</span>
                  )}
                </button>
              ))}
            </div>
          )}
          <div className="ai-chips">
            {noBoard ? (
              <ContextChip icon={<FolderOpen />} label={t("ai.composer.folder")} title={t("ai.composer.folderHint")} />
            ) : (
              <ContextChip
                icon={<Waypoints />}
                label={boardName}
                title={t("ai.composer.board", { name: boardName, ...RAW })}
              />
            )}
            {includeSelection && !noBoard && (
              <ContextChip
                icon={<MousePointerClick />}
                label={t("ai.composer.selected", { count: selection.count })}
                title={t("ai.composer.selectedHint")}
                removeLabel={t("ai.composer.removeSelected")}
                onRemove={() => setExcludedSelectionKey(selection.key)}
              />
            )}
            {includedReading && (
              <ContextChip
                icon={<FileText />}
                label={
                  includedReading.page
                    ? t("ai.composer.readingPage", { title: includedReading.title, page: includedReading.page, ...RAW })
                    : includedReading.title
                }
                title={t("ai.composer.readingHint")}
                removeLabel={t("ai.composer.removeReading")}
                onRemove={() => setReadingExclusion({ path: includedReading.path })}
              />
            )}
            {includedReading?.selection && (
              <ContextChip
                icon={<TextQuote />}
                label={includedReading.selection.text.replace(/\s+/g, " ")}
                title={t("ai.composer.quoteHint")}
                removeLabel={t("ai.composer.removeQuote")}
                onRemove={() => setReadingExclusion({ selection: includedReading.selection?.text })}
              />
            )}
            {reading && !includedReading && (
              <button type="button" className="ai-chip ai-chip--add" onClick={() => setReadingExclusion({})}>
                <Plus />
                <span className="ai-chip__label">{t("ai.composer.addReading", { title: reading.title, ...RAW })}</span>
              </button>
            )}
          </div>
          <Textarea
            ref={textareaRef}
            placeholder={
              noBoard
                ? t("ai.inputPlaceholderFolder")
                : localAgent && agentControls.commands.length > 0
                  ? t("ai.inputPlaceholderCommands")
                  : t("ai.inputPlaceholder")
            }
            className="ai-textarea focus-visible:ring-0 dark:bg-transparent"
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={() => setCommandMenuDismissed(false)}
            onBlur={() => {
              setCommandMenuDismissed(true);
              setCommandPickerOpen(false);
            }}
            value={inputValue}
            disabled={requesting || !sessionLoaded}
          />
          <div className="ai-composer__bar">
            {localAgent && agentControls.commands.length > 0 && (
              <button
                type="button"
                className={cn(composerMenuTriggerClass, "px-2 font-mono")}
                title={t("ai.composer.commands")}
                aria-label={t("ai.composer.commands")}
                disabled={requesting || !sessionLoaded}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  textareaRef.current?.focus();
                  setCommandMenuDismissed(false);
                  if (inputValue.trim()) setCommandPickerOpen(true);
                  else setInputValue("/");
                }}
              >
                /
              </button>
            )}
            {localAgent && (
              <>
                <LocalAgentModeMenu
                  controls={agentControls}
                  disabled={requesting || !sessionLoaded || agentStatus?.kind !== "ready"}
                  onSelect={(id) => switchAgentControl("setMode", id)}
                />
                <LocalAgentModelMenu
                  controls={agentControls}
                  disabled={requesting || !sessionLoaded || agentStatus?.kind !== "ready"}
                  onSelect={(id) => switchAgentControl("setModel", id)}
                  onSelectThoughtLevel={(id) => switchAgentControl("setThoughtLevel", id)}
                />
              </>
            )}
            <div className="min-w-0 flex-1" />
            {statusText && (
              <span className="ai-composer__status" title={statusText}>
                {statusText}
              </span>
            )}
            {localAgent ? (
              <LocalAgentContextUsage
                usage={agentUsage}
                agentName={agentInfo?.name ?? agentId}
                onOpen={contextCommand ? () => setContextPanelOpen(true) : undefined}
              />
            ) : (
              <ContextWindowUsage
                usage={contextUsage}
                state={contextWindowState}
                sessionTotalTokens={tokenUsage.totalTokens}
                showTokenCount={showTokenCount}
                inputTokens={tokenUsage.inputTokens}
                outputTokens={tokenUsage.outputTokens}
              />
            )}
            {requesting ? (
              <button
                type="button"
                className="ai-send ai-send--stop"
                aria-label={t("ai.composer.stop")}
                title={t("ai.composer.stop")}
                onClick={stop}
              >
                <Square className="fill-current" />
              </button>
            ) : (
              <button
                type="button"
                className="ai-send"
                aria-label={t("ai.composer.send")}
                title={t("ai.composer.send")}
                onClick={handleUserSend}
                disabled={needsSetup || !sessionLoaded || !inputValue.trim()}
              >
                <ArrowUp />
              </button>
            )}
          </div>
        </div>
        {showDebug && (
          <AIRequestTraceView buffer={host.aiEngine.getRequestTraceBuffer()} activeSessionId={session.id} />
        )}
      </div>
    </div>
  );
}

// 名字以输入开头的排前面，名字里含输入的排后面；程序报什么就列什么
function matchCommands(commands: LocalAgentCommand[], query: string) {
  const q = query.toLowerCase();
  const name = (command: LocalAgentCommand) => command.name.toLowerCase();
  return [
    ...commands.filter((command) => name(command).startsWith(q)),
    ...commands.filter((command) => !name(command).startsWith(q) && name(command).includes(q)),
  ];
}

function ContextChip({
  icon,
  label,
  title,
  removeLabel,
  onRemove,
}: {
  icon: React.ReactNode;
  label: string;
  title: string;
  removeLabel?: string;
  onRemove?: () => void;
}) {
  return (
    <span title={title} className={cn("ai-chip", onRemove && "ai-chip--removable")}>
      {icon}
      <span className="ai-chip__label">{label}</span>
      {onRemove && (
        <button type="button" aria-label={removeLabel} title={removeLabel} className="ai-chip__x" onClick={onRemove}>
          <X />
        </button>
      )}
    </span>
  );
}

function selectionKey(project: Project) {
  return [...project.stageManager.getSelectedEntities(), ...project.stageManager.getSelectedAssociations()]
    .map((object) => object.uuid)
    .join(",");
}

function getTokenUsage(messages: UIMessage<AIMessageMetadata>[]) {
  return messages.reduce(
    (usage, message) => {
      usage.inputTokens += message.metadata?.inputTokens ?? 0;
      usage.outputTokens += message.metadata?.outputTokens ?? 0;
      usage.totalTokens += message.metadata?.totalTokens ?? 0;
      return usage;
    },
    { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  );
}

function formatTokenCount(value: number) {
  return value.toLocaleString();
}

type CurrentContextUsage = {
  inputTokens: number;
  outputTokens: number;
  usedTokens: number;
};

function getCurrentContextUsage(messages: UIMessage<AIMessageMetadata>[]): CurrentContextUsage | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const metadata = messages[index].metadata;
    if (typeof metadata?.lastStepInputTokens !== "number") continue;
    const outputTokens = metadata.lastStepOutputTokens ?? 0;
    return {
      inputTokens: metadata.lastStepInputTokens,
      outputTokens,
      usedTokens: metadata.lastStepInputTokens + outputTokens,
    };
  }
  return null;
}

// 本机程序每轮报一次 usage_update（已用多少、上限多少），存在消息的 metadata 里，取最新的一条
function getLocalAgentUsage(messages: UIMessage<AIMessageMetadata>[]): { used: number; size: number } | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const usage = (messages[index].metadata as { localAgentUsage?: { used?: unknown; size?: unknown } } | undefined)
      ?.localAgentUsage;
    if (typeof usage?.used === "number" && typeof usage.size === "number" && usage.size > 0)
      return { used: usage.used, size: usage.size };
  }
  return null;
}

function formatCompactTokenCount(value: number) {
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function UsageRing({ percentage }: { percentage: number }) {
  const ringClass = percentage >= 90 ? "stroke-destructive" : percentage >= 70 ? "stroke-amber-500" : "stroke-primary";
  const circumference = 2 * Math.PI * 6;
  return (
    <svg viewBox="0 0 16 16" className="size-4 -rotate-90" aria-hidden>
      <circle cx="8" cy="8" r="6" className="stroke-border fill-none" strokeWidth="2" />
      <circle
        cx="8"
        cy="8"
        r="6"
        className={cn("fill-none", ringClass)}
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={`${(percentage / 100) * circumference} ${circumference}`}
      />
    </svg>
  );
}

/** 本机程序的上下文用量：数字是程序自己每轮报上来的已用量和上限 */
function LocalAgentContextUsage({
  usage,
  agentName,
  onOpen,
}: {
  usage: { used: number; size: number } | null;
  agentName: string;
  onOpen?: () => void;
}) {
  const { t } = useTranslation("research");
  const percentage = usage ? Math.min(100, (usage.used / usage.size) * 100) : 0;
  const summary = usage
    ? t("ai.composer.contextUsed", {
        used: formatCompactTokenCount(usage.used),
        size: formatCompactTokenCount(usage.size),
        percent: `${percentage.toFixed(1)}%`,
      })
    : t("ai.composer.contextEmpty");
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={cn(
            "text-muted-foreground flex h-7 shrink-0 items-center rounded-md px-1 outline-none focus-visible:ring-2",
            onOpen ? "hover:bg-accent cursor-pointer" : "cursor-default",
          )}
          aria-label={summary}
          onClick={onOpen}
        >
          <UsageRing percentage={percentage} />
        </button>
      </TooltipTrigger>
      <TooltipContent>
        <div className="flex flex-col gap-1">
          <div>{summary}</div>
          {usage && <div>{t("ai.composer.contextFrom", { name: agentName })}</div>}
          {onOpen && <div>{t("ai.composer.contextOpen")}</div>}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

/** 底栏右边的上下文用量小圆圈，细节放在悬停提示里 */
function ContextWindowUsage({
  usage,
  state,
  sessionTotalTokens,
  showTokenCount,
  inputTokens,
  outputTokens,
}: {
  usage: CurrentContextUsage | null;
  state: ContextWindowState;
  sessionTotalTokens: number;
  showTokenCount: boolean;
  inputTokens: number;
  outputTokens: number;
}) {
  const tokenLimit = state.status === "ready" ? state.info.tokenLimit : undefined;
  const percentage = tokenLimit && usage ? Math.min(100, (usage.usedTokens / tokenLimit) * 100) : 0;
  const { t } = useTranslation("research");
  const usedText = usage ? formatCompactTokenCount(usage.usedTokens) : "--";
  const limitText =
    state.status === "loading"
      ? t("ai.usage.limitLoading")
      : state.status === "ready"
        ? `${formatCompactTokenCount(state.info.tokenLimit)} · ${usage ? `${((usage.usedTokens / state.info.tokenLimit) * 100).toFixed(1)}%` : "--"}`
        : state.status === "error"
          ? t("ai.usage.limitFailed")
          : t("ai.usage.limitUnknown");
  const summary = `${usedText} / ${limitText}`;
  const source =
    state.status === "ready"
      ? state.info.source === "openrouter"
        ? "OpenRouter"
        : t("ai.usage.sourceManual")
      : t("ai.usage.sourceUnknown");
  const none = t("ai.usage.none");
  // 还没用量时一个空圈看着像在转圈加载，先不放
  if (!usage && !showTokenCount) return null;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className="text-muted-foreground flex h-7 shrink-0 items-center gap-1 rounded-md px-1 text-xs outline-none focus-visible:ring-2"
          tabIndex={0}
          role="status"
          aria-label={t("ai.usage.label", { summary })}
        >
          {showTokenCount && (
            <span>
              ↑{formatCompactTokenCount(inputTokens)} ↓{formatCompactTokenCount(outputTokens)}
            </span>
          )}
          <UsageRing percentage={percentage} />
        </div>
      </TooltipTrigger>
      <TooltipContent>
        <div className="flex min-w-56 flex-col gap-1">
          <div>{t("ai.usage.context", { summary })}</div>
          <div>{t("ai.usage.basis")}</div>
          <div>{t("ai.usage.lastInput", { value: usage ? formatTokenCount(usage.inputTokens) : none })}</div>
          <div>{t("ai.usage.lastOutput", { value: usage ? formatTokenCount(usage.outputTokens) : none })}</div>
          <div>{t("ai.usage.sessionTotal", { value: formatTokenCount(sessionTotalTokens) })}</div>
          <div>{t("ai.usage.limitSource", { source })}</div>
          {state.status === "error" && <div>{t("ai.usage.error", { message: state.message, ...RAW })}</div>}
          {state.status === "unknown" && <div>{t("ai.usage.setManually")}</div>}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

function MessageBubble({
  message,
  components,
  project,
  question,
  isLast,
  requesting,
  onToolApproval,
}: {
  message: any;
  components?: Record<string, React.ComponentType<any>>;
  project: Project;
  /** 这条回答前面那个问题，「存为笔记」拿它当标题 */
  question: string;
  isLast: boolean;
  requesting: boolean;
  onToolApproval: (id: string, approved: boolean) => Promise<void>;
}) {
  const { t } = useTranslation("research");
  const isUser = message.role === "user";
  const rawParts = (Array.isArray(message.parts) ? message.parts : []).filter(
    (part: any) => part.type !== "step-start",
  );
  // 你的消息开头带着选中对象的编号和内容，显示时收成一个小标签
  const selectionRefs: string[] = [];
  const parts = isUser
    ? rawParts.map((part: any) => {
        if (part.type !== "text") return part;
        const { refs, body } = splitSelectionContext(String(part.text ?? ""));
        selectionRefs.push(...refs);
        return { ...part, text: body };
      })
    : rawParts;
  const finished = !isUser && (!isLast || !requesting);
  const copyText = replyText(message, parts);
  const [saving, setSaving] = useState(false);

  async function saveNote() {
    if (saving) return;
    setSaving(true);
    try {
      const path = await saveAnswerAsNote(question, copyText);
      toast.success(t("ai.answer.noteSaved", { name: ResearchFolder.toRelative(path), ...RAW }));
    } catch (error) {
      toast.error(t("ai.answer.noteFailed", { message: errorText(error), ...RAW }));
    } finally {
      setSaving(false);
    }
  }

  const fallbackText = (
    <Streamdown
      className="pg-ai-markdown ai-md"
      plugins={{ code }}
      rehypePlugins={chatLinkRehypePlugins}
      components={components}
      animated={!isUser}
      isAnimating={!isUser && isLast && requesting}
      caret={!isUser && isLast ? "circle" : undefined}
    >
      {String(message.content ?? "")}
    </Streamdown>
  );

  // 你的消息：靠右的小气泡，带了选中对象时下面一行小字说明
  if (isUser) {
    return (
      <MessageCopyMenu text={copyText}>
        <div className="ai-msg ai-msg--user">
          <div className="ai-ubub">
            {parts.length > 0
              ? parts.map((part: any, index: number) => (
                  <MessagePart
                    key={`${part.type}-${index}`}
                    part={part}
                    components={components}
                    onToolApproval={onToolApproval}
                  />
                ))
              : fallbackText}
          </div>
          {selectionRefs.length > 0 && (
            <span className="ai-ubub__chip" title={selectionRefs.join(" ")}>
              <MousePointerClick />
              {t("ai.composer.sentSelected", { count: selectionRefs.length })}
            </span>
          )}
          {copyText && (
            <div className="ai-acts">
              <CopyReplyButton text={copyText} />
            </div>
          )}
        </div>
      </MessageCopyMenu>
    );
  }

  // AI 的回答不套气泡，直接排文字；接连的几次工具调用收进一个小框
  return (
    <MessageCopyMenu text={copyText}>
      <div className="ai-msg">
        {parts.length > 0
          ? groupParts(parts).map((segment, index) =>
              segment.kind === "tools" ? (
                <ToolGroup key={`tools-${segment.parts[0].toolCallId ?? index}`} parts={segment.parts} />
              ) : (
                <MessagePart
                  key={segment.part.toolCallId ?? `${segment.part.type}-${index}`}
                  part={segment.part}
                  components={components}
                  isAnimating={isLast && requesting}
                  showCaret={isLast}
                  onToolApproval={onToolApproval}
                />
              ),
            )
          : fallbackText}
        {copyText && (
          <div className={cn("ai-acts", isLast && "ai-acts--shown")}>
            <CopyReplyButton text={copyText} />
            {finished && ResearchFolder.getRoot() && (
              <AnswerAction
                icon={<NotebookPen />}
                label={t("ai.answer.saveNote")}
                disabled={saving}
                onClick={() => void saveNote()}
              />
            )}
            {finished && !isFolderChatProject(project) && (
              <AnswerAction
                icon={<SquarePlus />}
                label={t("ai.answer.placeOnBoard")}
                onClick={() => placeAnswerOnBoard(copyText, project)}
              />
            )}
          </div>
        )}
      </div>
    </MessageCopyMenu>
  );
}

type PartSegment = { kind: "part"; part: any } | { kind: "tools"; parts: any[] };

/** 接连的工具调用归成一组；等你批准的那一个单独显示成卡片 */
function groupParts(parts: any[]): PartSegment[] {
  const segments: PartSegment[] = [];
  for (const part of parts) {
    const last = segments.at(-1);
    if (isAIToolPart(part) && part.state !== "approval-requested") {
      if (last?.kind === "tools") last.parts.push(part);
      else segments.push({ kind: "tools", parts: [part] });
    } else {
      segments.push({ kind: "part", part });
    }
  }
  return segments;
}

/** 回答下面那排小按钮：最后一条回答一直显示，别的鼠标移上去才出现 */
function AnswerAction({
  icon,
  label,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="ai-iconbtn ai-iconbtn--sm"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          {icon}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** 用户消息去掉开头选中对象之后的正文 */
function userMessageText(message: UIMessage): string {
  if (message.role !== "user") return "";
  const text = message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
  return splitSelectionContext(text).body.trim();
}

/** 接口出错：照「出了什么事 → 为什么 → 怎么办」写，再给重试和打开设置两个按钮，原始报错收在最后一行 */
function AIRequestErrorCard({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const { t } = useTranslation("research");
  const kind = classifyAIError(error.message);
  return (
    <div className="ai-notice ai-notice--error" role="alert">
      <span className="ai-notice__icon">
        <AlertCircle />
      </span>
      <div className="ai-notice__body">
        <div className="ai-notice__title">{t(`ai.errors.${kind}.title`)}</div>
        <div className="ai-notice__hint">{t(`ai.errors.${kind}.fix`)}</div>
        <div className="ai-notice__acts">
          <button type="button" className="ai-btn" onClick={onRetry}>
            <RotateCcw />
            {t("ai.errors.retry")}
          </button>
          {aiErrorNeedsSettings(kind) && (
            <button
              type="button"
              className="ai-btn"
              onClick={() => {
                setSettingsInitialPage("ai");
                SettingsWindow.open("settings");
              }}
            >
              <Settings2 />
              {t("ai.openSettings")}
            </button>
          )}
        </div>
        <p className="ai-notice__raw" title={error.message}>
          {error.message}
        </p>
      </div>
    </div>
  );
}

function replyText(message: any, parts: any[]): string {
  const texts = parts.filter((part) => part.type === "text").map((part) => String(part.text ?? ""));
  return (texts.length > 0 ? texts.join("\n\n") : String(message.content ?? "")).trim();
}

function CopyReplyButton({ text }: { text: string }) {
  const { t } = useTranslation("research");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="ai-iconbtn ai-iconbtn--sm"
          aria-label={t("ai.composer.copy")}
          onClick={async () => {
            if (await copyChatText(text)) setCopied(true);
          }}
        >
          {copied ? <Check /> : <Copy />}
        </button>
      </TooltipTrigger>
      <TooltipContent>{t(copied ? "ai.composer.copied" : "ai.composer.copy")}</TooltipContent>
    </Tooltip>
  );
}

function MessagePart({
  part,
  components,
  isAnimating,
  showCaret,
  onToolApproval,
}: {
  part: any;
  components?: Record<string, React.ComponentType<any>>;
  isAnimating?: boolean;
  showCaret?: boolean;
  onToolApproval: (id: string, approved: boolean) => Promise<void>;
}) {
  if (part.type === "text") {
    return (
      <Streamdown
        className="pg-ai-markdown ai-md"
        plugins={{ code }}
        rehypePlugins={chatLinkRehypePlugins}
        components={components}
        animated={isAnimating}
        isAnimating={isAnimating}
        caret={showCaret ? "circle" : undefined}
      >
        {part.text ?? ""}
      </Streamdown>
    );
  }
  if (part.type === "reasoning") {
    return <ReasoningPart part={part} />;
  }
  if (isAIToolPart(part)) {
    return part.state === "approval-requested" ? (
      <ToolApprovalPart part={part} onToolApproval={onToolApproval} />
    ) : (
      <ToolGroup parts={[part]} />
    );
  }
  return (
    <pre className="text-muted-foreground overflow-auto text-xs">unknown part: {JSON.stringify(part, null, 2)}</pre>
  );
}

function ReasoningPart({ part }: { part: any }) {
  const { t } = useTranslation("research");
  const streaming = part.state === "streaming";
  const [open, setOpen] = useState(streaming);
  const userToggled = useRef(false);
  const wasStreaming = useRef(streaming);

  useEffect(() => {
    // 只在流式结束后自动收起一次，用户手动展开过就不再干预
    if (wasStreaming.current && !streaming && !userToggled.current) setOpen(false);
    wasStreaming.current = streaming;
  }, [streaming]);

  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        userToggled.current = true;
        setOpen(next);
      }}
      className="min-w-0 self-stretch"
    >
      <CollapsibleTrigger className="ai-thought__head">
        <span>{t(streaming ? "ai.reasoning.streaming" : "ai.reasoning.done")}</span>
        <ChevronDown className="ai-chev" />
      </CollapsibleTrigger>
      <CollapsibleContent className="animate-none!">
        <div className="ai-thought__body">{part.text ?? part.reasoning ?? ""}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

const SETTLED_TOOL_STATES = new Set(["output-available", "output-error", "output-denied"]);

/** 工具的白话名字：白板工具查文案（「读取 PDF 原文」），本机程序自带的工具照它报的名字 */
function toolLabel(part: any, t: TFunction<"research">): { name: string; known: boolean } {
  const rawName = getAIToolPartName(part);
  const base = baseToolName(rawName);
  // 程序报的名字可能带冒号、点（「Bash: ls」），那些不拿去查文案，免得被当成命名空间
  const name = /^\w+$/.test(base) ? t(`ai.tools.${base}`, { defaultValue: "" }) : "";
  return name ? { name, known: true } : { name: rawName, known: false };
}

/** 回答还没出来时那一行在说什么：在想、在用哪个工具；正在出字、在等你批准时不显示 */
function workingLabel(messages: UIMessage[], t: TFunction<"research">): string | null {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return t("ai.working.thinking");
  const tail = last.parts.filter((part) => part.type !== "step-start").at(-1) as any;
  if (!tail) return t("ai.working.thinking");
  if (isAIToolPart(tail)) {
    if (tail.state === "approval-requested") return null;
    if (SETTLED_TOOL_STATES.has(tail.state)) return t("ai.working.thinking");
    const { name, known } = toolLabel(tail, t);
    return t(known ? "ai.working.tool" : "ai.working.toolOther", { name, ...RAW });
  }
  if (tail.type === "reasoning") return null;
  if (tail.type === "text") return tail.state === "done" ? t("ai.working.thinking") : null;
  return t("ai.working.thinking");
}

/** 接连的几次工具调用收进一个浅底小框：平时一行「已调用 N 个工具」，点开看每一步，再点一步看参数和结果 */
function ToolGroup({ parts }: { parts: any[] }) {
  const { t } = useTranslation("research");
  const [open, setOpen] = useState(false);
  const running = parts.some((part) => !SETTLED_TOOL_STATES.has(part.state));
  const failed = parts.filter((part) => part.state === "output-error").length;
  const names = [...new Set(parts.map((part) => toolLabel(part, t).name))];
  return (
    <div className="ai-steps">
      <button type="button" className="ai-steps__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {running ? (
          <span className="ai-step__st">
            <span className="ai-step__run" />
          </span>
        ) : (
          <Wrench />
        )}
        <span className="ai-steps__sum">
          {t("ai.steps.summary", { count: parts.length })}
          <span className="ai-steps__names"> · {names.join(t("ai.steps.separator"))}</span>
          {failed > 0 && <span className="ai-steps__bad"> · {t("ai.steps.failed", { count: failed })}</span>}
        </span>
        <ChevronDown className="ai-chev" />
      </button>
      {open && (
        <div className="ai-steps__list">
          {parts.map((part, index) => (
            <ToolStep key={part.toolCallId ?? index} part={part} />
          ))}
        </div>
      )}
    </div>
  );
}

const TOOL_DETAIL_MAX_CHARS = 20_000;

/** 参数和结果原样摆出来：结果本来就是一段文字时照它的换行排，不再转成带 \n 的 JSON */
function toolDetailText(value: unknown): string {
  const text = typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");
  return text.length > TOOL_DETAIL_MAX_CHARS ? `${text.slice(0, TOOL_DETAIL_MAX_CHARS)}\n…` : text;
}

function ToolStep({ part }: { part: any }) {
  const { t } = useTranslation("research");
  const [open, setOpen] = useState(false);
  const { name } = toolLabel(part, t);
  const target = summarizeToolInput(part.input);
  const failed = part.state === "output-error" || part.state === "output-denied";
  const settled = SETTLED_TOOL_STATES.has(part.state);
  const result = part.errorText ?? part.output;
  return (
    <div>
      <button type="button" className="ai-step__row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={cn("ai-step__st", failed && "ai-step__st--failed")}>
          {failed ? <X /> : settled ? <Check /> : <span className="ai-step__run" />}
        </span>
        <span className="ai-step__name">{name}</span>
        <span className="ai-step__target">
          {failed ? t(`ai.toolState.${part.state}`, { defaultValue: part.state ?? "" }) : target}
        </span>
        <ChevronDown className="ai-chev" />
      </button>
      {open && (
        <div className="ai-step__detail">
          <div className="ai-eyebrow">{t("ai.steps.input")}</div>
          <pre className="ai-step__pre">{toolDetailText(part.input ?? {})}</pre>
          {result !== undefined && (
            <>
              <div className="ai-eyebrow">{t(part.errorText ? "ai.steps.error" : "ai.steps.output")}</div>
              <pre className="ai-step__pre">{toolDetailText(result)}</pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ToolApprovalPart({
  part,
  onToolApproval,
}: {
  part: any;
  onToolApproval: (id: string, approved: boolean) => Promise<void>;
}) {
  const { t } = useTranslation("research");
  const { name } = toolLabel(part, t);
  const [submitting, setSubmitting] = useState(false);
  const respond = async (approved: boolean) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onToolApproval(part.approval.id, approved);
    } catch (error) {
      toast.error(t("ai.tool.approvalFailed", { message: errorText(error), ...RAW }));
      setSubmitting(false);
    }
  };

  return (
    <div className="ai-notice ai-notice--warn">
      <span className="ai-notice__icon">
        <ShieldCheck />
      </span>
      <div className="ai-notice__body">
        <div className="ai-notice__title">{t("ai.tool.asks", { name, ...RAW })}</div>
        <pre className="ai-step__pre">{JSON.stringify(part.input, null, 2)}</pre>
        <div className="ai-notice__acts">
          <button
            type="button"
            className="ai-btn ai-btn--solid"
            disabled={submitting}
            onClick={() => void respond(true)}
          >
            {t("ai.tool.allowOnce")}
          </button>
          <button type="button" className="ai-btn" disabled={submitting} onClick={() => void respond(false)}>
            {t("ai.tool.deny")}
          </button>
        </div>
      </div>
    </div>
  );
}

const aiWindowTabIds = new Set<string>();
// 关面板前要先把聊天记录存掉，由打开着的面板自己登记
const aiWindowCloseHandlers = new Map<string, () => void>();

function findOpenAIWindowTab() {
  return store.get(tabsAtom).find((tab) => !tab.closing && aiWindowTabIds.has(tab.id));
}

AIWindow.open = () => {
  // 只留一个 AI 面板，其他入口（右键菜单、快捷键）打开时也切到这一个
  const existing = findOpenAIWindowTab();
  if (existing) {
    TabWorkspace.focus(existing.id);
    return existing;
  }
  const tab = createSubWindow("AIWindow", {
    title: "",
    contextTarget: "activeResourceTab",
    closable: false,
    titleBarOverlay: true,
    closeOnEscape: false,
    children: (tab) => <AIWindow tabId={tab.id} />,
    rect: new Rectangle(new Vector(8, 88), new Vector(380, window.innerHeight - 96)),
  });
  aiWindowTabIds.add(tab.id);
  markResearchPanelTab("ai", tab.id);
  return tab;
};

/** 没打开就打开；已打开但被同组其他页挡住就切到前台；已经看得见就关掉（不看键盘焦点，免得第一下只是抢走白板的焦点） */
AIWindow.toggle = () => {
  const existing = findOpenAIWindowTab();
  if (!existing) {
    AIWindow.open();
    return;
  }
  if (isTabVisibleInWorkspace(existing.id)) {
    const close = aiWindowCloseHandlers.get(existing.id);
    if (close) {
      close();
    } else {
      void TabWorkspace.close(existing.id);
    }
    return;
  }
  TabWorkspace.focus(existing.id);
};
// toggleAI 事件由 ResearchSession.registerResearchSession 转发到 AIWindow.toggle()；这里不能再监听，否则一次事件会切换两次
