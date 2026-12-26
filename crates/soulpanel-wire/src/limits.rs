//! The bounds of the protocol. They protect memory on both sides, so they are no settings.
//!
//! [`MAX_SEALED`], [`MAX_BODY`] and [`MAX_BROWSERS`] are the least every side takes. Whoever takes
//! more says so ([`Most`], [`crate::relay::About`]), and gets more only from a side that knows it.

use serde::{Deserialize, Serialize};

/// The main version. It stands in the link, in the path of the site and in every first message.
pub const VERSION: u8 = 1;

/// A sealed message, as the service passes it on.
pub const MAX_SEALED: usize = 256 * 1024;

/// What sealing adds: the tag of AES-GCM.
pub const TAG: usize = 16;

/// What a browser sends is filled up to a multiple of this, so that lengths tell less.
pub const PAD_TO: usize = 256;

/// A frame with its padding: the largest multiple of [`PAD_TO`] that fits when sealed, in the
/// smallest message every side takes.
pub const MAX_FRAME: usize = (MAX_SEALED - TAG) / PAD_TO * PAD_TO;

/// What stands before the body in a frame.
pub const FRAME_HEAD: usize = 10;

/// The part of a body such a frame can hold, and the least a piece holds that is not the last.
pub const PIECE: usize = MAX_FRAME - FRAME_HEAD;

/// A body, put together and unpacked. Larger things are asked for in parts.
pub const MAX_BODY: usize = 1024 * 1024;

/// What a side takes, as it says in the greeting and with [`crate::news::News::Open`]. What is missing
/// or smaller counts as the least.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Most {
    /// A sealed message.
    pub message: u32,
    /// A body, put together and unpacked.
    pub body: u32,
}

/// What every side takes.
impl Default for Most {
    fn default() -> Self {
        #[allow(
            clippy::cast_possible_truncation,
            reason = "both constants are below 2^21"
        )]
        Self {
            message: MAX_SEALED as u32,
            body: MAX_BODY as u32,
        }
    }
}

impl Most {
    /// With the least every side takes instead of anything smaller.
    #[must_use]
    pub fn checked(self) -> Self {
        let least = Self::default();
        Self {
            message: self.message.max(least.message),
            body: self.body.max(least.body),
        }
    }

    /// The body of a piece that has more pieces behind it.
    pub(crate) fn piece(self) -> usize {
        self.frame() - FRAME_HEAD
    }

    /// A frame with its padding.
    pub(crate) fn frame(self) -> usize {
        (self.message as usize - TAG) / PAD_TO * PAD_TO
    }
}

/// Bodies from this size on are packed. Below, the unpacking costs more than the bytes.
pub const PACK_FROM: usize = 512;

/// A sealed greeting: the only thing read from somebody whose key is not known yet.
pub const MAX_GREETING: usize = 4 * 1024;

/// Bytes passed over before the first message of an exchange. What was on its way for the connection
/// before comes first, and nobody else has a reason to send any.
pub const MAX_LATE: usize = 2 * MAX_SEALED;

/// Messages in one direction with the same key.
pub const MAX_MESSAGES: u64 = 1 << 32;

/// Browsers a room takes at the same time at least, those included that have not said anything yet.
pub const MAX_BROWSERS: usize = 8;

/// Browsers that see a code at the same time.
pub const MAX_WAITING: usize = 3;

/// Wrong codes until the link is void.
pub const ATTEMPTS: u8 = 3;
