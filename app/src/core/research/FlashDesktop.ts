import { invoke } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import { appLocalDataDir, join } from "@tauri-apps/api/path";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { platform } from "@tauri-apps/plugin-os";
import { open } from "@tauri-apps/plugin-shell";
import i18next from "i18next";
import { toast } from "sonner";
import { biliShare, desktopSource } from "./FlashClipboard";
import {
  addInspiration,
  INSPIRATION_ATTACHMENT_DIRECTORY,
  INSPIRATION_KINDS,
  MAX_INSPIRATION_IMAGES,
  removeInspiration,
  updateInspiration,
  type Inspiration,
  type InspirationKind,
  type InspirationSource,
} from "./Inspiration";
import { inspirationErrorText, openInspirationSource, showInspirationError, withVideoTime } from "./InspirationCard";
import { parseVideoTime } from "./InspirationLinks";
import { importProjectImages, storeProjectImage } from "./NodeRecordMedia";
import { ResearchFolder } from "./ResearchFolder";
import { emitResearchEvent } from "./ResearchShell";

export type FlashEdit = {
  id: string;
  seq: number;
  action: "ready" | "save" | "undo" | "attach" | "open" | "folder";
  text?: string;
  kind?: InspirationKind;
  link?: string;
  position?: string;
};
export type FlashData = {
  labels: Record<string, string>;
  dark: boolean;
  preview: string;
  count: number;
  folder: string;
  inbox: boolean;
  source?: InspirationSource;
};
export type FlashReply = { seq: number; error?: string; data?: FlashData };
type Session = { root: string; item: Inspiration; data: FlashData; pending: Promise<void> };

const sessions = new Map<string, Session>();
const t = (key: string) => i18next.t("inspiration." + key, { ns: "research" });
const keys = [
  "snip.title",
  "snip.placeholder",
  "snip.saved",
  "snip.undo",
  "snip.close",
  "composer",
  "kinds.idea",
  "kinds.question",
  "kinds.todo",
  "add",
  "enterToSave",
  "attachImage",
  "attachLink",
  "addImage",
  "imageSourceHint",
  "imageChangeSource",
  "docPage",
  "videoTime",
  "openSource",
  "previewRetry",
  "flash.timeout",
  "flash.discard",
];

export function flashPlatform() {
  if (!("__TAURI_INTERNALS__" in window)) return;
  if ("__TAURI_OS_PLUGIN_INTERNALS__" in window) {
    const os = platform();
    return os === "windows" || os === "macos" || os === "linux" ? os : undefined;
  }
  if (/Android|Mobile/i.test(navigator.userAgent)) return;
  if (/Windows/i.test(navigator.userAgent)) return "windows";
  if (/Macintosh/i.test(navigator.userAgent)) return "macos";
  if (/Linux/i.test(navigator.userAgent)) return "linux";
}

export function parseShot(packet: ArrayBuffer, root: string) {
  const length = new DataView(packet).getUint32(0);
  if (!length || length > 65536 || length + 4 >= packet.byteLength) throw new Error("nodeRecord.imageUnsupported");
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(packet, 4, length)));
  const source = desktopSource(meta.title, meta.reference, meta.page);
  if (source?.kind === "pdf" && ResearchFolder.isInside(source.ref, root)) {
    source.ref = ResearchFolder.toRelative(source.ref, root);
  }
  return { source, bytes: new Uint8Array(packet, length + 4) };
}

export function editedSource(source: InspirationSource | undefined, edit: FlashEdit) {
  const link = edit.link?.trim();
  if (link && link !== source?.ref) {
    const shared = biliShare(link);
    const next = desktopSource(shared?.title || source?.title || "", shared?.url ?? link);
    if (!next || (next.kind !== "web" && next.kind !== "video")) throw new Error("inspiration.badLink");
    source = next;
  }
  if (edit.position === undefined || !source) return source;
  const value = edit.position.trim();
  if (source.kind === "pdf") {
    if (value && !/^[1-9]\d{0,5}$/.test(value)) throw new Error(t("flash.pageInvalid"));
    return { ...source, page: value ? Number(value) : undefined };
  }
  if (source.kind === "video") {
    const time = parseVideoTime(value);
    if (value && !Number.isSafeInteger(time)) throw new Error(t("invalidTime"));
    return withVideoTime(source, time);
  }
  return source;
}

// Only the main window accesses the library. OCR, editor changes and board placements share its write queue.
async function applyEdit(session: Session, edit: FlashEdit): Promise<FlashData | undefined> {
  const { root, item, data } = session;
  const expectedUpdate = item.updatedAt;
  switch (edit.action) {
    case "ready":
      return data;
    case "undo":
      await removeInspiration(root, item.id, undefined, expectedUpdate);
      return;
    case "folder":
      if (data.inbox) await open(root);
      return;
    case "open":
      if (item.source?.ref) {
        const source = { ...item.source };
        if (source.kind === "pdf") source.ref = ResearchFolder.toAbsolute(source.ref, root);
        await openInspirationSource(source, root === ResearchFolder.getRoot() ? item.images[0] : undefined);
      }
      return;
    case "attach": {
      const limit = MAX_INSPIRATION_IMAGES - item.images.length;
      if (!limit) throw new Error("inspiration.tooManyImages");
      const added = await importProjectImages(root, INSPIRATION_ATTACHMENT_DIRECTORY, limit);
      if (!added.length) return data;
      session.item = await updateInspiration(root, item.id, {
        expectedUpdate,
        images: [...item.images, ...added.map(({ path, width, height }) => ({ path, width, height, alt: "" }))],
      });
      break;
    }
    case "save": {
      if (typeof edit.text !== "string" || !edit.kind || !INSPIRATION_KINDS.includes(edit.kind))
        throw new Error("inspiration.invalid");
      const source = editedSource(item.source, edit);
      session.item = await updateInspiration(root, item.id, {
        expectedUpdate,
        kind: edit.kind,
        text: edit.text,
        tags: [],
        source,
        followImage: item.images[0].path,
      });
      break;
    }
    default:
      throw new Error("inspiration.invalid");
  }
  data.source = session.item.source;
  data.count = session.item.images.length;
  return data;
}

export function registerDesktopFlash() {
  const os = flashPlatform();
  if (!os || os === "windows") return () => {};
  const main = getCurrentWebviewWindow();
  let active = true;
  const listeners = [
    main.listen<boolean>("flash-shortcut", ({ payload: focused }) => {
      if (!active) return;
      if (focused) emitResearchEvent("snipCapture");
      else void startDesktopFlash();
    }),
    main.listen<string>("flash-closed", ({ payload }) => sessions.delete(payload)),
    main.listen<FlashEdit>("flash-edit", ({ payload: edit }) => {
      const session = sessions.get(edit.id);
      if (!active || !session) return;
      session.pending = session.pending
        .then(async () => {
          const reply: FlashReply = { seq: edit.seq };
          try {
            reply.data = await applyEdit(session, edit);
          } catch (error) {
            reply.error = inspirationErrorText(error);
          }
          if (sessions.has(edit.id)) await emitTo("flash-" + edit.id, "flash-reply", reply);
        })
        .catch(showInspirationError);
    }),
  ];
  for (const listener of listeners) void listener.catch(showInspirationError);
  return () => {
    active = false;
    for (const listener of listeners) void listener.then((stop) => stop(), showInspirationError);
  };
}

async function thumbnail(bytes: Uint8Array) {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 200 / bitmap.width, 100 / bitmap.height);
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL();
  } finally {
    bitmap.close();
  }
}

export async function saveDesktopFlash(packet: ArrayBuffer, project: string) {
  const root = project || (await join(await appLocalDataDir(), "Flash", "收件箱"));
  const { bytes, source } = parseShot(packet, root);
  const { path, width, height } = await storeProjectImage(root, INSPIRATION_ATTACHMENT_DIRECTORY, bytes, "flash.png");
  const item = await addInspiration(root, {
    kind: "idea",
    text: "",
    source,
    images: [{ path, width, height, alt: "", source }],
  });
  const data: FlashData = {
    labels: Object.fromEntries(keys.map((key) => [key, t(key)])),
    dark: getComputedStyle(document.documentElement).colorScheme === "dark",
    preview: await thumbnail(bytes).catch((error) => {
      showInspirationError(error);
      return "";
    }),
    count: 1,
    folder: root.split("/").filter(Boolean).at(-1) || root,
    inbox: !project,
    source,
  };
  sessions.set(item.id, { root, item, data, pending: Promise.resolve() });
  try {
    await invoke("open_flash_card", { id: item.id });
  } catch (cause) {
    sessions.delete(item.id);
    throw new Error(t("flash.cardFailed"), { cause });
  }
}

let selecting = false;
export async function startDesktopFlash() {
  if (selecting) return;
  selecting = true;
  const project = ResearchFolder.getRoot();
  try {
    const packet = await invoke<ArrayBuffer | null>("launch_flash_capture", { capture: true });
    // Windows owns persistence and the popup in its helper. An empty response on Unix means cancel.
    if (packet?.byteLength) await saveDesktopFlash(packet, project);
  } catch (error) {
    const reason = String(error);
    const key = reason.includes("flashMissing")
      ? "missing"
      : reason.includes("flashPermission")
        ? "permission"
        : reason.includes("flashTooLarge")
          ? "tooLarge"
          : reason.includes("flashUnavailable")
            ? "unavailable"
            : "launchFailed";
    toast.error(error instanceof Error ? inspirationErrorText(error) : t("flash." + key));
    if (!document.hasFocus() && "__TAURI_OS_PLUGIN_INTERNALS__" in window && flashPlatform() !== "windows") {
      const main = getCurrentWebviewWindow();
      await main.unminimize();
      await main.show();
      await main.setFocus();
    }
  } finally {
    selecting = false;
  }
}
