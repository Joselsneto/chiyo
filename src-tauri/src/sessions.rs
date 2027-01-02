//! Finds a project's sessions. Claude Code's are found here, Codex's in `codex.rs`.
//! Interpreting the lines is the job of `src/providers`.

use crate::{codex, shell};
use serde::Serialize;
use std::{
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const MAX_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// The whole screen waits for this answer, and there is a fallback without it.
const AGENTS_TIMEOUT: Duration = Duration::from_secs(3);
/// Per provider.
pub const MAX_SESSIONS: usize = 12;
/// A single tool result can take up hundreds of KB.
/// If the first size does not catch complete lines, try the next one.
const TAIL_SIZES: [u64; 2] = [256 * 1024, FURTHER];
const FURTHER: u64 = 8 * 1024 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RawSession {
    pub provider: &'static str,
    pub id: String,
    pub cwd: String,
    pub file: PathBuf,
    pub modified_ms: u64,
    pub subagent_modified_ms: Option<u64>,
    pub lines: Vec<String>,
}

/// A provider that is not installed, or cannot be read, just has no sessions.
pub fn read(home: &Path, project: &str) -> Vec<RawSession> {
    let cwds = worktrees(project);
    let mut sessions = read_claude(&claude_projects_dir(home), &cwds);
    sessions.extend(codex::read(&codex::sessions_dir(home), &cwds));
    sessions
}

/// What Claude Code says its running sessions are doing, in its own JSON.
/// Runs from the home folder because the answer covers all projects.
pub fn read_claude_agents(home: &Path) -> Result<String, String> {
    let home = home.to_string_lossy();
    let output = shell::run_within(AGENTS_TIMEOUT, "claude", &["agents", "--json"], &home)?;
    if output.ok {
        Ok(output.stdout)
    } else {
        Err(output.stderr)
    }
}

fn claude_projects_dir(home: &Path) -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map_or_else(|| home.join(".claude"), PathBuf::from)
        .join("projects")
}

fn read_claude(claude_projects: &Path, cwds: &[String]) -> Vec<RawSession> {
    let mut found: Vec<(SystemTime, PathBuf, String)> = Vec::new();
    for cwd in cwds {
        for (modified, file) in session_files(&claude_projects.join(folder_name(cwd))) {
            found.push((modified, file, cwd.clone()));
        }
    }
    found.sort_by_key(|(modified, ..)| std::cmp::Reverse(*modified));
    found.truncate(MAX_SESSIONS);

    found
        .into_iter()
        .filter_map(|(modified, file, cwd)| {
            Some(RawSession {
                provider: "claude-code",
                id: file.file_stem()?.to_string_lossy().into_owned(),
                cwd,
                modified_ms: millis(modified),
                subagent_modified_ms: latest_subagent(&file).map(millis),
                // The file may vanish between listing and reading. If so, skip it.
                lines: tail(&file).ok()?,
                file,
            })
        })
        .collect()
}

/// Each worktree is a different folder to the providers, so agents working in
/// parallel only show up if all of them are read.
fn worktrees(project: &str) -> Vec<String> {
    let listed = shell::run("git", &["worktree", "list", "--porcelain"], project)
        .map(|output| parse_worktrees(&output.stdout))
        .unwrap_or_default();
    let mut paths = vec![project.to_string()];
    paths.extend(listed.into_iter().filter(|path| path != project));
    paths
}

fn parse_worktrees(porcelain: &str) -> Vec<String> {
    porcelain
        .lines()
        .filter_map(|line| line.strip_prefix("worktree "))
        .map(str::to_string)
        .collect()
}

/// `/Users/me/my.app` becomes `-Users-me-my-app`.
fn folder_name(cwd: &str) -> String {
    cwd.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

pub fn session_files(dir: &Path) -> Vec<(SystemTime, PathBuf)> {
    files_with_time(dir)
        .filter(|(modified, _)| modified.elapsed().unwrap_or_default() < MAX_AGE)
        .collect()
}

fn latest_subagent(session: &Path) -> Option<SystemTime> {
    files_with_time(&session.with_extension("").join("subagents"))
        .map(|(modified, _)| modified)
        .max()
}

fn files_with_time(dir: &Path) -> impl Iterator<Item = (SystemTime, PathBuf)> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "jsonl"))
        .filter_map(|entry| Some((entry.metadata().ok()?.modified().ok()?, entry.path())))
}

pub fn tail(file: &Path) -> std::io::Result<Vec<String>> {
    let mut lines = Vec::new();
    for size in TAIL_SIZES {
        lines = tail_of(file, size)?;
        if lines.len() > 1 {
            break;
        }
    }
    Ok(lines)
}

/// For when the lines from `tail` were not enough. Only the screen can tell, because it is the
/// one that understands them.
pub fn read_further(file: &Path) -> Result<Vec<String>, String> {
    tail_of(file, FURTHER).map_err(|e| e.to_string())
}

fn tail_of(file: &Path, size: u64) -> std::io::Result<Vec<String>> {
    let mut file = File::open(file)?;
    let length = file.metadata()?.len();
    let start = length.saturating_sub(size);
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    let text = String::from_utf8_lossy(&bytes);
    Ok(text
        .lines()
        // When starting mid-file, the first line comes in cut off.
        .skip(usize::from(start > 0))
        .filter(|line| !line.trim().is_empty())
        .map(str::to_string)
        .collect())
}

pub fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_name_follows_claude_code() {
        assert_eq!(folder_name("/Users/me/my.app"), "-Users-me-my-app");
    }

    #[test]
    fn reads_all_worktrees() {
        let text =
            "worktree /a\nHEAD 1\nbranch refs/heads/main\n\nworktree /a b\nHEAD 2\ndetached\n";
        assert_eq!(parse_worktrees(text), vec!["/a", "/a b"]);
    }

    #[test]
    fn drops_the_incomplete_first_line() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("s.jsonl");
        fs::write(&file, "first\nsecond\nthird\n").unwrap();
        assert_eq!(tail_of(&file, 15).unwrap(), vec!["second", "third"]);
        assert_eq!(tail_of(&file, 999).unwrap().len(), 3);
    }

    #[test]
    fn huge_last_line_does_not_hide_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("s.jsonl");
        let huge = "x".repeat(600 * 1024);
        fs::write(&file, format!("before\n{huge}\n")).unwrap();
        assert_eq!(tail(&file).unwrap().len(), 2);
    }

    #[test]
    fn reading_further_reaches_what_metadata_pushed_away() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("s.jsonl");
        let metadata = "x".repeat(150 * 1024);
        fs::write(&file, format!("message\n{metadata}\n{metadata}\nlast\n")).unwrap();
        assert!(!tail(&file).unwrap().contains(&"message".to_string()));
        assert_eq!(read_further(&file).unwrap()[0], "message");
    }

    #[test]
    fn joins_session_and_subagent() {
        let claude = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let path = project.path().to_str().unwrap();
        let folder = claude.path().join(folder_name(path));
        fs::create_dir_all(folder.join("abc/subagents")).unwrap();
        fs::write(folder.join("abc.jsonl"), "{}\n").unwrap();
        fs::write(folder.join("abc/subagents/agent-1.jsonl"), "{}\n").unwrap();

        let sessions = read_claude(claude.path(), &worktrees(path));
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, "abc");
        assert!(sessions[0].subagent_modified_ms.is_some());
    }

    #[test]
    fn project_without_sessions_returns_empty_list() {
        let claude = tempfile::tempdir().unwrap();
        assert!(read_claude(claude.path(), &worktrees("/does/not/exist")).is_empty());
    }
}
