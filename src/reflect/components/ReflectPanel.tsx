import { useState } from "react";
import type { Reflection, Entity } from "../types";
import { XIcon, CheckIcon } from "../../components/icons";

interface ReflectPanelProps {
  reflections: Reflection[];
  entities: Entity[];
  generating: boolean;
  onDismiss: (reflectionId: string) => void;
  onFeedback: (reflectionId: string, feedback: "positive" | "negative") => void;
  onOpenGraph: () => void;
}

const TYPE_COLORS: Record<string, string> = {
  connection: "border-l-blue-400",
  pattern: "border-l-purple-400",
  suggestion: "border-l-green-400",
  question: "border-l-amber-400",
};

const TYPE_LABELS: Record<string, string> = {
  connection: "Connection",
  pattern: "Pattern",
  suggestion: "Suggestion",
  question: "Question",
};

export function ReflectPanel({
  reflections,
  entities,
  generating,
  onDismiss,
  onFeedback,
  onOpenGraph,
}: ReflectPanelProps) {
  const [expanded, setExpanded] = useState(false);

  const entityCounts = {
    person: entities.filter((e) => e.type === "person").length,
    place: entities.filter((e) => e.type === "place").length,
    organization: entities.filter((e) => e.type === "organization").length,
    concept: entities.filter((e) => e.type === "concept").length,
  };
  const totalEntities = entities.length;

  const displayReflections = expanded ? reflections : reflections.slice(0, 3);

  return (
    <div className="flex flex-col gap-3 p-3 overflow-y-auto flex-1">
      {/* Entity Summary */}
      <div className="space-y-1.5">
        <div className="text-xs font-medium text-text-muted uppercase tracking-wider">
          Knowledge Base
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {Object.entries(entityCounts).map(([type, count]) => (
            <div
              key={type}
              className="text-xs bg-bg-muted rounded px-2 py-1 flex justify-between"
            >
              <span className="capitalize">{type}s</span>
              <span className="font-medium">{count}</span>
            </div>
          ))}
        </div>
        {totalEntities > 0 && (
          <button
            onClick={onOpenGraph}
            className="w-full text-xs text-accent hover:underline text-left"
          >
            View Knowledge Graph ({totalEntities} entities)
          </button>
        )}
      </div>

      {/* Reflections */}
      <div className="space-y-1.5">
        <div className="text-xs font-medium text-text-muted uppercase tracking-wider flex items-center gap-1.5">
          Reflections
          {generating && (
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />
          )}
        </div>

        {displayReflections.length === 0 ? (
          <div className="text-xs text-text-muted py-2">
            {generating
              ? "Generating insights..."
              : "Reflections will appear after you write more."}
          </div>
        ) : (
          <div className="space-y-1.5">
            {displayReflections.map((r) => (
              <div
                key={r.id}
                className={`border-l-2 ${TYPE_COLORS[r.type] || "border-l-border"} bg-bg-muted rounded-r px-2.5 py-2`}
              >
                <div className="flex items-start justify-between gap-1">
                  <div className="flex-1">
                    <div className="text-[10px] text-text-muted font-medium uppercase">
                      {TYPE_LABELS[r.type] || r.type}
                    </div>
                    <div className="text-xs mt-0.5 leading-relaxed">
                      {r.content}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      onClick={() => onFeedback(r.id, "positive")}
                      className={`p-0.5 rounded hover:bg-bg-secondary transition-colors ${r.feedback === "positive" ? "text-green-500" : "text-text-muted"}`}
                      title="Helpful"
                    >
                      <CheckIcon className="w-3 h-3" />
                    </button>
                    <button
                      onClick={() => onDismiss(r.id)}
                      className="p-0.5 rounded hover:bg-bg-secondary text-text-muted transition-colors"
                      title="Dismiss"
                    >
                      <XIcon className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {reflections.length > 3 && !expanded && (
          <button
            onClick={() => setExpanded(true)}
            className="text-xs text-accent hover:underline"
          >
            Show {reflections.length - 3} more
          </button>
        )}
      </div>
    </div>
  );
}
