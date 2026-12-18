import { Button } from "@/components/ui/button";
import { cn } from "@/utils/cn";
import { AlignCenter, AlignLeft, AlignRight, Bold, MousePointer2 } from "lucide-react";
import { useRef, useState, type PointerEvent } from "react";
import SlideFormula from "./SlideFormula";
import { documentText } from "./DocumentTab";
import type { DeckSlide, SlideDeck } from "./SlideDeck";
import { boxText, canEditShape, changeBoxText, type EditableShape } from "./SlideEditor";

const t = (key: string) => documentText("slides." + key);
type ChangeShape = (shape: EditableShape, key?: string) => void;

export function placeShape(
  deck: SlideDeck,
  shape: EditableShape,
  patch: Partial<Record<"x" | "y" | "w" | "h", number>>,
): EditableShape {
  const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));
  let w = clamp(patch.w ?? shape.w, 4, deck.width);
  let h = clamp(patch.h ?? shape.h, 4, deck.height);
  if (shape.kind === "picture" && shape.w > 0 && shape.h > 0) {
    const factor = Math.min(
      deck.height / shape.h,
      deck.width / shape.w,
      patch.h !== undefined ? h / shape.h : w / shape.w,
    );
    w = shape.w * factor;
    h = shape.h * factor;
  }
  return {
    ...shape,
    w,
    h,
    x: clamp(patch.x ?? shape.x, 0, deck.width - w),
    y: clamp(patch.y ?? shape.y, 0, deck.height - h),
  };
}

function snapAxis(start: number, size: number, limit: number, threshold: number, targets: number[]) {
  let value = start,
    guide: number | undefined;
  for (const target of targets) {
    for (const offset of [0, size / 2, size]) {
      const next = target - offset;
      const d = Math.abs(next - start);
      if (next >= 0 && next + size <= limit && d < threshold) {
        threshold = d;
        value = next;
        guide = target;
      }
    }
  }
  return { value, guide };
}

export function SlideHandles({
  deck,
  slide,
  scale,
  index,
  select,
  change,
  end,
}: {
  deck: SlideDeck;
  slide: DeckSlide;
  scale: number;
  index: number;
  select: (index: number) => void;
  change: (index: number, shape: EditableShape, key: string) => void;
  end: () => void;
}) {
  const drag = useRef<{ start: EditableShape; pointer: number; x: number; y: number; resize: boolean }>(null);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const stop = () => {
    drag.current = null;
    setGuides({});
    end();
  };
  return (
    <div className="absolute inset-0 select-none" onPointerDown={() => select(-1)}>
      {guides.x !== undefined && (
        <span
          className="pointer-events-none absolute inset-y-0 z-20 border-l border-dashed border-rose-400"
          style={{ left: guides.x * scale }}
        />
      )}
      {guides.y !== undefined && (
        <span
          className="pointer-events-none absolute inset-x-0 z-20 border-t border-dashed border-rose-400"
          style={{ top: guides.y * scale }}
        />
      )}
      {slide.shapes.map((shape, i) => {
        if (!canEditShape(shape)) return null;
        const selected = i === index;
        return (
          <button
            key={shape.editId}
            type="button"
            aria-label={shape.kind === "box" && shape.text ? boxText(shape.text) : t("picture")}
            data-edit-shape={i}
            aria-pressed={selected}
            className={cn(
              "absolute cursor-move touch-none border border-transparent hover:border-sky-600/60",
              selected && "z-10 border-sky-600 ring-1 ring-white",
            )}
            style={{ left: shape.x * scale, top: shape.y * scale, width: shape.w * scale, height: shape.h * scale }}
            onClick={() => select(i)}
            onPointerDown={(event) => {
              event.stopPropagation();
              if (event.button !== 0) return;
              event.currentTarget.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
              select(i);
              drag.current = {
                start: shape,
                pointer: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                resize: event.target !== event.currentTarget,
              };
            }}
            onPointerMove={(event: PointerEvent<HTMLButtonElement>) => {
              const d = drag.current;
              if (!d || d.pointer !== event.pointerId) return;
              const dx = (event.clientX - d.x) / scale,
                dy = (event.clientY - d.y) / scale;
              if (!dx && !dy && shape === d.start) return;
              const s = d.start;
              if (d.resize) {
                const patch =
                  shape.kind === "picture"
                    ? Math.abs(dx) > Math.abs(dy)
                      ? { w: s.w + dx }
                      : { h: s.h + dy }
                    : { w: s.w + dx, h: s.h + dy };
                change(i, placeShape(deck, s, patch), "drag");
              } else {
                const others = slide.shapes.filter(canEditShape).filter((item) => item.editId !== s.editId);
                const threshold = event.altKey ? 0 : 4 / scale;
                const x = snapAxis(s.x + dx, s.w, deck.width, threshold, [
                  deck.width / 2,
                  ...others.flatMap((item) => [item.x, item.x + item.w / 2, item.x + item.w]),
                ]);
                const y = snapAxis(s.y + dy, s.h, deck.height, threshold, [
                  deck.height / 2,
                  ...others.flatMap((item) => [item.y, item.y + item.h / 2, item.y + item.h]),
                ]);
                setGuides({ x: x.guide, y: y.guide });
                change(i, placeShape(deck, s, { x: x.value, y: y.value }), "drag");
              }
            }}
            onLostPointerCapture={stop}
            onPointerUp={stop}
            onPointerCancel={stop}
          >
            {selected && (
              <span className="absolute -right-1 -bottom-1 size-2.5 cursor-nwse-resize rounded-sm border border-white bg-sky-600" />
            )}
          </button>
        );
      })}
    </div>
  );
}

function NumericField({
  value,
  change,
  label,
  end,
  min = 0,
  max = 100000,
}: {
  value: number;
  change: (value: number) => void;
  label: string;
  end: () => void;
  min?: number;
  max?: number;
}) {
  return (
    <label className="bg-muted/60 flex min-w-0 items-center gap-1 rounded-md px-2 py-1.5">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        className="w-full min-w-0 text-right tabular-nums"
        value={Math.round(value * 10) / 10}
        onChange={(e) => {
          if (Number.isFinite(e.target.valueAsNumber)) change(Math.min(max, Math.max(min, e.target.valueAsNumber)));
        }}
        onBlur={end}
      />
    </label>
  );
}

export function SlideInspector({
  deck,
  shape,
  change,
  end,
  original,
}: {
  deck: SlideDeck;
  shape?: EditableShape;
  change: ChangeShape;
  end: () => void;
  original?: EditableShape;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  if (!shape)
    return (
      <div className="text-muted-foreground flex flex-col items-center gap-3 px-3 py-10 text-center leading-5">
        <MousePointer2 className="size-5" />
        {t("select")}
      </div>
    );
  const text = shape.kind === "box" ? shape.text : undefined;
  const style = text?.paragraphs[0]?.runs[0];
  const paint = (settings: { bold?: boolean; size?: number }, key?: string) => {
    if (shape.kind === "box" && text)
      change(
        {
          ...shape,
          text: {
            ...text,
            paragraphs: text.paragraphs.map((p) => ({ ...p, runs: p.runs.map((run) => ({ ...run, ...settings })) })),
          },
        },
        key,
      );
  };
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-medium">{t(shape.kind === "box" ? "content" : "picture")}</h3>
      {shape.kind === "box" && text && style && (
        <>
          <textarea
            ref={input}
            className="bg-muted/50 min-h-24 resize-y rounded-lg border p-2 leading-5 select-text"
            aria-label={t("content")}
            value={boxText(text)}
            onChange={(e) => change({ ...shape, text: changeBoxText(text, e.target.value) }, "text")}
            onBlur={end}
          />
          <div className="flex items-center gap-1">
            <NumericField
              value={style.size}
              label="pt"
              min={1}
              max={400}
              change={(size) => paint({ size }, "size")}
              end={end}
            />
            <Button
              size="icon"
              variant={style.bold ? "secondary" : "ghost"}
              aria-pressed={style.bold}
              className="size-7"
              aria-label={t("bold")}
              onClick={() => paint({ bold: !style.bold })}
            >
              <Bold />
            </Button>
            {(["left", "center", "right"] as const).map((align, i) => {
              const Icon = [AlignLeft, AlignCenter, AlignRight][i];
              return (
                <Button
                  key={align}
                  variant={text.paragraphs[0].align === align ? "secondary" : "ghost"}
                  className="size-7"
                  size="icon"
                  aria-label={t(align)}
                  onClick={() =>
                    change({ ...shape, text: { ...text, paragraphs: text.paragraphs.map((p) => ({ ...p, align })) } })
                  }
                >
                  <Icon />
                </Button>
              );
            })}
          </div>
          <SlideFormula
            key={shape.editId}
            onInsert={(value) => {
              const node = input.current;
              if (!node) return;
              const start = node.selectionStart;
              const next = node.value.slice(0, start) + value + node.value.slice(node.selectionEnd);
              change({ ...shape, text: changeBoxText(text, next) });
              requestAnimationFrame(() => {
                node.focus();
                node.setSelectionRange(start + value.length, start + value.length);
              });
            }}
          />
        </>
      )}
      <h3 className="border-t pt-3 font-medium">{t("geometry")}</h3>
      <div className="grid grid-cols-2 gap-2">
        {(["x", "y", "w", "h"] as const).map((key) => (
          <NumericField
            key={key}
            label={key === "w" || key === "h" ? t(key) : key.toUpperCase()}
            value={shape[key]}
            change={(n) => change(placeShape(deck, shape, { [key]: n }), key)}
            end={end}
          />
        ))}
      </div>
      <h3 className="font-medium">{t("alignPage")}</h3>
      <div className="grid grid-cols-3 gap-1">
        {(["left", "center", "right"] as const).map((key, i) => (
          <Button
            key={key}
            variant="outline"
            size="sm"
            className="h-7 px-1 text-xs"
            onClick={() => change({ ...shape, x: ((deck.width - shape.w) * i) / 2 })}
          >
            {t(key)}
          </Button>
        ))}
      </div>
      <p className="text-muted-foreground text-[11px] leading-5">{t("nudge")}</p>
      {original && (
        <Button
          variant="secondary"
          className="h-7 text-xs"
          onClick={() => change({ ...shape, x: original.x, y: original.y, w: original.w, h: original.h })}
        >
          {t("restore")}
        </Button>
      )}
    </div>
  );
}
