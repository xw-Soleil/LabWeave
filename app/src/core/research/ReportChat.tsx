import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/utils/cn";
import { Terminal } from "lucide-react";
import { lazy, memo, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ReportConversation } from "./ResearchReport";

const Permission = lazy(() =>
  import("@/sub/AIWindowLocalAgent").then((m) => ({ default: m.LocalAgentPermissionCard })),
);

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
      <div className="text-muted-foreground text-[11px] font-medium">{user ? t("report.studio.you") : model}</div>
      <p className="text-[13px] leading-relaxed whitespace-pre-wrap">{primary}</p>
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

export function ReportChat({ chat, model, active }: { chat: ReportConversation; model: string; active: boolean }) {
  const { t } = useTranslation("research");
  const { messages, permission, phase, gate, supplement } = chat;
  const [draft, setDraft] = useState(gate?.draft ?? "");
  const [input, setInput] = useState("");
  const [queued, setQueued] = useState<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    setDraft(gate?.draft ?? "");
    setInput("");
  }, [gate, phase]);
  useEffect(() => setQueued([]), [supplement]);
  useEffect(() => {
    if (list.current && follow.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);
  const produce = phase === "produce";
  const submit = () => {
    if (!active) return;
    if (gate && produce) gate.respond(input.trim() || t("report.studio.retry"));
    else if (gate && input.trim()) gate.respond(draft, input.trim());
    else if (supplement && input.trim()) {
      supplement(input.trim());
      setQueued((prev) => [...prev, input.trim()]);
    }
    setInput("");
  };
  return (
    <>
      <div
        ref={list}
        role="log"
        aria-label={t("report.studio.live")}
        aria-live="off"
        className="min-h-24 flex-1 space-y-3 overflow-y-auto overscroll-contain border-t pt-3 pr-1 pb-1 select-text"
        onScroll={(event) => {
          const el = event.currentTarget;
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
        }}
      >
        {messages.map((item, i) => (
          <Message item={item} key={i} quick={!phase} model={model} />
        ))}
      </div>
      {active && permission && (
        <div className="max-h-[34dvh] overflow-auto overscroll-contain">
          <Suspense fallback={t("report.studio.permission")}>
            <Permission request={permission.request} agentName={model} onRespond={permission.respond} />
          </Suspense>
        </div>
      )}
      {active && !permission && (gate || supplement) && (
        <div className="shrink-0 space-y-2 border-t pt-2">
          {gate && !produce && (
            <>
              <label className="space-y-1 font-medium">
                <span>
                  {t(phase === "summary" ? "report.studio.summary" : "report.studio.outline")} ·{" "}
                  {t("report.studio.draft")}
                </span>
                <Textarea
                  className="h-[23dvh] max-h-[36dvh] min-h-20 resize-y rounded-lg text-[13px] leading-relaxed font-normal select-text md:text-[13px]"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
              </label>
            </>
          )}
          {gate && produce && <p className="text-muted-foreground">{t("report.studio.missing")}</p>}
          <Textarea
            placeholder={t(produce ? "report.studio.add" : "report.studio.changes")}
            aria-label={t("report.studio.add")}
            className="max-h-28 min-h-14 rounded-lg text-xs select-text md:text-xs"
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
            {supplement && (
              <span title={queued.join("\n")} className="text-muted-foreground mr-auto truncate text-[11px]">
                {t(queued.length ? "report.studio.feedback" : "report.studio.pending")}
                {!!queued.length && " · " + queued.length}
              </span>
            )}
            {gate && !produce && !input.trim() ? (
              <Button size="sm" disabled={!draft.trim()} onClick={() => gate.respond(draft)}>
                {t(phase === "summary" ? "report.studio.approveSummary" : "report.studio.approveOutline")}
              </Button>
            ) : (
              <Button size="sm" disabled={!gate && !input.trim()} onClick={submit}>
                {t(!gate ? "report.studio.reply" : produce ? "report.studio.continue" : "report.studio.revise")}
              </Button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
