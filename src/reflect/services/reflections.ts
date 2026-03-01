import type { Reflection, ChatMessage, Entity } from "../types";
import { readReflectData, writeReflectData } from "./storage";

const FILENAME = "reflections.json";

export async function loadReflections(folder: string): Promise<Reflection[]> {
  return readReflectData<Reflection[]>(folder, FILENAME, []);
}

export async function saveReflections(
  folder: string,
  reflections: Reflection[],
): Promise<void> {
  await writeReflectData(folder, FILENAME, reflections);
}

function hashContent(content: string): string {
  let hash = 0;
  for (let i = 0; i < content.length; i++) {
    const char = content.charCodeAt(i);
    hash = ((hash << 5) - hash + char) | 0;
  }
  return hash.toString(36);
}

function buildPrompt(
  noteContent: string,
  entities: Entity[],
): string {
  const entitySummary = entities.length > 0
    ? `\nKnown entities: ${entities.map((e) => `${e.name} (${e.type})`).join(", ")}`
    : "";

  return `Analyze this note and generate insights. Return a JSON array of reflections.
Each reflection should have: type (connection|pattern|suggestion|question), content (1-2 sentences), confidence (0-1), relatedEntities (array of entity names).

Note content:
${noteContent.slice(0, 3000)}
${entitySummary}

Respond ONLY with a JSON array, no other text.`;
}

interface RawReflection {
  type?: string;
  content?: string;
  confidence?: number;
  relatedEntities?: string[];
}

export async function generateReflections(
  chat: (messages: ChatMessage[]) => Promise<string>,
  noteContent: string,
  noteId: string,
  entities: Entity[],
  existingReflections: Reflection[],
): Promise<Reflection[]> {
  // Skip short notes
  if (noteContent.split(/\s+/).length < 50) return [];

  const prompt = buildPrompt(noteContent, entities);

  let response: string;
  try {
    response = await chat([{ role: "user", content: prompt }]);
  } catch {
    return [];
  }

  // Parse JSON from response
  let parsed: RawReflection[];
  try {
    // Try to extract JSON array from response
    const jsonMatch = response.match(/\[[\s\S]*\]/);
    if (!jsonMatch) return [];
    parsed = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(parsed)) return [];
  } catch {
    return [];
  }

  const existingHashes = new Set(existingReflections.map((r) => r.contentHash));
  const now = Date.now();

  const validTypes = new Set(["connection", "pattern", "suggestion", "question"]);

  return parsed
    .filter(
      (r): r is RawReflection & { content: string } =>
        typeof r.content === "string" &&
        r.content.length > 0 &&
        validTypes.has(r.type || ""),
    )
    .map((r) => {
      const contentHash = hashContent(r.content);
      return {
        id: `ref_${now}_${Math.random().toString(36).slice(2, 8)}`,
        type: r.type as Reflection["type"],
        content: r.content,
        confidence: typeof r.confidence === "number" ? Math.min(1, Math.max(0, r.confidence)) : 0.5,
        relatedEntityIds: (r.relatedEntities || [])
          .map((name) => entities.find((e) => e.name.toLowerCase() === name.toLowerCase())?.id)
          .filter((id): id is string => !!id),
        noteId,
        contentHash,
        dismissed: false,
        createdAt: now,
      };
    })
    .filter((r) => !existingHashes.has(r.contentHash));
}

export async function dismissReflection(
  folder: string,
  reflectionId: string,
): Promise<Reflection[]> {
  const reflections = await loadReflections(folder);
  const idx = reflections.findIndex((r) => r.id === reflectionId);
  if (idx >= 0) {
    reflections[idx] = { ...reflections[idx], dismissed: true };
    await saveReflections(folder, reflections);
  }
  return reflections;
}

export async function feedbackReflection(
  folder: string,
  reflectionId: string,
  feedback: "positive" | "negative",
): Promise<Reflection[]> {
  const reflections = await loadReflections(folder);
  const idx = reflections.findIndex((r) => r.id === reflectionId);
  if (idx >= 0) {
    reflections[idx] = { ...reflections[idx], feedback };
    await saveReflections(folder, reflections);
  }
  return reflections;
}
