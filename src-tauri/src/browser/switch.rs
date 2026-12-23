//! The option "fill in the browser": the registration and the channel exist only while it is on.

use super::channel::{self, ChannelGuard};
use super::registration::Registration;
use super::service::Service;
use std::io;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

pub struct Switch {
    pub service: Arc<Service>,
    registration: Registration,
    relay: PathBuf,
    channel_name: String,
    channel: Mutex<Option<ChannelGuard>>,
}

impl Switch {
    pub fn new(
        service: Arc<Service>,
        registration: Registration,
        relay: PathBuf,
        channel_name: String,
    ) -> Self {
        Self {
            service,
            registration,
            relay,
            channel_name,
            channel: Mutex::new(None),
        }
    }

    pub fn is_on(&self) -> bool {
        self.channel().is_some()
    }

    /// Also run at each start: Cipher may have moved. A failure leaves everything off.
    pub fn turn_on(&self) -> io::Result<()> {
        let mut channel = self.channel();
        if channel.is_some() {
            return Ok(());
        }
        self.registration.register(&self.relay)?;
        // Turned off a moment ago, the previous channel may still be closing.
        let deadline = Instant::now() + Duration::from_secs(1);
        let opened = loop {
            match channel::serve(&self.channel_name, Arc::clone(&self.service)) {
                Err(_) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(20));
                }
                other => break other,
            }
        };
        match opened {
            Ok(opened) => {
                *channel = Some(opened);
                Ok(())
            }
            Err(e) => {
                let _ = self.registration.unregister();
                Err(e)
            }
        }
    }

    /// The channel closes even when the registration cannot be removed.
    pub fn turn_off(&self) -> io::Result<()> {
        *self.channel() = None;
        self.registration.unregister()
    }

    fn channel(&self) -> MutexGuard<'_, Option<ChannelGuard>> {
        self.channel.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::super::links::Links;
    use super::super::registration::testing::{Bench, bench};
    use super::super::service::Notifier;
    use super::*;
    use crate::crypto::KdfParams;
    use crate::session::Session;
    use tempfile::TempDir;

    struct Quiet;
    impl Notifier for Quiet {
        fn browser_request(&self) {}
    }

    /// The switch and, on the same branch, a view of the registry.
    fn make(dir: &TempDir, relay_exists: bool) -> (Switch, Bench) {
        let session = Session::new(
            dir.path().into(),
            Duration::from_secs(300),
            KdfParams::insecure_for_tests,
            Instant::now(),
        );
        let service = Service::new(
            Arc::new(Mutex::new(session)),
            Links::load(dir.path()),
            Box::new(Quiet),
        );
        let view = bench(dir.path());
        let relay = dir.path().join("cipher-bridge.exe");
        if relay_exists {
            std::fs::write(&relay, b"").unwrap();
        }
        let name = format!(r"\\.\pipe\cipher-unit-test-{}", uuid::Uuid::new_v4());
        (
            Switch::new(Arc::new(service), view.0.clone(), relay, name),
            view,
        )
    }

    #[test]
    fn channel_and_registration_exist_only_while_on() {
        let dir = TempDir::new().unwrap();
        let (switch, view) = make(&dir, true);
        assert!(!switch.is_on());
        assert!(channel::connect(&switch.channel_name).is_err());
        for _ in 0..2 {
            switch.turn_on().unwrap();
            // Twice: nothing changes.
            switch.turn_on().unwrap();
            assert!(switch.is_on() && channel::connect(&switch.channel_name).is_ok());
            assert!(view.values().iter().all(Option::is_some));
            switch.turn_off().unwrap();
            assert!(!switch.is_on());
            assert_eq!(view.values(), [None, None]);
        }
    }

    #[test]
    fn failed_registration_leaves_the_option_off() {
        let dir = TempDir::new().unwrap();
        let (switch, view) = make(&dir, false);
        assert!(switch.turn_on().is_err());
        assert!(!switch.is_on());
        assert!(channel::connect(&switch.channel_name).is_err());
        assert_eq!(view.values(), [None, None]);
    }

    #[test]
    fn taken_channel_leaves_the_option_off() {
        let dir = TempDir::new().unwrap();
        let (switch, view) = make(&dir, true);
        let _taken = channel::serve(&switch.channel_name, Arc::clone(&switch.service)).unwrap();
        assert!(switch.turn_on().is_err());
        assert!(!switch.is_on());
        assert_eq!(view.values(), [None, None]);
    }

    #[test]
    fn enabled_option_is_registered_again_at_startup() {
        let dir = TempDir::new().unwrap();
        let (mut switch, view) = make(&dir, true);
        switch.turn_on().unwrap();
        let moved = dir.path().join("moved").join("cipher-bridge.exe");
        std::fs::create_dir(moved.parent().unwrap()).unwrap();
        std::fs::write(&moved, b"").unwrap();
        *switch.channel.lock().unwrap() = None;
        switch.relay = moved;
        switch.channel_name.push('2');
        switch.turn_on().unwrap();
        let manifest = std::fs::read_to_string(view.values()[0].as_ref().unwrap()).unwrap();
        assert!(manifest.contains("moved"));
    }
}
