import type { LLMProvider, ChatMessage, LLMConfig } from "../types";
import { LLMError } from "./llm";

const DEFAULT_ENDPOINT = "http://localhost:11434";

export class OllamaProvider implements LLMProvider {
  private model: string;
  private endpoint: string;

  constructor(config: LLMConfig) {
    this.model = config.model;
    this.endpoint = config.endpoint || DEFAULT_ENDPOINT;
  }

  async chat(messages: ChatMessage[]): Promise<string> {
    let response: Response;
    try {
      response = await globalThis.fetch(`${this.endpoint}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          messages,
          stream: false,
        }),
      });
    } catch {
      throw new LLMError("unavailable", "Ollama is not running");
    }

    if (!response.ok) {
      throw new LLMError("unknown", `Ollama returned status ${response.status}`);
    }

    const data = await response.json();
    return data.message.content;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const response = await globalThis.fetch(`${this.endpoint}/api/tags`, {
        method: "GET",
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}
