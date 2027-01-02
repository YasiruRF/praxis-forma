//! A folder of designs kept in Git: what changed, committing it, and bringing the two sides
//! together. The app merges the designs themselves (`packages/forma`), so nobody needs the
//! `forma` command for it.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use super::git::{without_secrets, Answer, Failure, Git, Problem};

const ATTRIBUTES: [&str; 2] = [
    "*.forma text eol=lf merge=forma",
    "**/.forma/history/** text eol=lf merge=union",
];
/// How many changed files are listed; a folder with more is not one of designs.
const MAX_FILES: usize = 5000;
const MIN_GIT: (u32, u32) = (2, 26);

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FileState {
    New,
    Changed,
    Deleted,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct ChangedFile {
    pub path: String,
    pub state: FileState,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The folder Git keeps, or the document's own while it keeps none.
    pub folder: PathBuf,
    pub repository: bool,
    pub branch: Option<String>,
    pub address: Option<String>,
    /// Commits here the other side lacks, and the other way round, as of the last look.
    pub ahead: u32,
    pub behind: u32,
    pub files: Vec<ChangedFile>,
    pub more_files: bool,
    pub signed: bool,
}

/// A design both sides changed, for the app to merge.
#[derive(Debug, Serialize)]
pub struct Clash {
    pub path: String,
    pub base: String,
    pub ours: String,
    pub theirs: String,
    /// What this computer last saved of it, which also lists what is left to decide.
    pub cache: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Incoming {
    /// The commits the answers are about, so a merge is never of anything newer.
    pub ours: Option<String>,
    pub theirs: Option<String>,
    pub behind: u32,
    pub clashes: Vec<Clash>,
}

#[derive(Debug, Deserialize)]
pub struct Merged {
    pub path: String,
    pub text: String,
    pub cache: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Ours,
    Theirs,
}

/// A file both sides changed that the app cannot merge, with whether each side still has it.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Undecided {
    pub path: String,
    pub ours: bool,
    pub theirs: bool,
}

/// The folder of `document` that Git keeps, if one does.
pub fn root_of(document: &Path) -> Answer<Option<PathBuf>> {
    let folder = document
        .parent()
        .ok_or_else(|| Failure::from("the document has no folder".to_owned()))?;
    let git = Git::at(folder);
    let version = git.run(&["version"])?.text();
    if version_of(&version).is_some_and(|found| found < MIN_GIT) {
        return Err(Failure::new(
            Problem::NoGit,
            format!("This needs Git 2.26 or newer, and you have {version}."),
        ));
    }
    let output = git.attempt(&["rev-parse", "--show-toplevel"])?;
    if output.ok {
        return Ok(Some(PathBuf::from(output.text())));
    }
    if output.stderr.contains("dubious ownership") {
        return Err(Failure::new(
            Problem::Other,
            "This folder belongs to another user of this computer, so Git will not work in it.",
        ));
    }
    Ok(None)
}

#[derive(Debug, Serialize)]
pub struct Place {
    pub folder: PathBuf,
    /// From that folder, with `/` between its parts.
    pub path: String,
}

/// Asked of Git, as a folder reached through a link has two names.
pub fn locate(document: &Path) -> Answer<Option<Place>> {
    let (Some(folder), Some(at), Some(name)) =
        (root_of(document)?, document.parent(), document.file_name())
    else {
        return Ok(None);
    };
    let prefix = Git::at(at).run(&["rev-parse", "--show-prefix"])?.text();
    Ok(Some(Place {
        folder,
        path: format!("{prefix}{}", name.to_string_lossy()),
    }))
}

fn version_of(text: &str) -> Option<(u32, u32)> {
    let mut parts = text.split_whitespace().nth(2)?.split('.');
    Some((parts.next()?.parse().ok()?, parts.next()?.parse().ok()?))
}

pub struct Project<'a> {
    pub root: &'a Path,
    git: Git<'a>,
}

fn entries(bytes: &[u8]) -> impl Iterator<Item = String> + '_ {
    bytes
        .split(|byte| *byte == 0)
        .filter(|entry| !entry.is_empty())
        .map(|entry| String::from_utf8_lossy(entry).into_owned())
}

fn is_design(path: &str) -> bool {
    path.to_ascii_lowercase().ends_with(".forma")
}

/// Keeps a path Git or the editor named inside the project, and out of Git's own folder.
fn inside(path: &str) -> Answer<&str> {
    let bad = path.is_empty()
        || path.contains(['\0', '\\'])
        || path.split('/').any(|part| {
            part.is_empty() || part == "." || part == ".." || part.eq_ignore_ascii_case(".git")
        })
        || Path::new(path).is_absolute()
        || path.contains(':');
    if bad {
        Err(Failure::from(format!("not a file of this project: {path}")))
    } else {
        Ok(path)
    }
}

/// Refuses symlinks on any path component inside `root`.
fn reject_symlinks(root: &Path, relative: &Path) -> Answer<()> {
    let mut at = root.to_path_buf();
    for part in relative.components() {
        at.push(part);
        if std::fs::symlink_metadata(&at).is_ok_and(|meta| meta.file_type().is_symlink()) {
            return Err(Failure::from(format!("{} is a link", relative.display())));
        }
    }
    Ok(())
}

fn valid_remote(name: &str) -> Answer<String> {
    if name.is_empty() || name.starts_with('-') || name.chars().any(char::is_control) {
        return Err(Failure::from(format!("invalid remote name: {name}")));
    }
    Ok(name.to_owned())
}

impl<'a> Project<'a> {
    pub fn open(root: &'a Path, token: Option<String>) -> Self {
        Self {
            root,
            git: Git::with_token(root, token),
        }
    }

    fn branch(&self) -> Answer<Option<String>> {
        self.git
            .ask(&["symbolic-ref", "--quiet", "--short", "HEAD"])
    }

    fn remote(&self) -> Answer<Option<String>> {
        if let Some(branch) = self.branch()? {
            let key = format!("branch.{branch}.remote");
            if let Some(name) = self.git.ask(&["config", &key])?.filter(|name| name != ".") {
                return valid_remote(&name).map(Some);
            }
        }
        let names = self.git.run(&["remote"])?.text();
        let named = names.lines().find(|name| *name == "origin");
        match named.or_else(|| names.lines().next()) {
            Some(name) => valid_remote(name).map(Some),
            None => Ok(None),
        }
    }

    pub fn address(&self) -> Answer<Option<String>> {
        match self.remote()? {
            Some(remote) => self.git.ask(&["remote", "get-url", "--", &remote]),
            None => Ok(None),
        }
    }

    /// Where this branch goes on the other side.
    fn target(&self) -> Answer<Option<(String, String)>> {
        let (Some(branch), Some(remote)) = (self.branch()?, self.remote()?) else {
            return Ok(None);
        };
        let merge = self
            .git
            .ask(&["config", &format!("branch.{branch}.merge")])?;
        let name = merge
            .and_then(|name| name.strip_prefix("refs/heads/").map(str::to_owned))
            .unwrap_or(branch);
        Ok(Some((remote, name)))
    }

    fn commit_id(&self, name: &str) -> Answer<Option<String>> {
        let wanted = format!("{name}^{{commit}}");
        self.git.ask(&["rev-parse", "--verify", "--quiet", &wanted])
    }

    fn theirs(&self) -> Answer<Option<String>> {
        match self.target()? {
            Some((remote, name)) => self.commit_id(&format!("refs/remotes/{remote}/{name}")),
            None => Ok(None),
        }
    }

    fn count(&self, range: &str) -> Answer<u32> {
        let text = self.git.run(&["rev-list", "--count", range, "--"])?.text();
        Ok(text.parse().unwrap_or(0))
    }

    /// Commits only in `from`, counted whole where the other side has none.
    fn only_in(&self, from: Option<&str>, other: Option<&str>) -> Answer<u32> {
        match (from, other) {
            (Some(from), Some(other)) => self.count(&format!("{other}..{from}")),
            (Some(from), None) => self.count(from),
            (None, _) => Ok(0),
        }
    }

    pub fn status(&self) -> Answer<Status> {
        let changed = self.git.run(&[
            "status",
            "--porcelain=v1",
            "-z",
            "--no-renames",
            "--untracked-files=all",
        ])?;
        let mut files: Vec<ChangedFile> = entries(&changed.stdout)
            .filter_map(|entry| {
                let (mark, path) = (entry.get(..2)?, entry.get(3..)?);
                let state = match mark {
                    "??" => FileState::New,
                    _ if mark.contains('D') => FileState::Deleted,
                    _ if mark.contains('A') => FileState::New,
                    _ => FileState::Changed,
                };
                Some(ChangedFile {
                    path: path.to_owned(),
                    state,
                })
            })
            .collect();
        let more_files = files.len() > MAX_FILES;
        files.truncate(MAX_FILES);
        let (ours, theirs) = (self.commit_id("HEAD")?, self.theirs()?);
        Ok(Status {
            folder: self.root.to_path_buf(),
            repository: true,
            branch: self.branch()?,
            address: self.address()?.as_deref().map(without_secrets),
            ahead: self.only_in(ours.as_deref(), theirs.as_deref())?,
            behind: self.only_in(theirs.as_deref(), ours.as_deref())?,
            files,
            more_files,
            signed: self.git.ask(&["config", "user.name"])?.is_some()
                && self.git.ask(&["config", "user.email"])?.is_some(),
        })
    }

    /// Who commits from this copy are by.
    pub fn sign(&self, name: &str, email: &str) -> Answer<()> {
        if name.is_empty()
            || email.is_empty()
            || name.chars().any(char::is_control)
            || email.chars().any(char::is_control)
        {
            return Err(Failure::new(
                Problem::Identity,
                "Enter a valid name and email.",
            ));
        }
        self.git
            .run(&["config", "--local", "--", "user.name", name])?;
        self.git
            .run(&["config", "--local", "--", "user.email", email])?;
        Ok(())
    }

    /// Refuses to go on over a merge or rebase another program has not finished.
    fn settled(&self) -> Answer<()> {
        for name in [
            "MERGE_HEAD",
            "CHERRY_PICK_HEAD",
            "rebase-merge",
            "rebase-apply",
        ] {
            let path = self.git.run(&["rev-parse", "--git-path", name])?.text();
            if self.root.join(path).exists() {
                return Err(Failure::new(
                    Problem::Unfinished,
                    "Another Git program left a merge unfinished in this folder. Finish or cancel \
                     it there first.",
                ));
            }
        }
        if self.branch()?.is_none() {
            return Err(Failure::new(
                Problem::Unfinished,
                "This folder shows an old commit rather than a branch. Switch to a branch in your \
                 Git program first.",
            ));
        }
        Ok(())
    }

    /// Notes how Git treats designs, for everyone's copy. True when that changed the file.
    fn note_attributes(&self) -> Answer<bool> {
        reject_symlinks(self.root, Path::new(".gitattributes"))?;
        let path = self.root.join(".gitattributes");
        let before = match std::fs::read_to_string(&path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
            Err(error) => return Err(error.into()),
        };
        let mut text = before.clone();
        for line in ATTRIBUTES {
            if !text.contains(line) {
                if !text.is_empty() && !text.ends_with('\n') {
                    text.push('\n');
                }
                text.push_str(line);
                text.push('\n');
            }
        }
        if text == before {
            return Ok(false);
        }
        std::fs::write(path, text)?;
        Ok(true)
    }

    /// Commits these files as they are on disk, and nothing else, staged or not.
    pub fn commit(&self, paths: &[String], message: &str) -> Answer<()> {
        self.settled()?;
        let mut names: BTreeSet<&str> = BTreeSet::new();
        for path in paths {
            names.insert(inside(path)?);
        }
        if names.iter().any(|path| is_design(path)) && self.note_attributes()? {
            names.insert(".gitattributes");
        }
        if names.is_empty() {
            return Ok(());
        }
        let list: Vec<u8> = names
            .iter()
            .flat_map(|name| name.bytes().chain(std::iter::once(0)))
            .collect();
        let from_list = ["--pathspec-from-file=-", "--pathspec-file-nul"];
        self.git
            .run_with(&["add", "--all", from_list[0], from_list[1]], &list)?;
        // Already staged and since put back as it was, a file leaves nothing to commit.
        let staged = self.git.run(&["diff", "--cached", "--name-only", "-z"])?;
        if !entries(&staged.stdout).any(|path| names.contains(path.as_str())) {
            return Ok(());
        }
        self.git.run_with(
            &[
                "commit",
                "--quiet",
                "--only",
                "-m",
                message,
                from_list[0],
                from_list[1],
            ],
            &list,
        )?;
        Ok(())
    }

    pub fn fetch(&self) -> Answer<()> {
        let Some(remote) = self.remote()? else {
            return Ok(());
        };
        self.git
            .run(&["fetch", "--quiet", "--prune", "--", &remote])?;
        Ok(())
    }

    fn changed_between(&self, from: &str, to: &str) -> Answer<BTreeSet<String>> {
        let output =
            self.git
                .run(&["diff", "--name-only", "--no-renames", "-z", from, to, "--"])?;
        Ok(entries(&output.stdout).collect())
    }

    fn file_at(&self, commit: &str, path: &str) -> Answer<Option<String>> {
        let output = self.git.attempt(&["show", &format!("{commit}:{path}")])?;
        if !output.ok {
            return Ok(None);
        }
        String::from_utf8(output.stdout)
            .map(Some)
            .map_err(|_| Failure::from(format!("{path} is not text")))
    }

    /// What the other side has that this copy lacks, as of the last fetch.
    pub fn incoming(&self) -> Answer<Incoming> {
        self.settled()?;
        let (ours, theirs) = (self.commit_id("HEAD")?, self.theirs()?);
        let behind = self.only_in(theirs.as_deref(), ours.as_deref())?;
        let mut clashes = Vec::new();
        if let (Some(ours), Some(theirs), true) = (&ours, &theirs, behind > 0) {
            let base = self.git.ask(&["merge-base", ours, theirs])?;
            let (mine, other) = match &base {
                Some(base) => (
                    self.changed_between(base, ours)?,
                    self.changed_between(base, theirs)?,
                ),
                None => (self.files_in(ours)?, self.files_in(theirs)?),
            };
            for path in mine.intersection(&other).filter(|path| is_design(path)) {
                let (Some(mine), Some(other)) =
                    (self.file_at(ours, path)?, self.file_at(theirs, path)?)
                else {
                    continue;
                };
                if mine == other {
                    continue;
                }
                let base = match &base {
                    Some(base) => self.file_at(base, path)?.unwrap_or_default(),
                    None => String::new(),
                };
                clashes.push(Clash {
                    cache: self.cache(path, &mine),
                    path: path.clone(),
                    base,
                    ours: mine,
                    theirs: other,
                });
            }
        }
        Ok(Incoming {
            ours,
            theirs,
            behind,
            clashes,
        })
    }

    fn files_in(&self, commit: &str) -> Answer<BTreeSet<String>> {
        let output = self
            .git
            .run(&["ls-tree", "-r", "--name-only", "-z", commit])?;
        Ok(entries(&output.stdout).collect())
    }

    fn cache(&self, path: &str, text: &str) -> Option<String> {
        let id = design_id(text)?;
        crate::files::forma::read_cache(&self.root.join(path), &id)
    }

    /// Brings in `theirs` with the designs the app merged. Answers with the files someone has to
    /// choose for, having changed nothing, when there are any.
    pub fn merge(
        &self,
        ours: Option<&str>,
        theirs: &str,
        merged: &[Merged],
        choices: &BTreeMap<String, Side>,
    ) -> Answer<Vec<Undecided>> {
        self.settled()?;
        if self.commit_id("HEAD")?.as_deref() != ours || self.theirs()?.as_deref() != Some(theirs) {
            return Err(Failure::new(
                Problem::Behind,
                "The folder changed meanwhile.",
            ));
        }
        if ours.is_none() || self.only_in(ours, Some(theirs))? == 0 {
            self.git.run(&["merge", "--quiet", "--ff-only", theirs])?;
            return Ok(Vec::new());
        }
        for Merged { path, .. } in merged {
            inside(path)?;
        }
        // Git leaves every design both sides changed to the app, as a driver that fails does.
        let output = self.git.attempt(&[
            "-c",
            "merge.forma.driver=false",
            "merge",
            "--quiet",
            "--no-ff",
            "--no-commit",
            "--allow-unrelated-histories",
            theirs,
        ])?;
        if !output.ok && self.commit_id("MERGE_HEAD")?.is_none() {
            return Err(output.failure());
        }
        match self.finish_merge(merged, choices) {
            Ok(undecided) if undecided.is_empty() => Ok(undecided),
            stopped => {
                let _ = self.git.run(&["merge", "--abort"]);
                stopped
            }
        }
    }

    fn finish_merge(
        &self,
        merged: &[Merged],
        choices: &BTreeMap<String, Side>,
    ) -> Answer<Vec<Undecided>> {
        for Merged { path, text, .. } in merged {
            let safe = inside(path)?;
            reject_symlinks(self.root, Path::new(safe))?;
            let file = self.root.join(safe);
            std::fs::write(file, text)?;
            self.git.run(&["add", "--", safe])?;
        }
        let mut undecided = Vec::new();
        for (path, [ours, theirs]) in self.unmerged()? {
            let side = choices.get(&path);
            let kept = match side {
                Some(Side::Ours) => ours,
                Some(Side::Theirs) => theirs,
                None => {
                    undecided.push(Undecided { path, ours, theirs });
                    continue;
                }
            };
            if kept {
                let flag = if side == Some(&Side::Ours) {
                    "--ours"
                } else {
                    "--theirs"
                };
                self.git.run(&["checkout", "--quiet", flag, "--", &path])?;
                self.git.run(&["add", "--", &path])?;
            } else {
                self.git
                    .run(&["rm", "--quiet", "--force", "--ignore-unmatch", "--", &path])?;
            }
        }
        if !undecided.is_empty() {
            return Ok(undecided);
        }
        self.git
            .run(&["commit", "--quiet", "-m", "Merge the team's changes"])?;
        for Merged { path, text, cache } in merged {
            if let (Some(cache), Some(id)) = (cache, design_id(text)) {
                // Only a list of what to decide: a merge that is done never fails over it.
                let _ = crate::files::forma::write_cache(&self.root.join(path), &id, cache);
            }
        }
        Ok(undecided)
    }

    /// Files still in two versions, with whether each side has one.
    fn unmerged(&self) -> Answer<BTreeMap<String, [bool; 2]>> {
        let output = self.git.run(&["ls-files", "--unmerged", "-z"])?;
        let mut files: BTreeMap<String, [bool; 2]> = BTreeMap::new();
        for entry in entries(&output.stdout) {
            let Some((about, path)) = entry.split_once('\t') else {
                continue;
            };
            let sides = files.entry(path.to_owned()).or_default();
            match about.rsplit(' ').next() {
                Some("2") => sides[0] = true,
                Some("3") => sides[1] = true,
                _ => {}
            }
        }
        Ok(files)
    }

    pub fn push(&self) -> Answer<()> {
        self.settled()?;
        let Some((remote, name)) = self.target()? else {
            return Err(Failure::from(
                "This folder is not on GitHub yet.".to_owned(),
            ));
        };
        if self.commit_id("HEAD")?.is_none() {
            return Ok(());
        }
        let refspec = format!("HEAD:refs/heads/{name}");
        self.git
            .run(&["push", "--quiet", "--set-upstream", "--", &remote, &refspec])?;
        Ok(())
    }

    /// Ties the folder to a repository, making it one of Git's first where it is not yet.
    pub fn connect(&self, address: &str) -> Answer<()> {
        if self.git.ask(&["rev-parse", "--git-dir"])?.is_none() {
            self.git.run(&["init", "--quiet"])?;
            self.git.run(&["symbolic-ref", "HEAD", "refs/heads/main"])?;
        }
        let verb = if self.address()?.is_some() {
            "set-url"
        } else {
            "add"
        };
        self.git.run(&["remote", verb, "origin", address])?;
        // A repository made on GitHub's site may name its branch otherwise.
        let head = self.git.run(&["ls-remote", "--symref", "origin", "HEAD"])?;
        let text = head.text();
        let named = text
            .lines()
            .find_map(|line| line.strip_prefix("ref: refs/heads/")?.split('\t').next());
        if let (Some(name), None) = (named, self.commit_id("HEAD")?) {
            let whole = format!("refs/heads/{name}");
            self.git.run(&["symbolic-ref", "HEAD", &whole])?;
        }
        Ok(())
    }
}

fn design_id(text: &str) -> Option<String> {
    #[derive(Deserialize)]
    struct Named {
        id: String,
    }
    serde_json::from_str::<Named>(text)
        .ok()
        .map(|named| named.id)
}

/// A GitHub address as people paste it, or any other Git address that names a computer.
pub fn read_address(text: &str) -> Answer<String> {
    let text = text.trim().trim_end_matches('/');
    let plain = !text.is_empty()
        && !text.contains('\\')
        && !text.chars().any(|c| c.is_whitespace() || c.is_control());
    let part = |name: &str| {
        !name.is_empty()
            && !name.starts_with(['-', '.'])
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    let github = text
        .strip_prefix("https://")
        .or_else(|| text.strip_prefix("http://"))
        .unwrap_or(text);
    let github = github.strip_prefix("www.").unwrap_or(github);
    let short = github.strip_prefix("github.com/").or_else(|| {
        let pair = !text.contains([':', '@']) && text.matches('/').count() == 1;
        pair.then_some(text)
    });
    if let Some(rest) = short.filter(|_| plain) {
        // A link to a page inside the repository names it in its first two parts.
        let rest = rest.split(['?', '#']).next().unwrap_or(rest);
        let mut parts = rest.split('/');
        if let (Some(owner), Some(name)) = (parts.next(), parts.next()) {
            let name = name.strip_suffix(".git").unwrap_or(name);
            if part(owner) && part(name) {
                return Ok(format!("https://github.com/{owner}/{name}.git"));
            }
        }
    } else if plain && text.starts_with("https://") && text.len() > 12 {
        return Ok(text.to_owned());
    } else if plain {
        let host = if let Some(rest) = text.strip_prefix("ssh://") {
            let authority = rest.split('/').next().unwrap_or("");
            let host = authority.rsplit('@').next().unwrap_or("");
            (!host.is_empty() && !host.starts_with('-')).then_some(host)
        } else if let Some((who, path)) = text.split_once(':') {
            let host = who.rsplit('@').next().unwrap_or("");
            (who.contains('@') && !path.is_empty() && !host.is_empty() && !host.starts_with('-'))
                .then_some(host)
        } else {
            None
        };
        if host.is_some() {
            return Ok(text.to_owned());
        }
    }
    Err(Failure::new(
        Problem::Other,
        "That is not a repository address. It looks like https://github.com/name/project.",
    ))
}

/// Copies a repository into a new folder inside `parent`.
pub fn clone(parent: &Path, address: &str, token: Option<String>) -> Answer<PathBuf> {
    let without_query = address.split(['?', '#']).next().unwrap_or(address);
    let name = without_query
        .rsplit(['/', ':'])
        .next()
        .map(|name| name.strip_suffix(".git").unwrap_or(name))
        .filter(|name| {
            !name.is_empty()
                && !name.starts_with(['.', '-'])
                && name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        })
        .ok_or_else(|| Failure::from("the address names no project".to_owned()))?;
    let folder = parent.join(name);
    if folder.exists() {
        return Err(Failure::new(
            Problem::Other,
            format!("There is already a folder named {name} there. Choose another place, or open the design from it."),
        ));
    }
    Git::with_token(parent, token).run(&["clone", "--quiet", "--", address, name])?;
    Ok(folder)
}

/// The designs in a folder, by path.
pub fn designs(root: &Path) -> Answer<Vec<PathBuf>> {
    let output = Git::at(root).run(&["ls-files", "-z"])?;
    Ok(entries(&output.stdout)
        .filter(|path| is_design(path))
        .map(|path| root.join(path))
        .filter(|path| std::fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_file()))
        .collect())
}
