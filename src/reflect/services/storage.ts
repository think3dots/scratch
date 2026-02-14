import { invoke } from "@tauri-apps/api/core";

/**
 * Read a JSON file from .reflect/ directory.
 * Returns parsed data or the provided default if the file doesn't exist or is empty.
 */
export async function readReflectData<T>(
  folder: string,
  filename: string,
  defaultValue: T,
): Promise<T> {
  const raw: string = await invoke("read_reflect_file", { folder, filename });
  if (!raw) return defaultValue;
  try {
    return JSON.parse(raw) as T;
  } catch {
    console.error(`[Reflect] Malformed JSON in .reflect/${filename}`);
    return defaultValue;
  }
}

/**
 * Write data as JSON to .reflect/ directory.
 * Creates the directory if it doesn't exist.
 */
export async function writeReflectData<T>(
  folder: string,
  filename: string,
  data: T,
): Promise<void> {
  const content = JSON.stringify(data, null, 2);
  await invoke("write_reflect_file", { folder, filename, content });
}
