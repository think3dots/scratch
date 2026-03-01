import { invoke } from "@tauri-apps/api/core";
import type { LLMConfig, ChatMessage, LLMError as LLMErrorType } from "../types";

export type { LLMConfig, ChatMessage, LLMErrorType };

export class LLMError extends Error implements LLMErrorType {
  type: LLMErrorType["type"];

  constructor(type: LLMErrorType["type"], message: string) {
    super(message);
    this.name = "LLMError";
    this.type = type;
  }
}

function parseLLMError(errorMessage: string): LLMError {
  // Rust backend encodes error type as "type:message" for known errors
  if (errorMessage.startsWith("auth:")) {
    return new LLMError("auth", errorMessage.slice(5));
  }
  if (errorMessage.startsWith("rate_limit:")) {
    return new LLMError("rate_limit", errorMessage.slice(11));
  }
  if (errorMessage.includes("not running") || errorMessage.includes("timed out")) {
    return new LLMError("unavailable", errorMessage);
  }
  if (errorMessage.includes("Failed to connect")) {
    return new LLMError("network", errorMessage);
  }
  return new LLMError("unknown", errorMessage);
}

export async function llmChat(
  config: LLMConfig,
  messages: ChatMessage[],
): Promise<string> {
  try {
    return await invoke<string>("llm_chat", {
      provider: config.provider,
      model: config.model,
      endpoint: config.endpoint ?? null,
      apiKey: config.apiKey ?? null,
      messages,
    });
  } catch (e) {
    throw parseLLMError(String(e));
  }
}

export async function llmIsAvailable(config: LLMConfig): Promise<boolean> {
  try {
    return await invoke<boolean>("llm_is_available", {
      provider: config.provider,
      endpoint: config.endpoint ?? null,
      apiKey: config.apiKey ?? null,
    });
  } catch {
    return false;
  }
}
