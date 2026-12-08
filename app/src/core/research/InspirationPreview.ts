import { fetch } from "@tauri-apps/plugin-http";
import z from "zod";
import { INSPIRATION_ATTACHMENT_DIRECTORY } from "./Inspiration";
import { describeLink, parseWebUrl } from "./InspirationLinks";
import { storeProjectImage, type MediaFiles } from "./NodeRecordMedia";
import { under } from "./ProjectRecord";

/*
 * 链接预览：网页、视频的标题和封面，像贴进来的图一样显示在卡片上。
 * 第一次显示一个链接时联网取一次：YouTube、Vimeo 用 oEmbed，其他网页（B 站视频页也一样）读页面里
 * 给分享用的 og:image 和标题。有封面的存进项目里的「灵感库附件/链接预览」，以后直接读，没网也能看；
 * 只取到标题的不存，下次打开程序再取一次。
 *
 * 只用程序自己的身份去取（HTTP 插件默认的 User-Agent），不装成浏览器：网站不给就是不给。
 * 取不到很常见（要登录、拦程序访问、断网），不算出错、不弹提示（每张卡弹一次没法用）：
 * 卡片上照旧显示网站和网址，写上为什么取不到，可以点重试。这次打开程序不会自己重试。
 */

export const LINK_PREVIEW_DIRECTORY = `${INSPIRATION_ATTACHMENT_DIRECTORY}/链接预览`;
export const LINK_PREVIEW_EVENT = "research:inspiration-preview";

const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const MAX_COVER_BYTES = 8 * 1024 * 1024;
const TIMEOUT = 10000;
const MAX_TITLE = 300;
const CACHE_VERSION = 2;

export interface LinkPreview {
  title: string;
  /** 存在项目里的封面，路径相对项目文件夹 */
  image?: { path: string; width: number; height: number };
}

export type PreviewFailureCode =
  | "blocked"
  | "status"
  | "redirects"
  | "timeout"
  | "network"
  | "login"
  | "empty"
  | "noCover"
  | "tooLarge"
  | "encoding"
  | "failed";

/** 为什么没有预览（或者没有封面）；界面按 code 翻译，failed 时 message 是原来的错误 */
export interface LinkPreviewFailure {
  code: PreviewFailureCode;
  status?: number;
  message?: string;
}

export type LinkPreviewState =
  | { status: "loading" }
  | { status: "ready"; preview: LinkPreview; coverFailure?: LinkPreviewFailure }
  | { status: "failed"; failure: LinkPreviewFailure };

export class LinkPreviewError extends Error {
  readonly code: PreviewFailureCode;
  readonly status?: number;
  readonly detail?: string;
  constructor(code: PreviewFailureCode, options: { status?: number; detail?: string } = {}) {
    super(`preview.${code}`);
    this.code = code;
    this.status = options.status;
    this.detail = options.detail;
  }
}

export interface PreviewResponse {
  /** 跳转之后最后的网址 */
  url: string;
  type: string;
  bytes: Uint8Array;
}

/** 联网和读写缓存用的接口，测试里换成假的 */
export interface PreviewDeps {
  /**
   * 取一个网址，跟着跳转走；只连公网的 http / https，不连本机和内网地址。
   * partial：网页只要开头（标题和封面写在 <head> 里），超过 limit 就只留前面；不然超过算太大
   */
  get(url: string, accept: string, limit: number, partial?: boolean): Promise<PreviewResponse>;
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

async function readLimited(
  stream: ReadableStream<Uint8Array> | null,
  limit: number,
  partial: boolean,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch (error) {
      // 网页读到一半断了：前面读到的里面有 <head> 就够用
      if (partial && size > 0) break;
      throw error;
    }
    if (chunk.done) break;
    chunks.push(chunk.value);
    size += chunk.value.length;
    if (size > limit) {
      await reader.cancel();
      if (!partial) throw new LinkPreviewError("tooLarge");
      break;
    }
  }
  const bytes = new Uint8Array(Math.min(size, limit));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, bytes.length - offset);
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

/** 有的网站（B 站）不管要没要都发 gzip 压缩过的网页，HTTP 插件不会解开，这里解 */
export async function unpackBody(
  bytes: Uint8Array<ArrayBuffer>,
  encoding: string,
  limit: number,
  partial = false,
): Promise<Uint8Array> {
  const coding = encoding.trim().toLowerCase();
  const gzip = (bytes[0] === 0x1f && bytes[1] === 0x8b) || coding === "gzip" || coding === "x-gzip";
  const format = gzip ? "gzip" : coding === "deflate" ? "deflate" : undefined;
  if (!format) {
    if (coding && coding !== "identity") throw new LinkPreviewError("encoding", { detail: coding });
    return bytes;
  }
  const packed = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  try {
    return await readLimited(packed.pipeThrough(new DecompressionStream(format)), limit, partial);
  } catch (error) {
    if (error instanceof LinkPreviewError) throw error;
    throw new LinkPreviewError("encoding", { detail: String(error) });
  }
}

const REDIRECTS = [301, 302, 303, 307, 308];

const desktopDeps: PreviewDeps = {
  async get(url, accept, limit, partial = false) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), TIMEOUT);
    try {
      let next = url;
      // 每跳一次都重新查是不是公网地址，免得公网网址跳到内网去
      for (let hop = 0; hop <= 5; hop++) {
        const target = publicPreviewUrl(next);
        if (!target) throw new LinkPreviewError("blocked");
        const response = await fetch(target.href, {
          signal: stop.signal,
          headers: { Accept: accept },
          maxRedirections: 0,
          redirect: "manual",
        });
        if (REDIRECTS.includes(response.status)) {
          const location = response.headers.get("location");
          await response.body?.cancel();
          if (!location) throw new LinkPreviewError("status", { status: response.status });
          next = new URL(location, target).href;
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel();
          throw new LinkPreviewError("status", { status: response.status });
        }
        if (!partial && Number(response.headers.get("content-length")) > limit) {
          await response.body?.cancel();
          throw new LinkPreviewError("tooLarge");
        }
        const raw = await readLimited(response.body, limit, partial);
        const bytes = await unpackBody(raw, response.headers.get("content-encoding") ?? "", limit, partial);
        return { url: target.href, type: response.headers.get("content-type") ?? "", bytes };
      }
      throw new LinkPreviewError("redirects");
    } catch (error) {
      if (error instanceof LinkPreviewError) throw error;
      // 插件把连不上、证书不对、被掐断都报成一句话；超时是上面自己掐断的
      throw new LinkPreviewError(stop.signal.aborted ? "timeout" : "network", { detail: String(error) });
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

/** 跳到了登录、人机验证页：网站要登录才给看（小红书、知乎常这样） */
function isLoginPage(url: string): boolean {
  const { hostname, pathname } = new URL(url);
  return (
    /^(?:passport|login|signin|accounts?)\./i.test(hostname) ||
    /(?:^|\/)(?:website-)?(?:log-?in|sign-?in|passport|captcha)(?:[/.]|$)/i.test(pathname)
  );
}

const oEmbed = z.object({ title: z.string().optional(), thumbnail_url: z.string().optional() });

const OEMBED: Partial<Record<string, string>> = {
  youtube: "https://www.youtube.com/oembed?format=json&url=",
  vimeo: "https://vimeo.com/api/oembed.json?url=",
};

function parseJson(response: PreviewResponse): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(response.bytes));
  } catch (error) {
    // 回的不是 JSON（被拦下来给了个网页）：当没取到，接着读网页
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/** 标题和封面的网址（封面还没下载） */
async function findPreview(url: string, deps: PreviewDeps): Promise<{ title: string; image?: string }> {
  const info = describeLink(url);
  if (!info) throw new LinkPreviewError("empty");
  const endpoint = OEMBED[info.site];
  if (endpoint) {
    const found = oEmbed.safeParse(
      parseJson(await deps.get(`${endpoint}${encodeURIComponent(info.url)}`, "application/json", 65536)),
    );
    const image = found.success ? absoluteImage(found.data.thumbnail_url, info.url) : undefined;
    if (found.success && (found.data.title || image))
      return { title: tidyTitle(found.data.title), ...(image && { image }) };
  }
  // b23.tv 短链接也走这里：跟着跳到视频页
  const page = await deps.get(info.url, "text/html,application/xhtml+xml", MAX_PAGE_BYTES, true);
  if (isLoginPage(page.url)) throw new LinkPreviewError("login");
  if (page.type && !/html|xml/i.test(page.type)) throw new LinkPreviewError("empty");
  const found = parsePagePreview(decodePage(page.bytes, page.type), page.url);
  if (describeLink(page.url)?.site === "bilibili") found.title = found.title.replace(/_哔哩哔哩_bilibili$/i, "");
  if (!found.title && !found.image) throw new LinkPreviewError("empty");
  return found;
}

const cacheSchema = z.object({
  version: z.literal(CACHE_VERSION),
  key: z.string(),
  title: z.string(),
  image: z.object({ path: z.string().min(1), width: z.number(), height: z.number() }),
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
  // 旧版本记下的（可能是登录页的标题）也不认，重新取
  const parsed = cacheSchema.safeParse(data);
  if (!parsed.success || parsed.data.key !== key) return undefined;
  return { title: parsed.data.title, image: parsed.data.image };
}

function failureOf(error: unknown): LinkPreviewFailure {
  if (error instanceof LinkPreviewError)
    return {
      code: error.code,
      ...(error.status !== undefined && { status: error.status }),
      ...(error.detail && { message: error.detail }),
    };
  return { code: "failed", message: error instanceof Error ? error.message : String(error) };
}

async function fetchAndStore(root: string, url: string, key: string, deps: PreviewDeps): Promise<LinkPreviewState> {
  const path = await cachePath(root, key);
  const cached = readCache(await deps.readText(path), key);
  if (cached) return { status: "ready", preview: cached };
  const found = await limited(() => findPreview(url, deps));
  const image = found.image && publicPreviewUrl(found.image)?.href;
  if (!image) return { status: "ready", preview: { title: found.title }, coverFailure: { code: "noCover" } };
  let stored: Awaited<ReturnType<typeof storeProjectImage>>;
  try {
    const cover = await limited(() => deps.get(image, "image/webp,image/png,image/jpeg", MAX_COVER_BYTES));
    stored = await storeProjectImage(root, LINK_PREVIEW_DIRECTORY, cover.bytes, found.title, deps.media);
  } catch (error) {
    // 封面下不来、是 GIF / SVG 这种存不了的格式：有标题就照样给，卡片上写封面为什么没有
    if (!found.title) throw error;
    return { status: "ready", preview: { title: found.title }, coverFailure: failureOf(error) };
  }
  const preview: LinkPreview = {
    title: found.title,
    image: { path: stored.path, width: stored.width, height: stored.height },
  };
  await deps.writeText(
    path,
    `${JSON.stringify({ version: CACHE_VERSION, key, ...preview, at: new Date().toISOString() }, null, 2)}\n`,
  );
  return { status: "ready", preview };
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

const tasks = new Map<string, Promise<LinkPreviewState>>();
const states = new Map<string, LinkPreviewState>();

function memoOf(root: string, url: string): { key: string; memo: string } | undefined {
  const key = root ? linkPreviewKey(url) : undefined;
  return key ? { key, memo: `${root}\n${key}` } : undefined;
}

/** 这个链接现在的预览，不等：没取过是 undefined */
export function linkPreviewState(root: string, url: string): LinkPreviewState | undefined {
  const found = memoOf(root, url);
  return found && states.get(found.memo);
}

function publish(root: string, url: string, memo: string, state: LinkPreviewState): LinkPreviewState {
  states.set(memo, state);
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent(LINK_PREVIEW_EVENT, { detail: { root, url } }));
  return state;
}

/**
 * 一个链接的预览：先读存在项目里的，没有再联网取。取不到不报错，给回原因。
 * 这次打开程序每个链接只取一次；retry 是用户点了重试，正在取的时候不再重复取。
 */
export function loadLinkPreview(
  root: string,
  url: string,
  deps: PreviewDeps = desktopDeps,
  options: { retry?: boolean } = {},
): Promise<LinkPreviewState | undefined> {
  const found = memoOf(root, url);
  if (!found) return Promise.resolve(undefined);
  const { key, memo } = found;
  const existing = tasks.get(memo);
  if (existing && (!options.retry || states.get(memo)?.status === "loading")) return existing;
  publish(root, url, memo, { status: "loading" });
  const task = fetchAndStore(root, url, key, deps)
    .catch((error: unknown): LinkPreviewState => ({ status: "failed", failure: failureOf(error) }))
    .then((state) => publish(root, url, memo, state));
  tasks.set(memo, task);
  return task;
}
