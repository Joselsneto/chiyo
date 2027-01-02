//! Where each project's factory is kept: one file per project, in Chiyo's own folder.
//! What is inside is up to `src/domain/factory.ts`.

use crate::json_file;
use serde_json::Value;
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
};

/// The project's path is the name, with the symbols written as `%2F`. Two projects never share it.
pub fn file(config_dir: &Path, project: &str) -> PathBuf {
    let name: String = project
        .bytes()
        .map(|byte| match byte {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' => {
                char::from(byte).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect();
    config_dir.join("factories").join(format!("{name}.json"))
}

/// Each version replaces the one right before it. Otherwise another Chiyo saved something in
/// between, and both could start the same agent: nothing is saved then, and the answer is `false`.
pub fn save(file: &Path, record: &Value) -> Result<bool, String> {
    let folder = file.parent().unwrap_or(Path::new("."));
    // Until this function ends, no other Chiyo gets past this point.
    let _lock = fs::create_dir_all(folder)
        .and_then(|()| File::create(folder.join("lock")))
        .and_then(|lock| lock.lock().map(|()| lock))
        .map_err(|e| format!("Could not save {}: {e}", file.display()))?;
    let version = |record: &Value| record["version"].as_u64().unwrap_or(0);
    let saved = json_file::load(file)?.as_ref().map_or(0, version);
    if version(record) != saved + 1 {
        return Ok(false);
    }
    json_file::save(file, record).map(|()| true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn each_project_has_its_own_file() {
        let name = |project| file(Path::new("/config"), project);
        assert_eq!(
            name("/me/my app"),
            Path::new("/config/factories/%2Fme%2Fmy%20app.json")
        );
        let all = ["/a/b", "/a-b", "/a%2Fb", "/a.b", "/á/b"].map(name);
        for (index, one) in all.iter().enumerate() {
            assert!(!all[index + 1..].contains(one));
            assert_eq!(one.parent().unwrap(), Path::new("/config/factories"));
        }
    }

    #[test]
    fn keeps_what_was_saved_and_says_when_there_is_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let file = file(dir.path(), "/me/game");
        assert_eq!(json_file::load::<Value>(&file).unwrap(), None);
        for factory in [
            json!({"version": 1}),
            json!({"version": 2, "task": "Música"}),
        ] {
            assert!(save(&file, &factory).unwrap());
            assert_eq!(json_file::load::<Value>(&file).unwrap(), Some(factory));
        }
    }

    #[test]
    fn only_one_of_many_at_once_replaces_a_version() {
        let dir = tempfile::tempdir().unwrap();
        let file = file(dir.path(), "/me/game");
        for version in 1..20 {
            let saved = std::thread::scope(|scope| {
                let all: Vec<_> = (0..8)
                    .map(|by| {
                        let (file, record) = (&file, json!({"version": version, "by": by}));
                        scope.spawn(move || save(file, &record).unwrap())
                    })
                    .collect();
                all.into_iter()
                    .map(|one| one.join().unwrap())
                    .filter(|saved| *saved)
                    .count()
            });
            assert_eq!(saved, 1);
        }
        assert!(!save(&file, &json!({"version": 19})).unwrap());
        assert!(!save(&file, &json!({"version": 21})).unwrap());
    }

    #[test]
    fn a_broken_file_is_an_error_and_stays_as_it_is() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("broken.json");
        fs::write(&file, "{broken").unwrap();
        assert!(json_file::load::<Value>(&file).is_err());
        assert!(save(&file, &json!({"version": 1})).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "{broken");
    }
}
