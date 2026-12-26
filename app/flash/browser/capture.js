// The screenshot lives only in the worker until our own selection page receives it.
const pending = new Map();

chrome.runtime.onMessage.addListener((message, sender, send) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL("select.html#"))) return;
  const key = sender.url.split("#")[1];
  if (!key || message !== "read-once") return;
  const payload = pending.get(key);
  pending.delete(key);
  send(payload ?? null);
});

async function select(data) {
  const key = crypto.randomUUID();
  pending.set(key, data);
  setTimeout(() => pending.delete(key), 15000);
  await chrome.tabs.create({ url: chrome.runtime.getURL("select.html#") + key });
}

chrome.action.onClicked.addListener(async (tab) => {
  try {
    if (!tab.active || !/^https?:\/\//i.test(tab.url ?? "")) {
      throw new Error("请在普通网页上使用闪记。也可按 Ctrl+Shift+A 直接框选桌面。");
    }
    const [{ result, documentId }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const area = (video) => {
          const rect = video.getBoundingClientRect();
          return Math.max(0, Math.min(rect.right, innerWidth) - Math.max(0, rect.left)) *
            Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(0, rect.top));
        };
        const video = Array.from(document.querySelectorAll("video"))
          .filter((v) => v.readyState > 0 && v.videoWidth > 0 && area(v) > 0)
          .sort((a, b) => area(b) - area(a))[0];
        const page = new URL(location.href);
        const author = document.querySelector('meta[name="author"]')?.content ||
          document.querySelector(".up-name")?.textContent?.trim();
        const title = [document.title, author?.slice(0, 100)].filter(Boolean).join(" · ").slice(0, 512);
        const isBili = /(^|\.)bilibili\.com$/i.test(page.hostname) && page.pathname.startsWith("/video/");
        const youtube = /(^|\.)youtube\.com$/i.test(page.hostname);
        const at = video && (isBili || youtube || /(^|\.)vimeo\.com$/i.test(page.hostname)) && Number.isFinite(video.currentTime)
          ? Math.max(0, Math.floor(video.currentTime)) : undefined;
        return { url: page.href, title, time: at };
      },
    });
    if (result.url !== tab.url) throw new Error("网页已切换，请在目标页面重试。");
    const url = new URL(result.url);
    const fragment = new URLSearchParams(url.hash.slice(1).replace(/[?#]/g, "&"));
    if (url.username || url.password || [...url.searchParams.keys(), ...fragment.keys()].some((key) =>
      /^(access_token|refresh_token|id_token|auth|token|password|secret|api_key|signature|x-amz-signature)$/i.test(key)))
      throw new Error("网址包含敏感参数，已取消。可用桌面助手并清空网址。");
    const image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const check = await chrome.tabs.get(tab.id);
    const [current] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, documentIds: [documentId] }, func: () => location.href,
    });
    if (!check.active || current.result !== result.url) throw new Error("截图时网页已变更，请重试。");
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.*|vd_source|share_source|spm_id_from|share_medium|share_session_id)$/i.test(key)) url.searchParams.delete(key);
    }
    if (result.time !== undefined) {
      if (/(^|\.)vimeo\.com$/i.test(url.hostname)) url.hash = "t=" + result.time + "s";
      else url.searchParams.set("t", String(result.time));
    }
    await select({ image, source: { ...result, url: url.href } });
  } catch (error) {
    await select({ error: error.message || "无法获取网页，请改用桌面框选。" });
  }
});
