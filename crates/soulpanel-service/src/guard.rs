//! Who gets in while the service is not open to everybody: browsers whose person has typed the
//! password, and game servers that show a token. Without either nothing here is ever asked.

use hyper::header::{self, HeaderMap};
use ring::{hmac, pbkdf2};
use std::fmt;
use std::num::NonZeroU32;

use crate::settings::Secret;

/// The way of the page for the password in the header `Authorization`: the bytes of the password in
/// hexadecimal, since a header takes only some letters. Proxies keep this header out of their logs.
const TYPED: &str = "SoulPanel ";
/// The way of game servers.
const SHOWN: &str = "Bearer ";
/// A name with this beginning only counts with `Secure`, for all paths and for this host alone.
const COOKIE: &str = "__Host-soulpanel";
const COOKIE_SECONDS: u64 = 30 * 24 * 3600;
/// Whoever has a cookie and the tokens could try passwords against it on their own computer, so each
/// try costs.
const ROUNDS: NonZeroU32 = NonZeroU32::new(600_000).unwrap();

/// What somebody has shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shown {
    /// It is right, or nothing is needed.
    Right,
    /// Nothing, or something else.
    Nothing,
    /// It is wrong, which counts as an attempt.
    Wrong,
}

struct Password {
    seal: hmac::Tag,
    /// Seals the cookies. It is made of the password and the tokens, so that they count after a
    /// restart, and no more once one of these is another one. Of the password alone anybody could
    /// make cookies, and so try passwords without being counted.
    cookies: hmac::Key,
}

/// Compares without telling by its time how much was right, and holds nothing in plain text.
pub struct Guard {
    compare: hmac::Key,
    password: Option<Password>,
    tokens: Vec<hmac::Tag>,
}

impl fmt::Debug for Guard {
    /// Without the seals: passwords could be tried against them.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Guard").finish_non_exhaustive()
    }
}

impl Guard {
    /// With what the settings say. Takes a moment if there is a password.
    pub fn new(password: Option<&Secret>, tokens: &[Secret]) -> Self {
        let compare = hmac::Key::new(hmac::HMAC_SHA256, b"soulpanel compare");
        let seals = tokens.iter().map(|one| hmac::sign(&compare, one.bytes()));
        let tokens: Vec<_> = seals.collect();
        let password = password.map(|password| {
            let salt = tokens
                .iter()
                .fold(b"soulpanel cookie".to_vec(), |all, one| {
                    [&all, one.as_ref()].concat()
                });
            let mut key = [0; 32];
            let algorithm = pbkdf2::PBKDF2_HMAC_SHA256;
            let bytes = password.bytes();
            pbkdf2::derive(algorithm, ROUNDS, &salt, bytes, &mut key);
            Password {
                seal: hmac::sign(&compare, bytes),
                cookies: hmac::Key::new(hmac::HMAC_SHA256, &key),
            }
        });
        Self {
            compare,
            password,
            tokens,
        }
    }

    /// Whether browsers need the password.
    pub fn has_password(&self) -> bool {
        self.password.is_some()
    }

    /// Whether this browser may see the page: its cookie is ours and not too old. `now` is in seconds
    /// since 1970.
    pub fn knows(&self, headers: &HeaderMap, now: u64) -> bool {
        let Some(password) = &self.password else {
            return true;
        };
        let cookies = headers.get_all(header::COOKIE).iter();
        cookies
            .filter_map(|value| value.to_str().ok())
            .flat_map(|value| value.split(';'))
            .filter_map(|one| one.trim().strip_prefix(COOKIE)?.strip_prefix('='))
            .any(|cookie| {
                cookie.split_once('.').is_some_and(|(until, seal)| {
                    let is_ours = bytes(seal).is_some_and(|seal| {
                        hmac::verify(&password.cookies, until.as_bytes(), &seal).is_ok()
                    });
                    is_ours && until.parse::<u64>().is_ok_and(|until| now < until)
                })
            })
    }

    /// Whether the password typed is right.
    pub fn typed(&self, headers: &HeaderMap) -> Shown {
        let Some(password) = &self.password else {
            return Shown::Right;
        };
        match shown(headers, TYPED).map(bytes) {
            None => Shown::Nothing,
            Some(Some(typed))
                if hmac::verify(&self.compare, &typed, password.seal.as_ref()).is_ok() =>
            {
                Shown::Right
            }
            Some(_) => Shown::Wrong,
        }
    }

    /// The header that lets this browser in from now on. It says when it ends, and nothing about who
    /// it is.
    pub fn cookie(&self, now: u64) -> Option<String> {
        let password = self.password.as_ref()?;
        let until = now.saturating_add(COOKIE_SECONDS).to_string();
        let seal = hmac::sign(&password.cookies, until.as_bytes());
        let seal = seal
            .as_ref()
            .iter()
            .fold(String::new(), |all, byte| all + &format!("{byte:02x}"));
        Some(format!(
            "{COOKIE}={until}.{seal}; Path=/; Max-Age={COOKIE_SECONDS}; Secure; HttpOnly; SameSite=Strict"
        ))
    }

    /// Whether a game server may open rooms.
    pub fn token(&self, headers: &HeaderMap) -> Shown {
        if self.tokens.is_empty() {
            return Shown::Right;
        }
        let Some(token) = shown(headers, SHOWN) else {
            return Shown::Nothing;
        };
        let is_it = |seal: &&hmac::Tag| {
            hmac::verify(&self.compare, token.as_bytes(), seal.as_ref()).is_ok()
        };
        // Compared with all of them, so that the time does not say which one it was.
        let is_one = self.tokens.iter().filter(is_it).count() > 0;
        if is_one { Shown::Right } else { Shown::Wrong }
    }
}

fn shown<'a>(headers: &'a HeaderMap, way: &str) -> Option<&'a str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    value.strip_prefix(way)
}

/// Reads hexadecimal digits.
fn bytes(text: &str) -> Option<Vec<u8>> {
    let digit = |one: &u8| char::from(*one).to_digit(16);
    let pairs = text.as_bytes().chunks(2).map(|pair| {
        let [high, low] = pair else { return None };
        u8::try_from(digit(high)? << 4 | digit(low)?).ok()
    });
    pairs.collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cookie_counts_for_its_password_and_its_time() {
        let guard = |word, token| Guard::new(Some(&Secret::new(word)), &[Secret::new(token)]);
        let mine = guard("open sesame", "one");
        let set = mine.cookie(1000).unwrap();
        let cookie = set.split(';').next().unwrap();
        let knows = |guard: &Guard, cookie: &str, now| {
            let mut headers = HeaderMap::new();
            headers.insert(header::COOKIE, format!("a=b; {cookie}").parse().unwrap());
            guard.knows(&headers, now)
        };
        assert!(knows(&mine, cookie, 1000 + COOKIE_SECONDS - 1));
        assert!(!knows(&mine, cookie, 1000 + COOKIE_SECONDS));
        assert!(!knows(&guard("open barley", "one"), cookie, 1000));
        // Else passwords could be tried with cookies, which nobody counts.
        assert!(!knows(&guard("open sesame", "two"), cookie, 1000));
        let later = cookie.replacen("=2", "=3", 1);
        assert_ne!(later, cookie);
        let said = format!("{mine:?}");
        let seal = mine.password.as_ref().unwrap().seal;
        let seal = format!("{seal:?}");
        assert!(!said.contains(seal.rsplit(':').next().unwrap()), "{said}");
        for wrong in [&*later, "__Host-soulpanel=", "__Host-soulpanel=9.zz", "x"] {
            assert!(!knows(&mine, wrong, 1000), "{wrong}");
        }
    }
}
