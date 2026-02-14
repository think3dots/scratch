import type { Relationship } from "../types";
import { readReflectData, writeReflectData } from "./storage";

const FILENAME = "relationships.json";

export async function loadRelationships(
  folder: string,
): Promise<Relationship[]> {
  return readReflectData<Relationship[]>(folder, FILENAME, []);
}

export async function saveRelationships(
  folder: string,
  relationships: Relationship[],
): Promise<void> {
  await writeReflectData(folder, FILENAME, relationships);
}

export async function addRelationship(
  folder: string,
  relationship: Relationship,
): Promise<Relationship[]> {
  const relationships = await loadRelationships(folder);
  const existing = relationships.findIndex(
    (r) =>
      r.sourceEntityId === relationship.sourceEntityId &&
      r.targetEntityId === relationship.targetEntityId &&
      r.type === relationship.type,
  );
  if (existing >= 0) {
    relationships[existing] = {
      ...relationships[existing],
      weight: Math.min(1, relationships[existing].weight + 0.1),
      updatedAt: Date.now(),
    };
  } else {
    relationships.push(relationship);
  }
  await saveRelationships(folder, relationships);
  return relationships;
}

export async function removeRelationship(
  folder: string,
  relationshipId: string,
): Promise<Relationship[]> {
  const relationships = await loadRelationships(folder);
  const filtered = relationships.filter((r) => r.id !== relationshipId);
  await saveRelationships(folder, filtered);
  return filtered;
}
