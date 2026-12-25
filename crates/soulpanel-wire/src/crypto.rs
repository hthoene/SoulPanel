//! The building blocks, all from `ring`: SHA-256, HKDF, AES-256-GCM and ECDSA on P-256.

use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
use ring::signature::{ECDSA_P256_SHA256_FIXED, UnparsedPublicKey};
use ring::{digest, hkdf};

use crate::Refused;
use crate::limits::MAX_MESSAGES;

/// A point of P-256 as both sides send it: `04`, x, y.
pub(crate) const POINT: usize = 65;
/// A signature: r and s.
pub(crate) const SIGNATURE: usize = 64;

/// The keys of a connection: what the browser seals with, then what the game server seals with.
pub(crate) type Keys = [[u8; 32]; 2];

pub(crate) fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut context = digest::Context::new(&digest::SHA256);
    for part in parts {
        context.update(part);
    }
    let mut out = [0; 32];
    out.copy_from_slice(context.finish().as_ref());
    out
}

/// Makes the keys from what the exchange has given and the secret of the link.
pub(crate) fn derive(shared: &[u8], secret: &[u8], transcript: &[u8]) -> Result<Keys, Refused> {
    struct Length;
    impl hkdf::KeyType for Length {
        fn len(&self) -> usize {
            64
        }
    }
    let mut out = [0; 64];
    hkdf::Salt::new(hkdf::HKDF_SHA256, secret)
        .extract(shared)
        .expand(&[b"soulpanel 1 keys", transcript], Length)
        .and_then(|keys| keys.fill(&mut out))
        .map_err(|_| Refused::Key)?;
    let mut keys = [[0; 32]; 2];
    keys.as_flattened_mut().copy_from_slice(&out);
    Ok(keys)
}

pub(crate) fn verify(key: &[u8], message: &[u8], signature: &[u8]) -> Result<(), Refused> {
    UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, key)
        .verify(message, signature)
        .map_err(|_| Refused::Proof)
}

/// One direction of a connection. The number of a message is its nonce and never on the way: both
/// sides count, so whatever is missing, repeated or swapped does not open.
pub(crate) struct Direction {
    key: LessSafeKey,
    next: u64,
}

impl Direction {
    pub(crate) fn new(key: &[u8; 32]) -> Result<Self, Refused> {
        let key = UnboundKey::new(&AES_256_GCM, key).map_err(|_| Refused::Key)?;
        Ok(Self {
            key: LessSafeKey::new(key),
            next: 0,
        })
    }

    fn nonce(&mut self) -> Result<Nonce, Refused> {
        if self.next >= MAX_MESSAGES {
            return Err(Refused::Spent);
        }
        let mut nonce = [0; 12];
        nonce[4..].copy_from_slice(&self.next.to_be_bytes());
        self.next += 1;
        Ok(Nonce::assume_unique_for_key(nonce))
    }

    pub(crate) fn seal(&mut self, mut plain: Vec<u8>) -> Result<Vec<u8>, Refused> {
        let nonce = self.nonce()?;
        self.key
            .seal_in_place_append_tag(nonce, Aad::empty(), &mut plain)
            .map_err(|_| Refused::Seal)?;
        Ok(plain)
    }

    pub(crate) fn open<'a>(&mut self, sealed: &'a mut [u8]) -> Result<&'a [u8], Refused> {
        let nonce = self.nonce()?;
        match self.key.open_in_place(nonce, Aad::empty(), sealed) {
            Ok(plain) => Ok(plain),
            Err(_) => Err(Refused::Seal),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_ends_with_its_last_number() {
        let mut direction = Direction::new(&[7; 32]).unwrap();
        direction.next = MAX_MESSAGES - 1;
        assert!(direction.seal(vec![1]).is_ok());
        assert_eq!(direction.seal(vec![1]), Err(Refused::Spent));
        assert_eq!(direction.open(&mut [0; 32]), Err(Refused::Spent));
    }
}
