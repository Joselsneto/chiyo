//! Finds a project's Codex session files and delivers the end of each one.
//! Interpreting the lines is the job of `src/providers/codex.ts`.

use crate::sessions::{RawSession, Reach, millis, session_files};
use serde::Deserialize;
use serde_json::Value;
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
};

/// The header carries the whole system prompt: tens of KB today. This is only a safety limit.
const MAX_HEADER: u64 = 1024 * 1024;

#[derive(Deserialize)]
struct Header {
    payload: Meta,
}

#[derive(Deserialize)]
struct Meta {
    id: String,
    cwd: String,
    #[serde(default)]
    source: Value,
}

impl Meta {
    /// Codex stores threads opened by another thread, or by itself, among the person's.
    /// They cannot be left for later: they would use up the places of the real sessions.
    fn is_child(&self) -> bool {
        self.source.get("subagent").is_some() || self.source.get("internal").is_some()
    }
}

pub fn sessions_dir(home: &Path) -> PathBuf {
    std::env::var_os("CODEX_HOME")
        .map_or_else(|| home.join(".codex"), PathBuf::from)
        .join("sessions")
}

/// The project is only known from inside the file, and a resumed session stays in the
/// folder of the day it was created. So every day is listed and the newest files are opened,
/// one at a time: whoever calls it stops when there is enough.
pub fn read<'a>(
    sessions: &Path,
    cwds: &'a [String],
    reach: Reach,
) -> impl Iterator<Item = RawSession> + use<'a> {
    let mut files: Vec<_> = children(sessions)
        .flat_map(|year| children(&year))
        .flat_map(|month| children(&month))
        .flat_map(|day| session_files(&day, reach))
        .collect();
    files.sort_by_key(|(modified, _)| std::cmp::Reverse(*modified));

    let mut seen = HashSet::new();
    files.into_iter().filter_map(move |(modified, file)| {
        let header = first_line(&file)?;
        let meta = serde_json::from_str::<Header>(&header).ok()?.payload;
        if meta.is_child() || !cwds.contains(&meta.cwd) {
            return None;
        }
        // Undoing part of a conversation continues it in a new file, with the same id.
        if !seen.insert(meta.id.clone()) {
            return None;
        }
        let mut lines = vec![header];
        lines.extend(reach.tail(&file).ok()?);
        Some(RawSession {
            provider: "codex",
            id: meta.id,
            cwd_exists: Path::new(&meta.cwd).is_dir(),
            cwd: meta.cwd,
            modified_ms: millis(modified),
            subagent_modified_ms: None,
            lines,
            file,
        })
    })
}

fn children(dir: &Path) -> impl Iterator<Item = PathBuf> + use<> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
}

fn first_line(file: &Path) -> Option<String> {
    let mut line = String::new();
    BufReader::new(File::open(file).ok()?.take(MAX_HEADER))
        .read_line(&mut line)
        .ok()?;
    Some(line)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions::{Found, HISTORY, RECENT};
    use std::time::{Duration, SystemTime};

    fn header(id: &str, cwd: &str, source: &str) -> String {
        format!(
            r#"{{"type":"session_meta","payload":{{"id":"{id}","cwd":"{cwd}","source":{source}}}}}"#
        )
    }

    fn write(root: &Path, day: &str, name: &str, text: &str) -> PathBuf {
        let dir = root.join(day);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join(format!("{name}.jsonl"));
        fs::write(&file, text).unwrap();
        file
    }

    fn ids(root: &Path, cwds: &[&str]) -> Vec<String> {
        let cwds: Vec<_> = cwds.iter().map(|cwd| cwd.to_string()).collect();
        read(root, &cwds, RECENT)
            .take(RECENT.max_sessions)
            .map(|s| s.id)
            .collect()
    }

    #[test]
    fn finds_the_project_by_the_header_whatever_the_day() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        write(
            root,
            "2020/01/31",
            "a",
            &header("game", "/game", r#""cli""#),
        );
        write(
            root,
            "2020/02/01",
            "b",
            &header("tree", "/tree", r#""cli""#),
        );
        write(
            root,
            "2020/02/01",
            "c",
            &header("other", "/other", r#""cli""#),
        );
        write(
            root,
            "2020/02/01",
            "d",
            &header("sub", "/game/sub", r#""cli""#),
        );
        write(root, "2020/02/01", "e", "{broken");
        fs::write(root.join("2020/.DS_Store"), "").unwrap();

        let mut found = ids(root, &["/game", "/tree"]);
        found.sort();
        assert_eq!(found, vec!["game", "tree"]);
    }

    #[test]
    fn skips_files_untouched_for_longer_than_the_limit() {
        let root = tempfile::tempdir().unwrap();
        let text = header("old", "/game", r#""cli""#);
        let file = write(root.path(), "2020/01/31", "a", &text);
        let eight_days_ago = SystemTime::now() - Duration::from_secs(8 * 24 * 60 * 60);
        let handle = File::options().write(true).open(file).unwrap();
        handle.set_modified(eight_days_ago).unwrap();
        assert!(ids(root.path(), &["/game"]).is_empty());
        assert_eq!(
            read(root.path(), &["/game".to_string()], HISTORY).count(),
            1
        );
    }

    #[test]
    fn the_same_session_in_two_files_appears_once() {
        let root = tempfile::tempdir().unwrap();
        let text = header("same", "/game", r#""cli""#);
        write(root.path(), "2020/01/31", "a", &text);
        write(root.path(), "2020/02/01", "b", &text);
        assert_eq!(ids(root.path(), &["/game"]), vec!["same"]);
    }

    #[test]
    fn child_threads_do_not_take_the_place_of_the_persons_sessions() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        let mine = write(
            root,
            "2020/01/31",
            "a",
            &header("mine", "/game", r#""vscode""#),
        );
        let earlier = SystemTime::now() - Duration::from_secs(60);
        let handle = File::options().write(true).open(mine).unwrap();
        handle.set_modified(earlier).unwrap();
        for n in 0..RECENT.max_sessions {
            let source = r#"{"subagent":{"thread_spawn":{"parent_thread_id":"mine","depth":1}}}"#;
            let text = header("child", "/game", source);
            write(root, "2020/01/31", &format!("child-{n}"), &text);
        }
        assert_eq!(ids(root, &["/game"]), vec!["mine"]);
    }

    #[test]
    fn delivers_the_header_even_when_the_end_is_far_from_it() {
        let root = tempfile::tempdir().unwrap();
        let header = header("long", "/game", r#""cli""#);
        let huge = "x".repeat(300 * 1024);
        let text = format!("{header}\n{huge}\nlast but one\nlast\n");
        write(root.path(), "2020/01/31", "a", &text);
        let sessions: Vec<_> = read(root.path(), &["/game".to_string()], RECENT).collect();
        assert_eq!(sessions[0].lines.len(), 3);
        assert!(sessions[0].lines[0].contains("session_meta"));
        assert_eq!(sessions[0].lines[2], "last");

        let history: Vec<_> = read(root.path(), &["/game".to_string()], HISTORY).collect();
        assert_eq!(history[0].lines.len(), 1);
    }

    #[test]
    fn says_when_the_limit_left_sessions_out() {
        let root = tempfile::tempdir().unwrap();
        for n in 0..=HISTORY.max_sessions {
            let text = header(&n.to_string(), "/game", r#""cli""#);
            write(root.path(), "2020/01/31", &n.to_string(), &text);
        }
        let cwds = ["/game".to_string()];
        let found = Found::up_to(HISTORY.max_sessions, read(root.path(), &cwds, HISTORY));
        assert_eq!(found.sessions.len(), HISTORY.max_sessions);
        assert!(found.has_more);
    }

    #[test]
    fn computer_without_codex_returns_empty_list() {
        assert!(ids(Path::new("/does/not/exist"), &["/game"]).is_empty());
    }
}
