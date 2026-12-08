import { Settings } from "@/core/service/Settings";
import type { InspirationCardNode } from "@/core/stage/stageObject/entity/InspirationCardNode";
import type { ComponentTab } from "@/core/Tab";
import { TabWorkspace } from "@/core/TabWorkspace";
import { store, tabsAtom } from "@/state";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import i18next from "i18next";
import { Lightbulb } from "lucide-react";
import { useMemo } from "react";
import { INSPIRATION_KINDS, type InspirationKind } from "./Inspiration";
import {
  InspirationDetail,
  KIND_ICONS,
  KIND_TEXT,
  TagChip,
  useInspirations,
  useInspirationText,
  useProjectRoot,
} from "./InspirationCard";
import { loadedLibraryTags } from "./Library";

/*
 * 点白板上的灵感卡片打开的小窗：灵感库里还有这张卡，就是灵感库右边那个详情（在这里改，白板上的卡片跟着变）；
 * 灵感库里没有了，就显示卡片上抄的那份。
 * 这个文件只在点了卡片时才加载。
 */

type CardCopy = Pick<InspirationCardNode, "inspirationId" | "kind" | "text" | "source" | "tags" | "notes">;

const WIDTH = 360;

function CardWindow({ card, onClose }: { card: CardCopy; onClose: () => void }) {
  const root = useProjectRoot();
  const { items, error } = useInspirations(root);
  const knownTags = useMemo(
    () => [
      ...new Set([...(items ?? []).flatMap((item) => item.tags), ...loadedLibraryTags(Settings.literatureLibraryPath)]),
    ],
    [items],
  );
  const item = items?.find((own) => own.id === card.inspirationId);
  if (item) return <InspirationDetail item={item} root={root} knownTags={knownTags} onClose={onClose} />;
  // 还在读灵感库
  if (items === null && !error) return null;
  return <CardCopyView card={card} problem={error} />;
}

function CardCopyView({ card, problem }: { card: CardCopy; problem: string }) {
  const t = useInspirationText();
  const kind: InspirationKind = INSPIRATION_KINDS.includes(card.kind as InspirationKind)
    ? (card.kind as InspirationKind)
    : "idea";
  const Icon = KIND_ICONS[kind];
  return (
    <div className="bg-background flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-3 text-[13px]">
      <p className="text-muted-foreground bg-muted/50 rounded-[6px] px-2.5 py-2 text-[12px]">
        {problem || t("board.missing")}
      </p>
      <span className="flex items-center gap-1.5 text-[12px]">
        <Icon className={`size-3.5 ${KIND_TEXT[kind]}`} />
        {t(`kinds.${kind}`)}
      </span>
      <p className="leading-[1.55] break-words whitespace-pre-wrap">{card.text || t("board.untitled")}</p>
      {card.source && <p className="text-muted-foreground text-[12px]">{card.source}</p>}
      {card.tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {card.tags.map((tag) => (
            <TagChip key={tag} tag={tag} />
          ))}
        </div>
      )}
      {card.notes && (
        <section className="flex flex-col gap-1">
          <h3 className="text-muted-foreground text-[11.5px] font-medium">{t("board.notes")}</h3>
          <p className="text-foreground/80 text-[12.5px] break-words whitespace-pre-wrap">{card.notes}</p>
        </section>
      )}
    </div>
  );
}

const windowTabs = new Set<string>();

/** 打开（已经开着就换成这张卡）。只有一个这样的小窗，点另一张卡就换内容 */
export function openInspirationCardWindow(card: InspirationCardNode): void {
  // 抄一份：撤销、重做会换掉卡片实例
  const copy: CardCopy = {
    inspirationId: card.inspirationId,
    kind: card.kind,
    text: card.text,
    source: card.source,
    tags: [...card.tags],
    notes: card.notes,
  };
  const children = (tab: ComponentTab) => (
    <CardWindow
      key={`${card.uuid}-${card.inspirationId}`}
      card={copy}
      onClose={() => void TabWorkspace.close(tab.id)}
    />
  );
  const existing = store.get(tabsAtom).find((tab) => !tab.closing && windowTabs.has(tab.id));
  if (existing) {
    TabWorkspace.update(existing.id, { children });
    TabWorkspace.focus(existing.id);
    return;
  }
  const height = Math.min(680, window.innerHeight - 96);
  const tab = TabWorkspace.create({
    title: i18next.t("inspiration.board.detailTitle", { ns: "research" }),
    icon: Lightbulb,
    children,
    rect: new Rectangle(new Vector(Math.max(8, window.innerWidth - WIDTH - 16), 72), new Vector(WIDTH, height)),
  });
  windowTabs.add(tab.id);
}
