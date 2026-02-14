import type { Entity } from "../types";
import { readReflectData, writeReflectData } from "./storage";

const FILENAME = "entities.json";

export async function loadEntities(folder: string): Promise<Entity[]> {
  return readReflectData<Entity[]>(folder, FILENAME, []);
}

export async function saveEntities(
  folder: string,
  entities: Entity[],
): Promise<void> {
  await writeReflectData(folder, FILENAME, entities);
}

export async function addEntity(
  folder: string,
  entity: Entity,
): Promise<Entity[]> {
  const entities = await loadEntities(folder);
  const existing = entities.findIndex(
    (e) => e.name.toLowerCase() === entity.name.toLowerCase(),
  );
  if (existing >= 0) {
    entities[existing] = { ...entities[existing], ...entity, updatedAt: Date.now() };
  } else {
    entities.push(entity);
  }
  await saveEntities(folder, entities);
  return entities;
}

export async function removeEntity(
  folder: string,
  entityId: string,
): Promise<Entity[]> {
  const entities = await loadEntities(folder);
  const filtered = entities.filter((e) => e.id !== entityId);
  await saveEntities(folder, filtered);
  return filtered;
}

export async function updateEntity(
  folder: string,
  entityId: string,
  updates: Partial<Entity>,
): Promise<Entity[]> {
  const entities = await loadEntities(folder);
  const idx = entities.findIndex((e) => e.id === entityId);
  if (idx >= 0) {
    entities[idx] = { ...entities[idx], ...updates, updatedAt: Date.now() };
    await saveEntities(folder, entities);
  }
  return entities;
}
