//! The key exchange, on the game server's side.
//!
//! Both sides make a key for this one connection. The server signs both and names its own key, whose
//! checksum stands in the link; the secret of the link goes into the derived keys; the browser signs
//! the same with its lasting key, sealed already. This is how TLS 1.3 does it with a key both sides
//! know beforehand and certificates on both sides, without everything a fixed choice makes needless.

use std::fmt;

use ring::agreement::{self, ECDH_P256, EphemeralPrivateKey, UnparsedPublicKey};
use ring::rand::SystemRandom;

use crate::channel::{Channel, Side};
use crate::crypto::{POINT, SIGNATURE, derive, sha256, verify};
use crate::frame::Kind;
use crate::limits::{MAX_GREETING, VERSION};
use crate::news::{Details, read};
use crate::{Invitation, Refused, Room};

/// The first message of a browser: version and key.
pub const HELLO: usize = 1 + POINT;
/// The answer: version, key for this connection, the server's key, its signature.
pub const ANSWER: usize = 1 + POINT + POINT + SIGNATURE;

/// The lasting key of a browser. It says "the same browser as before", never who sits there.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct BrowserKey(pub [u8; POINT]);

impl fmt::Debug for BrowserKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("BrowserKey(")?;
        for byte in &self.0[1..5] {
            write!(f, "{byte:02x}")?;
        }
        f.write_str(")")
    }
}

/// A connection with keys, whose browser has not shown yet that it knows the secret.
#[derive(Debug)]
pub struct Exchanged {
    pub(crate) channel: Channel,
    pub(crate) transcript: [u8; 32],
}

/// The checksum of everything said so far. Both signatures and the keys depend on it.
pub(crate) fn transcript(room: Room, hello: &[u8], fresh: &[u8], server: &[u8]) -> [u8; 32] {
    sha256(&[b"soulpanel 1 exchange", &room.0, hello, fresh, server])
}

/// What a side signs. The word keeps one side's signature from counting as the other's.
pub(crate) fn signed(side: Side, transcript: &[u8; 32]) -> Vec<u8> {
    let word: &[u8] = match side {
        Side::Browser => b"soulpanel 1 browser",
        Side::Server => b"soulpanel 1 server",
    };
    [word, transcript].concat()
}

/// Reads the version of a first message, and that it has the right length.
pub(crate) fn check(message: &[u8], length: usize) -> Result<(), Refused> {
    match message.first() {
        Some(&VERSION) if message.len() == length => Ok(()),
        Some(&VERSION) | None => Err(Refused::Length),
        Some(_) => Err(Refused::Version),
    }
}

/// Answers the first message of a browser.
pub fn answer(
    invitation: &Invitation,
    hello: &[u8],
    random: &SystemRandom,
) -> Result<(Vec<u8>, Exchanged), Refused> {
    check(hello, HELLO)?;
    let own = EphemeralPrivateKey::generate(&ECDH_P256, random).map_err(|_| Refused::Random)?;
    let fresh = own.compute_public_key().map_err(|_| Refused::Random)?;
    let transcript = transcript(invitation.room(), hello, fresh.as_ref(), invitation.key());
    let keys = agreement::agree_ephemeral(
        own,
        &UnparsedPublicKey::new(&ECDH_P256, &hello[1..]),
        |shared| derive(shared, invitation.secret(), &transcript),
    )
    .map_err(|_| Refused::Key)??;
    let signature = invitation
        .pair
        .sign(random, &signed(Side::Server, &transcript))
        .map_err(|_| Refused::Random)?;
    let answer = [
        &[VERSION],
        fresh.as_ref(),
        invitation.key(),
        signature.as_ref(),
    ]
    .concat();
    Ok((
        answer,
        Exchanged {
            channel: Channel::new(Side::Server, &keys)?,
            transcript,
        },
    ))
}

impl Exchanged {
    /// Reads the greeting, the first sealed message. It opens only if the browser knows the secret.
    pub fn greet(self, sealed: Vec<u8>) -> Result<(Channel, BrowserKey, Details), Refused> {
        if sealed.len() > MAX_GREETING {
            return Err(Refused::TooLarge);
        }
        let Self {
            mut channel,
            transcript,
        } = self;
        let message = channel.open(sealed)?.ok_or(Refused::Order)?;
        if message.kind != Kind::Greeting {
            return Err(Refused::Order);
        }
        let (key, rest) = message
            .body
            .split_first_chunk::<POINT>()
            .ok_or(Refused::Body)?;
        let (proof, details) = rest.split_first_chunk::<SIGNATURE>().ok_or(Refused::Body)?;
        verify(key, &signed(Side::Browser, &transcript), proof)?;
        let details: Details = read(details)?;
        details.check()?;
        Ok((channel, BrowserKey(*key), details))
    }
}
