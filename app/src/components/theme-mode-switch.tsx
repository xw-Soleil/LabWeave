import { Settings } from "@/core/service/Settings";
import { Moon, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export default function ThemeModeSwitch() {
  const { t } = useTranslation("settings");
  const [themeMode] = Settings.use("themeMode");
  const isDark = themeMode === "dark";
  const label = t(isDark ? "themeMode.toLight" : "themeMode.toDark");
  const Icon = isDark ? Sun : Moon;
  const handleToggle = () => {
    Settings.themeMode = Settings.themeMode === "dark" ? "light" : "dark";
  };

  // 和其他工具按钮一样的幽灵图标按钮,不用带阴影的胶囊开关
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={handleToggle}
          className="text-muted-foreground hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-[6px] motion-safe:transition-colors"
        >
          <Icon className="motion-safe:animate-in motion-safe:zoom-in-75 size-4 motion-safe:duration-150" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
