function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("图片加载失败"));
    image.src = src;
  });
}

/**
 * 把图片缩到最长边不超过 maxSize，转成 data URL。
 * format 选 jpeg 时体积小得多（一次给 AI 看几张图时用），透明的地方铺成白底。
 */
export async function encodeModelImageDataUrl(
  blob: Blob,
  maxSize: number,
  format: "png" | "jpeg" = "png",
): Promise<string> {
  const url = URL.createObjectURL(blob);
  try {
    const image = await loadImage(url);
    let width = image.naturalWidth;
    let height = image.naturalHeight;
    if (width === 0 || height === 0) {
      throw new Error("图片尺寸无效（可能为无内禀尺寸的 SVG）");
    }
    const maxDimension = Math.max(width, height);
    if (maxDimension > maxSize) {
      const scale = maxSize / maxDimension;
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法获取 canvas 2d 上下文");
    if (format === "jpeg") {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(image, 0, 0, width, height);
    return format === "jpeg" ? canvas.toDataURL("image/jpeg", 0.85) : canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}
