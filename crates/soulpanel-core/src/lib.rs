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
mod files;
pub mod guests;
mod kept;
mod limit;
mod pages;
mod raw;
pub mod record;
pub mod refusal;
pub mod rights;
pub mod roles;
mod save;
mod server;
mod session;
mod sessions;
pub mod settings;
mod sheet;
#[cfg(test)]
mod tests;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use soulkit::config::Current;

pub use data::{Answer, plain};
pub use desk::{Desk, Guest, Owner, Scope, Way};
pub use kept::Kept;
pub use pages::UNDO;
pub use save::{Head, Reply};
pub use server::{Ask, Away, Offers, Server, Standing, Then};
pub use session::{Browser, CAN, Do, Over, Session, Ticket};

pub use sessions::{Full, Listed, Sessions, Where};

use ask::Questions;
use disk::Disk;
use guests::Guests;
use rights::{For, Known};
use roles::{Mistake, Roles};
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
    /// Those that are open.
    pub sessions: Sessions,
    /// Whoever is invited: `guests.toml`.
    pub guests: Guests,
    roles: Mutex<Arc<Roles>>,
    settled: save::Settled,
    orders: save::Orders,
    /// What came and went in files during the last day.
    amount: files::Amount,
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

    /// The roles that count now.
    pub fn roles(&self) -> Arc<Roles> {
        Arc::clone(&self.roles.lock().unwrap_or_else(PoisonError::into_inner))
    }

    /// Reads `roles.toml`, or writes it at the first start. After a mistake the roles from before
    /// count; at the start those are the ones that are ready from the beginning.
    pub fn read_roles(&self) -> Result<(), WrongRoles> {
        let text = self.disk.roles().map_err(WrongRoles::Unread)?;
        let roles = Roles::parse(&text).map_err(WrongRoles::Mistake)?;
        *self.roles.lock().unwrap_or_else(PoisonError::into_inner) = Arc::new(roles);
        Ok(())
    }

    /// What a player may do of these at this moment. `None`: they are not in the game, so nobody can
    /// say.
    pub fn known_now(&self, player: u128, nodes: &[String]) -> Option<Known> {
        let roles = self.roles();
        let asked = Known::asked(nodes, &roles);
        let names: Vec<_> = asked.iter().map(String::as_str).collect();
        let standing = self.server.standing(player, &names)?;
        let level = self.settings.get().rights.level();
        let mut known = Known::default();
        let nobody = || Away {
            is_operator: false,
            may_join: false,
            denied: Vec::new(),
        };
        known
            .take(&asked, Some(standing), level, For::Changing, None, nobody)
            .ok()?;
        Some(known)
    }

    /// Nothing is open yet, and nothing was read.
    pub fn new(settings: Current<Settings>, server: Arc<dyn Server>, disk: Disk) -> Self {
        Self {
            settings,
            server,
            guests: Guests::new(disk.guests()),
            disk,
            questions: Questions::default(),
            sessions: Sessions::default(),
            roles: Mutex::default(),
            settled: save::Settled::default(),
            orders: save::Orders::default(),
            amount: files::Amount::default(),
            is_stopping: AtomicBool::new(false),
        }
    }
}

/// Why `roles.toml` does not count.
#[derive(Debug)]
pub enum WrongRoles {
    /// It cannot be read or written.
    Unread(std::io::Error),
    /// Something in it is wrong.
    Mistake(Mistake),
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
