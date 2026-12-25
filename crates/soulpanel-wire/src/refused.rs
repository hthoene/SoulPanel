//! Why something was not accepted.

use std::fmt;

/// Why a message, link or key was refused. Whoever sent it is told nothing but the end of the
/// connection; the reason is for our own log.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    /// Not a link of ours, or a damaged one.
    Link,
    /// Another main version of the protocol.
    Version,
    /// Shorter or longer than such a message can be.
    Length,
    /// A key that is none, or not the one the link names.
    Key,
    /// A signature that does not fit.
    Proof,
    /// Changed, repeated, left out, out of order, or sealed with another key.
    Seal,
    /// Opened, but not a frame as the protocol has it.
    Frame,
    /// The body does not hold what it should.
    Body,
    /// More than the limits allow.
    TooLarge,
    /// A message that has no place at this moment.
    Order,
    /// All numbers of this connection are used up; a new one makes new keys.
    Spent,
    /// The connection is over, also after any other refusal.
    Closed,
    /// The system gave no random numbers.
    Random,
}

impl Refused {
    /// The same word on both sides, in `vectors.json` and in logs.
    pub fn word(self) -> &'static str {
        match self {
            Self::Link => "link",
            Self::Version => "version",
            Self::Length => "length",
            Self::Key => "key",
            Self::Proof => "proof",
            Self::Seal => "seal",
            Self::Frame => "frame",
            Self::Body => "body",
            Self::TooLarge => "too-large",
            Self::Order => "order",
            Self::Spent => "spent",
            Self::Closed => "closed",
            Self::Random => "random",
        }
    }
}

impl fmt::Display for Refused {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.word())
    }
}

impl std::error::Error for Refused {}
