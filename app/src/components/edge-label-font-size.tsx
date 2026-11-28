import { Minus, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export function EdgeLabelFontSize({ size, onChange }: { size: number; onChange: (size: number) => void }) {
  const { t } = useTranslation("contextMenu");
  const displayedSize = Number(size.toFixed(2));

  return (
    <div className="flex shrink-0 items-center gap-0.5" onKeyDown={(event) => event.stopPropagation()}>
      <label className="flex items-center gap-1">
        {t("edgeLabelFontSize")}
        <Input
          key={size}
          type="number"
          min={1}
          max={Number.MAX_SAFE_INTEGER}
          step={0.01}
          required
          defaultValue={displayedSize}
          className="h-6 w-16 px-1"
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              if (event.currentTarget.reportValidity()) event.currentTarget.blur();
            }
          }}
          onBlur={({ currentTarget }) => {
            if (!currentTarget.validity.valid) currentTarget.value = String(displayedSize);
            else if (currentTarget.valueAsNumber !== displayedSize) onChange(currentTarget.valueAsNumber);
          }}
        />
      </label>
      <Button
        variant="ghost"
        size="icon"
        className="size-6"
        aria-label={t("decreaseFontSize")}
        disabled={size <= 1}
        onClick={() => onChange(Math.max(1, Number((size - 1).toFixed(2))))}
      >
        <Minus />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-6"
        aria-label={t("increaseFontSize")}
        disabled={size >= Number.MAX_SAFE_INTEGER}
        onClick={() => onChange(Math.max(1, Number((size + 1).toFixed(2))))}
      >
        <Plus />
      </Button>
    </div>
  );
}
