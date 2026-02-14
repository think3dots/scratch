import { describe, it, expect } from "vitest";
import {
  isEntity,
  isValidLLMConfig,
  isEntityType,
  type Entity,
} from "../types";

describe("isEntityType", () => {
  it("accepts valid entity types", () => {
    expect(isEntityType("person")).toBe(true);
    expect(isEntityType("place")).toBe(true);
    expect(isEntityType("organization")).toBe(true);
    expect(isEntityType("concept")).toBe(true);
  });

  it("rejects invalid types", () => {
    expect(isEntityType("unknown")).toBe(false);
    expect(isEntityType("")).toBe(false);
    expect(isEntityType(null)).toBe(false);
    expect(isEntityType(undefined)).toBe(false);
    expect(isEntityType(42)).toBe(false);
  });
});

describe("isEntity", () => {
  const validEntity: Entity = {
    id: "e1",
    name: "John Smith",
    type: "person",
    source: "nlp",
    confidence: 0.85,
    noteIds: ["note1"],
    createdAt: 1700000000,
    updatedAt: 1700000000,
  };

  it("accepts a valid entity", () => {
    expect(isEntity(validEntity)).toBe(true);
  });

  it("rejects null/undefined", () => {
    expect(isEntity(null)).toBe(false);
    expect(isEntity(undefined)).toBe(false);
  });

  it("rejects empty required string fields", () => {
    expect(isEntity({ ...validEntity, id: "" })).toBe(false);
    expect(isEntity({ ...validEntity, name: "" })).toBe(false);
  });

  it("rejects missing fields", () => {
    const { id: _id, ...noId } = validEntity;
    expect(isEntity(noId)).toBe(false);

    const { confidence: _conf, ...noConf } = validEntity;
    expect(isEntity(noConf)).toBe(false);
  });

  it("rejects out-of-range confidence", () => {
    expect(isEntity({ ...validEntity, confidence: -0.1 })).toBe(false);
    expect(isEntity({ ...validEntity, confidence: 1.1 })).toBe(false);
  });

  it("rejects invalid source", () => {
    expect(isEntity({ ...validEntity, source: "unknown" })).toBe(false);
  });

  it("rejects invalid type", () => {
    expect(isEntity({ ...validEntity, type: "invalid" })).toBe(false);
  });
});

describe("isValidLLMConfig", () => {
  it("accepts valid OpenRouter config", () => {
    expect(
      isValidLLMConfig({
        provider: "openrouter",
        apiKey: "sk-or-v1-abc123",
        model: "anthropic/claude-3.5-sonnet",
      }),
    ).toBe(true);
  });

  it("accepts valid Ollama config (no apiKey needed)", () => {
    expect(
      isValidLLMConfig({
        provider: "ollama",
        model: "llama3.2",
      }),
    ).toBe(true);
  });

  it("accepts Ollama with custom endpoint", () => {
    expect(
      isValidLLMConfig({
        provider: "ollama",
        model: "llama3.2",
        endpoint: "http://192.168.1.100:11434",
      }),
    ).toBe(true);
  });

  it("rejects OpenRouter without apiKey", () => {
    expect(
      isValidLLMConfig({
        provider: "openrouter",
        model: "anthropic/claude-3.5-sonnet",
      }),
    ).toBe(false);
  });

  it("rejects OpenRouter with empty apiKey", () => {
    expect(
      isValidLLMConfig({
        provider: "openrouter",
        apiKey: "",
        model: "anthropic/claude-3.5-sonnet",
      }),
    ).toBe(false);
  });

  it("rejects unknown provider", () => {
    expect(
      isValidLLMConfig({
        provider: "gpt4all",
        model: "some-model",
      }),
    ).toBe(false);
  });

  it("rejects empty model", () => {
    expect(
      isValidLLMConfig({
        provider: "ollama",
        model: "",
      }),
    ).toBe(false);
  });

  it("rejects null/undefined", () => {
    expect(isValidLLMConfig(null)).toBe(false);
    expect(isValidLLMConfig(undefined)).toBe(false);
  });

  it("rejects non-object", () => {
    expect(isValidLLMConfig("string")).toBe(false);
    expect(isValidLLMConfig(42)).toBe(false);
  });
});
