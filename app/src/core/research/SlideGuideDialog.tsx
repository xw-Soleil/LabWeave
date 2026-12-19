import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { openDocumentFile } from "./DocumentTab";
import { getReportModel, reportModelLabel } from "./ReportModel";
import { ReportModelPicker } from "./ReportModelPicker";
import { reportErrorText } from "./ReportTask";
import type { DeckSlide } from "./SlideDeck";
import {
  generateSlideGuide,
  guideMarkdown,
  guidePages,
  saveSlideGuide,
  type GuideEntry,
  type GuideRequest,
} from "./SlideGuide";

interface Props {
  path: string;
  slides: DeckSlide[];
  images: Map<string, Blob>;
  urls: Map<string, string>;
  thumbnail: (index: number) => ReactNode;
  dirty: boolean;
  onClose: () => void;
}

export default function SlideGuideDialog({ path, slides, images, urls, thumbnail, dirty, onClose }: Props) {
  const { t } = useTranslation("research", { keyPrefix: "document.slides.guide" });
  const pages = useMemo(() => guidePages(slides, images), [slides, images]);
  const commentCount = pages.reduce((sum, page) => sum + page.comments.length, 0);
  const [notes, setNotes] = useState(true);
  const [comments, setComments] = useState(true);
  const [selected, setSelected] = useState(new Set<string>());
  const [instruction, setInstruction] = useState("");
  const [results, setResults] = useState<GuideEntry[]>([]);
  const [request, setRequest] = useState<GuideRequest>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  const pending = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const complete = results.length === pages.length;
  const busy = !!status;

  function toggleImage(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }

  async function generate() {
    if (pending.current || complete) return;
    const controller = new AbortController();
    pending.current = controller;
    setError("");
    try {
      const job = request ?? { pages, images, selected, notes, comments, instruction, model: getReportModel() };
      setRequest(job);
      if (!results.length && list.current) list.current.scrollTop = 0;
      await generateSlideGuide(
        job,
        controller.signal,
        results.length,
        (first, last) => setStatus(t("working", { first, last, total: pages.length })),
        (entries) => setResults((prev) => [...prev, ...entries]),
      );
    } catch (cause) {
      if (!controller.signal.aborted) setError(reportErrorText(cause));
    } finally {
      pending.current = null;
      setStatus("");
    }
  }

  async function reset(close: boolean) {
    if (busy || saving) return;
    if (results.length && !saved) {
      try {
        await Dialog.confirm(t("discard"), t("discardHint"), { destructive: true });
      } catch {
        return;
      }
    }
    if (close) return onClose();
    setRequest(undefined);
    setResults([]);
    setError("");
    setSaved("");
  }

  async function save() {
    if (!complete || saving) return;
    setSaving(true);
    setError("");
    try {
      if (saved) {
        await openDocumentFile(saved);
        onClose();
      } else {
        const name = path.split(/[\\/]/).at(-1)!;
        setSaved(await saveSlideGuide(path, guideMarkdown(name, pages, results)));
      }
    } catch (cause) {
      setError(reportErrorText(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && void reset(true)}>
      <DialogContent className="flex h-[88vh] flex-col gap-3 sm:max-w-5xl" showCloseButton={!busy && !saving}>
        <DialogHeader className="pr-6">
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t("intro")}
            {dirty && " " + t("dirty")}
          </DialogDescription>
        </DialogHeader>
        {!request ? (
          <>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <ReportModelPicker />
              <label className="flex items-center gap-2">
                <Checkbox checked={notes} onCheckedChange={(v) => setNotes(v === true)} />
                {t("notes")}
              </label>
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={comments && !!commentCount}
                  disabled={!commentCount}
                  onCheckedChange={(v) => setComments(v === true)}
                />
                {t("comments", { total: commentCount })}
              </label>
            </div>
            <Textarea
              rows={2}
              className="max-h-24 resize-none"
              aria-label={t("instruction")}
              placeholder={t("instruction")}
              maxLength={2000}
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
            />
            <p className="text-muted-foreground text-sm">{t("imageHint")}</p>
          </>
        ) : (
          <p role="status" className="text-sm">
            {reportModelLabel(request.model)} · {status || t("done", { total: pages.length, finished: results.length })}
          </p>
        )}
        <div className="min-h-0 flex-1 divide-y overflow-y-auto rounded-md border" ref={list}>
          {pages.map((item, index) => {
            const entry = results[index];
            return (
              <section
                key={item.page}
                className="flex flex-col gap-4 p-4 sm:flex-row"
                style={{ contentVisibility: "auto", containIntrinsicSize: "auto 180px" }}
              >
                <div className="shrink-0 space-y-2">
                  <h3 className="text-sm font-medium">{t("page", { page: item.page })}</h3>
                  <div aria-hidden>{thumbnail(index)}</div>
                </div>
                <div className="min-w-0 flex-1 space-y-3 text-base leading-7 break-words whitespace-pre-wrap">
                  {entry ? (
                    <>
                      <p>
                        <b>{t("reading")}</b>
                        {"\n"}
                        {entry.reading}
                      </p>
                      <p>
                        <b>{t("speech")}</b>
                        {"\n"}
                        {entry.speech}
                      </p>
                      <p>
                        <b>{t("followup")}</b>
                        {"\n"}
                        {entry.followup}
                      </p>
                      {entry.answers.map(({ id, answer }) => (
                        <p key={id}>
                          <b>{t("comment", { id })}</b> {item.comments[id - 1]}
                          {"\n"}
                          <b>{t("answer")}</b> {answer}
                        </p>
                      ))}
                    </>
                  ) : (
                    <>
                      <p>{item.text || t("noText")}</p>
                      {!!item.skipped && (
                        <p className="text-muted-foreground text-sm">{t("skipped", { total: item.skipped })}</p>
                      )}
                      {notes && item.notes && (
                        <p>
                          <b>{t("notes")}</b>
                          {"\n"}
                          {item.notes}
                        </p>
                      )}
                      {comments &&
                        item.comments.map((comment, i) => (
                          <p key={i}>
                            <b>{t("comment", { id: i + 1 })}</b> {comment}
                          </p>
                        ))}
                      {!!item.pictures.length && !request && (
                        <div className="flex flex-wrap gap-2">
                          {item.pictures.map((picture) => (
                            <label
                              key={picture.id}
                              className="flex max-w-36 flex-col gap-1 rounded-md border p-2 text-sm"
                            >
                              <img
                                loading="lazy"
                                alt=""
                                className="h-20 w-28 bg-white object-contain"
                                src={urls.get(picture.image)}
                              />
                              <span className="flex items-center gap-2">
                                <Checkbox
                                  checked={selected.has(picture.id)}
                                  disabled={!picture.supported}
                                  onCheckedChange={() => toggleImage(picture.id)}
                                />
                                {picture.supported ? picture.id : t("localOnly")}
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </section>
            );
          })}
        </div>
        {error && (
          <p role="alert" className="text-destructive max-h-20 overflow-auto text-sm break-words">
            {error}
          </p>
        )}
        <DialogFooter className="items-center">
          <span className="text-muted-foreground mr-auto min-w-0 truncate text-sm" title={saved}>
            {saved
              ? t("saved", { name: saved.split("/").at(-1) })
              : t("summary", { total: pages.length, images: selected.size })}
          </span>
          {busy ? (
            <Button variant="outline" onClick={() => pending.current?.abort()}>
              {t("stop")}
            </Button>
          ) : (
            <>
              {request && (
                <Button variant="outline" disabled={saving} onClick={() => void reset(false)}>
                  {t("reset")}
                </Button>
              )}
              {complete ? (
                <Button disabled={saving} onClick={() => void save()}>
                  {t(saved ? "open" : "save")}
                </Button>
              ) : (
                <Button onClick={() => void generate()}>{t(results.length ? "resume" : "generate")}</Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
