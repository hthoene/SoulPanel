//! What is sealed: a head of ten bytes, a body or a piece of one, and padding.
//!
//! | Bytes | Holds |
//! |---|---|
//! | 1 | [`Kind`] |
//! | 1 | bit 0: the body is packed (raw deflate); bit 1: more of it follows |
//! | 4 | number of the question, big-endian; 0 for news and greetings |
//! | 4 | length of what follows, big-endian |
//! | … | the body, then zeros |
//!
//! A kind from 128 on may be passed over by whoever does not know it, and so may the flags of bits 4
//! to 7. All others have to be understood.

use std::io::Read;

use flate2::Compression;
use flate2::read::{DeflateDecoder, DeflateEncoder};

use crate::Refused;
use crate::limits::{FRAME_HEAD, Most, PIECE};

const PACKED: u8 = 1;
const MORE: u8 = 2;
/// Flags that change nothing for somebody who does not know them.
const HARMLESS: u8 = 0xf0;
/// Kinds from here on may be passed over.
const SKIPPED: u8 = 128;

/// What a message is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Kind {
    /// The browser wants something.
    Question = 1,
    /// The game server answers the question of the same number.
    Answer = 2,
    /// The game server tells something nobody asked for.
    News = 3,
    /// The browser's first message.
    Greeting = 4,
}

/// One frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Frame<'a> {
    /// What the message is.
    pub kind: Kind,
    /// The number of the question.
    pub number: u32,
    /// Whether the body, once put together, has to be unpacked.
    pub packed: bool,
    /// Whether the next frame goes on with the same body.
    pub more: bool,
    /// The body, or a piece of it.
    pub body: &'a [u8],
}

impl<'a> Frame<'a> {
    /// The frame as bytes, filled up to a multiple of `pad_to`.
    pub fn write(&self, pad_to: usize, most: &Most) -> Result<Vec<u8>, Refused> {
        let length = u32::try_from(self.body.len()).map_err(|_| Refused::TooLarge)?;
        let whole = (FRAME_HEAD + self.body.len()).next_multiple_of(pad_to);
        if whole > most.frame() {
            return Err(Refused::TooLarge);
        }
        // Room for the tag, so that sealing does not move it.
        let mut bytes = Vec::with_capacity(whole + crate::limits::TAG);
        let flags = if self.packed { PACKED } else { 0 } | if self.more { MORE } else { 0 };
        bytes.extend([self.kind as u8, flags]);
        bytes.extend(self.number.to_be_bytes());
        bytes.extend(length.to_be_bytes());
        bytes.extend(self.body);
        bytes.resize(whole, 0);
        Ok(bytes)
    }

    /// Reads a frame. There is only one way to write each, apart from the amount of padding. `None`:
    /// of a kind this side does not know and may pass over.
    pub fn read(bytes: &'a [u8]) -> Result<Option<Self>, Refused> {
        let (&[kind, flags, n0, n1, n2, n3, l0, l1, l2, l3], rest) = bytes
            .split_first_chunk::<FRAME_HEAD>()
            .ok_or(Refused::Frame)?;
        let kind = match kind {
            1 => Kind::Question,
            2 => Kind::Answer,
            3 => Kind::News,
            4 => Kind::Greeting,
            SKIPPED.. => return Ok(None),
            _ => return Err(Refused::Frame),
        };
        let number = u32::from_be_bytes([n0, n1, n2, n3]);
        let length = u32::from_be_bytes([l0, l1, l2, l3]) as usize;
        let (body, padding) = rest.split_at_checked(length).ok_or(Refused::Frame)?;
        let (packed, more) = (flags & PACKED != 0, flags & MORE != 0);
        let numbered = matches!(kind, Kind::Question | Kind::Answer);
        if flags & !(PACKED | MORE | HARMLESS) != 0
            || !numbered && number != 0
            // Only the last piece may be short, so a body has few of them.
            || more && length < PIECE
            || padding.iter().any(|byte| *byte != 0)
        {
            return Err(Refused::Frame);
        }
        Ok(Some(Self {
            kind,
            number,
            packed,
            more,
            body,
        }))
    }
}

/// Packs a body, if that makes it smaller.
pub(crate) fn pack(body: &[u8]) -> Option<Vec<u8>> {
    let mut packed = Vec::with_capacity(body.len() / 4);
    DeflateEncoder::new(body, Compression::fast())
        .read_to_end(&mut packed)
        .ok()?;
    (packed.len() < body.len()).then_some(packed)
}

/// Unpacks a body and stops as soon as it gets too large.
pub(crate) fn unpack(packed: &[u8], most: u32) -> Result<Vec<u8>, Refused> {
    let mut body = Vec::new();
    let mut decoder = DeflateDecoder::new(packed);
    decoder
        .by_ref()
        .take(u64::from(most) + 1)
        .read_to_end(&mut body)
        .map_err(|_| Refused::Body)?;
    if body.len() > most as usize {
        return Err(Refused::TooLarge);
    }
    if decoder.total_in() != packed.len() as u64 {
        return Err(Refused::Body);
    }
    Ok(body)
}
