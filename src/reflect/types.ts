// Core entity detected in notes
export interface Entity {
  id: string;
  name: string;
  type: EntityType;
  source: "nlp" | "manual";
  confidence: number; // 0-1
  noteIds: string[]; // notes where this entity appears
  createdAt: number; // unix timestamp
  updatedAt: number;
}

export type EntityType = "person" | "place" | "organization" | "concept";

// Detected but not yet confirmed entity
export interface DetectedEntity {
  name: string;
  type: EntityType;
  source: "nlp" | "manual";
  confidence: number;
  position?: { from: number; to: number };
}

// Relationship between two entities
export interface Relationship {
  id: string;
  sourceEntityId: string;
  targetEntityId: string;
  type: string; // e.g. "mentioned_with", "works_at", "located_in"
  weight: number; // 0-1, strength of relationship
  noteIds: string[]; // notes where this relationship appears
  createdAt: number;
  updatedAt: number;
}

// AI-generated reflection/insight
export interface Reflection {
  id: string;
  type: ReflectionType;
  content: string;
  confidence: number; // 0-1
  relatedEntityIds: string[];
  noteId: string; // note that triggered this reflection
  contentHash: string; // for deduplication
  feedback?: "positive" | "negative";
  dismissed: boolean;
  createdAt: number;
}

export type ReflectionType =
  | "connection"
  | "pattern"
  | "suggestion"
  | "question";

// LLM configuration
export interface LLMConfig {
  provider: LLMProviderType;
  apiKey?: string; // required for openrouter
  model: string;
  endpoint?: string; // custom endpoint for ollama
}

export type LLMProviderType = "openrouter" | "ollama";

// Chat message for LLM
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

// LLM provider interface
export interface LLMProvider {
  chat(messages: ChatMessage[]): Promise<string>;
  isAvailable(): Promise<boolean>;
}

// LLM error types
export interface LLMError {
  type: "network" | "auth" | "rate_limit" | "unavailable" | "unknown";
  message: string;
}

// Feature flags for granular control
export interface ReflectFeatureFlags {
  entityDetection: boolean;
  smartBrackets: boolean;
  reflections: boolean;
  knowledgeGraph: boolean;
}

// Full Reflect configuration stored in .reflect/config.json
export interface ReflectConfig {
  llm: LLMConfig;
  features: ReflectFeatureFlags;
}

// Default configuration
export const DEFAULT_REFLECT_CONFIG: ReflectConfig = {
  llm: {
    provider: "ollama",
    model: "llama3.2",
    endpoint: "http://localhost:11434",
  },
  features: {
    entityDetection: true,
    smartBrackets: true,
    reflections: true,
    knowledgeGraph: true,
  },
};

export const DEFAULT_FEATURE_FLAGS: ReflectFeatureFlags = {
  entityDetection: true,
  smartBrackets: true,
  reflections: true,
  knowledgeGraph: true,
};

// Type guards

export function isEntity(obj: unknown): obj is Entity {
  if (!obj || typeof obj !== "object") return false;
  const o = obj as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    o.id.length > 0 &&
    typeof o.name === "string" &&
    o.name.length > 0 &&
    isEntityType(o.type) &&
    (o.source === "nlp" || o.source === "manual") &&
    typeof o.confidence === "number" &&
    o.confidence >= 0 &&
    o.confidence <= 1 &&
    Array.isArray(o.noteIds) &&
    typeof o.createdAt === "number" &&
    typeof o.updatedAt === "number"
  );
}

export function isEntityType(value: unknown): value is EntityType {
  return (
    value === "person" ||
    value === "place" ||
    value === "organization" ||
    value === "concept"
  );
}

export function isValidLLMConfig(obj: unknown): obj is LLMConfig {
  if (!obj || typeof obj !== "object") return false;
  const o = obj as Record<string, unknown>;

  if (o.provider !== "openrouter" && o.provider !== "ollama") return false;
  if (typeof o.model !== "string" || o.model.length === 0) return false;

  if (o.provider === "openrouter") {
    if (typeof o.apiKey !== "string" || o.apiKey.length === 0) return false;
  }

  return true;
}
