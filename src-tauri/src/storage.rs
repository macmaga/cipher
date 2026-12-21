//! Atomic vault file writes with rotating backups. Works on raw bytes only.
//! Errors are plain `std::io::Error`; no contents or paths are put in messages.

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

pub const VAULT_FILE: &str = "vault.cipher";
pub const BACKUP_COUNT: usize = 3;
const TMP_FILE: &str = "vault.cipher.tmp";

pub fn vault_path(dir: &Path) -> PathBuf {
    dir.join(VAULT_FILE)
}

pub fn backup_path(dir: &Path, n: usize) -> PathBuf {
    dir.join(format!("{VAULT_FILE}.bak{n}"))
}

/// Renames `from` to `to`, treating a missing source as success.
fn rename_if_exists(from: &Path, to: &Path) -> io::Result<()> {
    match fs::rename(from, to) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// Writes the temp file, flushes it to disk and closes it.
fn write_tmp(tmp: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = File::create(tmp)?;
    let result = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    if result.is_err() {
        // Best effort: we created this file, so removing it is safe.
        let _ = fs::remove_file(tmp);
    }
    result
}

/// Rotates backups. The live vault is copied (not renamed) to bak1, so it stays in place
/// until the final atomic rename replaces it.
fn rotate_backups(dir: &Path) -> io::Result<()> {
    for n in (1..BACKUP_COUNT).rev() {
        rename_if_exists(&backup_path(dir, n), &backup_path(dir, n + 1))?;
    }
    match fs::copy(vault_path(dir), backup_path(dir, 1)) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
        Ok(_) => Ok(()),
    }
}

pub fn write_vault(dir: &Path, bytes: &[u8]) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let tmp = dir.join(TMP_FILE);
    write_tmp(&tmp, bytes)?;
    if let Err(e) = rotate_backups(dir) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    if let Err(e) = fs::rename(&tmp, vault_path(dir)) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    #[cfg(unix)]
    File::open(dir)?.sync_all()?;
    Ok(())
}

pub fn read_vault(dir: &Path) -> io::Result<Vec<u8>> {
    fs::read(vault_path(dir))
}

pub fn vault_exists(dir: &Path) -> bool {
    vault_path(dir).is_file()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_then_read_roundtrips() {
        let d = tempfile::tempdir().unwrap();
        write_vault(d.path(), b"hello").unwrap();
        assert_eq!(read_vault(d.path()).unwrap(), b"hello");
    }

    #[test]
    fn write_creates_missing_directory() {
        let d = tempfile::tempdir().unwrap();
        let sub = d.path().join("a").join("b");
        write_vault(&sub, b"x").unwrap();
        assert_eq!(read_vault(&sub).unwrap(), b"x");
    }

    #[test]
    fn successive_writes_keep_three_backups() {
        let d = tempfile::tempdir().unwrap();
        for v in 1..=5 {
            write_vault(d.path(), format!("v{v}").as_bytes()).unwrap();
        }
        assert_eq!(read_vault(d.path()).unwrap(), b"v5");
        assert_eq!(fs::read(backup_path(d.path(), 1)).unwrap(), b"v4");
        assert_eq!(fs::read(backup_path(d.path(), 2)).unwrap(), b"v3");
        assert_eq!(fs::read(backup_path(d.path(), 3)).unwrap(), b"v2");
        assert!(!backup_path(d.path(), 4).exists());
    }

    #[test]
    fn no_temporary_file_left_after_write() {
        let d = tempfile::tempdir().unwrap();
        write_vault(d.path(), b"a").unwrap();
        write_vault(d.path(), b"b").unwrap();
        assert!(!d.path().join(TMP_FILE).exists());
    }

    #[test]
    fn failed_write_keeps_previous_vault() {
        let d = tempfile::tempdir().unwrap();
        write_vault(d.path(), b"old").unwrap();
        fs::create_dir(d.path().join(TMP_FILE)).unwrap();
        assert!(write_vault(d.path(), b"new").is_err());
        assert_eq!(read_vault(d.path()).unwrap(), b"old");
        assert!(d.path().join(TMP_FILE).is_dir());
    }

    #[test]
    fn vault_exists_reflects_file_presence() {
        let d = tempfile::tempdir().unwrap();
        assert!(!vault_exists(d.path()));
        write_vault(d.path(), b"a").unwrap();
        assert!(vault_exists(d.path()));
    }
}
