import { Button } from "@/components/ui/button";
import { cn } from "@/utils/cn";
import { open as chooseFile } from "@tauri-apps/plugin-dialog";
import { exists, lstat, readDir, readFile, writeFile } from "@tauri-apps/plugin-fs";
import i18next from "i18next";
import { FilePlus2, History, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { documentKey, documentPath } from "./DocumentFile";
import { MasterFinalize } from "./MasterFinalize";
import { notifyResearchFilesChanged, RESEARCH_FILES_CHANGED_EVENT, ResearchFolder } from "./ResearchFolder";
import { readSlideDeck } from "./SlideDeck";

const prefix = "document.slides.versions";
const failure = (reason: string) => new Error(i18next.t(`${prefix}.${reason}`, { ns: "research" }));
type Version = { path: string; name: string; number: number; reportRoot?: string };

/** 只向当前研究文件夹中的真实目录写入，外部改稿仅通过文件选择器读取。 */
async function slideSeries(path: string) {
  await ResearchFolder.ensureRootRegistered();
  const root = ResearchFolder.getRoot();
  const source = documentPath(path);
  if (!root || !ResearchFolder.isInside(source, root) || !/\.pptx$/i.test(source)) throw failure("outside");
  const base = documentPath(root).replace(/\/$/, "");
  if (!documentKey(source).startsWith(`${documentKey(root).replace(/\/$/, "")}/`)) throw failure("outside");
  const parts = source.slice(base.length + 1).split("/");
  const name = parts.pop()!;
  let directory = base + "/";
  for (const part of ["", ...parts]) {
    if (part) directory += part + "/";
    const info = await lstat(directory.replace(/([^:])\/$/, "$1"));
    if (!info.isDirectory || info.isSymlink) throw failure("outside");
  }
  const entries = await readDir(directory);
  const files = entries.filter((entry) => entry.isFile && !entry.isSymlink && /\.pptx$/i.test(entry.name));
  const sameName = (a: string, b: string) => documentKey(directory + a) === documentKey(directory + b);
  if (!files.some((file) => sameName(file.name, name))) throw failure("missing");

  // ResearchReport 使用「汇报.pptx、汇报-2.pptx、汇报-3.pptx」。其他文件需有原稿才拆序号，防止误拆日期。
  const stem = name.slice(0, -5);
  const suffix = /^(.+)-([1-9]\d*)$/.exec(stem);
  const series =
    suffix &&
    Number(suffix[2]) >= 2 &&
    (suffix[1] === "汇报" || files.some((file) => sameName(file.name.slice(0, -5), suffix[1])))
      ? suffix[1]
      : stem;
  const versions: Version[] = [];
  const sourceNames = new Set(entries.filter((entry) => entry.isFile && !entry.isSymlink).map((entry) => entry.name));
  for (const file of files) {
    const candidate = file.name.slice(0, -5);
    const match = /^(.+)-([1-9]\d*)$/.exec(candidate);
    const number = sameName(candidate, series)
      ? 1
      : match && sameName(match[1], series) && Number(match[2]) >= 2
        ? Number(match[2])
        : 0;
    if (number && Number.isSafeInteger(number)) {
      const hasReport = series === "汇报" && sourceNames.has(number === 1 ? "来源.json" : `来源-${number}.json`);
      versions.push({ name: file.name, path: directory + file.name, number, reportRoot: hasReport ? root : undefined });
    }
  }
  versions.sort((a, b) => b.number - a.number);
  return { directory, series, versions, root };
}

/** 从任意旧稿继续编辑都生成新的最高版本，绝不改写原稿或补用旧编号。 */
export async function saveSlideVersion(path: string, bytes: Uint8Array, edited = false): Promise<string> {
  if (globalThis.navigator?.locks)
    return navigator.locks.request("labweave-report-save", () => writeVersion(path, bytes, edited));
  return writeVersion(path, bytes, edited);
}

async function writeVersion(path: string, bytes: Uint8Array, edited: boolean) {
  const { directory, series, versions, root } = await slideSeries(path);
  let number = versions[0].number;
  for (let attempt = 0; attempt < 200; attempt++) {
    if (!Number.isSafeInteger(++number)) break;
    const next = `${directory}${series}-${number}.pptx`;
    if (await exists(next)) continue;
    if (
      series === "汇报" &&
      (
        await Promise.all(
          [`报告-${number}.md`, `来源-${number}.json`, `素材-${number}`].map((name) => exists(directory + name)),
        )
      ).some(Boolean)
    )
      continue;
    if (ResearchFolder.getRoot() !== root) throw failure("outside");
    try {
      await writeFile(next, bytes, { createNew: true });
    } catch (error) {
      // 另一窗口同时保存时只重试文件名冲突，磁盘空间、写权限等错误及时交给用户。
      if (/already exists|file exists|EEXIST|os error (17|80|183)\b/i.test(String(error))) continue;
      throw error;
    }
    if (edited && series === "汇报") {
      try {
        const { copySlideSources } = await import("./SlideSources");
        await copySlideSources(path, next);
      } catch {
        toast.warning(i18next.t("document.slides.sources.copyFailed", { ns: "research" }));
      }
    }
    notifyResearchFilesChanged();
    return next;
  }
  throw failure("noName");
}

export function SlideVersions({ path, onOpen }: { path: string; onOpen: (path: string) => void }) {
  const { t } = useTranslation("research", { keyPrefix: prefix });
  const [versions, setVersions] = useState<Version[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener("focus", refresh);
    window.addEventListener(RESEARCH_FILES_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(RESEARCH_FILES_CHANGED_EVENT, refresh);
    };
  }, []);
  useEffect(() => {
    let stale = false;
    setError("");
    setVersions([]);
    slideSeries(path).then(
      ({ versions }) => {
        if (!stale) setVersions(versions);
      },
      (error) => {
        if (!stale) setError(t("readFailed", { error: String(error) }));
      },
    );
    return () => {
      stale = true;
    };
  }, [path, revision, t]);

  const importVersion = async () => {
    setBusy(true);
    try {
      const selected = await chooseFile({
        title: t("import"),
        multiple: false,
        directory: false,
        filters: [{ name: "PowerPoint", extensions: ["pptx"] }],
      });
      if (!selected) return;
      if (!/\.pptx$/i.test(selected)) throw failure("invalid");
      const bytes = await readFile(selected);
      // 只验证能否读取，保存使用原始字节，保留预览不支持的图表、母版和动画。
      await readSlideDeck(bytes).catch(() => {
        throw failure("invalid");
      });
      const next = await saveSlideVersion(path, bytes);
      onOpen(next);
    } catch (error) {
      toast.error(t("importFailed", { error: String(error) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex min-h-0 flex-col gap-3 p-3 text-[13px]">
      <div className="flex items-center gap-2 font-medium">
        <History className="text-muted-foreground size-4" />
        <h3>{t("title")}</h3>
        <Button
          className="ml-auto size-6"
          variant="ghost"
          size="icon"
          title={t("refresh")}
          aria-label={t("refresh")}
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCw className="size-3.5" />
        </Button>
      </div>
      <Button size="sm" variant="outline" disabled={busy || !versions.length} onClick={importVersion}>
        <FilePlus2 />
        {busy ? t("importing") : t("import")}
      </Button>
      <p className="text-muted-foreground text-xs leading-5">{t("help")}</p>
      {error && (
        <p role="alert" className="text-destructive text-xs break-words">
          {error}
        </p>
      )}
      <div className="min-h-0 space-y-1 overflow-y-auto">
        {versions.map((version) => {
          const current = documentKey(version.path) === documentKey(path);
          return (
            <div key={version.path}>
              <button
                type="button"
                aria-current={current || undefined}
                title={version.name}
                disabled={current || busy}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left",
                  current ? "bg-foreground/[0.075] font-medium" : "hover:bg-accent",
                )}
                onClick={() => onOpen(version.path)}
              >
                <span className="text-muted-foreground text-xs tabular-nums">V{version.number}</span>
                <span className="min-w-0 flex-1 truncate">{version.name}</span>
                {current && <span className="text-muted-foreground text-xs">{t("current")}</span>}
              </button>
              {version.reportRoot && <MasterFinalize root={version.reportRoot} path={version.path} />}
            </div>
          );
        })}
      </div>
    </section>
  );
}
