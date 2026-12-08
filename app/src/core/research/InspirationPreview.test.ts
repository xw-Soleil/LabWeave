// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  LINK_PREVIEW_DIRECTORY,
  linkPreviewKey,
  loadLinkPreview,
  parsePagePreview,
  publicPreviewUrl,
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

/** 假的网络和磁盘：网址 → 回应（函数可以按网址决定回什么，抛错就是连不上） */
function fakeDeps(routes: Record<string, PreviewResponse | (() => PreviewResponse)>) {
  const disk = new Map<string, string>();
  const images = new Map<string, Uint8Array>();
  const get = vi.fn(async (url: string) => {
    const route = routes[url];
    if (!route) throw new Error(`offline: ${url}`);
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

  it("gets a Bilibili video's title and cover from its video info, saves the cover in the project and caches both", async () => {
    const root = freshRoot();
    const { deps, get, disk, images } = fakeDeps({
      "https://api.bilibili.com/x/web-interface/view?bvid=BV1xx411c7mD": text(
        "https://api.bilibili.com/x/web-interface/view?bvid=BV1xx411c7mD",
        JSON.stringify({ code: 0, data: { title: "位置编码讲解", pic: "http://i0.hdslb.com/bfs/archive/a.png" } }),
        "application/json",
      ),
      "https://i0.hdslb.com/bfs/archive/a.png": {
        url: "https://i0.hdslb.com/bfs/archive/a.png",
        type: "image/png",
        bytes: png(1146, 717),
      },
    });

    const preview = await loadLinkPreview(root, "https://www.bilibili.com/video/BV1xx411c7mD?t=754", deps);

    expect(preview?.title).toBe("位置编码讲解");
    expect(preview?.image).toMatchObject({ width: 1146, height: 717 });
    expect(preview?.image?.path.startsWith(`${LINK_PREVIEW_DIRECTORY}/`)).toBe(true);
    expect([...images.keys()]).toEqual([`${root}/${preview!.image!.path}`]);
    const [[cachePath, cached]] = [...disk.entries()];
    expect(cachePath.startsWith(`${root}/${LINK_PREVIEW_DIRECTORY}/`)).toBe(true);
    expect(JSON.parse(cached)).toMatchObject({ version: 1, key: "bilibili:BV1xx411c7mD", title: "位置编码讲解" });

    // 同一个视频换个时间点：这次打开程序里不再联网
    await loadLinkPreview(root, "https://www.bilibili.com/video/BV1xx411c7mD?t=10", deps);
    expect(get).toHaveBeenCalledTimes(2);

    // 下次打开程序（另一个项目路径模拟没记住的状态）：读存好的，不联网
    const other = freshRoot();
    const offline = fakeDeps({});
    offline.disk.set(cachePath.replace(root, other), cached);
    expect(await loadLinkPreview(other, "https://www.bilibili.com/video/BV1xx411c7mD", offline.deps)).toEqual(preview);
    expect(offline.get).not.toHaveBeenCalled();
  });

  it("uses oEmbed for YouTube, and follows a b23.tv short link to the video", async () => {
    const watch = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    const youtube = fakeDeps({
      [`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`]: text(
        "https://www.youtube.com/oembed",
        JSON.stringify({ title: "Attention 讲解", thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg" }),
        "application/json",
      ),
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg": {
        url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        type: "image/png",
        bytes: png(480, 360),
      },
    });
    expect(await loadLinkPreview(freshRoot(), watch, youtube.deps)).toMatchObject({
      title: "Attention 讲解",
      image: { width: 480, height: 360 },
    });

    const short = fakeDeps({
      "https://b23.tv/abc123": text("https://www.bilibili.com/video/BV1xx411c7mD", "<html></html>"),
      "https://api.bilibili.com/x/web-interface/view?bvid=BV1xx411c7mD": text(
        "https://api.bilibili.com/x/web-interface/view?bvid=BV1xx411c7mD",
        JSON.stringify({ code: 0, data: { title: "短链接里的视频", pic: "https://i0.hdslb.com/b.png" } }),
        "application/json",
      ),
    });
    // 封面下不来：标题照样有
    expect(await loadLinkPreview(freshRoot(), "https://b23.tv/abc123", short.deps)).toEqual({
      title: "短链接里的视频",
    });
  });

  it("gives no preview when the site can't be reached, and doesn't retry in this session", async () => {
    const root = freshRoot();
    const { deps, get, disk } = fakeDeps({});
    expect(await loadLinkPreview(root, "https://www.zhihu.com/question/1", deps)).toBeUndefined();
    expect(await loadLinkPreview(root, "https://www.zhihu.com/question/1", deps)).toBeUndefined();
    expect(get).toHaveBeenCalledOnce();
    expect(disk.size).toBe(0);
  });

  it("ignores a broken cache file and fetches again", async () => {
    const root = freshRoot();
    const page = "https://example.com/post";
    const { deps, disk } = fakeDeps({ [page]: text(page, "<title>重新取到的</title>") });
    const first = freshRoot();
    const seed = fakeDeps({ [page]: text(page, "<title>旧的</title>") });
    await loadLinkPreview(first, page, seed.deps);
    const [[path]] = [...seed.disk.entries()];
    disk.set(path.replace(first, root), "{ 写到一半");

    expect(await loadLinkPreview(root, page, deps)).toEqual({ title: "重新取到的" });
    expect(JSON.parse(disk.get(path.replace(first, root))!).title).toBe("重新取到的");
  });
});
