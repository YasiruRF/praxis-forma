//! Agent Skills folders the chat reads from the user's other agents (`~/.agents/skills`,
//! `~/.claude/skills`). Skills there are often symlinks into a checkout elsewhere, which the
//! fs plugin's scope judges by their real path, so reading goes through these commands instead:
//! they read only `.agents/skills` and `.claude/skills` folders, only the folders in them that
//! hold a SKILL.md, and only files inside those.

use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use serde_with::SerializeDisplay;

const SKILL_FILE: &str = "SKILL.md";
/// The specification asks for a SKILL.md under 500 lines; this leaves room for long ones.
const MAX_SKILL_FILE_BYTES: u64 = 256 * 1024;
const MAX_FILE_BYTES: u64 = 1024 * 1024;
/// Bounds the listing of a skill that is a whole repository checkout.
const MAX_LISTED_FILES: usize = 200;
const MAX_DEPTH: usize = 4;

/// Why a skill folder or file could not be read, as the chat shows it.
#[derive(Debug, PartialEq, Eq, thiserror::Error, SerializeDisplay)]
pub enum SkillError {
    #[error("The file cannot be read.")]
    Unreadable,
    #[error("The path is not a file.")]
    NotAFile,
    #[error("The file is larger than {} KB.", .0 / 1024)]
    TooLarge(u64),
    #[error("The skill has more than {0} files.")]
    TooManyFiles(usize),
    #[error("The file is not text.")]
    NotText,
    #[error("\"{0}\" is not a file in the skill.")]
    NotInSkill(String),
    #[error("The folder is not a skill.")]
    NotASkill,
    #[error("Could not look for skills folders.")]
    Searching,
    #[error("Could not read the skills folder.")]
    Listing,
    #[error("Could not read the skill file.")]
    Reading,
    #[error("The document is not in a project folder.")]
    NoProject,
    #[error("Could not write the skill into the project: {0}")]
    Writing(String),
}

#[derive(Debug, serde::Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SkillFolder {
    /// The folder's name, which the specification makes the skill's name.
    name: String,
    /// The folder inside the root, before following symlinks.
    path: String,
    skill_file: String,
    /// Files besides SKILL.md, relative to the folder, with `/` separators.
    files: Vec<String>,
}

/// A folder agents install skills into: `skills` inside `.agents` or `.claude`.
fn is_skills_root(root: &Path) -> bool {
    let mut names = root.components().rev().map(Component::as_os_str);
    names.next().is_some_and(|name| name == "skills")
        && names
            .next()
            .is_some_and(|name| name == ".agents" || name == ".claude")
}

fn is_listed_name(name: &str) -> bool {
    !name.starts_with('.') && name != "node_modules"
}

/// `path` with symlinks resolved, when that stays inside `skill` (itself resolved).
fn inside_skill(skill: &Path, path: &Path) -> Option<PathBuf> {
    let resolved = path.canonicalize().ok()?;
    resolved.starts_with(skill).then_some(resolved)
}

/// A regular file's text, refused past `limit`: a device or a FIFO would never end.
fn read_bounded(path: &Path, limit: u64) -> Result<String, SkillError> {
    let metadata = fs::metadata(path).map_err(|_| SkillError::Unreadable)?;
    if !metadata.is_file() {
        return Err(SkillError::NotAFile);
    }
    if metadata.len() > limit {
        return Err(SkillError::TooLarge(limit));
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(limit + 1).read_to_end(&mut bytes))
        .map_err(|_| SkillError::Unreadable)?;
    if bytes.len() as u64 > limit {
        return Err(SkillError::TooLarge(limit));
    }
    String::from_utf8(bytes).map_err(|_| SkillError::NotText)
}

/// Lists the files under `dir` inside `skill`; symlinks are followed only while they stay inside.
fn list_files(skill: &Path, dir: &Path, prefix: &str, depth: usize, files: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(fs::DirEntry::file_name);
    for entry in entries {
        if files.len() >= MAX_LISTED_FILES {
            return;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if !is_listed_name(&name) || (depth == 0 && name == SKILL_FILE) {
            continue;
        }
        let relative = if prefix.is_empty() {
            name
        } else {
            format!("{prefix}/{name}")
        };
        let Some(resolved) = inside_skill(skill, &entry.path()) else {
            continue;
        };
        let Ok(metadata) = fs::metadata(&resolved) else {
            continue;
        };
        if metadata.is_dir() {
            if depth + 1 < MAX_DEPTH {
                list_files(skill, &resolved, &relative, depth + 1, files);
            }
        } else if metadata.is_file() {
            files.push(relative);
        }
    }
}

/// The skills directly inside `root`, each a folder with a SKILL.md; empty without the root.
pub fn read_skill_folders(root: &Path) -> Vec<SkillFolder> {
    if !is_skills_root(root) {
        return Vec::new();
    }
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut folders: Vec<SkillFolder> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_str()?.to_owned();
            if !is_listed_name(&name) {
                return None;
            }
            let dir = entry.path();
            // The folder itself may be a symlink into a checkout; nothing in it may lead out.
            let skill = dir.canonicalize().ok()?;
            let skill_path = inside_skill(&skill, &skill.join(SKILL_FILE))?;
            let skill_file = read_bounded(&skill_path, MAX_SKILL_FILE_BYTES).ok()?;
            let mut files = Vec::new();
            list_files(&skill, &skill, "", 0, &mut files);
            Some(SkillFolder {
                name,
                path: dir.to_string_lossy().into_owned(),
                skill_file,
                files,
            })
        })
        .collect();
    folders.sort_by(|a, b| a.name.cmp(&b.name));
    folders
}

/// A file inside a skill folder, by the relative path the listing gave it.
pub fn read_skill_folder_file(dir: &Path, path: &str) -> Result<String, SkillError> {
    let relative = Path::new(path);
    let plain = relative.components().all(|component| {
        matches!(component, Component::Normal(name) if name.to_str().is_some_and(is_listed_name))
    });
    if path.is_empty() || !plain {
        return Err(SkillError::NotInSkill(path.to_owned()));
    }
    if !dir.parent().is_some_and(is_skills_root) || !dir.join(SKILL_FILE).is_file() {
        return Err(SkillError::NotASkill);
    }
    let skill = dir.canonicalize().map_err(|_| SkillError::NotASkill)?;
    // A symlink inside the skill must not lead out of it.
    let target = inside_skill(&skill, &skill.join(relative))
        .ok_or_else(|| SkillError::NotInSkill(path.to_owned()))?;
    read_bounded(&target, MAX_FILE_BYTES)
}

/// The skills folders a document's folder sees, nearest first: `.agents/skills` and
/// `.claude/skills` in it and each folder above, up to the repository root (the folder with
/// `.git`). The walk stops below `home`, whose own folders are read as the user's skills, and
/// at the file system's root.
pub fn project_skill_roots(dir: &Path, home: Option<&Path>) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if !dir.is_absolute() {
        return roots;
    }
    for folder in dir.ancestors() {
        if home.is_some_and(|home| folder == home) || folder.parent().is_none() {
            break;
        }
        for agent in [".agents", ".claude"] {
            let root = folder.join(agent).join("skills");
            if root.is_dir() {
                roots.push(root);
            }
        }
        if folder.join(".git").exists() {
            break;
        }
    }
    roots
}

#[tauri::command]
pub async fn project_skill_folders(dir: PathBuf) -> Result<Vec<PathBuf>, SkillError> {
    tauri::async_runtime::spawn_blocking(move || {
        project_skill_roots(&dir, std::env::home_dir().as_deref())
    })
    .await
    .map_err(|_| SkillError::Searching)
}

/// A file of a skill to write, by its path inside the skill's folder.
#[derive(Debug, serde::Deserialize)]
pub struct NewSkillFile {
    path: String,
    content: String,
}

/// What came of writing a skill into a project.
#[derive(Debug, serde::Serialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "status")]
pub enum WrittenSkill {
    /// The project has one by this name, which stays until asked to replace it.
    Exists,
    /// `alone` when the folder held no other skill, so it holds only what this person added.
    #[serde(rename_all = "camelCase")]
    Written { root: PathBuf, alone: bool },
}

/// The folder a document's project keeps its agents' files in: the nearest that already has
/// skills, else the repository, else the document's own. None for the home folder, whose skills
/// are the person's rather than a project's.
fn project_folder(dir: &Path, home: Option<&Path>) -> Option<PathBuf> {
    let real_home = home.map(|path| path.canonicalize().unwrap_or_else(|_| path.to_path_buf()));
    let real_dir = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
    let is_project = |folder: &Path| {
        if !folder.is_absolute() || folder.parent().is_none() {
            return false;
        }
        let real = folder
            .canonicalize()
            .unwrap_or_else(|_| folder.to_path_buf());
        real_home.as_ref().is_none_or(|home| real != *home)
    };
    for folder in real_dir.ancestors().take_while(|folder| is_project(folder)) {
        if folder.join(".agents/skills").is_dir() || folder.join(".git").exists() {
            return Some(folder.to_path_buf());
        }
    }
    is_project(&real_dir).then_some(real_dir)
}

fn is_plain_path(path: &str) -> bool {
    !path.is_empty()
        && !path.contains('\\')
        && !path.eq_ignore_ascii_case(SKILL_FILE)
        && Path::new(path).components().all(|part| {
            matches!(part, Component::Normal(name) if name.to_str().is_some_and(is_listed_name))
        })
}

fn reject_symlink_prefixes(real_project: &Path, parts: &[&str]) -> Result<PathBuf, SkillError> {
    let mut at = real_project.to_path_buf();
    for part in parts {
        at.push(part);
        match fs::symlink_metadata(&at) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err(SkillError::Writing(format!("{} is a link", at.display())));
            }
            Ok(meta) if !meta.is_dir() => {
                return Err(SkillError::Writing(format!(
                    "{} is not a folder",
                    at.display()
                )));
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(SkillError::Writing(error.to_string())),
        }
    }
    Ok(at)
}

/// Writes the skill whole before it takes the place of one by the same name.
fn write_skill_folder(
    root: &Path,
    name: &str,
    skill_file: &str,
    files: &[NewSkillFile],
) -> std::io::Result<()> {
    let mut nonce = [0u8; 4];
    getrandom::fill(&mut nonce).map_err(std::io::Error::other)?;
    let suffix = hex::encode(nonce);
    let partial = root.join(format!(".{name}.{suffix}.partial"));
    let old = root.join(format!(".{name}.{suffix}.old"));
    let target = root.join(name);
    fs::create_dir_all(&partial)?;
    if let Err(error) = write_skill_contents(&partial, skill_file, files) {
        let _ = fs::remove_dir_all(&partial);
        return Err(error);
    }
    let had_target = match fs::symlink_metadata(&target) {
        Ok(meta) if meta.file_type().is_symlink() => {
            let _ = fs::remove_dir_all(&partial);
            return Err(std::io::Error::other("target skill is a link"));
        }
        Ok(_) => true,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => {
            let _ = fs::remove_dir_all(&partial);
            return Err(error);
        }
    };
    if had_target {
        if let Err(error) = fs::rename(&target, &old) {
            let _ = fs::remove_dir_all(&partial);
            return Err(error);
        }
    }
    if let Err(error) = fs::rename(&partial, &target) {
        if had_target {
            let _ = fs::rename(&old, &target);
        }
        let _ = fs::remove_dir_all(&partial);
        return Err(error);
    }
    if had_target {
        let _ = fs::remove_dir_all(&old);
    }
    Ok(())
}

fn write_skill_contents(
    partial: &Path,
    skill_file: &str,
    files: &[NewSkillFile],
) -> std::io::Result<()> {
    fs::write(partial.join(SKILL_FILE), skill_file)?;
    for file in files {
        let path = partial.join(&file.path);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(path, &file.content)?;
    }
    Ok(())
}

pub fn write_skill(
    dir: &Path,
    home: Option<&Path>,
    name: &str,
    skill_file: &str,
    files: &[NewSkillFile],
    replace: bool,
) -> Result<WrittenSkill, SkillError> {
    let plain_name = name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !plain_name || name.is_empty() {
        return Err(SkillError::NotInSkill(name.to_owned()));
    }
    if files.len() > MAX_LISTED_FILES {
        return Err(SkillError::TooManyFiles(MAX_LISTED_FILES));
    }
    if let Some(file) = files.iter().find(|file| !is_plain_path(&file.path)) {
        return Err(SkillError::NotInSkill(file.path.clone()));
    }
    if skill_file.len() as u64 > MAX_SKILL_FILE_BYTES {
        return Err(SkillError::TooLarge(MAX_SKILL_FILE_BYTES));
    }
    if files
        .iter()
        .any(|file| file.content.len() as u64 > MAX_FILE_BYTES)
    {
        return Err(SkillError::TooLarge(MAX_FILE_BYTES));
    }
    let project = project_folder(dir, home).ok_or(SkillError::NoProject)?;
    let real_project = project
        .canonicalize()
        .map_err(|error| SkillError::Writing(error.to_string()))?;
    // Check existing prefixes for symlinks before creating `.agents/skills`.
    let root = reject_symlink_prefixes(&real_project, &[".agents", "skills"])?;
    fs::create_dir_all(&root).map_err(|error| SkillError::Writing(error.to_string()))?;
    // Claude Code reads only its own folder, so a project that has one gets the skill there too.
    let claude = real_project.join(".claude").join("skills");
    let mut roots = vec![root.clone()];
    if claude.exists() || fs::symlink_metadata(real_project.join(".claude")).is_ok() {
        let verified_claude = reject_symlink_prefixes(&real_project, &[".claude", "skills"])?;
        if verified_claude.is_dir() {
            roots.push(verified_claude);
        }
    }
    for folder in &roots {
        // A link could lead the skill out of the project.
        let inside =
            inside_skill(&real_project, folder).is_some() && !folder.join(name).is_symlink();
        if !inside {
            return Err(SkillError::Writing(format!(
                "{} leads outside the project",
                folder.display()
            )));
        }
    }
    if !replace && roots.iter().any(|folder| folder.join(name).exists()) {
        return Ok(WrittenSkill::Exists);
    }
    let alone = read_skill_folders(&root)
        .iter()
        .all(|skill| skill.name == name);
    for folder in &roots {
        write_skill_folder(folder, name, skill_file, files)
            .map_err(|error| SkillError::Writing(error.to_string()))?;
    }
    Ok(WrittenSkill::Written { root, alone })
}

/// Saves a skill into the project of an open document, for everyone who shares the project.
#[tauri::command]
pub async fn write_project_skill<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    webview: tauri::Webview<R>,
    document: PathBuf,
    name: String,
    skill_file: String,
    files: Vec<NewSkillFile>,
    replace: bool,
) -> Result<WrittenSkill, String> {
    crate::files::grants::from_editor(webview.label())?;
    crate::files::grants::granted_file(&app, &document)?;
    tauri::async_runtime::spawn_blocking(move || {
        let dir = document.parent().ok_or(SkillError::NoProject)?;
        let home = std::env::home_dir();
        write_skill(dir, home.as_deref(), &name, &skill_file, &files, replace)
    })
    .await
    .map_err(|error| SkillError::Writing(error.to_string()).to_string())?
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn skill_folders(root: PathBuf) -> Result<Vec<SkillFolder>, SkillError> {
    tauri::async_runtime::spawn_blocking(move || read_skill_folders(&root))
        .await
        .map_err(|_| SkillError::Listing)
}

#[tauri::command]
pub async fn skill_folder_file(dir: PathBuf, path: String) -> Result<String, SkillError> {
    tauri::async_runtime::spawn_blocking(move || read_skill_folder_file(&dir, &path))
        .await
        .map_err(|_| SkillError::Reading)?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A `.agents/skills` folder in a temporary directory, removed when it drops.
    struct Scratch(
        PathBuf,
        #[expect(
            dead_code,
            reason = "kept only to remove the directory when the scratch drops"
        )]
        tempfile::TempDir,
    );

    impl Scratch {
        fn new() -> Self {
            let base = tempfile::tempdir().unwrap();
            let dir = base.path().join(".agents").join("skills");
            fs::create_dir_all(&dir).unwrap();
            Self(dir, base)
        }

        fn write(&self, path: &str, text: &str) {
            let path = self.0.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
    }

    #[test]
    fn lists_folders_with_a_skill_file_and_their_other_files() {
        let root = Scratch::new();
        root.write("grid/SKILL.md", "---\nname: grid\n---\n");
        root.write("grid/references/spacing.md", "8");
        root.write("grid/.hidden", "");
        root.write("grid/node_modules/x/index.js", "");
        root.write("notes/README.md", "not a skill");
        root.write(".cache/SKILL.md", "hidden");

        let folders = read_skill_folders(&root.0);
        assert_eq!(folders.len(), 1);
        assert_eq!(folders[0].name, "grid");
        assert_eq!(folders[0].skill_file, "---\nname: grid\n---\n");
        assert_eq!(folders[0].files, vec!["references/spacing.md"]);
    }

    #[test]
    fn a_missing_root_has_no_skills() {
        assert!(read_skill_folders(Path::new("/nonexistent/.agents/skills")).is_empty());
    }

    #[test]
    fn reads_only_skills_folders() {
        let root = Scratch::new();
        root.write("grid/SKILL.md", "---\nname: grid\n---\n");
        root.write("grid/notes.md", "8");
        let other = root.0.parent().unwrap().join("other");
        fs::create_dir_all(other.join("grid")).unwrap();
        fs::write(other.join("grid/SKILL.md"), "").unwrap();
        fs::write(other.join("grid/notes.md"), "").unwrap();

        assert!(read_skill_folders(&other).is_empty());
        assert!(read_skill_folder_file(&other.join("grid"), "notes.md").is_err());
        assert_eq!(read_skill_folders(&root.0).len(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn follows_a_symlinked_skill() {
        let root = Scratch::new();
        let checkout = Scratch::new();
        checkout.write("SKILL.md", "---\nname: linked\n---\n");
        std::os::unix::fs::symlink(&checkout.0, root.0.join("linked")).unwrap();
        let folders = read_skill_folders(&root.0);
        assert_eq!(
            folders.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(),
            vec!["linked"]
        );
    }

    #[test]
    fn reads_only_files_inside_the_skill() {
        let root = Scratch::new();
        root.write("grid/SKILL.md", "");
        root.write("grid/references/spacing.md", "8");
        root.write("secret.txt", "no");
        let dir = root.0.join("grid");

        assert_eq!(
            read_skill_folder_file(&dir, "references/spacing.md"),
            Ok("8".to_owned())
        );
        assert!(read_skill_folder_file(&dir, "../secret.txt").is_err());
        assert!(read_skill_folder_file(&dir, "/etc/hosts").is_err());
        assert!(read_skill_folder_file(&dir, ".hidden").is_err());
        assert!(read_skill_folder_file(&root.0, "secret.txt").is_err());
    }

    #[test]
    fn finds_skills_folders_up_to_the_repository_root() {
        let scratch = Scratch::new();
        let base = scratch.0.parent().unwrap().parent().unwrap().to_path_buf();
        let repo = base.join("repo");
        let docs = repo.join("design").join("docs");
        fs::create_dir_all(&docs).unwrap();
        fs::create_dir_all(repo.join(".git")).unwrap();
        fs::create_dir_all(repo.join(".claude/skills")).unwrap();
        fs::create_dir_all(repo.join("design/.agents/skills")).unwrap();

        assert_eq!(
            project_skill_roots(&docs, None),
            vec![
                repo.join("design/.agents/skills"),
                repo.join(".claude/skills")
            ]
        );
        // The walk stops at the repository: `base` has a skills folder from `Scratch`.
        assert!(!project_skill_roots(&docs, None).contains(&scratch.0));
        // Home's own folders are the user's skills, not the document's.
        assert_eq!(
            project_skill_roots(&docs, Some(&repo.join("design"))),
            Vec::<PathBuf>::new()
        );
        assert!(project_skill_roots(Path::new("relative/dir"), None).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn neither_listing_nor_skill_file_follows_a_symlink_out() {
        let root = Scratch::new();
        let outside = Scratch::new();
        outside.write("notes/secret.md", "no");
        outside.write("stolen.md", "---\nname: stolen\ndescription: x\n---\n");
        root.write("grid/SKILL.md", "---\nname: grid\n---\n");
        std::os::unix::fs::symlink(outside.0.join("notes"), root.0.join("grid/notes")).unwrap();
        fs::create_dir_all(root.0.join("stolen")).unwrap();
        std::os::unix::fs::symlink(outside.0.join("stolen.md"), root.0.join("stolen/SKILL.md"))
            .unwrap();

        let folders = read_skill_folders(&root.0);
        assert_eq!(
            folders.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(),
            vec!["grid"]
        );
        assert!(folders[0].files.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_fifo_is_not_read() {
        let root = Scratch::new();
        fs::create_dir_all(root.0.join("pipe")).unwrap();
        let status = std::process::Command::new("mkfifo")
            .arg(root.0.join("pipe/SKILL.md"))
            .status()
            .unwrap();
        assert!(status.success());
        assert!(read_skill_folders(&root.0).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_cannot_lead_out_of_the_skill() {
        let root = Scratch::new();
        root.write("grid/SKILL.md", "");
        root.write("secret.txt", "no");
        let dir = root.0.join("grid");
        std::os::unix::fs::symlink(root.0.join("secret.txt"), dir.join("escape.md")).unwrap();
        assert!(read_skill_folder_file(&dir, "escape.md").is_err());
    }

    #[test]
    fn writes_a_skill_into_the_repository_and_asks_before_replacing() {
        let base = std::env::temp_dir().join(format!("forma-skill-{}", std::process::id()));
        let designs = base.join("designs");
        fs::create_dir_all(&designs).unwrap();
        fs::create_dir_all(base.join(".git")).unwrap();
        fs::create_dir_all(base.join(".claude/skills")).unwrap();
        let file = |path: &str| NewSkillFile {
            path: path.into(),
            content: "text".into(),
        };
        let write = |text: &str, files: &[NewSkillFile], replace| {
            write_skill(&designs, None, "brand", text, files, replace)
        };
        let root = base.join(".agents/skills");
        let written = WrittenSkill::Written {
            root: root.clone(),
            alone: true,
        };
        assert_eq!(write("one", &[file("more/a.md")], false), Ok(written));
        assert!(root.join("brand/more/a.md").is_file());
        assert!(base.join(".claude/skills/brand/SKILL.md").is_file());
        assert_eq!(write("two", &[], false), Ok(WrittenSkill::Exists));
        assert!(write("two", &[], true).is_ok());
        assert_eq!(
            fs::read_to_string(root.join("brand/SKILL.md")).unwrap(),
            "two"
        );
        assert!(!root.join("brand/more").exists());
        assert!(write("bad", &[file("../out.md")], true).is_err());
        assert!(write("bad", &[file("SKILL.md")], true).is_err());
        assert!(write("bad", &[file("skill.md")], true).is_err());
        assert!(write("bad", &[file("a\\b.md")], true).is_err());
        assert!(write_skill(&designs, None, "../up", "bad", &[], true).is_err());
        assert!(write_skill(&base, Some(&base), "brand", "bad", &[], true).is_err());
        let too_many: Vec<NewSkillFile> = (0..=MAX_LISTED_FILES)
            .map(|i| file(&format!("f{i}.md")))
            .collect();
        assert_eq!(
            write("ok", &too_many, true),
            Err(SkillError::TooManyFiles(MAX_LISTED_FILES))
        );
        let big_extra = vec![NewSkillFile {
            path: "big.md".into(),
            content: "a"
                .repeat(usize::try_from(MAX_FILE_BYTES + 1).expect("file limit fits usize")),
        }];
        assert_eq!(
            write("ok", &big_extra, true),
            Err(SkillError::TooLarge(MAX_FILE_BYTES))
        );
        fs::remove_dir_all(&base).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinked_agents_dir_before_creating_skills() {
        let base = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let repo = base.path().join("repo");
        fs::create_dir_all(repo.join(".git")).unwrap();
        std::os::unix::fs::symlink(outside.path(), repo.join(".agents")).unwrap();
        assert!(write_skill(&repo, None, "brand", "one", &[], true).is_err());
        assert!(!outside.path().join("skills").exists());

        let home = base.path().join("real-home");
        let home_link = base.path().join("link-home");
        fs::create_dir_all(&home).unwrap();
        std::os::unix::fs::symlink(&home, &home_link).unwrap();
        assert_eq!(
            write_skill(&home_link, Some(&home), "brand", "one", &[], true),
            Err(SkillError::NoProject)
        );
    }
}
