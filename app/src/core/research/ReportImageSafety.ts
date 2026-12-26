import { imageMetadata } from "./NodeRecordMedia";

const unavailable = () => new Error("researchReport.assetUnavailable");

/** APNG 的帧数不受首帧像素上限约束；读取 IDAT 前的块头即可识别。 */
function checkPng(view: DataView) {
  for (let at = 33; at + 8 <= view.byteLength; ) {
    const length = view.getUint32(at);
    const type = view.getUint32(at + 4);
    if (length > view.byteLength - at - 12) throw unavailable();
    if (type === 0x49444154) return; // IDAT
    if (type === 0x6163544c || type === 0x6663544c || type === 0x49484452) throw unavailable(); // acTL / fcTL / IHDR
    at += 12 + length;
  }
}

/** 扩展 WebP 的 VP8X 只声明画布大小。还要核对实际帧，避免小画布掩盖超大解码尺寸。 */
function checkWebP(view: DataView, width: number, height: number) {
  const end = view.getUint32(4, true) + 8;
  if (end !== view.byteLength) throw unavailable();
  let frame = false;
  for (let at = 12; at < end; ) {
    if (at + 8 > end) throw unavailable();
    const type = view.getUint32(at);
    const length = view.getUint32(at + 4, true);
    const data = at + 8;
    at = data + length + (length & 1);
    if (at > end) throw unavailable();
    if (type === 0x56503858) {
      // VP8X
      if (data !== 20 || length !== 10 || view.getUint8(data) & 2) throw unavailable();
    } else if (type === 0x414e494d || type === 0x414e4d46) {
      // ANIM / ANMF
      throw unavailable();
    } else if (type === 0x56503820) {
      // VP8
      if (
        frame ||
        length < 10 ||
        (view.getUint32(data + 2) & 0xffffff) !== 0x9d012a ||
        (view.getUint16(data + 6, true) & 0x3fff) !== width ||
        (view.getUint16(data + 8, true) & 0x3fff) !== height
      )
        throw unavailable();
      frame = true;
    } else if (type === 0x5650384c) {
      // VP8L
      if (frame || length < 5 || view.getUint8(data) !== 0x2f) throw unavailable();
      const bits = view.getUint32(data + 1, true);
      if ((bits & 0x3fff) + 1 !== width || ((bits >>> 14) & 0x3fff) + 1 !== height) throw unavailable();
      frame = true;
    }
  }
  if (!frame) throw unavailable();
}

/** 在调用浏览器解码器前检查原始字节。复用附件的 8 MiB、2500 万像素和格式限制。 */
export function assertImageSize(bytes: Uint8Array): void {
  try {
    const { type, width, height } = imageMetadata(bytes);
    // 极细长图片也可能超过浏览器的单边画布限制。
    if (width > 32767 || height > 32767) throw unavailable();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (type === "image/png") checkPng(view);
    if (type === "image/webp") checkWebP(view, width, height);
  } catch {
    throw unavailable();
  }
}
