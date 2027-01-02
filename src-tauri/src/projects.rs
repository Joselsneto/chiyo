//! The project list, kept in a JSON file that can be edited by hand.

use crate::json_file;
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Project {
    pub name: String,
    pub path: String,
}

pub fn load(file: &Path) -> Result<Vec<Project>, String> {
    Ok(json_file::load(file)?.unwrap_or_default())
}

pub fn add(file: &Path, path: &str) -> Result<Vec<Project>, String> {
    let full = fs::canonicalize(path).map_err(|e| format!("Could not open {path}: {e}"))?;
    if !full.is_dir() {
        return Err(format!("{path} is not a folder"));
    }
    let path = full.to_string_lossy().into_owned();
    let name = full
        .file_name()
        .map_or_else(|| path.clone(), |n| n.to_string_lossy().into_owned());

    let mut projects = load(file)?;
    if !projects.iter().any(|p| p.path == path) {
        projects.push(Project { name, path });
        json_file::save(file, &projects)?;
    }
    Ok(projects)
}

pub fn remove(file: &Path, path: &str) -> Result<Vec<Project>, String> {
    let mut projects = load(file)?;
    projects.retain(|p| p.path != path);
    json_file::save(file, &projects)?;
    Ok(projects)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_once_and_removes() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("config/projects.json");
        let project = dir.path().join("game");
        fs::create_dir(&project).unwrap();
        let path = project.to_str().unwrap();

        assert_eq!(load(&file).unwrap(), vec![]);
        add(&file, path).unwrap();
        let projects = add(&file, path).unwrap();
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].name, "game");
        assert_eq!(load(&file).unwrap(), projects);

        assert_eq!(remove(&file, &projects[0].path).unwrap(), vec![]);
    }

    #[test]
    fn broken_list_is_an_error_and_is_not_erased() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("projects.json");
        fs::write(&file, "{broken").unwrap();
        assert!(add(&file, dir.path().to_str().unwrap()).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "{broken");
    }
}
