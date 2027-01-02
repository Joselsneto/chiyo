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

/// How far back to look for sessions.
#[derive(Clone, Copy)]
pub struct Reach {
    max_age: Duration,
    /// Per provider.
    pub max_sessions: usize,
    /// Whether the end of each file comes along. Otherwise the screen asks for one at a time.
    with_tail: bool,
}

impl Reach {
    fn includes(self, modified: SystemTime) -> bool {
        modified.elapsed().unwrap_or_default() < self.max_age
    }

    pub fn tail(self, file: &Path) -> std::io::Result<Vec<String>> {
        if self.with_tail {
            tail(file)
        } else {
            Ok(Vec::new())
        }
    }
}

/// What the board needs. It is read every few seconds, for every project.
pub const RECENT: Reach = Reach {
    max_age: Duration::from_secs(7 * 24 * 60 * 60),
    max_sessions: 12,
    with_tail: true,
};
/// For one project, when the person asks to see it. Delivering the end of every file at once
/// was 24 MB in a real project, and froze the screen for over a second.
pub const HISTORY: Reach = Reach {
    max_age: Duration::MAX,
    max_sessions: 50,
    with_tail: false,
};
/// Where Claude Code creates its worktrees, inside the project.
const CLAUDE_WORKTREES: &str = "/.claude/worktrees/";
/// The whole screen waits for this answer, and there is a fallback without it.
const AGENTS_TIMEOUT: Duration = Duration::from_secs(3);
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
    /// Without its folder, a session can be read but not continued.
    pub cwd_exists: bool,
    pub file: PathBuf,
    pub modified_ms: u64,
    pub subagent_modified_ms: Option<u64>,
    pub lines: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub sessions: Vec<RawSession>,
    /// There are others, beyond the limit.
    pub has_more: bool,
}

impl Found {
    /// Looks for one session beyond the limit, which can mean opening many files.
    pub fn up_to(limit: usize, mut sessions: impl Iterator<Item = RawSession>) -> Self {
        Found {
            sessions: sessions.by_ref().take(limit).collect(),
            has_more: sessions.next().is_some(),
        }
    }
}

/// A provider that is not installed, or cannot be read, just has no sessions.
/// The ones whose id starts as one in `keep` come along even if they are not recent.
pub fn read(home: &Path, project: &str, keep: &[String]) -> Vec<RawSession> {
    let cwds = worktrees(project);
    let mut sessions = read_claude_for_board(&claude_projects_dir(home), project, &cwds, keep);
    let codex = codex::read(&codex::sessions_dir(home), &cwds, RECENT);
    sessions.extend(codex.take(RECENT.max_sessions));
    sessions
}

fn read_claude_for_board(
    claude_projects: &Path,
    project: &str,
    cwds: &[String],
    keep: &[String],
) -> Vec<RawSession> {
    let mut sessions = read_claude(claude_projects, cwds, RECENT, keep).sessions;
    let is_missing = |id: &String| !sessions.iter().any(|one| one.id.starts_with(id.as_str()));
    if keep.iter().any(is_missing) {
        let removed = removed_worktrees(claude_projects, project, cwds);
        let only_kept = Reach {
            max_sessions: 0,
            ..RECENT
        };
        sessions.extend(read_claude(claude_projects, &removed, only_kept, keep).sessions);
    }
    sessions
}

pub fn read_history(home: &Path, project: &str) -> Found {
    let mut cwds = worktrees(project);
    let removed = removed_worktrees(&claude_projects_dir(home), project, &cwds);
    cwds.extend(removed);
    let mut found = read_claude(&claude_projects_dir(home), &cwds, HISTORY, &[]);
    let codex = codex::read(&codex::sessions_dir(home), &cwds, HISTORY);
    let codex = Found::up_to(HISTORY.max_sessions, codex);
    found.sessions.extend(codex.sessions);
    found.has_more |= codex.has_more;
    found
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

fn read_claude(claude_projects: &Path, cwds: &[String], reach: Reach, keep: &[String]) -> Found {
    let is_kept = |file: &Path| {
        let id = file.file_stem().unwrap_or_default().to_string_lossy();
        keep.iter().any(|one| id.starts_with(one.as_str()))
    };
    let mut found: Vec<(SystemTime, PathBuf, String)> = Vec::new();
    for cwd in cwds {
        for (modified, file) in files_with_time(&claude_projects.join(folder_name(cwd))) {
            if reach.includes(modified) || is_kept(&file) {
                found.push((modified, file, cwd.clone()));
            }
        }
    }
    found.sort_by_key(|(modified, ..)| std::cmp::Reverse(*modified));
    let has_more = found.len() > reach.max_sessions;
    let mut place = 0..;
    found.retain(|(_, file, _)| place.next() < Some(reach.max_sessions) || is_kept(file));

    let sessions = found
        .into_iter()
        .filter_map(|(modified, file, cwd)| {
            Some(RawSession {
                provider: "claude-code",
                id: file.file_stem()?.to_string_lossy().into_owned(),
                cwd_exists: Path::new(&cwd).is_dir(),
                cwd,
                modified_ms: millis(modified),
                subagent_modified_ms: latest_subagent(&file).map(millis),
                // The file may vanish between listing and reading. If so, skip it.
                lines: reach.tail(&file).ok()?,
                file,
            })
        })
        .collect();
    Found { sessions, has_more }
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

/// Git forgets a worktree once it is deleted, but its sessions stay. Those Claude Code created are
/// inside the project, so the name of their sessions' folder is enough to recognize them.
/// That name lost the symbols, so the path may differ in them, but it leads to the same folder.
fn removed_worktrees(claude_projects: &Path, project: &str, known: &[String]) -> Vec<String> {
    let parent = format!("{project}{CLAUDE_WORKTREES}");
    let prefix = folder_name(&parent);
    let known: Vec<_> = known.iter().map(|cwd| folder_name(cwd)).collect();
    fs::read_dir(claude_projects)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|folder| !known.contains(folder))
        .filter_map(|folder| Some(format!("{parent}{}", folder.strip_prefix(&prefix)?)))
        .collect()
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

pub fn session_files(dir: &Path, reach: Reach) -> Vec<(SystemTime, PathBuf)> {
    files_with_time(dir)
        .filter(|(modified, _)| reach.includes(*modified))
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

        let sessions = read_claude(claude.path(), &worktrees(path), RECENT, &[]).sessions;
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, "abc");
        assert!(sessions[0].subagent_modified_ms.is_some());
        assert!(sessions[0].cwd_exists);
    }

    #[test]
    fn project_without_sessions_returns_empty_list() {
        let claude = tempfile::tempdir().unwrap();
        let found = read_claude(claude.path(), &worktrees("/does/not/exist"), HISTORY, &[]);
        assert!(found.sessions.is_empty());
        assert!(!found.has_more);
    }

    #[test]
    fn only_the_history_goes_beyond_a_week() {
        let claude = tempfile::tempdir().unwrap();
        let folder = claude.path().join("-game");
        fs::create_dir(&folder).unwrap();
        let file = File::create(folder.join("old.jsonl")).unwrap();
        file.set_modified(SystemTime::now() - Duration::from_secs(60 * 24 * 60 * 60))
            .unwrap();
        let count = |reach| {
            read_claude(claude.path(), &["/game".to_string()], reach, &[])
                .sessions
                .len()
        };
        assert_eq!((count(RECENT), count(HISTORY)), (0, 1));
    }

    #[test]
    fn what_a_factory_needs_comes_along_whatever_its_age_and_folder() {
        let claude = tempfile::tempdir().unwrap();
        let game = claude.path().join("-game");
        let gone = claude.path().join("-game--claude-worktrees-gone");
        let month_ago = SystemTime::now() - Duration::from_secs(30 * 24 * 60 * 60);
        for folder in [&game, &gone] {
            fs::create_dir(folder).unwrap();
            for id in ["kept", "other"] {
                let file = File::create(folder.join(format!("{id}-in-full.jsonl"))).unwrap();
                file.set_modified(month_ago).unwrap();
            }
        }
        fs::rename(gone.join("kept-in-full.jsonl"), gone.join("away.jsonl")).unwrap();
        for id in 0..RECENT.max_sessions + 1 {
            fs::write(game.join(format!("{id}.jsonl")), "{}\n").unwrap();
        }
        let read = |keep: &[&str]| {
            let keep: Vec<_> = keep.iter().map(|id| id.to_string()).collect();
            let cwds = ["/game".to_string()];
            let sessions = read_claude_for_board(claude.path(), "/game", &cwds, &keep);
            let older = sessions.into_iter().skip(RECENT.max_sessions);
            older.map(|one| one.id).collect::<Vec<_>>()
        };
        assert!(read(&[]).is_empty());
        assert_eq!(read(&["kept"]), ["kept-in-full"]);
        assert_eq!(read(&["kept", "away", "nowhere"]), ["kept-in-full", "away"]);
    }

    #[test]
    fn says_when_the_limit_left_sessions_out() {
        let claude = tempfile::tempdir().unwrap();
        let folder = claude.path().join("-game");
        fs::create_dir(&folder).unwrap();
        for (n, has_more) in [
            (HISTORY.max_sessions, false),
            (HISTORY.max_sessions + 1, true),
        ] {
            for id in 0..n {
                fs::write(folder.join(format!("{id}.jsonl")), "{}\n").unwrap();
            }
            let found = read_claude(claude.path(), &["/game".to_string()], HISTORY, &[]);
            assert_eq!(found.sessions.len(), HISTORY.max_sessions);
            assert_eq!(found.has_more, has_more);
        }
    }

    #[test]
    fn finds_removed_worktrees_of_this_project_only() {
        let claude = tempfile::tempdir().unwrap();
        for folder in [
            "-me-game",
            "-me-game--claude-worktrees-kept",
            "-me-game--claude-worktrees-gone-1",
            "-me-game-two--claude-worktrees-other",
            "-me-game-claude-worktrees",
        ] {
            fs::create_dir(claude.path().join(folder)).unwrap();
        }
        let known = ["/me/game", "/me/game/.claude/worktrees/kept"].map(str::to_string);
        assert_eq!(
            removed_worktrees(claude.path(), "/me/game", &known),
            vec!["/me/game/.claude/worktrees/gone-1"]
        );
    }
}
