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
  const at = info.video && typeof time === "number" && Number.isSafeInteger(time) && time >= 0 ? time : info.time;
  return {
    kind: info.video ? "video" : "web",
    title: title.trim().slice(0, 512),
    ref: urlAtTime(page.href, at),
    ...(at !== undefined && { time: at }),
  };
}
