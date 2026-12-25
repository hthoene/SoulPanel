//! What decides in the panel, without a server, a connection or a thread of its own.
//!
//! - [`Session`]: one link and the browser behind it, from the code to the end,
//! - [`Desk`]: answers what that browser asks, as far as its person may,
//! - [`rights`]: who may do what,
//! - [`Server`]: what all of this needs from the game server,
//! - [`disk`]: the only place that touches files, all in the plugin's own folder.

#![forbid(unsafe_code)]

pub mod ask;
mod data;
mod desk;
pub mod disk;
mod limit;
mod pages;
pub mod rights;
mod save;
mod server;
mod session;
pub mod settings;
#[cfg(test)]
mod tests;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use soulkit::config::Current;

pub use data::{Answer, plain};
pub use desk::{Desk, Owner, Scope, Way};
pub use save::Reply;
pub use server::{Ask, Offers, Server, Standing};
pub use session::{Browser, CAN, Do, Over, Session, Ticket};

use ask::Questions;
use disk::Disk;
use settings::Settings;

/// What all sessions share.
#[derive(Debug)]
pub struct Shared {
    /// The settings.
    pub settings: Current<Settings>,
    /// The game server.
    pub server: Arc<dyn Server>,
    /// Our files.
    pub disk: Disk,
    /// Questions to people in the game.
    pub questions: Questions,
    settled: save::Settled,
    is_stopping: AtomicBool,
}

impl Shared {
    /// The plugin stops: nobody waits any longer for the end of a save. It is looked up at the next
    /// start.
    pub fn stop(&self) {
        self.is_stopping.store(true, Ordering::Release);
    }

    fn is_stopping(&self) -> bool {
        self.is_stopping.load(Ordering::Acquire)
    }

    /// Nothing is open yet, and nothing was read.
    pub fn new(settings: Current<Settings>, server: Arc<dyn Server>, disk: Disk) -> Self {
        Self {
            settings,
            server,
            disk,
            questions: Questions::default(),
            settled: save::Settled::default(),
            is_stopping: AtomicBool::new(false),
        }
    }
}

/// Seconds since 1970.
pub fn now() -> u64 {
    let since = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    since.map_or(0, |since| since.as_secs())
}

/// Eight letters by which people tell keys apart.
fn digest_name(key: &[u8]) -> String {
    data::hex(&data::digest_of(key)[..4])
}
