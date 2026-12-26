import type { InspirationSource } from "./Inspiration";
import { describeLink, parseWebUrl, urlAtTime } from "./InspirationLinks";

/** 仅处理完整的 B 站分享行，不吞掉网址前后用户自己写的话。 */
export function biliShare(text: string) {
  const match = /^(?:【([^\r\n]{1,512})】\s*)?(https?:\/\/[^\s【】]+)$/i.exec(text.trim().replace(/\\([:.])/g, "$1"));
  if (!match) return;
  const page = parseWebUrl(match[2]);
  if (!page || page.username || page.password || !/(^|\.)bilibili\.com$/i.test(page.hostname)) return;
  if (!/^\/video\/(?:BV[\da-z]{10}|av\d+)\/?$/i.test(page.pathname)) return;
  for (const name of [...page.searchParams.keys()]) {
    if (/^(utm_.*|vd_source|share_source|spm_id_from|share_medium|share_session_id)$/i.test(name))
      page.searchParams.delete(name);
  }
  return { title: match[1]?.trim() || "", url: page.href };
}

export function browserClipSource(plain: string): InspirationSource | undefined {
  const text = plain?.replace(/\r\n/g, "\n");
  if (!text?.startsWith("LabWeave/1\n") || text.length > 20000) return;
  let value: unknown;
  try {
    value = JSON.parse(text.slice(text.indexOf("\n") + 1));
  } catch {
    return;
  }
  if (!value || typeof value !== "object") return;
  const { url, title, time } = value as Record<string, unknown>;
  if (typeof url !== "string" || url.length > 8192 || typeof title !== "string") return;
  return safeWebSource(url, title, time);
}

function safeWebSource(url: string, title: string, time?: unknown): InspirationSource | undefined {
  const page = parseWebUrl(url);
  if (!page || page.username || page.password) return;
  const fragment = new URLSearchParams(page.hash.slice(1).replace(/[?#]/g, "&"));
  for (const key of [...page.searchParams.keys(), ...fragment.keys()]) {
    if (
      /^(access_token|refresh_token|id_token|auth|token|password|secret|api_key|signature|x-amz-signature)$/i.test(key)
    )
      return;
  }
  const info = describeLink(page.href);
  if (!info) return;
  const at =
    info.video && typeof time === "number" && Number.isSafeInteger(time) && time >= 0
      ? time
      : Number.isSafeInteger(info.time)
        ? info.time
        : undefined;
  return {
    kind: info.video ? "video" : "web",
    title: title.trim().slice(0, 512),
    ref: urlAtTime(page.href, at),
    ...(at !== undefined && { time: at }),
  };
}

export function desktopSource(title: string, reference: string, page?: number): InspirationSource | undefined {
  title = title.trim().slice(0, 512);
  if (/^\/(?!\/).+\.pdf$/i.test(reference) && !reference.includes("\\") && !reference.includes("\0")) {
    return {
      kind: "pdf",
      title: title || reference.split("/").at(-1)!,
      ref: reference,
      ...(page && Number.isSafeInteger(page) && page > 0 ? { page } : {}),
    };
  }
  const fallback: InspirationSource | undefined = title ? { kind: "other", title, ref: "" } : undefined;
  if (!reference || reference.length > 8192) return fallback;
  const url = parseWebUrl(reference);
  if (!url || url.username || url.password) return fallback;
  // A desktop player document is not a shareable link. Keep only the public video and part.
  if (url.hostname === "bilipc.bilibili.com") {
    const bv = url.searchParams.get("bvid") ?? "";
    if (url.pathname !== "/player.html" || url.searchParams.get("type") !== "ugc" || !/^BV[\da-zA-Z]{10}$/.test(bv))
      return fallback;
    const part = url.searchParams.get("page") ?? "";
    const query = /^[1-9]\d{0,5}$/.test(part) ? "?p=" + part : "";
    return safeWebSource("https://www.bilibili.com/video/" + bv + "/" + query, title);
  }
  const clean = biliShare(reference)?.url ?? reference;
  return safeWebSource(clean, title) ?? fallback;
}
