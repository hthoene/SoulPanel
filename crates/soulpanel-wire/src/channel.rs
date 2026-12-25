//! Sealed messages in both directions, once the keys are known.

use std::fmt;

use crate::Refused;
use crate::crypto::Direction;
use crate::frame::{Frame, Kind, pack, unpack};
use crate::limits::{FRAME_HEAD, MAX_BODY, MAX_SEALED, PACK_FROM, PAD_TO, PIECE, TAG};

/// The two ends of a channel.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    /// Asks. What it sends may hold a new password, so it is padded and never packed.
    Browser,
    /// The game server: answers. What it sends is packed and not padded.
    Server,
}

impl Side {
    fn sends(self, kind: Kind) -> bool {
        match self {
            Self::Browser => matches!(kind, Kind::Question | Kind::Greeting),
            Self::Server => matches!(kind, Kind::Answer | Kind::News),
        }
    }
}

/// A whole message: put together, opened and unpacked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    /// What it is.
    pub kind: Kind,
    /// The number of the question; 0 for news and greetings.
    pub number: u32,
    /// CBOR, as the kind and the question have it.
    pub body: Vec<u8>,
}

/// One end of a connection with its keys. After the first refusal it is over.
pub struct Channel {
    side: Side,
    out: Direction,
    into: Direction,
    /// The beginning of a body whose rest has not come yet.
    begun: Option<(Message, bool)>,
    closed: bool,
}

impl Channel {
    /// The keys: what the browser seals with, then what the game server seals with.
    pub fn new(side: Side, [browser, server]: &[[u8; 32]; 2]) -> Result<Self, Refused> {
        let (out, into) = match side {
            Side::Browser => (browser, server),
            Side::Server => (server, browser),
        };
        Ok(Self {
            side,
            out: Direction::new(out)?,
            into: Direction::new(into)?,
            begun: None,
            closed: false,
        })
    }

    /// Seals a message, in several pieces if it is large. All of them have to be sent, in this order
    /// and before the next message.
    pub fn seal(&mut self, kind: Kind, number: u32, body: &[u8]) -> Result<Vec<Vec<u8>>, Refused> {
        if self.closed {
            return Err(Refused::Closed);
        }
        if !self.side.sends(kind) {
            return Err(Refused::Order);
        }
        if body.len() > MAX_BODY {
            return Err(Refused::TooLarge);
        }
        let (packed, pad_to) = match self.side {
            Side::Server if body.len() >= PACK_FROM => (pack(body), 1),
            Side::Server => (None, 1),
            Side::Browser => (None, PAD_TO),
        };
        let bytes = packed.as_deref().unwrap_or(body);
        let last = bytes.len().div_ceil(PIECE).max(1) - 1;
        (0..=last)
            .map(|piece| {
                let from = piece * PIECE;
                let to = bytes.len().min(from + PIECE);
                let frame = Frame {
                    kind,
                    number,
                    packed: packed.is_some(),
                    more: piece < last,
                    body: &bytes[from..to],
                };
                self.out.seal(frame.write(pad_to)?)
            })
            .collect()
    }

    /// Opens what the other side sent. `None`: a piece of a message whose rest is still to come.
    pub fn open(&mut self, sealed: Vec<u8>) -> Result<Option<Message>, Refused> {
        if self.closed {
            return Err(Refused::Closed);
        }
        let result = self.take(sealed);
        if result.is_err() {
            self.closed = true;
            self.begun = None;
        }
        result
    }

    fn take(&mut self, mut sealed: Vec<u8>) -> Result<Option<Message>, Refused> {
        if sealed.len() > MAX_SEALED {
            return Err(Refused::TooLarge);
        }
        if sealed.len() < TAG + FRAME_HEAD {
            return Err(Refused::Length);
        }
        let frame = Frame::read(self.into.open(&mut sealed)?)?;
        let from_browser = self.side == Side::Server;
        if self.side.sends(frame.kind) || from_browser && frame.packed {
            return Err(Refused::Frame);
        }
        let mut message = match self.begun.take() {
            None => Message {
                kind: frame.kind,
                number: frame.number,
                body: Vec::new(),
            },
            Some((message, packed))
                if (message.kind, message.number, packed)
                    == (frame.kind, frame.number, frame.packed) =>
            {
                message
            }
            Some(_) => return Err(Refused::Frame),
        };
        if message.body.len() + frame.body.len() > MAX_BODY {
            return Err(Refused::TooLarge);
        }
        message.body.extend(frame.body);
        if frame.more {
            self.begun = Some((message, frame.packed));
            return Ok(None);
        }
        if frame.packed {
            message.body = unpack(&message.body)?;
        }
        Ok(Some(message))
    }
}

impl fmt::Debug for Channel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Channel({:?})", self.side)
    }
}
