const frame = document.querySelector("#frame");
const image = document.querySelector("img");
const box = document.querySelector("#box");
const hint = document.querySelector("#hint");
const closeButton = document.querySelector("#close");
let start, source, busy = false;
const help = "拖动框选，松开复制截图与出处到剪贴板。Esc 取消。";
const tell = (text) => { hint.hidden = false; hint.textContent = text; };
closeButton.onclick = () => window.close();
window.addEventListener("keydown", (event) => { if (event.key === "Escape") window.close(); });

chrome.runtime.sendMessage("read-once").then(async (clip) => {
  if (!clip || clip.error) return tell(clip?.error ?? "画面已过期，请回到网页重新闪记。");
  image.src = clip.image;
  await image.decode();
  source = clip.source;
  const title = document.querySelector("#title");
  title.textContent = source.title + "  ·  " + new URL(source.url).host +
    (Number.isInteger(source.time) ? "  ·  " + Math.floor(source.time / 60) + ":" + String(source.time % 60).padStart(2, "0") : "");
  title.title = source.url;
  tell(help);
}).catch((error) => tell("无法打开截图 · " + error.message));

function point(event) {
  const r = frame.getBoundingClientRect();
  return { x: Math.min(r.width, Math.max(0, event.clientX - r.left)),
    y: Math.min(r.height, Math.max(0, event.clientY - r.top)) };
}
function region(event) {
  const end = point(event);
  return { left: Math.min(start.x, end.x), top: Math.min(start.y, end.y),
    width: Math.abs(start.x - end.x), height: Math.abs(start.y - end.y) };
}
frame.onpointerdown = (event) => {
  if (busy || start || !source || event.button !== 0 || !event.isPrimary) return;
  frame.setPointerCapture(event.pointerId);
  start = point(event);
  hint.hidden = box.hidden = true;
};
frame.onpointermove = (event) => {
  if (!start || !event.isPrimary) return;
  box.hidden = false;
  for (const [key, value] of Object.entries(region(event))) box.style[key] = value + "px";
};
frame.onpointercancel = () => { start = undefined; box.hidden = true; tell(help); };
frame.onpointerup = async (event) => {
  if (!start || !event.isPrimary) return;
  const r = region(event);
  start = undefined;
  if (r.width < 5 || r.height < 5) return frame.onpointercancel();
  busy = true;
  try {
    const canvas = document.createElement("canvas");
    const scaleX = image.naturalWidth / image.getBoundingClientRect().width;
    const scaleY = image.naturalHeight / image.getBoundingClientRect().height;
    canvas.width = Math.round(r.width * scaleX);
    canvas.height = Math.round(r.height * scaleY);
    if (canvas.width * canvas.height > 25000000) throw new Error("请缩小选区");
    canvas.getContext("2d").drawImage(image, -Math.round(r.left * scaleX), -Math.round(r.top * scaleY));
    const png = new Promise((resolve, reject) => canvas.toBlob((blob) =>
      blob && blob.size <= 8388608 ? resolve(blob) : reject(new Error("截图需小于 8 MB")), "image/png"));
    const meta = new Blob(["LabWeave/1\n" + JSON.stringify(source)], { type: "text/plain" });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png, "text/plain": meta })]);
    tell("已复制截图与出处，可粘贴到灵感库。");
    setTimeout(() => window.close(), 1200);
  } catch (error) {
    busy = false;
    tell("未复制，请重新框选 · " + error.message);
  }
};
