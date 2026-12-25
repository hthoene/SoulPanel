//! The outer envelope: what browser and game server say to the service, and it to them. It is all
//! the service ever reads. Each message is one binary message of the WebSocket: a word of one byte,
//! what belongs to it, and fields a later version may have added. `docs/protocol.md` 5 says what an
//! unknown word and an unknown field mean: from 128 on they may be passed over, below not.

use crate::door::At;
use crate::limits::{MAX_BROWSERS, MAX_SEALED, VERSION};
use crate::{Refused, Room, Token};

const JOIN: u8 = 1;
const OPEN: u8 = 2;
const PASS: u8 = 3;
const HERE: u8 = 4;
const AWAY: u8 = 5;
const CAME: u8 = 6;
const LEFT: u8 = 7;
const DISMISS: u8 = 8;
const END: u8 = 9;

/// Words and fields from here on may be passed over by whoever does not know them.
const SKIPPED: u8 = 128;
const CAN: u8 = 128;
const MESSAGE: u8 = 129;
const BROWSERS: u8 = 130;

/// The longest message that is none to be passed on. So it is also the longest first message.
pub const MAX_WORD: usize = 1024;

/// What a side says about itself in its first message, and the service in its answer. Whatever is not
/// said is as in the first version.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct About {
    /// What it can do beyond the first version: short words of letters, digits and hyphens.
    pub can: Vec<String>,
    /// The largest sealed message it takes; [`MAX_SEALED`] at least.
    pub message: u32,
    /// How many browsers it takes in a room; [`MAX_BROWSERS`] at least.
    pub browsers: u16,
}

impl Default for About {
    fn default() -> Self {
        #[allow(clippy::cast_possible_truncation, reason = "constants of 2^18 and 8")]
        Self {
            can: Vec::new(),
            message: MAX_SEALED as u32,
            browsers: MAX_BROWSERS as u16,
        }
    }
}

impl About {
    fn write(&self, mut bytes: Vec<u8>) -> Vec<u8> {
        let usual = Self::default();
        let mut field = |kind: u8, value: &[u8]| {
            // Longer than 1 KiB is refused by everybody, so this is never cut.
            let length = u16::try_from(value.len()).unwrap_or(u16::MAX);
            bytes.push(kind);
            bytes.extend(length.to_be_bytes());
            bytes.extend(&value[..usize::from(length)]);
        };
        if !self.can.is_empty() {
            field(CAN, self.can.join(" ").as_bytes());
        }
        if self.message != usual.message {
            field(MESSAGE, &self.message.to_be_bytes());
        }
        if self.browsers != usual.browsers {
            field(BROWSERS, &self.browsers.to_be_bytes());
        }
        bytes
    }

    fn read(bytes: &[u8]) -> Result<Self, Refused> {
        let usual = Self::default();
        let mut about = usual.clone();
        fields(bytes, |kind, value| {
            match kind {
                CAN => {
                    let words = str::from_utf8(value).map_err(|_| Refused::Body)?;
                    let words = words.split(' ').filter(|word| !word.is_empty());
                    about.can = words.map(str::to_owned).collect();
                }
                MESSAGE => {
                    let value = value.try_into().map_err(|_| Refused::Length)?;
                    about.message = u32::from_be_bytes(value).max(usual.message);
                }
                BROWSERS => {
                    let value = value.try_into().map_err(|_| Refused::Length)?;
                    about.browsers = u16::from_be_bytes(value).max(usual.browsers);
                }
                _ => return Ok(false),
            }
            Ok(true)
        })?;
        Ok(about)
    }
}

/// Goes through the fields at the end of a message: kind, length in two bytes, value. `known` says
/// whether it knows a kind; one it does not know is a mistake below 128.
fn fields(
    mut bytes: &[u8],
    mut known: impl FnMut(u8, &[u8]) -> Result<bool, Refused>,
) -> Result<(), Refused> {
    while let Some((&[kind, high, low], rest)) = bytes.split_first_chunk() {
        let length = usize::from(u16::from_be_bytes([high, low]));
        let (value, rest) = rest.split_at_checked(length).ok_or(Refused::Length)?;
        if !known(kind, value)? && kind < SKIPPED {
            return Err(Refused::Order);
        }
        bytes = rest;
    }
    if bytes.is_empty() {
        Ok(())
    } else {
        Err(Refused::Length)
    }
}

/// What the envelope adds to a sealed message at most: the word and the number of the browser.
pub const HEAD: usize = 5;

/// From a browser to the service.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FromBrowser<'a> {
    /// The first message, and only that: into this room.
    Join(Room, About),
    /// For the game server.
    Pass(&'a [u8]),
}

/// From the service to a browser.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ToBrowser<'a> {
    /// The game server is in the room, also: again. A new exchange begins.
    Here(About),
    /// The game server is not in the room at the moment. The keys are worth nothing any more.
    Away,
    /// From the game server.
    Pass(&'a [u8]),
}

/// From the game server to the service.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FromHost<'a> {
    /// The first message, and only that: opens the room of this token, or takes it over again.
    Open(Token, About),
    /// For this browser.
    Pass(At, &'a [u8]),
    /// End the connection of this browser.
    Dismiss(At),
    /// End the room.
    End,
}

/// From the service to the game server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ToHost<'a> {
    /// The room is open. Browsers that are in it already follow as [`Self::Came`].
    Here(About),
    /// A browser has come. Its number is used once in the life of a room.
    Came(At),
    /// A browser has gone.
    Left(At),
    /// From this browser.
    Pass(At, &'a [u8]),
}

/// Why the service ends a connection: the code of the WebSocket's close message. Of those a side does
/// not know, 4100 to 4199 are final, and after all others it tries again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[repr(u16)]
pub enum Close {
    /// No such room.
    NoRoom = 4001,
    /// A limit of the service: rooms, or browsers in a room.
    Full = 4002,
    /// Too much, too fast, or not read fast enough.
    TooMuch = 4003,
    /// The room was ended.
    Over = 4004,
    /// Not a message of this protocol, or a main version the service does not know.
    Protocol = 4005,
    /// Nothing heard for too long.
    Silent = 4006,
    /// The game server has opened the room again over another connection.
    Replaced = 4007,
    /// The game server has sent this browser away. It may come back, with new keys.
    Dismissed = 4008,
    /// The service is stopping and will be back.
    Restart = 4009,
    /// The operator has switched off this main version.
    VersionOff = 4010,
    /// No browser was in the room for too long. The game server may open it again at once.
    Empty = 4011,
}

fn first(word: u8, rest: &[u8], about: &About) -> Vec<u8> {
    about.write([&[word, VERSION], rest].concat())
}

fn numbered(word: u8, at: At, rest: &[u8]) -> Vec<u8> {
    [&[word], &at.to_be_bytes()[..], rest].concat()
}

/// The rest of a first message, whose version has to be ours.
fn versioned<const N: usize>(rest: &[u8]) -> Result<([u8; N], About), Refused> {
    match rest.split_first() {
        Some((&VERSION, rest)) => {
            let (name, rest) = rest.split_first_chunk().ok_or(Refused::Length)?;
            Ok((*name, About::read(rest)?))
        }
        Some(_) => Err(Refused::Version),
        None => Err(Refused::Length),
    }
}

/// How large it may be is known to whoever receives it, before it is there as a whole.
fn passed(bytes: &[u8]) -> Result<&[u8], Refused> {
    if bytes.is_empty() {
        Err(Refused::Length)
    } else {
        Ok(bytes)
    }
}

fn number(rest: &[u8]) -> Result<(At, &[u8]), Refused> {
    let (at, rest) = rest.split_first_chunk().ok_or(Refused::Length)?;
    Ok((At::from_be_bytes(*at), rest))
}

/// Nothing but fields, of which none is known yet.
fn alone<T>(value: T, rest: &[u8]) -> Result<Option<T>, Refused> {
    fields(rest, |_, _| Ok(false))?;
    Ok(Some(value))
}

fn word(bytes: &[u8]) -> Result<(u8, &[u8]), Refused> {
    let (&word, rest) = bytes.split_first().ok_or(Refused::Length)?;
    if word != PASS && bytes.len() > MAX_WORD {
        return Err(Refused::TooLarge);
    }
    Ok((word, rest))
}

/// What an unknown word means.
fn unknown<T>(word: u8) -> Result<Option<T>, Refused> {
    if word < SKIPPED {
        Err(Refused::Order)
    } else {
        Ok(None)
    }
}

impl<'a> FromBrowser<'a> {
    /// The message as bytes.
    pub fn write(&self) -> Vec<u8> {
        match self {
            Self::Join(room, about) => first(JOIN, &room.0, about),
            Self::Pass(bytes) => [&[PASS], *bytes].concat(),
        }
    }

    /// Reads a message. `None`: a later version's, to be passed over.
    pub fn read(bytes: &'a [u8]) -> Result<Option<Self>, Refused> {
        match word(bytes)? {
            (JOIN, rest) => {
                let (room, about) = versioned(rest)?;
                Ok(Some(Self::Join(Room(room), about)))
            }
            (PASS, rest) => Ok(Some(Self::Pass(passed(rest)?))),
            (word, _) => unknown(word),
        }
    }
}

impl<'a> ToBrowser<'a> {
    /// The message as bytes.
    pub fn write(&self) -> Vec<u8> {
        match self {
            Self::Here(about) => about.write(vec![HERE]),
            Self::Away => vec![AWAY],
            Self::Pass(bytes) => [&[PASS], *bytes].concat(),
        }
    }

    /// Reads a message. `None`: a later version's, to be passed over.
    pub fn read(bytes: &'a [u8]) -> Result<Option<Self>, Refused> {
        match word(bytes)? {
            (HERE, rest) => Ok(Some(Self::Here(About::read(rest)?))),
            (AWAY, rest) => alone(Self::Away, rest),
            (PASS, rest) => Ok(Some(Self::Pass(passed(rest)?))),
            (word, _) => unknown(word),
        }
    }
}

impl<'a> FromHost<'a> {
    /// The message as bytes.
    pub fn write(&self) -> Vec<u8> {
        match self {
            Self::Open(token, about) => first(OPEN, &token.0, about),
            Self::Pass(at, bytes) => numbered(PASS, *at, bytes),
            Self::Dismiss(at) => numbered(DISMISS, *at, &[]),
            Self::End => vec![END],
        }
    }

    /// Reads a message. `None`: a later version's, to be passed over.
    pub fn read(bytes: &'a [u8]) -> Result<Option<Self>, Refused> {
        match word(bytes)? {
            (OPEN, rest) => {
                let (token, about) = versioned(rest)?;
                Ok(Some(Self::Open(Token(token), about)))
            }
            (PASS, rest) => {
                let (at, rest) = number(rest)?;
                Ok(Some(Self::Pass(at, passed(rest)?)))
            }
            (DISMISS, rest) => {
                let (at, rest) = number(rest)?;
                alone(Self::Dismiss(at), rest)
            }
            (END, rest) => alone(Self::End, rest),
            (word, _) => unknown(word),
        }
    }
}

impl<'a> ToHost<'a> {
    /// The message as bytes.
    pub fn write(&self) -> Vec<u8> {
        match self {
            Self::Here(about) => about.write(vec![HERE]),
            Self::Came(at) => numbered(CAME, *at, &[]),
            Self::Left(at) => numbered(LEFT, *at, &[]),
            Self::Pass(at, bytes) => numbered(PASS, *at, bytes),
        }
    }

    /// Reads a message. `None`: a later version's, to be passed over.
    pub fn read(bytes: &'a [u8]) -> Result<Option<Self>, Refused> {
        match word(bytes)? {
            (HERE, rest) => Ok(Some(Self::Here(About::read(rest)?))),
            (CAME, rest) => {
                let (at, rest) = number(rest)?;
                alone(Self::Came(at), rest)
            }
            (LEFT, rest) => {
                let (at, rest) = number(rest)?;
                alone(Self::Left(at), rest)
            }
            (PASS, rest) => {
                let (at, rest) = number(rest)?;
                Ok(Some(Self::Pass(at, passed(rest)?)))
            }
            (word, _) => unknown(word),
        }
    }
}
