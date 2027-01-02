//! Where each project's factory is kept: one file per project, in Chiyo's own folder.
//! What is inside is up to `src/domain/factory.ts`.

use std::path::{Path, PathBuf};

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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json_file;
    use serde_json::{Value, json};
    use std::fs;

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
        for factory in [json!({"runs": []}), json!({"runs": [{"task": "Música"}]})] {
            json_file::save(&file, &factory).unwrap();
            assert_eq!(json_file::load::<Value>(&file).unwrap(), Some(factory));
        }
        assert_eq!(fs::read_dir(file.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn a_broken_file_is_an_error_and_stays_as_it_is() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("broken.json");
        fs::write(&file, "{broken").unwrap();
        assert!(json_file::load::<Value>(&file).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "{broken");
    }
}
