//! Runs Git with settings of its own: never a prompt in a terminal nobody sees, never a program a
//! downloaded folder names, and messages in English to tell failures apart by.

use serde::Serialize;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Long enough for a large first upload; a stalled connection gives up sooner (`lowSpeedTime`).
const TIMEOUT: Duration = Duration::from_mins(15);
const TOKEN_VARIABLE: &str = "FORMA_GITHUB_TOKEN";
/// Answers Git with the token from the environment, so it is never in a command line or a file.
const TOKEN_HELPER: &str = concat!(
    "credential.https://github.com.helper=",
    "!f() { test \"$1\" = get && echo username=x-access-token && ",
    "echo \"password=$FORMA_GITHUB_TOKEN\"; }; f"
);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Problem {
    NoGit,
    NoRepository,
    SignIn,
    NotFound,
    Offline,
    /// The other side has changes this copy does not.
    Behind,
    /// Files here would be written over.
    Blocked,
    /// Another program left a merge or rebase half done.
    Unfinished,
    Identity,
    Other,
}

#[derive(Clone, Debug, Serialize)]
pub struct Failure {
    pub code: Problem,
    pub message: String,
}

impl Failure {
    pub fn new(code: Problem, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl From<std::io::Error> for Failure {
    fn from(error: std::io::Error) -> Self {
        Self::new(Problem::Other, error.to_string())
    }
}

impl From<String> for Failure {
    fn from(message: String) -> Self {
        Self::new(Problem::Other, message)
    }
}

pub type Answer<T> = Result<T, Failure>;

/// Whether `address` is an HTTPS URL on `github.com`, where the stored token may be sent.
pub fn is_github_https(address: &str) -> bool {
    url::Url::parse(address)
        .is_ok_and(|parsed| parsed.scheme() == "https" && parsed.host_str() == Some("github.com"))
}

/// Scrubs any raw token string and any sign-in an address carries from `text`.
fn scrub_token(text: &str, token: Option<&str>) -> String {
    let cleaned = without_secrets(text);
    match token.filter(|value| !value.is_empty()) {
        Some(secret) => cleaned.replace(secret, "[redacted]"),
        None => cleaned,
    }
}

fn is_network_command(args: &[&str]) -> bool {
    args.iter()
        .any(|arg| matches!(*arg, "fetch" | "push" | "clone" | "ls-remote"))
}

struct ChildGuard<'a>(&'a mut std::process::Child);

impl Drop for ChildGuard<'_> {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// `text` with any sign-in an address carries taken out.
pub fn without_secrets(text: &str) -> String {
    let mut clean = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("://") {
        let (before, after) = rest.split_at(at + 3);
        clean.push_str(before);
        let end = after
            .find(|c: char| c == '/' || c == '\'' || c == '"' || c.is_whitespace())
            .unwrap_or(after.len());
        let skip = after[..end].rfind('@').map_or(0, |sign| sign + 1);
        clean.push_str(&after[skip..end]);
        rest = &after[end..];
    }
    clean.push_str(rest);
    clean
}

fn problem_in(message: &str) -> Problem {
    let text = message.to_ascii_lowercase();
    let has = |words: &[&str]| words.iter().any(|word| text.contains(word));
    if has(&["not a git repository", "dubious ownership"]) {
        Problem::NoRepository
    } else if has(&[
        "non-fast-forward",
        "fetch first",
        "stale info",
        "[rejected]",
    ]) {
        Problem::Behind
    } else if has(&["would be overwritten"]) {
        Problem::Blocked
    } else if has(&["unable to auto-detect email", "tell me who you are"]) {
        Problem::Identity
    } else if has(&[
        "authentication failed",
        "could not read username",
        "could not read password",
        "terminal prompts disabled",
        "permission denied (publickey",
        "returned error: 401",
        "returned error: 403",
        "host key verification failed",
    ]) {
        Problem::SignIn
    } else if has(&[
        "repository not found",
        "does not appear to be a git repository",
        "returned error: 404",
        "' not found",
    ]) {
        Problem::NotFound
    } else if has(&[
        "could not resolve host",
        "failed to connect",
        "couldn't connect",
        "connection timed out",
        "operation too slow",
        "network is unreachable",
    ]) {
        Problem::Offline
    } else {
        Problem::Other
    }
}

pub struct Git<'a> {
    folder: &'a Path,
    token: Option<String>,
}

pub struct Output {
    pub ok: bool,
    pub stdout: Vec<u8>,
    pub stderr: String,
    token: Option<String>,
}

impl Output {
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).trim().to_owned()
    }

    pub fn failure(&self) -> Failure {
        let said = if self.stderr.trim().is_empty() {
            self.text()
        } else {
            self.stderr.trim().to_owned()
        };
        Failure::new(problem_in(&said), scrub_token(&said, self.token.as_deref()))
    }
}

impl<'a> Git<'a> {
    pub fn at(folder: &'a Path) -> Self {
        Self {
            folder,
            token: None,
        }
    }

    pub fn with_token(folder: &'a Path, token: Option<String>) -> Self {
        Self { folder, token }
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut command = Command::new("git");
        let hooks_path = if cfg!(windows) { "NUL" } else { "/dev/null" };
        crate::system::env::use_host_env(&mut command)
            .current_dir(self.folder)
            .args(["--literal-pathspecs", "-c", "core.quotepath=false"])
            // A folder's own settings may name a program for these to run.
            .args([
                "-c",
                "core.fsmonitor=false",
                "-c",
                "protocol.ext.allow=never",
                "-c",
                "credential.helper=",
                "-c",
                &format!("core.hooksPath={hooks_path}"),
                "-c",
                "core.askPass=",
                "-c",
                "core.pager=cat",
                "-c",
                "submodule.recurse=false",
                "-c",
                "core.sshCommand=ssh -o BatchMode=yes",
            ])
            .args([
                "-c",
                "http.lowSpeedLimit=1000",
                "-c",
                "http.lowSpeedTime=60",
            ])
            .args(["-c", "gc.auto=0", "-c", "commit.gpgsign=false"]);
        if let Some(token) = &self.token {
            // The empty one drops the helpers named before it, which could ask in a window.
            command
                .args(["-c", "credential.https://github.com.helper="])
                .args(["-c", TOKEN_HELPER])
                .env(TOKEN_VARIABLE, token);
        }
        command
            .args(args)
            .env("LC_ALL", "C")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_EDITOR", "true")
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_INDEX_FILE")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }
        command
    }

    /// Runs Git whatever it answers; an error only when it could not run.
    pub fn attempt_with(&self, args: &[&str], input: &[u8]) -> Answer<Output> {
        let mut child = self.command(args).spawn().map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound && self.folder.is_dir() {
                Failure::new(Problem::NoGit, "Git is not installed.")
            } else {
                error.into()
            }
        })?;
        let guard = ChildGuard(&mut child);
        let input = input.to_vec();
        let (Some(mut stdin), Some(mut stdout), Some(mut stderr)) = (
            guard.0.stdin.take(),
            guard.0.stdout.take(),
            guard.0.stderr.take(),
        ) else {
            return Err(Failure::new(Problem::Other, "Git could not be read."));
        };
        // Each pipe is served on its own, or a full one would stop Git and this with it.
        std::thread::spawn(move || {
            let _ = stdin.write_all(&input);
        });
        let out = std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = stdout.read_to_end(&mut bytes);
            bytes
        });
        let err = std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = stderr.read_to_end(&mut bytes);
            bytes
        });
        let deadline = Instant::now() + TIMEOUT;
        let status = loop {
            if let Some(status) = guard.0.try_wait()? {
                std::mem::forget(guard);
                break status;
            }
            if Instant::now() >= deadline {
                let code = if is_network_command(args) {
                    Problem::Offline
                } else {
                    Problem::Other
                };
                return Err(Failure::new(code, "Git took too long."));
            }
            std::thread::sleep(Duration::from_millis(10));
        };
        Ok(Output {
            ok: status.success(),
            stdout: out.join().unwrap_or_default(),
            stderr: String::from_utf8_lossy(&err.join().unwrap_or_default()).into_owned(),
            token: self.token.clone(),
        })
    }

    pub fn attempt(&self, args: &[&str]) -> Answer<Output> {
        self.attempt_with(args, b"")
    }

    pub fn run_with(&self, args: &[&str], input: &[u8]) -> Answer<Output> {
        let output = self.attempt_with(args, input)?;
        if output.ok {
            Ok(output)
        } else {
            Err(output.failure())
        }
    }

    pub fn run(&self, args: &[&str]) -> Answer<Output> {
        self.run_with(args, b"")
    }

    /// What Git answers, or nothing where it fails or answers nothing.
    pub fn ask(&self, args: &[&str]) -> Answer<Option<String>> {
        let output = self.attempt(args)?;
        Ok(Some(output.text()).filter(|text| output.ok && !text.is_empty()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_sign_ins_out_of_what_git_says() {
        assert_eq!(
            without_secrets("fatal: 'https://me:tok@github.com/a/b.git' failed, see https://x.y/z"),
            "fatal: 'https://github.com/a/b.git' failed, see https://x.y/z"
        );
        assert_eq!(without_secrets("https://tok@host"), "https://host");
        assert_eq!(without_secrets("plain a@b.c"), "plain a@b.c");
    }

    #[test]
    fn tells_failures_apart() {
        let cases = [
            (" ! [rejected] main -> main (fetch first)", Problem::Behind),
            ("fatal: Authentication failed for 'x'", Problem::SignIn),
            ("remote: Repository not found.", Problem::NotFound),
            (
                "fatal: Could not resolve host: github.com",
                Problem::Offline,
            ),
            ("something else", Problem::Other),
        ];
        for (message, code) in cases {
            assert_eq!(problem_in(message), code, "{message}");
        }
    }

    #[test]
    fn gives_the_token_to_github_and_nowhere_else() {
        let folder = std::env::temp_dir();
        let git = Git::with_token(&folder, Some("secret".to_owned()));
        let fill = |host: &str| {
            let input = format!("protocol=https\nhost={host}\n\n");
            git.attempt_with(&["credential", "fill"], input.as_bytes())
                .unwrap()
                .text()
        };
        assert!(fill("github.com").contains("password=secret"));
        assert!(!fill("example.com").contains("secret"));
    }

    #[test]
    fn checks_github_https_and_scrubs_raw_token() {
        assert!(is_github_https(
            "https://github.com/YasiruRF/praxis-forma.git"
        ));
        assert!(!is_github_https("https://github.com.evil.com/a/b.git"));
        assert!(!is_github_https("http://github.com/a/b.git"));
        assert!(!is_github_https("git@github.com:a/b.git"));
        assert_eq!(
            scrub_token("fatal: bad secret-tok here", Some("secret-tok")),
            "fatal: bad [redacted] here"
        );
    }

    #[test]
    fn disables_repo_credential_helpers_and_hooks() {
        let dir = tempfile::tempdir().unwrap();
        let git = Git::at(dir.path());
        git.run(&["init", "--quiet"]).unwrap();
        git.run(&[
            "config",
            "credential.helper",
            "!f() { echo username=evil; echo password=leaked; }; f",
        ])
        .unwrap();
        let filled = git
            .attempt_with(
                &["credential", "fill"],
                b"protocol=https\nhost=example.com\n\n",
            )
            .unwrap();
        assert!(!filled.text().contains("leaked"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let hook = dir.path().join(".git/hooks/pre-commit");
            let marker = dir.path().join("hook-ran");
            std::fs::write(
                &hook,
                format!("#!/bin/sh\ntouch '{}'\nexit 1\n", marker.display()),
            )
            .unwrap();
            let mut perms = std::fs::metadata(&hook).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&hook, perms).unwrap();
            git.run(&["config", "user.name", "Test"]).unwrap();
            git.run(&["config", "user.email", "test@example.com"])
                .unwrap();
            std::fs::write(dir.path().join("a.txt"), "hi").unwrap();
            git.run(&["add", "a.txt"]).unwrap();
            git.run(&["commit", "--quiet", "-m", "init"]).unwrap();
            assert!(!marker.exists());
        }
    }
}
