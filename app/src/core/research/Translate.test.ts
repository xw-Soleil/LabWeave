// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  generateText: vi.fn(),
  settings: {
    translateService: "google",
    translateNiutransKey: "",
    translateProxy: "system",
    translateProxyUrl: "http://127.0.0.1:7890",
    aiApiFormat: "openai",
    aiApiBaseUrl: "http://localhost:1234/v1",
    aiApiKey: "",
    aiModel: "local",
    aiCustomHeaders: "",
  },
}));
vi.mock("@/core/service/Settings", () => ({ Settings: mocks.settings }));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: mocks.fetch }));
vi.mock("ai", () => ({ generateText: mocks.generateText }));
let translateText: typeof import("./Translate").translateText;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const google = () =>
  json({
    src: "en",
    sentences: [{ trans: "研究" }, { src_translit: "/rɪˈsɜːtʃ/" }],
    dict: [{ pos: "noun", terms: ["研究", "调查"] }],
  });
const token = () =>
  new Response(
    'IG:"ABC123" data-iid="translator.1" params_AbusePreventionHelper = [123,"token",3600000]; <link rel="canonical" href="https://cn.bing.com/translator">',
  );
const bing = () => json([{ detectedLanguage: { language: "en" }, translations: [{ text: "译文" }] }]);
const qihoo = (fanyi = "译文", explain: unknown = { speech: {} }) =>
  json({ error: 0, msg: "succ", data: { fanyi, explain } });
const volcano = (translation = "译文") => json({ translation, detected_language: "en", base_resp: { status_code: 0 } });
/** 按网址里的一段字分发回答；没列出来的服务一律连不上 */
function serve(routes: Record<string, () => Response>) {
  mocks.fetch.mockImplementation(async (url: string) => {
    const hit = Object.keys(routes).find((part) => url.includes(part));
    if (!hit) throw new TypeError("unreachable");
    return routes[hit]();
  });
}
const hosts = () => mocks.fetch.mock.calls.map(([url]) => new URL(url).hostname);
const DIRECT = { all: { url: "http://127.0.0.1:9", noProxy: "*" } };

beforeEach(async () => {
  vi.resetModules();
  mocks.fetch.mockReset();
  mocks.generateText.mockReset();
  Object.assign(mocks.settings, {
    translateService: "google",
    translateNiutransKey: "",
    translateProxy: "system",
    translateProxyUrl: "http://127.0.0.1:7890",
    aiModel: "local",
    aiApiKey: "",
    aiCustomHeaders: "",
  });
  ({ translateText } = await import("./Translate"));
});

describe("translation services", () => {
  it("uses Google dictionary fields for one English word and returns an isolated cached value", async () => {
    mocks.fetch.mockResolvedValueOnce(google());
    const result = await translateText("research");
    expect(result).toEqual({
      text: "研究",
      service: "google",
      from: "en",
      to: "zh-CN",
      word: { phonetic: "/rɪˈsɜːtʃ/", meanings: [{ pos: "noun", terms: ["研究", "调查"] }] },
    });
    expect(new URL(mocks.fetch.mock.calls[0][0]).searchParams.getAll("dt")).toEqual(["t", "bd", "rm"]);
    result.word!.meanings[0].terms.push("changed");
    expect((await translateText("research")).word!.meanings[0].terms).toEqual(["研究", "调查"]);
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it("cleans PDF line breaks and translates mainly Chinese text to English", async () => {
    mocks.fetch.mockResolvedValueOnce(json({ src: "zh-CN", sentences: [{ trans: "Research method" }] }));
    expect(await translateText("研究的\n方法")).toEqual({
      text: "Research method",
      service: "google",
      from: "zh-CN",
      to: "en",
    });
    mocks.fetch.mockResolvedValueOnce(google());
    await translateText("inter-\n national\nresearch");
    expect(new URL(mocks.fetch.mock.calls[1][0]).searchParams.get("q")).toBe("international research");
  });

  it("falls back to Bing, uses its token host and remembers the actual service", async () => {
    serve({ "/translator": token, ttranslatev3: bing });
    expect(await translateText("some text")).toMatchObject({ service: "bing", to: "zh-CN", from: "en" });
    const [url, init] = mocks.fetch.mock.calls.find(([called]) => called.includes("ttranslatev3"))!;
    expect(url).toMatch(/^https:\/\/cn\.bing\.com\/ttranslatev3/);
    expect(init.body).toContain("token=token");
    const requests = mocks.fetch.mock.calls.length;
    expect((await translateText("some text")).service).toBe("bing");
    expect(mocks.fetch).toHaveBeenCalledTimes(requests);
  });

  it("goes through the system proxy unless the setting says to connect directly", async () => {
    mocks.fetch.mockImplementation(async () => google());
    await translateText("research");
    // 不写代理：联网组件自己去读系统代理
    expect(mocks.fetch.mock.calls[0][1]).not.toHaveProperty("proxy");
    mocks.settings.translateProxy = "direct";
    await translateText("another word");
    // 直连：声明所有地址都不经过代理
    expect(mocks.fetch.mock.calls[1][1].proxy).toEqual({ all: { url: "http://127.0.0.1:9", noProxy: "*" } });
  });

  it("sends requests through the proxy address the user entered", async () => {
    mocks.fetch.mockImplementation(async () => google());
    mocks.settings.translateProxy = "custom";
    mocks.settings.translateProxyUrl = " 127.0.0.1:7897 ";
    await translateText("research");
    // 只写「地址:端口」时补成 HTTP 代理
    expect(mocks.fetch.mock.calls[0][1].proxy).toEqual({ all: { url: "http://127.0.0.1:7897" } });
    // 带协议的照用，末尾多出来的斜杠去掉
    mocks.settings.translateProxyUrl = "http://proxy.lan:8080/";
    await translateText("another word");
    expect(mocks.fetch.mock.calls[1][1].proxy).toEqual({ all: { url: "http://proxy.lan:8080" } });
  });

  it.each(["", "socks5://127.0.0.1:7890", "http://", "not a proxy"])(
    "reports a proxy address it cannot use (%j) without sending anything",
    async (address) => {
      mocks.settings.translateProxy = "custom";
      mocks.settings.translateProxyUrl = address;
      await expect(translateText("research")).rejects.toThrow("translate.proxyAddress");
      expect(mocks.fetch).not.toHaveBeenCalled();
    },
  );

  it("tries a service that could not be reached last for five minutes, separately for each network route", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    serve({ "/translator": token, ttranslatev3: bing });
    expect((await translateText("first text")).service).toBe("bing");
    expect(hosts()[0]).toBe("translate.googleapis.com");
    mocks.fetch.mockClear();
    // 第二次不再先去碰刚才连不上的那几个
    expect((await translateText("second text")).service).toBe("bing");
    expect(hosts()).toEqual(["cn.bing.com"]);
    // 换一种联网方式要重新试；过了五分钟也重新试
    mocks.fetch.mockClear();
    mocks.settings.translateProxy = "direct";
    await translateText("third text");
    expect(hosts()[0]).toBe("translate.googleapis.com");
    mocks.settings.translateProxy = "system";
    vi.setSystemTime(Date.now() + 5 * 60 * 1000 + 1);
    mocks.fetch.mockClear();
    await translateText("fourth text");
    expect(hosts()[0]).toBe("translate.googleapis.com");
    vi.useRealTimers();
  });

  it("tries the other services after Bing and refreshes a rejected token only once", async () => {
    mocks.settings.translateService = "bing";
    serve({ "/translator": token, ttranslatev3: () => json({}, 403), googleapis: google });
    expect((await translateText("some text")).service).toBe("google");
    expect(mocks.fetch.mock.calls.filter(([url]) => url === "https://www.bing.com/translator")).toHaveLength(2);
    expect(hosts().slice(-3)).toEqual(["fanyi.so.com", "translate.volcengine.com", "translate.googleapis.com"]);
  });

  it("gets Bing word meanings and pronunciation without asking Google", async () => {
    mocks.settings.translateService = "bing";
    mocks.fetch
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(bing())
      .mockResolvedValueOnce(
        json([
          {
            translations: [
              { posTag: "NOUN", displayTarget: "研究" },
              { posTag: "NOUN", displayTarget: "调查" },
              { posTag: "VERB", displayTarget: "探究" },
            ],
          },
        ]),
      )
      .mockResolvedValueOnce(new Response('<div class="hd_prUS">[rɪˈsɜːrtʃ]</div>'));
    expect((await translateText("research")).word).toEqual({
      phonetic: "[rɪˈsɜːrtʃ]",
      meanings: [
        { pos: "NOUN", terms: ["研究", "调查"] },
        { pos: "VERB", terms: ["探究"] },
      ],
    });
    expect(mocks.fetch.mock.calls[2][0]).toContain("/tlookupv3?");
    expect(mocks.fetch.mock.calls[3][0]).toContain("/dict/SerpHoverTrans?");
  });

  it("rejects a forged canonical host", async () => {
    mocks.settings.translateService = "bing";
    mocks.fetch
      .mockResolvedValueOnce(
        new Response(
          'IG:"ABC" data-iid="id" params_AbusePreventionHelper = [1,"t",3600000]; <link rel="canonical" href="https://untrusted.example/">',
        ),
      )
      .mockResolvedValueOnce(bing());
    await translateText("some text");
    expect(mocks.fetch.mock.calls[1][0]).toMatch(/^https:\/\/www\.bing\.com\//);
  });

  it.each([
    [429, "translate.rateLimited"],
    [500, "translate.network"],
  ])("reports HTTP %s and does not cache failures", async (status, code) => {
    mocks.fetch.mockImplementation(async () => json({}, Number(status)));
    await expect(translateText("some text")).rejects.toThrow(String(code));
    mocks.fetch.mockReset().mockResolvedValueOnce(google());
    await expect(translateText("some text")).resolves.toMatchObject({ service: "google" });
  });

  it("reports malformed responses and rejects empty input without a request", async () => {
    mocks.fetch.mockImplementation(async () => json({}));
    await expect(translateText("some text")).rejects.toThrow("translate.failed");
    mocks.fetch.mockClear();
    await expect(translateText(" \n ")).rejects.toThrow("translate.failed");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("keeps only 300 entries, with separate entries for each preferred service", async () => {
    mocks.fetch.mockImplementation(async () => google());
    await translateText("entry 0");
    for (let i = 1; i <= 300; i++) await translateText(`entry ${i}`);
    await translateText("entry 0");
    expect(mocks.fetch).toHaveBeenCalledTimes(302);
    mocks.settings.translateService = "bing";
    mocks.fetch.mockReset().mockResolvedValueOnce(token()).mockResolvedValueOnce(bing());
    expect((await translateText("entry 0")).service).toBe("bing");
  });

  it("aborts an in-flight request without fallback, even with a custom abort reason", async () => {
    const controller = new AbortController();
    mocks.fetch.mockImplementation(
      (_url, { signal }) =>
        new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    );
    const result = translateText("some text", { signal: controller.signal });
    controller.abort(new Error("user cancelled"));
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.fetch).toHaveBeenCalledOnce();
    await expect(translateText("some text", { signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });
});

describe("services in mainland China", () => {
  beforeEach(() => {
    mocks.settings.translateService = "qihoo";
  });

  it("reads 360's dictionary for one English word and always connects directly", async () => {
    // 代理设置填错了也不影响：国内的服务不走代理
    mocks.settings.translateProxy = "custom";
    mocks.settings.translateProxyUrl = "not a proxy";
    serve({
      "fanyi.so.com": () =>
        qihoo("强壮", {
          phonetic: { 英: "[rəʊˈbʌst]", 美: "[roʊ'bʌst] [x] " },
          translation: ["adj.结实的；坚固耐用的;直截了当的；结实的;", "n.强壮", "adj.粗鲁的"],
        }),
    });
    expect(await translateText("robust")).toEqual({
      text: "强壮",
      service: "qihoo",
      to: "zh-CN",
      word: {
        phonetic: "roʊ'bʌst",
        meanings: [
          { pos: "adj.", terms: ["结实的", "坚固耐用的", "直截了当的", "粗鲁的"] },
          { pos: "n.", terms: ["强壮"] },
        ],
      },
    });
    const [url, init] = mocks.fetch.mock.calls[0];
    expect(url).toBe("https://fanyi.so.com/index/search");
    expect(init.headers).toMatchObject({ pro: "fanyi" });
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({
      eng: "1",
      ignore_trans: "0",
      query: "robust",
    });
    expect(init.proxy).toEqual(DIRECT);
  });

  it("asks 360 for English when the text is mainly Chinese, with no dictionary part for phrases", async () => {
    serve({ "fanyi.so.com": () => qihoo(" Research method ", { translation: ["n.研究"] }) });
    expect(await translateText("研究的方法")).toEqual({ text: "Research method", service: "qihoo", to: "en" });
    expect(new URLSearchParams(mocks.fetch.mock.calls[0][1].body).get("eng")).toBe("0");
  });

  it("keeps the translation when 360 sends a dictionary part it cannot read", async () => {
    serve({ "fanyi.so.com": () => qihoo("离散化", { phonetic: null, translation: "none" }) });
    expect(await translateText("discretize")).toEqual({ text: "离散化", service: "qihoo", to: "zh-CN" });
  });

  it("does not hand 360 text in scripts it cannot read", async () => {
    serve({ "fanyi.so.com": () => qihoo(), volcengine: () => volcano("The results are shown in Table 2.") });
    expect((await translateText("結果を表2に示す。")).service).toBe("volcano");
    expect(hosts()).toEqual(["translate.volcengine.com"]);
  });

  it("tries 360, Volcano, Google and Bing in that order", async () => {
    serve({});
    await expect(translateText("some text")).rejects.toThrow("translate.network");
    expect([...new Set(hosts())]).toEqual([
      "fanyi.so.com",
      "translate.volcengine.com",
      "translate.googleapis.com",
      "www.bing.com",
    ]);
  });

  it("reports why the services in front failed when the proxy address for Google and Bing is wrong", async () => {
    mocks.settings.translateProxy = "custom";
    mocks.settings.translateProxyUrl = "not a proxy";
    serve({});
    await expect(translateText("some text")).rejects.toThrow("translate.network");
    expect(hosts()).toEqual(["fanyi.so.com", "translate.volcengine.com"]);
  });

  it("turns PDF ligatures back into plain letters before sending", async () => {
    serve({ "fanyi.so.com": () => qihoo() });
    await translateText("ﬁnite diﬀerence");
    expect(new URLSearchParams(mocks.fetch.mock.calls[0][1].body).get("query")).toBe("finite difference");
  });

  it("gets Volcano's translation and dictionary together, and copes with words it does not list", async () => {
    mocks.settings.translateService = "volcano";
    const detail = JSON.stringify({
      errorCode: "0",
      result: [
        {
          ec: {
            basic: {
              usPhonetic: "stəˈbɪləti",
              ukPhonetic: "uk",
              explains: [{ pos: "n.", text: null, trans: "稳定（性），稳固（性）；坚定，恒心" }],
            },
          },
        },
      ],
    });
    serve({ "dict/detail": () => json({ details: [{ detail }] }), "translate/v1": () => volcano("稳定性") });
    expect(await translateText("stability")).toEqual({
      text: "稳定性",
      service: "volcano",
      from: "en",
      to: "zh-CN",
      word: { phonetic: "stəˈbɪləti", meanings: [{ pos: "n.", terms: ["稳定（性），稳固（性）", "坚定，恒心"] }] },
    });
    const [, init] = mocks.fetch.mock.calls.find(([url]) => url.includes("translate/v1"))!;
    expect(JSON.parse(init.body)).toEqual({ source_language: "", target_language: "zh", text: "stability" });
    expect(init.proxy).toEqual(DIRECT);

    serve({ "dict/detail": () => json({ details: [{ detail: "" }] }), "translate/v1": () => volcano("qwertyzx") });
    expect(await translateText("qwertyzx")).toEqual({ text: "qwertyzx", service: "volcano", from: "en", to: "zh-CN" });

    // 不是单词就不查词典
    mocks.fetch.mockClear();
    await translateText("two words");
    expect(mocks.fetch.mock.calls.map(([url]) => url)).toEqual(["https://translate.volcengine.com/crx/translate/v1/"]);
  });

  it("moves on when the translation drops a maths symbol, and keeps Volcano's if nothing better comes", async () => {
    // 减号被换成普通的横线不算丢
    serve({
      "fanyi.so.com": () => qihoo("设 u 满足渐近性 / 渐近性 / 渐近性"),
      volcengine: () => volcano("设 u 满足 ∂u/∂t = Δu - f。"),
    });
    expect((await translateText("Let u satisfy ∂u/∂t = Δu − f.")).service).toBe("volcano");

    serve({
      "fanyi.so.com": () => qihoo("设 v 满足"),
      volcengine: () => volcano("设v满足@v/@t=0。"),
      googleapis: () => json({ src: "en", sentences: [{ trans: "设 v 满足 ∂v/∂t = 0。" }] }),
    });
    expect((await translateText("Let v satisfy ∂v/∂t = 0.")).service).toBe("google");

    serve({ "fanyi.so.com": () => qihoo("360 的译文"), volcengine: () => volcano("火山的译文") });
    expect(await translateText("Let w satisfy ∂w/∂t = 0.")).toMatchObject({ service: "volcano", text: "火山的译文" });
    // 手里有垫底的译文时，刚连不上的 Google、Bing 不再去等
    mocks.fetch.mockClear();
    await translateText("Let z satisfy ∂z/∂t = 0.");
    expect(hosts()).toEqual(["fanyi.so.com", "translate.volcengine.com"]);
    // 垫底的译文也记下来，同一句不再重新请求
    mocks.fetch.mockClear();
    expect((await translateText("Let z satisfy ∂z/∂t = 0.")).text).toBe("火山的译文");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("uses NiuTrans with the key from settings and reports key problems without switching service", async () => {
    mocks.settings.translateService = "niutrans";
    await expect(translateText("some text")).rejects.toThrow("translate.keyMissing");
    expect(mocks.fetch).not.toHaveBeenCalled();

    mocks.settings.translateNiutransKey = " secret ";
    serve({ niutrans: () => json({ from: "auto", to: "zh", tgt_text: "译文 " }), "fanyi.so.com": () => qihoo() });
    expect(await translateText("some text")).toEqual({ text: "译文", service: "niutrans", to: "zh-CN" });
    const [url, init] = mocks.fetch.mock.calls[0];
    expect(url).toBe("https://api.niutrans.com/NiuTransServer/translation");
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({
      apikey: "secret",
      from: "auto",
      to: "zh",
      src_text: "some text",
    });
    expect(init.proxy).toEqual(DIRECT);

    mocks.fetch.mockClear();
    serve({
      niutrans: () => json({ error_code: "13001", error_msg: "Balance is insufficient." }),
      "fanyi.so.com": () => qihoo(),
    });
    await expect(translateText("other text")).rejects.toThrow("translate.keyRejected");
    expect(hosts()).toEqual(["api.niutrans.com"]);

    // 连不上才换别的服务
    serve({ "fanyi.so.com": () => qihoo() });
    expect((await translateText("third text")).service).toBe("qihoo");
  });
});

describe("AI translation", () => {
  beforeEach(() => {
    mocks.settings.translateService = "ai";
  });
  it("uses the configured provider with fixed JSON output and no automatic retries", async () => {
    mocks.generateText.mockResolvedValue({
      text: '```json\n{"text":"研究","from":"en","word":{"phonetic":"/r/","meanings":[{"pos":"n.","terms":["研究"]}]}}\n```',
    });
    expect(await translateText("research")).toMatchObject({ text: "研究", service: "ai", word: { phonetic: "/r/" } });
    expect(mocks.generateText.mock.calls[0][0]).toMatchObject({
      prompt: "research",
      maxRetries: 0,
      abortSignal: expect.any(AbortSignal),
    });
    expect(mocks.generateText.mock.calls[0][0].model.modelId).toBe("local");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("reports incomplete configuration without switching to a web service", async () => {
    mocks.settings.aiModel = "";
    await expect(translateText("some text")).rejects.toThrow("translate.aiNotConfigured");
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("keeps the translation when the model leaves out dictionary fields, and never adds them to phrases", async () => {
    mocks.generateText.mockResolvedValue({ text: '{"text":"翻译","word":{"meanings":[]}}' });
    expect(await translateText("research")).toMatchObject({ text: "翻译", service: "ai" });
    expect((await translateText("research")).word).toBeUndefined();
    expect((await translateText("some text")).word).toBeUndefined();
  });
});
