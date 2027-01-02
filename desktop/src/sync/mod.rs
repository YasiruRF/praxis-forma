//! Syncing a folder of designs through Git, with buttons rather than commands. The editor names a
//! document it was given and one of these actions; it never passes Git arguments of its own.

mod git;
mod project;
#[cfg(test)]
mod tests;

use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime, State, Webview};
use tauri_plugin_fs::FsExt;

use crate::capabilities::DesktopCapabilities;
use crate::files::grants::{from_editor, granted};
use git::{Answer, Failure, Problem};
use project::{read_address, root_of, Incoming, Merged, Project, Side, Status, Undecided};

/// Runs `work` off the main thread, for the editor and a document it was given.
async fn on_document<R: Runtime, T: Send + 'static>(
    app: &AppHandle<R>,
    webview: &Webview<R>,
    document: PathBuf,
    work: impl FnOnce(&Path) -> Answer<T> + Send + 'static,
) -> Answer<T> {
    from_editor(webview.label())?;
    granted(app, &document)?;
    may_run(&app.state::<DesktopCapabilities>())?;
    background(move || work(&document)).await
}

fn may_run(capabilities: &State<'_, DesktopCapabilities>) -> Answer<()> {
    if capabilities.host_processes {
        Ok(())
    } else {
        Err(Failure::new(
            Problem::NoGit,
            "This package of the app cannot run Git.",
        ))
    }
}

async fn background<T: Send + 'static>(
    work: impl FnOnce() -> Answer<T> + Send + 'static,
) -> Answer<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| Failure::from(error.to_string()))?
}

fn root(document: &Path) -> Answer<PathBuf> {
    root_of(document)?
        .ok_or_else(|| Failure::new(Problem::NoRepository, "This folder is not on GitHub yet."))
}

fn token() -> Option<String> {
    crate::credentials::stored("github", "default", "token")
}

#[tauri::command]
pub async fn sync_status<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    document: PathBuf,
) -> Answer<Status> {
    on_document(&app, &webview, document, |document| {
        if let Some(root) = root_of(document)? {
            return Project::open(&root, None).status();
        }
        Ok(Status {
            folder: document.parent().unwrap_or(document).to_path_buf(),
            repository: false,
            branch: None,
            address: None,
            ahead: 0,
            behind: 0,
            files: Vec::new(),
            more_files: false,
            signed: false,
        })
    })
    .await
}

/// Where a document is in its project, so open ones are saved before and followed after a sync.
#[tauri::command]
pub async fn sync_locate<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    document: PathBuf,
) -> Answer<Option<project::Place>> {
    on_document(&app, &webview, document, project::locate).await
}

#[tauri::command]
pub async fn sync_sign<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    document: PathBuf,
    name: String,
    email: String,
) -> Answer<()> {
    on_document(&app, &webview, document, move |document| {
        Project::open(&root(document)?, None).sign(name.trim(), email.trim())
    })
    .await
}

#[tauri::command]
pub async fn sync_commit<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    document: PathBuf,
    paths: Vec<String>,
    message: String,
) -> Answer<()> {
    on_document(&app, &webview, document, move |document| {
        Project::open(&root(document)?, None).commit(&paths, &message)
    })
    .await
}

/// Looks for the team's changes, and answers with what bringing them in takes.
#[tauri::command]
pub async fn sync_fetch<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    document: PathBuf,
) -> Answer<Incoming> {
    on_document(&app, &webview, document, |document| {
        let root = root(document)?;
        let project = Project::open(&root, token());
        project.fetch()?;
        project.incoming()
    })
    .await
}

#[tauri::command]
pub async fn sync_merge<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    document: PathBuf,
    ours: Option<String>,
    theirs: String,
    merged: Vec<Merged>,
    choices: BTreeMap<String, Side>,
) -> Answer<Vec<Undecided>> {
    on_document(&app, &webview, document, move |document| {
        Project::open(&root(document)?, None).merge(ours.as_deref(), &theirs, &merged, &choices)
    })
    .await
}

#[tauri::command]
pub async fn sync_push<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    document: PathBuf,
) -> Answer<()> {
    on_document(&app, &webview, document, |document| {
        Project::open(&root(document)?, token()).push()
    })
    .await
}

/// Ties the document's folder to a repository on GitHub.
#[tauri::command]
pub async fn sync_connect<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    document: PathBuf,
    address: String,
) -> Answer<()> {
    let paths = app.path();
    let shared: Vec<PathBuf> = [
        paths.home_dir(),
        paths.desktop_dir(),
        paths.document_dir(),
        paths.download_dir(),
        paths.picture_dir(),
    ]
    .into_iter()
    .flatten()
    .collect();
    on_document(&app, &webview, document, move |document| {
        let address = read_address(&address)?;
        let found = root_of(document)?;
        if found.is_none() {
            own_folder(document, &shared)?;
        }
        let folder = found.unwrap_or_else(|| document.parent().unwrap_or(document).to_path_buf());
        Project::open(&folder, token()).connect(&address)
    })
    .await
}

/// Refuses to put a folder that holds everything of someone's on GitHub.
fn own_folder(document: &Path, shared: &[PathBuf]) -> Answer<()> {
    let folder = document.parent().unwrap_or(document);
    if folder.parent().is_none() || shared.iter().any(|place| place == folder) {
        return Err(Failure::new(
            Problem::Other,
            "This design is in a folder you use for everything. Save it into a folder of its own \
             first, with File → Save As.",
        ));
    }
    Ok(())
}

#[derive(Serialize)]
pub struct Copied {
    folder: PathBuf,
    designs: Vec<PathBuf>,
}

/// Copies a repository into a folder the person picked, and gives the editor its designs.
#[tauri::command]
pub async fn sync_clone<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    parent: PathBuf,
    address: String,
) -> Answer<Copied> {
    from_editor(webview.label())?;
    granted(&app, &parent)?;
    may_run(&app.state::<DesktopCapabilities>())?;
    let copied = background(move || {
        let folder = project::clone(&parent, &read_address(&address)?, token())?;
        let designs = project::designs(&folder)?;
        Ok(Copied { folder, designs })
    })
    .await?;
    for design in &copied.designs {
        app.fs_scope()
            .allow_file(design)
            .map_err(|error| Failure::from(error.to_string()))?;
    }
    Ok(copied)
}
