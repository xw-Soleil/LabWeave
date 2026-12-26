import { describe, expect, it } from "vitest";
import { browserClipSource, desktopSource } from "./FlashClipboard";

describe("native capture sources", () => {
  it("keeps video part and playback offset while stripping tracking and player-only fields", () => {
    const video = "https://www.bilibili.com/video/BV1DJd7YEEdj/?p=3";
    expect(desktopSource("示例", video + "&vd_source=123&t=12")).toEqual({
      kind: "video",
      title: "示例",
      ref: video + "&t=12",
      time: 12,
    });
    const player = "https://bilipc.bilibili.com/player.html?type=ugc&bvid=BV1DJd7YEEdj&page=3&extra=private";
    expect(desktopSource("示例", player)?.ref).toBe(video);
    expect(desktopSource("", player.replace("ugc", "live"))).toBeUndefined();
    expect(desktopSource("", player.replace("BV1", "../"))).toBeUndefined();
  });
  it("uses validated PDF paths and never carries private URLs or unsupported schemes into the library", () => {
    expect(desktopSource("", "/Users/u/论文 A.pdf", 18)).toEqual({
      kind: "pdf",
      title: "论文 A.pdf",
      ref: "/Users/u/论文 A.pdf",
      page: 18,
    });
    for (const value of [
      "file:///a.pdf",
      "//host/share.pdf",
      "/home/shell.sh",
      "javascript:alert(1)",
      "https://x.org/?token=abc",
      "https://me:password@x.org/",
    ]) {
      expect(desktopSource("标题", value)).toEqual({ kind: "other", ref: "", title: "标题" });
    }
    expect(desktopSource("", "")).toBeUndefined();
  });
});

describe("explicit browser clip", () => {
  const encode = (url: string, time?: number) => "LabWeave/1\r\n" + JSON.stringify({ title: "ColorOS", url, time });
  it("preserves the video part and uses the captured playback time", () => {
    const url = "https://www.bilibili.com/video/BV1DJd7YEEdj/?p=2";
    expect(browserClipSource(encode(url + "&t=9", 115))).toEqual({
      kind: "video",
      title: "ColorOS",
      ref: url + "&t=115",
      time: 115,
    });
    expect(browserClipSource(encode(url))?.time).toBeUndefined();
    expect(browserClipSource(encode("https://example.org/page#part", 5))?.ref).toBe("https://example.org/page#part");
  });
  it("ignores unrelated clipboard content, local files, credentials and invalid payloads", () => {
    for (const value of [
      "https://example.com/",
      "LabWeave/1\ninvalid",
      encode("file:///secret"),
      encode("https://private:pass@example.com/"),
      encode("https://example.org/?access_token=secret"),
      encode("https://example.org/#/callback?id_token=private"),
    ]) {
      expect(browserClipSource(value)).toBeUndefined();
    }
  });
});
