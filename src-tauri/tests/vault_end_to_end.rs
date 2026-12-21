//! End-to-end vault lifecycle through the public API, on disk (temporary directory, test data only).

use cipher_lib::crypto::KdfParams;
use cipher_lib::format::{VaultError, create_vault, unlock};
use cipher_lib::storage::{backup_path, read_vault, vault_path, write_vault};
use cipher_lib::vault::{Entry, EntryKind, SecretText, now_millis};

const OLD_PASSWORD: &[u8] = b"correct horse test";
const NEW_PASSWORD: &[u8] = b"battery staple test";

fn fast_params() -> KdfParams {
    KdfParams {
        m_cost_kib: 8192,
        t_cost: 1,
        p_cost: 1,
    }
}

#[test]
fn vault_lifecycle_end_to_end() {
    let dir = tempfile::tempdir().unwrap();
    let now = now_millis();

    // Create, fill, save.
    let mut vault = create_vault(OLD_PASSWORD, fast_params()).unwrap();
    vault.data_mut().entries.push(Entry::new(
        "Example login",
        EntryKind::Login {
            url: "https://example.test".into(),
            username: "alice".into(),
            password: SecretText::new("test-password-1"),
            notes: SecretText::new("some notes"),
            password_history: Vec::new(),
        },
        now,
    ));
    vault.data_mut().entries.push(Entry::new(
        "Example note",
        EntryKind::SecureNote {
            text: SecretText::new("secret note body"),
        },
        now,
    ));
    let expected = vault.data().clone();
    write_vault(dir.path(), &vault.to_bytes().unwrap()).unwrap();

    // Read back and unlock: identical data.
    let reopened = unlock(&read_vault(dir.path()).unwrap(), OLD_PASSWORD).unwrap();
    assert_eq!(reopened.data(), &expected);
    assert_eq!(reopened.kdf_params(), fast_params());

    // Change the master password and save again.
    let mut vault = reopened;
    vault.change_password(NEW_PASSWORD, fast_params()).unwrap();
    write_vault(dir.path(), &vault.to_bytes().unwrap()).unwrap();

    // The new file rejects the old password and accepts the new one, data intact.
    let current = read_vault(dir.path()).unwrap();
    assert!(matches!(
        unlock(&current, OLD_PASSWORD),
        Err(VaultError::WrongPasswordOrCorrupted)
    ));
    let with_new = unlock(&current, NEW_PASSWORD).unwrap();
    assert_eq!(with_new.data(), &expected);

    // The previous file is kept as bak1 and still opens with the old password.
    assert!(vault_path(dir.path()).exists());
    let bak1 = std::fs::read(backup_path(dir.path(), 1)).unwrap();
    let from_backup = unlock(&bak1, OLD_PASSWORD).unwrap();
    assert_eq!(from_backup.data(), &expected);
    assert!(unlock(&bak1, NEW_PASSWORD).is_err());
}
