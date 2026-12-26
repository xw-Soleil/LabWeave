import type { Inspiration, InspirationSource } from "./Inspiration";

/** 只用于展示。没有手写标题时，优先显示确认过的标题或出处，再取一行图片文字。 */
export function inspirationCaption(item: Inspiration): string {
  const image = item.images[0];
  const value =
    item.text.trim() ||
    item.insight?.title ||
    image?.source?.title ||
    item.source?.title ||
    image?.ocr?.trim() ||
    image?.alt?.trim().replace(/^OCR\s*[:：]\s*/i, "") ||
    item.links[0]?.title ||
    item.links[0]?.url ||
    image?.source?.ref ||
    item.source?.ref ||
    "";
  return value.split(/\r?\n/, 1)[0].slice(0, 160);
}

/*
 * 灵感卡片上的链接：只看网址本身认出是哪个网站、是不是视频、带没带时间点，不联网。
 * 网站名在界面上按 site 翻译（inspiration.sites.*），这里只给代号和跟在后面的那一小段。
 */

export type LinkSite =
  | "bilibili"
  | "bilibiliShort"
  | "youtube"
  | "douyin"
  | "ixigua"
  | "vimeo"
  | "zhihu"
  | "xiaohongshu"
  | "weibo"
  | "x"
  | "reddit"
  | "v2ex"
  | "hackerNews"
  | "stackOverflow"
  | "github"
  | "wechat"
  | "arxiv"
  | "doi"
  | "openreview"
  | "web";

/** 同一个网站下的细分：知乎的问题 / 回答 / 文章，GitHub 的 Issue / 讨论 / PR */
export type LinkVariant = "question" | "answer" | "article" | "issue" | "discussion" | "pull";

export interface LinkInfo {
  url: string;
  site: LinkSite;
  variant?: LinkVariant;
  video: boolean;
  /** 跟在网站名后面的那一小段：BV 号、仓库名、论文编号；一般网页是域名加简短路径 */
  detail: string;
  /** 网址里带的视频时间点，单位秒 */
  time?: number;
  /** arXiv、DOI：可以加到文献库 */
  paper: boolean;
}

const VIDEO_SITES = new Set<LinkSite>(["bilibili", "bilibiliShort", "youtube", "douyin", "ixigua", "vimeo"]);

/** 只认 http 和 https；别的（file:、javascript:、本机地址的写法）一律不算链接 */
export function parseWebUrl(text: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    // 不是网址
    return undefined;
  }
  return url.protocol === "http:" || url.protocol === "https:" ? url : undefined;
}

const onHost = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** `%` 写坏了的网址（`%zz`、末尾单个 `%`）解码会抛 URIError，这时照原样显示 */
function decodeOrRaw(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch (error) {
    if (error instanceof URIError) return text;
    throw error;
  }
}

/** 秒数写成 1:23、1:02:03 */
export function formatVideoTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** 认 83、83s、1:23、1:02:03、1m23s、1h2m3s；认不出给 undefined */
export function parseVideoTime(value: string): number | undefined {
  const text = value.trim().toLowerCase();
  if (!text) return undefined;
  if (/^\d+(?:\.\d+)?s?$/.test(text)) return Math.floor(Number.parseFloat(text));
  const clock = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(text);
  if (clock) {
    const [a, b, c] = clock.slice(1).map((part) => (part === undefined ? undefined : Number(part)));
    if (c === undefined) return b! < 60 ? a! * 60 + b! : undefined;
    return b! < 60 && c < 60 ? a! * 3600 + b! * 60 + c : undefined;
  }
  const units = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (!units) return undefined;
  const [h = 0, m = 0, s = 0] = units.slice(1).map((part) => Number(part ?? 0));
  return h * 3600 + m * 60 + s;
}

function shortPath(url: URL): string {
  const host = url.hostname.replace(/^www\./, "");
  const segments = url.pathname.split("/").filter(Boolean);
  if (!segments.length) return host;
  return `${host}/${segments[0].length > 24 ? `${segments[0].slice(0, 24)}…` : segments[0]}${segments.length > 1 ? "/…" : ""}`;
}

/** 认出一个网址是哪个网站；不是 http / https 的给 undefined */
export function describeLink(text: string): LinkInfo | undefined {
  const url = parseWebUrl(text);
  if (!url) return undefined;
  const host = url.hostname.toLowerCase();
  const path = url.pathname.split("/").filter(Boolean);
  const query = url.searchParams;
  let site: LinkSite = "web";
  let variant: LinkVariant | undefined;
  let detail = shortPath(url);
  let time: number | undefined;

  if (onHost(host, "bilibili.com")) {
    site = "bilibili";
    const bv = path.find((part) => /^BV[0-9A-Za-z]{10}$/.test(part)) ?? path.find((part) => /^av\d+$/i.test(part));
    if (bv) detail = bv;
    time = parseVideoTime(query.get("t") ?? "");
  } else if (onHost(host, "b23.tv")) {
    // 短链接要联网才展得开，不展
    site = "bilibiliShort";
    detail = "";
  } else if (onHost(host, "youtube.com") || onHost(host, "youtu.be")) {
    site = "youtube";
    const id = onHost(host, "youtu.be")
      ? path[0]
      : (query.get("v") ?? (path[0] === "shorts" || path[0] === "live" ? path[1] : undefined));
    if (id) detail = id;
    time = parseVideoTime(query.get("t") ?? query.get("start") ?? "");
  } else if (onHost(host, "douyin.com")) site = "douyin";
  else if (onHost(host, "ixigua.com")) site = "ixigua";
  else if (onHost(host, "vimeo.com")) {
    site = "vimeo";
    time = parseVideoTime(/(?:^|&)t=([^&]+)/.exec(url.hash.slice(1))?.[1] ?? "");
  } else if (onHost(host, "zhihu.com")) {
    site = "zhihu";
    if (onHost(host, "zhuanlan.zhihu.com") || path[0] === "p") variant = "article";
    else if (path[0] === "question") variant = path[2] === "answer" ? "answer" : "question";
    detail = "";
  } else if (onHost(host, "xiaohongshu.com") || onHost(host, "xhslink.com")) {
    site = "xiaohongshu";
    detail = "";
  } else if (onHost(host, "weibo.com") || onHost(host, "weibo.cn")) {
    site = "weibo";
    detail = "";
  } else if (onHost(host, "x.com") || onHost(host, "twitter.com")) {
    site = "x";
    detail = path[0] && path[0] !== "i" ? `@${path[0]}` : "";
  } else if (onHost(host, "reddit.com")) {
    site = "reddit";
    detail = path[0] === "r" && path[1] ? `r/${path[1]}` : "";
  } else if (onHost(host, "v2ex.com")) {
    site = "v2ex";
    detail = "";
  } else if (host === "news.ycombinator.com") {
    site = "hackerNews";
    detail = "";
  } else if (onHost(host, "stackoverflow.com")) {
    site = "stackOverflow";
    detail = "";
  } else if (host === "github.com" && path.length >= 2) {
    site = "github";
    const kinds: Record<string, LinkVariant> = { issues: "issue", discussions: "discussion", pull: "pull" };
    variant = kinds[path[2] ?? ""];
    detail = `${path[0]}/${path[1]}${variant && /^\d+$/.test(path[3] ?? "") ? `#${path[3]}` : ""}`;
  } else if (host === "mp.weixin.qq.com") {
    site = "wechat";
    detail = "";
  } else if (onHost(host, "arxiv.org") && (path[0] === "abs" || path[0] === "pdf") && path[1]) {
    site = "arxiv";
    detail = path
      .slice(1)
      .join("/")
      .replace(/\.pdf$/i, "")
      .replace(/v\d+$/, "");
  } else if ((host === "doi.org" || host === "dx.doi.org") && /^10\.\d{4,9}$/.test(path[0] ?? "")) {
    site = "doi";
    detail = decodeOrRaw(path.join("/"));
  } else if (onHost(host, "openreview.net")) {
    site = "openreview";
    detail = "";
  }

  return {
    url: url.href,
    site,
    ...(variant && { variant }),
    video: VIDEO_SITES.has(site),
    detail,
    ...(time !== undefined && { time }),
    paper: site === "arxiv" || site === "doi",
  };
}

/** 视频从某个时间点开始播的网址；不是认得的视频网站就原样给回 */
export function urlAtTime(text: string, seconds: number | undefined): string {
  const info = describeLink(text);
  const url = parseWebUrl(text);
  if (!info || !url || seconds === undefined) return text;
  const whole = Math.max(0, Math.floor(seconds));
  if (info.site === "bilibili") url.searchParams.set("t", String(whole));
  else if (info.site === "youtube") {
    url.searchParams.delete("start");
    url.searchParams.set("t", `${whole}s`);
  } else if (info.site === "vimeo") url.hash = `t=${whole}s`;
  else return text;
  return url.href;
}

/** 网站名的文案键（inspiration.sites 下）：知乎、GitHub 再按问题 / 回答、Issue / PR 细分 */
export const siteKey = (info: Pick<LinkInfo, "site" | "variant">) =>
  info.variant ? `${info.site}_${info.variant}` : info.site;

/** 卡片、白板备注上出处的写法：加粗的名字、跟在后面的一小段、页码或时间点、点了打开哪里 */
export interface SourceSummary {
  name: string;
  detail: string;
  /** 「第 3 页」「12:34」 */
  time: string;
  /** 网页、视频：打开的网址（视频带上时间点） */
  href?: string;
  /** arXiv、DOI：可以加到文献库 */
  paper: boolean;
}

/** t 收 inspiration 下面的键 */
export function describeSource(
  source: InspirationSource,
  t: (key: string, options?: Record<string, unknown>) => string,
): SourceSummary {
  const page = source.page === undefined ? "" : t("page", { n: source.page });
  const time = source.time === undefined ? page : formatVideoTime(source.time);
  if (source.kind === "web" || source.kind === "video") {
    const info = describeLink(source.ref);
    if (!info) return { name: source.title || source.ref, detail: "", time, paper: false };
    const site = t(`sites.${siteKey(info)}`);
    const name = source.title || site;
    return {
      name,
      detail: source.title ? site : info.detail,
      time,
      href: urlAtTime(info.url, source.time),
      paper: info.paper,
    };
  }
  if (source.kind === "ai" || source.kind === "other")
    return { name: t(`sourceKinds.${source.kind}`), detail: source.title, time, paper: false };
  return { name: source.title || source.ref.split("/").at(-1) || "", detail: "", time, paper: false };
}

// 中文里常常不空格就接着写字，遇到中文标点就算网址结束了
const URL_PATTERN = /https?:\/\/[^\s<>"'“”‘’「」『』（）【】《》。，；：！？、]+/gi;

/** 一段文字里所有的 http / https 网址，带在原文里的位置；句末的标点不算进网址 */
export function findUrls(text: string): { url: string; start: number; end: number }[] {
  const found: { url: string; start: number; end: number }[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    let url = match[0];
    // 句末的标点；括号只在网址里没有对应的左括号时才算标点
    while (/[.,;:!?。，；：！？、…]$/.test(url) || (url.endsWith(")") && !url.includes("("))) url = url.slice(0, -1);
    if (!parseWebUrl(url)) continue;
    found.push({ url, start: match.index, end: match.index + url.length });
  }
  return found;
}
