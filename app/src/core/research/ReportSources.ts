import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { lstat, readFile } from "@tauri-apps/plugin-fs";

export type ReportProvider = "codex" | "claude";
export type ReportExtra = {
  kind: ReportProvider | "data";
  label: string;
  text: string;
  extension?: "csv" | "tsv" | "json" | "txt" | "log";
};
export type ReportSession = { id: string; title: string; modified: number };
export type ReportMessages = { messages: { role: "user" | "assistant"; text: string }[]; partial: boolean };
export const MAX_EXTRA = 32000;
export const MAX_TOTAL = 96000;
export const MAX_SOURCES = 8;

const idPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export function sessionId(value: string) {
  const id = value
    .trim()
    .replace(/^codex:\/\/threads\//i, "")
    .replace(/^claude\s+(?:--resume|-r)\s+/i, "")
    .replace(/^["']|["']$|\/$/g, "");
  return idPattern.test(id) ? id.toLowerCase() : undefined;
}

export const listSessions = (provider: ReportProvider) => invoke<ReportSession[]>("list_report_sessions", { provider });
export const readSession = (provider: ReportProvider, id: string) =>
  invoke<ReportMessages>("read_report_session", { provider, id });

export async function selectReportData(title: string): Promise<ReportExtra | undefined> {
  const extensions = ["csv", "tsv", "json", "txt", "log"] as const;
  const path = await open({
    title,
    multiple: false,
    directory: false,
    filters: [{ name: "CSV, TSV, JSON, TXT, LOG", extensions: [...extensions] }],
  });
  if (!path) return;
  const label = path.split(/[\\/]/).at(-1)!;
  const extension = extensions.find((value) => label.toLowerCase().endsWith("." + value));
  if (!extension) throw new Error("file");
  const info = await lstat(path);
  if (!info.isFile || info.isSymlink) throw new Error("file");
  if (info.size > 2 * 1024 * 1024) throw new Error("size");
  const bytes = await readFile(path);
  if (bytes.length !== info.size || bytes.includes(0)) throw new Error("file");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (!text.trim()) throw new Error("empty");
  return { kind: "data", label, text, extension };
}

// 只用作本地提示。命中后用户可以在预览里删掉敏感字段，避免把会话中的凭据交给模型。
export function checkExtra(extra: ReportExtra, others: ReportExtra[]) {
  if (!extra.label.trim() || !extra.text.trim()) return "blank";
  if (extra.label.length > 160) return "longTitle";
  if (
    extra.text.length > MAX_EXTRA ||
    others.reduce((n, item) => n + item.text.length, 0) + extra.text.length > MAX_TOTAL
  )
    return "long";
  if (others.length >= MAX_SOURCES) return "maximum";
  if (others.some((item) => item.text === extra.text)) return "duplicate";
  if (
    /(?:\b(?:sk-[a-z\d_-]{20,}|gh[pousr]_[a-z\d]{25,}|github_pat_[a-z\d_]{20,})|-----BEGIN [^-\n]*PRIVATE KEY-----|Bearer\s+[a-z\d._-]{16,}|(?:api[_-]?key|access[_-]?token|password)["']?\s*[:=]\s*["']?[^\s"']{8,})/i.test(
      extra.label + "\n" + extra.text,
    )
  )
    return "sensitive";
  if (extra.extension === "json") {
    try {
      JSON.parse(extra.text);
    } catch {
      return "json";
    }
  }
}
