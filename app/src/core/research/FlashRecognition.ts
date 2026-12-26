import { invoke } from "@tauri-apps/api/core";
import i18next from "i18next";
import { toast } from "sonner";
import { INSPIRATION_ATTACHMENT_DIRECTORY, storeImageText, type InspirationImage } from "./Inspiration";
import { readProjectImage } from "./NodeRecordMedia";

export const ocrPreference = (root: string) => "labweave.inspiration.ocr:" + root;
let queue = Promise.resolve();

export function recognizeImages(root: string, id: string, images: InspirationImage[]) {
  if (localStorage.getItem(ocrPreference(root)) !== "1") return;
  queue = queue
    .then(async () => {
      for (const { path, ocr } of images) {
        if (ocr !== undefined || !path.startsWith(INSPIRATION_ATTACHMENT_DIRECTORY + "/")) continue;
        if (!/^[a-f\d]{32}\.(png|jpg|webp)$/.test(path.slice(INSPIRATION_ATTACHMENT_DIRECTORY.length + 1))) continue;
        if (localStorage.getItem(ocrPreference(root)) !== "1") break;
        const { bytes } = await readProjectImage(root, path);
        const text = await invoke<string>("recognize_flash_image", new Uint8Array(bytes));
        await storeImageText(root, id, path, text);
      }
    })
    .catch(() => {
      toast.warning(i18next.t("inspiration.flash.failed", { ns: "research" }));
    });
}
