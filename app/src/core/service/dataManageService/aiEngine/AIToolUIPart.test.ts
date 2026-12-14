import { describe, expect, it } from "vitest";
import {
  aiErrorNeedsSettings,
  baseToolName,
  classifyAIError,
  getAIToolPartName,
  isAIToolPart,
  splitSelectionContext,
  summarizeToolInput,
} from "./AIToolUIPart";

describe("AI tool UI parts", () => {
  it("recognizes built-in and dynamic tool parts", () => {
    expect(isAIToolPart({ type: "tool-delete_node" })).toBe(true);
    expect(isAIToolPart({ type: "dynamic-tool", toolName: "mcp__demo__remove" })).toBe(true);
    expect(isAIToolPart({ type: "text" })).toBe(false);
  });

  it("gets the visible tool name from both part formats", () => {
    expect(getAIToolPartName({ type: "tool-delete_node" })).toBe("delete_node");
    expect(getAIToolPartName({ type: "dynamic-tool", toolName: "mcp__demo__remove" })).toBe("mcp__demo__remove");
  });

  it("does not treat a dynamic part without a tool name as a tool", () => {
    expect(isAIToolPart({ type: "dynamic-tool" })).toBe(false);
    expect(() => getAIToolPartName({ type: "dynamic-tool" })).toThrow(/tool name/i);
  });
});

describe("tool labels", () => {
  it("maps whiteboard tools called through MCP back to their own names", () => {
    expect(baseToolName("mcp__labweave__dump_workspace")).toBe("dump_workspace");
    expect(baseToolName("mcp.labweave.search_pdf")).toBe("search_pdf");
    // 旧名字留在以前的聊天记录里，照样认
    expect(baseToolName("mcp__research-workbench__dump_workspace")).toBe("dump_workspace");
    expect(baseToolName("mcp.research-workbench.search_pdf")).toBe("search_pdf");
    expect(baseToolName("read_pdf_text")).toBe("read_pdf_text");
    expect(baseToolName("mcp__other__dump_workspace")).toBe("mcp__other__dump_workspace");
    expect(baseToolName("Bash")).toBe("Bash");
  });

  it("summarizes what the tool looks at, preferring the query and file name", () => {
    expect(summarizeToolInput({ path: "/r/论文/a.pdf", pages: "1-3" })).toBe("a.pdf");
    expect(summarizeToolInput({ library: "attention.pdf", query: "  self\n attention " })).toBe("self attention");
    expect(summarizeToolInput({ text: "x".repeat(60) }, 10)).toBe(`${"x".repeat(10)}…`);
    expect(summarizeToolInput({ refs: ["n1"] })).toBe("");
    expect(summarizeToolInput(undefined)).toBe("");
  });
});

describe("AI error kinds", () => {
  it.each([
    ["401 Unauthorized: Incorrect API key provided", "auth"],
    ["You exceeded your current quota (insufficient_quota)", "quota"],
    ["429 Too Many Requests", "rateLimit"],
    ["The model `gpt-9` does not exist", "model"],
    ["This model's maximum context length is 8192 tokens", "context"],
    ["404 page not found", "notFound"],
    ["error sending request for url (https://api.example.com)", "network"],
    ["Request timed out", "timeout"],
    ["502 Bad Gateway", "server"],
    ["something odd", "unknown"],
  ] as const)("%s → %s", (message, kind) => {
    expect(classifyAIError(message)).toBe(kind);
  });

  it("only points to the settings when changing a setting can fix it", () => {
    expect(aiErrorNeedsSettings("auth")).toBe(true);
    expect(aiErrorNeedsSettings("model")).toBe(true);
    expect(aiErrorNeedsSettings("network")).toBe(false);
    expect(aiErrorNeedsSettings("rateLimit")).toBe(false);
  });
});

describe("selection context in user messages", () => {
  it("splits the selected refs and card contents from what the user typed", () => {
    expect(
      splitSelectionContext("[selected: n1 e2]\n<selected-cards>\n- n1 「A」\n</selected-cards>\n这两张有什么关系？"),
    ).toEqual({ refs: ["n1", "e2"], body: "这两张有什么关系？" });
    expect(splitSelectionContext("[selected: n3]\n老格式")).toEqual({ refs: ["n3"], body: "老格式" });
    expect(splitSelectionContext("没选东西")).toEqual({ refs: [], body: "没选东西" });
  });
});
