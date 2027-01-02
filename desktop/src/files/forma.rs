//! The `.forma` folder beside a document: its history, one file for each computer that edits it so
//! two never write the same one, and what this computer last saved, which Git leaves out.

use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Runtime};

use super::grants::{from_editor, granted};

const FOLDER: &str = ".forma";

#[derive(Serialize, Default)]
pub struct Sidecar {
    history: Vec<String>,
    cache: Option<String>,
}

/// Whether `name` is safe as a file name of its own: the ids the app makes are.
fn plain(name: &str) -> Result<&str, String> {
    let ok = !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    ok.then_some(name)
        .ok_or_else(|| format!("not a valid name: {name}"))
}

/// The folder beside `document`, refusing links, which could lead anywhere.
fn folder(document: &Path, parts: &[&str]) -> Result<PathBuf, String> {
    let mut at = document
        .parent()
        .ok_or("the document has no folder")?
        .to_path_buf();
    for part in std::iter::once(&FOLDER).chain(parts) {
        at.push(part);
        let link = std::fs::symlink_metadata(&at).is_ok_and(|meta| meta.file_type().is_symlink());
        if link {
            return Err(format!("{} is a link", at.display()));
        }
    }
    Ok(at)
}

fn read(document: &Path, id: &str) -> Result<Sidecar, String> {
    let mut found = Sidecar::default();
    let history = folder(document, &["history", plain(id)?])?;
    if let Ok(entries) = std::fs::read_dir(history) {
        for entry in entries.flatten() {
            let regular = entry.file_type().is_ok_and(|kind| kind.is_file());
            if regular && entry.path().extension().is_some_and(|ext| ext == "jsonl") {
                let text = std::fs::read_to_string(entry.path()).map_err(|e| e.to_string())?;
                found.history.push(text);
            }
        }
    }
    let cache = folder(document, &["cache", &format!("{id}.json")])?;
    found.cache = std::fs::read_to_string(cache).ok();
    Ok(found)
}

fn write(
    document: &Path,
    id: &str,
    device: &str,
    history: &str,
    cache: &str,
) -> Result<(), String> {
    let fail = |e: std::io::Error| e.to_string();
    if !history.is_empty() {
        let dir = folder(document, &["history", plain(id)?])?;
        std::fs::create_dir_all(&dir).map_err(fail)?;
        let file = folder(
            document,
            &["history", id, &format!("{}.jsonl", plain(device)?)],
        )?;
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(file)
            .and_then(|mut out| out.write_all(history.as_bytes()))
            .map_err(fail)?;
    }
    let dir = folder(document, &["cache"])?;
    std::fs::create_dir_all(&dir).map_err(fail)?;
    let ignore = folder(document, &[".gitignore"])?;
    if !ignore.exists() {
        std::fs::write(ignore, "cache/\n").map_err(fail)?;
    }
    let file = folder(document, &["cache", &format!("{}.json", plain(id)?)])?;
    let partial = folder(document, &["cache", &format!("{id}.partial")])?;
    std::fs::write(&partial, cache).map_err(fail)?;
    std::fs::rename(partial, file).map_err(fail)
}

/// What this computer last saved of a document, for a merge of its file.
pub(crate) fn read_cache(document: &Path, id: &str) -> Option<String> {
    let file = folder(document, &["cache", &format!("{}.json", plain(id).ok()?)]).ok()?;
    std::fs::read_to_string(file).ok()
}

pub(crate) fn write_cache(document: &Path, id: &str, cache: &str) -> Result<(), String> {
    write(document, id, "", "", cache)
}

/// A document's history and what this computer last saved of it.
#[tauri::command]
pub async fn read_forma_sidecar<R: Runtime>(
    app: AppHandle<R>,
    webview: tauri::Webview<R>,
    document: PathBuf,
    id: String,
) -> Result<Sidecar, String> {
    from_editor(webview.label())?;
    granted(&app, &document)?;
    tauri::async_runtime::spawn_blocking(move || read(&document, &id))
        .await
        .map_err(|e| e.to_string())?
}

/// Adds to the history this computer keeps, and replaces what it last saved.
#[tauri::command]
pub async fn write_forma_sidecar<R: Runtime>(
    app: AppHandle<R>,
    webview: tauri::Webview<R>,
    document: PathBuf,
    id: String,
    device: String,
    history: String,
    cache: String,
) -> Result<(), String> {
    from_editor(webview.label())?;
    granted(&app, &document)?;
    tauri::async_runtime::spawn_blocking(move || write(&document, &id, &device, &history, &cache))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_history_beside_the_document_and_nowhere_else() {
        let dir = std::env::temp_dir().join(format!("forma-sidecar-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let document = dir.join("poster.forma");
        write(&document, "abc", "here", "one\n", "{}").unwrap();
        write(&document, "abc", "here", "two\n", "{\"a\":1}").unwrap();
        write(&document, "abc", "there", "three\n", "{\"a\":2}").unwrap();
        let mut found = read(&document, "abc").unwrap();
        found.history.sort();
        assert_eq!(found.history, ["one\ntwo\n", "three\n"]);
        assert_eq!(found.cache.as_deref(), Some("{\"a\":2}"));
        assert!(write(&document, "../up", "here", "x", "{}").is_err());
        assert!(read(&document, "a/b").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
