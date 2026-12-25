//! What browser, service and game server say to each other. `docs/protocol.md` is the description,
//! `site/src/wire/` the browser's side, and `vectors.json` holds both to the same bytes.
//!
//! Nothing here opens a connection, reads a clock or starts a thread. From the outside in:
//!
//! - [`relay`]: the outer envelope, the only part the service reads,
//! - [`Host`]: the game server's side of one session, with the [`door`] that lets one browser in,
//! - [`exchange`]: the keys, made anew for every connection,
//! - [`Channel`]: sealed messages, made of [`frame`]s,
//! - [`news`]: what is said about the session itself.

#![forbid(unsafe_code)]

pub mod channel;
mod crypto;
pub mod door;
pub mod exchange;
pub mod frame;
mod host;
mod invitation;
pub mod limits;
mod link;
pub mod news;
mod refused;
pub mod relay;
#[cfg(any(test, feature = "testing"))]
pub mod testing;
#[cfg(test)]
mod tests;

pub use channel::{Channel, Message, Side};
pub use host::{Host, Step};
pub use invitation::Invitation;
pub use link::{Link, Room, Token};
pub use refused::Refused;
