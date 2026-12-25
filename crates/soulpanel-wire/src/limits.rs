//! The bounds of the protocol. They protect memory on both sides, so they are no settings.

/// The main version. It stands in the link, in the path of the site and in every first message.
pub const VERSION: u8 = 1;

/// A sealed message, as the service passes it on.
pub const MAX_SEALED: usize = 256 * 1024;

/// What sealing adds: the tag of AES-GCM.
pub const TAG: usize = 16;

/// What a browser sends is filled up to a multiple of this, so that lengths tell less.
pub const PAD_TO: usize = 256;

/// A frame with its padding: the largest multiple of [`PAD_TO`] that fits when sealed.
pub const MAX_FRAME: usize = (MAX_SEALED - TAG) / PAD_TO * PAD_TO;

/// What stands before the body in a frame.
pub const FRAME_HEAD: usize = 10;

/// The part of a body one frame can hold.
pub const PIECE: usize = MAX_FRAME - FRAME_HEAD;

/// A body, put together and unpacked. Larger things are asked for in parts.
pub const MAX_BODY: usize = 1024 * 1024;

/// Bodies from this size on are packed. Below, the unpacking costs more than the bytes.
pub const PACK_FROM: usize = 512;

/// A sealed greeting: the only thing read from somebody whose key is not known yet.
pub const MAX_GREETING: usize = 4 * 1024;

/// Messages in one direction with the same key.
pub const MAX_MESSAGES: u64 = 1 << 32;

/// Browsers connected to a room at the same time, those included that have not said anything yet.
pub const MAX_BROWSERS: usize = 8;

/// Browsers that see a code at the same time.
pub const MAX_WAITING: usize = 3;

/// Wrong codes until the link is void.
pub const ATTEMPTS: u8 = 3;
