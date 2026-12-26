import { fetch } from "@tauri-apps/plugin-http";
import type { CreateLibraryItemFields, LibraryItemFields, LibraryItemPatch } from "./LibraryFormat";

/** 一篇论文的编号 */
export interface PaperId {
  doi?: string;
  arxiv?: string;
}

export interface RecognizedPdf {
  fields: CreateLibraryItemFields;
  /** online：联网查到的；pdf：PDF 自带的标题；none：什么都没认出来 */
  source: "online" | "pdf" | "none";
  /** 中途哪一步没成（读不了 PDF、连不上、对不上），界面要告诉用户 */
  problem?: unknown;
}

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const ARXIV_ID = String.raw`(\d{4}\.\d{4,5}|[a-z][a-z-]*(?:\.[a-z]{2})?\/\d{7})`;
const validArxivId = new RegExp(`^${ARXIV_ID}$`, "i");
// 版本号和 .pdf 可省略，编号本身不能取前缀，否则多粘一位数字就会导入另一篇论文。
const labeledArxiv = new RegExp(
  String.raw`\barxiv(?:\.org\/(?:abs|pdf|html)\/|\s*:\s*|\s+)${ARXIV_ID}(?:v\d+)?(?:\.pdf)?\/?(?![\w/-]|\.[a-z0-9])`,
  "i",
);
const bareArxiv = new RegExp(String.raw`^\s*${ARXIV_ID}(?:v\d+)?\s*$`, "i");

/** 从 PDF 开头的文字，或用户贴进来的编号、网址里，找出 DOI 和 arXiv 编号 */
export function findPaperId(text: string): PaperId {
  const arxiv = (labeledArxiv.exec(text) ?? bareArxiv.exec(text))?.[1];
  const doi = /\b10\.\d{4,9}\/[^\s"'<>]+/
    .exec(text)?.[0]
    .replace(/[.,;:)\]}]+$/, "")
    .toLowerCase();
  // arXiv 自己发的 DOI（10.48550/arXiv.2410.12345）Crossref 不收，当成 arXiv 编号
  const own = doi ? /^10\.48550\/arxiv\.(.+?)(?:v\d+)?$/.exec(doi)?.[1] : undefined;
  return own && validArxivId.test(own) ? { arxiv: arxiv ?? own } : { doi, arxiv };
}

/** 去掉标签和多余空白：Crossref 的标题、摘要里夹着 <i>、<jats:p> 这类标记 */
function tidy(value: unknown): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };
  return (typeof value === "string" || typeof value === "number" ? String(value) : "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, name: string) => entities[name])
    .replace(/\s+/g, " ")
    .trim();
}

const sourceFailure = (error: unknown) =>
  error instanceof Error &&
  ["library.lookupNetwork", "library.lookupTimeout", "library.lookupRateLimited", "library.lookupUnavailable"].includes(
    error.message,
  );

async function request<T>(
  send: (signal: AbortSignal) => Promise<Response>,
  read: (response: Response) => Promise<T>,
  timeout = 10000,
): Promise<T> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeout);
  try {
    const response = await send(stop.signal);
    if (response.ok) return await read(response);
    await response.body?.cancel();
    if (response.status === 404) throw new Error("library.lookupNotFound");
    if (response.status === 429) throw new Error("library.lookupRateLimited");
    if (response.status === 408 || response.status === 504) throw new Error("library.lookupTimeout");
    throw new Error(response.status >= 500 ? "library.lookupUnavailable" : "library.lookupNetwork");
  } catch (error) {
    if (stop.signal.aborted) throw new Error("library.lookupTimeout", { cause: error });
    if (
      error instanceof Error &&
      (sourceFailure(error) || ["library.lookupNotFound", "library.lookupNoPdf"].includes(error.message))
    )
      throw error;
    throw new Error("library.lookupNetwork", { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

const get = (url: string, timeout?: number) =>
  request(
    (signal) => fetch(url, { signal, headers: { "User-Agent": "LabWeave (https://github.com/xw-Soleil/LabWeave)" } }),
    (response) => response.text(),
    timeout,
  );

const crossrefTypes: Record<string, string> = {
  "journal-article": "期刊文章",
  "proceedings-article": "会议论文",
  "posted-content": "预印本",
  book: "书籍",
  monograph: "书籍",
  "edited-book": "书籍",
  dissertation: "学位论文",
};

function crossrefFields(work: Json, doi: string): CreateLibraryItemFields {
  const first = (value: unknown) => tidy(list(value)[0]);
  const title = first(work.title);
  if (!title) throw new Error("library.lookupNotFound");
  const date = record(work.issued ?? work.published ?? work.created)["date-parts"];
  return {
    title,
    authors: list(work.author)
      .map(record)
      .map((author) => tidy([author.given, author.family].filter(Boolean).join(" ")) || tidy(author.name))
      .filter(Boolean),
    year: tidy(list(list(date)[0])[0]),
    venue: first(work["container-title"]) || tidy(record(work.event).name),
    itemType: crossrefTypes[tidy(work.type)] ?? "其他",
    volume: tidy(work.volume),
    issue: tidy(work.issue),
    pages: tidy(work.page),
    doi,
    url: tidy(work.URL) || `https://doi.org/${doi}`,
    abstract: tidy(work.abstract).replace(/^abstract\s*/i, ""),
  };
}

async function crossref(query: string): Promise<Json> {
  return record(record(JSON.parse(await get(`https://api.crossref.org/works${query}`))).message);
}

function arxivFeedFields(id: string, feed: string): CreateLibraryItemFields {
  const doc = new DOMParser().parseFromString(feed, "application/xml");
  if (doc.documentElement.localName !== "feed" || doc.querySelector("parsererror")) {
    throw new Error("library.lookupUnavailable");
  }
  const entry = doc.getElementsByTagName("entry")[0];
  const field = (name: string) => tidy(entry?.getElementsByTagName(name)[0]?.textContent);
  // 编号不存在时，arXiv 回的是没有条目、或者一条没有发表日期的「Error」
  if (!field("title") || !field("published")) throw new Error("library.lookupNotFound");
  if (findPaperId(field("id")).arxiv?.toLowerCase() !== id.toLowerCase()) throw new Error("library.lookupUnavailable");
  return {
    title: field("title"),
    authors: [...entry.getElementsByTagName("author")]
      .map((author) => tidy(author.getElementsByTagName("name")[0]?.textContent))
      .filter(Boolean),
    year: field("published").slice(0, 4),
    venue: field("arxiv:journal_ref") || "arXiv",
    itemType: "预印本",
    doi: field("arxiv:doi").toLowerCase(),
    arxiv: id,
    url: `https://arxiv.org/abs/${id}`,
    abstract: field("summary"),
  };
}

/** 官方摘要页也提供引用元数据。只认同一篇论文，不把验证页或错误页的标题写进文献库。 */
function arxivPageFields(id: string, html: string): CreateLibraryItemFields {
  const page = new DOMParser().parseFromString(html, "text/html");
  const meta = (name: string) => tidy(page.querySelector(`meta[name="citation_${name}"]`)?.getAttribute("content"));
  const title = meta("title");
  const year = meta("date").slice(0, 4);
  const pageId = meta("arxiv_id").replace(/v\d+$/i, "");
  if (!title || !/^\d{4}$/.test(year) || pageId.toLowerCase() !== id.toLowerCase()) {
    throw new Error("library.lookupUnavailable");
  }
  return {
    title,
    authors: [...page.querySelectorAll('meta[name="citation_author"]')]
      .map((author) => tidy(author.getAttribute("content")).replace(/^([^,]+),\s*([^,]+)$/, "$2 $1"))
      .filter(Boolean),
    year,
    venue: tidy(page.querySelector("td.jref")?.textContent) || "arXiv",
    itemType: "预印本",
    doi: meta("doi").toLowerCase(),
    arxiv: id,
    url: `https://arxiv.org/abs/${id}`,
    abstract: meta("abstract"),
  };
}

async function fromArxiv(id: string): Promise<CreateLibraryItemFields> {
  if (!validArxivId.test(id)) throw new Error("library.lookupNoId");
  try {
    const feed = await get(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`, 6000);
    return arxivFeedFields(id, feed);
  } catch (error) {
    if (!sourceFailure(error)) throw error;
    return arxivPageFields(id, await get(`https://arxiv.org/abs/${id}`));
  }
}

type PaperLookup = { fields: CreateLibraryItemFields; pdfUrls: string[] };

export async function lookupPaperForImport(id: PaperId): Promise<PaperLookup> {
  if (id.arxiv) return { fields: await fromArxiv(id.arxiv), pdfUrls: [] };
  if (!id.doi) throw new Error("library.lookupNoId");
  const work = await crossref(`/${encodeURIComponent(id.doi)}`);
  const pdfUrls = list(work.link)
    .map(record)
    .filter(
      (link) =>
        /^application\/pdf\b/i.test(tidy(link["content-type"])) || /(?:\.pdf|\/e?pdf)(?:$|[/?#])/i.test(tidy(link.URL)),
    )
    .map((link) => tidy(link.URL));
  return { fields: crossrefFields(work, id.doi), pdfUrls };
}

export async function lookupPaper(id: PaperId): Promise<CreateLibraryItemFields> {
  return (await lookupPaperForImport(id)).fields;
}

/** 只留字母和数字再比：PDF 里的标题会断行、带连字符、用连字（ﬁ） */
const plain = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

export function matchingPapers<T extends LibraryItemFields>(items: T[], fields: CreateLibraryItemFields): T[] {
  const ids = (paper: CreateLibraryItemFields) => findPaperId(`${paper.doi ?? ""} arXiv:${paper.arxiv ?? ""}`);
  const incoming = ids(fields);
  const title = plain(fields.title ?? "");
  const byId: T[] = [];
  const byTitle: T[] = [];
  for (const item of items) {
    if (item.trashed) continue;
    const existing = ids(item);
    if (incoming.doi && existing.doi && incoming.doi !== existing.doi) continue;
    if (incoming.arxiv && existing.arxiv && incoming.arxiv.toLowerCase() !== existing.arxiv.toLowerCase()) continue;
    if ((incoming.doi && existing.doi) || (incoming.arxiv && existing.arxiv)) byId.push(item);
    else if (title && title === plain(item.title)) byTitle.push(item);
  }
  return byId.length ? byId : byTitle;
}

/** PDF 自带的「标题」常常是排版软件留下的文件名，这种不能用 */
const usableTitle = (title: string) =>
  title.trim().length < 4 || /\.(pdf|docx?|dvi|tex|indd)$|^microsoft word|^untitled/i.test(title.trim())
    ? ""
    : title.trim();

/**
 * 导入 PDF 时认出它是哪篇，和 Zotero 的「抓取元数据」一个意思：
 * 在本机读开头两页找 DOI 或 arXiv 编号，拿编号联网查（PDF 内容不上传）；
 * 编号不够时用 PDF 自带的标题查，只接受标题相符的唯一结果。
 */
export async function recognizePdf(path: string): Promise<RecognizedPdf> {
  let head = { text: "", title: "", author: "" };
  let problem: unknown;
  try {
    head = await (await import("./PdfTools")).readPdfHead(path);
  } catch (error) {
    // 加密、损坏的 PDF 读不出文字，但照样可以导入，原因交给界面提示
    problem = error;
  }
  let id = findPaperId(head.text);
  const title = usableTitle(head.title);
  if (id.arxiv || id.doi) {
    try {
      const fields = await lookupPaper(id);
      // 第一页偶尔会出现别的文献的 DOI：标题在这篇 PDF 开头找不到，就不采用
      const onlineTitle = plain(fields.title ?? "");
      if (
        id.arxiv ||
        (onlineTitle && (plain(title) === onlineTitle || plain(head.text).includes(onlineTitle.slice(0, 30))))
      )
        return { fields, source: "online" };
      id = {};
      problem = new Error("library.lookupMismatch");
    } catch (error) {
      problem = error;
    }
  }
  // 有些 PDF 把本地文件路径写进标题栏，这类值只留在本机。
  const searchTitle = plain(title) && title.length <= 500 && !/^(?:[a-z]:[\\/]|[\\/]|file:)/i.test(title);
  if (searchTitle && !sourceFailure(problem)) {
    try {
      const results = await crossref(`?query.bibliographic=${encodeURIComponent(title)}&rows=5`);
      const matches = list(results.items)
        .map(record)
        .filter((work) => plain(tidy(list(work.title)[0])) === plain(title) && typeof work.DOI === "string");
      if (matches.length === 1) {
        const doi = findPaperId(tidy(matches[0].DOI)).doi;
        if (doi) return { fields: crossrefFields(matches[0], doi), source: "online" };
      }
      problem ??= new Error("library.lookupNotFound");
    } catch (error) {
      problem = error;
    }
  }
  return {
    fields: {
      title,
      authors: title
        ? head.author
            .split(/\s*(?:;|,|\band\b)\s*/)
            .map((name) => name.trim())
            .filter(Boolean)
        : [],
      ...id,
    },
    source: title ? "pdf" : "none",
    problem,
  };
}

/**
 * 给库里已有的一篇联网查信息。先用它自己登记的编号：有 DOI 用 DOI（正式发表的版本信息更全），
 * Crossref 不收这个 DOI 时再用 arXiv 编号；两个都没登记，就读它的 PDF 找编号。
 */
export async function lookupItem(item: {
  doi?: string;
  arxiv?: string;
  pdfPath?: string;
}): Promise<CreateLibraryItemFields> {
  const id = findPaperId(`${item.doi ?? ""} ${item.arxiv ? `arXiv:${item.arxiv}` : ""}`);
  if (id.doi) {
    const found = await lookupPaper({ doi: id.doi }).catch((error: unknown) => {
      if (id.arxiv && error instanceof Error && error.message === "library.lookupNotFound") return undefined;
      throw error;
    });
    if (found) return found;
  }
  if (id.arxiv) return fromArxiv(id.arxiv);
  if (!item.pdfPath) throw new Error("library.lookupNoIdItem");
  const found = await recognizePdf(item.pdfPath);
  if (found.source !== "online") throw found.problem ?? new Error("library.lookupNoIdItem");
  return found.fields;
}

const REPLACEABLE = ["title", "authors", "year", "venue", "itemType", "volume", "issue", "pages"] as const;
const FILL_ONLY = ["doi", "arxiv", "url", "abstract"] as const;

/**
 * 查回来的信息和这篇现有的比一遍，分成两堆：
 * fill 是现在空着、可以直接补上的；replace 是两边都有但不一样的，要问过用户才改。
 * 查回来是空的不算，补全不会清掉已有的内容。编号、网址、摘要只补不改。
 */
export function lookupChanges(
  item: LibraryItemFields,
  found: CreateLibraryItemFields,
): { fill: LibraryItemPatch; replace: LibraryItemPatch } {
  const fill: Record<string, unknown> = {};
  const replace: Record<string, unknown> = {};
  // 「其他」是建条目时的默认类型，等于没填
  const blank = (field: string, value: unknown) =>
    !(Array.isArray(value) ? value.length : value) || (field === "itemType" && value === "其他");
  // arXiv 查回来的「预印本 / arXiv」只用来补空：已经登记了发表在哪的，不退回成预印本
  const weak = (field: string, value: unknown) =>
    (field === "itemType" && value === "预印本") || (field === "venue" && value === "arXiv");
  // 只差大小写、空格、标点的不算不一样
  const same = (a: unknown, b: unknown) => plain([a].flat().join(" ")) === plain([b].flat().join(" "));
  for (const field of [...REPLACEABLE, ...FILL_ONLY]) {
    const next = found[field];
    if (blank(field, next)) continue;
    if (blank(field, item[field])) fill[field] = next;
    else if ((REPLACEABLE as readonly string[]).includes(field) && !weak(field, next) && !same(item[field], next))
      replace[field] = next;
  }
  return { fill, replace };
}

async function fetchPdf(url: string, signal: AbortSignal): Promise<Response> {
  for (let redirects = 0; redirects <= 5; redirects++) {
    const target = new URL(url);
    if (target.protocol === "http:") target.protocol = "https:";
    const host = target.hostname.toLowerCase().replace(/\.$/, "");
    if (
      target.protocol !== "https:" ||
      target.username ||
      target.password ||
      target.port ||
      !host.includes(".") ||
      /(?:^|\.)(?:localhost|local|internal|lan|home\.arpa)$|\.\d+$/.test(host)
    ) {
      throw new Error("library.lookupNoPdf");
    }
    const response = await fetch(target.href, {
      signal,
      headers: { Accept: "application/pdf" },
      maxRedirections: 0,
      redirect: "manual",
    });
    if ([401, 403, 404, 406, 410].includes(response.status)) {
      await response.body?.cancel();
      throw new Error("library.lookupNoPdf");
    }
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location) break;
    url = new URL(location, target).href;
  }
  throw new Error("library.lookupNoPdf");
}

async function downloadPdf(url: string): Promise<Uint8Array> {
  const bytes = await request(
    (signal) => fetchPdf(url, signal),
    async (response) => new Uint8Array(await response.arrayBuffer()),
    60000,
  );
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw new Error("library.lookupNoPdf");
  return bytes;
}

export async function downloadArxivPdf(id: string): Promise<Uint8Array> {
  if (!validArxivId.test(id)) throw new Error("library.lookupNoId");
  return downloadPdf(`https://arxiv.org/pdf/${id}`);
}

export async function downloadPaperPdf({ fields, pdfUrls }: PaperLookup) {
  if (fields.arxiv) return downloadArxivPdf(fields.arxiv);
  if (!fields.doi) throw new Error("library.lookupNoId");
  const resolver = `https://doi.org/${fields.doi.split("/").map(encodeURIComponent).join("/")}`;
  let problem: unknown;
  for (const url of [...new Set([...pdfUrls, resolver])]) {
    try {
      return await downloadPdf(url);
    } catch (error) {
      problem = error;
    }
  }
  throw problem;
}
