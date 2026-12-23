//! The local channel between the relay and Cipher: a Windows named pipe that only the user's own
//! account may open, and never from another computer. No network port.

use super::service::Service;
use std::io;
use std::sync::Arc;

#[cfg(windows)]
pub use pipe::{ChannelGuard, connect, name, serve};

/// Only Windows has the channel for now.
#[cfg(not(windows))]
pub struct ChannelGuard;

#[cfg(not(windows))]
pub fn name() -> io::Result<String> {
    Err(io::ErrorKind::Unsupported.into())
}

#[cfg(not(windows))]
pub fn serve(_name: &str, _service: Arc<Service>) -> io::Result<ChannelGuard> {
    Err(io::ErrorKind::Unsupported.into())
}

#[cfg(windows)]
mod pipe {
    use super::super::HOST_NAME;
    use super::super::protocol::{MAX_MESSAGE, Request, Response};
    use super::{Arc, Service, io, windows_security};
    use crate::format::sized_json;
    use std::fs::File;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};
    use tauri::async_runtime;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
    use uuid::Uuid;
    use zeroize::Zeroizing;

    /// Relays connected at the same time: one per open browser.
    const MAX_RELAYS: usize = 16;

    /// Keeps the channel open; dropping it closes every connection.
    pub struct ChannelGuard {
        open: Arc<AtomicBool>,
        task: async_runtime::JoinHandle<()>,
    }

    impl Drop for ChannelGuard {
        fn drop(&mut self) {
            // At once: no answer leaves after this, even before the tasks end.
            self.open.store(false, Ordering::SeqCst);
            self.task.abort();
        }
    }

    /// The channel of the current user.
    pub fn name() -> io::Result<String> {
        let sid = windows_security::user_sid()?;
        Ok(format!(r"\\.\pipe\{HOST_NAME}.{sid}"))
    }

    pub fn serve(name: &str, service: Arc<Service>) -> io::Result<ChannelGuard> {
        let name = name.to_string();
        let sid = windows_security::user_sid()?;
        let runtime = async_runtime::handle();
        let _inside = runtime.inner().enter();
        // An error when the name is taken: nobody can answer in our place.
        let mut listening = create(&name, &sid, true)?;
        let open = Arc::new(AtomicBool::new(true));
        let still_open = Arc::clone(&open);
        let task = async_runtime::spawn(async move {
            // Dropped with this task, which ends every connection.
            let mut relays = tokio::task::JoinSet::new();
            loop {
                while relays.try_join_next().is_some() {}
                if listening.connect().await.is_err() {
                    let _ = listening.disconnect();
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    continue;
                }
                // The next one exists before this one may end: the name is never free.
                match create(&name, &sid, false) {
                    Ok(next) => {
                        let relay = std::mem::replace(&mut listening, next);
                        let (service, open) = (Arc::clone(&service), Arc::clone(&still_open));
                        relays.spawn(async move {
                            let _ = answer(relay, service, open).await;
                        });
                    }
                    // Too many of them.
                    Err(_) => {
                        let _ = listening.disconnect();
                    }
                }
            }
        });
        Ok(ChannelGuard { open, task })
    }

    fn create(name: &str, sid: &str, first: bool) -> io::Result<NamedPipeServer> {
        let mut security = windows_security::OnlyUser::new(sid)?;
        let mut options = ServerOptions::new();
        options
            .first_pipe_instance(first)
            .reject_remote_clients(true)
            .max_instances(MAX_RELAYS + 1);
        // SAFETY: the pointer is a valid SECURITY_ATTRIBUTES for the whole call.
        unsafe { options.create_with_security_attributes_raw(name, security.as_ptr()) }
    }

    /// Tells the service that the connection ended, however it ended.
    struct Connection(Uuid, Arc<Service>);
    impl Drop for Connection {
        fn drop(&mut self) {
            self.1.closed(self.0);
        }
    }

    /// Answers one relay until it leaves or sends something that is not a request.
    async fn answer(
        mut pipe: NamedPipeServer,
        service: Arc<Service>,
        open: Arc<AtomicBool>,
    ) -> io::Result<()> {
        let bad = |_| io::Error::from(io::ErrorKind::InvalidData);
        let connection = Connection(Uuid::new_v4(), service);
        loop {
            let len = pipe.read_u32_le().await? as usize;
            if len > MAX_MESSAGE {
                return Err(io::ErrorKind::InvalidData.into());
            }
            let mut json = Zeroizing::new(vec![0; len]);
            pipe.read_exact(&mut json).await?;
            let request: Request = serde_json::from_slice(&json).map_err(bad)?;
            let (conn, service) = (connection.0, Arc::clone(&connection.1));
            // The vault may be busy for a second (Argon2): never on an async thread.
            let answer: Response = async_runtime::spawn_blocking(move || {
                service.handle(conn, request, Instant::now())
            })
            .await
            .map_err(|_| io::Error::from(io::ErrorKind::Other))?;
            if !open.load(Ordering::SeqCst) {
                return Ok(());
            }
            let json = sized_json(&answer).map_err(bad)?;
            if json.len() > MAX_MESSAGE {
                return Err(io::ErrorKind::InvalidData.into());
            }
            let mut message = Zeroizing::new(Vec::with_capacity(4 + json.len()));
            message.extend_from_slice(&(json.len() as u32).to_le_bytes());
            message.extend_from_slice(&json);
            pipe.write_all(&message).await?;
        }
    }

    /// Opens the channel, after checking that it was made by the user's own account.
    pub fn connect(name: &str) -> io::Result<File> {
        use std::os::windows::fs::OpenOptionsExt;
        /// The other side may know who we are, never act in our name.
        const SECURITY_IDENTIFICATION: u32 = 0x0001_0000;
        /// Another relay is being let in at this very moment.
        const ERROR_PIPE_BUSY: i32 = 231;
        let deadline = Instant::now() + Duration::from_secs(1);
        let pipe = loop {
            let opened = File::options()
                .read(true)
                .write(true)
                .security_qos_flags(SECURITY_IDENTIFICATION)
                .open(name);
            match opened {
                Err(e)
                    if e.raw_os_error() == Some(ERROR_PIPE_BUSY) && Instant::now() < deadline =>
                {
                    std::thread::sleep(Duration::from_millis(10));
                }
                other => break other?,
            }
        };
        let rights = windows_security::describe(&pipe)?;
        if !windows_security::is_ours(&rights, &windows_security::user_sid()?) {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(pipe)
    }
}

/// Access rights of the channel, in the text form of Windows ("SDDL").
#[cfg(windows)]
mod windows_security {
    use std::ffi::c_void;
    use std::fs::File;
    use std::io;
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::{CloseHandle, HANDLE, HLOCAL, LocalFree};
    use windows::Win32::Security::Authorization::{
        ConvertSecurityDescriptorToStringSecurityDescriptorW, ConvertSidToStringSidW,
        ConvertStringSecurityDescriptorToSecurityDescriptorW, GetSecurityInfo, SDDL_REVISION_1,
        SE_KERNEL_OBJECT,
    };
    use windows::Win32::Security::{
        DACL_SECURITY_INFORMATION, GetTokenInformation, OWNER_SECURITY_INFORMATION,
        PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER, TokenUser,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    use windows::core::{HSTRING, PWSTR};

    /// The account running this program ("S-1-5-21-…").
    pub fn user_sid() -> io::Result<String> {
        // SAFETY: the buffer is aligned for TOKEN_USER and as long as Windows is told; the token
        // is closed once.
        unsafe {
            let mut token = HANDLE::default();
            OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)?;
            let mut buffer = [0u64; 32];
            let mut len = 0;
            let read = GetTokenInformation(
                token,
                TokenUser,
                Some(buffer.as_mut_ptr().cast()),
                size_of_val(&buffer) as u32,
                &mut len,
            );
            let _ = CloseHandle(token);
            read?;
            let user = &*buffer.as_ptr().cast::<TOKEN_USER>();
            let mut text = PWSTR::null();
            ConvertSidToStringSidW(user.User.Sid, &mut text)?;
            take_text(text)
        }
    }

    /// Owner and rights of an open pipe.
    pub fn describe(pipe: &File) -> io::Result<String> {
        let wanted = OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION;
        // SAFETY: the handle is open for the whole call; what Windows allocates is freed once.
        unsafe {
            let mut descriptor = PSECURITY_DESCRIPTOR::default();
            GetSecurityInfo(
                HANDLE(pipe.as_raw_handle()),
                SE_KERNEL_OBJECT,
                wanted,
                None,
                None,
                None,
                None,
                Some(&mut descriptor),
            )
            .ok()?;
            let mut text = PWSTR::null();
            let converted = ConvertSecurityDescriptorToStringSecurityDescriptorW(
                descriptor,
                SDDL_REVISION_1,
                wanted,
                &mut text,
                None,
            );
            LocalFree(Some(HLOCAL(descriptor.0)));
            converted?;
            take_text(text)
        }
    }

    /// Made by `sid`, and open to nobody else.
    pub fn is_ours(rights: &str, sid: &str) -> bool {
        rights == format!("O:{sid}D:P(A;;FA;;;{sid})")
    }

    /// Copies then frees a text allocated by Windows.
    unsafe fn take_text(text: PWSTR) -> io::Result<String> {
        // SAFETY: the caller got `text` from Windows, ended by a zero, to be freed by LocalFree.
        unsafe {
            let copy = text.to_string();
            LocalFree(Some(HLOCAL(text.0.cast())));
            copy.map_err(|_| io::ErrorKind::InvalidData.into())
        }
    }

    /// Security attributes that let one account in, and make it the owner.
    pub struct OnlyUser(SECURITY_ATTRIBUTES);

    impl OnlyUser {
        pub fn new(sid: &str) -> io::Result<Self> {
            let rights = HSTRING::from(format!("O:{sid}D:P(A;;FA;;;{sid})"));
            let mut descriptor = PSECURITY_DESCRIPTOR::default();
            // SAFETY: `rights` lives during the call; the descriptor is freed by `drop`.
            unsafe {
                ConvertStringSecurityDescriptorToSecurityDescriptorW(
                    &rights,
                    SDDL_REVISION_1,
                    &mut descriptor,
                    None,
                )?;
            }
            Ok(Self(SECURITY_ATTRIBUTES {
                nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: descriptor.0,
                bInheritHandle: false.into(),
            }))
        }

        pub fn as_ptr(&mut self) -> *mut c_void {
            (&raw mut self.0).cast()
        }
    }

    impl Drop for OnlyUser {
        fn drop(&mut self) {
            // SAFETY: allocated by `new`, freed once.
            unsafe { LocalFree(Some(HLOCAL(self.0.lpSecurityDescriptor))) };
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::browser::links::Links;
    use crate::browser::protocol::{read_message, write_message};
    use crate::browser::service::Notifier;
    use crate::crypto::KdfParams;
    use crate::session::Session;
    use std::io::Write;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    use tempfile::TempDir;
    use uuid::Uuid;

    struct Quiet;
    impl Notifier for Quiet {
        fn browser_request(&self) {}
    }

    fn open(dir: &TempDir) -> (String, ChannelGuard, Arc<Service>) {
        let session = Session::new(
            dir.path().into(),
            Duration::from_secs(300),
            KdfParams::insecure_for_tests,
            Instant::now(),
        );
        let links = Links::load(dir.path());
        let service = Arc::new(Service::new(
            Arc::new(Mutex::new(session)),
            links,
            Box::new(Quiet),
        ));
        let name = format!(r"\\.\pipe\cipher-unit-test-{}", Uuid::new_v4());
        let guard = serve(&name, Arc::clone(&service)).unwrap();
        (name, guard, service)
    }

    fn ask(pipe: &mut std::fs::File, json: &str) -> Option<String> {
        write_message(pipe, json.as_bytes()).ok()?;
        let answer = read_message(pipe).ok()??;
        Some(String::from_utf8(answer.to_vec()).unwrap())
    }

    const HELLO: &str = r#"{"type":"hello"}"#;
    const UNLINKED: &str = r#"{"type":"state","state":"unlinked"}"#;

    #[test]
    fn several_relays_are_answered_until_the_channel_closes() {
        let dir = TempDir::new().unwrap();
        let (name, guard, _service) = open(&dir);
        let mut a = connect(&name).unwrap();
        let mut b = connect(&name).unwrap();
        for _ in 0..3 {
            assert_eq!(ask(&mut a, HELLO).as_deref(), Some(UNLINKED));
            assert_eq!(ask(&mut b, HELLO).as_deref(), Some(UNLINKED));
        }
        drop(guard);
        assert_eq!(ask(&mut a, HELLO), None);
        let deadline = Instant::now() + Duration::from_secs(5);
        while connect(&name).is_ok() {
            assert!(Instant::now() < deadline, "still open");
            std::thread::sleep(Duration::from_millis(10));
        }
        // The option can be turned on again.
        let (name, _guard, _service) = open(&dir);
        assert_eq!(
            ask(&mut connect(&name).unwrap(), HELLO).as_deref(),
            Some(UNLINKED)
        );
    }

    #[test]
    fn relays_arriving_together_are_all_let_in() {
        let dir = TempDir::new().unwrap();
        let (name, _guard, _service) = open(&dir);
        std::thread::scope(|scope| {
            for _ in 0..12 {
                scope.spawn(|| {
                    let mut pipe = connect(&name).unwrap();
                    assert_eq!(ask(&mut pipe, HELLO).as_deref(), Some(UNLINKED));
                });
            }
        });
    }

    #[test]
    fn garbage_closes_the_connection_and_the_next_one_works() {
        let dir = TempDir::new().unwrap();
        let (name, _guard, _service) = open(&dir);
        for bad in [&b"\xff\xff\xff\xff"[..], b"\x02\0\0\0[]", b"\x01\0\0\0{"] {
            let mut pipe = connect(&name).unwrap();
            pipe.write_all(bad).unwrap();
            assert!(!matches!(read_message(&mut pipe), Ok(Some(_))));
        }
        assert_eq!(
            ask(&mut connect(&name).unwrap(), HELLO).as_deref(),
            Some(UNLINKED)
        );
    }

    #[test]
    fn closing_the_relay_forgets_its_link() {
        let dir = TempDir::new().unwrap();
        let (name, _guard, service) = open(&dir);
        let mut pipe = connect(&name).unwrap();
        let answer = ask(&mut pipe, r#"{"type":"link","browser":"Chrome"}"#).unwrap();
        let code = service.links().pending(Instant::now()).unwrap().code;
        assert!(answer.contains(&code));
        drop(pipe);
        let deadline = Instant::now() + Duration::from_secs(5);
        while service.links().pending(Instant::now()).is_some() {
            assert!(Instant::now() < deadline, "still pending");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    fn a_channel_created_by_someone_else_first_is_an_error() {
        let dir = TempDir::new().unwrap();
        let (name, _guard, service) = open(&dir);
        assert!(serve(&name, service).is_err());
    }

    #[test]
    fn channel_is_limited_to_the_user() {
        let dir = TempDir::new().unwrap();
        let (name, _guard, _service) = open(&dir);
        let sid = windows_security::user_sid().unwrap();
        let rights = windows_security::describe(&connect(&name).unwrap()).unwrap();
        assert_eq!(rights, format!("O:{sid}D:P(A;;FA;;;{sid})"));
        assert!(self::name().unwrap().ends_with(&sid));
    }

    #[test]
    fn a_channel_of_another_owner_is_refused() {
        // "Everyone" may open this one, and it does not belong to the user alone.
        let sid = windows_security::user_sid().unwrap();
        assert!(windows_security::is_ours(
            &format!("O:{sid}D:P(A;;FA;;;{sid})"),
            &sid
        ));
        for other in ["O:SYD:P(A;;FA;;;SY)", "O:BAD:", "", &format!("O:{sid}1D:")] {
            assert!(!windows_security::is_ours(other, &sid), "{other}");
        }
    }
}
