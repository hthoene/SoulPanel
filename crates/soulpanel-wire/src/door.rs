//! Who may come in: up to three browsers wait, each with a code of its own, and one is let in by the
//! code typed in the game. From then on the link is worth nothing to anybody else.

use crate::exchange::BrowserKey;
use crate::limits::{ATTEMPTS, MAX_WAITING};
use crate::news::End;

/// The number the service has given a connection of a browser.
pub type At = u32;

/// Six digits, as they are shown and typed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Code(String);

impl Code {
    /// The code for a random number. The modulo favours some codes by a millionth part of a percent.
    pub fn new(random: u64) -> Self {
        Self(format!("{:06}", random % 1_000_000))
    }

    /// The digits.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Debug)]
struct Waiting {
    /// `None` while its connection is lost. It keeps its code as long as nobody needs the place.
    at: Option<At>,
    key: BrowserKey,
    code: Code,
}

/// What happens to a browser that comes.
#[derive(Debug, PartialEq, Eq)]
pub enum Come {
    /// It is shown this code. `instead`: an older connection of the same browser, to be ended.
    Waits {
        /// To be shown there.
        code: Code,
        /// Replaced by the new one.
        instead: Option<At>,
    },
    /// It is in, at once.
    In {
        /// To be ended: an older connection of the same browser.
        instead: Option<At>,
        /// To be sent away: other browsers that were waiting.
        away: Vec<At>,
    },
    /// It is sent away.
    No(End),
}

/// What a typed code brought about.
#[derive(Debug, PartialEq, Eq)]
pub enum Typed {
    /// The browser with this code is in.
    In {
        /// Its connection, unless it is lost just now.
        at: Option<At>,
        /// To be recognised by.
        key: BrowserKey,
        /// To be sent away: the others.
        away: Vec<At>,
    },
    /// No browser has this code. So many attempts are left; with none the link is void.
    Wrong {
        /// Attempts left.
        left: u8,
    },
    /// Nobody waits, so this was no attempt.
    Nobody,
}

/// The door of one session.
#[derive(Debug)]
pub struct Door {
    waiting: Vec<Waiting>,
    attempts: u8,
    inside: Option<(BrowserKey, Option<At>)>,
    void: bool,
}

impl Door {
    /// A new link, or with `inside` a session that goes on after a restart.
    pub fn new(inside: Option<BrowserKey>) -> Self {
        Self {
            waiting: Vec::new(),
            attempts: ATTEMPTS,
            inside: inside.map(|key| (key, None)),
            void: false,
        }
    }

    /// A browser has greeted. `known`: this person has let it in before, so it needs no code.
    /// `code` is a new random one.
    pub fn come(&mut self, at: At, key: BrowserKey, known: bool, code: Code) -> Come {
        if self.void {
            return Come::No(End::Refused);
        }
        if let Some((inside, before)) = &mut self.inside {
            return if *inside == key {
                Come::In {
                    instead: before.replace(at),
                    away: Vec::new(),
                }
            } else {
                Come::No(End::Used)
            };
        }
        let place = self.waiting.iter().position(|w| w.key == key);
        if known {
            let instead = place.and_then(|place| self.waiting.swap_remove(place).at);
            return Come::In {
                instead,
                away: self.let_in(key, Some(at)),
            };
        }
        if let Some(waiting) = place.and_then(|place| self.waiting.get_mut(place)) {
            let instead = waiting.at.replace(at);
            return Come::Waits {
                code: waiting.code.clone(),
                instead,
            };
        }
        if self.waiting.len() >= MAX_WAITING {
            match self.waiting.iter().position(|w| w.at.is_none()) {
                Some(lost) => self.waiting.swap_remove(lost),
                None => return Come::No(End::Full),
            };
        }
        // Two browsers never show the same code: the next free one is as good as any.
        let mut code = code;
        while self.waiting.iter().any(|w| w.code == code) {
            code = Code::new(code.0.parse::<u64>().map_or(0, |number| number + 1));
        }
        self.waiting.push(Waiting {
            at: Some(at),
            key,
            code: code.clone(),
        });
        Come::Waits {
            code,
            instead: None,
        }
    }

    /// Whether a browser that waits here is shown this code. That is no attempt.
    pub fn shows(&self, code: &str) -> bool {
        !self.void && self.waiting.iter().any(|w| w.code.0 == code)
    }

    /// The person has typed a code.
    pub fn typed(&mut self, code: &str) -> Typed {
        if self.void || self.waiting.is_empty() {
            return Typed::Nobody;
        }
        if let Some(place) = self.waiting.iter().position(|w| w.code.0 == code) {
            let Waiting { at, key, .. } = self.waiting.swap_remove(place);
            return Typed::In {
                at,
                key,
                away: self.let_in(key, at),
            };
        }
        self.attempts -= 1;
        self.void = self.attempts == 0;
        Typed::Wrong {
            left: self.attempts,
        }
    }

    /// A connection has ended.
    pub fn left(&mut self, at: At) {
        let inside = self.inside.iter_mut().map(|(_, at)| at);
        for place in inside.chain(self.waiting.iter_mut().map(|w| &mut w.at)) {
            if *place == Some(at) {
                *place = None;
            }
        }
    }

    /// The browser that was let in, to go on with after a restart.
    pub fn inside(&self) -> Option<BrowserKey> {
        self.inside.map(|(key, _)| key)
    }

    fn let_in(&mut self, key: BrowserKey, at: Option<At>) -> Vec<At> {
        self.inside = Some((key, at));
        self.waiting.drain(..).filter_map(|w| w.at).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(n: u8) -> BrowserKey {
        BrowserKey([n; 65])
    }

    fn waits(door: &mut Door, at: At, n: u8, code: u64) -> Code {
        match door.come(at, key(n), false, Code::new(code)) {
            Come::Waits { code, .. } => code,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn the_typed_code_chooses_the_browser_and_the_others_go() {
        let mut door = Door::new(None);
        waits(&mut door, 1, 1, 111_111);
        waits(&mut door, 2, 2, 42);
        waits(&mut door, 3, 3, 333_333);
        assert_eq!(
            door.come(4, key(4), false, Code::new(4)),
            Come::No(End::Full)
        );
        let Typed::In {
            at,
            key: inside,
            mut away,
        } = door.typed("000042")
        else {
            panic!()
        };
        away.sort_unstable();
        assert_eq!((at, inside, away), (Some(2), key(2), vec![1, 3]));
        assert_eq!(
            door.come(5, key(1), false, Code::new(5)),
            Come::No(End::Used)
        );
        assert_eq!(
            door.come(6, key(1), true, Code::new(5)),
            Come::No(End::Used)
        );
        assert_eq!(
            door.come(7, key(2), false, Code::new(5)),
            Come::In {
                instead: Some(2),
                away: vec![]
            }
        );
    }

    #[test]
    fn three_wrong_codes_make_the_link_void_also_for_the_right_one() {
        let mut door = Door::new(None);
        assert_eq!(door.typed("000001"), Typed::Nobody);
        waits(&mut door, 1, 1, 1);
        for left in [2, 1, 0] {
            assert_eq!(door.typed("999999"), Typed::Wrong { left });
        }
        assert_eq!(door.typed("000001"), Typed::Nobody);
        assert_eq!(
            door.come(2, key(2), true, Code::new(2)),
            Come::No(End::Refused)
        );
    }

    #[test]
    fn a_lost_browser_keeps_its_code_until_its_place_is_needed() {
        let mut door = Door::new(None);
        let code = waits(&mut door, 1, 1, 5);
        door.left(1);
        assert_eq!(waits(&mut door, 2, 1, 6), code);
        door.left(2);
        for n in 2..5 {
            waits(&mut door, n.into(), n, n.into());
        }
        assert_eq!(door.typed(code.as_str()), Typed::Wrong { left: 2 });
    }

    #[test]
    fn two_browsers_never_show_the_same_code() {
        let mut door = Door::new(None);
        assert_eq!(waits(&mut door, 1, 1, 999_999).as_str(), "999999");
        assert_eq!(waits(&mut door, 2, 2, 999_999).as_str(), "000000");
    }
}
