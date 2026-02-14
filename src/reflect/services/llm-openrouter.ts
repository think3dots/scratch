import type { LLMProvider, ChatMessage, LLMConfig } from "../types";
import { LLMError } from "./llm";

const API_URL = "https://openrouter.ai/api/v1/chat/completions";

export class OpenRouterProvider implements LLMProvider {
  private apiKey: string;
  private model: string;

  constructor(config: LLMConfig) {
    if (!config.apiKey) {
      throw new LLMError("auth", "API key is required for OpenRouter");
    }
    this.apiKey = config.apiKey;
    this.model = config.model;
  }

  async chat(messages: ChatMessage[]): Promise<string> {
    let response: Response;
    try {
      response = await globalThis.fetch(API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
          "HTTP-Referer": "https://scratch.app",
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          stream: false,
        }),
      });
    } catch {
      throw new LLMError("network", "Failed to connect to OpenRouter");
    }

    if (response.status === 401) {
      throw new LLMError("auth", "Invalid API key");
    }
    if (response.status === 429) {
      throw new LLMError("rate_limit", "Rate limit exceeded");
    }
    if (!response.ok) {
      throw new LLMError("unknown", `OpenRouter returned status ${response.status}`);
    }

    const data = await response.json();
    return data.choices[0].message.content;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const response = await globalThis.fetch(API_URL, {
        method: "HEAD",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
        },
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}
