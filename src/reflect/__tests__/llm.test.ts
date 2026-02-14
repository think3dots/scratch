import { describe, it, expect, vi, beforeEach } from "vitest";
import { createLLMProvider, LLMError } from "../services/llm";
import { OpenRouterProvider } from "../services/llm-openrouter";
import { OllamaProvider } from "../services/llm-ollama";
import type { LLMConfig, ChatMessage } from "../types";

function mockFetchResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    headers: new Headers(),
    redirected: false,
    statusText: "OK",
    type: "basic",
    url: "",
    clone: () => mockFetchResponse(body, status),
    body: null,
    bodyUsed: false,
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    blob: () => Promise.resolve(new Blob()),
    formData: () => Promise.resolve(new FormData()),
    text: () => Promise.resolve(""),
    bytes: () => Promise.resolve(new Uint8Array()),
  } as Response;
}

describe("createLLMProvider", () => {
  it("returns OpenRouterProvider for openrouter config", () => {
    const config: LLMConfig = { provider: "openrouter", apiKey: "sk-test", model: "gpt-4" };
    const provider = createLLMProvider(config);
    expect(provider).toBeInstanceOf(OpenRouterProvider);
  });

  it("returns OllamaProvider for ollama config", () => {
    const config: LLMConfig = { provider: "ollama", model: "llama3.2" };
    const provider = createLLMProvider(config);
    expect(provider).toBeInstanceOf(OllamaProvider);
  });

  it("throws LLMError for unknown provider", () => {
    const config = { provider: "unknown", model: "test" } as unknown as LLMConfig;
    expect(() => createLLMProvider(config)).toThrow(LLMError);
  });
});

describe("OpenRouterProvider", () => {
  const config: LLMConfig = { provider: "openrouter", apiKey: "sk-test", model: "gpt-4" };
  const messages: ChatMessage[] = [{ role: "user", content: "Hello" }];

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("throws if apiKey is missing", () => {
    expect(() => createLLMProvider({ provider: "openrouter", model: "gpt-4" })).toThrow(LLMError);
  });

  it("sends correct headers and body in chat", async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      mockFetchResponse({ choices: [{ message: { content: "Hi there" } }] }),
    );
    vi.stubGlobal("fetch", mockFetch);

    const provider = createLLMProvider(config);
    const result = await provider.chat(messages);

    expect(result).toBe("Hi there");
    expect(mockFetch).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer sk-test",
          "HTTP-Referer": "https://scratch.app",
        },
        body: JSON.stringify({ model: "gpt-4", messages, stream: false }),
      }),
    );
  });

  it("throws auth error on 401", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(mockFetchResponse({}, 401)));

    const provider = createLLMProvider(config);
    await expect(provider.chat(messages)).rejects.toThrow(LLMError);
    await expect(provider.chat(messages)).rejects.toMatchObject({ type: "auth" });
  });

  it("throws rate_limit error on 429", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(mockFetchResponse({}, 429)));

    const provider = createLLMProvider(config);
    await expect(provider.chat(messages)).rejects.toMatchObject({ type: "rate_limit" });
  });

  it("throws network error on fetch failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const provider = createLLMProvider(config);
    await expect(provider.chat(messages)).rejects.toMatchObject({ type: "network" });
  });

  it("isAvailable returns true on success", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(mockFetchResponse({}, 200)));

    const provider = createLLMProvider(config);
    expect(await provider.isAvailable()).toBe(true);
  });

  it("isAvailable returns false on fetch failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network")));

    const provider = createLLMProvider(config);
    expect(await provider.isAvailable()).toBe(false);
  });
});

describe("OllamaProvider", () => {
  const config: LLMConfig = { provider: "ollama", model: "llama3.2" };
  const messages: ChatMessage[] = [{ role: "user", content: "Hello" }];

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("sends correct body to default endpoint", async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      mockFetchResponse({ message: { content: "Response from Ollama" } }),
    );
    vi.stubGlobal("fetch", mockFetch);

    const provider = createLLMProvider(config);
    const result = await provider.chat(messages);

    expect(result).toBe("Response from Ollama");
    expect(mockFetch).toHaveBeenCalledWith(
      "http://localhost:11434/api/chat",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "llama3.2", messages, stream: false }),
      }),
    );
  });

  it("uses custom endpoint when provided", async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      mockFetchResponse({ message: { content: "ok" } }),
    );
    vi.stubGlobal("fetch", mockFetch);

    const customConfig: LLMConfig = { provider: "ollama", model: "llama3.2", endpoint: "http://myserver:11434" };
    const provider = createLLMProvider(customConfig);
    await provider.chat(messages);

    expect(mockFetch).toHaveBeenCalledWith(
      "http://myserver:11434/api/chat",
      expect.anything(),
    );
  });

  it("throws unavailable error when Ollama is not running", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const provider = createLLMProvider(config);
    await expect(provider.chat(messages)).rejects.toMatchObject({ type: "unavailable" });
  });

  it("isAvailable returns true when Ollama responds", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(mockFetchResponse({}, 200)));

    const provider = createLLMProvider(config);
    expect(await provider.isAvailable()).toBe(true);
  });

  it("isAvailable returns false when Ollama is not running", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("connection refused")));

    const provider = createLLMProvider(config);
    expect(await provider.isAvailable()).toBe(false);
  });
});

describe("LLMError", () => {
  it("is an instance of Error", () => {
    const err = new LLMError("network", "connection failed");
    expect(err).toBeInstanceOf(Error);
    expect(err.type).toBe("network");
    expect(err.message).toBe("connection failed");
    expect(err.name).toBe("LLMError");
  });
});
