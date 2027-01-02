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

use crate::capabilities::DesktopCapabilities;
use crate::files::grants::{allow_files, from_editor, granted, granted_file};
use git::{is_github_https, Answer, Failure, Problem};
use project::{read_address, root_of, Incoming, Merged, Project, Side, Status, Undecided};

/// Runs `work` off the main thread, for the editor and a document it was given.
async fn on_document<R: Runtime, T: Send + 'static>(
    app: &AppHandle<R>,
    webview: &Webview<R>,
    document: PathBuf,
    work: impl FnOnce(&Path) -> Answer<T> + Send + 'static,
) -> Answer<T> {
    from_editor(webview.label())?;
    granted_file(app, &document)?;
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

/// Reads the stored GitHub token only when `address` is an HTTPS `github.com` remote.
async fn github_token_for<R: Runtime>(
    app: &AppHandle<R>,
    address: Option<&str>,
) -> Answer<Option<String>> {
    if !address.is_some_and(is_github_https) {
        return Ok(None);
    }
    crate::credentials::stored(app.clone(), "github", "default", "token")
        .await
        .map_err(|error| Failure::new(Problem::SignIn, error.message()))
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
    from_editor(webview.label())?;
    granted_file(&app, &document)?;
    may_run(&app.state::<DesktopCapabilities>())?;
    let doc_for_url = document.clone();
    let (repo_root, address) = background(move || {
        let root = root(&doc_for_url)?;
        let address = Project::open(&root, None).address()?;
        Ok((root, address))
    })
    .await?;
    let token = github_token_for(&app, address.as_deref()).await?;
    background(move || {
        let project = Project::open(&repo_root, token);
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
    from_editor(webview.label())?;
    granted_file(&app, &document)?;
    may_run(&app.state::<DesktopCapabilities>())?;
    let doc_for_url = document.clone();
    let (repo_root, address) = background(move || {
        let root = root(&doc_for_url)?;
        let address = Project::open(&root, None).address()?;
        Ok((root, address))
    })
    .await?;
    let token = github_token_for(&app, address.as_deref()).await?;
    background(move || Project::open(&repo_root, token).push()).await
}

/// Ties the document's folder to a repository on GitHub.
#[tauri::command]
pub async fn sync_connect<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    document: PathBuf,
    address: String,
) -> Answer<()> {
    from_editor(webview.label())?;
    granted_file(&app, &document)?;
    may_run(&app.state::<DesktopCapabilities>())?;
    let address = read_address(&address)?;
    let token = github_token_for(&app, Some(&address)).await?;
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
    background(move || {
        let found = root_of(&document)?;
        if found.is_none() {
            own_folder(&document, &shared)?;
        }
        let folder = found.unwrap_or_else(|| document.parent().unwrap_or(&document).to_path_buf());
        Project::open(&folder, token).connect(&address)
    })
    .await
}

/// Refuses to put a folder that holds everything of someone's on GitHub.
fn own_folder(document: &Path, shared: &[PathBuf]) -> Answer<()> {
    let folder = document.parent().unwrap_or(document);
    let canonical_folder = folder
        .canonicalize()
        .unwrap_or_else(|_| folder.to_path_buf());
    let is_shared = shared.iter().any(|place| {
        let canonical_place = place.canonicalize().unwrap_or_else(|_| place.clone());
        canonical_place == canonical_folder
    });
    if folder.parent().is_none() || is_shared {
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
    if !parent.is_dir() {
        return Err(Failure::from("the chosen place is not a folder".to_owned()));
    }
    may_run(&app.state::<DesktopCapabilities>())?;
    let address = read_address(&address)?;
    let token = github_token_for(&app, Some(&address)).await?;
    let copied = background(move || {
        let folder = project::clone(&parent, &address, token)?;
        let designs = project::designs(&folder)?;
        Ok(Copied { folder, designs })
    })
    .await?;
    allow_files(&app, &copied.designs).map_err(Failure::from)?;
    Ok(copied)
}
