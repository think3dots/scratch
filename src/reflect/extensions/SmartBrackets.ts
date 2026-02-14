import { Extension } from "@tiptap/core";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Plugin, PluginKey } from "@tiptap/pm/state";

export const smartBracketsPluginKey = new PluginKey("smartBrackets");

interface SmartBracketMatch {
  type: "completion" | "question";
  from: number;
  to: number;
  content: string;
}

function findSmartBrackets(doc: { textBetween: (from: number, to: number) => string; content: { size: number } }): SmartBracketMatch[] {
  const text = doc.textBetween(0, doc.content.size);
  const matches: SmartBracketMatch[] = [];

  // Match {{...}}
  const completionRegex = /\{\{([^}]+)\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = completionRegex.exec(text)) !== null) {
    if (m[1].trim()) {
      matches.push({
        type: "completion",
        from: m.index + 1, // +1 for ProseMirror offset
        to: m.index + m[0].length + 1,
        content: m[1].trim(),
      });
    }
  }

  // Match ??...??
  const questionRegex = /\?\?([^?]+)\?\?/g;
  while ((m = questionRegex.exec(text)) !== null) {
    if (m[1].trim()) {
      matches.push({
        type: "question",
        from: m.index + 1,
        to: m.index + m[0].length + 1,
        content: m[1].trim(),
      });
    }
  }

  return matches;
}

export interface SmartBracketsOptions {
  onTrigger?: (match: SmartBracketMatch) => void;
}

export const SmartBrackets = Extension.create<SmartBracketsOptions>({
  name: "smartBrackets",

  addOptions() {
    return { onTrigger: undefined };
  },

  addProseMirrorPlugins() {
    const extensionThis = this;

    return [
      new Plugin({
        key: smartBracketsPluginKey,
        state: {
          init: (_, state) => {
            return buildDecorations(state.doc);
          },
          apply: (tr, oldSet) => {
            if (!tr.docChanged) return oldSet;
            return buildDecorations(tr.doc);
          },
        },
        props: {
          decorations: (state) => {
            return smartBracketsPluginKey.getState(state);
          },
          handleKeyDown: (view, event) => {
            if (event.key !== "Tab" && event.key !== "Escape") return false;

            const matches = findSmartBrackets(view.state.doc);
            if (matches.length === 0) return false;

            // Find the match closest to cursor
            const { from: cursor } = view.state.selection;
            const match = matches.find(
              (m) => cursor >= m.from && cursor <= m.to,
            );
            if (!match) return false;

            event.preventDefault();

            if (event.key === "Escape") {
              // Remove brackets, keep content
              const inner = match.type === "completion"
                ? match.content
                : match.content;
              const tr = view.state.tr.replaceWith(
                match.from,
                match.to,
                view.state.schema.text(inner),
              );
              view.dispatch(tr);
              return true;
            }

            // Tab: trigger LLM
            if (extensionThis.options.onTrigger) {
              extensionThis.options.onTrigger(match);
            }
            return true;
          },
        },
      }),
    ];
  },
});

function buildDecorations(doc: Parameters<typeof DecorationSet.create>[0]): DecorationSet {
  const matches = findSmartBrackets(doc as Parameters<typeof findSmartBrackets>[0]);
  const decorations: Decoration[] = [];

  for (const match of matches) {
    if (match.from < 0 || match.to > (doc as { content: { size: number } }).content.size) continue;
    const cssClass = match.type === "completion"
      ? "reflect-smart-completion"
      : "reflect-smart-question";
    decorations.push(Decoration.inline(match.from, match.to, { class: cssClass }));
  }

  return DecorationSet.create(doc, decorations);
}
