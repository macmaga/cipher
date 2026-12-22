//! Files chosen by the user (import and export): bounded read, atomic write outside the vault
//! folder. Paths never reach an error message.

use crate::dto::SessionError;
use crate::storage;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

/// Reads a whole file of at most `max` bytes, in a buffer wiped on drop.
pub fn read(path: &Path, max: u64) -> Result<Zeroizing<Vec<u8>>, SessionError> {
    let read = || -> std::io::Result<Option<Zeroizing<Vec<u8>>>> {
        let file = File::open(path)?;
        let meta = file.metadata()?;
        if !meta.is_file() || meta.len() > max {
            return Ok(None);
        }
        // Room for one more byte: `read_to_end` must not grow the buffer and leave a copy behind.
        let mut bytes = Zeroizing::new(Vec::with_capacity(meta.len() as usize + 64));
        file.take(max + 1).read_to_end(&mut bytes)?;
        Ok((bytes.len() as u64 <= max).then_some(bytes))
    };
    read().ok().flatten().ok_or(SessionError::InvalidFile)
}

/// The path to write: with `extension` when the user typed none, never inside the vault folder.
pub fn destination(
    chosen: &Path,
    extension: &str,
    vault_dir: &Path,
) -> Result<PathBuf, SessionError> {
    let mut path = chosen.to_path_buf();
    if path.extension().is_none() {
        path.set_extension(extension);
        // The dialog asked about the name without its extension: replace nothing unasked.
        if path.exists() {
            return Err(SessionError::ExportFailed);
        }
    }
    let folder = path.parent().ok_or(SessionError::ExportFailed)?;
    let folder = fs::canonicalize(folder).map_err(|_| SessionError::ExportFailed)?;
    if fs::canonicalize(vault_dir).is_ok_and(|vault| folder.starts_with(vault)) {
        return Err(SessionError::ExportInVaultFolder);
    }
    Ok(path)
}

pub fn write(path: &Path, bytes: &[u8]) -> Result<(), SessionError> {
    storage::write_file_atomic(path, bytes).map_err(|_| SessionError::ExportFailed)
}

/// Name shown to the user, without its folder.
pub fn name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_up_to_the_limit_and_refuses_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.csv");
        fs::write(&path, b"12345").unwrap();
        assert_eq!(&**read(&path, 5).unwrap(), b"12345");
        for (path, max) in [
            (path.as_path(), 4),
            (dir.path(), 100),
            (&dir.path().join("absent"), 100),
        ] {
            assert!(matches!(read(path, max), Err(SessionError::InvalidFile)));
        }
    }

    #[test]
    fn never_writes_in_the_vault_folder_nor_over_an_unasked_file() {
        let vault = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let sub = vault.path().join("archive-1");
        fs::create_dir(&sub).unwrap();
        let roundabout = sub.join("..").join("vault.cipher");
        for path in [
            vault.path().join("vault.cipher"),
            vault.path().join("x.csv"),
            sub.join("x.csv"),
            roundabout,
        ] {
            assert!(matches!(
                destination(&path, "csv", vault.path()),
                Err(SessionError::ExportInVaultFolder)
            ));
        }
        let bare = other.path().join("export");
        let full = other.path().join("export.csv");
        assert_eq!(destination(&bare, "csv", vault.path()).unwrap(), full);
        write(&full, b"x").unwrap();
        assert!(destination(&bare, "csv", vault.path()).is_err());
        // Named in full: the dialog asked before replacing.
        assert_eq!(destination(&full, "csv", vault.path()).unwrap(), full);
        assert_eq!(name(&full), "export.csv");
    }
}
