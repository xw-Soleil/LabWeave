// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkExtra, MAX_EXTRA, MAX_SOURCES, MAX_TOTAL, selectReportData, sessionId } from "./ReportSources";
import { ReportSourcesPicker, type ReportExtra } from "./ReportSourcesPicker";

const api = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn(), lstat: vi.fn(), readFile: vi.fn(), change: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: api.invoke }));
vi.mock("@/components/overlay-host", () => ({ OverlayHost: {} }));
vi.mock("@tauri-apps/plugin-fs", () => ({ lstat: api.lstat, readFile: api.readFile }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: api.open }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const id = "01234567-89ab-7def-8123-456789abcdef";
const data: ReportExtra = { kind: "data", label: "data.csv", extension: "csv", text: "name,value\r\n实验,12\r\n" };
const host = document.createElement("div");
let view: ReturnType<typeof createRoot>;
function Fixture() {
  const [extras, setExtras] = useState<ReportExtra[]>([]);
  return (
    <ReportSourcesPicker
      value={extras}
      onChange={(items) => {
        setExtras(items);
        api.change(items);
      }}
    />
  );
}

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(host);
  view = createRoot(host);
  await act(async () => view.render(<Fixture />));
});
afterEach(() => {
  act(() => view.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (item) => item.textContent?.startsWith(name) || item.ariaLabel === name,
  )!;
const click = (name: string) => act(async () => button(name).click());
const draft = () => document.querySelector("textarea")!;
function edit(text: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(draft(), text);
    draft().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("research sources", () => {
  it("loads only the chosen client, previews locally and attaches only the confirmed, edited excerpt", async () => {
    api.invoke.mockResolvedValueOnce([{ id, title: "论文", modified: 10 }]).mockResolvedValueOnce({
      messages: [
        { role: "user", text: "跳过这个问题" },
        { role: "assistant", text: "23%" },
      ],
      partial: true,
    });
    await click("add");
    expect(api.invoke).not.toHaveBeenCalled();
    await click("Codex");
    expect(api.invoke).toHaveBeenCalledExactlyOnceWith("list_report_sessions", { provider: "codex" });
    expect(api.change).not.toHaveBeenCalled();
    await click("论文");
    expect(api.invoke).toHaveBeenLastCalledWith("read_report_session", { provider: "codex", id });
    expect(document.querySelector("[role=status]")?.textContent).toBe("partial");
    expect(button("preview").disabled).toBe(true);
    const boxes = () => document.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
    act(() => boxes()[1].click());
    await click("preview");
    expect(draft().value).toBe("Codex\n23%");
    await click("back");
    expect(boxes()[1].checked).toBe(true);
    await click("preview");
    expect(api.change).not.toHaveBeenCalled();
    edit("23%（待核实）");
    await click("attach");
    expect(api.change).toHaveBeenLastCalledWith([{ kind: "codex", label: "Codex · 论文", text: "23%（待核实）" }]);
    await click("Codex · 论文");
    edit("23%");
    await click("save");
    expect(api.change).toHaveBeenLastCalledWith([{ kind: "codex", label: "Codex · 论文", text: "23%" }]);
    await click("remove");
    expect(api.change).toHaveBeenLastCalledWith([]);
    expect(api.invoke).toHaveBeenCalledTimes(2);
  });

  it("lets the user back out and paste after a client fails", async () => {
    api.invoke.mockRejectedValueOnce("unavailable");
    await click("add");
    await click("Claude Code");
    expect(document.querySelector("[role=alert]")?.textContent).toBe("unavailable");
    await click("back");
    await click("paste");
    edit("password = test-only-key");
    expect(button("attach").disabled).toBe(true);
    await click("back");
    await click("cancel");
    expect(api.change).not.toHaveBeenCalled();
  });

  it("preserves CSV and never silently slices large experiments", async () => {
    api.open.mockResolvedValue("/tmp/data.csv");
    const bytes = new TextEncoder().encode(data.text);
    api.lstat.mockResolvedValue({ isFile: true, size: bytes.length });
    api.readFile.mockResolvedValue(bytes);
    await click("add");
    await click("fileChoice");
    expect(api.change).not.toHaveBeenCalled();
    await click("attach");
    expect(api.change).toHaveBeenCalledWith([data]);
    api.lstat.mockResolvedValueOnce({ isFile: true, size: 3 * 1024 * 1024 });
    await expect(selectReportData("")).rejects.toThrow("size");
    api.lstat.mockResolvedValueOnce({ isFile: true, isSymlink: true, size: bytes.length });
    await expect(selectReportData("")).rejects.toThrow("file");
    expect(api.readFile).toHaveBeenCalledOnce();
    api.readFile.mockResolvedValueOnce(bytes.fill(255));
    await expect(selectReportData("")).rejects.toThrow();
  });

  it("checks budgets, duplicates, JSON syntax and accidental credentials", () => {
    expect(checkExtra(data, [])).toBeUndefined();
    expect(checkExtra({ ...data, text: "x".repeat(MAX_EXTRA + 1) }, [])).toBe("long");
    expect(checkExtra(data, [{ ...data, text: "x".repeat(MAX_TOTAL) }])).toBe("long");
    expect(checkExtra(data, Array(MAX_SOURCES).fill(data))).toBe("maximum");
    expect(checkExtra(data, [data])).toBe("duplicate");
    expect(checkExtra({ ...data, extension: "json" }, [])).toBe("json");
    expect(checkExtra({ ...data, text: "API_KEY=" + "x".repeat(20) }, [])).toBe("sensitive");
  });

  it("parses client links and IDs, never file paths", () => {
    expect(sessionId("codex://threads/" + id + "/")).toBe(id);
    expect(sessionId('claude --resume "' + id + '"')).toBe(id);
    expect(sessionId(id)).toBe(id);
    expect(sessionId("../" + id)).toBeUndefined();
  });
});
