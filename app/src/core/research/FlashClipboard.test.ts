import { describe, expect, it } from "vitest";
import { browserClipSource } from "./FlashClipboard";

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
