//! The `.forma` folder beside a document: its history, one file for each computer that edits it so
//! two never write the same one, and what this computer last saved, which Git leaves out.

use serde::Serialize;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Runtime};

use super::grants::{from_editor, granted_file};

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

fn read_regular_text(path: &Path) -> Result<Option<String>, String> {
    match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => Err(format!("{} is a link", path.display())),
        Ok(meta) if !meta.file_type().is_file() => Ok(None),
        Ok(_) => std::fs::read_to_string(path)
            .map(Some)
            .map_err(|e| e.to_string()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn read(document: &Path, id: &str) -> Result<Sidecar, String> {
    let id = plain(id)?;
    let mut found = Sidecar::default();
    let history = folder(document, &["history", id])?;
    match std::fs::read_dir(history) {
        Ok(entries) => {
            for entry in entries {
                let entry = entry.map_err(|e| e.to_string())?;
                let regular = entry.file_type().is_ok_and(|kind| kind.is_file());
                if regular && entry.path().extension().is_some_and(|ext| ext == "jsonl") {
                    let text = std::fs::read_to_string(entry.path()).map_err(|e| e.to_string())?;
                    found.history.push(text);
                }
            }
        }
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    let cache = folder(document, &["cache", &format!("{id}.json")])?;
    found.cache = read_regular_text(&cache)?;
    Ok(found)
}

fn append_history(document: &Path, id: &str, device: &str, history: &str) -> Result<(), String> {
    if history.is_empty() {
        return Ok(());
    }
    let fail = |e: std::io::Error| e.to_string();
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
        .map_err(fail)
}

fn write_cache_file(document: &Path, id: &str, cache: &str) -> Result<(), String> {
    let fail = |e: std::io::Error| e.to_string();
    let id = plain(id)?;
    let dir = folder(document, &["cache"])?;
    std::fs::create_dir_all(&dir).map_err(fail)?;
    let ignore = folder(document, &[".gitignore"])?;
    if !ignore.exists() {
        std::fs::write(ignore, "cache/\n").map_err(fail)?;
    }
    let mut nonce = [0u8; 4];
    getrandom::fill(&mut nonce).map_err(|e| e.to_string())?;
    let file = folder(document, &["cache", &format!("{id}.json")])?;
    let partial = folder(
        document,
        &["cache", &format!("{id}.{}.partial", hex::encode(nonce))],
    )?;
    std::fs::write(&partial, cache).map_err(fail)?;
    if let Err(error) = std::fs::rename(&partial, file) {
        let _ = std::fs::remove_file(&partial);
        return Err(error.to_string());
    }
    Ok(())
}

fn write(
    document: &Path,
    id: &str,
    device: &str,
    history: &str,
    cache: &str,
) -> Result<(), String> {
    append_history(document, id, device, history)?;
    write_cache_file(document, id, cache)
}

/// What this computer last saved of a document, for a merge of its file.
pub(crate) fn read_cache(document: &Path, id: &str) -> Option<String> {
    let file = folder(document, &["cache", &format!("{}.json", plain(id).ok()?)]).ok()?;
    read_regular_text(&file).ok().flatten()
}

pub(crate) fn write_cache(document: &Path, id: &str, cache: &str) -> Result<(), String> {
    write_cache_file(document, id, cache)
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
    granted_file(&app, &document)?;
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
    granted_file(&app, &document)?;
    tauri::async_runtime::spawn_blocking(move || write(&document, &id, &device, &history, &cache))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_history_beside_the_document_and_nowhere_else() {
        let dir = tempfile::tempdir().unwrap();
        let document = dir.path().join("poster.forma");
        write(&document, "abc", "here", "one\n", "{}").unwrap();
        write(&document, "abc", "here", "two\n", "{\"a\":1}").unwrap();
        write(&document, "abc", "there", "three\n", "{\"a\":2}").unwrap();
        let mut found = read(&document, "abc").unwrap();
        found.history.sort();
        assert_eq!(found.history, ["one\ntwo\n", "three\n"]);
        assert_eq!(found.cache.as_deref(), Some("{\"a\":2}"));
        assert_eq!(
            std::fs::read_to_string(dir.path().join(".forma/.gitignore")).unwrap(),
            "cache/\n"
        );
        assert!(write(&document, "../up", "here", "x", "{}").is_err());
        assert!(read(&document, "a/b").is_err());
    }

    #[test]
    fn validates_names_and_handles_cache_helpers() {
        assert!(plain("").is_err());
        assert!(plain(".").is_err());
        assert!(plain(&"a".repeat(65)).is_err());
        assert!(plain(&"a".repeat(64)).is_ok());
        assert!(plain("ok_id-1").is_ok());

        let dir = tempfile::tempdir().unwrap();
        let document = dir.path().join("poster.forma");
        assert_eq!(read_cache(&document, "id1"), None);
        write_cache(&document, "id1", "{\"saved\":true}").unwrap();
        assert_eq!(
            read_cache(&document, "id1").as_deref(),
            Some("{\"saved\":true}")
        );
        assert!(read(&document, "missing").unwrap().cache.is_none());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_and_skips_fifos() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let document = dir.path().join("poster.forma");
        std::os::unix::fs::symlink(outside.path(), dir.path().join(".forma")).unwrap();
        assert!(write_cache(&document, "abc", "{}").is_err());
        assert!(read(&document, "abc").is_err());

        std::fs::remove_file(dir.path().join(".forma")).unwrap();
        std::fs::create_dir_all(dir.path().join(".forma/cache")).unwrap();
        let fifo = dir.path().join(".forma/cache/pipe.json");
        let status = std::process::Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .unwrap();
        assert!(status.success());
        assert_eq!(read_cache(&document, "pipe"), None);
    }

    #[test]
    fn concurrent_cache_writes_do_not_collide() {
        let dir = tempfile::tempdir().unwrap();
        let document = dir.path().join("poster.forma");
        std::thread::scope(|scope| {
            for i in 0..8 {
                let doc = document.clone();
                scope.spawn(move || {
                    for j in 0..5 {
                        write_cache(&doc, "same", &format!("{{\"i\":{i},\"j\":{j}}}")).unwrap();
                    }
                });
            }
        });
        assert!(read_cache(&document, "same").is_some());
    }
}
