import { cn } from "@/utils/cn";
import {
  Check,
  ChevronDown,
  CircleCheck,
  CircleHelp,
  Lightbulb,
  ListTodo,
  Minus,
  NotebookPen,
  PanelsTopLeft,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type {
  ResearchSidecar,
  ResearchSidecarCard,
  ResearchSidecarEdge,
  ResearchSidecarSection,
} from "./AiSidecarBuilder";
import { followReportLink } from "./ReportLinks";
import { setReviewDropped, type ReviewItem } from "./StageReview";

interface ReviewGroup {
  section?: ResearchSidecarSection;
  items: ReviewItem[];
  nodes: ResearchSidecarCard[];
  edges: ResearchSidecarEdge[];
}

// 分组本身也可能是新增或改名的素材。它和直接属于它的卡片放在一起，每条素材只出现一次。
function groupBySection(board: ResearchSidecar | undefined, cards: readonly ReviewItem[]) {
  const sections = new Map(board?.sections.map((section) => [section.id, section]));
  const parents = new Map(board?.cards.map((card) => [card.id, card.sectionId]));
  const groups = new Map<string | undefined, ReviewGroup>();
  for (const item of cards) {
    const section = sections.get(item.id) ?? sections.get(parents.get(item.id) ?? "");
    const key = section?.id;
    let group = groups.get(key);
    if (!group) {
      group = { section, items: [], nodes: [], edges: [] };
      groups.set(key, group);
    }
    group.items.push(item);
  }
  // 未变的卡片只在缩略图里作为定位参照，不参与勾选和计数。
  for (const node of board?.cards ?? []) groups.get(sections.get(node.sectionId ?? "")?.id)?.nodes.push(node);
  for (const edge of board?.edges ?? []) {
    if (parents.has(edge.from) && parents.get(edge.from) === parents.get(edge.to)) {
      groups.get(sections.get(parents.get(edge.from) ?? "")?.id)?.edges.push(edge);
    }
  }
  return [...groups.values()];
}

// 用固定画幅投影白板世界坐标，保持纵横比；连线用真实的两端，不读取原图或附件。
function Thumbnail({ group, dropped }: { group: ReviewGroup; dropped: ReadonlySet<string> }) {
  const nodes = group.nodes;
  if (!nodes.length) return <PanelsTopLeft className="text-muted-foreground size-5" />;
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const {
    rect: { x, y, w, h },
  } of nodes) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  const scale = Math.min(86 / Math.max(1, right - left), 52 / Math.max(1, bottom - top));
  const selected = new Set(group.items.filter((item) => !dropped.has(item.id)).map((item) => item.id));
  const boxes = new Map(
    nodes.map(({ id, rect: { x, y, w, h } }) => [
      id,
      {
        x: 48 + (x + w / 2 - (right + left) / 2) * scale,
        y: 31 + (y + h / 2 - (bottom + top) / 2) * scale,
        w: Math.max(3, w * scale),
        h: Math.max(2, h * scale),
      },
    ]),
  );
  return (
    <svg viewBox="0 0 96 62" aria-hidden="true" className="size-full">
      <g stroke="currentColor" strokeOpacity="0.3" strokeWidth="0.9">
        {group.edges.map(({ id, from, to }) => {
          const a = boxes.get(from),
            b = boxes.get(to);
          if (!a || !b) return null;
          return <line key={id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
        })}
      </g>
      {[...boxes].map(([id, { x, y, w, h }]) => (
        <rect
          key={id}
          x={x - w / 2}
          y={y - h / 2}
          width={w}
          height={h}
          rx={Math.min(2, h / 3)}
          className={
            selected.has(id) ? "fill-foreground/55 stroke-foreground/60" : "fill-background stroke-foreground/30"
          }
          strokeWidth="0.8"
        />
      ))}
    </svg>
  );
}

function setIncluded(items: readonly ReviewItem[], dropped: ReadonlySet<string>, include: boolean) {
  const next = new Set(dropped);
  for (const { id } of items) {
    if (include) next.delete(id);
    else next.add(id);
  }
  setReviewDropped(next);
}

type Props = {
  board?: ResearchSidecar;
  cards: readonly ReviewItem[];
  records: readonly ReviewItem[];
  dropped: ReadonlySet<string>;
  locateCard: (target: string | readonly string[]) => void;
  row: (item: ReviewItem) => ReactNode;
};

function GroupRow({
  group,
  dropped,
  locateCard,
  row,
  showCaption,
}: Pick<Props, "dropped" | "locateCard" | "row"> & { group: ReviewGroup; showCaption: boolean }) {
  const { t } = useTranslation("research");
  const [expanded, setExpanded] = useState(false);
  const { section, items } = group;
  const included = items.filter((item) => !dropped.has(item.id));
  const checked = included.length === items.length;
  const title = section ? section.title || t("stageReview.untitled") : t("stageReview.reviewGroups.ungrouped");
  const caption = included.find((item) => item.id !== section?.id && item.title);
  const locateLabel = t("stageReview.reviewGroups.locate", { title, interpolation: { escapeValue: false } });
  const detailsLabel = t("stageReview.reviewGroups.details", { title, interpolation: { escapeValue: false } });
  return (
    <div className="bg-background overflow-hidden rounded-xl border">
      {/* 整行由定位按钮铺满，悬停底色始终在内容下方。右侧两个操作独立命中。 */}
      <div className="relative flex items-center">
        <button
          type="button"
          className={cn(
            "hover:bg-muted focus-visible:bg-muted flex w-full min-w-0 cursor-pointer items-center gap-2 py-2 pr-[68px] pl-2 text-left",
            !included.length && "opacity-55",
          )}
          onClick={() => locateCard(section?.id ?? items.map(({ id }) => id))}
          aria-label={locateLabel}
          title={locateLabel}
        >
          <span className="bg-foreground/[0.035] flex h-[52px] w-20 shrink-0 items-center justify-center rounded-md">
            <Thumbnail group={group} dropped={dropped} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="line-clamp-2 text-[12.5px] font-medium break-words">{title}</span>
            {showCaption && caption && (
              <span className="text-muted-foreground line-clamp-2 text-[11px] break-words">{caption.title}</span>
            )}
            <span className="text-muted-foreground text-[11px] tabular-nums">
              {t("stageReview.reviewGroups.count", { picked: included.length, total: items.length })}
            </span>
          </span>
        </button>
        <button
          type="button"
          role="checkbox"
          aria-checked={checked || (included.length ? "mixed" : false)}
          aria-label={t("stageReview.reviewGroups.include", { title, interpolation: { escapeValue: false } })}
          onClick={() => setIncluded(items, dropped, !checked)}
          className="absolute right-9 flex size-7 cursor-pointer items-center justify-center rounded-md"
        >
          <span
            className={cn(
              "flex size-4 items-center justify-center rounded-[5px] border",
              included.length ? "bg-foreground text-background border-foreground" : "border-foreground/30",
            )}
          >
            {checked ? (
              <Check className="size-3" strokeWidth={2.5} />
            ) : (
              included.length > 0 && <Minus className="size-3" />
            )}
          </span>
        </button>
        <button
          type="button"
          aria-label={detailsLabel}
          title={detailsLabel}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="text-muted-foreground hover:bg-muted hover:text-foreground absolute right-2 flex size-7 cursor-pointer items-center justify-center rounded-md"
        >
          <ChevronDown className={cn("size-4 transition-transform", expanded && "rotate-180")} />
        </button>
      </div>
      {expanded && <ul className="mx-2 border-t px-1 py-1.5">{items.map(row)}</ul>}
    </div>
  );
}

// 只摘取已勾选的原文。优先保留三种显式标记，不把未标记的内容猜成研究结论。
function highlights(cards: readonly ReviewItem[], records: readonly ReviewItem[], dropped: ReadonlySet<string>) {
  const kept = [...cards, ...records].filter((item) => !dropped.has(item.id) && (item.title || item.text));
  const choices = [
    {
      key: "activityLog.mark.progress",
      Icon: CircleCheck,
      item: kept.find((item) => item.mark === "progress") ?? kept.find((item) => item.record?.done),
    },
    { key: "activityLog.mark.problem", Icon: CircleHelp, item: kept.find((item) => item.mark === "problem") },
    { key: "activityLog.mark.idea", Icon: Lightbulb, item: kept.find((item) => item.mark === "idea") },
    {
      key: "nodeRecord.kind.task",
      Icon: ListTodo,
      item: kept.find((item) => item.record?.kind === "task" && !item.record.done),
    },
    {
      key: "nodeRecord.kind.note",
      Icon: NotebookPen,
      item: kept.find((item) => item.record?.kind === "note" && !item.record.done),
    },
    {
      key: "stageReview.reviewGroups.changed",
      Icon: PanelsTopLeft,
      item: kept.find((item) => item.change && !item.mark),
    },
  ];
  return choices.filter((choice) => choice.item).slice(0, 3);
}

export function ReviewGroups({ board, cards, records, dropped, row, locateCard }: Props) {
  const { t } = useTranslation("research");
  const [brief, setBrief] = useState(true);
  const groups = useMemo(() => groupBySection(board, cards), [board, cards]);
  const points = highlights(cards, records, dropped);
  const all = cards.every((item) => !dropped.has(item.id));
  return (
    <>
      {points.length > 0 && (
        <div className="bg-foreground/[0.035] mt-1 rounded-xl px-2.5 py-1.5">
          <button
            type="button"
            aria-expanded={brief}
            className="flex w-full cursor-pointer items-center justify-between py-1 text-xs font-semibold"
            onClick={() => setBrief(!brief)}
          >
            {t("stageReview.reviewGroups.highlights")}
            <ChevronDown className={cn("text-muted-foreground size-3.5 transition-transform", brief && "rotate-180")} />
          </button>
          {brief &&
            points.map(
              ({ key, Icon, item }) =>
                item && (
                  <button
                    key={key}
                    type="button"
                    disabled={item.kind !== "card" && !item.link}
                    onClick={() =>
                      item.kind === "card" ? locateCard(item.id) : item.link && void followReportLink(item.link)
                    }
                    title={item.text || item.title}
                    className="flex w-full cursor-pointer items-start gap-2 py-1 text-left leading-5 hover:underline disabled:cursor-default"
                  >
                    <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-[11px]">
                      <Icon className="size-3.5" />
                      {t(key)}
                    </span>
                    <span className="line-clamp-2 break-words">{item.title || item.text}</span>
                  </button>
                ),
            )}
        </div>
      )}
      {groups.length > 0 && (
        <>
          <div className="text-muted-foreground flex items-center justify-between py-2 text-[11px]">
            <span className="font-medium">
              {t("stageReview.reviewGroups.title")} · {groups.length}
            </span>
            <button
              type="button"
              className="hover:text-foreground cursor-pointer"
              onClick={() => setIncluded(cards, dropped, !all)}
            >
              {t(all ? "stageReview.reviewGroups.clear" : "stageReview.reviewGroups.all")}
            </button>
          </div>
          <div className="flex flex-col gap-2">
            {groups.map((group) => (
              <GroupRow
                key={group.section?.id ?? ""}
                group={group}
                dropped={dropped}
                locateCard={locateCard}
                row={row}
                showCaption={!brief || points.length === 0}
              />
            ))}
          </div>
        </>
      )}
    </>
  );
}
