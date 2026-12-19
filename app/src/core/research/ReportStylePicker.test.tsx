// @vitest-environment jsdom
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as style from "./ReportStyle";
import { ReportStylePicker } from "./ReportStylePicker";
import { readSlideDeck } from "./SlideDeck";

const api = vi.hoisted(() => ({ open: vi.fn(), lstat: vi.fn(), readFile: vi.fn(), onChange: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: api.open }));
vi.mock("@tauri-apps/plugin-fs", () => ({ lstat: api.lstat, readFile: api.readFile }));
vi.mock("@/components/overlay-host", () => ({ OverlayHost: {} }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const root = "/work/课题一";
const sample = "/archive/private.pptx";
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const ns = `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${rel}"`;
const picture = (x: number) => `<p:pic>
  <p:nvPicPr><p:cNvPr name="private-image" id="9"/></p:nvPicPr>
  <p:blipFill><a:blip r:embed="img"/></p:blipFill>
  <p:spPr><a:xfrm><a:off x="${x}" y="2500000"/><a:ext cx="4000000" cy="2000000"/></a:xfrm></p:spPr></p:pic>`;

async function example() {
  const parts = {
    "ppt/presentation.xml": `<p:presentation ${ns}><p:sldIdLst><p:sldId r:id="s"/></p:sldIdLst><p:sldSz cx="10000000" cy="5000000"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": `<Relationships><Relationship Id="s" Type="${rel}/slide" Target="slides/s.xml"/></Relationships>`,
    "ppt/slides/s.xml": `<p:sld ${ns}><p:cSld><p:spTree>
      <p:sp>
      <p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="1000000" y="500000"/><a:ext cx="8000000" cy="500000"/></a:xfrm></p:spPr>
      <p:txBody><a:p><a:r><a:rPr sz="3000"><a:solidFill><a:srgbClr val="1E4578"/></a:solidFill>
      <a:ea typeface="思源黑体"/></a:rPr><a:t>私密标题</a:t></a:r></a:p></p:txBody>
      </p:sp>
      <p:sp>
      <p:spPr><a:xfrm><a:off x="1000000" y="1500000"/><a:ext cx="8000000" cy="500000"/></a:xfrm></p:spPr>
      <p:txBody><a:p><a:pPr><a:defRPr sz="1850"><a:latin typeface="Aptos"/></a:defRPr></a:pPr>
      <a:r><a:t>private-body</a:t></a:r></a:p></p:txBody>
      </p:sp>
      ${picture(4000000)}${picture(7000000)}
    </p:spTree></p:cSld></p:sld>`,
    "ppt/slides/_rels/s.xml.rels": `<Relationships>
    <Relationship Id="img" Type="${rel}/image" Target="../media/private.png"/>
    <Relationship Id="n" Type="${rel}/notesSlide" Target="../notesSlides/private.xml"/>
    <Relationship Id="c" Type="${rel}/comments" Target="../comments/private.xml"/></Relationships>`,
    "ppt/media/private.png": "private-image",
    "ppt/comments/private.xml": `<p:cmLst ${ns}><p:cm><p:text>private-comment</p:text></p:cm></p:cmLst>`,
    "ppt/notesSlides/private.xml": `<p:notes ${ns}><p:cSld><p:spTree><p:sp>
      <p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:p><a:r><a:t>private-notes</a:t></a:r></a:p></p:txBody>
    </p:sp></p:spTree></p:cSld></p:notes>`,
  };
  const writer = new ZipWriter(new Uint8ArrayWriter(), { level: 0 });
  for (const [name, text] of Object.entries(parts))
    await writer.add(name, new Uint8ArrayReader(new TextEncoder().encode(text)));
  return writer.close();
}

let bytes: Uint8Array;
beforeAll(async () => {
  bytes = await example();
});
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: values.set.bind(values),
    removeItem: values.delete.bind(values),
    key: (n: number) => [...values.keys()][n] ?? null,
    get length() {
      return values.size;
    },
    toJSON: () => Object.fromEntries(values),
  });
  api.open.mockResolvedValue([sample]);
  api.readFile.mockResolvedValue(bytes);
  api.lstat.mockResolvedValue({ isFile: true, size: bytes.length });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("local report style", () => {
  it("retains image rectangles without loading media, notes or comments", async () => {
    const regular = await readSlideDeck(bytes);
    expect(regular.images.size).toBe(1);
    expect(regular.slides[0].comments).toEqual(["private-comment"]);
    expect(regular.slides[0].notes).toBe("private-notes");
    const summary = await readSlideDeck(bytes, { metadataOnly: true });
    expect(summary.images.size).toBe(0);
    expect(summary.slides[0].comments).toBeUndefined();
    expect(summary.slides[0].notes).toBe("");
    expect(summary.slides[0].shapes.filter((s) => s.kind === "picture")).toHaveLength(2);
  });

  it("combines distinct files and counts clipped, overlapping pictures only once", async () => {
    const profile = await style.learnReportStyle([sample, sample, "/second.pptx"]);
    expect(profile).toMatchObject({
      schema: 1,
      decks: 2,
      pages: 2,
      titlePt: 30,
      bodyPt: 18.5,
      titleColor: "#1E4578",
      background: "#FFFFFF",
      meanImageAreaPct: 24,
      fonts: ["Aptos", "思源黑体"],
    });
    expect(profile.layouts).toHaveLength(1);
    expect(profile.layouts[0]).toMatchObject({ pages: 2, aspectRatio: 2 });
    expect(profile.layouts[0].blocksPct).toContainEqual({ kind: "title", x: 10, y: 10, w: 80, h: 10 });
    expect(profile.layouts[0].blocksPct).toContainEqual({ kind: "image", x: 70, y: 50, w: 30, h: 40 });
    expect(JSON.stringify(profile)).not.toMatch(/private|archive|私密|pptx/);
    expect(api.readFile).toHaveBeenCalledTimes(2);
    expect(localStorage.length).toBe(0);
  });

  it("only suggests a confirmed deck in its own project, never paths outside the reports directory", () => {
    const path = root + "/汇报/本周/汇报-2.pptx";
    style.rememberFinal(root, path);
    expect(style.previousFinal(root + "/")).toBe(path);
    expect(style.previousFinal("/elsewhere")).toBeUndefined();
    expect(() => style.rememberFinal(root, "/elsewhere/汇报/本周/汇报.pptx")).toThrow();
    localStorage.setItem(localStorage.key(0)!, "汇报/../汇报.pptx");
    expect(style.previousFinal(root)).toBeUndefined();
  });
  it("isolates project profiles, strips unrelated fields and rejects corrupted style data", async () => {
    const profile = await style.learnReportStyle([sample]);
    const extra = { ...profile, text: "private" };
    style.saveReportStyle(root, extra);
    expect(style.readReportStyle(root + "/")).toEqual(profile);
    expect(style.readReportStyle("/other")).toBeUndefined();
    expect(JSON.stringify(localStorage)).not.toMatch(/private|课题一/);
    localStorage.setItem(localStorage.key(0)!, JSON.stringify({ ...profile, fonts: ["../private"] }));
    expect(style.readReportStyle(root)).toBeUndefined();
    expect(style.storedReportStyle(root).error).toBe(true);
  });

  it("rejects unsupported or oversized input before reading files", async () => {
    await expect(style.learnReportStyle(["/log.txt"])).rejects.toThrow("styleInvalid");
    await expect(style.learnReportStyle(Array.from({ length: 7 }, (_, i) => "/" + i + ".pptx"))).rejects.toThrow(
      "styleCount",
    );
    api.lstat.mockResolvedValueOnce({ isFile: true, size: 161 * 1024 * 1024 });
    await expect(style.learnReportStyle([sample])).rejects.toThrow("styleSize");
    api.lstat.mockResolvedValueOnce({ isFile: true, isSymlink: true });
    await expect(style.learnReportStyle([sample])).rejects.toThrow("styleInvalid");
    expect(api.readFile).not.toHaveBeenCalled();
  });
});

function Fixture() {
  const [value, setValue] = useState<style.ReportStyle>();
  return (
    <ReportStylePicker
      root={root}
      value={value}
      onChange={(next) => {
        api.onChange(next);
        setValue(next);
      }}
    />
  );
}

it("previews, cancels, confirms reuse and clears only on request", async () => {
  const learn = vi.spyOn(style, "learnReportStyle");
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  const button = (name: string) => [...document.querySelectorAll("button")].find((item) => item.textContent === name)!;
  const click = (name: string) => act(async () => button(name).click());
  const choose = () =>
    act(async () => {
      button("choose").click();
      await Promise.resolve();
      await learn.mock.results.at(-1)?.value;
    });
  try {
    await act(async () => view.render(<Fixture />));
    await click("add");
    expect(api.open).not.toHaveBeenCalled();
    await choose();
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("30 pt");
    expect(document.querySelector("figure")).not.toBeNull();
    expect(style.readReportStyle(root)).toBeUndefined();
    await click("cancel");
    expect(api.onChange).not.toHaveBeenCalled();
    await click("add");
    await choose();
    await click("confirm");
    expect(style.readReportStyle(root)?.titlePt).toBe(30);
    expect(api.onChange).toHaveBeenCalledOnce();
    await click("active");
    api.open.mockResolvedValueOnce(["/unreadable.csv"]);
    await click("replace");
    expect(document.querySelector("[role=alert]")?.textContent).toBe("styleInvalid");
    expect(style.readReportStyle(root)?.titlePt).toBe(30);
    await click("clear");
    expect(style.readReportStyle(root)).toBeUndefined();
    expect(api.onChange).toHaveBeenLastCalledWith(undefined);
  } finally {
    act(() => view.unmount());
    host.remove();
  }
});
