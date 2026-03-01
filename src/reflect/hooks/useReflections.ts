import { useState, useEffect, useRef, useCallback } from "react";
import type { Editor } from "@tiptap/react";
import type { Reflection, Entity, LLMConfig, ChatMessage } from "../types";
import { llmChat } from "../services/llm";
import {
  generateReflections,
  loadReflections,
  saveReflections,
  dismissReflection as dismissReflectionService,
  feedbackReflection as feedbackReflectionService,
} from "../services/reflections";

const PAUSE_MS = 10000; // 10 seconds typing pause

export function useReflections(
  editor: Editor | null,
  folder: string | null,
  noteId: string | null,
  entities: Entity[],
  llmConfig: LLMConfig | null,
  enabled: boolean,
) {
  const [reflections, setReflections] = useState<Reflection[]>([]);
  const [generating, setGenerating] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelledRef = useRef(false);

  // Load existing reflections when note changes
  useEffect(() => {
    if (!folder || !enabled) {
      setReflections([]);
      return;
    }
    loadReflections(folder).then(setReflections).catch(() => {});
  }, [folder, enabled]);

  // Auto-generate on typing pause
  useEffect(() => {
    if (!editor || !folder || !noteId || !llmConfig || !enabled) return;

    const handleUpdate = () => {
      clearTimeout(timerRef.current);
      cancelledRef.current = false;

      timerRef.current = setTimeout(async () => {
        if (cancelledRef.current) return;

        const manager = editor.storage.markdown?.manager;
        const markdown = manager ? manager.serialize(editor.getJSON()) : editor.getText();
        if (!markdown || markdown.split(/\s+/).length < 50) return;

        setGenerating(true);
        try {
          const chat = (messages: ChatMessage[]) => llmChat(llmConfig, messages);
          const newReflections = await generateReflections(
            chat,
            markdown,
            noteId,
            entities,
            reflections,
          );

          if (cancelledRef.current) return;

          if (newReflections.length > 0) {
            const updated = [...reflections, ...newReflections];
            setReflections(updated);
            await saveReflections(folder, updated);
          }
        } catch {
          // Silent failure for ambient feature
        } finally {
          setGenerating(false);
        }
      }, PAUSE_MS);
    };

    editor.on("update", handleUpdate);

    return () => {
      clearTimeout(timerRef.current);
      cancelledRef.current = true;
      editor.off("update", handleUpdate);
    };
  }, [editor, folder, noteId, llmConfig, entities, enabled, reflections]);

  const dismiss = useCallback(
    async (reflectionId: string) => {
      if (!folder) return;
      const updated = await dismissReflectionService(folder, reflectionId);
      setReflections(updated);
    },
    [folder],
  );

  const feedback = useCallback(
    async (reflectionId: string, fb: "positive" | "negative") => {
      if (!folder) return;
      const updated = await feedbackReflectionService(folder, reflectionId, fb);
      setReflections(updated);
    },
    [folder],
  );

  const activeReflections = reflections
    .filter((r) => !r.dismissed && r.noteId === noteId)
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);

  return { reflections: activeReflections, allReflections: reflections, generating, dismiss, feedback };
}
