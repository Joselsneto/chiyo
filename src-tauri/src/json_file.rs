//! Chiyo's own files, which can also be edited by hand.

use serde::{Serialize, de::DeserializeOwned};
use std::{fs, io::ErrorKind, path::Path};

/// `None` if it does not exist. A broken one is an error, so that nothing is saved over it.
pub fn load<T: DeserializeOwned>(file: &Path) -> Result<Option<T>, String> {
    match fs::read_to_string(file) {
        Ok(text) => serde_json::from_str(&text)
            .map(Some)
            .map_err(|e| format!("The file {} is invalid: {e}", file.display())),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read {}: {e}", file.display())),
    }
}

/// Writes to a temporary file and swaps it in, so the file is never left half-written.
pub fn save(file: &Path, content: &impl Serialize) -> Result<(), String> {
    let text = serde_json::to_string_pretty(content).map_err(|e| e.to_string())?;
    let temp = file.with_extension("json.tmp");
    fs::create_dir_all(file.parent().unwrap_or(Path::new(".")))
        .and_then(|()| fs::write(&temp, text))
        .and_then(|()| fs::rename(&temp, file))
        .map_err(|e| format!("Could not save {}: {e}", file.display()))
}
