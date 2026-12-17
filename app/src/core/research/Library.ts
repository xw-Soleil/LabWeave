import { Settings } from "@/core/service/Settings";
import { invoke } from "@tauri-apps/api/core";
import { copyFile, exists, lstat, mkdir, open, readDir, readFile, remove, rename } from "@tauri-apps/plugin-fs";
import i18next from "i18next";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { noteLibraryItem } from "./ActivityLog";
import { documentKey, documentPath } from "./DocumentFile";
import {
  createLibraryNote,
  libraryExtra,
  libraryMetadata,
  libraryStatuses,
  makeLibraryKey,
  parseLibraryYaml,
  splitLibraryNote,
  updateLibraryNote,
  validateLibraryPatch,
  type CreateLibraryItemFields,
  type LibraryItemFields,
  type LibraryItemPatch,
  type ReadStatus,
} from "./LibraryFormat";
import { lookupChanges, matchingPapers } from "./LibraryLookup";

export type { CreateLibraryItemFields, LibraryItemFields, LibraryItemPatch, ReadStatus } from "./LibraryFormat";

export interface LibraryItem extends LibraryItemFields {
  key: string;
  dir: string;
  notePath: string;
  pdfPath?: string;
  translations: { dual?: string; mono?: string };
  annotationsPath?: string;
  extra: Record<string, unknown>;
  frontmatter?: Record<string, unknown>;
}

export interface LibraryItemError {
  key: string;
  notePath: string;
  code: string;
}

export interface LibrarySnapshot {
  root: string;
  manifest?: { path: string; bytes: Uint8Array };
  collections: string[];
  zoteroCollections?: Record<string, string>;
  items: LibraryItem[];
  errors: LibraryItemError[];
}

export interface LibraryFilter {
  search?: string;
  collection?: string;
  /** 「仅本级」：只要直接放在 collection 里的文献，不算它子分类里的 */
  direct?: boolean;
  tags?: string[];
  status?: ReadStatus;
  unfiled?: boolean;
  /** Defaults to false; "all" includes both active and trashed items. */
  trashed?: boolean | "all";
}

export interface LibrarySort {
  key: "title" | "authors" | "year" | "status" | "added";
  direction: "asc" | "desc";
}

export interface LibraryCounts {
  byStatus: Record<ReadStatus, number>;
  byCollection: Record<string, number>;
  byTag: Record<string, number>;
  unfiled: number;
  trashed: number;
  /** Active items only, matching the plugin's "all" view. */
  total: number;
}

export interface LibraryState {
  snapshot: LibrarySnapshot | null;
  loading: boolean;
  error: Error | null;
  /** 切回窗口、鼠标移进文献库时合并短时间内的检查。 */
  checkForChanges: () => Promise<void>;
  /** 自己改完后立即检查，只重读修改时间变了的条目。 */
  refresh: () => Promise<void>;
  /** 整个重读一遍，给「刷新」按钮用 */
  reloadAll: () => Promise<void>;
}

const itemsName = "条目";
const concurrency = 8;
let authorization: { setting: string; canonical?: string; task: Promise<string> } | undefined;
const writes = new Map<string, Promise<unknown>>();
/** 关闭文献库再打开时先显示读好的内容，再在后台比一遍修改时间。 */
let kept: { root: string; snapshot: LibrarySnapshot; stamps: LibraryStamps } | undefined;
/** 启动后正在预读的那一次（见 preloadLibrary）。这时打开文献库就等它读完，不另读一遍 */
let warming: { root: string; done: Promise<void> } | undefined;

/** 文件名看起来是译文（.zh / .mono / .dual / 译，或 zh- 开头） */
export const isTranslatedName = (name: string) =>
  /([-_.](mono|dual)|译|[-_.]zh)\.[^.]+$/i.test(name) || /^(zh|zht|ch)-/i.test(name);

function errorCode(error: unknown, fallback: string): Error {
  return error instanceof Error && error.message.startsWith("library.") ? error : new Error(fallback, { cause: error });
}

function absolutePath(path: string): string {
  if (path.includes("\0") || !/^(?:\/|[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/i.test(path)) {
    throw new Error("library.pathNotAllowed");
  }
  return documentPath(path);
}

function safeName(name: string): string {
  if (
    !name ||
    name === "." ||
    name === ".." ||
    name.length > 200 ||
    /[. ]$/.test(name) ||
    // eslint-disable-next-line no-control-regex -- Reject path separators, device names and alternate streams on both OSes.
    /[\\/:*?"<>|\u0000-\u001f\u007f]/.test(name) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\.|$)/i.test(name)
  ) {
    throw new Error("library.pathNotAllowed");
  }
  return name;
}

function itemPaths(root: string, key: string) {
  safeName(key);
  if (key.startsWith(".")) throw new Error("library.pathNotAllowed");
  const dir = `${root.replace(/\/$/, "")}/${itemsName}/${key}`;
  return { dir, notePath: `${dir}/${key}.md` };
}

export async function authorizeLibrary(root: string): Promise<string> {
  const setting = Settings.literatureLibraryPath;
  if (!setting) throw new Error("library.notConfigured");
  const input = absolutePath(root);
  const configured = absolutePath(setting);
  const current = authorization?.setting === setting ? authorization : undefined;
  if (
    documentKey(input) !== documentKey(configured) &&
    (!current?.canonical || documentKey(input) !== documentKey(current.canonical))
  ) {
    throw new Error("library.pathNotAllowed");
  }
  if (!current) {
    const next = { setting, canonical: undefined as string | undefined, task: Promise.resolve("") };
    next.task = invoke<string>("authorize_research_project", { path: configured }).then((path) => {
      next.canonical = absolutePath(path);
      return next.canonical;
    });
    authorization = next;
  }
  try {
    const canonical = await authorization!.task;
    if (Settings.literatureLibraryPath !== setting) throw new Error("library.pathNotAllowed");
    const info = await lstat(canonical);
    if (!info.isDirectory || info.isSymlink) throw new Error("library.pathNotAllowed");
    return canonical;
  } catch (cause) {
    if (authorization?.setting === setting) authorization = undefined;
    throw errorCode(cause, "library.unavailable");
  }
}

/** The fs scope may also cover opened projects, so check each component inside this library. */
export async function checkedPath(root: string, path: string, missingLeaf = false): Promise<string> {
  const normalized = absolutePath(path);
  const prefix = `${root.replace(/\/$/, "")}/`;
  if (!documentKey(normalized).startsWith(documentKey(prefix).replace(/\/$/, "") + "/")) {
    throw new Error("library.pathNotAllowed");
  }
  let current = root;
  const parts = normalized.slice(prefix.length).split("/");
  for (const [index, part] of parts.entries()) {
    safeName(part);
    if (missingLeaf && index === parts.length - 1) {
      const entry = (await readDir(current)).find(
        (entry) => documentKey(`${current}/${entry.name}`) === documentKey(normalized),
      );
      if (!entry) return normalized;
      if (entry.isSymlink) throw new Error("library.pathNotAllowed");
    }
    current = `${current.replace(/\/$/, "")}/${part}`;
    const info = await lstat(current);
    if (info.isSymlink || (index < parts.length - 1 && !info.isDirectory)) throw new Error("library.pathNotAllowed");
  }
  return normalized;
}

async function readHeader(path: string): Promise<Record<string, unknown>> {
  // 整篇一次读完：按行读每行都要和系统来回一次，一篇四五十行，整库要多等大半秒
  return parseLibraryYaml(splitLibraryNote(await readFile(path)).yaml).values;
}

async function readItem(root: string, key: string): Promise<LibraryItem> {
  const { dir, notePath } = itemPaths(root, key);
  await checkedPath(root, notePath);
  const [values, entries] = await Promise.all([readHeader(notePath), readDir(dir)]);
  const files = entries.filter((entry) => entry.isFile && !entry.isSymlink).map((entry) => safeName(entry.name));
  const pdfs = files.filter((name) => /\.pdf$/i.test(name)).sort((a, b) => a.localeCompare(b));
  const declared = typeof values.pdf === "string" && values.pdf.trim() ? safeName(values.pdf.trim()) : undefined;
  const original = pdfs.find((name) => !isTranslatedName(name));
  // 「pdf」里登记的是译文、原文又在旁边时仍打开原文，和 Zotero 一样
  const pdf =
    (declared && pdfs.includes(declared) && !(original && isTranslatedName(declared)) ? declared : undefined) ??
    original ??
    pdfs[0];
  const dual = pdfs.find((name) => /[-_.]dual\.pdf$/i.test(name));
  const mono = pdfs.find((name) => /[-_.]mono\.pdf$/i.test(name));
  const annotations = pdf?.replace(/\.pdf$/i, ".annotations.json");
  return {
    key,
    dir,
    notePath,
    ...libraryMetadata(values, key),
    pdfPath: pdf ? `${dir}/${pdf}` : undefined,
    translations: { dual: dual ? `${dir}/${dual}` : undefined, mono: mono ? `${dir}/${mono}` : undefined },
    annotationsPath: annotations && files.includes(annotations) ? `${dir}/${annotations}` : undefined,
    extra: libraryExtra(values),
    frontmatter: values,
  };
}

export async function readManifest(root: string) {
  const manifests = (await readDir(root)).filter((entry) => /\.litlib$/i.test(entry.name));
  if (manifests.length !== 1)
    throw new Error(manifests.length ? "library.manifestAmbiguous" : "library.manifestMissing");
  const entry = manifests[0];
  if (!entry.isFile || entry.isSymlink) throw new Error("library.pathNotAllowed");
  const path = await checkedPath(root, `${root.replace(/\/$/, "")}/${safeName(entry.name)}`);
  const bytes = await readFile(path);
  try {
    const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as Record<string, unknown>;
    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      (data.version !== undefined && data.version !== 1) ||
      !Array.isArray(data.collections) ||
      !data.collections.every((entry) => typeof entry === "string") ||
      (data.zoteroCollections !== undefined &&
        (!data.zoteroCollections ||
          typeof data.zoteroCollections !== "object" ||
          Array.isArray(data.zoteroCollections) ||
          !Object.values(data.zoteroCollections).every((value) => typeof value === "string")))
    ) {
      throw new Error("library.invalidManifest");
    }
    return {
      path,
      bytes,
      data: {
        ...data,
        version: 1,
        collections: data.collections as string[],
        zoteroCollections: data.zoteroCollections as Record<string, string> | undefined,
      },
    };
  } catch (cause) {
    throw errorCode(cause, "library.invalidManifest");
  }
}

function allCollections(collections: string[], items: LibraryItem[]): string[] {
  const result = new Set(collections.map((value) => value.trim()).filter(Boolean));
  for (const collection of [...result, ...items.flatMap((item) => item.collections)]) {
    const parts = collection.split("/");
    for (let i = 1; i <= parts.length; i++) result.add(parts.slice(0, i).join("/"));
  }
  return [...result];
}

async function snapshotAt(root: string, previous?: LibrarySnapshot, changed?: Set<string>): Promise<LibrarySnapshot> {
  const manifest = await readManifest(root);
  const itemsDir = `${root.replace(/\/$/, "")}/${itemsName}`;
  await checkedPath(root, itemsDir, true);
  const entries = (await exists(itemsDir)) ? await readDir(itemsDir) : [];
  const keys = entries
    .filter((entry) => !entry.name.startsWith(".") && (entry.isDirectory || entry.isSymlink))
    .map((entry) => entry.name)
    .sort();
  const oldItems = new Map(previous?.items.map((item) => [item.key, item]));
  const oldErrors = new Map(previous?.errors.map((error) => [error.key, error]));
  const items: LibraryItem[] = [];
  const errors: LibraryItemError[] = [];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, keys.length) }, async () => {
      while (cursor < keys.length) {
        const key = keys[cursor++];
        if (changed && !changed.has(documentKey(`${itemsDir}/${key}`)) && (oldItems.has(key) || oldErrors.has(key))) {
          if (oldItems.has(key)) items.push(oldItems.get(key)!);
          else errors.push(oldErrors.get(key)!);
          continue;
        }
        try {
          items.push(await readItem(root, key));
        } catch (cause) {
          errors.push({
            key,
            notePath: `${itemsDir}/${key}/${key}.md`,
            code: errorCode(cause, "library.readFailed").message,
          });
        }
      }
    }),
  );
  items.sort((a, b) => a.key.localeCompare(b.key));
  errors.sort((a, b) => a.key.localeCompare(b.key));
  return {
    root,
    manifest: { path: manifest.path, bytes: manifest.bytes },
    collections: allCollections(manifest.data.collections, items),
    zoteroCollections: manifest.data.zoteroCollections,
    items,
    errors,
  };
}

export async function loadLibrary(root: string): Promise<LibrarySnapshot> {
  try {
    return await snapshotAt(await authorizeLibrary(root));
  } catch (cause) {
    throw errorCode(cause, "library.readFailed");
  }
}

async function writeLibrary<T>(root: string, action: (canonical: string) => Promise<T>): Promise<T> {
  // Queue before asynchronous authorization, using the configured path for both aliases and canonical paths.
  const key = documentKey(Settings.literatureLibraryPath || root);
  // Earlier callers keep their rejection; a failed save must not poison the next queued edit.
  const ready = (writes.get(key) ?? Promise.resolve()).then(
    () => undefined,
    () => undefined,
  );
  const task = ready.then(async () => {
    const canonical = await authorizeLibrary(root);
    try {
      return await action(canonical);
    } catch (cause) {
      throw errorCode(cause, "library.writeFailed");
    }
  });
  writes.set(key, task);
  try {
    return await task;
  } finally {
    if (writes.get(key) === task) writes.delete(key);
  }
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export async function atomicWrite(
  root: string,
  path: string,
  bytes: Uint8Array,
  expected: Uint8Array | null,
  mode?: number,
): Promise<void> {
  if (expected && equalBytes(bytes, expected)) return;
  await checkedPath(root, path, expected === null);
  const temporary = `${path.slice(0, path.lastIndexOf("/"))}/.library-${crypto.randomUUID()}.tmp`;
  const handle = await open(temporary, { write: true, createNew: true, mode });
  let published = false;
  try {
    try {
      let offset = 0;
      while (offset < bytes.length) {
        const count = await handle.write(bytes.subarray(offset, offset + 256 * 1024));
        if (!count) throw new Error("library.writeFailed");
        offset += count;
      }
    } finally {
      await handle.close();
    }
    await checkedPath(root, path, expected === null);
    if (expected ? !equalBytes(await readFile(path), expected) : await exists(path))
      throw new Error("library.fileChanged");
    await checkedPath(root, temporary);
    await rename(temporary, path);
    published = true;
  } finally {
    if (!published) await remove(await checkedPath(root, temporary));
  }
}

export function writeSyncFile(root: string, path: string, bytes: Uint8Array, expected: Uint8Array | null) {
  return writeLibrary(root, async (canonical) => {
    if (expected === null) {
      const dir = path.slice(0, path.lastIndexOf("/"));
      const parent = dir.slice(0, dir.lastIndexOf("/"));
      await checkedPath(canonical, parent, true);
      if (!(await exists(parent))) await mkdir(parent);
      await checkedPath(canonical, dir, true);
      if (!(await exists(dir))) await mkdir(dir);
    }
    await atomicWrite(canonical, path, bytes, expected);
  });
}

/** Native copy into a temporary name next to the target, then rename: big files never pass through the webview. */
async function copyInto(source: string, root: string, target: string): Promise<{ size: number; mtime: number | null }> {
  const temporary = `${target.slice(0, target.lastIndexOf("/"))}/.library-${crypto.randomUUID()}.tmp`;
  await checkedPath(root, temporary, true);
  let published = false;
  try {
    await copyFile(source, temporary);
    const copied = await lstat(temporary);
    if (copied.size !== (await lstat(source)).size) throw new Error("library.fileChanged");
    await checkedPath(root, target, true);
    if (await exists(target)) throw new Error("library.fileChanged");
    await rename(temporary, target);
    published = true;
    return { size: copied.size, mtime: copied.mtime?.getTime() ?? null };
  } finally {
    if (!published && (await exists(temporary))) await remove(temporary);
  }
}

/** Puts a copy of `source` (e.g. a Zotero attachment) at a new path inside the library; returns its size and time. */
export function placeSyncFile(root: string, source: string, path: string) {
  return writeLibrary(root, async (canonical) => {
    const dir = path.slice(0, path.lastIndexOf("/"));
    const parent = dir.slice(0, dir.lastIndexOf("/"));
    await checkedPath(canonical, parent, true);
    if (!(await exists(parent))) await mkdir(parent);
    await checkedPath(canonical, dir, true);
    if (!(await exists(dir))) await mkdir(dir);
    return copyInto(source, canonical, path);
  });
}

/** Moves a file this sync created out of the library into `target` (the run's removed/ folder, maybe another volume). */
export function stashSyncFile(root: string, path: string, backup: string, target: string) {
  return writeLibrary(root, async (canonical) => {
    if (await exists(path)) {
      await checkedPath(canonical, path);
      if (!(await exists(target))) await copyInto(path, backup, target);
      if ((await lstat(target)).size !== (await lstat(path)).size) throw new Error("library.fileChanged");
      await remove(await checkedPath(canonical, path));
    }
    const dir = path.slice(0, path.lastIndexOf("/"));
    if ((await exists(dir)) && !(await readDir(await checkedPath(canonical, dir))).length) await remove(dir);
  });
}

/**
 * 「备份」按钮：把整个文献库（笔记、分类文件、PDF）原样复制到 destination 下一个新文件夹，返回它的路径。
 * 用系统拷贝，跳过符号链接和 .DS_Store；destination 不能在文献库里面。
 */
export async function backupLibrary(
  root: string,
  destination: string,
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
): Promise<string> {
  const source = absolutePath(root).replace(/\/$/, ""),
    parent = absolutePath(destination).replace(/\/$/, "");
  if (documentKey(`${parent}/`).startsWith(documentKey(`${source}/`))) throw new Error("library.pathNotAllowed");
  const files: string[] = [],
    dirs: string[] = [""];
  for (let i = 0; i < dirs.length; i++) {
    for (const entry of await readDir(`${source}${dirs[i]}`)) {
      signal.throwIfAborted();
      if (entry.isSymlink || entry.name === ".DS_Store") continue;
      const relative = `${dirs[i]}/${entry.name}`;
      if (entry.isDirectory) dirs.push(relative);
      else if (entry.isFile) files.push(relative);
    }
  }
  // "2026-11-13 11-40": the Swedish locale gives ISO-like local time; colons are not allowed in Windows names
  const stamp = new Date()
    .toLocaleString("sv")
    .replace(/:\d\d$/, "")
    .replace(":", "-");
  let target = `${parent}/${source.slice(source.lastIndexOf("/") + 1)} 备份 ${stamp}`;
  for (let n = 2; await exists(target); n++) target = `${target.replace(/ \(\d+\)$/, "")} (${n})`;
  await mkdir(target);
  for (const dir of dirs.slice(1)) await mkdir(`${target}${dir}`);
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    progress(index, files.length);
    await copyFile(`${source}${file}`, `${target}${file}`);
  }
  progress(files.length, files.length);
  return target;
}

async function updateAt(root: string, key: string, patch: LibraryItemPatch): Promise<LibraryItem> {
  validateLibraryPatch(patch);
  const { notePath } = itemPaths(root, key);
  await checkedPath(root, notePath);
  const original = await readFile(notePath);
  const updated = updateLibraryNote(original, patch);
  await atomicWrite(root, notePath, updated, original);
  return readItem(root, key);
}

export function updateItem(root: string, key: string, patch: LibraryItemPatch): Promise<LibraryItem> {
  return writeLibrary(root, (canonical) => updateAt(canonical, key, patch));
}

export function trashItem(root: string, key: string): Promise<LibraryItem> {
  return updateItem(root, key, { trashed: true });
}

export function restoreItem(root: string, key: string): Promise<LibraryItem> {
  return updateItem(root, key, { trashed: false });
}

function suffix(number: number): string {
  let result = "";
  while (number > 0) {
    number--;
    result = String.fromCharCode(97 + (number % 26)) + result;
    number = Math.floor(number / 26);
  }
  return result;
}

type ImportPdf = string | Uint8Array | (() => Promise<Uint8Array | undefined>);
type ChoosePaper = (matches: LibraryItem[]) => Promise<LibraryItem | "new" | "cancel">;

const hasOriginalPdf = (item: LibraryItem) => !!item.pdfPath && !isTranslatedName(item.pdfPath.split("/").at(-1)!);

async function mergePaper(
  root: string,
  key: string,
  fields: CreateLibraryItemFields,
  pdf?: string | Uint8Array,
): Promise<LibraryItem> {
  // 用户确认或下载期间，其他程序可能改过条目。
  const item = await readItem(root, key);
  const original = await readFile(await checkedPath(root, item.notePath));
  const current = libraryMetadata(parseLibraryYaml(splitLibraryNote(original).yaml).values, key);
  if (!matchingPapers([current], fields).length) throw new Error("library.fileChanged");
  const { fill } = lookupChanges(current, fields);
  if (fields.collections?.length) fill.collections = [...new Set([...current.collections, ...fields.collections])];
  const name = pdf && !hasOriginalPdf(item) ? `${key}.pdf` : undefined;
  const updated = updateLibraryNote(original, fill, name);
  await atomicWrite(root, item.notePath, updated, original);
  if (name && pdf) {
    const target = `${item.dir}/${name}`;
    try {
      if (typeof pdf === "string") await copyInto(pdf, root, target);
      else await atomicWrite(root, target, pdf, null);
    } catch (error) {
      await atomicWrite(root, item.notePath, original, updated);
      throw error;
    }
  }
  return readItem(root, key);
}

export function createItem(
  root: string,
  fields: CreateLibraryItemFields,
  pdf?: string | Uint8Array,
): Promise<LibraryItem>;
export function createItem(
  root: string,
  fields: CreateLibraryItemFields,
  pdf: ImportPdf,
  choosePaper: ChoosePaper,
): Promise<LibraryItem | undefined>;
export function createItem(
  root: string,
  fields: CreateLibraryItemFields,
  input?: ImportPdf,
  choosePaper?: ChoosePaper,
): Promise<LibraryItem | undefined> {
  return writeLibrary(root, async (canonical) => {
    validateLibraryPatch(fields);
    let existing: LibraryItem | undefined;
    if (choosePaper) {
      const matches = matchingPapers((await snapshotAt(canonical)).items, fields);
      if (matches.length) {
        const choice = await choosePaper(matches);
        if (choice === "cancel") return;
        if (choice !== "new") existing = choice;
      }
    } else await readManifest(canonical);
    let pdf: string | Uint8Array | undefined;
    if (!existing || !hasOriginalPdf(existing)) pdf = typeof input === "function" ? await input() : input;
    const source = typeof pdf === "string" && pdf ? absolutePath(pdf) : undefined;
    if (source) {
      const info = await lstat(source);
      if (!/\.pdf$/i.test(source) || !info.isFile || info.isSymlink) throw new Error("library.pathNotAllowed");
    }
    if (existing) return mergePaper(canonical, existing.key, fields, source ?? pdf);
    // These headings are the plugin's on-disk template, independent of the application's UI language.
    const meta = {
      ...fields,
      title:
        fields.title?.trim() ||
        source
          ?.split("/")
          .at(-1)
          ?.replace(/\.pdf$/i, "") ||
        i18next.t("library.untitled", { ns: "research", lng: "zh_CN" }),
    };
    const base = safeName(makeLibraryKey(meta));
    const itemsDir = `${canonical.replace(/\/$/, "")}/${itemsName}`;
    await checkedPath(canonical, itemsDir, true);
    if (!(await exists(itemsDir))) await mkdir(itemsDir);
    const names = new Set((await readDir(itemsDir)).map((entry) => entry.name.normalize("NFC").toLowerCase()));
    let key = base;
    for (let n = 1; names.has(key.normalize("NFC").toLowerCase()); n++) key = base + suffix(n);
    const { dir, notePath } = itemPaths(canonical, key);
    const staging = `${itemsDir}/.library-${crypto.randomUUID()}.tmp`;
    await mkdir(staging);
    const stagedNote = `${staging}/${key}.md`;
    const stagedPdf = `${staging}/${key}.pdf`;
    let published = false;
    try {
      if (source) await copyFile(source, await checkedPath(canonical, stagedPdf, true));
      else if (pdf instanceof Uint8Array) await atomicWrite(canonical, stagedPdf, pdf, null);
      const bytes = createLibraryNote(
        meta,
        pdf ? `${key}.pdf` : "",
        i18next.t("library.noteTemplate", { ns: "research", lng: "zh_CN" }),
      );
      await atomicWrite(canonical, stagedNote, bytes, null);
      await checkedPath(canonical, dir, true);
      if (await exists(dir)) throw new Error("library.fileChanged");
      await rename(await checkedPath(canonical, staging), dir);
      published = true;
    } finally {
      if (!published) {
        // Remove only files created by this import, never recursively delete an item folder.
        for (const path of [stagedNote, stagedPdf]) {
          await checkedPath(canonical, path, true);
          if (await exists(path)) await remove(path);
        }
        await remove(await checkedPath(canonical, staging));
      }
    }
    await checkedPath(canonical, notePath);
    const item = await readItem(canonical, key);
    noteLibraryItem(item, canonical);
    return item;
  });
}

function collectionPath(path: string): string {
  if (
    !path ||
    path !== path.trim() ||
    path.split("/").some((part) => !part.trim() || part !== part.trim() || part === "." || part === "..") ||
    /[\r\n\0]/.test(path)
  ) {
    throw new Error("library.invalidCollection");
  }
  return path;
}

const inCollection = (value: string, parent: string) => value === parent || value.startsWith(`${parent}/`);

async function changeCollections(
  root: string,
  action: "add" | "rename" | "remove",
  path: string,
  newPath?: string,
): Promise<LibrarySnapshot> {
  collectionPath(path);
  if (newPath !== undefined) collectionPath(newPath);
  return writeLibrary(root, async (canonical) => {
    const manifest = await readManifest(canonical);
    const snapshot = await snapshotAt(canonical);
    if (action !== "add" && snapshot.errors.length) throw new Error("library.itemsHaveErrors");
    if (action === "add" || action === "rename") {
      const target = newPath ?? path;
      if (target !== path || action === "add") {
        if (snapshot.collections.includes(target)) throw new Error("library.collectionExists");
      }
    }
    if (action !== "add" && !snapshot.collections.includes(path)) throw new Error("library.collectionNotFound");
    if (action === "rename" && inCollection(newPath!, path) && newPath !== path)
      throw new Error("library.invalidCollection");
    const transform = (values: string[]) => [
      ...new Set(
        values.flatMap((value) =>
          !inCollection(value, path) ? [value] : action === "remove" ? [] : [newPath + value.slice(path.length)],
        ),
      ),
    ];
    const next = action === "add" ? [...snapshot.collections, path] : transform(snapshot.collections);
    const plans: { path: string; original: Uint8Array; updated: Uint8Array }[] = [];
    if (action !== "add") {
      for (const item of snapshot.items) {
        if (!item.collections.some((value) => inCollection(value, path))) continue;
        await checkedPath(canonical, item.notePath);
        const original = await readFile(item.notePath);
        const current = libraryMetadata(parseLibraryYaml(splitLibraryNote(original).yaml).values, item.key);
        if (!current.collections.some((value) => inCollection(value, path))) continue;
        plans.push({
          path: item.notePath,
          original,
          updated: updateLibraryNote(original, { collections: transform(current.collections) }),
        });
      }
    }
    const collections = allCollections(next, []);
    if (action !== "add" && manifest.data.zoteroCollections !== undefined)
      manifest.data.zoteroCollections = Object.fromEntries(
        Object.entries(manifest.data.zoteroCollections).flatMap(([key, value]) =>
          transform([value]).map((path) => [key, path]),
        ),
      );
    const manifestBytes = new TextEncoder().encode(JSON.stringify({ ...manifest.data, collections }, null, 2));
    await writeTogether(canonical, [
      ...plans,
      { path: manifest.path, original: manifest.bytes, updated: manifestBytes },
    ]);
    return snapshotAt(canonical);
  });
}

/** 按顺序写一批文件；中途失败就把已经写好的改回去，有改不回去的报 partialWrite */
async function writeTogether(
  root: string,
  plans: { path: string; original: Uint8Array; updated: Uint8Array }[],
): Promise<void> {
  let written = 0;
  try {
    for (const plan of plans) {
      await atomicWrite(root, plan.path, plan.updated, plan.original);
      written++;
    }
  } catch (cause) {
    const failures: unknown[] = [];
    for (const plan of plans.slice(0, written).reverse()) {
      try {
        await atomicWrite(root, plan.path, plan.original, plan.updated);
      } catch (error) {
        failures.push(error);
      }
    }
    // Rollback also checks the current bytes, so another application's edits are never deliberately overwritten.
    if (failures.length) throw new AggregateError([cause, ...failures], "library.partialWrite", { cause });
    throw cause;
  }
}

/** 给一批文献改分类：要么都改成，要么都不改 */
function editItemCollections(root: string, keys: string[], edit: (current: string[]) => string[]): Promise<void> {
  return writeLibrary(root, async (canonical) => {
    const plans: { path: string; original: Uint8Array; updated: Uint8Array }[] = [];
    for (const key of new Set(keys)) {
      const { notePath } = itemPaths(canonical, key);
      await checkedPath(canonical, notePath);
      const original = await readFile(notePath);
      const current = libraryMetadata(parseLibraryYaml(splitLibraryNote(original).yaml).values, key).collections;
      const collections = [...new Set(edit(current))];
      if (collections.length === current.length && collections.every((value, index) => value === current[index]))
        continue;
      plans.push({ path: notePath, original, updated: updateLibraryNote(original, { collections }) });
    }
    await writeTogether(canonical, plans);
  });
}

/** 把一批文献加进一个分类，原来所在的分类不变（和 Zotero 把条目拖到分类上一样） */
export async function addItemsToCollection(root: string, keys: string[], path: string): Promise<void> {
  collectionPath(path);
  await editItemCollections(root, keys, (current) => [...current, path]);
}

/** 挑出拿掉以后还留着的分类：direct 时只去掉 path 这一层，否则连它的子分类一起去掉 */
const outside = (path: string, direct: boolean) => (value: string) =>
  direct ? value !== path : !inCollection(value, path);

/**
 * 把一批文献从一个分类里拿掉，文献本身还在。
 * 平时连它下面的子分类一起拿掉（这样它就从这个分类的列表里消失了）；direct 是在「仅本级」里拿掉，只去掉这一层。
 */
export async function removeItemsFromCollection(
  root: string,
  keys: string[],
  path: string,
  direct = false,
): Promise<void> {
  collectionPath(path);
  await editItemCollections(root, keys, (current) => current.filter(outside(path, direct)));
}

/** 把一批文献从一个分类移到另一个分类；direct 的意思同上 */
export async function moveItemsToCollection(
  root: string,
  keys: string[],
  from: string,
  to: string,
  direct = false,
): Promise<void> {
  collectionPath(from);
  collectionPath(to);
  await editItemCollections(root, keys, (current) => [...current.filter(outside(from, direct)), to]);
}

/**
 * 永久删除回收站里的文献：整个条目文件夹（笔记、PDF、译文、批注）一起删掉，不能恢复。
 * 每一篇动手前都重新读一遍笔记，确认它还在回收站里；不在的不删，报 fileChanged。
 * 先把文件夹改成临时名字再删：改名不成（比如 Windows 上 PDF 正被别的程序开着）就一个文件都没动。
 */
export function deleteTrashedItems(root: string, keys: string[]): Promise<void> {
  return writeLibrary(root, async (canonical) => {
    for (const key of new Set(keys)) {
      const { dir, notePath } = itemPaths(canonical, key);
      await checkedPath(canonical, notePath);
      if (!libraryMetadata(await readHeader(notePath), key).trashed) throw new Error("library.fileChanged");
      const doomed = `${dir.slice(0, dir.lastIndexOf("/"))}/.library-${crypto.randomUUID()}.tmp`;
      await checkedPath(canonical, doomed, true);
      await checkedPath(canonical, dir);
      try {
        await rename(dir, doomed);
        await remove(doomed, { recursive: true });
      } catch (cause) {
        // 没删完：剩下的放回原处，还能在回收站里看到它、再删一次
        if ((await exists(doomed)) && !(await exists(dir))) await rename(doomed, dir);
        throw new Error("library.deleteFailed", { cause });
      }
    }
  });
}

export function addCollection(root: string, path: string): Promise<LibrarySnapshot> {
  return changeCollections(root, "add", path);
}

/** Both arguments are full collection paths, e.g. "AI/PDE" → "AI/方程". */
export function renameCollection(root: string, path: string, newPath: string): Promise<LibrarySnapshot> {
  return changeCollections(root, "rename", path, newPath);
}

export function removeCollection(root: string, path: string): Promise<LibrarySnapshot> {
  return changeCollections(root, "remove", path);
}

export function queryLibrary(
  snapshot: LibrarySnapshot,
  filter: LibraryFilter = {},
  sort: LibrarySort = { key: "title", direction: "asc" },
): LibraryItem[] {
  const query = filter.search?.trim().toLowerCase();
  const statusOrder = Object.keys(libraryStatuses);
  const value = (item: LibraryItem): string | number =>
    sort.key === "authors"
      ? (item.authors[0]?.toLowerCase() ?? "")
      : sort.key === "status"
        ? statusOrder.indexOf(item.status)
        : sort.key === "year"
          ? Number(item.year) || 0
          : (item[sort.key] ?? "").toLowerCase();
  return snapshot.items
    .filter(
      (item) =>
        (filter.trashed === "all" || item.trashed === (filter.trashed ?? false)) &&
        (!filter.collection ||
          item.collections.some((path) =>
            filter.direct ? path === filter.collection : inCollection(path, filter.collection!),
          )) &&
        (!filter.unfiled || item.collections.length === 0) &&
        (!filter.status || item.status === filter.status) &&
        (!filter.tags?.length || filter.tags.every((tag) => item.tags.includes(tag))) &&
        (!query ||
          [item.title, ...item.authors, item.venue, item.year, ...item.tags, item.doi, item.arxiv, item.key]
            .join(" ")
            .toLowerCase()
            .includes(query)),
    )
    .sort((a, b) => {
      const x = value(a),
        y = value(b);
      const order = x < y ? -1 : x > y ? 1 : 0;
      return order * (sort.direction === "asc" ? 1 : -1) || a.key.localeCompare(b.key);
    });
}

export function countLibrary(snapshot: LibrarySnapshot): LibraryCounts {
  const counts: LibraryCounts = {
    byStatus: { unread: 0, toRead: 0, reading: 0, read: 0 },
    byCollection: Object.fromEntries(snapshot.collections.map((path) => [path, 0])),
    byTag: Object.create(null),
    unfiled: 0,
    trashed: 0,
    total: 0,
  };
  for (const item of snapshot.items) {
    if (item.trashed) {
      counts.trashed++;
      continue;
    }
    counts.total++;
    counts.byStatus[item.status]++;
    if (!item.collections.length) counts.unfiled++;
    for (const path of snapshot.collections) {
      if (item.collections.some((value) => inCollection(value, path))) counts.byCollection[path]++;
    }
    for (const tag of new Set(item.tags)) counts.byTag[tag] = (counts.byTag[tag] ?? 0) + 1;
  }
  return counts;
}

/**
 * 程序启动后空闲时先把文献库读好，第一次点开文献库直接有内容，不用先看一眼空的。
 * 这里读不成不提示：真打开文献库时会再读一次，那时照常报错。
 */
export function preloadLibrary(root: string): Promise<void> {
  if (kept?.root === root) return Promise.resolve();
  if (warming?.root === root) return warming.done;
  const done = (async () => {
    const canonical = await authorizeLibrary(root);
    const stamps = await libraryStamps(canonical);
    const snapshot = await snapshotAt(canonical);
    // 预读期间用户已经打开文献库并读完了，就以那一份为准
    if (kept?.root !== root) kept = { root, snapshot, stamps };
  })().catch(() => undefined);
  warming = { root, done };
  return done;
}

/** 已经读好的那份文献库里用过的标签（灵感库补全标签时一起提示）；还没读过就是空的，不为这个去读盘 */
export function loadedLibraryTags(root: string): string[] {
  if (!root || kept?.root !== root) return [];
  return [...new Set(kept.snapshot.items.filter((item) => !item.trashed).flatMap((item) => item.tags))];
}

/** 已经读好的那份文献库里带 PDF 的文献（灵感库里挑「文献位置」用）；还没读过就是空的，不为这个去读盘 */
export function loadedLibraryPapers(root: string): { title: string; detail: string; path: string }[] {
  if (!root || kept?.root !== root) return [];
  return kept.snapshot.items
    .filter((item) => !item.trashed && item.pdfPath)
    .map((item) => ({
      title: item.title,
      detail: [item.authors[0], item.year].filter(Boolean).join(" · "),
      path: item.pdfPath!,
    }));
}

export function useLibrary(root: string | null, pane?: RefObject<HTMLElement | null>): LibraryState {
  type State = { root: string | null } & Pick<LibraryState, "snapshot" | "loading" | "error">;
  const [state, setState] = useState<State>(() => {
    const snapshot = kept?.root === root ? kept.snapshot : null;
    return { root, snapshot, loading: !!root && !snapshot, error: null };
  });
  const actions = useRef({ check: async () => {}, refresh: async () => {}, reloadAll: async () => {} });
  const checkForChanges = useCallback(() => actions.current.check(), []);
  const refresh = useCallback(() => actions.current.refresh(), []);
  const reloadAll = useCallback(() => actions.current.reloadAll(), []);
  useEffect(() => {
    let stopped = false;
    let snapshot = kept?.root === root ? kept.snapshot : undefined;
    let stamps = kept?.root === root ? kept.stamps : undefined;
    let pending: Promise<void> = Promise.resolve();
    let lastCheck = 0;
    const publish = (loading: boolean, error: Error | null) => {
      if (stopped) return;
      const shown = snapshot ?? null;
      // 内容没变就不动：每动一次，文献库整页几十上百行都要重画一遍
      setState((current) =>
        current.root === root && current.snapshot === shown && current.loading === loading && current.error === error
          ? current
          : { root, snapshot: shown, loading, error },
      );
    };
    const reload = (full: boolean): Promise<void> => {
      const task = pending.then(async () => {
        if (stopped || !root) return;
        let everything = full;
        // 启动时的预读还没完：等它读完直接用，不另读一遍
        if (!snapshot && warming?.root === root) {
          await warming.done;
          if (stopped) return;
          if (kept?.root === root) {
            ({ snapshot, stamps } = kept);
            everything = false;
            publish(false, null);
          }
        }
        try {
          const canonical = await authorizeLibrary(root);
          const next = await libraryStamps(canonical);
          let changed: Set<string> | undefined;
          if (!everything && snapshot && stamps) {
            changed = changedItems(stamps, next);
            if (!changed.size && next.manifest === stamps.manifest) return;
          }
          publish(true, null);
          const fresh = await snapshotAt(canonical, changed && snapshot, changed);
          snapshot = fresh;
          stamps = next;
          // 读到一半切走了也留着，下次回来不用重读
          kept = { root, snapshot, stamps };
          publish(false, null);
        } catch (cause) {
          publish(false, errorCode(cause, "library.readFailed"));
        }
      });
      pending = task;
      return task;
    };
    // 用户定的是「切回来时刷新」，不装实时监听：切回窗口、鼠标移进文献库时比一遍修改时间
    const check = () => {
      if (pane?.current?.closest("[inert]") || Date.now() - lastCheck < 1500) return pending;
      lastCheck = Date.now();
      return reload(false);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    actions.current = { check, refresh: () => reload(false), reloadAll: () => reload(true) };
    publish(!!root && !snapshot, null);
    if (root) {
      void reload(!snapshot);
      window.addEventListener("focus", check);
      document.addEventListener("visibilitychange", onVisible);
    }
    return () => {
      stopped = true;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", onVisible);
      actions.current = { check: async () => {}, refresh: async () => {}, reloadAll: async () => {} };
    };
  }, [root, pane]);
  return state.root === root
    ? { ...state, checkForChanges, refresh, reloadAll }
    : { snapshot: null, loading: !!root, error: null, checkForChanges, refresh, reloadAll };
}

type LibraryStamps = { manifest: string; items: Map<string, string> };

/** 每篇条目的「文件夹 + 笔记」修改时间。文件夹里加减 PDF、译文，或笔记被改写，这里都会变 */
async function libraryStamps(root: string): Promise<LibraryStamps> {
  const stamp = (info: { mtime: Date | null; size: number }) => `${info.mtime?.getTime() ?? ""}:${info.size}`;
  const manifests = (await readDir(root)).filter((entry) => /\.litlib$/i.test(entry.name));
  const manifest = (
    await Promise.all(manifests.map(async (entry) => stamp(await lstat(`${root.replace(/\/$/, "")}/${entry.name}`))))
  ).join("|");
  const itemsDir = `${root.replace(/\/$/, "")}/${itemsName}`;
  const keys = (await exists(itemsDir))
    ? (await readDir(itemsDir)).filter((entry) => !entry.name.startsWith(".")).map((entry) => entry.name)
    : [];
  const items = new Map<string, string>();
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, keys.length) }, async () => {
      while (cursor < keys.length) {
        const key = keys[cursor++];
        const dir = `${itemsDir}/${key}`;
        // 笔记不在或读不了时记成「缺」，交给 snapshotAt 去读并报出这篇的错误
        const [dirStamp, noteStamp] = await Promise.all([
          lstat(dir).then(stamp),
          lstat(`${dir}/${key}.md`).then(stamp, () => "missing"),
        ]);
        items.set(documentKey(dir), `${dirStamp}|${noteStamp}`);
      }
    }),
  );
  return { manifest, items };
}

function changedItems(before: LibraryStamps, after: LibraryStamps): Set<string> {
  const changed = new Set<string>();
  for (const [key, value] of after.items) if (before.items.get(key) !== value) changed.add(key);
  for (const key of before.items.keys()) if (!after.items.has(key)) changed.add(key);
  return changed;
}

/** 选中的文件夹里还没有 .litlib 时，在里面新建一个空文献库（和插件一样叫「文献库.litlib」） */
export function createLibrary(root: string): Promise<LibrarySnapshot> {
  return writeLibrary(root, async (canonical) => {
    if ((await readDir(canonical)).some((entry) => /\.litlib$/i.test(entry.name)))
      throw new Error("library.manifestAmbiguous");
    const bytes = new TextEncoder().encode(JSON.stringify({ version: 1, collections: [] }, null, 2));
    await atomicWrite(canonical, `${canonical.replace(/\/$/, "")}/文献库.litlib`, bytes, null);
    return snapshotAt(canonical);
  });
}
