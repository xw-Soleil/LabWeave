import { Button } from "@/components/ui/button";
import { store } from "@/state";
import { cn } from "@/utils/cn";
import { open as openWithSystem } from "@tauri-apps/plugin-shell";
import i18next from "i18next";
import { atom, useAtomValue } from "jotai";
import {
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  FileText,
  FolderOpen,
  ImageIcon,
  LoaderCircle,
  Presentation,
  RefreshCw,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { MasterFinalize } from "./MasterFinalize";
import type { ReportModel } from "./ReportModel";
import { ReportChat, reviewingDraft } from "./ReportChat";
import { retryResearchReportExport, type ReportProgress, type ResearchReportResult } from "./ResearchReport";

/*
 * 汇报在后台生成，任务面板跟随实际生成阶段，允许在发送前查看材料。
 * 报告和 PPT 都在标签页里打开。
 * 任务状态和小条出自同伴 cleverfool-rnh 的 PR（xw-Soleil/LabWeave 第 1 号）里的 ResearchProgressDialog.tsx；
 * 他那个选周、填重点的对话框没有搬，材料在阶段小结整理时就挑好了（StageReviewTray.tsx）。
 */

export interface ReportTask {
  root: string;
  model?: ReportModel;
  /** 节点的名字：2026-11-21 组会 */
  title: string;
  state: "running" | "done" | "failed" | "cancelled";
  progress: ReportProgress;
  startedAt: number;
  summary?: ReportProgress["summary"];
  result?: ResearchReportResult;
  error?: string;
  /** 草稿已经存好、只是导出没成时有：凭它重新导出，不用再调 AI */
  retryJobId?: string;
  cancel: () => void;
}

export const reportTaskAtom = atom<ReportTask | null>(null);

/** 是不是有一份汇报正在生成（同一时间只生成一份） */
export const reportBusy = () => store.get(reportTaskAtom)?.state === "running";

/** 错误代码换成给人看的话：researchReport.xxx、snapshot.xxx 有专门的文案，别的原样给 */
export function reportErrorText(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  const [code, ...detail] = message.split(": ");
  const [group, name, ...rest] = code.split(".");
  const section = group === "researchReport" ? "report" : group === "snapshot" ? "snapshot" : undefined;
  const key = section && name && rest.length === 0 ? `${section}.errors.${name}` : undefined;
  return key && i18next.exists(key, { ns: "research" })
    ? `${i18next.t(key, { ns: "research" })}${detail.length ? ` ${detail.join(": ")}` : ""}`
    : message;
}

const fail = (cause: unknown) => void toast.error(reportErrorText(cause));

async function openReport(path: string) {
  const { openDocumentFile } = await import("./DocumentTab");
  await openDocumentFile(path);
}

/** 跑完以后直接进入汇报工作区，文字报告仍可从任务条打开。 */
function finish(
  update: (patch: Partial<ReportTask>) => void,
  signal: AbortSignal,
  onDone?: (r: ResearchReportResult) => void,
) {
  return (result: ResearchReportResult) => {
    if (signal.aborted) {
      update({ state: "cancelled" });
      return;
    }
    update({
      state: "done",
      result,
      ...(result.model && { model: result.model }),
      error: undefined,
      retryJobId: undefined,
    });
    onDone?.(result);
    void openReport(result.pptxPath).catch(fail);
  };
}

/**
 * 开始生成一份汇报。run 里做全部的事（取材料、调 AI、导出），通过 onProgress 报进度。
 * 已经有一份在生成时返回 false，什么都不做。
 */
export function startReportTask(options: {
  root: string;
  model?: ReportModel;
  title: string;
  run: (signal: AbortSignal, onProgress: (progress: ReportProgress) => void) => Promise<ResearchReportResult>;
  /** 生成好了（没被取消）时调一次 */
  onDone?: (result: ResearchReportResult) => void;
}): boolean {
  if (reportBusy()) return false;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const update = (patch: Partial<ReportTask>) => {
    const current = store.get(reportTaskAtom);
    // 这一份已经被关掉、或者后面又开了新的一份：不再动它
    if (current?.cancel === cancel) store.set(reportTaskAtom, { ...current, ...patch });
  };
  store.set(reportTaskAtom, {
    root: options.root,
    model: options.model,
    title: options.title,
    state: "running",
    startedAt: Date.now(),
    progress: { stage: "collecting" },
    cancel,
  });
  void options
    .run(controller.signal, (progress) => update({ progress, ...(progress.summary && { summary: progress.summary }) }))
    .then(finish(update, controller.signal, options.onDone))
    .catch((cause: unknown) =>
      update(
        controller.signal.aborted
          ? { state: "cancelled" }
          : { state: "failed", error: reportErrorText(cause), retryJobId: (cause as { jobId?: string })?.jobId },
      ),
    )
    .finally(() => {
      const task = store.get(reportTaskAtom);
      if (task?.cancel !== cancel) return;
      const { stage, review, conversation } = task.progress;
      if (review) update({ progress: { stage } });
      // 只保留可阅读的对话，释放持有图片、会话或授权的回调。
      if (conversation)
        update({ progress: { stage, conversation: { messages: conversation.messages, phase: conversation.phase } } });
    });
  return true;
}

/** 导出没成的那一份，拿存好的草稿再导出一遍 */
export function retryReportTask(task: ReportTask): boolean {
  if (!task.retryJobId || reportBusy()) return false;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const update = (patch: Partial<ReportTask>) => {
    const current = store.get(reportTaskAtom);
    if (current?.cancel === cancel) store.set(reportTaskAtom, { ...current, ...patch });
  };
  store.set(reportTaskAtom, {
    ...task,
    startedAt: Date.now(),
    state: "running",
    error: undefined,
    progress: { stage: "exporting" },
    cancel,
  });
  void retryResearchReportExport(task.root, task.retryJobId, controller.signal)
    .then(finish(update, controller.signal))
    .catch((cause: unknown) =>
      update(controller.signal.aborted ? { state: "cancelled" } : { state: "failed", error: reportErrorText(cause) }),
    );
  return true;
}

const openOutside = (path: string) => void openWithSystem(path).catch(fail);

function ElapsedTime({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  return (
    <span className="text-muted-foreground text-[11px] tabular-nums">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

function ImagePreview({ bytes, label }: { bytes: Uint8Array; label: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [bytes]);
  return src && <img alt={label} src={src} className="max-h-52 w-full rounded border object-contain" />;
}

function ReportPanel({ task }: { task: ReportTask }) {
  const { t: translate } = useTranslation("research");
  const t = (key: string, options?: Record<string, unknown>) =>
    translate(`report.${key}`, { ...options, interpolation: { escapeValue: false } });
  const { state, progress, model, summary, result } = task;
  const running = state === "running";
  const chat = progress.conversation;
  const waiting = chat?.permission ? "permission" : chat?.gate ? "waiting" : undefined;
  const review = running ? progress.review : undefined;
  const [collapsed, setCollapsed] = useState(false);
  const [showMaterials, setShowMaterials] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const reviewing = running && !cancelling && reviewingDraft(chat);
  useEffect(() => {
    if (review || waiting || !running) setCollapsed(false);
    if (!review) setShowMaterials(false);
  }, [review, running, waiting]);
  const warnings = result?.warnings ?? summary?.warnings ?? [];
  const step = progress.stage === "exporting" ? 3 : progress.stage === "analyzing" ? 2 : 1;
  const status = running
    ? cancelling
      ? t("cancelling")
      : waiting
        ? t(`studio.${waiting}`)
        : chat?.phase && progress.stage === "analyzing"
          ? "PPT Master · " + t(`studio.${chat.phase}`)
          : progress.detail
            ? t(`detail.${progress.detail}`, { section: progress.section })
            : t(`stage.${progress.stage}`)
    : state === "failed"
      ? t("task.failed", { error: task.error ?? "" })
      : t(`task.${state}`, { title: task.title });
  const modelName =
    model?.backend === "localAgent"
      ? [model.agentName || model.agentId, model.modelName || model.model].filter(Boolean).join(" · ")
      : model?.model;
  const small = "h-7 rounded-lg px-2 text-xs [&_svg]:size-3.5";
  const expandLabel = collapsed ? t("expand") : t("collapse");
  const cancel = running && (
    <Button
      size="sm"
      disabled={cancelling}
      variant={reviewing ? "ghost" : "outline"}
      className={reviewing ? "text-muted-foreground text-sm" : small}
      onClick={() => {
        setCancelling(true);
        task.cancel();
      }}
    >
      {t("cancel")}
    </Button>
  );
  return (
    <>
      {reviewing && !collapsed && <div aria-hidden className="fixed inset-0 z-50 bg-black/20" />}
      <section
        aria-label={t("progress")}
        className={cn(
          "bg-popover text-popover-foreground fixed z-50 flex max-w-[calc(100vw-2rem)] flex-col gap-2 overflow-auto rounded-2xl border shadow-lg",
          collapsed
            ? "right-3 bottom-3 h-9 w-fit max-w-[min(16rem,calc(100vw-2rem))] justify-center overflow-hidden rounded-full px-3 text-xs"
            : reviewing
              ? "inset-x-0 top-[5dvh] mx-auto h-[90dvh] w-[58rem] p-4 text-sm sm:px-6 sm:py-5"
              : cn(
                  "right-3 bottom-3 max-h-[calc(100dvh-4.5rem)] w-[26rem] p-3 text-xs",
                  chat && (running ? "top-14" : "max-h-[60dvh]"),
                ),
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          {running && !review && !waiting ? (
            <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin" />
          ) : state === "done" ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <CircleAlert aria-hidden className="size-4 shrink-0" />
          )}
          <span
            role="status"
            className={cn(
              "min-w-0 flex-1 font-medium break-words",
              collapsed && "truncate",
              reviewing && !collapsed && "text-lg font-semibold",
            )}
          >
            {reviewing ? t("studio." + chat?.phase) + " · " + status : status}
          </span>
          {reviewing && !collapsed && (
            <span className="text-muted-foreground hidden max-w-[45%] truncate text-sm sm:block" title={modelName}>
              {modelName}
            </span>
          )}
          {running && !review && !waiting && <ElapsedTime start={task.startedAt} />}
          {!review && (
            <Button
              size="icon"
              variant="ghost"
              className={cn("shrink-0 rounded-full", reviewing && !collapsed ? "size-8" : "size-6")}
              title={expandLabel}
              aria-label={expandLabel}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(!collapsed)}
            >
              {collapsed ? <ChevronUp /> : <ChevronDown />}
            </Button>
          )}
          {!running && (
            <Button
              size="icon"
              variant="ghost"
              className="size-6 shrink-0 rounded-full"
              aria-label={t("close")}
              onClick={() => store.set(reportTaskAtom, null)}
            >
              <X />
            </Button>
          )}
        </div>
        <div className={collapsed ? "hidden" : "contents"}>
          {running && (
            <span className="sr-only" aria-current="step">
              {t("steps." + ["materials", "draft", "export"][step - 1])}
            </span>
          )}
          {modelName && !reviewing && (
            <div className="text-muted-foreground truncate" title={modelName}>
              {modelName}
            </div>
          )}
          {summary && (
            <div className="bg-muted/60 rounded-lg px-2 py-1.5">
              <button
                type="button"
                className="flex w-full cursor-pointer items-center gap-1 text-left"
                aria-expanded={showMaterials}
                onClick={() => setShowMaterials(!showMaterials)}
              >
                <span className="flex-1">
                  {t("materialCount", {
                    total: summary.entries.length,
                    background: summary.background,
                    images: summary.images,
                  })}
                </span>
                {showMaterials ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </button>
              {(!reviewing || showMaterials) && summary.images < summary.availableImages && (
                <p className="text-muted-foreground mt-1">{t("imagesSkipped", { count: summary.availableImages })}</p>
              )}
              {!!summary.reserveCount && (
                <p className="text-muted-foreground mt-1">{t("reserveCount", { count: summary.reserveCount })}</p>
              )}
              {showMaterials && (
                <div className="mt-2 max-h-[32vh] space-y-1 overflow-y-auto overscroll-contain border-t pt-1 select-text">
                  {summary.entries.map((entry, index) => {
                    const attachments = review?.materials.images.filter((image) => image.sourceId === entry.id);
                    const heading = (
                      <span className="break-all">
                        {entry.id} · {entry.label}
                        {!!attachments?.length && (
                          <span className="text-muted-foreground ml-1 inline-flex items-center gap-1 align-middle text-[11px]">
                            <ImageIcon aria-hidden className="size-3" />
                            {attachments.map(({ id }) => id).join(", ")}
                          </span>
                        )}
                      </span>
                    );
                    return review ? (
                      <details key={entry.id}>
                        <summary className="cursor-pointer">{heading}</summary>
                        <p className="text-muted-foreground py-1 break-words whitespace-pre-wrap">
                          {review.materials.files?.find((file) => file.sourceId === entry.id)?.text ??
                            review.materials.evidence[index].text}
                        </p>
                        {review.materials.reserve
                          ?.filter((image) => image.sourceId === entry.id)
                          .map((image) => (
                            <p key={image.id}>
                              {image.id} · {translate("reportAssets.reserve")}
                            </p>
                          ))}
                        {attachments?.map((image) => (
                          <ImagePreview key={image.id} bytes={image.bytes} label={entry.label} />
                        ))}
                      </details>
                    ) : (
                      <p key={entry.id}>{heading}</p>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          {review && <p className="text-muted-foreground">{t("reviewHint")}</p>}
          {!!review?.excludedTitles.length && (
            <details>
              <summary className="cursor-pointer">
                {t("excludedTitles", { count: review.excludedTitles.length })}
              </summary>
              <p className="text-muted-foreground max-h-24 overflow-y-auto break-words">
                {review.excludedTitles.join(" · ")}
              </p>
            </details>
          )}
          {warnings.length > 0 && (
            <details key={warnings.length + "-" + reviewing} open={!!review || !running}>
              <summary className="cursor-pointer font-medium text-amber-700 dark:text-amber-400">
                {t("warnings", { count: warnings.length })}
              </summary>
              <ul className="text-muted-foreground max-h-28 list-disc overflow-y-auto overscroll-contain pl-4 break-words select-text">
                {warnings.map((warning, i) => (
                  <li key={i}>{warning}</li>
                ))}
              </ul>
            </details>
          )}
          {chat && <ReportChat chat={chat} model={modelName || "AI"} active={running && !cancelling} cancel={cancel} />}
          {!reviewing && (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
              {cancel}
              {review && (
                <Button size="sm" disabled={cancelling} className={small} onClick={review.send}>
                  {t("send")}
                </Button>
              )}
              {result && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={small}
                    onClick={() => void openReport(result.markdownPath).catch(fail)}
                  >
                    <FileText />
                    {t("openReport")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={small}
                    onClick={() => void openReport(result.pptxPath).catch(fail)}
                  >
                    <Presentation />
                    {t("openSlides")}
                  </Button>
                  <Button size="sm" variant="ghost" className={small} onClick={() => openOutside(result.directory)}>
                    <FolderOpen />
                    {t("openFolder")}
                  </Button>
                  {chat?.phase === "produce" && <MasterFinalize root={task.root} path={result.pptxPath} />}
                </>
              )}
              {state === "failed" && task.retryJobId && (
                <Button size="sm" variant="outline" className={small} onClick={() => retryReportTask(task)}>
                  <RefreshCw />
                  {t("retryExport")}
                </Button>
              )}
            </div>
          )}
        </div>
      </section>
    </>
  );
}

export function ReportTaskBar() {
  const task = useAtomValue(reportTaskAtom, { store });
  return task && <ReportPanel key={task.startedAt} task={task} />;
}
