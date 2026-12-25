//! The part of the link behind `#`: which room, the secret, and whom to expect there.

use std::fmt;

use crate::Refused;
use crate::crypto::sha256;

const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/// The name of a room at the service. It follows from the [`Token`], so nobody can open a room whose
/// name they have only seen, not even after it has ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Room(pub [u8; 16]);

/// What opens a room. Only the game server and the service know it.
#[derive(Clone, PartialEq, Eq)]
pub struct Token(pub [u8; 32]);

impl Token {
    /// The room this token opens.
    pub fn room(&self) -> Room {
        Room(half(&sha256(&[b"soulpanel 1 room", &self.0])))
    }
}

impl fmt::Debug for Token {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Token")
    }
}

/// What a link tells a browser. Written, it is the version `1` and 64 letters of base64url.
#[derive(Clone, PartialEq, Eq)]
pub struct Link {
    /// Where to go.
    pub room: Room,
    /// Goes into the keys: whoever does not know it cannot say a word.
    pub secret: [u8; 16],
    /// The first half of the SHA-256 of the game server's key.
    pub server: [u8; 16],
}

impl Link {
    /// Reads what stands behind the `#`.
    pub fn parse(text: &str) -> Result<Self, Refused> {
        let (version, letters) = text.as_bytes().split_first().ok_or(Refused::Link)?;
        if letters.len() != 64 || !version.is_ascii_digit() {
            return Err(Refused::Link);
        }
        let mut bytes = [0; 48];
        for (four, three) in letters
            .as_chunks::<4>()
            .0
            .iter()
            .zip(bytes.as_chunks_mut::<3>().0)
        {
            let mut bits = 0;
            for letter in four {
                let value = LETTERS
                    .iter()
                    .position(|l| l == letter)
                    .ok_or(Refused::Link)?;
                bits = bits << 6 | u32::try_from(value).map_err(|_| Refused::Link)?;
            }
            three.copy_from_slice(&bits.to_be_bytes()[1..]);
        }
        if *version != b'1' {
            return Err(Refused::Version);
        }
        let part = |at: usize| {
            let mut part = [0; 16];
            part.copy_from_slice(&bytes[at..at + 16]);
            part
        };
        Ok(Self {
            room: Room(part(0)),
            secret: part(16),
            server: part(32),
        })
    }
}

impl fmt::Display for Link {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("1")?;
        for [a, b, c] in [self.room.0, self.secret, self.server]
            .concat()
            .as_chunks::<3>()
            .0
        {
            let bits = u32::from_be_bytes([0, *a, *b, *c]);
            for shift in [18, 12, 6, 0] {
                write!(f, "{}", char::from(LETTERS[(bits >> shift & 63) as usize]))?;
            }
        }
        Ok(())
    }
}

impl fmt::Debug for Link {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Link({:?})", self.room)
    }
}

/// The half of a checksum that names a room or a key.
pub(crate) fn half(checksum: &[u8; 32]) -> [u8; 16] {
    let mut half = [0; 16];
    half.copy_from_slice(&checksum[..16]);
    half
}
