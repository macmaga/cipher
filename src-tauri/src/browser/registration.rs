//! Tells the browsers where the relay is: one small file per family of browsers, and one registry
//! key of the user that points to it. No administrator right; keys of other programs are never
//! touched.

use super::HOST_NAME;
use serde_json::json;
use std::io;
use std::path::{Path, PathBuf};

/// Our extension, the only one the browsers let talk to the relay (`extension/ids.json`).
#[cfg(not(feature = "admin-test"))]
const CHROMIUM_ID: &str = "kbibfmipijonikhpimepgodglgcahdob";
#[cfg(not(feature = "admin-test"))]
const FIREFOX_ID: &str = "cipher@macmaga";
#[cfg(feature = "admin-test")]
const CHROMIUM_ID: &str = "ajidiandfokmpljfdikancmpaehjnmpi";
#[cfg(feature = "admin-test")]
const FIREFOX_ID: &str = "cipher-test@macmaga";

#[derive(Clone)]
pub struct Registration {
    /// Under `HKEY_CURRENT_USER`: "Software", or a throw-away branch in the tests.
    root: String,
    dir: PathBuf,
}

impl Registration {
    /// `dir`: Cipher's data folder.
    pub fn new(dir: &Path) -> Self {
        Self {
            root: "Software".into(),
            dir: dir.join("browser"),
        }
    }

    /// Edge, Brave, Opera and Opera GX read the key of Chrome.
    fn families(&self) -> [(String, PathBuf, serde_json::Value); 2] {
        let family = |vendor: &str, file: &str, allowed: serde_json::Value| {
            let key = format!(r"{}\{vendor}\NativeMessagingHosts\{HOST_NAME}", self.root);
            (key, self.dir.join(file), allowed)
        };
        [
            family(
                r"Google\Chrome",
                "chromium.json",
                json!({ "allowed_origins": [format!("chrome-extension://{CHROMIUM_ID}/")] }),
            ),
            family(
                "Mozilla",
                "firefox.json",
                json!({ "allowed_extensions": [FIREFOX_ID] }),
            ),
        ]
    }

    /// All or nothing.
    pub fn register(&self, relay: &Path) -> io::Result<()> {
        let done = self.write(relay);
        if done.is_err() {
            let _ = self.unregister();
        }
        done
    }

    fn write(&self, relay: &Path) -> io::Result<()> {
        if !relay.is_file() {
            return Err(io::ErrorKind::NotFound.into());
        }
        std::fs::create_dir_all(&self.dir)?;
        for (key, file, allowed) in self.families() {
            let mut manifest = json!({
                "name": HOST_NAME,
                "description": "Cipher",
                "path": relay,
                "type": "stdio",
            });
            if let (Some(manifest), serde_json::Value::Object(allowed)) =
                (manifest.as_object_mut(), allowed)
            {
                manifest.extend(allowed);
            }
            let bytes = serde_json::to_vec_pretty(&manifest)?;
            crate::storage::write_file_atomic(&file, &bytes)?;
            let file = file.to_str().ok_or(io::ErrorKind::InvalidInput)?;
            registry::set(&key, file)?;
        }
        Ok(())
    }

    /// The keys go first: a browser never reads a key that points to nothing.
    pub fn unregister(&self) -> io::Result<()> {
        for (key, _, _) in self.families() {
            registry::remove(&key)?;
        }
        match std::fs::remove_dir_all(&self.dir) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }
}

/// Default value of keys under `HKEY_CURRENT_USER`.
#[cfg(windows)]
mod registry {
    use std::io;
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND};
    use windows::Win32::System::Registry::{
        HKEY_CURRENT_USER, REG_SZ, RegDeleteKeyW, RegSetKeyValueW,
    };
    use windows::core::{HSTRING, PCWSTR};

    pub fn set(key: &str, value: &str) -> io::Result<()> {
        let value: Vec<u16> = value.encode_utf16().chain([0]).collect();
        let bytes = u32::try_from(size_of_val(&value[..])).map_err(io::Error::other)?;
        // SAFETY: `value` lives during the call and is as long as Windows is told.
        unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                &HSTRING::from(key),
                PCWSTR::null(),
                REG_SZ.0,
                Some(value.as_ptr().cast()),
                bytes,
            )
        }
        .ok()?;
        Ok(())
    }

    /// Removes one key, never the ones beside it. An absent key is success.
    pub fn remove(key: &str) -> io::Result<()> {
        // SAFETY: plain call.
        let done = unsafe { RegDeleteKeyW(HKEY_CURRENT_USER, &HSTRING::from(key)) };
        if done == ERROR_FILE_NOT_FOUND || done == ERROR_PATH_NOT_FOUND {
            return Ok(());
        }
        done.ok()?;
        Ok(())
    }

    #[cfg(test)]
    pub fn get(key: &str) -> Option<String> {
        use windows::Win32::System::Registry::{RRF_RT_REG_SZ, RegGetValueW};
        let mut text = [0u16; 1024];
        let mut bytes = size_of_val(&text) as u32;
        // SAFETY: the buffer is as long as Windows is told.
        let read = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                &HSTRING::from(key),
                PCWSTR::null(),
                RRF_RT_REG_SZ,
                None,
                Some(text.as_mut_ptr().cast()),
                Some(&mut bytes),
            )
        };
        read.ok().ok()?;
        Some(String::from_utf16_lossy(&text[..bytes as usize / 2 - 1]))
    }
}

/// Only Windows has the relay for now.
#[cfg(not(windows))]
mod registry {
    use std::io;

    pub fn set(_key: &str, _value: &str) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }

    pub fn remove(_key: &str) -> io::Result<()> {
        Ok(())
    }
}

/// A registration in a throw-away branch of the registry, removed at the end.
#[cfg(all(test, windows))]
pub(super) mod testing {
    use super::*;

    pub struct Bench(pub Registration);

    pub fn bench(dir: &Path) -> Bench {
        let root = format!(r"Software\cipher-unit-test-{}", uuid::Uuid::new_v4());
        let dir = dir.join("browser");
        Bench(Registration { root, dir })
    }

    impl Bench {
        pub fn values(&self) -> Vec<Option<String>> {
            self.0
                .families()
                .iter()
                .map(|(key, _, _)| registry::get(key))
                .collect()
        }
        pub fn neighbour(&self) -> String {
            format!(
                r"{}\Google\Chrome\NativeMessagingHosts\other.program",
                self.0.root
            )
        }
    }

    impl Drop for Bench {
        fn drop(&mut self) {
            use windows::Win32::System::Registry::{HKEY_CURRENT_USER, RegDeleteTreeW};
            // SAFETY: the branch was made by this test.
            let _ = unsafe {
                RegDeleteTreeW(
                    HKEY_CURRENT_USER,
                    &windows::core::HSTRING::from(&self.0.root),
                )
            };
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::testing::bench;
    use super::*;
    use serde_json::Value;
    use sha2::{Digest, Sha256};
    use std::fs;
    use tempfile::TempDir;

    #[test]
    fn register_writes_two_keys_and_two_manifests() {
        let dir = TempDir::new().unwrap();
        let bench = bench(dir.path());
        let relay = dir.path().join("cipher-bridge.exe");
        fs::write(&relay, b"").unwrap();
        bench.0.register(&relay).unwrap();
        for value in bench.values() {
            let manifest: Value =
                serde_json::from_slice(&fs::read(value.unwrap()).unwrap()).unwrap();
            assert_eq!(manifest["name"], HOST_NAME);
            assert_eq!(manifest["type"], "stdio");
            assert_eq!(manifest["path"], relay.to_str().unwrap());
        }
    }

    #[test]
    fn manifests_allow_only_our_extension() {
        let dir = TempDir::new().unwrap();
        let bench = bench(dir.path());
        let families = bench.0.families();
        let ids: Value = serde_json::from_str(include_str!("../../../extension/ids.json")).unwrap();
        let ids = &ids[if cfg!(feature = "admin-test") {
            "test"
        } else {
            "release"
        }];
        assert_eq!(
            families[0].2,
            json!({ "allowed_origins": [format!("chrome-extension://{}/", ids["chromium"].as_str().unwrap())] })
        );
        assert_eq!(
            families[1].2,
            json!({ "allowed_extensions": [ids["firefox"]] })
        );
    }

    #[test]
    fn test_mode_has_its_own_extension() {
        let ids: Value = serde_json::from_str(include_str!("../../../extension/ids.json")).unwrap();
        for field in ["chromium", "key", "firefox"] {
            assert_ne!(ids["release"][field], ids["test"][field]);
        }
        // Browsers derive the identifier from the key: 16 bytes of its hash, as letters a to p.
        for mode in ["release", "test"] {
            let key = decode_base64(ids[mode]["key"].as_str().unwrap());
            let id: String = Sha256::digest(&key)[..16]
                .iter()
                .flat_map(|b| [b >> 4, b & 15])
                .map(|n| (b'a' + n) as char)
                .collect();
            assert_eq!(ids[mode]["chromium"], id.as_str());
        }
    }

    fn decode_base64(text: &str) -> Vec<u8> {
        const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = Vec::new();
        let (mut bits, mut count) = (0u32, 0);
        for c in text.bytes().filter(|c| *c != b'=') {
            bits = bits << 6 | ALPHABET.iter().position(|a| *a == c).unwrap() as u32;
            count += 6;
            if count >= 8 {
                count -= 8;
                out.push((bits >> count) as u8);
            }
        }
        out
    }

    #[test]
    fn unregister_removes_only_ours() {
        let dir = TempDir::new().unwrap();
        let bench = bench(dir.path());
        let relay = dir.path().join("cipher-bridge.exe");
        fs::write(&relay, b"").unwrap();
        registry::set(&bench.neighbour(), "kept").unwrap();
        bench.0.register(&relay).unwrap();
        bench.0.unregister().unwrap();
        assert_eq!(bench.values(), [None, None]);
        assert!(!bench.0.dir.exists());
        assert_eq!(registry::get(&bench.neighbour()).as_deref(), Some("kept"));
        // Nothing left to remove: not an error.
        bench.0.unregister().unwrap();
    }

    #[test]
    fn missing_relay_registers_nothing() {
        let dir = TempDir::new().unwrap();
        let bench = bench(dir.path());
        assert!(
            bench
                .0
                .register(&dir.path().join("cipher-bridge.exe"))
                .is_err()
        );
        assert_eq!(bench.values(), [None, None]);
    }
}
