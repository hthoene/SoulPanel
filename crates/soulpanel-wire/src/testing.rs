//! A browser in Rust, for the tests of whoever talks to one. The real one is `site/src/wire/`.

use ring::agreement::{ECDH_P256, EphemeralPrivateKey, UnparsedPublicKey, agree_ephemeral};
use ring::rand::SystemRandom;
use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};

use crate::channel::{Channel, Side};
use crate::crypto::{POINT, derive, sha256, verify};
use crate::exchange::{ANSWER, check, signed, transcript};
use crate::frame::Kind;
use crate::limits::VERSION;
use crate::link::half;
use crate::news::{Details, write};
use crate::{Link, Refused};

/// A browser with its lasting key.
#[derive(Debug)]
pub struct Browser {
    key: EcdsaKeyPair,
    random: SystemRandom,
}

/// A connection that waits for the answer of the game server.
#[derive(Debug)]
pub struct Begun {
    link: Link,
    own: EphemeralPrivateKey,
    /// The first message, to be sent.
    pub hello: Vec<u8>,
}

impl Browser {
    /// A browser nobody has seen before.
    pub fn new() -> Result<Self, Refused> {
        let random = SystemRandom::new();
        let algorithm = &ECDSA_P256_SHA256_FIXED_SIGNING;
        let document =
            EcdsaKeyPair::generate_pkcs8(algorithm, &random).map_err(|_| Refused::Random)?;
        let key = EcdsaKeyPair::from_pkcs8(algorithm, document.as_ref(), &random)
            .map_err(|_| Refused::Key)?;
        Ok(Self { key, random })
    }

    /// Begins a connection.
    pub fn begin(&self, link: &Link) -> Result<Begun, Refused> {
        let own =
            EphemeralPrivateKey::generate(&ECDH_P256, &self.random).map_err(|_| Refused::Random)?;
        let fresh = own.compute_public_key().map_err(|_| Refused::Random)?;
        let hello = [&[VERSION], fresh.as_ref()].concat();
        Ok(Begun {
            link: link.clone(),
            own,
            hello,
        })
    }

    /// Reads the answer and gives the channel and the greeting, to be sent.
    pub fn greet(
        &self,
        begun: Begun,
        answer: &[u8],
        details: &Details,
    ) -> Result<(Channel, Vec<u8>), Refused> {
        let Begun { link, own, hello } = begun;
        check(answer, ANSWER)?;
        let (fresh, rest) = answer[1..].split_at(POINT);
        let (server, signature) = rest.split_at(POINT);
        if half(&sha256(&[server])) != link.server {
            return Err(Refused::Key);
        }
        let transcript = transcript(link.room, &hello, fresh, server);
        verify(server, &signed(Side::Server, &transcript), signature)?;
        let fresh = UnparsedPublicKey::new(&ECDH_P256, fresh);
        let keys = agree_ephemeral(own, &fresh, |shared| {
            derive(shared, &link.secret, &transcript)
        })
        .map_err(|_| Refused::Key)??;
        let mut channel = Channel::new(Side::Browser, &keys)?;
        let proof = self
            .key
            .sign(&self.random, &signed(Side::Browser, &transcript))
            .map_err(|_| Refused::Random)?;
        let body = [
            self.key.public_key().as_ref(),
            proof.as_ref(),
            &write(details)?,
        ]
        .concat();
        let greeting = channel.seal(Kind::Greeting, 0, &body)?.concat();
        Ok((channel, greeting))
    }
}

/// Details as a browser would send them.
pub fn details() -> Details {
    Details {
        browser: "Test".into(),
        language: "en".into(),
        site: "0.1.0".into(),
        can: Vec::new(),
        most: None,
    }
}
