import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { ScanLine } from "lucide-react";
import { useEffect, useState } from "react";
import { flashPlatform, startDesktopFlash } from "./FlashDesktop";
import { showInspirationError, useInspirationText } from "./InspirationCard";
import { ocrPreference } from "./FlashRecognition";

export function FlashCaptureTools({ root }: { root: string }) {
  const t = useInspirationText();
  const [recognize, setRecognize] = useState(() => localStorage.getItem(ocrPreference(root)) === "1");
  const os = flashPlatform();
  const [registered, setRegistered] = useState<boolean>();
  useEffect(() => {
    if (!os || os === "windows") return;
    const registration = getCurrentWebviewWindow().listen<boolean>("flash-registration", ({ payload }) =>
      setRegistered(payload),
    );
    void registration
      .then(() => invoke<boolean>("flash_shortcut_registered"))
      .then(setRegistered)
      .catch(showInspirationError);
    return () => {
      void registration.then((stop) => stop(), showInspirationError);
    };
  }, [os]);
  if (!os) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="pg-board-bar h-10 gap-1.5 rounded-md px-2 text-xs"
          title={t("flash.name")}
          aria-label={t("flash.name")}
        >
          <ScanLine className="size-4" />
          {t("flash.short")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuItem onSelect={() => void startDesktopFlash()}>
          <ScanLine className="size-4" />
          {t("flash.start")}
        </DropdownMenuItem>
        <p className="text-muted-foreground px-2 py-1.5 text-xs leading-5">
          {t(registered === false ? "flash.shortcut" : "flash.tip")}
        </p>
        {os !== "windows" && <p className="text-muted-foreground px-2 pb-1.5 text-xs leading-5">{t("flash." + os)}</p>}
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={recognize}
          onCheckedChange={(value) => {
            try {
              localStorage.setItem(ocrPreference(root), value ? "1" : "0");
              setRecognize(value);
            } catch (error) {
              showInspirationError(error);
            }
          }}
        >
          {t("flash.ocr")}
        </DropdownMenuCheckboxItem>
        <p className="text-muted-foreground px-2 py-1.5 text-xs leading-5">{t("flash.privacy")}</p>
        <p className="text-muted-foreground px-2 pb-1.5 text-xs leading-5">{t("flash.compatibility")}</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
