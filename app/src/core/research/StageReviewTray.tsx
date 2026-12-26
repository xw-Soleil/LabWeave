import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import type { Project } from "@/core/Project";
import { cn } from "@/utils/cn";
import { open as chooseFile } from "@tauri-apps/plugin-dialog";
import i18next from "i18next";
import { useAtomValue } from "jotai";
import { LoaderCircle, Paperclip, X } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { NODE_RECORD_CHANGED_EVENT } from "./NodeRecord";
import { recordErrorText } from "./NodeRecordText";
import { NODE_TYPES, isNode, type NodeType } from "./ProjectRecord";
import { focusCard, followReportLink } from "./ReportLinks";
import type { MasterLayout } from "./PptMaster";
import type { AssetSelection } from "./ReportAssets";
import type { ReportExtra } from "./ReportSources";
import { readReportStyle, previousFinal } from "./ReportStyle";
import type { ReportStrategy } from "./ResearchReport";
import { ReviewGroups } from "./ReviewGroups";
import { reportErrorText, reportTaskAtom } from "./ReportTask";
import { setReviewFocus, sinceLastLive } from "./SnapshotDiff";
import { freezeAndReport } from "./StageReport";
import {
  cardItems,
  dropSelected,
  enterStageReview,
  freezeStageReview,
  leaveStageReview,
  onlySelected,
  refreshReviewRecords,
  setReviewDropped,
  setReviewNote,
  stageReviewAtom,
  type ReviewItem,
  type StageReviewState,
} from "./StageReview";

const ReportModelPicker = lazy(() => import("./ReportModelPicker").then((m) => ({ default: m.ReportModelPicker })));
const ReportAssetPicker = lazy(() => import("./ReportAssetPicker").then((m) => ({ default: m.ReportAssetPicker })));
const ReportSourcesPicker = lazy(() =>
  import("./ReportSourcesPicker").then((m) => ({ default: m.ReportSourcesPicker })),
);
const ReportStylePicker = lazy(() => import("./ReportStylePicker").then((m) => ({ default: m.ReportStylePicker })));

const reportSettings = { engine: "labweave.report.engine", preferences: "labweave.report.preferences" };

type ReportOptions = { engine: "master" | "quick"; preferences: string | null; temporary?: boolean };

function readReportOptions(): ReportOptions {
  try {
    return {
      engine: localStorage.getItem(reportSettings.engine) === "quick" ? "quick" : "master",
      preferences: localStorage.getItem(reportSettings.preferences),
    };
  } catch {
    return { engine: "master", preferences: null, temporary: true };
  }
}

/** 快照文件夹名「2026-11-21 1030」写成「11-21 10:30」 */
const shortTime = (name: string) => name.replace(/^\d{4}-(\d\d-\d\d) (\d\d)(\d\d)(?:-\d+)?$/, "$1 $2:$3");

/** 整理、定格没做成时提示一句。自己抛的错误是 stageReview.outside 这样的代码，有对应的文案；别的原样显示 */
export function stageReviewFailed(error: unknown) {
  const code = error instanceof Error ? error.message : String(error);
  // 节点定格了、手填的记录没封存成：不是「没做成」，单独说清楚
  if (code === "nodeRecord.sealFailed") {
    toast.error(
      i18next.t("nodeRecord.sealFailed", {
        ns: "research",
        error: recordErrorText((error as Error).cause),
        interpolation: { escapeValue: false },
      }),
      { duration: 12000 },
    );
    return;
  }
  const [group, name, ...rest] = code.split(".");
  const known = ["stageReview", "stageSummary"].includes(group) && name && rest.length === 0;
  toast.error(
    i18next.t("stageReview.failed", {
      ns: "research",
      // 汇报和快照的错误代码由 reportErrorText 管
      error: known ? i18next.t(`${group}.errors.${name}`, { ns: "research" }) : reportErrorText(error),
      interpolation: { escapeValue: false },
    }),
  );
}

/** 这块白板在整理时才显示；right 是离右边多远（让开固定住的右侧栏） */
export function StageReviewTray({ project, right }: { project: Project; right: string }) {
  const state = useAtomValue(stageReviewAtom);
  if (!state || state.project !== project) return null;
  return <Tray key={`${state.root}/${state.board}`} state={state} right={right} />;
}

function Tray({ state, right }: { state: StageReviewState; right: string }) {
  const { t } = useTranslation("research");
  const { project, root, board, base, marks, dropped, others, records } = state;
  const [busy, setBusy] = useState<"freeze" | "summarize" | "type" | "reference">();
  const [ending, setEnding] = useState(false);
  const [options, setOptions] = useState(readReportOptions);
  const { engine } = options;
  const preferences = options.preferences ?? t("stageReview.preferenceDefaults");
  // 原稿只绑定本次整理。不要在其他白板复用路径或在本机设置中保存它。
  const [reference, setReference] = useState<string>();
  const [layout, setLayout] = useState<MasterLayout>();
  const [style, setStyle] = useState(() => readReportStyle(root));
  const [previous, setPrevious] = useState(() => previousFinal(root));
  const [extras, setExtras] = useState<ReportExtra[]>([]);
  const [selection, setSelection] = useState<AssetSelection>(new Map());
  const [strategy, setStrategy] = useState<ReportStrategy>("auto");
  const [reviewBeforeSending, setReviewBeforeSending] = useState(false);
  const [from, setFrom] = useState<string>("");
  // 同一时间只生成一份汇报：上一份还在跑的时候只能先「只定格」
  const reporting = useAtomValue(reportTaskAtom)?.state === "running";

  // 这块白板上的卡片跟着修改现算：画布那边每重新比一次，这里跟着换
  const cardsNow = () => {
    const live = sinceLastLive(project);
    return {
      at: live?.computedAt,
      boardMap: live?.board,
      cards: live ? cardItems(root, board, live.diff, live.items, marks) : [],
      removed: live?.diff.removed.length ?? 0,
    };
  };
  const [listed, setListed] = useState(cardsNow);
  useEffect(() => {
    setListed(cardsNow());
    const timer = setInterval(() => {
      setListed((previous) => (sinceLastLive(project)?.computedAt === previous.at ? previous : cardsNow()));
    }, 400);
    return () => clearInterval(timer);
    // cardsNow 每次渲染都是新的函数，不能放进依赖里；它用到的就是下面这几样
  }, [project, root, board, marks]);
  const { cards, removed, boardMap } = listed;
  const compareFrom = state.snapshots?.find((snapshot) => snapshot.name === from);
  // 整理着的时候在「任务」页签里又记了一条、勾了一条：「你记的」那一组跟着变
  useEffect(() => {
    const changed = () => void refreshReviewRecords().catch(stageReviewFailed);
    window.addEventListener(NODE_RECORD_CHANGED_EVENT, changed);
    return () => window.removeEventListener(NODE_RECORD_CHANGED_EVENT, changed);
  }, []);

  const run = (kind: NonNullable<typeof busy>, task: () => Promise<unknown>) => {
    setBusy(kind);
    task()
      .catch(stageReviewFailed)
      .finally(() => setBusy(undefined));
  };

  const remember = (change: Pick<ReportOptions, "engine"> | { preferences: string }) => {
    const next = { ...options, ...change };
    if (!options.temporary) {
      try {
        if ("engine" in change) localStorage.setItem(reportSettings.engine, change.engine);
        else localStorage.setItem(reportSettings.preferences, change.preferences);
      } catch {
        next.temporary = true;
      }
    }
    setOptions(next);
  };

  const chooseReference = async () => {
    try {
      const selected = await chooseFile({
        title: t("stageReview.reference"),
        multiple: false,
        directory: false,
        filters: [{ name: "PowerPoint", extensions: ["pptx"] }],
      });
      if (selected === null) return;
      if (!/\.pptx$/i.test(selected)) {
        toast.error(t("stageReview.referenceError"));
        return;
      }
      setReference(selected);
    } catch {
      toast.error(t("stageReview.referenceError"));
    }
  };

  const toggle = (id: string, keep: boolean) => {
    const next = new Set(dropped);
    if (keep) next.delete(id);
    else next.add(id);
    setReviewDropped(next);
  };
  // 照画布上选中的卡片来：只认列在这里的（这段时间新加的、改过的、标记过的）
  const bySelection = (change: typeof onlySelected) => () => {
    const selected = new Set(project.stageManager.getSelectedEntities().map((entity) => entity.uuid));
    if (!cards.some((card) => selected.has(card.id))) {
      toast.info(t("stageReview.selectFirst"));
      return;
    }
    setReviewDropped(change(cards, selected, dropped));
  };

  const total = cards.length + records.length + others.length;
  const picked = [...cards, ...records, ...others].filter((item) => !dropped.has(item.id)).length;
  const since = !base
    ? t("stageReview.sinceNothing")
    : isNode(base)
      ? t("stageReview.sinceNode", {
          title: base.manifest.node?.title ?? `${shortTime(base.name)} ${t("stageSummary.title")}`,
          interpolation: { escapeValue: false },
        })
      : t("stageReview.sinceFirst", { time: shortTime(base.name) });

  const locate = (target: string | readonly string[]) => {
    setReviewFocus(project, typeof target === "string" ? [target] : target);
    void focusCard(project, target, 1);
    project.loop();
  };
  const row = (item: ReviewItem) => (
    <li key={item.id} className="flex items-start gap-2 py-1">
      <Checkbox
        className="mt-0.5 size-3.5 rounded-[3px] [&_svg]:size-3"
        checked={!dropped.has(item.id)}
        aria-label={item.title}
        onCheckedChange={(checked) => toggle(item.id, checked === true)}
      />
      <button
        type="button"
        className={cn(
          "min-w-0 flex-1 cursor-pointer text-left hover:underline",
          dropped.has(item.id) && "text-muted-foreground line-through",
        )}
        title={item.text || item.title}
        onClick={() => (item.kind === "card" ? locate(item.id) : item.link && void followReportLink(item.link))}
      >
        <span className="line-clamp-2 break-words">
          {item.mark && (
            <span className="bg-accent text-foreground mr-1 rounded-[4px] px-1 text-[10px] font-medium">
              {t(`activityLog.mark.${item.mark}`)}
            </span>
          )}
          {item.title || item.text || t("stageReview.untitled")}
        </span>
        {item.kind !== "card" && (
          <span className="text-muted-foreground block text-[11px]">
            {item.kind === "record"
              ? item.record!.kind === "note"
                ? t("nodeRecord.kind.note")
                : `${t("nodeRecord.kind.task")} · ${t(`nodeRecord.state.${item.record!.done ? "finished" : "open"}`)}`
              : item.kind === "note"
                ? t("stageReview.noteSaved")
                : t(`stageReview.${item.kind}Counts`, item.counts)}
          </span>
        )}
      </button>
      {item.change && (
        <span
          className={cn(
            "mt-0.5 shrink-0 text-[10px] font-medium",
            item.change === "added" ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400",
          )}
        >
          {t(`stageReview.${item.change}`)}
        </span>
      )}
    </li>
  );
  const small = "h-6 rounded-[6px] px-2 text-[11px]";

  return (
    <div
      className="bg-background border-border/70 text-foreground absolute top-13 bottom-15 z-20 flex w-[22rem] max-w-[calc(100%-24px)] flex-col overflow-y-auto rounded-2xl border text-[12px] shadow-lg select-none"
      style={{ right }}
      data-pg-view-inset="right"
    >
      <div className="border-border/60 flex shrink-0 items-start gap-2 border-b p-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold">{t("stageReview.title")}</div>
          <select
            className="text-muted-foreground bg-background mt-1 max-w-full cursor-pointer text-[11px]"
            aria-label={t("stageReview.compare")}
            value={from}
            disabled={!!busy}
            onChange={(event) => {
              const name = event.target.value;
              run("type", async () => {
                await enterStageReview(
                  project,
                  state.type,
                  state.note,
                  state.snapshots?.find((snapshot) => snapshot.name === name),
                );
                setFrom(name);
                setEnding(false);
              });
            }}
          >
            <option value="">{from ? t("stageReview.defaultBase") : since}</option>
            {state.snapshots?.map((snapshot) => (
              <option key={snapshot.name} value={snapshot.name}>
                {snapshot.manifest.node?.title ?? snapshot.manifest.review?.title ?? t("stageReview.snapshot")} ·{" "}
                {shortTime(snapshot.name)}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          aria-label={t("stageReview.leave")}
          title={t("stageReview.leave")}
          className="text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer rounded-[6px] p-1 [&_svg]:size-3.5"
          onClick={leaveStageReview}
          disabled={!!busy}
        >
          <X />
        </button>
      </div>

      <div className="min-h-28 flex-1 overflow-y-auto px-3 py-2">
        {total === 0 && <div className="text-muted-foreground py-2">{t("stageReview.empty")}</div>}
        {cards.length > 0 && (
          <>
            <div className="flex items-center gap-1 pt-1">
              <span className="text-muted-foreground flex-1 text-[11px] font-medium">{t("stageReview.thisBoard")}</span>
              <Button size="sm" variant="ghost" className={small} onClick={bySelection(onlySelected)}>
                {t("stageReview.onlySelected")}
              </Button>
              <Button size="sm" variant="ghost" className={small} onClick={bySelection(dropSelected)}>
                {t("stageReview.dropSelected")}
              </Button>
            </div>
          </>
        )}
        <ReviewGroups
          board={boardMap}
          cards={cards}
          records={records}
          dropped={dropped}
          row={row}
          locateCard={locate}
        />
        {removed > 0 && (
          <div className="text-muted-foreground py-1 text-[11px]">{t("stageReview.removed", { count: removed })}</div>
        )}
        {records.length > 0 && (
          <details>
            <summary className="text-muted-foreground cursor-pointer py-2 text-[11px] font-medium">
              {t("stageReview.records")} · {records.length}
            </summary>
            <ul>{records.map(row)}</ul>
          </details>
        )}
        {others.length > 0 && (
          <details>
            <summary className="text-muted-foreground cursor-pointer py-2 text-[11px] font-medium">
              {t("stageReview.elsewhere")} · {others.length}
            </summary>
            <ul>{others.map(row)}</ul>
          </details>
        )}
      </div>

      <div className="border-border/60 flex max-h-[66%] shrink-0 flex-col gap-2 overflow-y-auto overscroll-contain border-t px-3 pt-2 pb-2.5 [&>*]:shrink-0">
        <Textarea
          className="max-h-28 min-h-12 rounded-[6px] px-2 py-1.5 text-[12px] select-text md:text-[12px]"
          placeholder={t("stageReview.notePlaceholder")}
          aria-label={t("stageReview.notePlaceholder")}
          value={state.note}
          onChange={(event) => setReviewNote(event.target.value)}
        />
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-muted-foreground mr-1 text-[11px]">{t("stageReview.type")}</span>
          {NODE_TYPES.map((type: NodeType) => (
            <Button
              key={type}
              size="sm"
              variant={type === state.type ? "secondary" : "ghost"}
              className={small}
              disabled={!!busy}
              // 换一种类型，和谁比可能不一样（今天有没有定格过这一种）：重新进一次，敲好的话带着
              onClick={() =>
                type !== state.type && run("type", () => enterStageReview(project, type, state.note, compareFrom))
              }
            >
              {t(`stageNode.types.${type}`)}
            </Button>
          ))}
          <span className="text-muted-foreground ml-auto text-[11px] tabular-nums">
            {t("stageReview.picked", { picked, total })}
          </span>
        </div>
        <Suspense fallback={<div className="h-7" />}>
          <ReportModelPicker disabled={!!busy} />
        </Suspense>
        <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-1 text-[11px]">
          <div role="group" aria-label={t("stageReview.engine")} className="bg-muted flex rounded-lg p-0.5">
            {(["master", "quick"] as const).map((mode) => (
              <Button
                key={mode}
                type="button"
                size="sm"
                variant="ghost"
                aria-pressed={engine === mode}
                className={cn(small, engine === mode && "bg-background text-foreground hover:bg-background shadow-xs")}
                disabled={!!busy}
                onClick={() => remember({ engine: mode })}
              >
                {t(mode === "master" ? "stageReview.master" : "stageReview.quick")}
              </Button>
            ))}
          </div>
          <Button variant="ghost" className={small} disabled={!!busy} onClick={() => setEnding(!ending)}>
            {t(ending ? "stageReview.cancel" : "stageReview.finish")}
          </Button>
        </div>
        {!ending && (
          <div className="text-muted-foreground space-y-1.5 text-xs leading-relaxed">
            {options.temporary && <p role="status">{t("stageReview.rememberFailed")}</p>}
            <Suspense fallback={<div className="h-8" />}>
              <ReportAssetPicker
                state={state}
                cards={cards}
                selection={selection}
                onChange={setSelection}
                master={engine === "master"}
                disabled={!!busy || reporting}
              />
              {engine === "master" && (
                <div className="text-foreground">
                  <ReportSourcesPicker value={extras} onChange={setExtras} />
                </div>
              )}
            </Suspense>
            {engine === "master" ? (
              <>
                <div className="text-foreground flex items-center gap-2">
                  <label className="text-muted-foreground shrink-0" htmlFor="report-layout">
                    {t("stageReview.layout")}
                  </label>
                  <select
                    id="report-layout"
                    className="bg-muted/60 min-w-0 flex-1 cursor-pointer rounded-lg px-2 py-1.5 text-[13px]"
                    value={reference ? "native" : (layout ?? "auto")}
                    disabled={!!busy}
                    onChange={(e) => {
                      const value = e.target.value;
                      if (value === "native") return run("reference", chooseReference);
                      setReference(undefined);
                      setLayout(value === "auto" ? undefined : (value as MasterLayout));
                    }}
                  >
                    {(["auto", "native", "presentation_core", "editorial_bleed", "free"] as const).map((id) => (
                      <option key={id} value={id}>
                        {t("stageReview.layouts." + id)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="text-foreground flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 min-w-0 flex-1 justify-start gap-2 rounded-lg text-[13px]"
                    disabled={!!busy}
                    title={reference ?? t("stageReview.reference")}
                    onClick={() => run("reference", chooseReference)}
                  >
                    <Paperclip aria-hidden className="size-3" />
                    <span className="truncate">
                      {reference ? reference.split(/[\\/]/).pop() : t("stageReview.reference")}
                    </span>
                  </Button>
                  {reference && (
                    <Button
                      type="button"
                      size="icon"
                      className="size-6"
                      variant="ghost"
                      title={t("stageReview.clearReference")}
                      aria-label={t("stageReview.clearReference")}
                      disabled={!!busy}
                      onClick={() => setReference(undefined)}
                    >
                      <X className="size-3.5" />
                    </Button>
                  )}
                </div>
                {previous && !reference && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 w-full justify-start gap-2 px-2 text-xs"
                    title={previous}
                    disabled={!!busy}
                    onClick={() =>
                      run("reference", async () => {
                        const { outputDependencies } = await import("./ResearchReport");
                        if (!previous || !(await (await outputDependencies(root)).exists(previous))) {
                          setPrevious(undefined);
                          toast.error(t("stageReview.referenceError"));
                          return;
                        }
                        setReference(previous);
                      })
                    }
                  >
                    {t("reportAssets.previous")}
                    <span className="truncate">{previous.split("/").slice(-2).join("/")}</span>
                  </Button>
                )}
                <Suspense fallback={null}>
                  <ReportStylePicker root={root} value={style} onChange={setStyle} />
                </Suspense>
                <details>
                  <summary className="text-foreground cursor-pointer py-0.5 font-medium">
                    {t("stageReview.preferences")}
                  </summary>
                  <Textarea
                    aria-label={t("stageReview.preferences")}
                    className="text-foreground mt-1 max-h-52 min-h-32 resize-y rounded-md px-2 py-1.5 text-sm select-text md:text-sm"
                    value={preferences}
                    disabled={!!busy}
                    onChange={(event) => remember({ preferences: event.target.value })}
                  />
                </details>
                <details>
                  <summary className="cursor-pointer">{t("stageReview.masterAbout")}</summary>
                  <p>{t("stageReview.masterHint")}</p>
                </details>
              </>
            ) : (
              <>
                <select
                  className="bg-muted/60 text-foreground max-w-full cursor-pointer rounded-md px-1.5 py-1"
                  aria-label={t("stageReview.strategy")}
                  disabled={!!busy}
                  value={strategy}
                  onChange={(event) => setStrategy(event.target.value as ReportStrategy)}
                >
                  {(["auto", "guided", "creative", "template"] as const).map((key) => (
                    <option key={key} value={key}>
                      {t(`stageReview.strategies.${key}`)}
                    </option>
                  ))}
                </select>
                <p>{t(`stageReview.strategyHints.${strategy}`)}</p>
              </>
            )}
            <label className="text-foreground flex cursor-pointer items-center gap-1.5">
              <Checkbox
                className="size-3.5 rounded-[3px]"
                checked={reviewBeforeSending}
                disabled={!!busy || reporting}
                onCheckedChange={(value) => setReviewBeforeSending(value === true)}
              />
              {t("stageReview.reviewBeforeSending")}
            </label>
            <p>{t("stageReview.materialScope")}</p>
          </div>
        )}
        {ending ? (
          <div className="bg-muted flex flex-col gap-2 rounded-lg p-2">
            <span>{t("stageReview.finishHint")}</span>
            <Button
              size="sm"
              disabled={!!busy}
              onClick={() =>
                run("freeze", async () => {
                  const snapshot = await freezeStageReview(cards, true);
                  const title = snapshot?.manifest.node?.title;
                  if (title) toast.success(t("stageReview.frozen", { title, interpolation: { escapeValue: false } }));
                })
              }
            >
              {t("stageReview.confirmFinish")}
            </Button>
          </div>
        ) : (
          <div className="bg-background sticky bottom-0 flex flex-wrap gap-2 pt-1">
            <Button
              size="sm"
              variant="outline"
              className="h-7 flex-1 rounded-[6px] text-[12px]"
              disabled={!!busy}
              title={t("stageReview.freezeHint")}
              onClick={() =>
                run("freeze", async () => {
                  const snapshot = await freezeStageReview(cards, false);
                  if (snapshot) toast.success(t("stageReview.savedDraft"));
                })
              }
            >
              {busy === "freeze" && <LoaderCircle className="animate-spin" />}
              {t("stageReview.freeze")}
            </Button>
            <Button
              size="sm"
              className="bg-foreground text-background hover:bg-foreground/90 h-7 flex-1 rounded-[6px] text-[12px]"
              disabled={!!busy || reporting}
              title={
                reporting
                  ? t("report.errors.busy")
                  : t(engine === "master" ? "stageReview.masterHint" : "stageReview.summarizeHint")
              }
              onClick={() =>
                run("summarize", () => {
                  const master =
                    engine === "master"
                      ? {
                          preferences,
                          reference,
                          ...(!reference && layout && { layout }),
                          ...(style && { style }),
                          ...(extras.length && { extras }),
                        }
                      : undefined;
                  if (selection.size) return freezeAndReport(cards, strategy, reviewBeforeSending, master, selection);
                  return master
                    ? freezeAndReport(cards, strategy, reviewBeforeSending, master)
                    : freezeAndReport(cards, strategy, reviewBeforeSending);
                })
              }
            >
              {busy === "summarize" && <LoaderCircle className="animate-spin" />}
              {t(
                busy === "summarize"
                  ? "stageReview.preparing"
                  : reviewBeforeSending
                    ? "stageReview.prepare"
                    : "stageReview.summarize",
              )}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
