//! Two copies of one project and the repository between them, on real Git.

use super::project::{
    clone, designs, locate, read_address, root_of, ChangedFile, FileState, Merged, Project, Side,
    Undecided,
};
use super::{git::Git, git::Problem, own_folder};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

struct Team {
    folder: PathBuf,
}

impl Drop for Team {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.folder);
    }
}

fn team(name: &str) -> Team {
    let folder = std::env::temp_dir().join(format!("forma-sync-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(folder.join("ada")).unwrap();
    Git::at(&folder)
        .run(&[
            "init",
            "--quiet",
            "--bare",
            "--initial-branch=main",
            "shared",
        ])
        .unwrap();
    Team { folder }
}

impl Team {
    fn shared(&self) -> String {
        self.folder.join("shared").to_string_lossy().into_owned()
    }

    /// Ada's folder on GitHub with one design, and Ben's copy of it.
    fn both(&self) -> (PathBuf, PathBuf) {
        let ada = self.folder.join("ada");
        write(&ada, "a.forma", "one");
        write(&ada, "logo.txt", "logo");
        let project = Project::open(&ada, None);
        project.connect(&self.shared()).unwrap();
        project.sign("Ada", "ada@example.com").unwrap();
        commit(&project, &["a.forma", "logo.txt"]);
        project.push().unwrap();
        std::fs::create_dir(self.folder.join("ben")).unwrap();
        let ben = clone(&self.folder.join("ben"), &self.shared(), None).unwrap();
        Project::open(&ben, None)
            .sign("Ben", "ben@example.com")
            .unwrap();
        (ada, ben)
    }
}

fn design(text: &str) -> String {
    format!("{{\"id\":\"abc\",\"text\":\"{text}\"}}\n")
}

fn write(folder: &Path, name: &str, text: &str) {
    let text = if name.ends_with(".forma") {
        design(text)
    } else {
        text.to_owned()
    };
    std::fs::write(folder.join(name), text).unwrap();
}

fn read(folder: &Path, name: &str) -> String {
    std::fs::read_to_string(folder.join(name)).unwrap()
}

fn commit(project: &Project<'_>, paths: &[&str]) {
    let paths: Vec<String> = paths.iter().map(|path| (*path).to_owned()).collect();
    project.commit(&paths, "Work").unwrap();
}

/// What the panel's Sync does, with the app's merge standing in.
fn sync(project: &Project<'_>, merged: &str, choices: &[(&str, Side)]) -> Vec<Undecided> {
    project.fetch().unwrap();
    let incoming = project.incoming().unwrap();
    if incoming.behind > 0 {
        let files: Vec<Merged> = incoming
            .clashes
            .into_iter()
            .map(|clash| Merged {
                path: clash.path,
                text: design(merged),
                cache: Some("{}".to_owned()),
            })
            .collect();
        let choices: BTreeMap<String, Side> = choices
            .iter()
            .map(|(path, side)| ((*path).to_owned(), *side))
            .collect();
        let left = project
            .merge(
                incoming.ours.as_deref(),
                &incoming.theirs.unwrap(),
                &files,
                &choices,
            )
            .unwrap();
        if !left.is_empty() {
            return left;
        }
    }
    project.push().unwrap();
    Vec::new()
}

#[test]
fn shares_a_folder_and_brings_back_what_others_did() {
    let team = team("share");
    let (ada, ben) = team.both();
    assert_eq!(designs(&ben).unwrap(), [ben.join("a.forma")]);
    assert!(read(&ben, ".gitattributes").contains("merge=forma"));
    let (ada, ben) = (Project::open(&ada, None), Project::open(&ben, None));
    write(ben.root, "a.forma", "two");
    commit(&ben, &["a.forma"]);
    assert_eq!(ben.status().unwrap().ahead, 1);
    assert!(sync(&ben, "", &[]).is_empty());
    assert_eq!(ben.status().unwrap().ahead, 0);
    ada.fetch().unwrap();
    assert_eq!(ada.status().unwrap().behind, 1);
    assert!(sync(&ada, "", &[]).is_empty());
    assert_eq!(read(ada.root, "a.forma"), design("two"));
    assert_eq!(ada.status().unwrap().branch.as_deref(), Some("main"));
}

#[test]
fn merges_a_design_both_changed_with_what_the_app_made_of_it() {
    let team = team("merge");
    let (ada, ben) = team.both();
    let (ada, ben) = (Project::open(&ada, None), Project::open(&ben, None));
    // Each side's history of one design, which keeps both sides' lines.
    for (project, name) in [(&ada, "ada"), (&ben, "ben")] {
        std::fs::create_dir_all(project.root.join(".forma/history/abc")).unwrap();
        write(
            project.root,
            ".forma/history/abc/here.jsonl",
            &format!("{name}\n"),
        );
        write(project.root, "a.forma", name);
        commit(project, &["a.forma", ".forma/history/abc/here.jsonl"]);
    }
    sync(&ada, "", &[]);
    assert_eq!(ben.push().unwrap_err().code, Problem::Behind);
    ben.fetch().unwrap();
    let clashes = ben.incoming().unwrap().clashes;
    assert_eq!(clashes.len(), 1);
    assert_eq!(clashes[0].base, design("one"));
    assert_eq!(clashes[0].ours, design("ben"));
    assert_eq!(clashes[0].theirs, design("ada"));
    assert!(sync(&ben, "both", &[]).is_empty());
    assert_eq!(read(ben.root, "a.forma"), design("both"));
    assert_eq!(read(ben.root, ".forma/cache/abc.json"), "{}");
    let history = read(ben.root, ".forma/history/abc/here.jsonl");
    assert!(history.contains("ada") && history.contains("ben"));
    sync(&ada, "", &[]);
    assert_eq!(read(ada.root, "a.forma"), design("both"));
}

#[test]
fn asks_about_other_files_and_changes_nothing_until_told() {
    let team = team("ask");
    let (ada, ben) = team.both();
    let (ada, ben) = (Project::open(&ada, None), Project::open(&ben, None));
    write(ada.root, "logo.txt", "ada");
    std::fs::remove_file(ada.root.join("a.forma")).unwrap();
    commit(&ada, &["logo.txt", "a.forma"]);
    sync(&ada, "", &[]);
    write(ben.root, "logo.txt", "ben");
    write(ben.root, "a.forma", "ben");
    commit(&ben, &["logo.txt", "a.forma"]);
    let left = sync(&ben, "", &[("logo.txt", Side::Theirs)]);
    assert_eq!(
        left,
        [Undecided {
            path: "a.forma".to_owned(),
            ours: true,
            theirs: false
        }]
    );
    assert_eq!(read(ben.root, "logo.txt"), "ben");
    assert!(ben.status().unwrap().files.is_empty());
    let choices = [("logo.txt", Side::Theirs), ("a.forma", Side::Theirs)];
    assert!(sync(&ben, "", &choices).is_empty());
    assert_eq!(read(ben.root, "logo.txt"), "ada");
    assert!(!ben.root.join("a.forma").exists());
}

#[test]
fn commits_only_the_files_named() {
    let team = team("only");
    let (ada, _) = team.both();
    let project = Project::open(&ada, None);
    std::fs::create_dir(ada.join("in")).unwrap();
    let place = locate(&ada.join("in/b.forma")).unwrap().unwrap();
    assert_eq!(place.path, "in/b.forma");
    write(&ada, "a.forma", "two");
    write(&ada, ".env", "secret");
    write(&ada, "staged.txt", "elsewhere");
    Git::at(&ada).run(&["add", "staged.txt"]).unwrap();
    std::fs::remove_file(ada.join("logo.txt")).unwrap();
    commit(&project, &["a.forma", "logo.txt"]);
    let left = project.status().unwrap().files;
    let file = |path: &str| ChangedFile {
        path: path.to_owned(),
        state: FileState::New,
    };
    assert_eq!(left, [file("staged.txt"), file(".env")]);
    for path in ["../x", ".git/config", "a/../../x", "/etc/passwd", "C:/x"] {
        assert!(project.commit(&[path.to_owned()], "x").is_err(), "{path}");
    }
}

#[test]
fn keeps_files_left_out_that_the_team_changed_too() {
    let team = team("blocked");
    let (ada, ben) = team.both();
    let (ada, ben) = (Project::open(&ada, None), Project::open(&ben, None));
    write(ada.root, "logo.txt", "ada");
    commit(&ada, &["logo.txt"]);
    sync(&ada, "", &[]);
    write(ben.root, "logo.txt", "not committed");
    ben.fetch().unwrap();
    let incoming = ben.incoming().unwrap();
    let theirs = incoming.theirs.unwrap();
    let failure = ben
        .merge(incoming.ours.as_deref(), &theirs, &[], &BTreeMap::new())
        .unwrap_err();
    assert_eq!(failure.code, Problem::Blocked);
    assert_eq!(read(ben.root, "logo.txt"), "not committed");
}

#[test]
fn joins_a_folder_to_a_repository_that_already_has_files() {
    let team = team("join");
    team.both();
    Git::at(Path::new(&team.shared()))
        .run(&["branch", "-m", "main", "trunk"])
        .unwrap();
    let late = team.folder.join("late");
    std::fs::create_dir(&late).unwrap();
    write(&late, "b.forma", "late");
    assert_eq!(root_of(&late.join("b.forma")).unwrap(), None);
    let project = Project::open(&late, None);
    project.connect(&team.shared()).unwrap();
    project.sign("Cy", "cy@example.com").unwrap();
    commit(&project, &["b.forma"]);
    let left = sync(&project, "", &[(".gitattributes", Side::Ours)]);
    assert!(left.is_empty(), "{left:?}");
    assert_eq!(project.status().unwrap().branch.as_deref(), Some("trunk"));
    assert!(late.join("a.forma").exists() && late.join("b.forma").exists());
}

#[test]
fn reads_addresses_as_people_paste_them() {
    let github = "https://github.com/YasiruRF/praxis-forma.git";
    for text in [
        "YasiruRF/praxis-forma",
        "github.com/YasiruRF/praxis-forma",
        " https://github.com/YasiruRF/praxis-forma/ ",
        "https://www.github.com/YasiruRF/praxis-forma/tree/main/x?y#z",
        github,
    ] {
        assert_eq!(read_address(text).unwrap(), github, "{text}");
    }
    for text in [
        "git@github.com:a/b.git",
        "ssh://git@host/a",
        "https://gitlab.com/a/b",
    ] {
        assert_eq!(read_address(text).unwrap(), text);
    }
    for text in [
        "",
        "--upload-pack=x",
        "ext::sh -c x",
        "/etc",
        "-a/b",
        "file:///x",
        "a b/c",
        "a",
        "https://evil.example/a/x\\..\\..\\out",
        "ssh://user@-oProxyCommand=evil/repo",
        "user@-oProxyCommand=evil:repo",
    ] {
        assert!(read_address(text).is_err(), "{text}");
    }
}

#[test]
fn rejects_option_like_sign_values_and_remotes_and_symlinks() {
    let team = team("hardened");
    let (ada, _) = team.both();
    let project = Project::open(&ada, None);
    assert!(project.sign("Ada\n", "ada@example.com").is_err());
    assert!(project.sign("", "ada@example.com").is_err());
    assert!(project.sign("--unset", "ada@example.com").is_ok());
    // Must stay local config, never unsetting or passing options.
    assert_eq!(
        Git::at(&ada)
            .ask(&["config", "--local", "user.name"])
            .unwrap()
            .as_deref(),
        Some("--unset")
    );
    assert!(clone(&team.folder, "https://evil.example/a/x\\..\\out", None).is_err());
    #[cfg(unix)]
    {
        let outside = team.folder.join("outside.txt");
        std::fs::write(&outside, "keep").unwrap();
        let attr = ada.join(".gitattributes");
        let _ = std::fs::remove_file(&attr);
        std::os::unix::fs::symlink(&outside, &attr).unwrap();
        assert!(project.commit(&["a.forma".to_owned()], "test").is_err());
        assert_eq!(std::fs::read_to_string(&outside).unwrap(), "keep");
    }
}

#[test]
fn keeps_whole_home_folders_off_github() {
    let home = PathBuf::from("/home/me");
    let shared = [home.clone()];
    assert!(own_folder(&home.join("a.forma"), &shared).is_err());
    assert!(own_folder(Path::new("/a.forma"), &shared).is_err());
    assert!(own_folder(&home.join("posters/a.forma"), &shared).is_ok());
}
