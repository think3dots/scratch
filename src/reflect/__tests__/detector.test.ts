import { describe, it, expect } from "vitest";
import { detectEntities } from "../nlp/detector";

describe("detectEntities", () => {
  it("detects people and organizations from text", () => {
    const results = detectEntities("Meeting with John Smith at Google HQ");

    const person = results.find(
      (e) => e.name.includes("John Smith") && e.type === "person",
    );
    expect(person).toBeDefined();
    expect(person?.source).toBe("nlp");
    expect(person?.confidence).toBe(0.7);

    const org = results.find(
      (e) => e.name.includes("Google") && e.type === "organization",
    );
    expect(org).toBeDefined();
    expect(org?.source).toBe("nlp");
    expect(org?.confidence).toBe(0.65);
  });

  it("detects manual bracket entities as concepts", () => {
    const results = detectEntities("Working on [[Project Alpha]] today");

    const concept = results.find((e) => e.name === "Project Alpha");
    expect(concept).toBeDefined();
    expect(concept?.type).toBe("concept");
    expect(concept?.source).toBe("manual");
    expect(concept?.confidence).toBe(1.0);
    expect(concept?.position).toBeDefined();
  });

  it("handles mixed NLP and manual entities", () => {
    const results = detectEntities(
      "John Smith discussed [[Project Alpha]] at Google",
    );

    const types = results.map((e) => e.source);
    expect(types).toContain("nlp");
    expect(types).toContain("manual");
    expect(results.length).toBeGreaterThanOrEqual(2);
  });

  it("returns empty array for empty text", () => {
    expect(detectEntities("")).toEqual([]);
    expect(detectEntities("   ")).toEqual([]);
  });

  it("deduplicates entities preferring higher confidence", () => {
    const results = detectEntities(
      "[[John Smith]] met with John Smith at the office",
    );

    const johns = results.filter((e) =>
      e.name.toLowerCase().includes("john smith"),
    );
    expect(johns.length).toBe(1);
    expect(johns[0].confidence).toBe(1.0);
    expect(johns[0].source).toBe("manual");
  });

  it("sorts results by confidence descending", () => {
    const results = detectEntities(
      "[[Custom Entity]] and John Smith visited New York at Google",
    );

    for (let i = 1; i < results.length; i++) {
      expect(results[i - 1].confidence).toBeGreaterThanOrEqual(
        results[i].confidence,
      );
    }
  });

  it("strips markdown before NLP processing", () => {
    const results = detectEntities("# Meeting with **John Smith** at _Google_");

    const person = results.find((e) => e.type === "person");
    expect(person).toBeDefined();
    expect(person?.name).toContain("John Smith");
  });
});
