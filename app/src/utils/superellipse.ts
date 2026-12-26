// 旧版画布没有 roundRect 时用同样的四分之一圆弧。
const quarter = Array.from({ length: 33 }, (_, i) => {
  if (i === 0) return [1, 0] as const;
  if (i === 32) return [0, 1] as const;
  const angle = (i / 32) * (Math.PI / 2);
  return [Math.cos(angle), Math.sin(angle)] as const;
});

type PathTarget = Pick<CanvasRenderingContext2D, "moveTo" | "lineTo" | "closePath" | "rect"> & {
  roundRect?: (x: number, y: number, width: number, height: number, radius: number) => void;
};

function normalizedRect(x: number, y: number, width: number, height: number, radius: number) {
  if (width < 0) {
    x += width;
    width = -width;
  }
  if (height < 0) {
    y += height;
    height = -height;
  }
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  return { x, y, width, height, r };
}

export function superellipseRect(ctx: PathTarget, left: number, top: number, w: number, h: number, radius: number) {
  const { x, y, width, height, r } = normalizedRect(left, top, w, h, radius);
  if (r === 0) {
    ctx.rect(x, y, width, height);
    return;
  }
  if (ctx.roundRect) {
    ctx.roundRect(x, y, width, height, r);
    return;
  }
  ctx.moveTo(x + width, y + height - r);
  for (let corner = 0; corner < 4; corner++) {
    const cx = corner === 0 || corner === 3 ? x + width - r : x + r;
    const cy = corner < 2 ? y + height - r : y + r;
    for (const [u, v] of quarter) {
      const dx = corner === 0 ? u : corner === 1 ? -v : corner === 2 ? -u : v;
      const dy = corner === 0 ? v : corner === 1 ? u : corner === 2 ? -v : -u;
      ctx.lineTo(cx + r * dx, cy + r * dy);
    }
  }
  ctx.closePath();
}

export function superellipseSvgPath(left: number, top: number, w: number, h: number, radius: number) {
  const { x, y, width, height, r } = normalizedRect(left, top, w, h, radius);
  if (!r) return `M${x} ${y}h${width}v${height}h${-width}Z`;
  const arc = `A${r} ${r} 0 0 1`;
  return [
    `M${x + r} ${y}H${x + width - r}${arc} ${x + width} ${y + r}`,
    `V${y + height - r}${arc} ${x + width - r} ${y + height}`,
    `H${x + r}${arc} ${x} ${y + height - r}`,
    `V${y + r}${arc} ${x + r} ${y}Z`,
  ].join(" ");
}
