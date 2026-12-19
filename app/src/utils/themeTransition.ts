import { Settings } from "@/core/service/Settings";
import { Themes } from "@/core/service/Themes";

export function watchThemeSettings() {
  // Settings 在写回属性前同步通知监听器。记住刚应用的主题，避免更新偏好时又套用一次。
  let activeTheme = Settings.theme;
  const apply = (id: string) => {
    if (id !== activeTheme) Settings.theme = id;
  };
  const unwatchTheme = Settings.watch("theme", (id) => {
    activeTheme = id;
    const theme = Themes.applyThemeById(id);
    if (!theme) return;
    const key = theme.metadata.type === "light" ? "lightTheme" : "darkTheme";
    if (Settings[key] !== id) Settings[key] = id;
  });
  const unwatchMode = Settings.watch("themeMode", (mode) => {
    apply(mode === "light" ? Settings.lightTheme : Settings.darkTheme);
  });
  const unwatchLight = Settings.watch("lightTheme", (id) => {
    if (Settings.themeMode === "light") apply(id);
  });
  const unwatchDark = Settings.watch("darkTheme", (id) => {
    if (Settings.themeMode === "dark") apply(id);
  });
  return () => {
    unwatchTheme();
    unwatchMode();
    unwatchLight();
    unwatchDark();
  };
}
