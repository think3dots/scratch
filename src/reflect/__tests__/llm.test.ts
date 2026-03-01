import { describe, it, expect, vi, beforeEach } from "vitest";
import { llmChat, llmIsAvailable, LLMError } from "../services/llm";
import type { LLMConfig, ChatMessage } from "../types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
const mockInvoke = vi.mocked(invoke);

describe("llmChat", () => {
  const messages: ChatMessage[] = [{ role: "user", content: "Hello" }];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes correct args for ollama", async () => {
    mockInvoke.mockResolvedValue("Response from Ollama");

    const config: LLMConfig = { provider: "ollama", model: "llama3.2", endpoint: "http://localhost:11434" };
    const result = await llmChat(config, messages);

    expect(result).toBe("Response from Ollama");
    expect(mockInvoke).toHaveBeenCalledWith("llm_chat", {
      provider: "ollama",
      model: "llama3.2",
      endpoint: "http://localhost:11434",
      apiKey: null,
      messages,
    });
  });

  it("passes correct args for openrouter", async () => {
    mockInvoke.mockResolvedValue("Hi there");

    const config: LLMConfig = { provider: "openrouter", apiKey: "sk-test", model: "gpt-4" };
    const result = await llmChat(config, messages);

    expect(result).toBe("Hi there");
    expect(mockInvoke).toHaveBeenCalledWith("llm_chat", {
      provider: "openrouter",
      model: "gpt-4",
      endpoint: null,
      apiKey: "sk-test",
      messages,
    });
  });

  it("throws LLMError with auth type on auth error", async () => {
    mockInvoke.mockRejectedValue("auth:Invalid API key");

    const config: LLMConfig = { provider: "openrouter", apiKey: "bad-key", model: "gpt-4" };
    await expect(llmChat(config, messages)).rejects.toMatchObject({
      type: "auth",
      message: "Invalid API key",
    });
  });

  it("throws LLMError with rate_limit type", async () => {
    mockInvoke.mockRejectedValue("rate_limit:Rate limit exceeded");

    const config: LLMConfig = { provider: "openrouter", apiKey: "sk-test", model: "gpt-4" };
    await expect(llmChat(config, messages)).rejects.toMatchObject({
      type: "rate_limit",
    });
  });

  it("throws LLMError with unavailable type when Ollama not running", async () => {
    mockInvoke.mockRejectedValue("Ollama is not running: connection refused");

    const config: LLMConfig = { provider: "ollama", model: "llama3.2" };
    await expect(llmChat(config, messages)).rejects.toMatchObject({
      type: "unavailable",
    });
  });

  it("throws LLMError with network type on connection failure", async () => {
    mockInvoke.mockRejectedValue("Failed to connect to OpenRouter: ...");

    const config: LLMConfig = { provider: "openrouter", apiKey: "sk-test", model: "gpt-4" };
    await expect(llmChat(config, messages)).rejects.toMatchObject({
      type: "network",
    });
  });
});

describe("llmIsAvailable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes correct args for ollama", async () => {
    mockInvoke.mockResolvedValue(true);

    const config: LLMConfig = { provider: "ollama", model: "llama3.2", endpoint: "http://localhost:11434" };
    const result = await llmIsAvailable(config);

    expect(result).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("llm_is_available", {
      provider: "ollama",
      endpoint: "http://localhost:11434",
      apiKey: null,
    });
  });

  it("passes correct args for openrouter", async () => {
    mockInvoke.mockResolvedValue(true);

    const config: LLMConfig = { provider: "openrouter", apiKey: "sk-test", model: "gpt-4" };
    const result = await llmIsAvailable(config);

    expect(result).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("llm_is_available", {
      provider: "openrouter",
      endpoint: null,
      apiKey: "sk-test",
    });
  });

  it("returns false on invoke failure", async () => {
    mockInvoke.mockRejectedValue("some error");

    const config: LLMConfig = { provider: "ollama", model: "llama3.2" };
    const result = await llmIsAvailable(config);

    expect(result).toBe(false);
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
