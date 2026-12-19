import { Settings, settingsSchema } from "@/core/service/Settings";
import { lstat, readTextFile, writeFile } from "@tauri-apps/plugin-fs";
import { ArrowUpRight, BookOpen, FileQuestion, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { z } from "zod";
import { documentKey, documentPath } from "./DocumentFile";
import { followReportLink, parseReportLink } from "./ReportLinks";
import { reportModelLabel } from "./ReportModel";
import { isHiddenResearchName, ResearchFolder } from "./ResearchFolder";
import type { DeckSlide } from "./SlideDeck";

const sourceSchema = z.object({
  id: z.string().regex(/^S[1-9]\d{0,5}$/),
  label: z.string().max(4096),
  path: z.string().max(4096),
  link: z.string().max(8192).optional(),
});
const short = z.string().max(256);
const manifestSchema = z.object({
  editedFrom: z.string().max(128).optional(),
  project: short.optional(),
  used: z.array(sourceSchema).max(180),
  unused: z.array(sourceSchema).max(180).default([]),
  strategy: z.enum(["auto", "creative", "guided", "template"]).optional(),
  engine: z.literal("ppt-master").optional(),
  referenceName: short.optional(),
  layout: z.enum(["presentation_core", "editorial_bleed", "free"]).optional(),
  nativePages: z
    .array(z.object({ source: z.number().int().positive(), status: z.enum(["edited", "reused"]) }))
    .max(4096)
    .optional(),
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .optional(),
  model: z
    .discriminatedUnion("backend", [
      z.object({ backend: z.literal("api"), model: short }),
      z.object({
        backend: z.literal("localAgent"),
        agentId: settingsSchema.shape.aiLocalAgent.unwrap(),
        agentName: short.optional(),
        modelName: short.optional(),
        model: short.optional(),
        effort: short.optional(),
      }),
    ])
    .optional(),
});
type Source = z.infer<typeof sourceSchema>;
type Manifest = z.infer<typeof manifestSchema> & { root: string };

const projectName = (root: string) => root.split(/[\\/]/).filter(Boolean).at(-1);
const simplePath = (path: string) =>
  path
    .split("/")
    .every(
      (part) =>
        part &&
        part === part.trim() &&
        !isHiddenResearchName(part) &&
        !/[\\:*?"<>|%]|[. ]$/.test(part) &&
        !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) &&
        !Array.from(part).some((char) => char.charCodeAt(0) < 32),
    );

// 桌面端也允许访问用户主动打开的外部文件。素材文件和跳转目标另行限定在当前项目或文献库。
async function checkedFile(root: string, relative: string) {
  if (!root || !simplePath(relative)) throw new Error("invalidSourcePath");
  let path = documentPath(root);
  const base = await lstat(path);
  if (!base.isDirectory || base.isSymlink) throw new Error("invalidSourcePath");
  const parts = relative.split("/");
  for (const [index, part] of parts.entries()) {
    path = path.replace(/\/$/, "") + "/" + part;
    const info = await lstat(path);
    if (info.isSymlink) throw new Error("invalidSourcePath");
    if (index === parts.length - 1 && info.isFile) return { path, size: info.size };
    if (!info.isDirectory) throw new Error("invalidSourcePath");
  }
  throw new Error("invalidSourcePath");
}

async function loadSources(path: string): Promise<Manifest | null> {
  // 每份 PPT 只读同目录同编号的清单。外部改稿不能借用另一份 PPT 的来源。
  const source = documentPath(path);
  const match = /\/汇报(-(?:[2-9]|[1-9]\d+))?\.pptx$/i.exec(source);
  if (!match) return null;
  await ResearchFolder.ensureRootRegistered();
  const root = ResearchFolder.getRoot();
  if (!root || !documentKey(source).startsWith(documentKey(root).replace(/\/$/, "") + "/")) return null;
  const relative = source.slice(documentPath(root).replace(/\/$/, "").length + 1);
  await checkedFile(root, relative);
  const file = await checkedFile(root, relative.slice(0, relative.lastIndexOf("/") + 1) + `来源${match[1] ?? ""}.json`);
  if (file.size > 2 * 1024 * 1024) return null;
  const parsed = manifestSchema.safeParse(JSON.parse(await readTextFile(file.path)));
  if (!parsed.success || ResearchFolder.getRoot() !== root) return null;
  const { used, unused, project } = parsed.data;
  if (project && project.normalize("NFC") !== projectName(root)?.normalize("NFC")) return null;
  const ids = [...used, ...unused].map(({ id }) => id);
  if (new Set(ids).size !== ids.length) return null;
  return { ...parsed.data, root };
}

/** 仅软件内基于已有汇报的修改版继承可追溯的来源。复制时不写项目绝对路径。 */
export async function copySlideSources(path: string, target: string) {
  const source = documentPath(path);
  const destination = documentPath(target);
  const match = /\/汇报-([1-9]\d*)\.pptx$/i.exec(destination);
  if (!match || destination.slice(0, match.index) !== source.slice(0, source.lastIndexOf("/"))) return;
  const data = await loadSources(source).catch(() => null);
  if (!data || ResearchFolder.getRoot() !== data.root) return;
  const { used, unused, project, model, strategy, engine, version, referenceName, layout, nativePages } = data;
  const bytes = new TextEncoder().encode(
    JSON.stringify(
      {
        used,
        unused,
        project,
        model,
        strategy,
        engine,
        version,
        referenceName,
        layout,
        nativePages,
        editedFrom: source.split("/").at(-1),
      },
      null,
      2,
    ),
  );
  await writeFile(destination.slice(0, match.index) + "/来源-" + match[1] + ".json", bytes, { createNew: true });
}

/** 只构造经核对的相对路径内链，清单里的 URL 不能原样交给应用或系统打开。 */
function destination(item: Source, root: string) {
  const [path, fragment, ...rest] = item.path.split("#");
  if (rest.length || !simplePath(path) || !/\.(prg|pdf|md|markdown)$/i.test(path)) return;
  const link = item.link && /^rwb:\/\/open\?/i.test(item.link) ? parseReportLink(item.link) : undefined;
  const project = projectName(root);
  if (!project || (item.link && (!link || link.path !== path))) return;
  if (link?.project && link.project !== project) return;
  if (link?.library && (!/\.pdf$/i.test(path) || link.project)) return;
  const query = new URLSearchParams(link?.library ? { library: "1", path } : { project, path });
  if (/\.prg$/i.test(path)) {
    if (fragment && !/^[\w-]{1,128}$/.test(fragment)) return;
    if (link?.target && link.target !== fragment) return;
    if (fragment) query.set("target", fragment);
  } else if (/\.pdf$/i.test(path)) {
    const page = fragment && /^page=([1-9]\d{0,5})$/.exec(fragment)?.[1];
    if ((fragment && !page) || (link?.page && link.page !== Number(page))) return;
    if (page) query.set("page", page);
    if (link?.annotation && /^[\w-]{1,128}$/.test(link.annotation)) query.set("annotation", link.annotation);
  } else if (fragment) return;
  return { path, library: !!link?.library, url: `rwb://open?${query}` };
}

export default function SlideSources({ path, slide, page }: { path: string; slide: DeckSlide; page?: number }) {
  const { t } = useTranslation("research", { keyPrefix: "document.slides.sources" });
  const { t: research } = useTranslation("research");
  const [data, setData] = useState<Manifest | null>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let stale = false;
    setData(undefined);
    void loadSources(path)
      .catch(() => null)
      .then((manifest) => {
        if (!stale) setData(manifest);
      });
    return () => {
      stale = true;
    };
  }, [path, revision]);

  if (!data)
    return (
      <div className="text-muted-foreground flex flex-col items-center gap-3 py-6 text-center text-xs leading-5">
        <FileQuestion className="size-5" />
        {data === undefined ? (
          t("loading")
        ) : (
          <>
            <p>{t("missing")}</p>
            <button
              type="button"
              className="hover:bg-accent flex items-center gap-1 rounded-md px-2 py-1"
              onClick={() => setRevision((n) => n + 1)}
            >
              <RefreshCw className="size-3.5" />
              {t("refresh")}
            </button>
          </>
        )}
      </div>
    );
  const all = [...data.used, ...data.unused];
  const original = page && data.nativePages?.[page - 1];
  const cited = new Set(
    data.engine === "ppt-master"
      ? slide.notes.match(/\bS[1-9]\d{0,5}\b/g)
      : [...slide.notes.matchAll(/\[(S[1-9]\d{0,5})\]/g)].map((match) => match[1]),
  );
  const current = all.filter((source) => cited.has(source.id));
  const other = data.used.filter((source) => !cited.has(source.id));
  const unused = data.unused.filter((source) => !cited.has(source.id));
  const row = (item: Source) => {
    const target = destination(item, data.root);
    const follow = async () => {
      if (!target) return;
      const base = target.library ? Settings.literatureLibraryPath : data.root;
      try {
        await checkedFile(base, target.path);
        if (data.root !== ResearchFolder.getRoot() || (target.library && base !== Settings.literatureLibraryPath)) {
          throw new Error("sourceChanged");
        }
        await followReportLink(target.url);
      } catch {
        toast.error(t("unavailable"));
      }
    };
    return (
      <button
        type="button"
        key={item.id}
        className="enabled:hover:bg-accent flex w-full items-start gap-2 rounded-lg p-2 text-left"
        disabled={!target}
        onClick={follow}
        title={item.path}
      >
        <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[10px] tabular-nums">{item.id}</span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-[13px] leading-5 break-words">{item.label}</span>
          <span className="text-muted-foreground block truncate text-[11px]">{item.path}</span>
        </span>
        {target && <ArrowUpRight className="text-muted-foreground mt-1 size-3.5 shrink-0" />}
      </button>
    );
  };
  return (
    <section className="space-y-4 text-xs">
      {data.editedFrom && (
        <p className="text-muted-foreground leading-5">{t("inherited", { name: data.editedFrom })}</p>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 border-b pb-3">
        <dt className="text-muted-foreground">{t("model")}</dt>
        <dd className="break-words">{data.model ? reportModelLabel(data.model) : t("unknown")}</dd>
        <dt className="text-muted-foreground">{t("strategy")}</dt>
        <dd>
          {data.engine === "ppt-master"
            ? "PPT Master" + (data.version ? " v" + data.version : "")
            : data.strategy
              ? research(`stageReview.strategies.${data.strategy}`)
              : t("unknown")}
        </dd>
        {(data.referenceName || data.layout) && (
          <>
            <dt className="text-muted-foreground">{research("stageReview.layout")}</dt>
            <dd className="break-words">
              {data.referenceName ?? research("stageReview.layouts." + data.layout)}
              {original && (
                <span className="text-muted-foreground block">
                  {research("reportAssets." + original.status, { page: original.source })}
                </span>
              )}
            </dd>
          </>
        )}
      </dl>
      <div>
        <h3 className="mb-2 flex items-center gap-1.5 font-medium">
          <BookOpen className="size-3.5" />
          {t("current", { count: current.length })}
        </h3>
        {current.map(row)}
        {!cited.size && <p className="text-muted-foreground leading-5">{t("empty")}</p>}
        {cited.size > current.length && (
          <p className="text-muted-foreground leading-5">{t("unmatched", { count: cited.size - current.length })}</p>
        )}
      </div>
      {other.length > 0 && (
        <details open>
          <summary className="mb-2 cursor-pointer font-medium">{t("used", { count: other.length })}</summary>
          {other.map(row)}
        </details>
      )}
      {unused.length > 0 && (
        <details>
          <summary className="mb-2 cursor-pointer font-medium">{t("unused", { count: unused.length })}</summary>
          {unused.map(row)}
        </details>
      )}
    </section>
  );
}
