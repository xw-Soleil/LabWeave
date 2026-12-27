import { describe, expect, it } from "vitest";
import { assertImageSize } from "./ReportImageSafety";

function png(width: number, height: number, animated = false) {
  const bytes = new Uint8Array(animated ? 53 : 33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  if (animated) bytes.set([0, 0, 0, 8, 97, 99, 84, 76], 33);
  return bytes;
}

function jpeg(width: number, height: number) {
  return Uint8Array.from([
    0xff,
    0xd8,
    0xff,
    0xe1,
    0,
    5,
    0,
    1,
    2,
    0xff,
    0xff,
    0xc2,
    0,
    11,
    8,
    height >> 8,
    height,
    width >> 8,
    width,
    1,
    1,
    0x11,
    0,
  ]);
}

function webp(width: number, height: number, lossless: boolean, extended = false) {
  const bytes = new Uint8Array(12 + (extended ? 18 : 0) + (lossless ? 14 : 18));
  const view = new DataView(bytes.buffer);
  bytes.set([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80]);
  view.setUint32(4, bytes.length - 8, true);
  if (extended) {
    bytes.set([86, 80, 56, 88, 10, 0, 0, 0], 12);
    view.setUint16(24, width - 1, true);
    view.setUint16(27, height - 1, true);
  }
  const at = extended ? 30 : 12;
  if (lossless) {
    bytes.set([86, 80, 56, 76, 5, 0, 0, 0, 47], at);
    view.setUint32(at + 9, ((height - 1) << 14) | (width - 1), true);
  } else {
    bytes.set([86, 80, 56, 32, 10, 0, 0, 0, 0, 0, 0, 157, 1, 42], at);
    view.setUint16(at + 14, width, true);
    view.setUint16(at + 16, height, true);
  }
  return bytes;
}

describe("report image size checks before decoding", () => {
  it.each([
    ["PNG", png],
    ["progressive JPEG", jpeg],
    ["VP8", (w: number, h: number) => webp(w, h, false)],
    ["VP8L", (w: number, h: number) => webp(w, h, true)],
    ["VP8X with VP8", (w: number, h: number) => webp(w, h, false, true)],
    ["VP8X with VP8L", (w: number, h: number) => webp(w, h, true, true)],
  ] as const)("limits %s to 25 megapixels and respects subarray boundaries", (_type, create) => {
    const small = create(5000, 5000);
    expect(() => assertImageSize(new Uint8Array([0, ...small, 0]).subarray(1, -1))).not.toThrow();
    expect(() => assertImageSize(create(5001, 5000))).toThrow("researchReport.assetUnavailable");
    expect(() => assertImageSize(small.slice(0, 15))).toThrow("researchReport.assetUnavailable");
  });
  it("rejects zero, very long or unsupported images, and malformed or animated frames", () => {
    const noSize = webp(200, 200, true);
    noSize[4] = 0;
    const animated = webp(100, 100, true, true);
    animated[20] = 2;
    const mismatch = webp(6000, 6000, false, true);
    mismatch.fill(0, 24, 30);
    for (const bytes of [
      png(0, 20),
      jpeg(40000, 2),
      png(100, 100, true),
      new Uint8Array([1, 2, 3]),
      new Uint8Array(8 * 1024 * 1024 + 1),
      noSize,
      animated,
      mismatch,
    ])
      expect(() => assertImageSize(bytes)).toThrow("researchReport.assetUnavailable");
  });
});
