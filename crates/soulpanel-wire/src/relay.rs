//! The outer envelope: what browser and game server say to the service, and it to them. It is all
//! the service ever reads. Each message is one binary message of the WebSocket: a word of one byte,
//! then what belongs to it.

use crate::door::At;
use crate::limits::{MAX_SEALED, VERSION};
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

/// What the envelope adds to a sealed message at most: the word and the number of the browser.
pub const HEAD: usize = 5;

/// From a browser to the service.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FromBrowser<'a> {
    /// The first message, and only that: into this room.
    Join(Room),
    /// For the game server.
    Pass(&'a [u8]),
}

/// From the service to a browser.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToBrowser<'a> {
    /// The game server is in the room, also: again. A new exchange begins.
    Here,
    /// The game server is not in the room at the moment. The keys are worth nothing any more.
    Away,
    /// From the game server.
    Pass(&'a [u8]),
}

/// From the game server to the service.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FromHost<'a> {
    /// The first message, and only that: opens the room of this token, or takes it over again.
    Open(Token),
    /// For this browser.
    Pass(At, &'a [u8]),
    /// End the connection of this browser.
    Dismiss(At),
    /// End the room.
    End,
}

/// From the service to the game server.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToHost<'a> {
    /// The room is open. Browsers that are in it already follow as [`Self::Came`].
    Here,
    /// A browser has come. Its number is used once in the life of a room.
    Came(At),
    /// A browser has gone.
    Left(At),
    /// From this browser.
    Pass(At, &'a [u8]),
}

/// Why the service ends a connection: the code of the WebSocket's close message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u16)]
pub enum Close {
    /// No such room.
    NoRoom = 4001,
    /// A limit of the service: rooms, or browsers in a room.
    Full = 4002,
    /// Too much, too fast, or not read fast enough.
    TooMuch = 4003,
    /// The game server has sent this browser away, or the room is over.
    Over = 4004,
    /// Not a message of this protocol, or another main version.
    Protocol = 4005,
    /// Nothing heard for too long.
    Silent = 4006,
    /// The game server has opened the room again over another connection.
    Replaced = 4007,
}

fn first(word: u8, rest: &[u8]) -> Vec<u8> {
    [&[word, VERSION], rest].concat()
}

fn numbered(word: u8, at: At, rest: &[u8]) -> Vec<u8> {
    [&[word], &at.to_be_bytes()[..], rest].concat()
}

/// The rest of a first message, whose version has to be ours.
fn versioned<const N: usize>(rest: &[u8]) -> Result<[u8; N], Refused> {
    match rest.split_first() {
        Some((&VERSION, rest)) => rest.try_into().map_err(|_| Refused::Length),
        Some(_) => Err(Refused::Version),
        None => Err(Refused::Length),
    }
}

fn passed(bytes: &[u8]) -> Result<&[u8], Refused> {
    match bytes.len() {
        0 => Err(Refused::Length),
        1..=MAX_SEALED => Ok(bytes),
        _ => Err(Refused::TooLarge),
    }
}

fn number(rest: &[u8]) -> Result<(At, &[u8]), Refused> {
    let (at, rest) = rest.split_first_chunk().ok_or(Refused::Length)?;
    Ok((At::from_be_bytes(*at), rest))
}

fn alone<T>(value: T, rest: &[u8]) -> Result<T, Refused> {
    if rest.is_empty() {
        Ok(value)
    } else {
        Err(Refused::Length)
    }
}

fn word(bytes: &[u8]) -> Result<(u8, &[u8]), Refused> {
    bytes
        .split_first()
        .map(|(word, rest)| (*word, rest))
        .ok_or(Refused::Length)
}

impl<'a> FromBrowser<'a> {
    /// The message as bytes.
    pub fn write(&self) -> Vec<u8> {
        match self {
            Self::Join(room) => first(JOIN, &room.0),
            Self::Pass(bytes) => [&[PASS], *bytes].concat(),
        }
    }

    /// Reads a message.
    pub fn read(bytes: &'a [u8]) -> Result<Self, Refused> {
        match word(bytes)? {
            (JOIN, rest) => Ok(Self::Join(Room(versioned(rest)?))),
            (PASS, rest) => Ok(Self::Pass(passed(rest)?)),
            _ => Err(Refused::Order),
        }
    }
}

impl<'a> ToBrowser<'a> {
    /// The message as bytes.
    pub fn write(&self) -> Vec<u8> {
        match self {
            Self::Here => vec![HERE],
            Self::Away => vec![AWAY],
            Self::Pass(bytes) => [&[PASS], *bytes].concat(),
        }
    }

    /// Reads a message.
    pub fn read(bytes: &'a [u8]) -> Result<Self, Refused> {
        match word(bytes)? {
            (HERE, rest) => alone(Self::Here, rest),
            (AWAY, rest) => alone(Self::Away, rest),
            (PASS, rest) => Ok(Self::Pass(passed(rest)?)),
            _ => Err(Refused::Order),
        }
    }
}

impl<'a> FromHost<'a> {
    /// The message as bytes.
    pub fn write(&self) -> Vec<u8> {
        match self {
            Self::Open(token) => first(OPEN, &token.0),
            Self::Pass(at, bytes) => numbered(PASS, *at, bytes),
            Self::Dismiss(at) => numbered(DISMISS, *at, &[]),
            Self::End => vec![END],
        }
    }

    /// Reads a message.
    pub fn read(bytes: &'a [u8]) -> Result<Self, Refused> {
        match word(bytes)? {
            (OPEN, rest) => Ok(Self::Open(Token(versioned(rest)?))),
            (PASS, rest) => {
                let (at, rest) = number(rest)?;
                Ok(Self::Pass(at, passed(rest)?))
            }
            (DISMISS, rest) => {
                let (at, rest) = number(rest)?;
                alone(Self::Dismiss(at), rest)
            }
            (END, rest) => alone(Self::End, rest),
            _ => Err(Refused::Order),
        }
    }
}

impl<'a> ToHost<'a> {
    /// The message as bytes.
    pub fn write(&self) -> Vec<u8> {
        match self {
            Self::Here => vec![HERE],
            Self::Came(at) => numbered(CAME, *at, &[]),
            Self::Left(at) => numbered(LEFT, *at, &[]),
            Self::Pass(at, bytes) => numbered(PASS, *at, bytes),
        }
    }

    /// Reads a message.
    pub fn read(bytes: &'a [u8]) -> Result<Self, Refused> {
        match word(bytes)? {
            (HERE, rest) => alone(Self::Here, rest),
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
                Ok(Self::Pass(at, passed(rest)?))
            }
            _ => Err(Refused::Order),
        }
    }
}
