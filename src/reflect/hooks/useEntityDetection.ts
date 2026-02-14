import { useState, useEffect, useRef } from "react";
import type { Editor } from "@tiptap/react";
import type { DetectedEntity } from "../types";
import { detectEntities } from "../nlp/detector";

const DEBOUNCE_MS = 1000;

export function useEntityDetection(
  editor: Editor | null,
  enabled: boolean,
): DetectedEntity[] {
  const [entities, setEntities] = useState<DetectedEntity[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!editor || !enabled) {
      setEntities([]);
      return;
    }

    const handleUpdate = () => {
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        const manager = editor.storage.markdown?.manager;
        const markdown = manager ? manager.serialize(editor.getJSON()) : editor.getText();
        if (markdown) {
          const detected = detectEntities(markdown);
          setEntities(detected);
        }
      }, DEBOUNCE_MS);
    };

    editor.on("update", handleUpdate);

    // Run initial detection
    handleUpdate();

    return () => {
      clearTimeout(timerRef.current);
      editor.off("update", handleUpdate);
    };
  }, [editor, enabled]);

  return entities;
}
