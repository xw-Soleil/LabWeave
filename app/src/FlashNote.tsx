import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  Camera,
  CornerDownLeft,
  ExternalLink,
  FileText,
  HelpCircle,
  ImagePlus,
  Lightbulb,
  Link2,
  ListTodo,
  RefreshCw,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { biliShare } from "./core/research/FlashClipboard";
import type { FlashData, FlashEdit, FlashReply } from "./core/research/FlashDesktop";
import { describeLink, formatVideoTime } from "./core/research/InspirationLinks";
import "./css/index.css";

type Draft = Required<Pick<FlashEdit, "kind" | "text">> & Pick<FlashEdit, "link" | "position">;
type Intent = Exclude<FlashEdit["action"], "save" | "ready"> | "close" | "discard";
const kinds = { idea: Lightbulb, question: HelpCircle, todo: ListTodo } as const;
const blank: Draft = { kind: "idea", text: "" };

function channel() {
  const win = getCurrentWebviewWindow();
  const id = win.label.slice(6);
  let next = 0;
  let waiting: ((reply: FlashReply) => void) | undefined;
  const send = (action: FlashEdit["action"], draft?: Draft) => {
    const seq = next++;
    const edit: FlashEdit = { id, seq, action, ...draft };
    return new Promise<FlashData | undefined>((resolve, reject) => {
      const fail = (error: unknown) => receive({ seq, error: String(error) });
      const receive = (reply: FlashReply) => {
        if (reply.seq !== seq || waiting !== receive) return;
        clearTimeout(timeout);
        waiting = undefined;
        if (reply.error) reject(reply.error);
        else resolve(reply.data);
      };
      const timeout = setTimeout(() => fail("flash.timeout"), action === "attach" ? 600000 : 20000);
      waiting = receive;
      void emitTo("main", "flash-edit", edit).catch(fail);
    });
  };
  return { win, send, receive: (reply: FlashReply) => waiting?.(reply) };
}

function initialDraft({ source }: FlashData): Draft {
  if (source?.kind === "pdf") return { ...blank, position: source.page?.toString() ?? "" };
  if (source?.kind === "video")
    return { ...blank, position: source.time === undefined ? "" : formatVideoTime(source.time) };
  return blank;
}

export function FlashNote() {
  const [{ win, send, receive }] = useState(channel);
  const [data, setData] = useState<FlashData>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<Intent>();
  const [draft, setDraft] = useState(blank);
  const [saved, setSaved] = useState(blank);
  const [intent, setIntent] = useState<Intent>();
  const [busy, setBusy] = useState(false);
  const [linkVisible, setLinkVisible] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const loaded = !!data;
  const dirty = draft !== saved;
  const locked = intent !== undefined;

  useEffect(() => {
    const connect = async () => {
      const off = await win.listen<FlashReply>("flash-reply", ({ payload }) => receive(payload));
      let ready = false;
      const stop = await win.onCloseRequested((event) => {
        if (!ready) return;
        event.preventDefault();
        setError("");
        setIntent((current) => current ?? "close");
      });
      const first = await send("ready");
      if (!first) throw new Error("LabWeave");
      ready = true;
      const initial = initialDraft(first);
      setDraft(initial);
      setSaved(initial);
      setData(first);
      return () => {
        off();
        stop();
      };
    };
    const connected = connect().catch((cause) => {
      setError(String(cause));
      return win.show();
    });
    return () => void connected.then((stop) => stop?.());
  }, [win, receive, send]);

  useEffect(() => {
    if (loaded)
      void win
        .show()
        .then(() => win.setFocus())
        .then(() => input.current?.focus())
        .catch((cause) => setError(String(cause)));
  }, [win, loaded]);

  // 每次只发一条。保存期间允许继续写，收到的回执只确认送出的那版草稿。
  useEffect(() => {
    if (busy || !loaded || error) return;
    const action = intent === "undo" || intent === "discard" ? intent : dirty ? "save" : intent;
    if (!action) return;
    const run = async () => {
      setBusy(true);
      try {
        if (action !== "close" && action !== "discard") {
          const updated = await send(action, action === "save" ? draft : undefined);
          if (updated) setData(updated);
          if (action === "save") setSaved(draft);
          else setIntent(undefined);
        }
        if (action === "close" || action === "undo" || action === "discard") {
          await win.destroy();
          setSaved(draft);
          setIntent(undefined);
        }
      } catch (cause) {
        setRetry(action === "save" ? undefined : action);
        setIntent(undefined);
        setError(String(cause));
      } finally {
        setBusy(false);
      }
    };
    if (intent) void run();
    else {
      const timer = setTimeout(() => void run(), 500);
      return () => clearTimeout(timer);
    }
  }, [busy, loaded, error, dirty, draft, intent, send, win]);

  const act = (action: Intent) => {
    setError("");
    setIntent(action);
  };
  const change = (patch: Partial<Draft>) => {
    setError("");
    setRetry(undefined);
    setDraft((last) => ({ ...last, ...patch }));
  };
  if (!data)
    return error ? (
      <main className="bg-background text-foreground flex h-screen items-center justify-center gap-3 p-4 text-sm">
        <span role="alert">{error}</span>
        <button onClick={() => location.reload()}>
          <RefreshCw />
        </button>
        <button onClick={() => void win.destroy()}>
          <X />
        </button>
      </main>
    ) : null;
  const { labels: t, source } = data;
  const url = source?.kind === "video" || source?.kind === "web" ? source.ref : "";
  const link = draft.link ?? url;
  const pdf = source?.kind === "pdf" && !draft.link;
  const video = draft.link === undefined ? source?.kind === "video" : describeLink(biliShare(link)?.url ?? link)?.video;
  const title = source?.title || source?.ref;
  const showInput = linkVisible || !title;
  const showLink = () => {
    setLinkVisible(true);
    requestAnimationFrame(() => linkInput.current?.select());
  };
  return (
    <main
      className="bg-background text-foreground flex h-screen flex-col rounded-xl border px-2 pb-2 text-xs"
      data-dark={data.dark}
      onKeyDown={(event) => {
        if (locked || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (
          event.key === "Escape" ||
          (event.key === "Enter" && !event.shiftKey && !(event.target instanceof HTMLButtonElement))
        ) {
          event.preventDefault();
          act("close");
        }
      }}
    >
      <header
        className="text-muted-foreground flex h-8 shrink-0 items-center gap-1.5 px-1"
        onMouseDown={(event) => {
          if (event.button === 0 && !(event.target as Element).closest("button"))
            void win.startDragging().catch((cause) => setError(String(cause)));
        }}
      >
        <Camera />
        <b className="text-foreground shrink-0 text-[13px] font-medium">{t["snip.title"]}</b>
        {data.inbox ? (
          <button className="min-w-0 px-1" disabled={locked} onClick={() => act("folder")}>
            <span className="truncate" title={data.folder}>
              {data.folder}
            </span>
            <ExternalLink />
          </button>
        ) : (
          <span className="truncate" title={data.folder}>
            {data.folder}
          </span>
        )}
        <span role="status" className="ml-auto shrink-0 text-[11px]">
          {busy || dirty ? "…" : t["snip.saved"]}
        </span>
        <button disabled={locked} className="h-6 px-1" onClick={() => act("undo")}>
          <Undo2 />
          {t["snip.undo"]}
        </button>
        <button
          className="size-6"
          disabled={locked}
          title={t["snip.close"]}
          aria-label={t["snip.close"]}
          onClick={() => act("close")}
        >
          <X />
        </button>
      </header>
      <section className="focus-within:border-foreground/25 flex min-h-0 flex-1 flex-col gap-2 rounded-[9px] border px-2.5 py-2">
        <textarea
          ref={input}
          aria-label={t.composer}
          placeholder={t["snip.placeholder"]}
          className="placeholder:text-muted-foreground min-h-0 flex-1 resize-none bg-transparent text-[13.5px] leading-relaxed outline-none"
          value={draft.text}
          readOnly={locked}
          onChange={(event) => change({ text: event.target.value })}
        />
        <div className="flex h-12 shrink-0 items-center gap-2">
          {data.preview && (
            <img
              className="h-full max-w-[100px] rounded border object-contain"
              src={data.preview}
              alt=""
              draggable={false}
            />
          )}
          {data.count > 1 && <span className="text-muted-foreground">+{data.count - 1}</span>}
          {error && (
            <div role="alert" className="text-destructive min-w-0 flex-1 text-[11.5px]">
              <div className="truncate" title={error === "flash.timeout" ? t[error] : error}>
                {error === "flash.timeout" ? t[error] : error}
              </div>
              <div className="flex gap-1">
                <button className="h-6 px-1" onClick={() => (retry ? act(retry) : setError(""))}>
                  <RefreshCw />
                  {t.previewRetry}
                </button>
                {dirty && (
                  <button className="h-6 px-1" onClick={() => act("discard")}>
                    {t["flash.discard"]}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
        <div className="bg-muted text-muted-foreground flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2">
          {pdf ? <FileText /> : <Link2 />}
          {showInput ? (
            <input
              ref={linkInput}
              aria-label={t.imageChangeSource}
              className="text-foreground min-w-0 flex-1 bg-transparent outline-none"
              placeholder={t.imageSourceHint}
              readOnly={locked}
              value={link}
              onFocus={() => setLinkVisible(true)}
              onChange={(event) => {
                const link = event.target.value;
                const time = describeLink(biliShare(link)?.url ?? link)?.time;
                change({
                  link,
                  position: !link.trim()
                    ? initialDraft(data).position
                    : time === undefined
                      ? ""
                      : formatVideoTime(time),
                });
              }}
            />
          ) : (
            <button
              className="text-foreground h-5 min-w-0 flex-1"
              title={source?.ref || title}
              disabled={locked}
              onClick={() => (source?.ref ? act("open") : showLink())}
            >
              <span className="flex-1 truncate text-left">{title}</span>
            </button>
          )}
          {(pdf || video) && (
            <>
              <span className="shrink-0">{pdf ? t.docPage : t.videoTime}</span>
              <input
                className="bg-background text-foreground h-5 w-14 rounded border px-1 text-center tabular-nums outline-none"
                aria-label={pdf ? t.docPage : t.videoTime}
                inputMode={pdf ? "numeric" : "text"}
                readOnly={locked}
                value={draft.position ?? ""}
                onChange={(event) => change({ position: event.target.value })}
              />
            </>
          )}
          {(link || pdf) && (
            <button
              className="size-5"
              disabled={locked}
              aria-label={t.openSource}
              title={t.openSource}
              onClick={() => act("open")}
            >
              <ExternalLink />
            </button>
          )}
        </div>
        <footer className="text-muted-foreground flex shrink-0 items-center gap-0.5 border-t pt-2 [&>button]:h-7 [&>button]:px-1 max-[390px]:[&>button>svg]:hidden">
          <button disabled={locked || data.count >= 9} title={t.addImage} onClick={() => act("attach")}>
            <ImagePlus />
            {t.attachImage}
          </button>
          <button
            disabled={locked}
            aria-pressed={linkVisible}
            title={t.imageChangeSource}
            onClick={() => (linkVisible ? setLinkVisible(false) : showLink())}
          >
            <Link2 />
            {t.attachLink}
          </button>
          <span className="bg-border mx-1 h-4 w-px" />
          {(Object.keys(kinds) as (keyof typeof kinds)[]).map((kind) => {
            const Icon = kinds[kind];
            return (
              <button key={kind} disabled={locked} aria-pressed={draft.kind === kind} onClick={() => change({ kind })}>
                <Icon />
                {t[`kinds.${kind}`]}
              </button>
            );
          })}
          <button
            className="submit bg-foreground text-background hover:bg-foreground/85 ml-auto font-medium"
            disabled={locked}
            title={t.enterToSave}
            onClick={() => act("close")}
          >
            <CornerDownLeft />
            {t.add}
          </button>
        </footer>
      </section>
    </main>
  );
}

const container = document.getElementById("flash-note");
if (container) createRoot(container).render(<FlashNote />);
