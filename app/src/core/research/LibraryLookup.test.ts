// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  head: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: mocks.fetch }));
vi.mock("./PdfTools", () => ({ readPdfHead: mocks.head }));

import {
  downloadArxivPdf,
  downloadPaperPdf,
  findPaperId,
  lookupChanges,
  lookupItem,
  lookupPaper,
  lookupPaperForImport,
  recognizePdf,
} from "./LibraryLookup";

const reply = (body: string, status = 200) => ({ ok: status < 400, status, text: async () => body });
const crossref = JSON.stringify({
  status: "ok",
  message: {
    DOI: "10.1000/Example.1",
    type: "journal-article",
    title: ["Learning <i>fast</i> solvers &amp; more"],
    author: [{ given: "Ada", family: "Lovelace" }, { name: "The Solver Collaboration" }],
    issued: { "date-parts": [[2023, 5, 1]] },
    "container-title": ["Journal of Examples"],
    volume: "12",
    issue: "3",
    page: "45-67",
    URL: "https://doi.org/10.1000/example.1",
    abstract: "<jats:title>Abstract</jats:title><jats:p>We study  solvers.</jats:p>",
  },
});
const arxivFeed = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/2406.17763v2</id>
    <published>2024-06-25T17:59:59Z</published>
    <title>DiffusionPDE: Generative PDE-Solving
  under Partial Observation</title>
    <summary>  We introduce a general framework.
</summary>
    <author><name>Jiahe Huang</name></author>
    <author><name>Guandao Yang</name></author>
    <arxiv:doi>10.52202/079017-4140</arxiv:doi>
    <arxiv:journal_ref>NeurIPS 2024</arxiv:journal_ref>
  </entry>
</feed>`;
const arxivPage = `<!doctype html><html><head>
  <meta name="citation_title" content="DNN-MG: Methods &amp; results">
  <meta name="citation_arxiv_id" content="2307.14837">
  <meta name="citation_author" content="Margenberg, Nils">
  <meta name="citation_author" content="Jendersie, Robert">
  <meta name="citation_date" content="2023/07/27">
  <meta name="citation_doi" content="10.1016/j.cma.2023.116692">
  <meta name="citation_pdf_url" content="https://other.example/untrusted.pdf">
  <meta name="citation_abstract" content="A hybrid solver.">
</head><body><table><tr><td class="tablecell jref">Computer Methods 420C</td></tr></table></body></html>`;

beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.head.mockReset();
});

describe("finding a paper's identifier", () => {
  it.each([
    ["https://doi.org/10.1038/s41586-021-03819-2.", { doi: "10.1038/s41586-021-03819-2" }],
    ["see DOI: 10.1016/J.JCP.2018.10.045), and", { doi: "10.1016/j.jcp.2018.10.045" }],
    ["arXiv:2406.17763v2 [cs.LG] 20 Nov 2024", { arxiv: "2406.17763" }],
    ["https://arxiv.org/abs/2406.17763", { arxiv: "2406.17763" }],
    ["https://arxiv.org/html/2307.14837v1#S2", { arxiv: "2307.14837" }],
    ["https://arxiv.org/pdf/2307.14837v2.pdf?download=1", { arxiv: "2307.14837" }],
    ["arXiv:2307.14837v2。", { arxiv: "2307.14837" }],
    ["https://arxiv.org/abs/2307.148370", {}],
    ["https://arxiv.org/abs/2307.14837bad", {}],
    ["https://arxiv.org/abs/2307.14837v1extra", {}],
    ["https://arxiv.org/abs/hep-th/99010010", {}],
    ["https://notarxiv.org/abs/2307.14837", {}],
    ["https://arxiv.org/pdf/hep-th/9901001v3", { arxiv: "hep-th/9901001" }],
    [" 2406.17763 ", { arxiv: "2406.17763" }],
    ["https://doi.org/10.48550/arXiv.2406.17763", { arxiv: "2406.17763" }],
    ["version 2406.17763 of the software", {}],
    ["no identifier here", {}],
  ])("%s", (text, expected) => {
    const found = findPaperId(text);
    expect({ ...(found.doi && { doi: found.doi }), ...(found.arxiv && { arxiv: found.arxiv }) }).toEqual(expected);
  });
});

describe("looking a paper up online", () => {
  it("asks Crossref for a DOI and sends nothing but the identifier", async () => {
    mocks.fetch.mockResolvedValue(reply(crossref));
    expect(await lookupPaper({ doi: "10.1000/example.1" })).toEqual({
      title: "Learning fast solvers & more",
      authors: ["Ada Lovelace", "The Solver Collaboration"],
      year: "2023",
      venue: "Journal of Examples",
      itemType: "期刊文章",
      volume: "12",
      issue: "3",
      pages: "45-67",
      doi: "10.1000/example.1",
      url: "https://doi.org/10.1000/example.1",
      abstract: "We study solvers.",
    });
    expect(mocks.fetch).toHaveBeenCalledOnce();
    const [url, options] = mocks.fetch.mock.calls[0];
    expect(url).toBe("https://api.crossref.org/works/10.1000%2Fexample.1");
    expect(options.body).toBeUndefined();
  });

  it("asks arXiv for an arXiv number", async () => {
    mocks.fetch.mockResolvedValue(reply(arxivFeed));
    expect(await lookupPaper({ arxiv: "2406.17763" })).toEqual({
      title: "DiffusionPDE: Generative PDE-Solving under Partial Observation",
      authors: ["Jiahe Huang", "Guandao Yang"],
      year: "2024",
      venue: "NeurIPS 2024",
      itemType: "预印本",
      doi: "10.52202/079017-4140",
      arxiv: "2406.17763",
      url: "https://arxiv.org/abs/2406.17763",
      abstract: "We introduce a general framework.",
    });
    expect(mocks.fetch.mock.calls[0][0]).toBe("https://export.arxiv.org/api/query?id_list=2406.17763");
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it("imports the requested arXiv URL with its PDF when the metadata API is unavailable", async () => {
    const url = "https://arxiv.org/abs/2307.14837";
    const pdf = new TextEncoder().encode("%PDF-1.7 body");
    mocks.fetch
      .mockResolvedValueOnce(reply("service unavailable", 503))
      .mockResolvedValueOnce(reply(arxivPage))
      .mockResolvedValueOnce({ ok: true, arrayBuffer: async () => pdf.buffer });
    const paper = await lookupPaperForImport(findPaperId(url));
    expect(paper.fields).toEqual({
      title: "DNN-MG: Methods & results",
      authors: ["Nils Margenberg", "Robert Jendersie"],
      year: "2023",
      itemType: "预印本",
      doi: "10.1016/j.cma.2023.116692",
      venue: "Computer Methods 420C",
      arxiv: "2307.14837",
      url,
      abstract: "A hybrid solver.",
    });
    expect(new TextDecoder().decode(await downloadPaperPdf(paper))).toBe("%PDF-1.7 body");
    expect(mocks.fetch.mock.calls.map(([requestUrl]) => requestUrl)).toEqual([
      "https://export.arxiv.org/api/query?id_list=2307.14837",
      url,
      "https://arxiv.org/pdf/2307.14837",
    ]);
  });

  it("falls back to the official page when the API times out", async () => {
    vi.useFakeTimers();
    try {
      mocks.fetch
        .mockImplementationOnce(
          (_url, { signal }) =>
            new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))),
        )
        .mockResolvedValueOnce(reply(arxivPage));
      const result = lookupItem({ arxiv: "2307.14837" });
      await vi.advanceTimersByTimeAsync(6000);
      await expect(result).resolves.toMatchObject({ arxiv: "2307.14837", year: "2023" });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a different paper or a challenge page, including 200 responses", async () => {
    for (const page of [arxivPage.replace("2307.14837", "2307.14838"), "<title>Please sign in</title>"]) {
      mocks.fetch.mockResolvedValueOnce(reply(arxivFeed)).mockResolvedValueOnce(reply(page));
      await expect(lookupPaper({ arxiv: "2307.14837" })).rejects.toThrow("library.lookupUnavailable");
    }
  });

  it.each([
    [429, "library.lookupRateLimited"],
    [504, "library.lookupTimeout"],
    [503, "library.lookupUnavailable"],
    [404, "library.lookupNotFound"],
  ])("reports the arXiv page failure after a failed API request (HTTP %i)", async (status, message) => {
    mocks.fetch.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(reply("", status));
    await expect(lookupPaper({ arxiv: "2307.14837" })).rejects.toThrow(message);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it("refuses malformed IDs before opening either arXiv endpoint", async () => {
    await expect(lookupPaper({ arxiv: "../bad?key=value" })).rejects.toThrow("library.lookupNoId");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("tells unknown identifiers, network failures and missing identifiers apart", async () => {
    mocks.fetch.mockResolvedValue(reply("Resource not found.", 404));
    await expect(lookupPaper({ doi: "10.1000/none" })).rejects.toThrow("library.lookupNotFound");
    mocks.fetch.mockResolvedValue(reply('<feed xmlns="http://www.w3.org/2005/Atom"></feed>'));
    await expect(lookupPaper({ arxiv: "0000.00000" })).rejects.toThrow("library.lookupNotFound");
    mocks.fetch.mockRejectedValue(new Error("offline"));
    await expect(lookupPaper({ doi: "10.1000/example.1" })).rejects.toThrow("library.lookupNetwork");
    mocks.fetch.mockResolvedValue(reply("busy", 503));
    await expect(lookupPaper({ doi: "10.1000/example.1" })).rejects.toThrow("library.lookupUnavailable");
    await expect(lookupPaper({})).rejects.toThrow("library.lookupNoId");
  });
});

describe("recognising an imported PDF", () => {
  it("looks up only the embedded title and requires a unique matching result", async () => {
    const title = "Learning fast solvers & more";
    const work = {
      title: ["Learning fast solvers &amp; more"],
      DOI: "10.1000/example.1",
      author: [{ name: "Example Group" }],
      issued: { "date-parts": [[2023]] },
    };
    mocks.head.mockResolvedValue({ text: "Unrelated page contents", title, author: "" });
    const results = (items: unknown[]) => reply(JSON.stringify({ message: { items } }));
    const other = { ...work, title: ["Learning different solvers"] };
    mocks.fetch.mockResolvedValueOnce(results([other, work]));
    expect(await recognizePdf("/paper.pdf")).toMatchObject({
      source: "online",
      fields: { title, doi: "10.1000/example.1", authors: ["Example Group"], year: "2023" },
    });
    expect(mocks.fetch.mock.calls[0][0]).toBe(
      `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(title)}&rows=5`,
    );
    for (const items of [[other], [work, { ...work, DOI: "10.1000/another" }]]) {
      mocks.fetch.mockResolvedValueOnce(results(items));
      expect(await recognizePdf("/paper.pdf")).toMatchObject({ source: "pdf", fields: { title, authors: [] } });
    }
  });

  it("uses the arXiv stamp on the first page", async () => {
    mocks.head.mockResolvedValue({ text: "DiffusionPDE\narXiv:2406.17763v2 [cs.LG]", title: "", author: "" });
    mocks.fetch.mockResolvedValue(reply(arxivFeed));
    const found = await recognizePdf("/downloads/2406.17763v2.pdf");
    expect(found.source).toBe("online");
    expect(found.fields).toMatchObject({ title: expect.stringMatching(/^DiffusionPDE/), arxiv: "2406.17763" });
    expect(mocks.head).toHaveBeenCalledWith("/downloads/2406.17763v2.pdf");
  });

  it("accepts a DOI only when its title really is on the first pages", async () => {
    mocks.fetch.mockResolvedValue(reply(crossref));
    mocks.head.mockResolvedValue({
      text: "Learning fast sol-\nvers & more\nAda Lovelace\nhttps://doi.org/10.1000/example.1",
      title: "",
      author: "",
    });
    expect((await recognizePdf("/a.pdf")).source).toBe("online");
    mocks.head.mockResolvedValue({
      text: "A different paper\nwhich cites https://doi.org/10.1000/example.1",
      title: "A Different Paper",
      author: "Grace Hopper and Alan Turing; Kurt Goedel",
    });
    const other = await recognizePdf("/b.pdf");
    expect(other.source).toBe("pdf");
    expect(other.fields).toEqual({
      title: "A Different Paper",
      authors: ["Grace Hopper", "Alan Turing", "Kurt Goedel"],
    });
    expect(other.problem).toEqual(new Error("library.lookupMismatch"));
  });

  it("falls back to the PDF's own title, then to nothing, and reports what went wrong", async () => {
    mocks.head.mockResolvedValue({ text: "doi:10.1000/example.1", title: "Offline Paper", author: "" });
    mocks.fetch.mockRejectedValue(new Error("offline"));
    const offline = await recognizePdf("/a.pdf");
    expect(offline).toMatchObject({ source: "pdf", fields: { title: "Offline Paper", doi: "10.1000/example.1" } });
    expect(offline.problem).toEqual(new Error("library.lookupNetwork"));

    mocks.head.mockResolvedValue({ text: "plain text", title: "Microsoft Word - draft.docx", author: "me" });
    expect(await recognizePdf("/a.pdf")).toEqual({ fields: { title: "", authors: [] }, source: "none" });
    expect(mocks.fetch).toHaveBeenCalledOnce();

    mocks.head.mockRejectedValue(new Error("pdf.locked"));
    expect(await recognizePdf("/a.pdf")).toMatchObject({ source: "none", problem: new Error("pdf.locked") });
  });
});

describe("filling in an item that is already in the library", () => {
  it("looks up the item's own DOI first and falls back to its arXiv number", async () => {
    mocks.fetch.mockResolvedValue(reply(crossref));
    const item = { doi: "10.1000/EXAMPLE.1", arxiv: "2406.17763v2", pdfPath: "/library/a.pdf" };
    expect(await lookupItem(item)).toMatchObject({ itemType: "期刊文章", doi: "10.1000/example.1" });
    expect(mocks.fetch.mock.calls.map(([url]) => url)).toEqual(["https://api.crossref.org/works/10.1000%2Fexample.1"]);

    mocks.fetch.mockReset();
    mocks.fetch.mockResolvedValueOnce(reply("Resource not found.", 404)).mockResolvedValueOnce(reply(arxivFeed));
    expect(await lookupItem(item)).toMatchObject({ itemType: "预印本", arxiv: "2406.17763" });
    expect(mocks.fetch.mock.calls[1][0]).toBe("https://export.arxiv.org/api/query?id_list=2406.17763");
    expect(mocks.head).not.toHaveBeenCalled();

    // arXiv 自己发的 DOI 不去问 Crossref
    mocks.fetch.mockReset();
    mocks.fetch.mockResolvedValue(reply(arxivFeed));
    await lookupItem({ doi: "10.48550/arXiv.2406.17763" });
    expect(mocks.fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://export.arxiv.org/api/query?id_list=2406.17763",
    ]);
  });

  it("keeps the failure when the DOI lookup fails for a reason other than an unknown DOI", async () => {
    mocks.fetch.mockRejectedValue(new Error("offline"));
    await expect(lookupItem({ doi: "10.1000/example.1", arxiv: "2406.17763" })).rejects.toThrow(
      "library.lookupNetwork",
    );
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it("reads the item's PDF when no identifier is registered", async () => {
    mocks.head.mockResolvedValue({ text: "DiffusionPDE\narXiv:2406.17763v2 [cs.LG]", title: "", author: "" });
    mocks.fetch.mockResolvedValue(reply(arxivFeed));
    expect(await lookupItem({ pdfPath: "/library/a.pdf" })).toMatchObject({ arxiv: "2406.17763" });
    expect(mocks.head).toHaveBeenCalledWith("/library/a.pdf");

    mocks.head.mockResolvedValue({ text: "no identifier", title: "Some Title", author: "" });
    mocks.fetch.mockResolvedValue(reply('{"message":{"items":[]}}'));
    await expect(lookupItem({ pdfPath: "/library/a.pdf" })).rejects.toThrow("library.lookupNotFound");
    mocks.head.mockResolvedValue({ text: "doi:10.1000/example.1", title: "", author: "" });
    mocks.fetch.mockRejectedValue(new Error("offline"));
    await expect(lookupItem({ pdfPath: "/library/a.pdf" })).rejects.toThrow("library.lookupNetwork");
    await expect(lookupItem({})).rejects.toThrow("library.lookupNoIdItem");
  });

  const existing = {
    title: "paper_v3_final",
    authors: [],
    status: "reading" as const,
    collections: ["PDE"],
    tags: ["重要"],
    trashed: false,
  };
  const online = {
    title: "Learning fast solvers & more",
    authors: ["Ada Lovelace"],
    year: "2023",
    venue: "Journal of Examples",
    itemType: "期刊文章",
    volume: "",
    doi: "10.1000/example.1",
    abstract: "We study solvers.",
  };

  it("fills empty fields at once and asks before replacing ones that differ", () => {
    expect(lookupChanges({ ...existing, itemType: "其他" }, online)).toEqual({
      fill: {
        authors: ["Ada Lovelace"],
        year: "2023",
        venue: "Journal of Examples",
        itemType: "期刊文章",
        doi: "10.1000/example.1",
        abstract: "We study solvers.",
      },
      replace: { title: "Learning fast solvers & more" },
    });
  });

  it("changes nothing when the item already says the same thing", () => {
    const item = {
      ...existing,
      title: "Learning Fast Solvers &  More.",
      authors: ["Ada  Lovelace"],
      year: "2023",
      venue: "journal of examples",
      itemType: "期刊文章",
      volume: "12",
      doi: "10.1000/OTHER",
      abstract: "My own summary.",
    };
    // 查回来的空值不清掉已有的；编号和摘要已经有了就不动
    expect(lookupChanges(item, online)).toEqual({ fill: {}, replace: {} });
  });

  it("does not turn a published record back into a preprint", () => {
    const item = { ...existing, title: "DiffusionPDE", venue: "NeurIPS 2024", itemType: "会议论文" };
    const preprint = { title: "DiffusionPDE", venue: "arXiv", itemType: "预印本", arxiv: "2406.17763" };
    expect(lookupChanges(item, preprint)).toEqual({ fill: { arxiv: "2406.17763" }, replace: {} });
    expect(lookupChanges({ ...item, venue: undefined, itemType: undefined }, preprint).fill).toEqual({
      venue: "arXiv",
      itemType: "预印本",
      arxiv: "2406.17763",
    });
    expect(lookupChanges(item, { ...online, title: "DiffusionPDE" }).replace).toEqual({
      venue: "Journal of Examples",
      itemType: "期刊文章",
    });
  });
});

describe("downloading a paper's PDF", () => {
  const file = (text: string, status = 200) => ({
    ok: status < 400,
    status,
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  });

  it("tries the DOI's PDF links, skipping an inaccessible version and ignoring links to other formats", async () => {
    const work = JSON.parse(crossref).message;
    work.link = [
      { "content-type": "text/xml", URL: "https://example.org/full.xml" },
      { "content-type": "application/pdf", URL: "https://example.org/restricted" },
      { "content-type": "application/pdf", URL: "https://example.org/open" },
    ];
    mocks.fetch
      .mockResolvedValueOnce(reply(JSON.stringify({ message: work })))
      .mockResolvedValueOnce(file("<html>Sign in</html>"))
      .mockResolvedValueOnce(file("%PDF-1.7"));
    const paper = await lookupPaperForImport({ doi: "10.1000/example.1" });
    expect(new TextDecoder().decode(await downloadPaperPdf(paper))).toBe("%PDF-1.7");
    expect(mocks.fetch.mock.calls.slice(1).map(([url]) => url)).toEqual([
      "https://example.org/restricted",
      "https://example.org/open",
    ]);
  });

  it("also asks the DOI resolver for a PDF and refuses a redirect to a local address", async () => {
    const paper = { fields: { doi: "10.1000/example" }, pdfUrls: [] };
    mocks.fetch.mockResolvedValueOnce({ status: 302, headers: new Headers({ location: "https://localhost/paper" }) });
    await expect(downloadPaperPdf(paper)).rejects.toThrow("library.lookupNoPdf");
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.fetch).toHaveBeenCalledWith(
      "https://doi.org/10.1000/example",
      expect.objectContaining({ headers: { Accept: "application/pdf" }, maxRedirections: 0 }),
    );
  });

  it("fetches the public PDF by number and returns its bytes", async () => {
    mocks.fetch.mockResolvedValue(file("%PDF-1.7 body"));
    expect(new TextDecoder().decode(await downloadArxivPdf("2406.17763"))).toBe("%PDF-1.7 body");
    expect(mocks.fetch.mock.calls[0][0]).toBe("https://arxiv.org/pdf/2406.17763");
    await downloadArxivPdf("hep-th/9901001");
    expect(mocks.fetch.mock.calls[1][0]).toBe("https://arxiv.org/pdf/hep-th/9901001");
  });

  it("refuses anything that is not a PDF and tells a missing PDF from a network failure", async () => {
    mocks.fetch.mockResolvedValue(file("<html>PDF unavailable</html>"));
    await expect(downloadArxivPdf("2406.17763")).rejects.toThrow("library.lookupNoPdf");
    mocks.fetch.mockResolvedValue(file("", 404));
    await expect(downloadArxivPdf("2406.17763")).rejects.toThrow("library.lookupNoPdf");
    mocks.fetch.mockRejectedValue(new Error("offline"));
    await expect(downloadArxivPdf("2406.17763")).rejects.toThrow("library.lookupNetwork");
    mocks.fetch.mockResolvedValue({ ok: true, status: 200, arrayBuffer: () => Promise.reject(new Error("cut")) });
    await expect(downloadArxivPdf("2406.17763")).rejects.toThrow("library.lookupNetwork");
  });

  it("never builds an address from something that is not an arXiv number", async () => {
    await expect(downloadArxivPdf("../../evil?x=1")).rejects.toThrow("library.lookupNoId");
    await expect(downloadArxivPdf("2406.17763/../../x")).rejects.toThrow("library.lookupNoId");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
