import { describe, expect, it, vi } from "vitest";
import { AI_PROVIDER_PRESETS, findAIProviderPreset, listAIModels } from "./AIProviderPresets";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("AI provider presets", () => {
  it("has unique ids and https addresses except for the local Ollama", () => {
    expect(new Set(AI_PROVIDER_PRESETS.map((preset) => preset.id)).size).toBe(AI_PROVIDER_PRESETS.length);
    for (const preset of AI_PROVIDER_PRESETS) {
      expect(preset.baseUrl.startsWith(preset.id === "ollama" ? "http://localhost" : "https://")).toBe(true);
    }
  });

  it("recognizes the preset from what is filled in, ignoring a trailing slash and case", () => {
    expect(findAIProviderPreset({ aiApiFormat: "openai", aiApiBaseUrl: "https://API.deepseek.com/v1/" })?.id).toBe(
      "deepseek",
    );
    // Claude 格式留空时走官方地址
    expect(findAIProviderPreset({ aiApiFormat: "anthropic", aiApiBaseUrl: "" })?.id).toBe("anthropic");
    expect(findAIProviderPreset({ aiApiFormat: "anthropic", aiApiBaseUrl: "https://api.deepseek.com/v1" })).toBe(
      undefined,
    );
    expect(findAIProviderPreset({ aiApiFormat: "openai", aiApiBaseUrl: "https://my.proxy/v1" })).toBe(undefined);
  });
});

describe("listAIModels", () => {
  it("asks an OpenAI-compatible service with a bearer key and sorts the ids", async () => {
    const wireFetch = vi.fn(async () =>
      jsonResponse({ data: [{ id: "b-model" }, { id: "a-model" }, { id: "b-model" }] }),
    );
    const models = await listAIModels(
      { aiApiFormat: "openai", aiApiBaseUrl: "https://api.example.com/v1/", aiApiKey: " sk-1 " },
      wireFetch,
    );
    expect(models).toEqual(["a-model", "b-model"]);
    expect(wireFetch).toHaveBeenCalledWith("https://api.example.com/v1/models", {
      headers: { Authorization: "Bearer sk-1" },
      signal: undefined,
    });
  });

  it("sends the Claude headers and leaves out an empty key", async () => {
    const wireFetch = vi.fn(async () => jsonResponse({ data: [{ id: "claude-x" }] }));
    await listAIModels({ aiApiFormat: "anthropic", aiApiBaseUrl: "", aiApiKey: "" }, wireFetch);
    expect(wireFetch).toHaveBeenCalledWith("https://api.anthropic.com/v1/models", {
      headers: { "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      signal: undefined,
    });
  });

  it("accepts a models list with names and strips the models/ prefix", async () => {
    const wireFetch = vi.fn(async () => jsonResponse({ models: [{ name: "models/gemini-x" }, "plain"] }));
    expect(
      await listAIModels({ aiApiFormat: "openai", aiApiBaseUrl: "https://g.example/v1", aiApiKey: "k" }, wireFetch),
    ).toEqual(["gemini-x", "plain"]);
  });

  it("reports the status code and the provider's words when the request is refused", async () => {
    const wireFetch = vi.fn(async () => new Response("invalid api key", { status: 401 }));
    await expect(
      listAIModels({ aiApiFormat: "openai", aiApiBaseUrl: "https://api.example.com/v1", aiApiKey: "x" }, wireFetch),
    ).rejects.toThrow("API 请求失败 (401): invalid api key");
  });

  it("rejects an answer that has no model list", async () => {
    const wireFetch = vi.fn(async () => jsonResponse({ object: "error" }));
    await expect(
      listAIModels({ aiApiFormat: "openai", aiApiBaseUrl: "https://api.example.com/v1", aiApiKey: "x" }, wireFetch),
    ).rejects.toThrow("models.unexpected");
  });
});
