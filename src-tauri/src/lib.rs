use anyhow::Result;
use base64::Engine;
use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use tantivy::collector::TopDocs;
use tantivy::query::QueryParser;
use tantivy::schema::*;
use tantivy::{doc, Index, IndexReader, IndexWriter, ReloadPolicy};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tokio::fs;

mod export;
mod git;

// Note metadata for list display
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteMetadata {
    pub folder: String,
    pub id: String,
    pub title: String,
    pub preview: String,
    pub modified: i64,
}

// Full note content
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Note {
    pub folder: String,
    pub id: String,
    pub title: String,
    pub content: String,
    pub path: String,
    pub modified: i64,
}

// Theme color customization
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ThemeColors {
    pub bg: Option<String>,
    pub bg_secondary: Option<String>,
    pub bg_muted: Option<String>,
    pub bg_emphasis: Option<String>,
    pub text: Option<String>,
    pub text_muted: Option<String>,
    pub text_inverse: Option<String>,
    pub border: Option<String>,
    pub accent: Option<String>,
}

// Theme settings
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeSettings {
    pub mode: String, // "light" | "dark" | "system"
    pub custom_light_colors: Option<ThemeColors>,
    pub custom_dark_colors: Option<ThemeColors>,
}

impl Default for ThemeSettings {
    fn default() -> Self {
        Self {
            mode: "system".to_string(),
            custom_light_colors: None,
            custom_dark_colors: None,
        }
    }
}

// Editor font settings (simplified)
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EditorFontSettings {
    pub base_font_family: Option<String>, // "system-sans" | "serif" | "monospace"
    pub base_font_size: Option<f32>,      // in px, default 16
    pub bold_weight: Option<i32>,         // 600, 700, 800 for headings and bold
    pub line_height: Option<f32>,         // default 1.6
}

// App config (stored in app data directory)
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes_folder: Option<String>, // legacy, migrated on startup
    #[serde(default)]
    pub notes_folders: Vec<String>, // ordered list of folder paths
    #[serde(skip_serializing_if = "Option::is_none")]
    pub letter_maker_path: Option<String>, // path to letter-maker tool directory
}

// Per-folder settings (stored in .scratch/settings.json within notes folder)
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Settings {
    pub theme: ThemeSettings,
    #[serde(rename = "editorFont")]
    pub editor_font: Option<EditorFontSettings>,
    #[serde(rename = "gitEnabled")]
    pub git_enabled: Option<bool>,
    #[serde(rename = "reflectEnabled")]
    pub reflect_enabled: Option<bool>,
    #[serde(rename = "pinnedNoteIds")]
    pub pinned_note_ids: Option<Vec<String>>,
    #[serde(rename = "textDirection")]
    pub text_direction: Option<String>,
    #[serde(rename = "editorWidth")]
    pub editor_width: Option<String>,
}

// Search result
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResult {
    pub folder: String,
    pub id: String,
    pub title: String,
    pub preview: String,
    pub modified: i64,
    pub score: f32,
}

// AI execution result
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiExecutionResult {
    pub success: bool,
    pub output: String,
    pub error: Option<String>,
}

// File watcher state
pub struct FileWatcherState {
    #[allow(dead_code)]
    watcher: RecommendedWatcher,
}

// Tantivy search index state
pub struct SearchIndex {
    index: Index,
    reader: IndexReader,
    writer: Mutex<IndexWriter>,
    #[allow(dead_code)]
    schema: Schema,
    id_field: Field,
    title_field: Field,
    content_field: Field,
    modified_field: Field,
}

impl SearchIndex {
    fn new(index_path: &PathBuf) -> Result<Self> {
        // Build schema
        let mut schema_builder = Schema::builder();
        let id_field = schema_builder.add_text_field("id", STRING | STORED);
        let title_field = schema_builder.add_text_field("title", TEXT | STORED);
        let content_field = schema_builder.add_text_field("content", TEXT | STORED);
        let modified_field = schema_builder.add_i64_field("modified", INDEXED | STORED);
        let schema = schema_builder.build();

        // Create or open index
        std::fs::create_dir_all(index_path)?;
        let index = Index::create_in_dir(index_path, schema.clone())
            .or_else(|_| Index::open_in_dir(index_path))?;

        let reader = index
            .reader_builder()
            .reload_policy(ReloadPolicy::OnCommitWithDelay)
            .try_into()?;

        let writer = index.writer(50_000_000)?; // 50MB buffer

        Ok(Self {
            index,
            reader,
            writer: Mutex::new(writer),
            schema,
            id_field,
            title_field,
            content_field,
            modified_field,
        })
    }

    fn index_note(&self, id: &str, title: &str, content: &str, modified: i64) -> Result<()> {
        let mut writer = self.writer.lock().expect("search writer mutex");

        // Delete existing document with this ID
        let id_term = tantivy::Term::from_field_text(self.id_field, id);
        writer.delete_term(id_term);

        // Add new document
        writer.add_document(doc!(
            self.id_field => id,
            self.title_field => title,
            self.content_field => content,
            self.modified_field => modified,
        ))?;

        writer.commit()?;
        Ok(())
    }

    fn delete_note(&self, id: &str) -> Result<()> {
        let mut writer = self.writer.lock().expect("search writer mutex");
        let id_term = tantivy::Term::from_field_text(self.id_field, id);
        writer.delete_term(id_term);
        writer.commit()?;
        Ok(())
    }

    fn search(&self, query_str: &str, limit: usize) -> Result<Vec<SearchResult>> {
        let searcher = self.reader.searcher();
        let query_parser =
            QueryParser::for_index(&self.index, vec![self.title_field, self.content_field]);

        // Parse query, fall back to prefix query if parsing fails
        let query = query_parser
            .parse_query(query_str)
            .or_else(|_| query_parser.parse_query(&format!("{}*", query_str)))?;

        let top_docs = searcher.search(&query, &TopDocs::with_limit(limit))?;

        let mut results = Vec::with_capacity(top_docs.len());
        for (score, doc_address) in top_docs {
            let doc: TantivyDocument = searcher.doc(doc_address)?;

            let id = doc
                .get_first(self.id_field)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            let title = doc
                .get_first(self.title_field)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            let content = doc
                .get_first(self.content_field)
                .and_then(|v| v.as_str())
                .unwrap_or("");

            let modified = doc
                .get_first(self.modified_field)
                .and_then(|v| v.as_i64())
                .unwrap_or(0);

            let preview = generate_preview(content);

            results.push(SearchResult {
                folder: String::new(), // populated by caller
                id,
                title,
                preview,
                modified,
                score,
            });
        }

        Ok(results)
    }

    fn rebuild_index(&self, notes_folder: &PathBuf) -> Result<()> {
        let mut writer = self.writer.lock().expect("search writer mutex");
        writer.delete_all_documents()?;

        if notes_folder.exists() {
            use walkdir::WalkDir;
            for entry in WalkDir::new(notes_folder)
                .max_depth(10)
                .into_iter()
                .filter_entry(is_visible_notes_entry)
                .flatten()
            {
                let file_path = entry.path();
                if !file_path.is_file() {
                    continue;
                }
                if let Some(id) = id_from_abs_path(notes_folder, file_path) {
                    if let Ok(content) = std::fs::read_to_string(file_path) {
                        let modified = entry
                            .metadata()
                            .ok()
                            .and_then(|m| m.modified().ok())
                            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                            .map(|d| d.as_secs() as i64)
                            .unwrap_or(0);

                        let title = extract_title(&content);

                        writer.add_document(doc!(
                            self.id_field => id.as_str(),
                            self.title_field => title,
                            self.content_field => content.as_str(),
                            self.modified_field => modified,
                        ))?;
                    }
                }
            }
        }

        writer.commit()?;
        Ok(())
    }
}

// App state with per-folder maps
pub struct AppState {
    pub app_config: RwLock<AppConfig>,
    pub folder_settings: RwLock<HashMap<String, Settings>>,
    pub folder_caches: RwLock<HashMap<String, HashMap<String, NoteMetadata>>>,
    pub folder_watchers: Mutex<HashMap<String, FileWatcherState>>,
    pub folder_indexes: Mutex<HashMap<String, SearchIndex>>,
    pub debounce_map: Arc<Mutex<HashMap<PathBuf, Instant>>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            app_config: RwLock::new(AppConfig::default()),
            folder_settings: RwLock::new(HashMap::new()),
            folder_caches: RwLock::new(HashMap::new()),
            folder_watchers: Mutex::new(HashMap::new()),
            folder_indexes: Mutex::new(HashMap::new()),
            debounce_map: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

// Utility: Sanitize filename from title
fn sanitize_filename(title: &str) -> String {
    let sanitized: String = title
        .chars()
        .filter(|c| *c != '\u{00A0}' && *c != '\u{FEFF}')
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            _ => c,
        })
        .collect();

    let trimmed = sanitized.trim();
    if trimmed.is_empty() || is_effectively_empty(trimmed) {
        "untitled".to_string()
    } else {
        trimmed.to_string()
    }
}

// Utility: Check if a string is effectively empty
fn is_effectively_empty(s: &str) -> bool {
    s.chars()
        .all(|c| c.is_whitespace() || c == '\u{00A0}' || c == '\u{FEFF}')
}

/// Strip YAML frontmatter (leading `---` ... `---` block) from content.
fn strip_frontmatter(content: &str) -> &str {
    let trimmed = content.trim_start();
    if trimmed.starts_with("---") {
        // Find the closing --- (skip the opening line)
        if let Some(rest) = trimmed.strip_prefix("---") {
            if let Some(end) = rest.find("\n---") {
                // Skip past closing --- and the newline after it (handle CRLF)
                let after_close = &rest[end + 4..];
                return after_close
                    .strip_prefix("\r\n")
                    .or_else(|| after_close.strip_prefix('\n'))
                    .unwrap_or(after_close);
            }
        }
    }
    content
}

// Utility: Extract title from markdown content
fn extract_title(content: &str) -> String {
    let body = strip_frontmatter(content);
    for line in body.lines() {
        let trimmed = line.trim();
        if let Some(title) = trimmed.strip_prefix("# ") {
            let title = title.trim();
            if !is_effectively_empty(title) {
                return title.to_string();
            }
        }
        if !is_effectively_empty(trimmed) {
            return trimmed.chars().take(50).collect();
        }
    }
    "Untitled".to_string()
}

// Utility: Generate preview from content (strip markdown formatting)
fn generate_preview(content: &str) -> String {
    let body = strip_frontmatter(content);
    // Skip the first line (title), find first non-empty line
    for line in body.lines().skip(1) {
        let trimmed = line.trim();
        if !trimmed.is_empty() {
            let stripped = strip_markdown(trimmed);
            if !stripped.is_empty() {
                return stripped.chars().take(100).collect();
            }
        }
    }
    String::new()
}

// Strip common markdown formatting from text
fn strip_markdown(text: &str) -> String {
    let mut result = text.to_string();

    // Remove heading markers (##, ###, etc.)
    let trimmed = result.trim_start();
    if trimmed.starts_with('#') {
        result = trimmed.trim_start_matches('#').trim_start().to_string();
    }

    // Remove strikethrough (~~text~~) - before other markers
    while let Some(start) = result.find("~~") {
        if let Some(end) = result[start + 2..].find("~~") {
            let inner = &result[start + 2..start + 2 + end];
            result = format!("{}{}{}", &result[..start], inner, &result[start + 4 + end..]);
        } else {
            break;
        }
    }

    // Remove bold (**text** or __text__) - before italic
    while let Some(start) = result.find("**") {
        if let Some(end) = result[start + 2..].find("**") {
            let inner = &result[start + 2..start + 2 + end];
            result = format!("{}{}{}", &result[..start], inner, &result[start + 4 + end..]);
        } else {
            break;
        }
    }
    while let Some(start) = result.find("__") {
        if let Some(end) = result[start + 2..].find("__") {
            let inner = &result[start + 2..start + 2 + end];
            result = format!("{}{}{}", &result[..start], inner, &result[start + 4 + end..]);
        } else {
            break;
        }
    }

    // Remove inline code (`code`)
    while let Some(start) = result.find('`') {
        if let Some(end) = result[start + 1..].find('`') {
            let inner = &result[start + 1..start + 1 + end];
            result = format!("{}{}{}", &result[..start], inner, &result[start + 2 + end..]);
        } else {
            break;
        }
    }

    // Remove images ![alt](url) - must come before links
    let img_re = regex::Regex::new(r"!\[([^\]]*)\]\([^)]+\)").unwrap();
    result = img_re.replace_all(&result, "$1").to_string();

    // Remove links [text](url)
    let link_re = regex::Regex::new(r"\[([^\]]+)\]\([^)]+\)").unwrap();
    result = link_re.replace_all(&result, "$1").to_string();

    // Remove italic (*text* or _text_) - simple approach after bold is removed
    // Match *text* where text doesn't contain *
    while let Some(start) = result.find('*') {
        if let Some(end) = result[start + 1..].find('*') {
            if end > 0 {
                let inner = &result[start + 1..start + 1 + end];
                result = format!("{}{}{}", &result[..start], inner, &result[start + 2 + end..]);
            } else {
                break;
            }
        } else {
            break;
        }
    }
    // Match _text_ where text doesn't contain _
    while let Some(start) = result.find('_') {
        if let Some(end) = result[start + 1..].find('_') {
            if end > 0 {
                let inner = &result[start + 1..start + 1 + end];
                result = format!("{}{}{}", &result[..start], inner, &result[start + 2 + end..]);
            } else {
                break;
            }
        } else {
            break;
        }
    }

    // Remove task list markers
    result = result
        .replace("- [ ] ", "")
        .replace("- [x] ", "")
        .replace("- [X] ", "");

    // Remove list markers at start (-, *, +, 1.)
    let list_re = regex::Regex::new(r"^(\s*[-+*]|\s*\d+\.)\s+").unwrap();
    result = list_re.replace(&result, "").to_string();

    result.trim().to_string()
}

/// Filter for WalkDir: skips dot-directories (e.g. .scratch, .git) and assets/.
fn is_visible_notes_entry(entry: &walkdir::DirEntry) -> bool {
    if entry.file_type().is_dir() {
        let name = entry.file_name().to_str().unwrap_or("");
        return !name.starts_with('.') && name != "assets";
    }
    true
}

/// Convert an absolute file path to a note ID (relative path from notes root, no .md extension, POSIX separators).
/// Returns None if the path is outside the root, not a .md file, or in an excluded directory.
fn id_from_abs_path(notes_root: &Path, file_path: &Path) -> Option<String> {
    let rel = file_path.strip_prefix(notes_root).ok()?;

    // Skip excluded directories (dot-dirs catch .scratch, .git, etc.)
    for component in rel.components() {
        if let std::path::Component::Normal(name) = component {
            let name_str = name.to_str()?;
            if name_str.starts_with('.') || name_str == "assets" {
                return None;
            }
        }
    }

    // Must be a .md file
    if file_path.extension()?.to_str()? != "md" {
        return None;
    }

    // Build ID: relative path without .md suffix, using POSIX separators.
    // Strip .md by converting to string and trimming (avoids with_extension
    // which breaks on stems containing dots like "meeting.2024-01-15.md").
    let rel_str = rel.to_str()?;
    let id = rel_str.strip_suffix(".md")?.replace(std::path::MAIN_SEPARATOR, "/");

    if id.is_empty() {
        None
    } else {
        Some(id)
    }
}

/// Convert a note ID to an absolute file path. Validates against path traversal.
fn abs_path_from_id(notes_root: &Path, id: &str) -> Result<PathBuf, String> {
    if id.contains('\\') {
        return Err("Invalid note ID: backslashes not allowed".to_string());
    }

    let rel = Path::new(id);

    for component in rel.components() {
        match component {
            std::path::Component::ParentDir => {
                return Err("Invalid note ID: parent directory references not allowed".to_string());
            }
            std::path::Component::CurDir => {
                return Err("Invalid note ID: current directory references not allowed".to_string());
            }
            std::path::Component::RootDir | std::path::Component::Prefix(_) => {
                return Err("Invalid note ID: absolute paths not allowed".to_string());
            }
            _ => {}
        }
    }

    // Append ".md" via OsString to avoid with_extension replacing dots in stems
    // (e.g. "meeting.2024-01-15" would become "meeting.md" with with_extension)
    let joined = notes_root.join(rel);
    let mut file_path_os = joined.into_os_string();
    file_path_os.push(".md");
    let file_path = PathBuf::from(file_path_os);

    if !file_path.starts_with(notes_root) {
        return Err("Invalid note ID: path escapes notes folder".to_string());
    }

    Ok(file_path)
}

// Get app config file path (in app data directory)
fn get_app_config_path(app: &AppHandle) -> Result<PathBuf> {
    let app_data = app.path().app_data_dir()?;
    std::fs::create_dir_all(&app_data)?;
    Ok(app_data.join("config.json"))
}

// Get per-folder settings file path (in .scratch/ within notes folder)
fn get_settings_path(notes_folder: &str) -> PathBuf {
    let scratch_dir = PathBuf::from(notes_folder).join(".scratch");
    std::fs::create_dir_all(&scratch_dir).ok();
    scratch_dir.join("settings.json")
}

// Get search index path for a specific folder (uses hash of folder path)
fn get_search_index_path_for_folder(app: &AppHandle, folder: &str) -> Result<PathBuf> {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let app_data = app.path().app_data_dir()?;
    let indexes_dir = app_data.join("search_indexes");
    std::fs::create_dir_all(&indexes_dir)?;
    let mut hasher = DefaultHasher::new();
    folder.hash(&mut hasher);
    let hash = format!("{:x}", hasher.finish());
    Ok(indexes_dir.join(hash))
}

// Load app config from disk (notes folder path)
fn load_app_config(app: &AppHandle) -> AppConfig {
    let path = match get_app_config_path(app) {
        Ok(p) => p,
        Err(_) => return AppConfig::default(),
    };

    if path.exists() {
        std::fs::read_to_string(&path)
            .ok()
            .and_then(|content| serde_json::from_str(&content).ok())
            .unwrap_or_default()
    } else {
        AppConfig::default()
    }
}

// Save app config to disk
fn save_app_config(app: &AppHandle, config: &AppConfig) -> Result<()> {
    let path = get_app_config_path(app)?;
    let content = serde_json::to_string_pretty(config)?;
    std::fs::write(path, content)?;
    Ok(())
}

// Load per-folder settings from disk
fn load_settings(notes_folder: &str) -> Settings {
    let path = get_settings_path(notes_folder);

    if path.exists() {
        std::fs::read_to_string(&path)
            .ok()
            .and_then(|content| serde_json::from_str(&content).ok())
            .unwrap_or_default()
    } else {
        Settings::default()
    }
}

// Save per-folder settings to disk
fn save_settings(notes_folder: &str, settings: &Settings) -> Result<()> {
    let path = get_settings_path(notes_folder);
    let content = serde_json::to_string_pretty(settings)?;
    std::fs::write(path, content)?;
    Ok(())
}

// Clean up old entries from debounce map (entries older than 5 seconds)
fn cleanup_debounce_map(map: &Mutex<HashMap<PathBuf, Instant>>) {
    let mut map = map.lock().expect("debounce map mutex");
    let now = Instant::now();
    map.retain(|_, last| now.duration_since(*last) < Duration::from_secs(5));
}

// Normalize notes folder path from plain paths and legacy file:// URIs.
fn normalize_notes_folder_path(path: &str) -> Result<PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Notes folder path is empty".to_string());
    }

    if trimmed.starts_with("file://") {
        let parsed = url::Url::parse(trimmed)
            .map_err(|e| format!("Invalid file URL for notes folder: {}", e))?;
        return parsed
            .to_file_path()
            .map_err(|_| "Invalid file URL for notes folder".to_string());
    }

    Ok(PathBuf::from(trimmed))
}

// Helper: initialize a folder's resources (settings, index, directories)
fn init_folder(app: &AppHandle, folder: &str, state: &AppState) -> Result<(), String> {
    let path_buf = PathBuf::from(folder);

    // Verify it's a valid directory
    if !path_buf.exists() {
        std::fs::create_dir_all(&path_buf).map_err(|e| e.to_string())?;
    }

    // Create assets folder
    let assets = path_buf.join("assets");
    std::fs::create_dir_all(&assets).map_err(|e| e.to_string())?;

    // Create .scratch config folder
    let scratch_dir = path_buf.join(".scratch");
    std::fs::create_dir_all(&scratch_dir).map_err(|e| e.to_string())?;

    // Verify write access
    let write_test_path = scratch_dir.join(".write-test");
    std::fs::write(&write_test_path, b"ok")
        .map_err(|e| format!("Notes folder is not writable: {}", e))?;
    let _ = std::fs::remove_file(&write_test_path);

    // Load per-folder settings
    let settings = load_settings(folder);
    {
        let mut folder_settings = state.folder_settings.write().expect("folder_settings write lock");
        folder_settings.insert(folder.to_string(), settings);
    }

    // Initialize search index
    if let Ok(index_path) = get_search_index_path_for_folder(app, folder) {
        if let Ok(search_index) = SearchIndex::new(&index_path) {
            let _ = search_index.rebuild_index(&path_buf);
            let mut indexes = state.folder_indexes.lock().expect("folder_indexes mutex");
            indexes.insert(folder.to_string(), search_index);
        }
    }

    Ok(())
}

// TAURI COMMANDS

#[tauri::command]
fn get_notes_folders(state: State<AppState>) -> Vec<String> {
    state
        .app_config
        .read()
        .expect("app_config read lock")
        .notes_folders
        .clone()
}

// Legacy compat: returns first folder
#[tauri::command]
fn get_notes_folder(state: State<AppState>) -> Option<String> {
    state
        .app_config
        .read()
        .expect("app_config read lock")
        .notes_folders
        .first()
        .cloned()
}

#[tauri::command]
fn add_notes_folder(app: AppHandle, path: String, state: State<AppState>) -> Result<(), String> {
    let path_buf = normalize_notes_folder_path(&path)?;
    let normalized_path = path_buf.to_string_lossy().into_owned();

    // Check if already added
    {
        let app_config = state.app_config.read().expect("app_config read lock");
        if app_config.notes_folders.contains(&normalized_path) {
            return Ok(());
        }
    }

    init_folder(&app, &normalized_path, &state)?;

    // Update app config
    {
        let mut app_config = state.app_config.write().expect("app_config write lock");
        app_config.notes_folders.push(normalized_path);
        app_config.notes_folder = None; // clear legacy field
    }

    // Save config
    {
        let app_config = state.app_config.read().expect("app_config read lock");
        save_app_config(&app, &app_config).map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
fn remove_notes_folder(app: AppHandle, path: String, state: State<AppState>) -> Result<(), String> {
    // Remove from config
    {
        let mut app_config = state.app_config.write().expect("app_config write lock");
        app_config.notes_folders.retain(|f| f != &path);
    }

    // Clean up state
    {
        let mut settings = state.folder_settings.write().expect("folder_settings write lock");
        settings.remove(&path);
    }
    {
        let mut caches = state.folder_caches.write().expect("folder_caches write lock");
        caches.remove(&path);
    }
    {
        let mut watchers = state.folder_watchers.lock().expect("folder_watchers mutex");
        watchers.remove(&path);
    }
    {
        let mut indexes = state.folder_indexes.lock().expect("folder_indexes mutex");
        indexes.remove(&path);
    }

    // Save config
    {
        let app_config = state.app_config.read().expect("app_config read lock");
        save_app_config(&app, &app_config).map_err(|e| e.to_string())?;
    }

    Ok(())
}

// Legacy compat: replaces all folders with a single one
#[tauri::command]
fn set_notes_folder(app: AppHandle, path: String, state: State<AppState>) -> Result<(), String> {
    let path_buf = normalize_notes_folder_path(&path)?;
    let normalized_path = path_buf.to_string_lossy().into_owned();

    // Clear existing state
    {
        let mut settings = state.folder_settings.write().expect("folder_settings write lock");
        settings.clear();
    }
    {
        let mut caches = state.folder_caches.write().expect("folder_caches write lock");
        caches.clear();
    }
    {
        let mut watchers = state.folder_watchers.lock().expect("folder_watchers mutex");
        watchers.clear();
    }
    {
        let mut indexes = state.folder_indexes.lock().expect("folder_indexes mutex");
        indexes.clear();
    }

    init_folder(&app, &normalized_path, &state)?;

    // Update app config
    {
        let mut app_config = state.app_config.write().expect("app_config write lock");
        app_config.notes_folders = vec![normalized_path];
        app_config.notes_folder = None;
    }

    // Save config
    {
        let app_config = state.app_config.read().expect("app_config read lock");
        save_app_config(&app, &app_config).map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
async fn list_notes(folder: String, state: State<'_, AppState>) -> Result<Vec<NoteMetadata>, String> {
    let path = PathBuf::from(&folder);
    if !path.exists() {
        return Ok(vec![]);
    }

    let folder_clone = folder.clone();
    let path_clone = path.clone();
    let discovered = tokio::task::spawn_blocking(move || {
        use walkdir::WalkDir;
        let mut results: Vec<(String, String, String, i64)> = Vec::new();
        for entry in WalkDir::new(&path_clone)
            .max_depth(10)
            .into_iter()
            .filter_entry(is_visible_notes_entry)
            .flatten()
        {
            let file_path = entry.path();
            if !file_path.is_file() {
                continue;
            }
            if let Some(id) = id_from_abs_path(&path_clone, file_path) {
                if let Ok(content) = std::fs::read_to_string(file_path) {
                    let modified = entry
                        .metadata()
                        .ok()
                        .and_then(|m| m.modified().ok())
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_secs() as i64)
                        .unwrap_or(0);
                    let title = extract_title(&content);
                    let preview = generate_preview(&content);
                    results.push((id, title, preview, modified));
                }
            }
        }
        results
    })
    .await
    .map_err(|e| e.to_string())?;

    let mut notes: Vec<NoteMetadata> = discovered
        .into_iter()
        .map(|(id, title, preview, modified)| NoteMetadata {
            folder: folder_clone.clone(),
            id,
            title,
            preview,
            modified,
        })
        .collect();

    // Load pinned note IDs from settings
    let pinned_ids: HashSet<String> = {
        let settings = state.folder_settings.read().expect("folder_settings read lock");
        settings
            .get(&folder)
            .and_then(|s| s.pinned_note_ids.as_ref())
            .map(|ids| ids.iter().cloned().collect())
            .unwrap_or_default()
    };

    // Sort: pinned notes first (by date), then unpinned notes (by date)
    notes.sort_by(|a, b| {
        let a_pinned = pinned_ids.contains(&a.id);
        let b_pinned = pinned_ids.contains(&b.id);

        match (a_pinned, b_pinned) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => b.modified.cmp(&a.modified),
        }
    });

    // Update per-folder cache
    {
        let mut caches = state.folder_caches.write().expect("folder_caches write lock");
        let cache = caches.entry(folder).or_default();
        cache.clear();
        for note in &notes {
            cache.insert(note.id.clone(), note.clone());
        }
    }

    Ok(notes)
}

#[tauri::command]
async fn read_note(folder: String, id: String) -> Result<Note, String> {
    let folder_path = PathBuf::from(&folder);
    let file_path = abs_path_from_id(&folder_path, &id)?;
    if !file_path.exists() {
        return Err("Note not found".to_string());
    }

    let content = fs::read_to_string(&file_path)
        .await
        .map_err(|e| e.to_string())?;
    let metadata = fs::metadata(&file_path)
        .await
        .map_err(|e| e.to_string())?;

    let modified = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    Ok(Note {
        folder,
        id,
        title: extract_title(&content),
        content,
        path: file_path.to_string_lossy().into_owned(),
        modified,
    })
}

#[tauri::command]
async fn save_note(
    folder: String,
    id: Option<String>,
    content: String,
    state: State<'_, AppState>,
) -> Result<Note, String> {
    let folder_path = PathBuf::from(&folder);

    let title = extract_title(&content);
    let sanitized_leaf = sanitize_filename(&title);

    // Determine the file ID and path, handling renames
    let (final_id, file_path, old_id) = if let Some(existing_id) = id {
        // Preserve directory prefix for notes in subfolders
        let (dir_prefix, desired_id) = if let Some(pos) = existing_id.rfind('/') {
            let prefix = &existing_id[..pos];
            (Some(prefix.to_string()), format!("{}/{}", prefix, sanitized_leaf))
        } else {
            (None, sanitized_leaf.clone())
        };

        let old_file_path = abs_path_from_id(&folder_path, &existing_id)?;

        if existing_id != desired_id {
            let mut new_id = desired_id.clone();
            let mut counter = 1;

            while new_id != existing_id
                && abs_path_from_id(&folder_path, &new_id)
                    .map(|p| p.exists())
                    .unwrap_or(false)
            {
                new_id = if let Some(ref prefix) = dir_prefix {
                    format!("{}/{}-{}", prefix, sanitized_leaf, counter)
                } else {
                    format!("{}-{}", sanitized_leaf, counter)
                };
                counter += 1;
            }

            let new_file_path = abs_path_from_id(&folder_path, &new_id)?;
            (new_id, new_file_path, Some((existing_id, old_file_path)))
        } else {
            (existing_id, old_file_path, None)
        }
    } else {
        // New notes go in root
        let mut new_id = sanitized_leaf.clone();
        let mut counter = 1;

        while abs_path_from_id(&folder_path, &new_id)
            .map(|p| p.exists())
            .unwrap_or(false)
        {
            new_id = format!("{}-{}", sanitized_leaf, counter);
            counter += 1;
        }

        let new_file_path = abs_path_from_id(&folder_path, &new_id)?;
        (new_id, new_file_path, None)
    };

    // Write the file to the new path
    fs::write(&file_path, &content)
        .await
        .map_err(|e| e.to_string())?;

    // Delete old file AFTER successful write (to prevent data loss)
    if let Some((_, ref old_file_path)) = old_id {
        if old_file_path.exists() && *old_file_path != file_path {
            let _ = fs::remove_file(old_file_path).await;
        }
    }

    let metadata = fs::metadata(&file_path)
        .await
        .map_err(|e| e.to_string())?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    // Update search index (delete old entry if renamed, then add new)
    {
        let indexes = state.folder_indexes.lock().expect("folder_indexes mutex");
        if let Some(search_index) = indexes.get(&folder) {
            if let Some((ref old_id_str, _)) = old_id {
                let _ = search_index.delete_note(old_id_str);
            }
            let _ = search_index.index_note(&final_id, &title, &content, modified);
        }
    }

    // Update cache (remove old entry if renamed)
    if let Some((ref old_id_str, _)) = old_id {
        let mut caches = state.folder_caches.write().expect("folder_caches write lock");
        if let Some(cache) = caches.get_mut(&folder) {
            cache.remove(old_id_str);
        }
    }

    Ok(Note {
        folder,
        id: final_id,
        title,
        content,
        path: file_path.to_string_lossy().into_owned(),
        modified,
    })
}

#[tauri::command]
async fn delete_note(folder: String, id: String, state: State<'_, AppState>) -> Result<(), String> {
    let folder_path = PathBuf::from(&folder);
    let file_path = abs_path_from_id(&folder_path, &id)?;
    if file_path.exists() {
        fs::remove_file(&file_path)
            .await
            .map_err(|e| e.to_string())?;
    }

    // Update search index
    {
        let indexes = state.folder_indexes.lock().expect("folder_indexes mutex");
        if let Some(search_index) = indexes.get(&folder) {
            let _ = search_index.delete_note(&id);
        }
    }

    // Remove from cache
    {
        let mut caches = state.folder_caches.write().expect("folder_caches write lock");
        if let Some(cache) = caches.get_mut(&folder) {
            cache.remove(&id);
        }
    }

    Ok(())
}

#[tauri::command]
async fn create_note(folder: String, state: State<'_, AppState>) -> Result<Note, String> {
    let folder_path = PathBuf::from(&folder);

    // Generate unique ID
    let base_id = "untitled";
    let mut final_id = base_id.to_string();
    let mut counter = 1;

    while abs_path_from_id(&folder_path, &final_id)
        .map(|p| p.exists())
        .unwrap_or(false)
    {
        final_id = format!("{}-{}", base_id, counter);
        counter += 1;
    }

    let content = "# Untitled\n\n".to_string();
    let file_path = abs_path_from_id(&folder_path, &final_id)?;

    fs::write(&file_path, &content)
        .await
        .map_err(|e| e.to_string())?;

    let modified = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    // Update search index
    {
        let indexes = state.folder_indexes.lock().expect("folder_indexes mutex");
        if let Some(search_index) = indexes.get(&folder) {
            let _ = search_index.index_note(&final_id, "Untitled", &content, modified);
        }
    }

    Ok(Note {
        folder,
        id: final_id,
        title: "Untitled".to_string(),
        content,
        path: file_path.to_string_lossy().into_owned(),
        modified,
    })
}

#[tauri::command]
fn get_settings(folder: String, state: State<AppState>) -> Settings {
    state
        .folder_settings
        .read()
        .expect("folder_settings read lock")
        .get(&folder)
        .cloned()
        .unwrap_or_default()
}

#[tauri::command]
fn update_settings(
    folder: String,
    new_settings: Settings,
    state: State<AppState>,
) -> Result<(), String> {
    {
        let mut settings_map = state.folder_settings.write().expect("folder_settings write lock");
        settings_map.insert(folder.clone(), new_settings);
    }

    let settings_map = state.folder_settings.read().expect("folder_settings read lock");
    if let Some(settings) = settings_map.get(&folder) {
        save_settings(&folder, settings).map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
async fn search_notes(query: String, state: State<'_, AppState>) -> Result<Vec<SearchResult>, String> {
    let trimmed_query = query.trim().to_string();
    if trimmed_query.is_empty() {
        return Ok(vec![]);
    }

    let folders: Vec<String> = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config.notes_folders.clone()
    };

    // Search all folder indexes, merge results tagged with folder
    let mut all_results: Vec<SearchResult> = Vec::new();
    let mut had_index = false;

    {
        let indexes = state.folder_indexes.lock().expect("folder_indexes mutex");
        for folder in &folders {
            if let Some(search_index) = indexes.get(folder) {
                had_index = true;
                match search_index.search(&trimmed_query, 20) {
                    Ok(results) => {
                        for r in results {
                            all_results.push(SearchResult {
                                folder: folder.clone(),
                                ..r
                            });
                        }
                    }
                    Err(e) => {
                        eprintln!("Tantivy search error for folder {}: {}", folder, e);
                    }
                }
            }
        }
    }

    if !had_index || all_results.is_empty() {
        // Fallback to substring search across all folders
        return fallback_search(&trimmed_query, &folders, &state).await;
    }

    // Sort by score descending, limit to 20
    all_results.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    all_results.truncate(20);

    Ok(all_results)
}

// Fallback search across all folders
async fn fallback_search(query: &str, folders: &[String], state: &State<'_, AppState>) -> Result<Vec<SearchResult>, String> {
    let query_lower = query.to_lowercase();
    let mut results: Vec<SearchResult> = Vec::new();

    for folder in folders {
        // Collect cache data for this folder
        let cache_data: Vec<(String, String, String, i64)> = {
            let caches = state.folder_caches.read().expect("folder_caches read lock");
            caches
                .get(folder)
                .map(|cache| {
                    cache
                        .values()
                        .map(|note| (note.id.clone(), note.title.clone(), note.preview.clone(), note.modified))
                        .collect()
                })
                .unwrap_or_default()
        };

        let folder_path = PathBuf::from(folder);

        for (id, title, preview, modified) in cache_data {
            let title_lower = title.to_lowercase();

            let mut score = 0.0f32;
            if title_lower.contains(&query_lower) {
                score += 50.0;
            }

            let file_path = match abs_path_from_id(&folder_path, &id) {
                Ok(p) => p,
                Err(_) => continue,
            };
            if let Ok(content) = tokio::fs::read_to_string(&file_path).await {
                let content_lower = content.to_lowercase();
                if content_lower.contains(&query_lower) {
                    if score == 0.0 {
                        score += 10.0;
                    } else {
                        score += 5.0;
                    }
                }
            }

            if score > 0.0 {
                results.push(SearchResult {
                    folder: folder.clone(),
                    id,
                    title,
                    preview,
                    modified,
                    score,
                });
            }
        }
    }

    results.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    results.truncate(20);

    Ok(results)
}

// File watcher event payload
#[derive(Clone, Serialize)]
struct FileChangeEvent {
    folder: String,
    kind: String,
    path: String,
    changed_ids: Vec<String>,
}

fn setup_file_watcher(
    app: AppHandle,
    notes_folder: &str,
    debounce_map: Arc<Mutex<HashMap<PathBuf, Instant>>>,
) -> Result<FileWatcherState, String> {
    let folder_path = PathBuf::from(notes_folder);
    let notes_root = folder_path.clone();
    let folder_key = notes_folder.to_string();
    let app_handle = app.clone();

    let watcher = RecommendedWatcher::new(
        move |res: Result<notify::Event, notify::Error>| {
            if let Ok(event) = res {
                for path in event.paths.iter() {
                    let note_id = match id_from_abs_path(&notes_root, path) {
                        Some(id) => id,
                        None => continue,
                    };

                    // Debounce with cleanup
                    {
                        let mut map = debounce_map.lock().expect("debounce map mutex");
                        let now = Instant::now();

                        if map.len() > 100 {
                            map.retain(|_, last| now.duration_since(*last) < Duration::from_secs(5));
                        }

                        if let Some(last) = map.get(path) {
                            if now.duration_since(*last) < Duration::from_millis(500) {
                                continue;
                            }
                        }
                        map.insert(path.clone(), now);
                    }

                    let kind = match event.kind {
                        notify::EventKind::Create(_) => "created",
                        notify::EventKind::Modify(_) => "modified",
                        notify::EventKind::Remove(_) => "deleted",
                        notify::EventKind::Any => "modified",
                        _ => continue,
                    };

                    // Update search index for this folder
                    if let Some(state) = app_handle.try_state::<AppState>() {
                        let indexes = state.folder_indexes.lock().expect("folder_indexes mutex");
                        if let Some(search_index) = indexes.get(&folder_key) {
                            match kind {
                                "created" | "modified" => {
                                    match std::fs::read_to_string(path) {
                                        Ok(content) => {
                                            let title = extract_title(&content);
                                            let modified = std::fs::metadata(path)
                                                .ok()
                                                .and_then(|m| m.modified().ok())
                                                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                                                .map(|d| d.as_secs() as i64)
                                                .unwrap_or(0);
                                            let _ = search_index.index_note(&note_id, &title, &content, modified);
                                        }
                                        Err(_) => {
                                            if !path.exists() {
                                                let _ = search_index.delete_note(&note_id);
                                            }
                                        }
                                    }
                                }
                                "deleted" => {
                                    let _ = search_index.delete_note(&note_id);
                                }
                                _ => {}
                            }
                        }
                    }

                    let effective_kind = if kind == "modified" && !path.exists() {
                        "deleted"
                    } else {
                        kind
                    };

                    let _ = app_handle.emit(
                        "file-change",
                        FileChangeEvent {
                            folder: folder_key.clone(),
                            kind: effective_kind.to_string(),
                            path: path.to_string_lossy().into_owned(),
                            changed_ids: vec![note_id.clone()],
                        },
                    );
                }
            }
        },
        Config::default(),
    )
    .map_err(|e| e.to_string())?;

    let mut watcher = watcher;

    watcher
        .watch(&folder_path, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    Ok(FileWatcherState { watcher })
}

#[tauri::command]
fn start_file_watcher(app: AppHandle, state: State<AppState>) -> Result<(), String> {
    let folders: Vec<String> = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config.notes_folders.clone()
    };

    // Clean up debounce map before starting
    cleanup_debounce_map(&state.debounce_map);

    let mut watchers = state.folder_watchers.lock().expect("folder_watchers mutex");
    watchers.clear();

    for folder in &folders {
        match setup_file_watcher(app.clone(), folder, Arc::clone(&state.debounce_map)) {
            Ok(watcher_state) => {
                watchers.insert(folder.clone(), watcher_state);
            }
            Err(e) => {
                eprintln!("Failed to set up file watcher for {}: {}", folder, e);
            }
        }
    }

    Ok(())
}

#[tauri::command]
fn copy_to_clipboard(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard().write_text(text).map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_clipboard_image(
    folder: String,
    base64_data: String,
) -> Result<String, String> {
    // Guard against empty clipboard payload
    if base64_data.trim().is_empty() {
        return Err("Clipboard data is empty".to_string());
    }

    // Decode base64
    let image_data = base64::engine::general_purpose::STANDARD
        .decode(&base64_data)
        .map_err(|e| format!("Failed to decode base64: {}", e))?;

    // Guard against zero-byte files
    if image_data.is_empty() {
        return Err("Decoded image data is empty".to_string());
    }

    // Create assets folder path
    let assets_dir = PathBuf::from(&folder).join("assets");
    fs::create_dir_all(&assets_dir)
        .await
        .map_err(|e| e.to_string())?;

    // Generate unique filename with timestamp
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let mut target_name = format!("screenshot-{}.png", timestamp);
    let mut counter = 1;
    let mut target_path = assets_dir.join(&target_name);

    while target_path.exists() {
        target_name = format!("screenshot-{}-{}.png", timestamp, counter);
        target_path = assets_dir.join(&target_name);
        counter += 1;
    }

    // Write the file
    fs::write(&target_path, &image_data)
        .await
        .map_err(|e| format!("Failed to write image: {}", e))?;

    // Return relative path
    Ok(format!("assets/{}", target_name))
}

#[tauri::command]
async fn copy_image_to_assets(
    folder: String,
    source_path: String,
) -> Result<String, String> {
    let source = PathBuf::from(&source_path);
    if !source.exists() {
        return Err("Source image file does not exist".to_string());
    }

    // Get file extension
    let extension = source
        .extension()
        .and_then(|e| e.to_str())
        .ok_or("Invalid file extension")?;

    // Get original filename (without extension)
    let original_name = source
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("image");

    // Sanitize the filename
    let sanitized_name = sanitize_filename(original_name);

    // Create assets folder path
    let assets_dir = PathBuf::from(&folder).join("assets");
    fs::create_dir_all(&assets_dir)
        .await
        .map_err(|e| e.to_string())?;

    // Generate unique filename
    let mut target_name = format!("{}.{}", sanitized_name, extension);
    let mut counter = 1;
    let mut target_path = assets_dir.join(&target_name);

    while target_path.exists() {
        target_name = format!("{}-{}.{}", sanitized_name, counter, extension);
        target_path = assets_dir.join(&target_name);
        counter += 1;
    }

    // Copy the file
    fs::copy(&source, &target_path)
        .await
        .map_err(|e| format!("Failed to copy image: {}", e))?;

    // Return both relative path and filename for frontend to construct the URL
    Ok(format!("assets/{}", target_name))
}

#[tauri::command]
fn rebuild_search_index(app: AppHandle, state: State<AppState>) -> Result<(), String> {
    let folders: Vec<String> = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config.notes_folders.clone()
    };

    let mut indexes = state.folder_indexes.lock().expect("folder_indexes mutex");

    for folder in &folders {
        let index_path = get_search_index_path_for_folder(&app, folder).map_err(|e| e.to_string())?;
        let search_index = SearchIndex::new(&index_path).map_err(|e| e.to_string())?;
        search_index
            .rebuild_index(&PathBuf::from(folder))
            .map_err(|e| e.to_string())?;
        indexes.insert(folder.clone(), search_index);
    }

    Ok(())
}

// Reflect data commands - read/write JSON files in .reflect/ directory

#[tauri::command]
async fn read_reflect_file(folder: String, filename: String) -> Result<String, String> {
    let reflect_dir = PathBuf::from(&folder).join(".reflect");
    let file_path = reflect_dir.join(&filename);

    // Validate filename (no path traversal)
    if filename.contains('/') || filename.contains('\\') || filename.contains("..") {
        return Err("Invalid filename".to_string());
    }

    if !file_path.exists() {
        return Ok(String::new());
    }

    fs::read_to_string(&file_path)
        .await
        .map_err(|e| format!("Failed to read reflect file: {}", e))
}

#[tauri::command]
async fn write_reflect_file(folder: String, filename: String, content: String) -> Result<(), String> {
    // Validate filename (no path traversal)
    if filename.contains('/') || filename.contains('\\') || filename.contains("..") {
        return Err("Invalid filename".to_string());
    }

    let reflect_dir = PathBuf::from(&folder).join(".reflect");
    fs::create_dir_all(&reflect_dir)
        .await
        .map_err(|e| format!("Failed to create .reflect directory: {}", e))?;

    let file_path = reflect_dir.join(&filename);
    fs::write(&file_path, &content)
        .await
        .map_err(|e| format!("Failed to write reflect file: {}", e))
}

// UI helper commands - wrap Tauri plugins for consistent invoke-based API

#[tauri::command]
async fn open_folder_dialog(
    app: AppHandle,
    default_path: Option<String>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    // Run blocking dialog on a separate thread to avoid blocking the async runtime
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app.dialog().file().set_can_create_directories(true);

        if let Some(path) = default_path {
            builder = builder.set_directory(path);
        }

        builder.blocking_pick_folder()
    })
    .await
    .map_err(|e| format!("Dialog task failed: {}", e))?;

    Ok(result.map(|p| p.to_string()))
}

#[tauri::command]
async fn reveal_in_file_manager(path: String) -> Result<(), String> {
    let path_buf = PathBuf::from(&path);
    if !path_buf.exists() {
        return Err("Path does not exist".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "windows")]
    {
        // Windows explorer /select requires backslashes
        let windows_path = path.replace("/", "\\");
        std::process::Command::new("explorer")
            .args(["/select,", &windows_path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "linux")]
    {
        // Linux: open containing directory (most file managers don't support selecting)
        let parent = path_buf
            .parent()
            .ok_or_else(|| "Cannot determine parent directory".to_string())?;
        let parent_str = parent
            .to_str()
            .ok_or_else(|| "Path contains invalid UTF-8".to_string())?;
        std::process::Command::new("xdg-open")
            .arg(parent_str)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        return Err("Unsupported platform".to_string());
    }

    Ok(())
}

#[tauri::command]
async fn open_url_safe(url: String) -> Result<(), String> {
    // Validate URL scheme - only allow http, https, mailto
    let parsed = url::Url::parse(&url).map_err(|e| format!("Invalid URL: {}", e))?;

    match parsed.scheme() {
        "http" | "https" | "mailto" => {}
        scheme => {
            return Err(format!(
                "URL scheme '{}' is not allowed. Only http, https, and mailto are permitted.",
                scheme
            ))
        }
    }

    // Use system opener
    open::that(&url).map_err(|e| format!("Failed to open URL: {}", e))
}

// Git commands - run blocking git operations off the main thread

#[tauri::command]
async fn git_is_available() -> bool {
    tauri::async_runtime::spawn_blocking(git::is_available)
        .await
        .unwrap_or(false)
}

#[tauri::command]
async fn git_get_status(folder: String) -> Result<git::GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git::get_status(&PathBuf::from(folder))
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn git_init_repo(folder: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        git::git_init(&PathBuf::from(folder))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_commit(folder: String, message: String) -> Result<git::GitResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git::commit_all(&PathBuf::from(folder), &message)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn git_push(folder: String) -> Result<git::GitResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git::push(&PathBuf::from(folder))
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn git_add_remote(folder: String, url: String) -> Result<git::GitResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git::add_remote(&PathBuf::from(folder), &url)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn git_push_with_upstream(folder: String) -> Result<git::GitResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let status = git::get_status(&PathBuf::from(&folder));
        match status.current_branch {
            Some(branch) => git::push_with_upstream(&PathBuf::from(&folder), &branch),
            None => git::GitResult {
                success: false,
                message: None,
                error: Some("No current branch found".to_string()),
            },
        }
    })
    .await
    .map_err(|e| e.to_string())
}

// Check if Claude CLI is installed
fn get_expanded_path() -> String {
    let system_path = std::env::var("PATH").unwrap_or_default();
    let home = std::env::var("HOME").unwrap_or_else(|_| String::new());

    if home.is_empty() {
        return system_path;
    }

    // Common locations for node-installed CLIs (nvm, volta, fnm, homebrew, global npm)
    let candidate_dirs = vec![
        format!("{home}/.nvm/versions/node"),
        format!("{home}/.fnm/node-versions"),
    ];
    let static_dirs = vec![
        format!("{home}/.volta/bin"),
        format!("{home}/.local/bin"),
        "/usr/local/bin".to_string(),
        "/opt/homebrew/bin".to_string(),
    ];

    let mut expanded = Vec::new();

    // For nvm/fnm, scan for node version dirs containing a bin/ folder
    for base in &candidate_dirs {
        if let Ok(entries) = std::fs::read_dir(base) {
            for entry in entries.flatten() {
                let bin_path = entry.path().join("bin");
                if bin_path.exists() {
                    expanded.push(bin_path.to_string_lossy().to_string());
                }
            }
        }
    }

    for dir in static_dirs {
        expanded.push(dir);
    }

    expanded.push(system_path);
    expanded.join(":")
}

#[tauri::command]
async fn ai_check_claude_cli() -> Result<bool, String> {
    use std::process::Command;

    let path = get_expanded_path();
    let which_cmd = if cfg!(target_os = "windows") {
        "where"
    } else {
        "which"
    };

    let check_output = Command::new(which_cmd)
        .arg("claude")
        .env("PATH", &path)
        .output()
        .map_err(|e| format!("Failed to check for claude CLI: {}", e))?;

    Ok(check_output.status.success())
}

// AI execute command
#[tauri::command]
async fn ai_execute_claude(
    file_path: String,
    prompt: String,
) -> Result<AiExecutionResult, String> {
    use std::process::{Child, Command, Stdio};
    use std::io::Write;

    // Check if claude CLI exists
    let path = get_expanded_path();
    let which_cmd = if cfg!(target_os = "windows") {
        "where"
    } else {
        "which"
    };

    let check_output = Command::new(which_cmd)
        .arg("claude")
        .env("PATH", &path)
        .output()
        .map_err(|e| format!("Failed to check for claude CLI: {}", e))?;

    if !check_output.status.success() {
        return Ok(AiExecutionResult {
            success: false,
            output: String::new(),
            error: Some(
                "Claude CLI not found. Please install it from https://claude.ai/code".to_string(),
            ),
        });
    }

    // Execute: echo "prompt" | claude <file> --permission-mode bypassPermissions --print
    let timeout_duration = std::time::Duration::from_secs(300); // 5 minute timeout
    let shared_child: Arc<Mutex<Option<Child>>> = Arc::new(Mutex::new(None));
    let child_for_task = Arc::clone(&shared_child);
    let mut task = tauri::async_runtime::spawn_blocking(move || {
        let child = Command::new("claude")
            .env("PATH", &path)
            .arg(&file_path)
            .arg("--permission-mode")
            .arg("bypassPermissions")
            .arg("--print")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn();

        match child {
            Ok(process) => {
                if let Ok(mut child_guard) = child_for_task.lock() {
                    *child_guard = Some(process);
                } else {
                    return AiExecutionResult {
                        success: false,
                        output: String::new(),
                        error: Some("Failed to lock claude child process handle".to_string()),
                    };
                }

                // Work with the process by taking it from the shared handle.
                let mut process = match child_for_task.lock() {
                    Ok(mut child_guard) => match child_guard.take() {
                        Some(process) => process,
                        None => {
                            return AiExecutionResult {
                                success: false,
                                output: String::new(),
                                error: Some("Claude process handle was unexpectedly missing".to_string()),
                            };
                        }
                    },
                    Err(_) => {
                        return AiExecutionResult {
                            success: false,
                            output: String::new(),
                            error: Some("Failed to lock claude child process handle".to_string()),
                        };
                    }
                };

                // Write prompt to stdin, surfacing errors
                if let Some(mut stdin) = process.stdin.take() {
                    if let Err(e) = stdin.write_all(prompt.as_bytes()) {
                        let _ = process.kill();
                        let _ = process.wait();
                        return AiExecutionResult {
                            success: false,
                            output: String::new(),
                            error: Some(format!("Failed to write prompt to claude stdin: {}", e)),
                        };
                    }
                } else {
                    let _ = process.kill();
                    let _ = process.wait();
                    return AiExecutionResult {
                        success: false,
                        output: String::new(),
                        error: Some("Failed to open stdin for claude process".to_string()),
                    };
                }

                // Wait for completion and get output
                match process.wait_with_output() {
                    Ok(output) => {
                        let stdout = String::from_utf8_lossy(&output.stdout).to_string();
                        let stderr = String::from_utf8_lossy(&output.stderr).to_string();

                        if output.status.success() {
                            AiExecutionResult {
                                success: true,
                                output: stdout,
                                error: None,
                            }
                        } else {
                            AiExecutionResult {
                                success: false,
                                output: stdout,
                                error: Some(stderr),
                            }
                        }
                    }
                    Err(e) => {
                        AiExecutionResult {
                            success: false,
                            output: String::new(),
                            error: Some(format!("Failed to wait for claude: {}", e)),
                        }
                    }
                }
            }
            Err(e) => {
                AiExecutionResult {
                    success: false,
                    output: String::new(),
                    error: Some(format!("Failed to execute claude: {}", e)),
                }
            }
        }
    });

    let result = match tokio::time::timeout(timeout_duration, &mut task).await {
        Ok(join_result) => {
            join_result.map_err(|e| format!("Failed to join Claude blocking task: {}", e))?
        }
        Err(_) => {
            if let Ok(mut child_guard) = shared_child.lock() {
                if let Some(mut process) = child_guard.take() {
                    let _ = process.kill();
                    let _ = process.wait();
                }
            }

            match tokio::time::timeout(std::time::Duration::from_secs(5), task).await {
                Ok(join_result) => {
                    if let Err(e) = join_result {
                        return Err(format!(
                            "Failed to join Claude blocking task after timeout: {}",
                            e
                        ));
                    }
                }
                Err(_) => {
                    return Err(
                        "Claude CLI timed out and failed to exit after kill signal".to_string()
                    );
                }
            }

            AiExecutionResult {
                success: false,
                output: String::new(),
                error: Some("Claude CLI timed out after 5 minutes".to_string()),
            }
        }
    };

    Ok(result)
}

// LLM proxy commands — route HTTP calls through Rust to avoid Tauri v2 webview restrictions

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,   // "system" | "user" | "assistant"
    pub content: String,
}

#[tauri::command]
async fn llm_chat(
    provider: String,
    model: String,
    endpoint: Option<String>,
    api_key: Option<String>,
    messages: Vec<ChatMessage>,
) -> Result<String, String> {
    let client = reqwest::Client::new();
    let timeout = std::time::Duration::from_secs(60);

    match provider.as_str() {
        "ollama" => {
            let base = endpoint.unwrap_or_else(|| "http://localhost:11434".to_string());
            let url = format!("{}/api/chat", base.trim_end_matches('/'));

            let body = serde_json::json!({
                "model": model,
                "messages": messages,
                "stream": false,
            });

            let resp = tokio::time::timeout(timeout, client.post(&url).json(&body).send())
                .await
                .map_err(|_| "Ollama request timed out".to_string())?
                .map_err(|e| format!("Ollama is not running: {}", e))?;

            if !resp.status().is_success() {
                return Err(format!("Ollama returned status {}", resp.status()));
            }

            let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
            data["message"]["content"]
                .as_str()
                .map(|s| s.to_string())
                .ok_or_else(|| "Unexpected Ollama response format".to_string())
        }
        "openrouter" => {
            let key = api_key.ok_or("API key is required for OpenRouter")?;
            let url = "https://openrouter.ai/api/v1/chat/completions";

            let body = serde_json::json!({
                "model": model,
                "messages": messages,
                "stream": false,
            });

            let resp = tokio::time::timeout(
                timeout,
                client
                    .post(url)
                    .header("Content-Type", "application/json")
                    .header("Authorization", format!("Bearer {}", key))
                    .header("HTTP-Referer", "https://scratch.app")
                    .json(&body)
                    .send(),
            )
            .await
            .map_err(|_| "OpenRouter request timed out".to_string())?
            .map_err(|e| format!("Failed to connect to OpenRouter: {}", e))?;

            let status = resp.status();
            if status == reqwest::StatusCode::UNAUTHORIZED {
                return Err("auth:Invalid API key".to_string());
            }
            if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
                return Err("rate_limit:Rate limit exceeded".to_string());
            }
            if !status.is_success() {
                return Err(format!("OpenRouter returned status {}", status));
            }

            let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
            data["choices"][0]["message"]["content"]
                .as_str()
                .map(|s| s.to_string())
                .ok_or_else(|| "Unexpected OpenRouter response format".to_string())
        }
        _ => Err(format!("Unknown LLM provider: {}", provider)),
    }
}

#[tauri::command]
async fn llm_is_available(
    provider: String,
    endpoint: Option<String>,
    api_key: Option<String>,
) -> Result<bool, String> {
    let client = reqwest::Client::new();
    let timeout = std::time::Duration::from_secs(10);

    match provider.as_str() {
        "ollama" => {
            let base = endpoint.unwrap_or_else(|| "http://localhost:11434".to_string());
            let url = format!("{}/api/tags", base.trim_end_matches('/'));

            let result = tokio::time::timeout(timeout, client.get(&url).send()).await;
            match result {
                Ok(Ok(resp)) => Ok(resp.status().is_success()),
                _ => Ok(false),
            }
        }
        "openrouter" => {
            let key = match api_key {
                Some(k) if !k.is_empty() => k,
                _ => return Ok(false),
            };
            let url = "https://openrouter.ai/api/v1/models";

            let result = tokio::time::timeout(
                timeout,
                client
                    .get(url)
                    .header("Authorization", format!("Bearer {}", key))
                    .send(),
            )
            .await;

            match result {
                Ok(Ok(resp)) => Ok(resp.status().is_success()),
                _ => Ok(false),
            }
        }
        _ => Err(format!("Unknown LLM provider: {}", provider)),
    }
}

// Export commands

#[tauri::command]
async fn export_check_pandoc() -> bool {
    let path = get_expanded_path();
    tauri::async_runtime::spawn_blocking(move || export::is_pandoc_available(&path))
        .await
        .unwrap_or(false)
}

#[tauri::command]
async fn export_pdf(app: AppHandle, note_path: String) -> Result<export::ExportResult, String> {
    use tauri_plugin_dialog::DialogExt;

    let source = PathBuf::from(&note_path);
    if !source.exists() {
        return Ok(export::ExportResult {
            success: false,
            output_path: None,
            error: Some("Note file not found".to_string()),
        });
    }

    // Derive default filename from note filename
    let default_name = source
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
        + ".pdf";

    // Show save dialog
    let result = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter("PDF", &["pdf"])
            .blocking_save_file()
    })
    .await
    .map_err(|e| format!("Dialog task failed: {}", e))?;

    let output = match result {
        Some(p) => PathBuf::from(p.to_string()),
        None => {
            return Ok(export::ExportResult {
                success: false,
                output_path: None,
                error: None, // User cancelled - not an error
            })
        }
    };

    let path = get_expanded_path();
    let source_clone = source.clone();
    let output_clone = output.clone();
    tauri::async_runtime::spawn_blocking(move || {
        export::export_pdf(&source_clone, &output_clone, &path)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn export_list_templates(state: State<AppState>) -> Vec<export::LetterTemplate> {
    let app_config = state.app_config.read().expect("app_config read lock");
    match &app_config.letter_maker_path {
        Some(p) => export::list_templates(&PathBuf::from(p)),
        None => vec![],
    }
}

#[tauri::command]
async fn export_render_letter(
    app: AppHandle,
    note_path: String,
    template_id: String,
    state: State<'_, AppState>,
) -> Result<export::ExportResult, String> {
    use tauri_plugin_dialog::DialogExt;

    let source = PathBuf::from(&note_path);
    if !source.exists() {
        return Ok(export::ExportResult {
            success: false,
            output_path: None,
            error: Some("Note file not found".to_string()),
        });
    }

    let letter_maker_path = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config.letter_maker_path.clone()
    };

    let letter_maker_path = match letter_maker_path {
        Some(p) => PathBuf::from(p),
        None => {
            return Ok(export::ExportResult {
                success: false,
                output_path: None,
                error: Some("Letter Maker path not configured. Set it in Settings > General.".to_string()),
            })
        }
    };

    // Derive default filename
    let default_name = source
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
        + ".pdf";

    // Show save dialog
    let result = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter("PDF", &["pdf"])
            .blocking_save_file()
    })
    .await
    .map_err(|e| format!("Dialog task failed: {}", e))?;

    let output = match result {
        Some(p) => PathBuf::from(p.to_string()),
        None => {
            return Ok(export::ExportResult {
                success: false,
                output_path: None,
                error: None,
            })
        }
    };

    let path = get_expanded_path();
    tauri::async_runtime::spawn_blocking(move || {
        export::render_letter(&source, &output, &template_id, &letter_maker_path, &path)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_letter_maker_path(state: State<AppState>) -> Option<String> {
    state
        .app_config
        .read()
        .expect("app_config read lock")
        .letter_maker_path
        .clone()
}

#[tauri::command]
fn set_letter_maker_path(
    app: AppHandle,
    path: Option<String>,
    state: State<AppState>,
) -> Result<(), String> {
    // Validate path if provided
    if let Some(ref p) = path {
        let dir = PathBuf::from(p);
        if !dir.join("render-letter").exists() {
            return Err("render-letter script not found in the selected directory".to_string());
        }
    }

    {
        let mut app_config = state.app_config.write().expect("app_config write lock");
        app_config.letter_maker_path = path;
    }

    let app_config = state.app_config.read().expect("app_config read lock");
    save_app_config(&app, &app_config).map_err(|e| e.to_string())?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            // Load app config on startup
            let mut app_config = load_app_config(app.handle());

            // Migration: if legacy notes_folder is set and notes_folders is empty, migrate
            if app_config.notes_folders.is_empty() {
                if let Some(ref legacy_folder) = app_config.notes_folder {
                    app_config.notes_folders.push(legacy_folder.clone());
                    app_config.notes_folder = None;
                    let _ = save_app_config(app.handle(), &app_config);
                }
            } else {
                // Clear legacy field if notes_folders is populated
                if app_config.notes_folder.is_some() {
                    app_config.notes_folder = None;
                    let _ = save_app_config(app.handle(), &app_config);
                }
            }

            // Normalize folder paths
            let mut normalized_folders = Vec::new();
            let mut changed = false;
            for folder in &app_config.notes_folders {
                match normalize_notes_folder_path(folder) {
                    Ok(normalized) => {
                        let normalized_str = normalized.to_string_lossy().into_owned();
                        if normalized_str != *folder {
                            changed = true;
                        }
                        if !normalized.is_dir() {
                            eprintln!("Notes folder not found (may be temporarily unavailable): {:?}", normalized);
                        }
                        normalized_folders.push(normalized_str);
                    }
                    Err(_) => {
                        changed = true;
                        // Skip invalid paths
                    }
                }
            }
            if changed {
                app_config.notes_folders = normalized_folders.clone();
                let _ = save_app_config(app.handle(), &app_config);
            }

            // Initialize per-folder settings and search indexes
            let mut folder_settings = HashMap::new();
            let mut folder_indexes = HashMap::new();

            for folder in &app_config.notes_folders {
                // Load settings
                folder_settings.insert(folder.clone(), load_settings(folder));

                // Initialize search index
                if let Ok(index_path) = get_search_index_path_for_folder(app.handle(), folder) {
                    if let Ok(search_index) = SearchIndex::new(&index_path) {
                        let _ = search_index.rebuild_index(&PathBuf::from(folder));
                        folder_indexes.insert(folder.clone(), search_index);
                    }
                }
            }

            let state = AppState {
                app_config: RwLock::new(app_config),
                folder_settings: RwLock::new(folder_settings),
                folder_caches: RwLock::new(HashMap::new()),
                folder_watchers: Mutex::new(HashMap::new()),
                folder_indexes: Mutex::new(folder_indexes),
                debounce_map: Arc::new(Mutex::new(HashMap::new())),
            };
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_notes_folder,
            get_notes_folders,
            set_notes_folder,
            add_notes_folder,
            remove_notes_folder,
            list_notes,
            read_note,
            save_note,
            delete_note,
            create_note,
            get_settings,
            update_settings,
            search_notes,
            start_file_watcher,
            rebuild_search_index,
            copy_to_clipboard,
            copy_image_to_assets,
            save_clipboard_image,
            open_folder_dialog,
            reveal_in_file_manager,
            open_url_safe,
            git_is_available,
            git_get_status,
            git_init_repo,
            git_commit,
            git_push,
            git_add_remote,
            git_push_with_upstream,
            ai_check_claude_cli,
            ai_execute_claude,
            read_reflect_file,
            write_reflect_file,
            llm_chat,
            llm_is_available,
            export_check_pandoc,
            export_pdf,
            export_list_templates,
            export_render_letter,
            get_letter_maker_path,
            set_letter_maker_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
