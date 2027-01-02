//! Picks a few fields from every line of a session, for what the end of its file cannot tell.
//! Only what was asked for leaves this side: whole files reach hundreds of MB.

use serde::de::IgnoredAny;
use serde_json::Value;
use std::{
    fs::{self, File},
    io::{BufRead, BufReader, ErrorKind, Result},
    path::{Path, PathBuf},
};

const BUFFER: usize = 1024 * 1024;

/// The fields, as JSON pointers, of each line with one of `marks` in it, in the session's file and
/// in the ones of its subagents. Any part that cannot be read is an error, never a shorter answer.
/// So is any line that was cut, as when its process was killed: the mark may be in what is missing.
pub fn read(session: &Path, marks: &[String], fields: &[String]) -> Result<Vec<Vec<Value>>> {
    let mut files = vec![session.to_path_buf()];
    add_files(&session.with_extension("").join("subagents"), &mut files)?;
    let mut found = Vec::new();
    let mut line = Vec::new();
    for file in files {
        let mut reader = BufReader::with_capacity(BUFFER, File::open(file)?);
        while reader.read_until(b'\n', &mut line)? > 0 {
            let text = String::from_utf8_lossy(&line);
            if marks.iter().any(|mark| text.contains(mark.as_str())) {
                let data: Value = serde_json::from_str(&text)?;
                let pick = |field: &String| data.pointer(field).cloned().unwrap_or_default();
                found.push(fields.iter().map(pick).collect());
            } else {
                serde_json::from_str::<IgnoredAny>(&text)?;
            }
            line.clear();
        }
    }
    Ok(found)
}

/// Some are in folders of their own, as `.jsonl.record`.
fn add_files(dir: &Path, files: &mut Vec<PathBuf>) -> Result<()> {
    let entries = match fs::read_dir(dir) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        entries => entries?,
    };
    for entry in entries {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            add_files(&entry.path(), files)?;
        } else if entry.file_name().to_string_lossy().contains(".jsonl") {
            files.push(entry.path());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn read_in(dir: &Path) -> Result<Vec<Vec<Value>>> {
        let strings = |all: &[&str]| all.iter().map(|one| one.to_string()).collect::<Vec<_>>();
        read(
            &dir.join("s.jsonl"),
            &strings(&["\"cost\":"]),
            &strings(&["/id", "/cost/out"]),
        )
    }

    #[test]
    fn picks_the_fields_of_the_session_and_of_its_subagents() {
        let dir = tempfile::tempdir().unwrap();
        let calls = dir.path().join("s/subagents/calls");
        fs::create_dir_all(&calls).unwrap();
        let other = "{\"id\":\"no\",\"text\":\"\\\"cost\\\": 5\"}\n".repeat(50_000);
        let own = format!("{other}{{\"id\":\"a\",\"cost\":{{\"out\":1}}}}\n{other}");
        fs::write(dir.path().join("s.jsonl"), own).unwrap();
        fs::write(calls.join("../b.jsonl"), "{\"id\":\"b\",\"cost\":{}}").unwrap();
        fs::write(calls.join("../b.meta.json"), "{\"cost\":1}").unwrap();
        fs::write(
            calls.join("c.jsonl.record"),
            "{\"id\":\"c\",\"cost\":{\"out\":3}}\n",
        )
        .unwrap();
        let mut found = read_in(dir.path()).unwrap();
        found.sort_by_key(|one| one[0].to_string());
        assert_eq!(
            json!(found),
            json!([["a", 1], ["b", null], ["c", 3]]),
            "only the lines with the mark, from every file"
        );
    }

    #[test]
    fn what_cannot_be_read_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        assert!(read_in(dir.path()).is_err());
        for cut in [
            "{\"cost\":{\"o",
            "{\"id\":\"a\"",
            "{\"id\":\"a\"{\"id\":\"b\"}\n",
        ] {
            fs::write(
                dir.path().join("s.jsonl"),
                format!("{{\"cost\":{{}}}}\n{cut}"),
            )
            .unwrap();
            assert!(read_in(dir.path()).is_err(), "{cut}");
        }
    }
}
