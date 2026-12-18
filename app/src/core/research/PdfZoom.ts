export interface PdfZoomTarget {
  container: HTMLDivElement;
  currentScale: number;
  requestZoom(scale: number, center: { vx: number; vy: number }): void;
}

const clampScale = (scale: number) => Math.max(0.25, Math.min(4, scale));

/** 侧栏开合时直接按最终宽度排一次版。把整个阅读层从上一帧的位置过渡到新位置，
 * 让正文、链接、选区和批注始终用同一份坐标。拖动分隔条时仍由阅读器自行合并连续的尺寸变化。 */
export function pdfPanelMotion(area: HTMLElement) {
  const group = area.closest<HTMLElement>("[data-pg-pdf-panels]");
  const layout = () => `${group?.dataset.pgPdfPanels}/${area.dataset.readerPanel}`;
  let panels = layout();
  let previous = area.getBoundingClientRect();
  let animation: Animation | undefined;
  const cancel = () => {
    animation?.cancel();
    animation = undefined;
  };
  const resize = (refit: () => number) => {
    const before = previous;
    const after = (previous = area.getBoundingClientRect());
    const next = layout();
    const switched = panels !== next;
    panels = next;
    if (!switched || !before.width || !after.width || !after.height || before.width === after.width) return;
    if (area.closest("[inert]")) return;
    const viewport = area.querySelector<HTMLElement>(".pg-document-pdf");
    // 连续点开、收起时，接住上一次动画还没走完的位移和比例。
    const live = animation?.playState === "running" ? viewport?.getBoundingClientRect() : undefined;
    cancel();
    const ratio = refit();
    if (!viewport?.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const centerX = (rect: DOMRect) => rect.left + rect.width / 2;
    const centerY = (rect: DOMRect) => rect.top + rect.height / 2;
    const dx = centerX(before) - centerX(after) + (live ? centerX(live) - centerX(after) : 0);
    const dy = centerY(before) - centerY(after) + (live ? centerY(live) - centerY(after) : 0);
    const scale = ratio * (live ? live.width / after.width : 1);
    if (!Number.isFinite(scale) || scale <= 0 || (!dx && !dy && scale === 1)) return;
    animation = viewport.animate(
      [{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transform: "none" }],
      { duration: 200, easing: "ease-out" },
    );
  };
  return { resize, cancel };
}

export function zoomPdf(viewer: PdfZoomTarget, scale: number, point?: [number, number]) {
  if (!Number.isFinite(scale)) return;
  const rect = viewer.container.getBoundingClientRect();
  viewer.requestZoom(clampScale(scale), {
    vx: point ? point[0] - rect.left : rect.width / 2,
    vy: point ? point[1] - rect.top : rect.height / 2,
  });
}

type Point = [number, number];

const editable = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])");

function pinchAnchor(
  container: HTMLElement,
  event: Event & { clientX?: number; clientY?: number },
  last?: Point,
): Point {
  const { left, top, width, height } = container.getBoundingClientRect();
  const inside = (x?: number, y?: number) =>
    x !== undefined && y !== undefined && x >= left && x < left + width && y >= top && y < top + height;
  const { clientX: x, clientY: y } = event;
  if ((x || y) && inside(x, y)) return [x!, y!];
  if (last && inside(...last)) return last;
  return [left + width / 2, top + height / 2];
}

export function bindPdfZoom(
  container: HTMLDivElement,
  getViewer: () => PdfZoomTarget | null,
  isActive: () => boolean,
  signal: AbortSignal,
  onManipulate?: () => void,
) {
  let frame = 0;
  let targetScale: number | undefined;
  let appliedScale: number | undefined;
  let point: Point | undefined;
  let pinch:
    | { base: number; start: number; scale: number; anchor: Point; surface: HTMLElement | null; changed: boolean }
    | undefined;
  let paused: { base: number; anchor: Point } | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const visible = () => !container.closest("[inert]");
  const reset = () => {
    clearTimeout(idle);
    cancelAnimationFrame(frame);
    frame = 0;
    if (pinch?.surface) {
      pinch.surface.style.removeProperty("transform");
      pinch.surface.style.removeProperty("transform-origin");
    }
    pinch = undefined;
    paused = undefined;
    targetScale = appliedScale = undefined;
  };
  const commitPinch = (allowResume = false) => {
    const current = pinch;
    if (!current) return;
    reset();
    const viewer = getViewer();
    if (!viewer || !visible() || viewer.currentScale !== current.start) return;
    if (allowResume) paused = { base: current.base, anchor: current.anchor };
    if (current.scale !== current.start) zoomPdf(viewer, current.scale, current.anchor);
  };
  container.addEventListener("pointermove", (event) => (point = [event.clientX, event.clientY]), { signal });
  container.addEventListener("pointerleave", () => (point = undefined), { signal });
  container.addEventListener(
    "wheel",
    (event) => {
      if (!visible()) return;
      paused = undefined;
      // 原生双指滚动保留两个轴、惯性和边界处理，不换算成鼠标滚轮格数。
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (pinch) return;
      const viewer = getViewer();
      if (!viewer || !Number.isFinite(event.deltaY)) return;
      const mode = event.deltaMode;
      const delta = mode === 0 ? event.deltaY : Math.sign(event.deltaY) * Math.min(1, Math.abs(event.deltaY)) * 30;
      if (targetScale === undefined || viewer.currentScale !== appliedScale) targetScale = viewer.currentScale;
      targetScale = clampScale(targetScale * Math.exp(-Math.max(-30, Math.min(30, delta)) / 100));
      appliedScale = viewer.currentScale;
      point = [event.clientX, event.clientY];
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!visible() || targetScale === undefined) return;
        zoomPdf(viewer, targetScale, point);
        appliedScale = viewer.currentScale;
      });
    },
    { passive: false, signal },
  );

  // WKWebView 手势坐标可能在后续帧变成 (0,0)。起手时固定纸面上的一点，
  // 同步缩放图片、选区和批注，收手后才让阅读器重排页面、渲染高清图块并记录位置。
  const gesture = (event: Event) => {
    if (!visible()) {
      reset();
      return;
    }
    const native = event as Event & { scale: number; clientX?: number; clientY?: number };
    const resume = event.type === "gesturechange" ? paused : undefined;
    if (event.type === "gesturestart" || resume) {
      const viewer = getViewer();
      if (!viewer || editable(event.target)) return;
      reset();
      onManipulate?.();
      const anchor = resume?.anchor ?? pinchAnchor(container, native, point);
      const surface = container.querySelector<HTMLElement>("[data-pdf-zoom-surface]");
      const start = viewer.currentScale;
      pinch = { base: resume?.base ?? start, start, scale: start, anchor, surface, changed: false };
      if (surface) {
        const rect = surface.getBoundingClientRect();
        surface.style.transformOrigin = `${anchor[0] - rect.left}px ${anchor[1] - rect.top}px`;
      }
    }
    if (!pinch) {
      paused = undefined;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "gesturecancel") return reset();
    const ending = event.type === "gestureend";
    // 某些触控板抬手时上报默认比例 1，不能用它覆盖最后一帧。
    if (Number.isFinite(native.scale) && native.scale > 0 && !(ending && pinch.changed && native.scale === 1)) {
      pinch.scale = clampScale(pinch.base * native.scale);
      if (event.type === "gesturechange") pinch.changed = true;
    }
    if (ending) return commitPinch();
    if (pinch.surface) pinch.surface.style.transform = `scale(${pinch.scale / pinch.start})`;
    clearTimeout(idle);
    // 系统可能漏发 gestureend。停顿后先重绘，继续捏合时仍按同一次手势的起始比例计算。
    idle = setTimeout(() => commitPinch(true), 1500);
  };
  for (const name of ["gesturestart", "gesturechange", "gestureend", "gesturecancel"]) {
    container.addEventListener(name, gesture, { passive: false, capture: true, signal });
  }

  let space = false;
  let drag: { id: number; x: number; y: number } | undefined;
  const release = () => {
    const id = drag?.id;
    drag = undefined;
    if (id !== undefined && container.hasPointerCapture?.(id)) container.releasePointerCapture(id);
    if (space) container.dataset.pan = "ready";
    else delete container.dataset.pan;
  };
  const clear = () => {
    space = false;
    release();
    reset();
    point = undefined;
  };
  container.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target;
      paused = undefined;
      if (!(target instanceof Element) || editable(target) || target.closest("button, a")) return;
      container.focus({ preventScroll: true });
      if (!space || event.button !== 0 || drag || !visible()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      commitPinch();
      onManipulate?.();
      drag = { id: event.pointerId, x: event.clientX + container.scrollLeft, y: event.clientY + container.scrollTop };
      container.dataset.pan = "dragging";
      container.setPointerCapture?.(event.pointerId);
    },
    { signal, capture: true },
  );
  container.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerId !== drag?.id || !drag) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      container.scrollLeft = drag.x - event.clientX;
      container.scrollTop = drag.y - event.clientY;
    },
    { signal, capture: true },
  );
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    container.addEventListener(
      name,
      (event) => {
        if (!drag || drag.id !== event.pointerId) return;
        event.stopImmediatePropagation();
        release();
      },
      { signal, capture: true },
    );
  }
  container.addEventListener(
    "keydown",
    (event) => {
      if (!isActive() || event.altKey || event.isComposing || editable(event.target)) return;
      if (event.code === "Space" && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.target === container) {
        event.preventDefault();
        event.stopImmediatePropagation();
        space = true;
        if (!drag) container.dataset.pan = "ready";
        return;
      }
      if ((!event.ctrlKey && !event.metaKey) || !["+", "=", "-", "0"].includes(event.key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      reset();
      const viewer = getViewer();
      if (viewer)
        zoomPdf(viewer, event.key === "0" ? 1 : viewer.currentScale * (event.key === "-" ? 1 / 1.2 : 1.2), point);
    },
    { capture: true, signal },
  );
  container.addEventListener(
    "keyup",
    (event) => {
      if (event.code !== "Space" || !space) return;
      event.stopImmediatePropagation();
      space = false;
      release();
    },
    { signal, capture: true },
  );
  container.addEventListener("blur", clear, { signal });
  window.addEventListener("blur", clear, { signal });
  signal.addEventListener("abort", clear, { once: true });
}
