import nlp from "compromise";
import type { DetectedEntity, EntityType } from "../types";

interface CompromiseMatch {
  text: string;
  terms: Array<{ index: [number, number] }>;
}

const CONFIDENCE: Record<string, number> = {
  person: 0.7,
  place: 0.6,
  organization: 0.65,
  manual: 1.0,
};

function stripMarkdown(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, "$1")
    .replace(/_{1,3}([^_]+)_{1,3}/g, "$1")
    .replace(/`{1,3}[^`]*`{1,3}/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
}

function extractNlpEntities(
  doc: ReturnType<typeof nlp>,
  type: EntityType,
  confidence: number,
): DetectedEntity[] {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const methodMap: Record<string, () => any> = {
    person: () => doc.people(),
    place: () => doc.places(),
    organization: () => doc.organizations(),
  };

  const matches = methodMap[type]?.();
  if (!matches) return [];

  return (matches.json() as CompromiseMatch[]).map((match) => ({
    name: match.text,
    type,
    source: "nlp" as const,
    confidence,
  }));
}

function extractManualEntities(text: string): DetectedEntity[] {
  const results: DetectedEntity[] = [];
  const regex = /\[\[([^\]]+)\]\]/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    results.push({
      name: match[1],
      type: "concept",
      source: "manual",
      confidence: CONFIDENCE.manual,
      position: {
        from: match.index,
        to: match.index + match[0].length,
      },
    });
  }

  return results;
}

function deduplicateEntities(entities: DetectedEntity[]): DetectedEntity[] {
  const seen = new Map<string, DetectedEntity>();

  for (const entity of entities) {
    const key = entity.name.toLowerCase();
    const existing = seen.get(key);

    if (!existing || entity.confidence > existing.confidence) {
      seen.set(key, entity);
    }
  }

  return Array.from(seen.values());
}

export function detectEntities(text: string): DetectedEntity[] {
  if (!text || text.trim().length === 0) return [];

  const manualEntities = extractManualEntities(text);

  const cleaned = stripMarkdown(text);
  const doc = nlp(cleaned);

  const nlpEntities: DetectedEntity[] = [
    ...extractNlpEntities(doc, "person", CONFIDENCE.person),
    ...extractNlpEntities(doc, "place", CONFIDENCE.place),
    ...extractNlpEntities(doc, "organization", CONFIDENCE.organization),
  ];

  const all = [...nlpEntities, ...manualEntities];
  const deduplicated = deduplicateEntities(all);

  return deduplicated.sort((a, b) => b.confidence - a.confidence);
}
