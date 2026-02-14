import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock @tauri-apps/api/core
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { readReflectData, writeReflectData } from "../services/storage";
import { loadEntities, addEntity, removeEntity } from "../services/entities";
import {
  loadRelationships,
  addRelationship,
  removeRelationship,
} from "../services/relationships";
import type { Entity, Relationship } from "../types";

const mockInvoke = vi.mocked(invoke);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("readReflectData", () => {
  it("returns parsed JSON for existing file", async () => {
    mockInvoke.mockResolvedValue(JSON.stringify([{ id: "e1" }]));
    const result = await readReflectData("/notes", "entities.json", []);
    expect(result).toEqual([{ id: "e1" }]);
    expect(mockInvoke).toHaveBeenCalledWith("read_reflect_file", {
      folder: "/notes",
      filename: "entities.json",
    });
  });

  it("returns default for empty response", async () => {
    mockInvoke.mockResolvedValue("");
    const result = await readReflectData("/notes", "entities.json", []);
    expect(result).toEqual([]);
  });

  it("returns default for malformed JSON", async () => {
    mockInvoke.mockResolvedValue("not json{");
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await readReflectData("/notes", "entities.json", []);
    expect(result).toEqual([]);
    expect(consoleSpy).toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});

describe("writeReflectData", () => {
  it("serializes and saves data", async () => {
    mockInvoke.mockResolvedValue(undefined);
    await writeReflectData("/notes", "entities.json", [{ id: "e1" }]);
    expect(mockInvoke).toHaveBeenCalledWith("write_reflect_file", {
      folder: "/notes",
      filename: "entities.json",
      content: JSON.stringify([{ id: "e1" }], null, 2),
    });
  });
});

describe("Entity CRUD", () => {
  const entity: Entity = {
    id: "e1",
    name: "John Smith",
    type: "person",
    source: "nlp",
    confidence: 0.85,
    noteIds: ["note1"],
    createdAt: 1700000000,
    updatedAt: 1700000000,
  };

  it("loads entities from storage", async () => {
    mockInvoke.mockResolvedValue(JSON.stringify([entity]));
    const result = await loadEntities("/notes");
    expect(result).toEqual([entity]);
  });

  it("loads empty array when no file exists", async () => {
    mockInvoke.mockResolvedValue("");
    const result = await loadEntities("/notes");
    expect(result).toEqual([]);
  });

  it("adds a new entity", async () => {
    mockInvoke
      .mockResolvedValueOnce(JSON.stringify([])) // read
      .mockResolvedValueOnce(undefined); // write
    const result = await addEntity("/notes", entity);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("John Smith");
  });

  it("updates existing entity by name (case-insensitive)", async () => {
    mockInvoke
      .mockResolvedValueOnce(JSON.stringify([entity])) // read
      .mockResolvedValueOnce(undefined); // write
    const updated = { ...entity, confidence: 0.95, name: "john smith" };
    const result = await addEntity("/notes", updated);
    expect(result).toHaveLength(1);
    expect(result[0].confidence).toBe(0.95);
  });

  it("removes an entity by id", async () => {
    mockInvoke
      .mockResolvedValueOnce(JSON.stringify([entity])) // read
      .mockResolvedValueOnce(undefined); // write
    const result = await removeEntity("/notes", "e1");
    expect(result).toHaveLength(0);
  });
});

describe("Relationship CRUD", () => {
  const relationship: Relationship = {
    id: "r1",
    sourceEntityId: "e1",
    targetEntityId: "e2",
    type: "mentioned_with",
    weight: 0.5,
    noteIds: ["note1"],
    createdAt: 1700000000,
    updatedAt: 1700000000,
  };

  it("loads relationships from storage", async () => {
    mockInvoke.mockResolvedValue(JSON.stringify([relationship]));
    const result = await loadRelationships("/notes");
    expect(result).toEqual([relationship]);
  });

  it("adds a new relationship", async () => {
    mockInvoke
      .mockResolvedValueOnce(JSON.stringify([])) // read
      .mockResolvedValueOnce(undefined); // write
    const result = await addRelationship("/notes", relationship);
    expect(result).toHaveLength(1);
  });

  it("strengthens existing relationship", async () => {
    mockInvoke
      .mockResolvedValueOnce(JSON.stringify([relationship])) // read
      .mockResolvedValueOnce(undefined); // write
    const result = await addRelationship("/notes", relationship);
    expect(result).toHaveLength(1);
    expect(result[0].weight).toBe(0.6); // 0.5 + 0.1
  });

  it("removes a relationship by id", async () => {
    mockInvoke
      .mockResolvedValueOnce(JSON.stringify([relationship])) // read
      .mockResolvedValueOnce(undefined); // write
    const result = await removeRelationship("/notes", "r1");
    expect(result).toHaveLength(0);
  });
});
