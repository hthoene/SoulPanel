//! What the game server knows about its session: the token of the room, the secret of the link and
//! its own key.

use std::fmt;

use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};

use crate::crypto::sha256;
use crate::link::half;
use crate::{Link, Refused, Room, Token};

/// One session's keys, made for it and thrown away with it.
pub struct Invitation {
    token: Token,
    secret: [u8; 16],
    /// The key as PKCS #8, to keep it over a restart.
    document: Vec<u8>,
    pub(crate) pair: EcdsaKeyPair,
}

impl Invitation {
    /// A new session.
    pub fn new(random: &SystemRandom) -> Result<Self, Refused> {
        let mut bytes = [0; 48];
        random.fill(&mut bytes).map_err(|_| Refused::Random)?;
        let document = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, random)
            .map_err(|_| Refused::Random)?;
        Self::read(&[&bytes, document.as_ref()].concat(), random)
    }

    /// Everything as bytes, to go on after a restart. Whoever has them can pretend to be this
    /// server towards this session's browser, but cannot read what was said before.
    pub fn write(&self) -> Vec<u8> {
        [&self.token.0[..], &self.secret, &self.document].concat()
    }

    /// Reads what [`Self::write`] gave.
    pub fn read(bytes: &[u8], random: &SystemRandom) -> Result<Self, Refused> {
        let (token, rest) = bytes.split_first_chunk::<32>().ok_or(Refused::Length)?;
        let (secret, document) = rest.split_first_chunk::<16>().ok_or(Refused::Length)?;
        let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, document, random)
            .map_err(|_| Refused::Key)?;
        Ok(Self {
            token: Token(*token),
            secret: *secret,
            document: document.to_vec(),
            pair,
        })
    }

    /// What the browser is given, only in the chat of the person who asked for it.
    pub fn link(&self) -> Link {
        Link {
            room: self.room(),
            secret: self.secret,
            server: half(&sha256(&[self.key()])),
        }
    }

    /// Opens the room at the service.
    pub fn token(&self) -> &Token {
        &self.token
    }

    /// The room of this session.
    pub fn room(&self) -> Room {
        self.token.room()
    }

    pub(crate) fn secret(&self) -> &[u8; 16] {
        &self.secret
    }

    pub(crate) fn key(&self) -> &[u8] {
        self.pair.public_key().as_ref()
    }
}

impl fmt::Debug for Invitation {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Invitation({:?})", self.room())
    }
}
