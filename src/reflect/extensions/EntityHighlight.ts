import { Extension } from "@tiptap/core";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { DetectedEntity } from "../types";

export const entityHighlightPluginKey = new PluginKey("entityHighlight");

const TYPE_CSS_CLASS: Record<string, string> = {
  person: "reflect-entity-person",
  place: "reflect-entity-place",
  organization: "reflect-entity-org",
  concept: "reflect-entity-concept",
};

export interface EntityHighlightOptions {
  entities: DetectedEntity[];
}

export const EntityHighlight = Extension.create<EntityHighlightOptions>({
  name: "entityHighlight",

  addOptions() {
    return { entities: [] };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: entityHighlightPluginKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, oldSet) => {
            const meta = tr.getMeta(entityHighlightPluginKey);
            if (meta !== undefined) return meta.decorationSet;
            return oldSet.map(tr.mapping, tr.doc);
          },
        },
        props: {
          decorations: (state) => {
            return entityHighlightPluginKey.getState(state);
          },
        },
      }),
    ];
  },
});

/**
 * Build a DecorationSet from detected entities with positions.
 */
export function buildEntityDecorations(
  doc: Parameters<typeof DecorationSet.create>[0],
  entities: DetectedEntity[],
): DecorationSet {
  const decorations: Decoration[] = [];

  for (const entity of entities) {
    if (!entity.position) continue;
    const { from, to } = entity.position;
    if (from < 0 || to > doc.content.size || from >= to) continue;

    const cssClass = TYPE_CSS_CLASS[entity.type] || "reflect-entity-concept";
    decorations.push(
      Decoration.inline(from, to, { class: cssClass }),
    );
  }

  return DecorationSet.create(doc, decorations);
}
