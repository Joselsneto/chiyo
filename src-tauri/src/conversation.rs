//! Reads a session's file in parts, from the end to the beginning, for the person to read.
//! The files reach hundreds of MB, and a large answer freezes the screen while it arrives.

use serde::Serialize;
use serde_json::Value;
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
};

const PAGE: u64 = 512 * 1024;
/// In characters. The longest answer in 213 real sessions had 10,804. Longer texts are tool
/// results and images, which reach MBs.
const MAX_TEXT: usize = 12_000;

/// Complete lines of a file, and where they are in it, in bytes.
#[derive(Debug, Serialize)]
pub struct Page {
    pub lines: Vec<String>,
    pub start: u64,
    pub end: u64,
}

/// The last lines that start at `after` or later and end by `before`, which are the `end` and the
/// `start` of other pages. The page starts beyond `after` when there is too much in between.
pub fn read_page(file: &Path, after: Option<u64>, before: Option<u64>) -> std::io::Result<Page> {
    let mut file = File::open(file)?;
    let length = file.metadata()?.len();
    let end = before.unwrap_or(length).min(length);
    // A file shorter than it was is another file, so it is read as if for the first time.
    let floor = after.filter(|after| *after <= end).unwrap_or(0);
    let mut size = PAGE;
    loop {
        let start = end.saturating_sub(size).max(floor);
        file.seek(SeekFrom::Start(start))?;
        let mut bytes = Vec::new();
        file.by_ref().take(end - start).read_to_end(&mut bytes)?;

        let is_break = |byte: &u8| *byte == b'\n';
        // When starting mid-file, the first line comes in cut off. The last one may still be
        // being written.
        let first = match start == floor {
            true => Some(0),
            false => bytes.iter().position(is_break).map(|at| at + 1),
        };
        let last = bytes.iter().rposition(is_break).map_or(0, |at| at + 1);
        match first {
            Some(first) if first < last || start == floor => {
                let text = String::from_utf8_lossy(&bytes[first..last]);
                return Ok(Page {
                    lines: text.lines().filter_map(shorten).collect(),
                    start: start + first as u64,
                    end: start + last as u64,
                });
            }
            // A single line is larger than this.
            _ => size *= 2,
        }
    }
}

/// Cuts the long texts inside a line, whatever they are, and says so in their place.
fn shorten(line: &str) -> Option<String> {
    if line.len() <= MAX_TEXT {
        return Some(line.to_string());
    }
    let mut data = serde_json::from_str(line).ok()?;
    cut(&mut data);
    Some(data.to_string())
}

fn cut(value: &mut Value) {
    match value {
        Value::String(text) => {
            if let Some((at, _)) = text.char_indices().nth(MAX_TEXT) {
                let left_out = text[at..].chars().count();
                text.truncate(at);
                text.push_str(&format!("…\n[{left_out} more characters not shown]"));
            }
        }
        Value::Array(items) => items.iter_mut().for_each(cut),
        Value::Object(fields) => fields.values_mut().for_each(cut),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, io::Write};

    fn file_with(text: &str) -> tempfile::NamedTempFile {
        let file = tempfile::NamedTempFile::new().unwrap();
        fs::write(file.path(), text).unwrap();
        file
    }

    #[test]
    fn pages_cover_the_whole_file_without_repeating_a_line() {
        let filler = "x".repeat(1000);
        let written: Vec<_> = (0..2000).map(|n| format!("\"{n} é {filler}\"")).collect();
        let file = file_with(&(written.join("\n") + "\n"));
        let mut read = Vec::new();
        let mut before = None;
        let mut pages = 0;
        while before != Some(0) {
            let page = read_page(file.path(), None, before).unwrap();
            assert!(page.end - page.start <= PAGE);
            read.splice(0..0, page.lines);
            before = Some(page.start);
            pages += 1;
        }
        assert_eq!(read, written);
        assert!(pages > 3);
    }

    #[test]
    fn reads_only_what_was_written_after_and_waits_for_the_line_to_end() {
        let mut file = file_with("1\n2\n");
        let path = file.path().to_path_buf();
        let end = read_page(&path, None, None).unwrap().end;
        let mut add = |text: &str| {
            file.as_file_mut().seek(SeekFrom::End(0)).unwrap();
            file.write_all(text.as_bytes()).unwrap();
            let page = read_page(&path, Some(end), None).unwrap();
            (page.lines, page.start, page.end)
        };
        assert_eq!(add(""), (vec![], 4, 4));
        assert_eq!(add("3"), (vec![], 4, 4));
        assert_eq!(add("3\n"), (vec!["33".to_string()], 4, 7));
    }

    #[test]
    fn skips_ahead_when_too_much_was_written() {
        let line = format!("\"{}\"\n", "x".repeat(1000));
        let file = file_with(&line.repeat(2000));
        let page = read_page(file.path(), Some(0), None).unwrap();
        assert!(page.start > 0);
        assert_eq!(page.end, 2000 * line.len() as u64);
    }

    #[test]
    fn a_file_that_shrank_is_read_again() {
        let file = file_with("1\n");
        let page = read_page(file.path(), Some(50), None).unwrap();
        assert_eq!((page.lines.len(), page.start), (1, 0));
    }

    #[test]
    fn a_line_larger_than_a_page_arrives_shortened() {
        let huge = "é".repeat(PAGE as usize);
        let file = file_with(&format!("1\n{{\"id\":\"a\",\"deep\":[\"{huge}\"]}}\n"));
        let page = read_page(file.path(), None, None).unwrap();
        let line: Value = serde_json::from_str(page.lines.last().unwrap()).unwrap();
        assert_eq!(line["id"], "a");
        let text = line["deep"][0].as_str().unwrap();
        assert!(text.chars().count() < MAX_TEXT + 50);
        assert!(text.ends_with("[512288 more characters not shown]"));
    }
}
