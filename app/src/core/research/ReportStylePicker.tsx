import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { open } from "@tauri-apps/plugin-dialog";
import { FileStack, LoaderCircle, Palette } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { learnReportStyle, saveReportStyle, storedReportStyle, type ReportStyle } from "./ReportStyle";

type Props = {
  root: string;
  value?: ReportStyle;
  onChange: (style: ReportStyle | undefined) => void;
};

const shades = {
  title: "bg-primary/70",
  body: "bg-muted-foreground/20 border border-muted-foreground/20",
  image: "bg-sky-500/25 border border-sky-500/40",
};

function Preview({ style, changed }: { style: ReportStyle; changed: boolean }) {
  const { t } = useTranslation("research", { keyPrefix: "reportStyle" });
  return (
    <section className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="font-medium">{t(changed ? "preview" : "saved")}</h3>
        <span className="text-muted-foreground text-xs">
          {t("summary", { decks: style.decks, pages: style.pages })}
        </span>
      </div>
      <dl className="bg-muted/60 grid grid-cols-3 gap-2 rounded-xl p-3 text-sm">
        {(
          [
            ["heading", style.titlePt, style.titleColor],
            ["body", style.bodyPt, style.bodyColor],
          ] as const
        ).map(([label, size, color]) => (
          <div key={label}>
            <dt className="text-muted-foreground text-xs">{t(label)}</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-1 font-medium">
              {color && (
                <span
                  className="inline-block size-3 rounded-full border"
                  style={{ backgroundColor: color }}
                  title={color}
                />
              )}
              {size ? size + " pt" : t("unknown")}
            </dd>
          </div>
        ))}
        <div>
          <dt className="text-muted-foreground text-xs">{t("coverage")}</dt>
          <dd className="mt-1 font-medium">{style.meanImageAreaPct}%</dd>
        </div>
      </dl>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
        <dt className="text-muted-foreground">{t("fonts")}</dt>
        <dd className="[overflow-wrap:anywhere] break-words">{style.fonts.join(" · ") || t("unknown")}</dd>
        <dt className="text-muted-foreground">{t("colors")}</dt>
        <dd className="flex flex-wrap items-center gap-1.5">
          {style.colors.map((color) => (
            <span
              key={color}
              title={color}
              aria-label={color}
              className="size-5 rounded-md border"
              style={{ backgroundColor: color }}
            />
          ))}
          {!style.colors.length && t("unknown")}
          {style.background && (
            <span className="ml-2 inline-flex items-center gap-1.5 text-xs">
              {t("background")}
              <span
                className="size-5 rounded-md border"
                title={style.background}
                style={{ backgroundColor: style.background }}
              />
            </span>
          )}
        </dd>
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="font-medium">{t("layouts")}</h3>
        <div className="text-muted-foreground flex gap-2 text-xs">
          {(["title", "body", "image"] as const).map((kind) => (
            <span key={kind} className="inline-flex items-center gap-1">
              <span className={"size-2.5 rounded-sm " + shades[kind]} />
              {t(kind === "image" ? "images" : kind === "title" ? "heading" : "body")}
            </span>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {style.layouts.map((layout, i) => (
          <figure key={i}>
            <div
              className="bg-background relative mx-auto max-h-36 overflow-hidden rounded-lg border"
              style={{ aspectRatio: layout.aspectRatio }}
            >
              {layout.blocksPct.map(({ kind, x, y, w, h }, index) => (
                <span
                  key={index}
                  className={"absolute rounded-[2px] " + shades[kind]}
                  style={{ left: x + "%", top: y + "%", width: w + "%", height: h + "%" }}
                />
              ))}
            </div>
            <figcaption className="text-muted-foreground mt-1 text-center text-xs">
              {t("matches", { pages: layout.pages })}
            </figcaption>
          </figure>
        ))}
      </div>
      <p className="text-muted-foreground text-xs leading-relaxed">{t("approximation")}</p>
    </section>
  );
}

export function ReportStylePicker({ root, value, onChange }: Props) {
  const { t } = useTranslation("research", { keyPrefix: "reportStyle" });
  const [active, setActive] = useState(false);
  const [draft, setDraft] = useState<ReportStyle>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pending.current?.abort(), [root]);
  const update = (open: boolean) => {
    pending.current?.abort();
    setDraft(undefined);
    setBusy(false);
    setError(open && storedReportStyle(root).error ? "styleStorage" : "");
    setActive(open);
  };
  const choose = async () => {
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError("");
    try {
      const paths = await open({
        title: t("choose"),
        directory: false,
        multiple: true,
        filters: [{ name: "PowerPoint", extensions: ["pptx"] }],
      });
      if (!paths?.length || request.signal.aborted) return;
      setDraft(undefined);
      const result = await learnReportStyle(paths, request.signal);
      if (!request.signal.aborted) setDraft(result);
    } catch (cause) {
      if (!request.signal.aborted) {
        const name = cause instanceof Error ? cause.message : "";
        setError(name === "styleSize" || name === "styleCount" ? name : "styleInvalid");
      }
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  };
  const commit = (next?: ReportStyle) => {
    try {
      saveReportStyle(root, next);
    } catch {
      setError("styleStorage");
      return;
    }
    onChange(next);
    update(false);
  };
  const preview = draft ?? value;
  return (
    <Dialog open={active} onOpenChange={update}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="w-full justify-start gap-2 rounded-lg text-[13px]">
          <Palette className="size-3.5" />
          <span className="truncate">{t(value ? "active" : "add")}</span>
          {value && (
            <span className="ml-auto flex gap-1">
              {value.colors.slice(0, 3).map((color) => (
                <span key={color} className="size-3 rounded-full border" style={{ backgroundColor: color }} />
              ))}
            </span>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-3 rounded-2xl p-5 sm:max-w-xl">
        <DialogTitle className="pr-6">{t("title")}</DialogTitle>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain pr-1">
          <DialogDescription className="leading-relaxed">{t("privacy")}</DialogDescription>
          <div className="space-y-2">
            <Button
              type="button"
              variant="outline"
              className="w-full rounded-lg"
              onClick={() => void choose()}
              disabled={busy}
            >
              {busy ? <LoaderCircle className="animate-spin" /> : <FileStack />}
              {t(busy ? "reading" : preview ? "replace" : "choose")}
            </Button>
            <p className="text-muted-foreground text-xs leading-relaxed">{t("tip")}</p>
          </div>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {t(error)}
            </p>
          )}
          {preview && <Preview style={preview} changed={!!draft} />}
        </div>
        <div className="flex flex-wrap items-center gap-1 border-t pt-3">
          {value && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive"
              disabled={busy}
              onClick={() => commit()}
            >
              {t("clear")}
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => update(false)}>
            {t(draft || busy ? "cancel" : "close")}
          </Button>
          {draft && (
            <Button type="button" size="sm" disabled={busy} onClick={() => commit(draft)}>
              {t("confirm")}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
