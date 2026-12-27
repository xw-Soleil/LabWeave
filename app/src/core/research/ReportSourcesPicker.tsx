import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/utils/cn";
import { ArrowLeft, ChevronRight, FileText, MessageSquareText, Paperclip, Plus, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  checkExtra,
  listSessions,
  MAX_EXTRA,
  MAX_TOTAL,
  readSession,
  selectReportData,
  sessionId,
  type ReportExtra,
  type ReportMessages,
  type ReportProvider,
  type ReportSession,
} from "./ReportSources";

export type { ReportExtra } from "./ReportSources";

type Props = {
  value: ReportExtra[];
  onChange: (items: ReportExtra[]) => void;
};

const names = { codex: "Codex", claude: "Claude Code" };
const size = "h-8 rounded-lg text-sm";
const row = "hover:bg-accent flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm";

export function ReportSourcesPicker({ value, onChange }: Props) {
  const { t } = useTranslation("research", { keyPrefix: "reportSources" });
  const [target, setTarget] = useState<number>();
  return (
    <div className="space-y-1">
      <Dialog open={target !== undefined} onOpenChange={(open) => setTarget(open ? -1 : undefined)}>
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full justify-start gap-2 rounded-lg text-[13px]"
          >
            <Paperclip className="size-3.5" />
            {t("add")}
            <span className="text-muted-foreground ml-auto">{value.length || <Plus className="size-3.5" />}</span>
          </Button>
        </DialogTrigger>
        {target !== undefined && (
          <DialogContent className="flex h-[min(80dvh,40rem)] flex-col gap-3 overflow-auto rounded-2xl p-5 sm:max-w-[46rem]">
            <DialogTitle className="pr-6">{t("add")}</DialogTitle>
            <DialogDescription className="leading-relaxed">{t("privacy")}</DialogDescription>
            <SourceComposer
              initial={value[target]}
              others={value.filter((_, index) => index !== target)}
              onAccept={(entry) => {
                onChange(
                  target < 0 ? [...value, entry] : value.map((item, index) => (index === target ? entry : item)),
                );
                setTarget(undefined);
              }}
              close={() => setTarget(undefined)}
            />
          </DialogContent>
        )}
      </Dialog>
      {value.map((item, index) => (
        <div key={index} className="bg-muted/60 flex items-center gap-1 rounded-lg pl-2 text-xs">
          {item.kind === "data" ? (
            <FileText className="size-3.5 shrink-0" />
          ) : (
            <MessageSquareText className="size-3.5 shrink-0" />
          )}
          <button
            type="button"
            title={item.label}
            className="min-w-0 flex-1 truncate py-1.5 text-left hover:underline"
            onClick={() => setTarget(index)}
          >
            {item.label}
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={t("remove", { label: item.label })}
            onClick={() => onChange(value.filter((_, i) => index !== i))}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      ))}
    </div>
  );
}

type ComposerProps = {
  initial?: ReportExtra;
  others: ReportExtra[];
  onAccept: (entry: ReportExtra) => void;
  close: () => void;
};

function SourceComposer({ initial, others, onAccept, close }: ComposerProps) {
  const { t } = useTranslation("research", { keyPrefix: "reportSources" });
  const [draft, setDraft] = useState(initial);
  const [client, setClient] = useState<ReportProvider>();
  const [sessions, setSessions] = useState<ReportSession[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<{ label: string; data: ReportMessages }>();
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const total = others.reduce((n, item) => n + item.text.length, 0);
  const id = sessionId(query);
  const visible = sessions.filter(
    (session) =>
      !query.trim() ||
      session.id.includes(id || query.trim().toLowerCase()) ||
      session.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const reason = draft && checkExtra(draft, others);
  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      const name = cause instanceof Error ? cause.message : String(cause);
      setError(["missing", "empty", "unavailable", "size"].includes(name) ? name : fallback);
    } finally {
      setBusy(false);
    }
  };
  const back = () => {
    if (initial || busy) return close();
    setError("");
    if (draft) setDraft(undefined);
    else if (selected) setSelected(undefined);
    else if (client) {
      setClient(undefined);
      setQuery("");
      setSessions([]);
    } else close();
  };
  const choose = (provider: ReportProvider) =>
    run(async () => {
      setClient(provider);
      setSessions(await listSessions(provider));
    }, "unavailable");
  const load = (provider: ReportProvider, key: string, title: string) =>
    run(async () => {
      const data = await readSession(provider, key);
      setChosen(new Set());
      setSelected({ label: names[provider] + " · " + (title || key.slice(0, 13)), data });
    }, "missing");
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button type="button" className={size} variant="ghost" size="sm" onClick={back}>
          <ArrowLeft />
          {t(initial || busy || (!draft && !client) ? "cancel" : "back")}
        </Button>
        <span className="text-sm font-medium">
          {draft ? t("preview") : selected ? selected.label : client ? names[client] : t("choose")}
        </span>
        <span className="text-muted-foreground ml-auto text-xs tabular-nums">
          {t("budget", { total: total + (draft?.text.length ?? 0), max: MAX_TOTAL })}
        </span>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {t(error)}
        </p>
      )}
      {busy ? (
        <p role="status" className="text-muted-foreground m-auto">
          {t("loading")}
        </p>
      ) : draft ? (
        <>
          <Input
            aria-label={t("label")}
            value={draft.label}
            onChange={(e) => setDraft({ ...draft, label: e.target.value })}
          />
          <Textarea
            aria-label={t("content")}
            className="field-sizing-fixed min-h-44 flex-1 resize-none overflow-auto overscroll-contain rounded-lg p-4 text-base leading-relaxed select-text md:text-base"
            placeholder={t("hint")}
            value={draft.text}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
          />
          {reason && reason !== "blank" && (
            <p role="alert" className="text-destructive text-sm">
              {t(reason)}
            </p>
          )}
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground text-xs tabular-nums">
              {draft.text.length} / {MAX_EXTRA}
            </span>
            <Button
              type="button"
              className="ml-auto"
              disabled={!!reason}
              onClick={() => onAccept({ ...draft, label: draft.label.trim() })}
            >
              {t(initial ? "save" : "attach")}
            </Button>
          </div>
        </>
      ) : client && selected ? (
        <MessagePicker
          client={client}
          data={selected.data}
          chosen={chosen}
          setChosen={setChosen}
          onSelect={(text) => setDraft({ kind: client, label: selected.label, text })}
        />
      ) : client ? (
        <>
          <Input
            aria-label={t("search")}
            placeholder={t("search")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="min-h-36 flex-1 space-y-1 overflow-y-auto overscroll-contain">
            {!visible.length && !error && <p className="text-muted-foreground m-3 text-sm">{t("noMatch")}</p>}
            {visible.slice(0, 100).map((session, index) => (
              <button
                type="button"
                className={row}
                key={session.id + index}
                onClick={() => load(client, session.id, session.title)}
              >
                <MessageSquareText className="text-muted-foreground size-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{session.title || new Date(session.modified).toLocaleString()}</p>
                  <p className="text-muted-foreground truncate text-xs">{session.id}</p>
                </div>
                {session.title && (
                  <span className="text-muted-foreground text-xs">
                    {new Date(session.modified).toLocaleDateString()}
                  </span>
                )}
                <ChevronRight className="text-muted-foreground size-4 shrink-0" />
              </button>
            ))}
            {visible.length > 100 && <p className="text-muted-foreground p-2 text-xs">{t("recent")}</p>}
          </div>
        </>
      ) : (
        <div className="space-y-4">
          <p className="text-muted-foreground text-sm">{t("local")}</p>
          <div className="divide-y rounded-xl border p-1">
            {(["codex", "claude"] as const).map((provider) => (
              <button type="button" key={provider} className={row} onClick={() => choose(provider)}>
                <MessageSquareText className="size-4" />
                {names[provider]}
                <ChevronRight className="ml-auto size-4" />
              </button>
            ))}
          </div>
          <div className="divide-y rounded-xl border p-1">
            <button
              type="button"
              className={row}
              onClick={() =>
                run(async () => {
                  setDraft(await selectReportData(t("fileChoice")));
                }, "file")
              }
            >
              <FileText className="size-4" />
              {t("fileChoice")}
              <span className="text-muted-foreground ml-auto text-xs">CSV · TSV · JSON · TXT · LOG</span>
            </button>
            <button
              type="button"
              className={row}
              onClick={() => {
                setError("");
                setDraft({ kind: "data", label: t("pasted"), text: "", extension: "txt" });
              }}
            >
              <Plus className="size-4" />
              {t("paste")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function MessagePicker({
  client,
  data,
  onSelect,
  chosen,
  setChosen,
}: {
  client: ReportProvider;
  data: ReportMessages;
  onSelect: (text: string) => void;
  chosen: Set<number>;
  setChosen: (next: Set<number>) => void;
}) {
  const { t } = useTranslation("research", { keyPrefix: "reportSources" });
  const [search, setSearch] = useState("");
  const indexed = data.messages.map((msg, i) => ({
    ...msg,
    i,
    speaker: msg.role === "user" ? t("you") : names[client],
  }));
  const visible = indexed.filter((m) => m.text.toLowerCase().includes(search.trim().toLowerCase()));
  const selected = indexed
    .filter((m) => chosen.has(m.i))
    .map((m) => m.speaker + "\n" + m.text)
    .join("\n\n");
  return (
    <>
      {data.partial && (
        <p role="status" className="text-sm text-amber-700 dark:text-amber-400">
          {t("partial")}
        </p>
      )}
      <Input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={t("filter")}
        aria-label={t("filter")}
      />
      <div className="min-h-36 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1">
        {!visible.length && <p className="text-muted-foreground text-sm">{t("noMatch")}</p>}
        {visible.map((m) => (
          <label
            key={m.i}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-lg border p-3",
              chosen.has(m.i) ? "border-foreground/40 bg-muted/60" : "hover:bg-muted/40",
            )}
          >
            <input
              type="checkbox"
              className="accent-foreground mt-1 size-4 shrink-0"
              checked={chosen.has(m.i)}
              onChange={(e) => {
                const next = new Set(chosen);
                if (e.target.checked) next.add(m.i);
                else next.delete(m.i);
                setChosen(next);
              }}
            />
            <div className="min-w-0 flex-1">
              <div className="text-muted-foreground text-xs">
                {m.i + 1} · {m.speaker}
              </div>
              <p className="mt-1 max-h-44 overflow-auto text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap select-text">
                {m.text}
              </p>
            </div>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={!chosen.size} onClick={() => setChosen(new Set())}>
          {t("clear")}
        </Button>
        <span className="text-muted-foreground text-xs">{t("count", { n: chosen.size, chars: selected.length })}</span>
        <Button type="button" className="ml-auto" disabled={!chosen.size} onClick={() => onSelect(selected)}>
          {t("preview")}
        </Button>
      </div>
    </>
  );
}
