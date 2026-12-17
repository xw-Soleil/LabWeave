import { Dialog } from "@/components/ui/dialog";
import { isWeb } from "@/utils/platform";
import { getVersion } from "@tauri-apps/api/app";
import { Channel, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import i18next from "i18next";
import { toast } from "sonner";

interface AvailableUpdate {
  version: string;
  currentVersion: string;
  notes: string | null;
}

interface DownloadProgress {
  downloaded: number;
  total: number | null;
}

const STARTUP_CHECK_DELAY_MS = 5000;

let busy = false;
let finishOnClose = false;
let installedBeforeClose = false;
let progressToastId: string | number | undefined;

const t = (key: string, options?: Record<string, unknown>) => i18next.t(key, { ns: "appUpdate", ...options });

/** 只在界面将纯数字构建号显示为第四段，更新清单与签名保留原始 SemVer。 */
export function formatAppVersion(version: string): string {
  return version.replace(/^(\d+\.\d+\.\d+)\+(\d+)$/, "$1.$2");
}

export function appUpdateErrorMessage(error: unknown): string {
  const key = `errors.${String(error)}`;
  return i18next.exists(key, { ns: "appUpdate" }) ? t(key) : t("errors.unknown", { message: String(error) });
}

/** 打开程序后过几秒查一次；开发版不查，免得把开发版当成旧版去「更新」 */
export function scheduleStartupUpdateCheck(): () => void {
  if (import.meta.env.DEV || isWeb) return () => undefined;
  const timer = window.setTimeout(() => void checkForAppUpdate({ manual: false }), STARTUP_CHECK_DELAY_MS);
  return () => window.clearTimeout(timer);
}

export async function checkForAppUpdate({ manual }: { manual: boolean }): Promise<void> {
  if (busy) {
    if (manual) toast.info(t("busy"));
    return;
  }
  busy = true;
  try {
    let update: AvailableUpdate | null;
    try {
      update = await invoke<AvailableUpdate | null>("app_update_check");
    } catch (error) {
      // 打开程序时自动查：没联网、连不上 GitHub 都很常见，每次弹窗只会打扰；在「关于」页手动查时才报出来
      if (manual) toast.error(appUpdateErrorMessage(error));
      else console.warn("[app-update] Automatic update check failed", error);
      return;
    }
    if (!update) {
      if (manual) toast.success(t("upToDate", { version: formatAppVersion(await getVersion()) }));
      return;
    }
    const description = [
      t("available.description", {
        version: formatAppVersion(update.version),
        currentVersion: formatAppVersion(update.currentVersion),
      }),
      update.notes?.trim() ?? "",
      t("available.howItWorks"),
    ]
      .filter(Boolean)
      .join("\n");
    const choice = await Dialog.buttons(t("available.title"), description, [
      { id: "later", label: t("available.later"), variant: "ghost" },
      { id: "update", label: t("available.update") },
    ] as const);
    if (choice === "update") await downloadAndRestart();
  } finally {
    if (!finishOnClose) busy = false;
  }
}

async function downloadAndRestart(): Promise<void> {
  const toastId = toast.loading(t("downloading", { percent: 0 }));
  progressToastId = toastId;
  let shownStep = -1;
  const onProgress = new Channel<DownloadProgress>();
  onProgress.onmessage = ({ downloaded, total }) => {
    // 每收到一小块就来一次，只在百分比（不知道总大小时是整兆）变了才刷新提示
    const step = total ? Math.floor((downloaded / total) * 100) : Math.floor(downloaded / 1_048_576);
    if (step === shownStep) return;
    shownStep = step;
    toast.loading(total ? t("downloading", { percent: step }) : t("downloadingSize", { size: step }), { id: toastId });
  };
  try {
    installedBeforeClose = await invoke<boolean>("app_update_download", { onProgress });
  } catch (error) {
    toast.error(appUpdateErrorMessage(error), { id: toastId });
    return;
  }
  toast.loading(t("restarting"), { id: toastId });
  finishOnClose = true;
  // 走和点关闭按钮一样的流程：先存白板、问清未保存的，最后由 App.tsx 调 finishAppUpdateOnClose 代替关窗口
  await getCurrentWindow().close();
}

/** 关闭流程走到最后一步时：有下载好的更新就装好并重启，代替直接关掉窗口 */
export function isAppUpdateWaitingForClose(): boolean {
  return finishOnClose;
}

export async function finishAppUpdateOnClose(): Promise<void> {
  finishOnClose = false;
  busy = false;
  try {
    await invoke("app_update_finish");
  } catch (error) {
    throw new Error(appUpdateErrorMessage(error), { cause: error });
  }
}

/** 关闭流程中途取消了（保存提示里点了取消等） */
export async function cancelAppUpdateOnClose(): Promise<void> {
  if (!finishOnClose) return;
  finishOnClose = false;
  busy = false;
  toast.dismiss(progressToastId);
  await invoke("app_update_discard");
  toast.info(installedBeforeClose ? t("installedOnNextLaunch") : t("cancelled"));
}
