import type { Project } from "@/core/Project";
import { PathString } from "@/utils/pathString";
import { appCacheDir, join } from "@tauri-apps/api/path";
import { exists, mkdir } from "@tauri-apps/plugin-fs";
import i18next from "i18next";
import md5 from "md5";
import { toast } from "sonner";
import { URI, Utils } from "vscode-uri";

/**
 * 旧白板打开时按新的排法排过，第一次保存就会盖掉磁盘上旧的排法，撤销也回不去：盖之前把文件原样留一份。
 * 放在应用缓存目录里（和备份在一起），不写进研究文件夹。同一个文件只留最早的那份。
 * 留不下来只提示，不能让保存本身失败。
 * @param original 磁盘上原来的内容，已经读过的话直接给进来
 */
export async function keepOriginalCopy(project: Project, original?: Uint8Array): Promise<void> {
  try {
    const folder = await join(await appCacheDir(), "before-new-layout");
    const name = PathString.fileNameSafity(Utils.basename(project.uri).replace(/\.prg$/i, ""));
    const target = await join(folder, `${name}-${md5(project.uri.toString()).slice(0, 8)}.prg`);
    if (await exists(target)) return;
    await mkdir(folder, { recursive: true });
    // 这里的写入是「临时文件 + 改名」：写到一半断电，不会留下半截文件被当成已经留过
    await project.fs.write(URI.file(target), original ?? (await project.fs.read(project.uri)));
  } catch (error) {
    toast.warning(
      i18next.t("workspace.save.originalCopyFailed", {
        ns: "research",
        error: String(error),
        interpolation: { escapeValue: false },
      }),
      { id: "research-original-copy-failed" },
    );
  }
}
