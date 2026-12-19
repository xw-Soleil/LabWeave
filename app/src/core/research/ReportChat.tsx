import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { requestedAssets } from "./ReportAssets";
import Markdown from "@/components/ui/markdown";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/utils/cn";
import { Terminal } from "lucide-react";
import {
  lazy,
  memo,
  Suspense,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { ReportConversation } from "./ResearchReport";

const Permission = lazy(() =>
  import("@/sub/AIWindowLocalAgent").then((m) => ({ default: m.LocalAgentPermissionCard })),
);

// 模型回复可以包含本地路径、外链或远程图片。阅读草稿时只展示引用，不打开或下载。
const reportComponents = {
  a: ({ children, href }: { children?: ReactNode; href?: string }) => <span title={href}>{children}</span>,
  img: ({ alt }: { alt?: string }) => <span className="text-muted-foreground">{alt}</span>,
  table: ({ children }: { children?: ReactNode }) => (
    <div className="my-4 overflow-x-auto rounded-lg border">
      <table className="m-0! w-full text-[1em]! leading-relaxed!">{children}</table>
    </div>
  ),
};

const ReportMarkdown = memo(function ReportMarkdown({ text }: { text: string }) {
  return (
    <div className="[&_th]:bg-muted/70 [&_tr]:border-border [overflow-wrap:anywhere] [&_.katex-display]:overflow-x-auto [&_.prose]:[font-size:inherit] [&_.prose]:leading-[1.8] [&_h1]:text-[1.55em] [&_h2]:text-[1.3em] [&_h3]:text-[1.12em] [&_pre]:overflow-x-auto [&_td]:min-w-24 [&_td]:px-3! [&_td]:py-2! [&_td]:align-top [&_th]:px-3! [&_th]:py-2! [&_th]:font-semibold">
      <Markdown source={text} components={reportComponents} />
    </div>
  );
});

// 快速模式是结构化草稿。逐段读出已到达的标题、结论、讲稿，原始回复始终可展开。
function draftLines(text: string) {
  const output: string[] = [];
  for (const match of text.matchAll(/"(?:title|summary|chapter|notes|lead)"\s*:\s*\[?\s*("(?:[^"\\]|\\.)*")/g)) {
    try {
      output.push(JSON.parse(match[1]) as string);
    } catch {
      break;
    }
  }
  return output.join("\n\n");
}
const Message = memo(function Message({
  item,
  model,
  quick,
}: {
  item: ReportConversation["messages"][number];
  model: string;
  quick: boolean;
}) {
  const { t } = useTranslation("research");
  const { role, text } = item;
  if (role === "tool")
    return (
      <div className="text-muted-foreground flex items-center gap-2 py-0.5 text-[11px]">
        <Terminal className="size-3.5 shrink-0" />
        <span title={text} className="truncate">
          {text}
        </span>
      </div>
    );
  const user = role === "user";
  const structured = !user && quick && /^(?:```(?:json)?\s*)?\s*\{/.test(text.trim());
  const primary = user ? text.split("\n")[0].slice(0, 200) : structured ? draftLines(text) || text.slice(0, 200) : text;
  return (
    <article
      className={cn(
        "space-y-1 break-words",
        user && "bg-muted ml-auto w-fit max-w-[96%] rounded-xl rounded-br-sm px-3 py-2",
      )}
    >
      <div className="text-muted-foreground text-xs font-medium">{user ? t("report.studio.you") : model}</div>
      {user || structured ? (
        <p className="leading-relaxed whitespace-pre-wrap">{primary}</p>
      ) : (
        <ReportMarkdown text={primary} />
      )}
      {primary !== text && (
        <details>
          <summary className="text-muted-foreground cursor-pointer text-[11px]">
            {t(user ? "report.studio.request" : "report.studio.raw")}
          </summary>
          <div className="mt-2 text-xs leading-relaxed whitespace-pre-wrap">{text}</div>
        </details>
      )}
    </article>
  );
});

type View = "preview" | "edit" | "conversation";
export function reviewingDraft(chat?: ReportConversation) {
  return !!chat?.gate && !chat.permission && (chat.phase === "summary" || chat.phase === "outline");
}

export function ReportChat({
  chat,
  model,
  active,
  cancel,
}: {
  chat: ReportConversation;
  model: string;
  active: boolean;
  cancel?: ReactNode;
}) {
  const { t } = useTranslation("research");
  const { messages, permission, phase, gate, supplement } = chat;
  const [draft, setDraft] = useState(gate?.draft ?? "");
  const [view, setView] = useState<View>("preview");
  const reviewing = active && reviewingDraft(chat);
  const showChat = !reviewing || view === "conversation";
  const transcript = useDeferredValue(messages);
  const [input, setInput] = useState("");
  const [choices, setChoices] = useState(new Map<string, boolean>());
  const reserve = gate?.reserve ?? [];
  const wanted = requestedAssets(input.trim() || draft);
  const selected = reserve.filter((item) => choices.get(item.id) ?? wanted.has(item.id)).map((item) => item.id);
  const [sections, setSections] = useState<string[]>([]);
  const [queued, setQueued] = useState<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const position = useRef(0);
  const follow = useRef(true);
  useLayoutEffect(() => {
    if (!reviewing || view !== "preview" || !preview.current) return;
    const read = () =>
      setSections([...preview.current!.querySelectorAll("h2,h3")].map((node) => node.textContent ?? ""));
    read();
    const observer = new MutationObserver(() => {
      if (preview.current) read();
    });
    observer.observe(preview.current, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [reviewing, view, draft]);
  useLayoutEffect(() => {
    position.current = 0;
    setDraft(gate?.draft ?? "");
    setChoices(new Map());
    setView("preview");
    setInput("");
  }, [gate, phase]);
  // 草稿的排版高度和源码不同。切换视图时按阅读比例回到原来附近，新稿从头看。
  const switchView = (next: View) => {
    const current = preview.current ?? editor.current;
    if (current) position.current = current.scrollTop / Math.max(1, current.scrollHeight - current.clientHeight);
    setView(next);
  };
  useLayoutEffect(() => {
    const target = preview.current ?? editor.current;
    if (target) target.scrollTop = position.current * (target.scrollHeight - target.clientHeight);
  }, [gate, view]);
  useEffect(() => setQueued([]), [supplement]);
  useEffect(() => {
    if (list.current && follow.current) list.current.scrollTop = list.current.scrollHeight;
  }, [transcript, showChat]);
  const produce = phase === "produce";
  const submit = () => {
    if (!active) return;
    if (gate && produce) gate.respond(input.trim() || t("report.studio.retry"));
    else if (gate && input.trim()) {
      if (reserve.length) gate.respond(draft, input.trim(), selected);
      else gate.respond(draft, input.trim());
    } else if (supplement && input.trim()) {
      supplement(input.trim());
      setQueued((prev) => [...prev, input.trim()]);
    }
    setInput("");
  };
  return (
    <>
      {reviewing && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b pb-2">
          <div role="group" aria-label={t("report.studio.draft")} className="bg-muted flex rounded-lg p-1">
            {(["preview", "edit", "conversation"] as const).map((key) => (
              <Button
                key={key}
                size="sm"
                variant="ghost"
                aria-pressed={view === key}
                className={cn(
                  "h-8 rounded-md px-3 text-sm",
                  view === key ? "bg-background shadow-xs" : "text-muted-foreground",
                )}
                onClick={() => switchView(key)}
              >
                {t("report.studio." + key)}
              </Button>
            ))}
          </div>
          <span className="text-muted-foreground ml-auto hidden text-sm lg:block">
            {t(phase === "summary" ? "reportAssets.summaryHint" : "reportAssets.outlineHint")}
          </span>
          {view === "preview" && sections.length > 1 && (
            <select
              className="bg-background max-w-44 cursor-pointer truncate rounded-md border px-2 py-1.5 text-sm"
              aria-label={t("reportAssets.navigation")}
              value=""
              onChange={(e) => {
                const target = preview.current?.querySelectorAll("h2,h3")[Number(e.target.value)];
                target?.scrollIntoView({ block: "start" });
              }}
            >
              <option disabled value="">
                {t("reportAssets.navigation")}
              </option>
              {sections.map((name, i) => (
                <option key={i} value={i}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {reviewing && view === "preview" && (
        <article
          key={phase}
          ref={preview}
          aria-label={t("report.studio.preview")}
          tabIndex={0}
          className="min-h-32 flex-1 overflow-y-auto overscroll-contain rounded-lg px-1 py-4 text-base select-text sm:px-5"
        >
          <ReportMarkdown text={draft} />
        </article>
      )}
      {reviewing && view === "edit" && (
        <Textarea
          ref={editor}
          aria-label={t("report.studio.draft")}
          className="field-sizing-fixed min-h-32 flex-1 resize-none overflow-y-auto overscroll-contain rounded-lg px-4 py-3 text-base leading-[1.8] select-text md:text-base"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      )}
      {showChat && (
        <div
          ref={list}
          role="log"
          aria-label={t("report.studio.live")}
          aria-live="off"
          className={cn(
            "min-h-24 flex-1 space-y-4 overflow-y-auto overscroll-contain pt-3 pr-1 pb-1 select-text",
            reviewing ? "px-4 text-base" : "border-t text-[15px]",
          )}
          onScroll={(event) => {
            const el = event.currentTarget;
            follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
          }}
        >
          {transcript.map((item, i) => (
            <Message item={item} key={i} quick={!phase} model={model} />
          ))}
        </div>
      )}
      {active && permission && (
        <div className="max-h-[34dvh] overflow-auto overscroll-contain">
          <Suspense fallback={t("report.studio.permission")}>
            <Permission request={permission.request} agentName={model} onRespond={permission.respond} />
          </Suspense>
        </div>
      )}
      {active && !permission && (gate || supplement) && (
        <div className="shrink-0 space-y-2 border-t pt-2">
          {gate && produce && <p className="text-muted-foreground">{gate.draft || t("report.studio.missing")}</p>}
          {!!reserve.length && (
            <details className="rounded-lg border px-3 py-2 text-sm">
              <summary className="cursor-pointer">
                {t("reportAssets.attach", { selected: selected.length, total: reserve.length })}
              </summary>
              <div className="mt-2 grid max-h-32 gap-2 overflow-y-auto overscroll-contain sm:grid-cols-2">
                {reserve.map((item) => (
                  <label key={item.id} className="flex cursor-pointer items-center gap-2">
                    <Checkbox
                      checked={selected.includes(item.id)}
                      onCheckedChange={(v) => setChoices(new Map(choices).set(item.id, v === true))}
                    />
                    <span className="truncate" title={item.label}>
                      {item.id} · {item.label}
                    </span>
                  </label>
                ))}
              </div>
            </details>
          )}
          <Textarea
            placeholder={t(produce ? "report.studio.add" : "report.studio.changes")}
            aria-label={t("report.studio.add")}
            rows={2}
            className="max-h-28 min-h-12 rounded-lg text-sm select-text md:text-sm"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="flex items-center justify-end gap-2">
            {reviewing && <div className="mr-auto">{cancel}</div>}
            {supplement && (
              <span title={queued.join("\n")} className="text-muted-foreground mr-auto truncate text-[11px]">
                {t(queued.length ? "report.studio.feedback" : "report.studio.pending")}
                {!!queued.length && " · " + queued.length}
              </span>
            )}
            {gate && !produce && !input.trim() ? (
              <Button
                disabled={!draft.trim()}
                onClick={() => (reserve.length ? gate.respond(draft, undefined, selected) : gate.respond(draft))}
              >
                {t(phase === "summary" ? "report.studio.approveSummary" : "report.studio.approveOutline")}
              </Button>
            ) : (
              <Button size={reviewing ? "default" : "sm"} disabled={!gate && !input.trim()} onClick={submit}>
                {t(!gate ? "report.studio.reply" : produce ? "report.studio.continue" : "report.studio.revise")}
              </Button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
