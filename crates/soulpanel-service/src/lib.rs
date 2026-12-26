//! The service between browsers and game servers: it delivers the website and passes on messages it
//! cannot read. `docs/protocol.md` describes what it is told, `docs/hosting.md` how it is run.
//!
//! - [`Settings`]: environment variables; [`orders`]: what the operator can do while it runs,
//! - [`rooms`]: who is in which room and what they may; knows no connection and no clock,
//! - [`addresses`], [`meter`]: the limits for each address, and the measure they are made of,
//! - [`guard`]: password and tokens, while it is not open to everybody,
//! - [`line`](mod@line), [`budget`]: what waits to be sent, for one connection and for all,
//! - [`frames`], [`connection`]: the WebSocket, [`http`]: everything before it, [`site`]: the files.

#![forbid(unsafe_code)]

pub mod addresses;
pub mod budget;
pub mod connection;
pub mod frames;
pub mod guard;
pub mod http;
pub mod line;
pub mod log;
pub mod meter;
pub mod orders;
pub mod rooms;
mod service;
pub mod settings;
pub mod site;

pub use service::{Service, listen};
pub use settings::Settings;

#[cfg(test)]
mod tests;
