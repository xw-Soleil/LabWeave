import { Button } from "@/components/ui/button";
import { BookOpen, Hash, LoaderCircle, Search, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { updateInspiration, type Inspiration } from "./Inspiration";
import { showInspirationError, useInspirationText, type Translate } from "./InspirationCard";
import {
  findIdeas,
  ideaEvidence,
  organizationPrompt,
  parseAnswers,
  parseInsight,
  plainEvidence,
  questionPrompt,
  relatedIdeas,
  type IdeaCollection,
} from "./InspirationKnowledge";
import { describeSource, inspirationCaption } from "./InspirationLinks";

function AskModelButton({
  prompt,
  action,
  t,
  onReply,
}: {
  prompt: string;
  action: string;
  t: Translate;
  onReply: (output: string) => void;
}) {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setBusy(false);
    setError("");
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [prompt]);

  async function send() {
    if (pending.current || !prompt) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const [{ getReportModel }, { askReportModel }] = await Promise.all([
        import("./ReportModel"),
        import("./ResearchReport"),
      ]);
      if (controller.signal.aborted) return;
      const output = await askReportModel(getReportModel(), prompt, controller.signal);
      if (!controller.signal.aborted) onReply(output);
    } catch (cause) {
      if (!controller.signal.aborted) {
        const message = await import("./ReportTask").then(
          ({ reportErrorText }) => reportErrorText(cause),
          () => String(cause),
        );
        if (!controller.signal.aborted) setError(message);
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-muted-foreground min-w-32 flex-1 text-[11.5px] leading-relaxed">{t("knowledge.disclosure")}</p>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="h-7 text-xs"
        onClick={() => (busy ? pending.current?.abort() : void send())}
      >
        {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
        {busy ? t("knowledge.stop") : action}
      </Button>
      {error && (
        <p role="alert" className="text-destructive w-full break-words">
          {error}
        </p>
      )}
    </div>
  );
}

type BrowseProps = {
  index: Map<string, IdeaCollection>;
  items: Inspiration[];
  onSelect: (id: string) => void;
};

function label(item: Inspiration, t: Translate) {
  const source = item.source ?? item.images.find((image) => image.source)?.source;
  const info = source && describeSource(source, t);
  const name =
    info?.name || item.insight?.title || inspirationCaption(item) || t(item.images.length ? "imageNote" : "untitled");
  return [name.slice(0, 76), info?.time].filter(Boolean).join(" · ");
}

export function KnowledgeBrowser({
  items,
  index,
  onSelect,
  active,
  onChoose,
}: BrowseProps & {
  active?: string;
  onChoose: (collection: IdeaCollection) => void;
}) {
  const t = useInspirationText();
  const [question, setQuestion] = useState("");
  const [excluded, setExcluded] = useState<string[]>([]);
  const [reply, setReply] = useState<{ prompt: string; value: string }>();
  const collections = useMemo(
    () => [...index.values()].filter((group) => group.members.size > 1).sort((a, b) => b.members.size - a.members.size),
    [index],
  );
  const matches = useMemo(() => findIdeas(items, question), [items, question]);
  const included = matches.filter(({ item }) => !excluded.includes(item.id));
  const prompt = questionPrompt(question, included);
  const answers = reply?.prompt === prompt ? parseAnswers(reply.value, included) : undefined;
  return (
    <section
      aria-label={t("knowledge.title")}
      className="bg-background/70 mx-1 mb-2 flex max-h-[min(40%,360px)] flex-col gap-2 overflow-y-auto overscroll-contain rounded-xl border p-2.5 text-xs"
    >
      {collections.length ? (
        <div className="flex max-h-20 shrink-0 flex-wrap gap-1.5 overflow-y-auto">
          {collections.map((group) => (
            <button
              type="button"
              key={group.key}
              title={group.label}
              aria-pressed={group.key === active}
              onClick={() => onChoose(group)}
              className="bg-muted/70 hover:bg-accent aria-pressed:bg-primary aria-pressed:text-primary-foreground flex h-7 max-w-56 min-w-0 cursor-pointer items-center gap-1 rounded-lg px-2"
            >
              {group.kind === "topic" ? <Hash className="size-3 shrink-0" /> : <BookOpen className="size-3 shrink-0" />}
              <span className="truncate">{group.kind === "topic" ? group.label.slice(1) : group.label}</span>
              <span className="ml-1 tabular-nums opacity-70">{group.members.size}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground">{t("knowledge.empty")}</p>
      )}
      <label className="bg-background flex h-8 shrink-0 items-center gap-2 rounded-lg border px-2 focus-within:ring-1">
        <Search className="text-muted-foreground size-3.5 shrink-0" />
        <input
          type="text"
          value={question}
          onChange={(event) => {
            setQuestion(event.target.value);
            setExcluded([]);
            setReply(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && question) {
              event.preventDefault();
              setQuestion("");
              setReply(undefined);
            }
          }}
          aria-label={t("knowledge.ask")}
          placeholder={t(active ? "knowledge.askGroup" : "knowledge.ask")}
          maxLength={360}
          className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[13px] outline-none"
        />
      </label>
      {question.trim() &&
        (matches.length ? (
          <div className="space-y-2">
            <p className="text-muted-foreground">{t("knowledge.local", { n: matches.length })}</p>
            {matches.map((match) => {
              const { item, excerpt } = match;
              const at = included.indexOf(match);
              return (
                <div key={item.id} className="flex min-w-0 items-start gap-2">
                  <input
                    type="checkbox"
                    className="accent-primary mt-0.5"
                    checked={at >= 0}
                    aria-label={t("knowledge.include", { name: label(item, t) })}
                    onChange={(event) => {
                      setExcluded(
                        event.currentTarget.checked ? excluded.filter((id) => id !== item.id) : [...excluded, item.id],
                      );
                      setReply(undefined);
                    }}
                  />
                  <details className="min-w-0 flex-1">
                    <summary className="cursor-pointer truncate" title={excerpt}>
                      {at >= 0 && `[${at + 1}] `}
                      {label(item, t)} · {excerpt}
                    </summary>
                    <p className="text-muted-foreground my-1 break-words whitespace-pre-wrap select-text">{excerpt}</p>
                    <button
                      type="button"
                      onClick={() => onSelect(item.id)}
                      className="text-primary cursor-pointer underline"
                    >
                      {t("knowledge.open")}
                    </button>
                  </details>
                </div>
              );
            })}
            {plainEvidence(question) !== question.trim() && (
              <p className="text-muted-foreground break-words">
                {t("knowledge.redacted")} {plainEvidence(question)}
              </p>
            )}
            {included.length > 0 && (
              <AskModelButton
                t={t}
                action={t("knowledge.send")}
                prompt={prompt}
                onReply={(value) => setReply({ prompt, value })}
              />
            )}
            {reply?.prompt === prompt &&
              (answers?.length ? (
                <div aria-live="polite" className="space-y-2 border-t pt-2">
                  <p className="font-semibold">{t("knowledge.answer")}</p>
                  {answers.map(({ answer, n, quote }, at) => {
                    const { item } = included[n - 1];
                    return (
                      <div key={at} className="space-y-1">
                        <p className="leading-relaxed break-words select-text">{answer}</p>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground block w-full cursor-pointer border-l-2 pl-2 text-left break-words hover:underline"
                          onClick={() => onSelect(item.id)}
                        >
                          [{n}] {label(item, t)} · {quote}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p role="status">{t(answers ? "knowledge.insufficient" : "knowledge.invalid")}</p>
              ))}
          </div>
        ) : (
          <p className="text-muted-foreground">{t("knowledge.none")}</p>
        ))}
    </section>
  );
}

function Insight({ value }: { value: NonNullable<Inspiration["insight"]> }) {
  return (
    <div className="space-y-1 leading-relaxed break-words select-text">
      <p className="font-semibold">{value.title}</p>
      <p>{value.summary}</p>
      <p className="text-muted-foreground">{value.tags.map((tag) => `#${tag}`).join("  ")}</p>
    </div>
  );
}

export function KnowledgeDetail({
  root,
  item,
  index,
  items,
  onSelect,
}: BrowseProps & { root: string; item: Inspiration }) {
  const t = useInspirationText();
  const related = useMemo(() => relatedIdeas(item, items, index), [item, items, index]);
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<{ excerpt: string; value: Inspiration["insight"] }>();
  const [saving, setSaving] = useState(false);
  const excerpt = ideaEvidence(item).slice(0, 6000);
  const preview = draft?.excerpt === excerpt ? draft : undefined;
  const save = async (insight: NonNullable<Inspiration["insight"]> | null) => {
    setSaving(true);
    try {
      await updateInspiration(root, item.id, { insight });
      setDraft(undefined);
      setExpanded(false);
    } catch (cause) {
      showInspirationError(cause);
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="shrink-0 space-y-2 border-t px-3 py-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <Sparkles className="text-muted-foreground size-3.5" />
        <span className="font-semibold">{t("knowledge.organize")}</span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={expanded}
          className="ml-auto h-6 px-1.5 text-xs"
          disabled={saving}
          onClick={() => {
            setExpanded(!expanded);
            setDraft(undefined);
          }}
        >
          {t(expanded ? "knowledge.close" : "knowledge.preview")}
        </Button>
      </div>
      {item.insight && <Insight value={item.insight} />}
      {expanded && (
        <div className="bg-muted/50 space-y-2 rounded-lg p-2">
          {excerpt ? (
            <>
              <details>
                <summary className="cursor-pointer">{t("knowledge.excerpt")}</summary>
                <p className="text-muted-foreground mt-1 max-h-28 overflow-y-auto break-words whitespace-pre-wrap select-text">
                  {excerpt}
                </p>
              </details>
              {!saving && (
                <AskModelButton
                  t={t}
                  action={t("knowledge.generate")}
                  prompt={organizationPrompt(excerpt)}
                  onReply={(value) => setDraft({ excerpt, value: parseInsight(value) })}
                />
              )}
              {preview &&
                (preview.value ? (
                  <>
                    <Insight value={preview.value} />
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 text-xs"
                      disabled={saving}
                      onClick={() => void save(preview.value!)}
                    >
                      {t("knowledge.keep")}
                    </Button>
                  </>
                ) : (
                  <p role="alert">{t("knowledge.failure")}</p>
                ))}
            </>
          ) : (
            <p className="text-muted-foreground">{t("knowledge.noText")}</p>
          )}
          {item.insight && (
            <button
              type="button"
              className="text-muted-foreground block cursor-pointer hover:underline"
              disabled={saving}
              onClick={() => void save(null)}
            >
              {t("knowledge.clear")}
            </button>
          )}
        </div>
      )}
      {related.length > 0 && (
        <div className="space-y-1">
          <p className="text-muted-foreground font-medium">{t("knowledge.related")}</p>
          {related.map((other) => (
            <button
              type="button"
              key={other.id}
              onClick={() => onSelect(other.id)}
              className="hover:text-primary block w-full cursor-pointer truncate text-left hover:underline"
            >
              {label(other, t)}
              {other.source && other.text ? ` · ${other.text}` : ""}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
