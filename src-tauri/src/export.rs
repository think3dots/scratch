use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub success: bool,
    pub output_path: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LetterTemplate {
    pub id: String,
    pub label: String,
}

/// Check if pandoc is installed and accessible
pub fn is_pandoc_available(path: &str) -> bool {
    Command::new("pandoc")
        .arg("--version")
        .env("PATH", path)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// Export a markdown file to PDF using pandoc
pub fn export_pdf(source: &Path, output: &Path, path: &str) -> ExportResult {
    let result = Command::new("pandoc")
        .arg(source)
        .arg("-o")
        .arg(output)
        .arg("--pdf-engine=xelatex")
        .env("PATH", path)
        .output();

    match result {
        Ok(out) if out.status.success() => ExportResult {
            success: true,
            output_path: Some(output.to_string_lossy().into_owned()),
            error: None,
        },
        Ok(out) => ExportResult {
            success: false,
            output_path: None,
            error: Some(String::from_utf8_lossy(&out.stderr).to_string()),
        },
        Err(e) => ExportResult {
            success: false,
            output_path: None,
            error: Some(format!("Failed to run pandoc: {}", e)),
        },
    }
}

/// List available letter templates from the letter-maker templates directory
pub fn list_templates(letter_maker_path: &Path) -> Vec<LetterTemplate> {
    let templates_dir = letter_maker_path.join("Templates");
    let mut templates = Vec::new();

    let entries = match std::fs::read_dir(&templates_dir) {
        Ok(e) => e,
        Err(_) => return templates,
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) == Some("md") {
            let stem = path.file_stem().unwrap_or_default().to_string_lossy();
            let label = humanize_template_name(&stem);
            templates.push(LetterTemplate {
                id: path.file_name().unwrap_or_default().to_string_lossy().into_owned(),
                label,
            });
        }
    }

    templates.sort_by(|a, b| a.label.cmp(&b.label));
    templates
}

/// Render a letter using the render-letter tool
pub fn render_letter(
    source: &Path,
    output: &Path,
    template_id: &str,
    letter_maker_path: &Path,
    path: &str,
) -> ExportResult {
    let render_script = letter_maker_path.join("render-letter");
    if !render_script.exists() {
        return ExportResult {
            success: false,
            output_path: None,
            error: Some("render-letter script not found".to_string()),
        };
    }

    // Create a temp dir to avoid polluting the notes folder
    let temp_dir = match tempfile::tempdir() {
        Ok(d) => d,
        Err(e) => {
            return ExportResult {
                success: false,
                output_path: None,
                error: Some(format!("Failed to create temp directory: {}", e)),
            }
        }
    };

    // Copy source note into temp dir
    let temp_source = temp_dir.path().join("letter.md");
    if let Err(e) = std::fs::copy(source, &temp_source) {
        return ExportResult {
            success: false,
            output_path: None,
            error: Some(format!("Failed to copy note to temp directory: {}", e)),
        };
    }

    // Run render-letter <input> [template]
    let result = Command::new(&render_script)
        .arg("letter.md")
        .arg(template_id)
        .current_dir(temp_dir.path())
        .env("PATH", path)
        .output();

    match result {
        Ok(out) if out.status.success() => {
            // render-letter outputs to <input>.pdf in the working dir
            let temp_pdf = temp_dir.path().join("letter.md.pdf");
            if !temp_pdf.exists() {
                return ExportResult {
                    success: false,
                    output_path: None,
                    error: Some("PDF was not created by render-letter".to_string()),
                };
            }

            // Move PDF to the user's chosen output location
            if let Err(e) = std::fs::copy(&temp_pdf, output) {
                return ExportResult {
                    success: false,
                    output_path: None,
                    error: Some(format!("Failed to move PDF to destination: {}", e)),
                };
            }

            ExportResult {
                success: true,
                output_path: Some(output.to_string_lossy().into_owned()),
                error: None,
            }
        }
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr).to_string();
            let stdout = String::from_utf8_lossy(&out.stdout).to_string();
            ExportResult {
                success: false,
                output_path: None,
                error: Some(if stderr.is_empty() { stdout } else { stderr }),
            }
        }
        Err(e) => ExportResult {
            success: false,
            output_path: None,
            error: Some(format!("Failed to run render-letter: {}", e)),
        },
    }
}

/// Convert template filename stem to a human-readable label
fn humanize_template_name(stem: &str) -> String {
    match stem {
        "template" => "Default".to_string(),
        "ap" => "AP Personal".to_string(),
        "t3d" => "think3dots".to_string(),
        "t3dc" => "think3dots (alt)".to_string(),
        other => other.to_string(),
    }
}
