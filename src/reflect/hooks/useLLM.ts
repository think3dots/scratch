import { useState, useCallback, useRef } from "react";
import type { ChatMessage, LLMConfig, LLMError as LLMErrorType } from "../types";
import { llmChat, llmIsAvailable, LLMError } from "../services/llm";

interface UseLLMResult {
  chat: (messages: ChatMessage[]) => Promise<string | null>;
  isAvailable: () => Promise<boolean>;
  loading: boolean;
  error: LLMErrorType | null;
}

export function useLLM(config: LLMConfig | null): UseLLMResult {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<LLMErrorType | null>(null);
  const configRef = useRef<LLMConfig | null>(null);

  if (config && config !== configRef.current) {
    configRef.current = config;
  }

  const chat = useCallback(
    async (messages: ChatMessage[]): Promise<string | null> => {
      if (!configRef.current) {
        setError({ type: "unavailable", message: "LLM not configured" });
        return null;
      }

      setLoading(true);
      setError(null);

      try {
        return await llmChat(configRef.current, messages);
      } catch (e) {
        const llmError: LLMErrorType =
          e instanceof LLMError
            ? { type: e.type, message: e.message }
            : { type: "unknown", message: String(e) };
        setError(llmError);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const isAvailable = useCallback(async (): Promise<boolean> => {
    if (!configRef.current) return false;
    return llmIsAvailable(configRef.current);
  }, []);

  return { chat, isAvailable, loading, error };
}
