import { invoke } from "@tauri-apps/api/core";

export interface ExportResult {
  success: boolean;
  outputPath: string | null;
  error: string | null;
}

export interface LetterTemplate {
  id: string;
  label: string;
}

export async function checkPandoc(): Promise<boolean> {
  return invoke("export_check_pandoc");
}

export async function exportPdf(notePath: string): Promise<ExportResult> {
  return invoke("export_pdf", { notePath });
}

export async function listTemplates(): Promise<LetterTemplate[]> {
  return invoke("export_list_templates");
}

export async function renderLetter(
  notePath: string,
  templateId: string,
): Promise<ExportResult> {
  return invoke("export_render_letter", { notePath, templateId });
}

export async function getLetterMakerPath(): Promise<string | null> {
  return invoke("get_letter_maker_path");
}

export async function setLetterMakerPath(
  path: string | null,
): Promise<void> {
  return invoke("set_letter_maker_path", { path });
}
