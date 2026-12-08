// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  LINK_PREVIEW_DIRECTORY,
  LinkPreviewError,
  linkPreviewKey,
  linkPreviewState,
  loadLinkPreview,
  parsePagePreview,
  publicPreviewUrl,
  unpackBody,
  type PreviewDeps,
  type PreviewResponse,
} from "./InspirationPreview";
import type { MediaFiles } from "./NodeRecordMedia";

/** 最小的 PNG 文件头：认格式、量尺寸只看这一段 */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  view.setUint32(12, 0x49484452);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const text = (url: string, body: string, type = "text/html; charset=utf-8"): PreviewResponse => ({
  url,
  type,
  bytes: new TextEncoder().encode(body),
});
const image = (url: string): PreviewResponse => ({ url, type: "image/png", bytes: png(1146, 717) });

async function gzip(body: string): Promise<Uint8Array<ArrayBuffer>> {
  const plain = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
      controller.close();
    },
  });
  return new Uint8Array(await new Response(plain.pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
}

/** 假的网络和磁盘：网址 → 回应（函数可以按网址决定回什么）；没写的网址就是连不上 */
function fakeDeps(routes: Record<string, PreviewResponse | (() => PreviewResponse)>) {
  const disk = new Map<string, string>();
  const images = new Map<string, Uint8Array>();
  const get = vi.fn(async (url: string) => {
    const route = routes[url];
    if (!route) throw new LinkPreviewError("network", { detail: `offline: ${url}` });
    return typeof route === "function" ? route() : route;
  });
  const media: MediaFiles = {
    read: async (path) => images.get(path),
    write: async (path, bytes) => void images.set(path, bytes),
  };
  const deps: PreviewDeps = {
    get,
    readText: async (path) => disk.get(path),
    writeText: async (path, body) => void disk.set(path, body),
    media,
  };
  return { deps, get, disk, images };
}

let roots = 0;
/** 每个测试用自己的项目：同一个项目、同一个链接，这次打开程序只取一次 */
const freshRoot = () => `/research/课题${++roots}`;

describe("link previews", () => {
  it("treats the same video at another time, or a page at another #anchor, as one preview", () => {
    expect(linkPreviewKey("https://www.bilibili.com/video/BV1xx411c7mD?t=754")).toBe("bilibili:BV1xx411c7mD");
    expect(linkPreviewKey("https://www.bilibili.com/video/BV1xx411c7mD/")).toBe("bilibili:BV1xx411c7mD");
    expect(linkPreviewKey("https://youtu.be/dQw4w9WgXcQ?t=42")).toBe("youtube:dQw4w9WgXcQ");
    expect(linkPreviewKey("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("youtube:dQw4w9WgXcQ");
    expect(linkPreviewKey("https://linux.do/t/topic/123#reply")).toBe("https://linux.do/t/topic/123");
    expect(linkPreviewKey("file:///etc/passwd")).toBeUndefined();
  });

  it("only connects to public web addresses, always over https", () => {
    expect(publicPreviewUrl("http://linux.do/t/1")?.href).toBe("https://linux.do/t/1");
    for (const blocked of [
      "https://localhost/x",
      "https://127.0.0.1/x",
      "https://192.168.1.10/x",
      "https://[::1]/x",
      "https://nas.local/x",
      "https://router.lan/x",
      "https://intranet/x",
      "https://example.com:8080/x",
      "https://user:pass@example.com/x",
      "ftp://example.com/x",
    ]) {
      expect(publicPreviewUrl(blocked)).toBeUndefined();
    }
  });

  it("reads a page's share title and cover, resolving a relative cover address", () => {
    const html = `<html><head><title>备用标题</title>
      <meta property="og:title" content="  RoPE 外推
      到底能走多远 ">
      <meta property="og:image" content="/uploads/cover.png">
    </head></html>`;
    expect(parsePagePreview(html, "https://linux.do/t/topic/123")).toEqual({
      title: "RoPE 外推 到底能走多远",
      image: "https://linux.do/uploads/cover.png",
    });
    expect(
      parsePagePreview(
        `<title>只有标题</title><meta name="twitter:image" content="javascript:alert(1)">`,
        "https://example.com/",
      ),
    ).toEqual({ title: "只有标题" });
  });

  it("unpacks gzip pages the HTTP plugin leaves packed, keeping only the start of a long page", async () => {
    const page = `<title>位置编码</title>${"x".repeat(5000)}`;
    const packed = await gzip(page);
    expect(new TextDecoder().decode(await unpackBody(packed, "gzip", 1 << 20))).toBe(page);
    // 响应头没写也认得出 gzip（B 站就是不管要没要都压缩）
    expect(new TextDecoder().decode(await unpackBody(packed, "", 1 << 20))).toBe(page);
    // 网页只要开头：解开后超过上限就截掉
    expect([...(await unpackBody(packed, "gzip", 100, true))]).toEqual([
      ...new TextEncoder().encode(page).subarray(0, 100),
    ]);
    // 图片超过上限不截，算太大
    await expect(unpackBody(packed, "gzip", 100)).rejects.toMatchObject({ code: "tooLarge" });
    await expect(unpackBody(new Uint8Array([1, 2, 3]), "br", 100)).rejects.toMatchObject({ code: "encoding" });
    expect(await unpackBody(new Uint8Array([1, 2, 3]), "", 100)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("reads a Bilibili video's title and cover from its page, saves the cover in the project and caches both", async () => {
    const root = freshRoot();
    const video = "https://www.bilibili.com/video/BV1xx411c7mD?t=754";
    const { deps, get, disk, images } = fakeDeps({
      [video]: text(
        "https://www.bilibili.com/video/BV1xx411c7mD/?t=754",
        `<meta property="og:title" content="位置编码讲解_哔哩哔哩_bilibili">
         <meta property="og:image" content="http://i0.hdslb.com/bfs/archive/a.jpg@1200w_630h">`,
      ),
      "https://i0.hdslb.com/bfs/archive/a.jpg@1200w_630h": image("https://i0.hdslb.com/bfs/archive/a.jpg@1200w_630h"),
    });

    const state = await loadLinkPreview(root, video, deps);

    expect(state).toMatchObject({
      status: "ready",
      preview: { title: "位置编码讲解", image: { width: 1146, height: 717 } },
    });
    const preview = state?.status === "ready" ? state.preview : undefined;
    expect(preview?.image?.path.startsWith(`${LINK_PREVIEW_DIRECTORY}/`)).toBe(true);
    expect([...images.keys()]).toEqual([`${root}/${preview!.image!.path}`]);
    const [[cachePath, cached]] = [...disk.entries()];
    expect(cachePath.startsWith(`${root}/${LINK_PREVIEW_DIRECTORY}/`)).toBe(true);
    expect(JSON.parse(cached)).toMatchObject({ version: 2, key: "bilibili:BV1xx411c7mD", title: "位置编码讲解" });

    // 同一个视频换个时间点：这次打开程序里不再联网，别的卡片也能直接拿到
    await loadLinkPreview(root, "https://www.bilibili.com/video/BV1xx411c7mD?t=10", deps);
    expect(get).toHaveBeenCalledTimes(2);
    expect(linkPreviewState(root, "https://www.bilibili.com/video/BV1xx411c7mD")).toEqual(state);

    // 下次打开程序（另一个项目路径模拟没记住的状态）：读存好的，不联网
    const other = freshRoot();
    const offline = fakeDeps({});
    offline.disk.set(cachePath.replace(root, other), cached);
    expect(await loadLinkPreview(other, "https://www.bilibili.com/video/BV1xx411c7mD", offline.deps)).toEqual({
      status: "ready",
      preview,
    });
    expect(offline.get).not.toHaveBeenCalled();
  });

  it("uses oEmbed for YouTube, follows a b23.tv short link, and says why a cover is missing", async () => {
    const watch = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    const youtube = fakeDeps({
      [`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`]: text(
        "https://www.youtube.com/oembed",
        JSON.stringify({ title: "Attention 讲解", thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg" }),
        "application/json",
      ),
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg": image("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"),
    });
    expect(await loadLinkPreview(freshRoot(), watch, youtube.deps)).toMatchObject({
      status: "ready",
      preview: { title: "Attention 讲解", image: { width: 1146 } },
    });

    const short = fakeDeps({
      "https://b23.tv/abc123": text(
        "https://www.bilibili.com/video/BV1xx411c7mD/",
        `<meta property="og:title" content="短链接里的视频_哔哩哔哩_bilibili">
         <meta property="og:image" content="https://i0.hdslb.com/b.png">`,
      ),
    });
    // 封面下不来：标题照样有，写上封面为什么没有；只有标题的不存，下次打开程序再取
    expect(await loadLinkPreview(freshRoot(), "https://b23.tv/abc123", short.deps)).toEqual({
      status: "ready",
      preview: { title: "短链接里的视频" },
      coverFailure: { code: "network", message: "offline: https://i0.hdslb.com/b.png" },
    });
    expect(short.disk.size).toBe(0);

    const plain = fakeDeps({ "https://example.com/a": text("https://example.com/a", "<title>没有封面的网页</title>") });
    expect(await loadLinkPreview(freshRoot(), "https://example.com/a", plain.deps)).toEqual({
      status: "ready",
      preview: { title: "没有封面的网页" },
      coverFailure: { code: "noCover" },
    });
  });

  it("says why there is no preview, doesn't retry by itself, and fetches again when asked", async () => {
    const root = freshRoot();
    const zhihu = "https://www.zhihu.com/question/1";
    let refuse = true;
    const { deps, get, disk } = fakeDeps({
      [zhihu]: () => {
        if (refuse) throw new LinkPreviewError("status", { status: 403 });
        return text(zhihu, "<title>问题</title>");
      },
      "https://www.xiaohongshu.com/explore/1": text(
        "https://www.rednote.com/website-login/error?redirectPath=x",
        "<title>小红书</title>",
      ),
      "https://linux.do/t/topic/9": text("https://linux.do/t/topic/9", "<html><body>空的</body></html>"),
    });

    expect(await loadLinkPreview(root, zhihu, deps)).toEqual({
      status: "failed",
      failure: { code: "status", status: 403 },
    });
    expect(await loadLinkPreview(root, zhihu, deps)).toMatchObject({ status: "failed" });
    expect(get).toHaveBeenCalledOnce();

    refuse = false;
    const retried = loadLinkPreview(root, zhihu, deps, { retry: true });
    expect(linkPreviewState(root, zhihu)).toEqual({ status: "loading" });
    expect(await retried).toMatchObject({ status: "ready", preview: { title: "问题" } });
    expect(get).toHaveBeenCalledTimes(2);

    // 跳到登录页的（小红书）不当成预览，免得卡片上显示登录页的标题
    expect(await loadLinkPreview(root, "https://www.xiaohongshu.com/explore/1", deps)).toEqual({
      status: "failed",
      failure: { code: "login" },
    });
    expect(await loadLinkPreview(root, "https://linux.do/t/topic/9", deps)).toEqual({
      status: "failed",
      failure: { code: "empty" },
    });
    expect(await loadLinkPreview(root, "https://example.com/offline", deps)).toEqual({
      status: "failed",
      failure: { code: "network", message: "offline: https://example.com/offline" },
    });
    expect(disk.size).toBe(0);
  });

  it("ignores a broken or old cache file and fetches again", async () => {
    const page = "https://example.com/post";
    const routes = (title: string) => ({
      [page]: text(page, `<title>${title}</title><meta property="og:image" content="https://example.com/c.png">`),
      "https://example.com/c.png": image("https://example.com/c.png"),
    });
    const first = freshRoot();
    const seed = fakeDeps(routes("旧的"));
    await loadLinkPreview(first, page, seed.deps);
    const [[path, saved]] = [...seed.disk.entries()];

    for (const broken of ["{ 写到一半", JSON.stringify({ ...JSON.parse(saved), version: 1, image: undefined })]) {
      const root = freshRoot();
      const { deps, disk } = fakeDeps(routes("重新取到的"));
      disk.set(path.replace(first, root), broken);
      expect(await loadLinkPreview(root, page, deps)).toMatchObject({
        status: "ready",
        preview: { title: "重新取到的" },
      });
      expect(JSON.parse(disk.get(path.replace(first, root))!).title).toBe("重新取到的");
    }
  });
});
