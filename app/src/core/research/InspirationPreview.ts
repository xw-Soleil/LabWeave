import { fetch } from "@tauri-apps/plugin-http";
import z from "zod";
import { INSPIRATION_ATTACHMENT_DIRECTORY } from "./Inspiration";
import { describeLink, parseWebUrl } from "./InspirationLinks";
import { storeProjectImage, type MediaFiles } from "./NodeRecordMedia";
import { under } from "./ProjectRecord";

/*
 * 链接预览：网页、视频的标题和封面，像贴进来的图一样显示在卡片上。
 * 第一次显示一个链接时联网取一次：B 站用它自己的视频信息接口，YouTube、Vimeo 用 oEmbed，
 * 其他网页读页面里给分享用的 og:image 和标题。封面存进项目里的「灵感库附件/链接预览」，
 * 标题和封面的路径记在同一个文件夹里的小文件里，以后直接读，不再联网，没网也能看。
 *
 * 取不到不算出错：很多网站要登录、会拦程序访问，断网也很常见。这时卡片照旧只显示网站和网址，
 * 不弹提示（每张卡弹一次没法用），这次打开程序也不再重试。
 */

export const LINK_PREVIEW_DIRECTORY = `${INSPIRATION_ATTACHMENT_DIRECTORY}/链接预览`;
export const LINK_PREVIEW_EVENT = "research:inspiration-preview";

const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const MAX_COVER_BYTES = 8 * 1024 * 1024;
const TIMEOUT = 10000;
const MAX_TITLE = 300;

export interface LinkPreview {
  title: string;
  /** 存在项目里的封面，路径相对项目文件夹 */
  image?: { path: string; width: number; height: number };
}

export interface PreviewResponse {
  /** 跳转之后最后的网址 */
  url: string;
  type: string;
  bytes: Uint8Array;
}

/** 联网和读写缓存用的接口，测试里换成假的 */
export interface PreviewDeps {
  /** 取一个网址，跟着跳转走；只连公网的 http / https，不连本机和内网地址 */
  get(url: string, accept: string, limit: number): Promise<PreviewResponse>;
  readText(path: string): Promise<string | undefined>;
  writeText(path: string, text: string): Promise<void>;
  media?: MediaFiles;
}

/** 只连公网：本机、内网的名字和直接写的 IP 地址、带端口或账号的网址都不连。http 一律换成 https */
export function publicPreviewUrl(text: string): URL | undefined {
  const url = parseWebUrl(text);
  if (!url) return undefined;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    url.username ||
    url.password ||
    url.port ||
    !host.includes(".") ||
    host.includes(":") ||
    /(?:^|\.)(?:localhost|local|internal|lan|home\.arpa)$|\.\d+$/.test(host)
  )
    return undefined;
  url.protocol = "https:";
  return url;
}

const REDIRECTS = [301, 302, 303, 307, 308];

const desktopDeps: PreviewDeps = {
  async get(url, accept, limit) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), TIMEOUT);
    try {
      let next = url;
      // 每跳一次都重新查是不是公网地址，免得公网网址跳到内网去
      for (let hop = 0; hop <= 5; hop++) {
        const target = publicPreviewUrl(next);
        if (!target) throw new Error("preview.blocked");
        const response = await fetch(target.href, {
          signal: stop.signal,
          headers: { Accept: accept },
          maxRedirections: 0,
          redirect: "manual",
        });
        if (REDIRECTS.includes(response.status)) {
          const location = response.headers.get("location");
          await response.body?.cancel();
          if (!location) break;
          next = new URL(location, target).href;
          continue;
        }
        if (!response.ok || Number(response.headers.get("content-length")) > limit) {
          await response.body?.cancel();
          throw new Error("preview.failed");
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length > limit) throw new Error("preview.failed");
        return { url: target.href, type: response.headers.get("content-type") ?? "", bytes };
      }
      throw new Error("preview.failed");
    } finally {
      clearTimeout(timer);
    }
  },
  async readText(path) {
    const fs = await import("@tauri-apps/plugin-fs");
    return (await fs.exists(path)) ? fs.readTextFile(path) : undefined;
  },
  async writeText(path, text) {
    const fs = await import("@tauri-apps/plugin-fs");
    const folder = path.slice(0, path.lastIndexOf("/"));
    if (!(await fs.exists(folder))) await fs.mkdir(folder, { recursive: true });
    await fs.writeTextFile(path, text);
  },
};

/** 同一个视频换了时间点、同一个网页带了不同的 #锚点，算同一个预览 */
export function linkPreviewKey(url: string): string | undefined {
  const info = describeLink(url);
  if (!info) return undefined;
  if (info.site === "bilibili" && /^(?:BV[0-9A-Za-z]{10}|av\d+)$/i.test(info.detail)) return `bilibili:${info.detail}`;
  if (info.site === "youtube" && /^[\w-]{11}$/.test(info.detail)) return `youtube:${info.detail}`;
  const parsed = new URL(info.url);
  parsed.hash = "";
  if (info.video) for (const name of ["t", "start"]) parsed.searchParams.delete(name);
  return parsed.href;
}

/** 网页的编码：先看响应头，再看页面开头的 <meta charset>，都没写就是 UTF-8 */
function decodePage(bytes: Uint8Array, type: string): string {
  const head = new TextDecoder().decode(bytes.subarray(0, 4096));
  const label =
    /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? "utf-8";
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(label);
  } catch (error) {
    // 页面写了一个不认识的编码名，按 UTF-8 读
    if (!(error instanceof RangeError)) throw error;
    decoder = new TextDecoder();
  }
  return decoder.decode(bytes);
}

function absoluteImage(raw: string | null | undefined, base: string): string | undefined {
  const text = raw?.trim();
  if (!text) return undefined;
  try {
    return parseWebUrl(new URL(text, base).href)?.href;
  } catch (error) {
    // 页面里的封面地址写坏了，当没有封面
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

const tidyTitle = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);

/** 页面里给分享用的标题和封面（og:、twitter: 标签），没有标题就用 <title> */
export function parsePagePreview(html: string, pageUrl: string): { title: string; image?: string } {
  const page = new DOMParser().parseFromString(html, "text/html");
  const meta = (...names: string[]) => {
    for (const name of names) {
      const content = page
        .querySelector(`meta[property="${name}"], meta[name="${name}"], meta[itemprop="${name}"]`)
        ?.getAttribute("content");
      if (content?.trim()) return content;
    }
    return undefined;
  };
  const title = tidyTitle(meta("og:title", "twitter:title") ?? page.querySelector("title")?.textContent);
  const image = absoluteImage(
    meta("og:image", "og:image:secure_url", "og:image:url", "twitter:image", "twitter:image:src", "image") ??
      page.querySelector('link[rel="image_src"]')?.getAttribute("href"),
    pageUrl,
  );
  return { title, ...(image && { image }) };
}

const bilibiliView = z.object({
  code: z.literal(0),
  data: z.object({ title: z.string(), pic: z.string() }),
});
const oEmbed = z.object({ title: z.string().optional(), thumbnail_url: z.string().optional() });

const OEMBED: Partial<Record<string, string>> = {
  youtube: "https://www.youtube.com/oembed?format=json&url=",
  vimeo: "https://vimeo.com/api/oembed.json?url=",
};

const readJson = (response: PreviewResponse) => JSON.parse(new TextDecoder().decode(response.bytes)) as unknown;

/** 标题和封面的网址（封面还没下载） */
async function findPreview(url: string, deps: PreviewDeps): Promise<{ title: string; image?: string } | undefined> {
  let info = describeLink(url);
  if (!info) return undefined;
  let page: PreviewResponse | undefined;
  // B 站短链接先跟着跳到视频页，才知道是哪个视频
  if (info.site === "bilibiliShort") {
    page = await deps.get(info.url, "text/html", MAX_PAGE_BYTES);
    info = describeLink(page.url) ?? info;
  }
  if (info.site === "bilibili" && /^(?:BV|av)/i.test(info.detail)) {
    const query = /^BV/i.test(info.detail) ? `bvid=${info.detail}` : `aid=${info.detail.slice(2)}`;
    const view = bilibiliView.safeParse(
      readJson(await deps.get(`https://api.bilibili.com/x/web-interface/view?${query}`, "application/json", 65536)),
    );
    if (view.success) return { title: tidyTitle(view.data.data.title), image: absoluteImage(view.data.data.pic, url) };
  }
  const endpoint = OEMBED[info.site];
  if (endpoint) {
    const found = oEmbed.safeParse(
      readJson(await deps.get(`${endpoint}${encodeURIComponent(info.url)}`, "application/json", 65536)),
    );
    if (found.success)
      return { title: tidyTitle(found.data.title), image: absoluteImage(found.data.thumbnail_url, info.url) };
  }
  page ??= await deps.get(info.url, "text/html,application/xhtml+xml", MAX_PAGE_BYTES);
  if (!/html|xml/i.test(page.type) && page.type) return undefined;
  return parsePagePreview(decodePage(page.bytes, page.type), page.url);
}

const cacheSchema = z.object({
  version: z.literal(1),
  key: z.string(),
  title: z.string(),
  image: z.object({ path: z.string().min(1), width: z.number(), height: z.number() }).optional(),
  at: z.string(),
});

async function cachePath(root: string, key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const name = [...new Uint8Array(digest)]
    .slice(0, 16)
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
  return under(root, `${LINK_PREVIEW_DIRECTORY}/${name}.json`);
}

function readCache(text: string | undefined, key: string): LinkPreview | undefined {
  if (!text) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    // 缓存文件写坏了（写到一半断电）：重新取一次，盖掉它
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const parsed = cacheSchema.safeParse(data);
  if (!parsed.success || parsed.data.key !== key) return undefined;
  return { title: parsed.data.title, ...(parsed.data.image && { image: parsed.data.image }) };
}

async function fetchAndStore(
  root: string,
  url: string,
  key: string,
  deps: PreviewDeps,
): Promise<LinkPreview | undefined> {
  const path = await cachePath(root, key);
  const cached = readCache(await deps.readText(path), key);
  if (cached) return cached;
  const found = await limited(() => findPreview(url, deps));
  if (!found || (!found.title && !found.image)) return undefined;
  const preview: LinkPreview = { title: found.title };
  const image = found.image && publicPreviewUrl(found.image)?.href;
  if (image) {
    // 封面下不来、是 GIF / SVG 这种存不了的格式：标题照样留着
    const stored = await limited(() => deps.get(image, "image/webp,image/png,image/jpeg", MAX_COVER_BYTES))
      .then((cover) => storeProjectImage(root, LINK_PREVIEW_DIRECTORY, cover.bytes, found.title, deps.media))
      .catch((error: unknown) => console.warn("link preview cover unavailable", image, error));
    if (stored) preview.image = { path: stored.path, width: stored.width, height: stored.height };
  }
  await deps.writeText(
    path,
    `${JSON.stringify({ version: 1, key, ...preview, at: new Date().toISOString() }, null, 2)}\n`,
  );
  return preview;
}

// 一下子显示一屏卡片时别同时连太多
let running = 0;
const waiting: (() => void)[] = [];
async function limited<T>(task: () => Promise<T>): Promise<T> {
  if (running >= 3) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
  try {
    return await task();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

const tasks = new Map<string, Promise<LinkPreview | undefined>>();
const settled = new Map<string, LinkPreview | undefined>();

/** 已经取到（或者确定取不到）的预览，不等；还在取或者没取过的给 undefined */
export function knownLinkPreview(root: string, url: string): LinkPreview | undefined {
  const key = linkPreviewKey(url);
  return key ? settled.get(`${root}\n${key}`) : undefined;
}

/** 一个链接的预览：先读存在项目里的，没有再联网取。取不到给 undefined，不报错 */
export function loadLinkPreview(
  root: string,
  url: string,
  deps: PreviewDeps = desktopDeps,
): Promise<LinkPreview | undefined> {
  const key = linkPreviewKey(url);
  if (!root || !key) return Promise.resolve(undefined);
  const memo = `${root}\n${key}`;
  let task = tasks.get(memo);
  if (!task) {
    task = fetchAndStore(root, url, key, deps).then(
      (preview) => {
        settled.set(memo, preview);
        if (preview && typeof window !== "undefined")
          window.dispatchEvent(new CustomEvent(LINK_PREVIEW_EVENT, { detail: { root, url } }));
        return preview;
      },
      (error: unknown) => {
        // 见文件开头：取不到预览不算出错，这次打开程序不再重试
        console.warn("link preview unavailable", url, error);
        settled.set(memo, undefined);
        return undefined;
      },
    );
    tasks.set(memo, task);
  }
  return task;
}
