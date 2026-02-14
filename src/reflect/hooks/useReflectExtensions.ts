import { useMemo } from "react";
import type { Extension } from "@tiptap/core";
import { EntityHighlight } from "../extensions/EntityHighlight";
import { SmartBrackets } from "../extensions/SmartBrackets";
import type { ReflectFeatureFlags } from "../types";

export function useReflectExtensions(
  enabled: boolean,
  features: ReflectFeatureFlags,
): Extension[] {
  return useMemo(() => {
    if (!enabled) return [];

    const extensions: Extension[] = [];

    if (features.entityDetection) {
      extensions.push(EntityHighlight.configure({ entities: [] }));
    }

    if (features.smartBrackets) {
      extensions.push(SmartBrackets.configure({}));
    }

    return extensions;
  }, [enabled, features.entityDetection, features.smartBrackets]);
}
