//! Atomic vault file writes with rotating backups. Works on raw bytes only.
//! Errors are plain `std::io::Error`; no contents or paths are put in messages.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

pub const VAULT_FILE: &str = "vault.cipher";
/// Address used for the reset emails (see `email`).
pub const EMAIL_FILE: &str = "email.json";
/// Browsers linked for filling passwords (fingerprints of their tokens).
pub const BROWSERS_FILE: &str = "browsers.json";
pub const BACKUP_COUNT: usize = 3;
const TMP_FILE: &str = "vault.cipher.tmp";

pub fn vault_path(dir: &Path) -> PathBuf {
    dir.join(VAULT_FILE)
}

pub fn backup_path(dir: &Path, n: usize) -> PathBuf {
    dir.join(format!("{VAULT_FILE}.bak{n}"))
}

/// A backup re-encrypted under new keys, waiting for the vault to be written with them.
pub fn staged_backup_path(dir: &Path, n: usize) -> PathBuf {
    dir.join(format!("{VAULT_FILE}.bak{n}.next"))
}

/// Renames `from` to `to`, treating a missing source as success.
fn rename_if_exists(from: &Path, to: &Path) -> io::Result<()> {
    match fs::rename(from, to) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// macOS and Linux: closes a file or folder to the other accounts of the computer. On Windows, the
/// user's data folder is already private.
fn keep_private(path: &Path, mode: u32) -> io::Result<()> {
    #[cfg(unix)]
    fs::set_permissions(path, std::os::unix::fs::PermissionsExt::from_mode(mode))?;
    #[cfg(not(unix))]
    let _ = (path, mode);
    Ok(())
}

/// Creates the folder of the vault when needed, and closes it to other accounts.
pub fn create_private_dir(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    // Best effort: some shared or external disks have no such permissions.
    let _ = keep_private(dir, 0o700);
    Ok(())
}

/// Writes the temp file, flushes it to disk and closes it.
fn write_tmp(tmp: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(tmp)?;
    // The mode above is for a new file only: a temp file left by a crash keeps its own.
    let _ = keep_private(tmp, 0o600);
    let result = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    if result.is_err() {
        // Best effort: we created this file, so removing it is safe.
        let _ = fs::remove_file(tmp);
    }
    result
}

/// True when `bak1` exists and holds exactly the same bytes as the live vault.
/// Both are ciphertext files, so reading them is not a secrecy concern.
fn bak1_matches_vault(dir: &Path) -> bool {
    match (fs::read(backup_path(dir, 1)), fs::read(vault_path(dir))) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// Copies the live vault to bak1 and flushes the copy to disk.
fn copy_vault_to_bak1(dir: &Path) -> io::Result<()> {
    let bak1 = backup_path(dir, 1);
    match fs::copy(vault_path(dir), &bak1) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
        Ok(_) => {
            // The copy has the permissions of a vault that an earlier version may have written.
            let _ = keep_private(&bak1, 0o600);
            OpenOptions::new().write(true).open(&bak1)?.sync_all()
        }
    }
}

/// Rotates backups. The live vault is copied (not renamed) to bak1, so it stays in place
/// until the final atomic rename replaces it. Does nothing when bak1 already matches the
/// vault, so repeated identical saves cannot push older backups out.
fn rotate_backups(dir: &Path) -> io::Result<()> {
    if bak1_matches_vault(dir) {
        return Ok(());
    }
    for n in (1..BACKUP_COUNT).rev() {
        rename_if_exists(&backup_path(dir, n), &backup_path(dir, n + 1))?;
    }
    copy_vault_to_bak1(dir)
}

/// What bak1..3 will hold once the live vault has been rotated into them (see `rotate_backups`).
/// A file that cannot be read counts as absent.
pub fn backups_after_rotation(dir: &Path) -> [Option<Vec<u8>>; BACKUP_COUNT] {
    let skipped = usize::from(bak1_matches_vault(dir));
    std::array::from_fn(|i| match i + skipped {
        0 => read_vault(dir).ok(),
        n => fs::read(backup_path(dir, n)).ok(),
    })
}

/// Whether a change of keys still has backups to put in place. `bak1.next` is written last and
/// put in place last: it is there from the moment the vault may be written until all is done.
pub fn staged_backups_exist(dir: &Path) -> bool {
    staged_backup_path(dir, 1).exists()
}

/// Forgets the staged backups. bak1.next goes first: the others mean nothing without it.
pub fn discard_staged_backups(dir: &Path) -> io::Result<()> {
    (1..=BACKUP_COUNT).try_for_each(|n| remove_if_exists(&staged_backup_path(dir, n)))
}

/// Puts the staged backups in place of those with retired keys; a backup without a staged version
/// is removed unless `is_current` says it has the vault's keys. Safe to run again after an
/// interruption. When a file resists, the others are still done and `bak1.next` stays, so that
/// the next call tries again.
pub fn finish_staged_backups(dir: &Path, is_current: impl Fn(&[u8]) -> bool) -> io::Result<()> {
    let latest = staged_backup_path(dir, 1);
    let bytes = match fs::read(&latest) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        other => other?,
    };
    if !is_current(&bytes) {
        // The vault was never written with these keys: the change did not happen.
        return discard_staged_backups(dir);
    }
    let mut result = Ok(());
    for n in (2..=BACKUP_COUNT).rev() {
        let (staged, path) = (staged_backup_path(dir, n), backup_path(dir, n));
        let done = if staged.exists() {
            fs::rename(&staged, &path)
        } else if fs::read(&path).is_ok_and(|old| is_current(&old)) {
            Ok(())
        } else {
            remove_if_exists(&path)
        };
        result = result.and(done);
    }
    if result.is_ok() {
        result = fs::rename(&latest, backup_path(dir, 1));
    } else {
        let _ = write_file_atomic(&backup_path(dir, 1), &bytes);
    }
    sync_dir(Some(dir));
    result
}

/// Atomically writes `bytes` to `path` (sibling `<name>.tmp`, fsync, rename). No rotation.
pub fn write_file_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut tmp_name = path
        .file_name()
        .ok_or(io::ErrorKind::InvalidInput)?
        .to_owned();
    tmp_name.push(".tmp");
    let tmp = path.with_file_name(tmp_name);
    write_tmp(&tmp, bytes)?;
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    sync_dir(path.parent());
    Ok(())
}

/// Best-effort flush of a directory entry (Unix only); failures are ignored.
fn sync_dir(dir: Option<&Path>) {
    #[cfg(unix)]
    if let Some(dir) = dir {
        let dir = if dir.as_os_str().is_empty() {
            Path::new(".")
        } else {
            dir
        };
        let _ = fs::File::open(dir).and_then(|d| d.sync_all());
    }
    #[cfg(not(unix))]
    let _ = dir;
}

pub fn write_vault(dir: &Path, bytes: &[u8]) -> io::Result<()> {
    create_private_dir(dir)?;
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
    sync_dir(Some(dir));
    Ok(())
}

/// True when at least one of bak1..3 exists as a file.
pub fn any_backup_exists(dir: &Path) -> bool {
    (1..=BACKUP_COUNT).any(|n| backup_path(dir, n).is_file())
}

/// Restores the most recent existing backup (bak1, else bak2, else bak3) as the live vault.
/// Returns `NotFound` when there is none.
pub fn restore_latest_backup(dir: &Path) -> io::Result<()> {
    for n in 1..=BACKUP_COUNT {
        match fs::read(backup_path(dir, n)) {
            Ok(bytes) => return write_file_atomic(&vault_path(dir), &bytes),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    }
    Err(io::ErrorKind::NotFound.into())
}

/// Removes the registered email address; an absent file is success.
pub fn remove_email(dir: &Path) -> io::Result<()> {
    remove_if_exists(&dir.join(EMAIL_FILE))
}

/// Removes a file; an absent file is success.
fn remove_if_exists(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// Moves the vault and its backups into the sub-folder `name`. The live vault goes last, so an
/// interruption leaves the vault in place and the operation can be run again.
pub fn archive_vault(dir: &Path, name: &str) -> io::Result<()> {
    let target = dir.join(name);
    // Fails when it already exists: an older archive is never overwritten.
    fs::create_dir(&target)?;
    let moved = (1..=BACKUP_COUNT)
        .try_for_each(|n| {
            rename_if_exists(&backup_path(dir, n), &backup_path(&target, n))?;
            rename_if_exists(&staged_backup_path(dir, n), &staged_backup_path(&target, n))
        })
        .and_then(|()| rename_if_exists(&dir.join(EMAIL_FILE), &target.join(EMAIL_FILE)))
        // The next vault must not be open to browsers linked to this one.
        .and_then(|()| rename_if_exists(&dir.join(BROWSERS_FILE), &target.join(BROWSERS_FILE)))
        .and_then(|()| fs::rename(vault_path(dir), vault_path(&target)));
    if let Err(e) = moved {
        // Best effort: the backups go back beside the vault. `remove_dir` only removes an
        // empty folder, so nothing can be lost here.
        for n in 1..=BACKUP_COUNT {
            let _ = rename_if_exists(&backup_path(&target, n), &backup_path(dir, n));
            let _ = rename_if_exists(&staged_backup_path(&target, n), &staged_backup_path(dir, n));
        }
        let _ = rename_if_exists(&target.join(EMAIL_FILE), &dir.join(EMAIL_FILE));
        let _ = rename_if_exists(&target.join(BROWSERS_FILE), &dir.join(BROWSERS_FILE));
        let _ = fs::remove_dir(&target);
        return Err(e);
    }
    sync_dir(Some(&target));
    sync_dir(Some(dir));
    Ok(())
}

/// Replaces a damaged vault with the content of a backup. The damaged file is first copied into the
/// sub-folder `name`: it is never lost, and there is a vault in place at every moment.
pub fn replace_damaged_vault(dir: &Path, name: &str, bytes: &[u8]) -> io::Result<()> {
    let target = dir.join(name);
    // Fails when it already exists: an older copy is never overwritten.
    fs::create_dir(&target)?;
    let kept = fs::copy(vault_path(dir), vault_path(&target)).and_then(|_| {
        OpenOptions::new()
            .write(true)
            .open(vault_path(&target))?
            .sync_all()
    });
    if let Err(e) = kept {
        // Only our own incomplete copy.
        let _ = fs::remove_file(vault_path(&target));
        let _ = fs::remove_dir(&target);
        return Err(e);
    }
    sync_dir(Some(&target));
    write_file_atomic(&vault_path(dir), bytes)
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
    fn rotation_is_skipped_when_bak1_matches_vault() {
        let d = tempfile::tempdir().unwrap();
        for v in 1..=4 {
            write_vault(d.path(), format!("v{v}").as_bytes()).unwrap();
        }
        // vault = v4, bak1..3 = v3, v2, v1. First call copies v4 into bak1.
        rotate_backups(d.path()).unwrap();
        rotate_backups(d.path()).unwrap();
        assert_eq!(fs::read(backup_path(d.path(), 1)).unwrap(), b"v4");
        assert_eq!(fs::read(backup_path(d.path(), 2)).unwrap(), b"v3");
        assert_eq!(fs::read(backup_path(d.path(), 3)).unwrap(), b"v2");
    }

    #[test]
    fn rotation_is_idempotent_for_identical_content() {
        let d = tempfile::tempdir().unwrap();
        for v in 1..=4 {
            write_vault(d.path(), format!("v{v}").as_bytes()).unwrap();
        }
        // The first identical write backs v4 up; repeats must not push older backups out.
        write_vault(d.path(), b"v4").unwrap();
        write_vault(d.path(), b"v4").unwrap();
        assert_eq!(fs::read(backup_path(d.path(), 1)).unwrap(), b"v4");
        assert_eq!(fs::read(backup_path(d.path(), 2)).unwrap(), b"v3");
        assert_eq!(fs::read(backup_path(d.path(), 3)).unwrap(), b"v2");
    }

    #[test]
    fn restore_latest_backup_copies_bak1() {
        let d = tempfile::tempdir().unwrap();
        write_vault(d.path(), b"v1").unwrap();
        write_vault(d.path(), b"v2").unwrap();
        fs::write(vault_path(d.path()), b"corrupt").unwrap();
        restore_latest_backup(d.path()).unwrap();
        assert_eq!(read_vault(d.path()).unwrap(), b"v1");
        assert!(!d.path().join(TMP_FILE).exists());
    }

    #[test]
    fn restore_uses_oldest_when_newer_missing() {
        let d = tempfile::tempdir().unwrap();
        fs::write(backup_path(d.path(), 2), b"old").unwrap();
        restore_latest_backup(d.path()).unwrap();
        assert_eq!(read_vault(d.path()).unwrap(), b"old");
    }

    #[test]
    fn restore_without_backup_is_not_found() {
        let d = tempfile::tempdir().unwrap();
        let err = restore_latest_backup(d.path()).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::NotFound);
    }

    #[test]
    fn any_backup_exists_detects_each_backup() {
        let d = tempfile::tempdir().unwrap();
        assert!(!any_backup_exists(d.path()));
        for n in 1..=BACKUP_COUNT {
            fs::write(backup_path(d.path(), n), b"x").unwrap();
            assert!(any_backup_exists(d.path()));
            fs::remove_file(backup_path(d.path(), n)).unwrap();
            assert!(!any_backup_exists(d.path()));
        }
    }

    #[test]
    fn write_file_atomic_replaces_content() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("f.bin");
        write_file_atomic(&p, b"one").unwrap();
        write_file_atomic(&p, b"two").unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"two");
    }

    #[test]
    fn write_file_atomic_leaves_no_tmp() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("f.bin");
        write_file_atomic(&p, b"one").unwrap();
        assert!(!d.path().join("f.bin.tmp").exists());
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 1);
    }

    #[test]
    fn remove_if_exists_missing_is_ok() {
        let d = tempfile::tempdir().unwrap();
        remove_if_exists(&backup_path(d.path(), 1)).unwrap();
        fs::write(backup_path(d.path(), 2), b"x").unwrap();
        remove_if_exists(&backup_path(d.path(), 2)).unwrap();
        assert!(!backup_path(d.path(), 2).exists());
    }

    #[test]
    fn vault_exists_reflects_file_presence() {
        let d = tempfile::tempdir().unwrap();
        assert!(!vault_exists(d.path()));
        write_vault(d.path(), b"a").unwrap();
        assert!(vault_exists(d.path()));
    }

    #[test]
    fn archive_moves_everything_and_deletes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        for b in [b"one", b"two", b"six"] {
            write_vault(dir.path(), b).unwrap();
        }
        fs::write(dir.path().join(BROWSERS_FILE), "[]").unwrap();
        archive_vault(dir.path(), "archive-1").unwrap();
        assert!(!vault_exists(dir.path()) && !any_backup_exists(dir.path()));
        let old = dir.path().join("archive-1");
        assert!(!dir.path().join(BROWSERS_FILE).exists() && old.join(BROWSERS_FILE).exists());
        assert_eq!(read_vault(&old).unwrap(), b"six");
        assert_eq!(fs::read(backup_path(&old, 1)).unwrap(), b"two");
        assert_eq!(fs::read(backup_path(&old, 2)).unwrap(), b"one");
    }

    #[test]
    fn a_damaged_vault_is_kept_aside_when_replaced() {
        let dir = tempfile::tempdir().unwrap();
        write_vault(dir.path(), b"good").unwrap();
        write_vault(dir.path(), b"damaged").unwrap();
        replace_damaged_vault(dir.path(), "damaged-1", b"good").unwrap();
        assert_eq!(read_vault(dir.path()).unwrap(), b"good");
        assert_eq!(
            read_vault(&dir.path().join("damaged-1")).unwrap(),
            b"damaged"
        );
        assert_eq!(fs::read(backup_path(dir.path(), 1)).unwrap(), b"good");
        // Never over an older one.
        assert!(replace_damaged_vault(dir.path(), "damaged-1", b"new").is_err());
        assert_eq!(read_vault(dir.path()).unwrap(), b"good");
    }

    #[test]
    fn archive_never_overwrites_an_existing_folder() {
        let dir = tempfile::tempdir().unwrap();
        write_vault(dir.path(), b"one").unwrap();
        archive_vault(dir.path(), "archive-1").unwrap();
        write_vault(dir.path(), b"two").unwrap();
        assert!(archive_vault(dir.path(), "archive-1").is_err());
        assert_eq!(read_vault(dir.path()).unwrap(), b"two");
        assert_eq!(read_vault(&dir.path().join("archive-1")).unwrap(), b"one");
    }

    #[test]
    fn failed_archive_puts_the_backups_back() {
        let dir = tempfile::tempdir().unwrap();
        write_vault(dir.path(), b"one").unwrap();
        write_vault(dir.path(), b"two").unwrap();
        fs::remove_file(vault_path(dir.path())).unwrap();
        // No live vault: its move fails after the backups were moved.
        assert!(archive_vault(dir.path(), "archive-1").is_err());
        assert_eq!(fs::read(backup_path(dir.path(), 1)).unwrap(), b"one");
        assert!(!dir.path().join("archive-1").exists());
    }

    /// Other accounts of the computer can read neither the vault, its backups nor an export.
    #[cfg(unix)]
    #[test]
    fn files_and_folder_are_for_the_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().join("cipher");
        // A folder and a file made by an earlier version, open to everyone.
        fs::create_dir(&dir).unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        fs::write(vault_path(&dir), b"v0").unwrap();
        fs::write(dir.join(TMP_FILE), b"left by a crash").unwrap();
        for file in [vault_path(&dir), dir.join(TMP_FILE)] {
            fs::set_permissions(file, fs::Permissions::from_mode(0o644)).unwrap();
        }
        create_private_dir(&dir).unwrap();
        write_vault(&dir, b"v1").unwrap();
        assert_eq!(mode(&dir), 0o700);
        assert_eq!(mode(&vault_path(&dir)), 0o600);
        assert_eq!(mode(&backup_path(&dir, 1)), 0o600);
        let export = d.path().join("export.csv");
        write_file_atomic(&export, b"x").unwrap();
        assert_eq!(mode(&export), 0o600);
    }
}
