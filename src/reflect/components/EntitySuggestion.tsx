import { useState, useEffect, useCallback, useRef } from "react";
import type { DetectedEntity, Entity } from "../types";
import { CheckIcon, XIcon } from "../../components/icons";

interface EntitySuggestionProps {
  detectedEntities: DetectedEntity[];
  knownEntities: Entity[];
  onConfirm: (entity: DetectedEntity) => void;
  onDismiss: (entityName: string) => void;
}

const AUTO_CONFIRM_MS = 5000;
const MAX_VISIBLE = 3;

export function EntitySuggestion({
  detectedEntities,
  knownEntities,
  onConfirm,
  onDismiss,
}: EntitySuggestionProps) {
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Filter to only new entities not already known or dismissed
  const knownNames = new Set(knownEntities.map((e) => e.name.toLowerCase()));
  const suggestions = detectedEntities
    .filter(
      (e) =>
        !knownNames.has(e.name.toLowerCase()) &&
        !dismissed.has(e.name.toLowerCase()),
    )
    .slice(0, MAX_VISIBLE);

  // Auto-confirm timer
  useEffect(() => {
    for (const entity of suggestions) {
      const key = entity.name.toLowerCase();
      if (!timersRef.current.has(key)) {
        const timer = setTimeout(() => {
          onConfirm(entity);
          timersRef.current.delete(key);
        }, AUTO_CONFIRM_MS);
        timersRef.current.set(key, timer);
      }
    }

    return () => {
      timersRef.current.forEach((timer) => clearTimeout(timer));
      timersRef.current.clear();
    };
  }, [suggestions, onConfirm]);

  const handleDismiss = useCallback(
    (entityName: string) => {
      const key = entityName.toLowerCase();
      setDismissed((prev) => new Set(prev).add(key));
      const timer = timersRef.current.get(key);
      if (timer) {
        clearTimeout(timer);
        timersRef.current.delete(key);
      }
      onDismiss(entityName);
    },
    [onDismiss],
  );

  const handleConfirm = useCallback(
    (entity: DetectedEntity) => {
      const key = entity.name.toLowerCase();
      const timer = timersRef.current.get(key);
      if (timer) {
        clearTimeout(timer);
        timersRef.current.delete(key);
      }
      onConfirm(entity);
    },
    [onConfirm],
  );

  if (suggestions.length === 0) return null;

  return (
    <div className="absolute bottom-4 right-4 z-30 flex flex-col gap-1.5 max-w-[280px]">
      {suggestions.map((entity) => (
        <div
          key={entity.name}
          className="bg-bg-secondary border border-border rounded-lg px-3 py-2 shadow-sm animate-fade-in"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex-1 min-w-0">
              <div className="text-xs font-medium truncate">{entity.name}</div>
              <div className="text-[10px] text-text-muted capitalize">
                {entity.type}
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => handleConfirm(entity)}
                className="p-0.5 rounded hover:bg-bg-muted text-text-muted hover:text-text transition-colors"
                title="Confirm"
              >
                <CheckIcon className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => handleDismiss(entity.name)}
                className="p-0.5 rounded hover:bg-bg-muted text-text-muted hover:text-text transition-colors"
                title="Dismiss"
              >
                <XIcon className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          {/* Auto-confirm countdown bar */}
          <div className="mt-1.5 h-0.5 bg-border rounded-full overflow-hidden">
            <div
              className="h-full bg-accent rounded-full"
              style={{
                animation: `reflect-countdown ${AUTO_CONFIRM_MS}ms linear forwards`,
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
