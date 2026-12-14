import { Buffer } from "node:buffer";
import sharp from "sharp";

export async function encodeModelImageDataUrl(
  blob: Blob,
  maxSize: number,
  format: "png" | "jpeg" = "png",
): Promise<string> {
  const input = Buffer.from(await blob.arrayBuffer());
  const resized = sharp(input).resize({ width: maxSize, height: maxSize, fit: "inside", withoutEnlargement: true });
  if (format === "jpeg") {
    // 透明的地方铺成白底，和程序开着时的做法一样
    const jpeg = await resized.flatten({ background: "#ffffff" }).jpeg({ quality: 85 }).toBuffer();
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  }
  const png = await resized.png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}
