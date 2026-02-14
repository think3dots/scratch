import { useState, useCallback, useRef } from "react";
import type { LLMProvider, ChatMessage, LLMConfig, LLMError as LLMErrorType } from "../types";
import { createLLMProvider, LLMError } from "../services/llm";

interface UseLLMResult {
  chat: (messages: ChatMessage[]) => Promise<string | null>;
  isAvailable: () => Promise<boolean>;
  loading: boolean;
  error: LLMErrorType | null;
}

export function useLLM(config: LLMConfig | null): UseLLMResult {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<LLMErrorType | null>(null);
  const providerRef = useRef<LLMProvider | null>(null);
  const configRef = useRef<LLMConfig | null>(null);

  // Recreate provider only when config changes
  if (config && config !== configRef.current) {
    try {
      providerRef.current = createLLMProvider(config);
      configRef.current = config;
    } catch (e) {
      providerRef.current = null;
      configRef.current = null;
    }
  }

  const chat = useCallback(
    async (messages: ChatMessage[]): Promise<string | null> => {
      if (!providerRef.current) {
        setError({ type: "unavailable", message: "LLM not configured" });
        return null;
      }

      setLoading(true);
      setError(null);

      try {
        const result = await providerRef.current.chat(messages);
        return result;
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
    if (!providerRef.current) return false;
    try {
      return await providerRef.current.isAvailable();
    } catch {
      return false;
    }
  }, []);

  return { chat, isAvailable, loading, error };
}
