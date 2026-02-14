import type { LLMProvider, LLMConfig, LLMError as LLMErrorType } from "../types";
import { OpenRouterProvider } from "./llm-openrouter";
import { OllamaProvider } from "./llm-ollama";

export type { LLMProvider, LLMConfig, LLMErrorType };

export class LLMError extends Error implements LLMErrorType {
  type: LLMErrorType["type"];

  constructor(type: LLMErrorType["type"], message: string) {
    super(message);
    this.name = "LLMError";
    this.type = type;
  }
}

export function createLLMProvider(config: LLMConfig): LLMProvider {
  switch (config.provider) {
    case "openrouter":
      return new OpenRouterProvider(config);
    case "ollama":
      return new OllamaProvider(config);
    default:
      throw new LLMError("unknown", `Unknown provider: ${config.provider}`);
  }
}
