//! All sessions there are: who has one, how many there may be, and how to end them.

use std::fmt;
use std::sync::{Mutex, MutexGuard, PoisonError};

use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;

use crate::Shared;
use crate::desk::{Owner, Way};
use crate::guests::Invited;
use crate::session::{Browser, Over};
use crate::settings;

/// Ends a session. Does not wait for it.
pub type End = Box<dyn Fn(Over) + Send + Sync>;

/// A session, for lists.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Listed {
    /// Its number.
    pub number: u32,
    /// Whose it is.
    pub owner: Owner,
    /// When it began, in seconds since 1970.
    pub since: u64,
    /// Its browser, once one is in.
    pub browser: Option<Browser>,
}

struct Open {
    listed: Listed,
    end: End,
    way: Way,
    /// It ends just now and counts no more.
    is_over: bool,
}

/// Where a guest is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Where {
    /// Their link waits for them.
    Open,
    /// Their page is open.
    Here,
    /// It is open and not connected.
    Away,
    /// They need a new link.
    Closed,
}

impl Where {
    /// Its word in messages.
    pub const fn word(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Here => "here",
            Self::Away => "away",
            Self::Closed => "closed",
        }
    }
}

impl Shared {
    /// Where this guest is.
    pub fn where_is(&self, guest: &Invited) -> Where {
        let mut all = self.sessions.list().into_iter();
        let own = |one: &Listed| {
            one.owner
                .guest
                .as_ref()
                .is_some_and(|own| own.name == guest.name)
        };
        match all.find(own).map(|one| one.browser) {
            None => Where::Closed,
            Some(None) => Where::Open,
            Some(Some(browser)) if browser.is_here => Where::Here,
            Some(Some(_)) => Where::Away,
        }
    }
}

/// Why nobody can open another one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Full {
    /// This person has as many as they may.
    Own(u32),
    /// There are as many as there may be.
    All(u32),
}

/// The sessions.
#[derive(Default)]
pub struct Sessions(Mutex<Vec<Open>>);

impl fmt::Debug for Sessions {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_tuple("Sessions").field(&self.list()).finish()
    }
}

impl Open {
    fn end(&mut self, over: Over) {
        if !std::mem::replace(&mut self.is_over, true) {
            (self.end)(over);
        }
    }
}

impl Sessions {
    fn all(&self) -> MutexGuard<'_, Vec<Open>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Lets one begin. A new link takes the place of one the same person has not used yet. `most`:
    /// nothing for one that goes on after a restart. Guests have a limit of their own.
    pub fn enter(
        &self,
        listed: Listed,
        most: Option<&settings::Sessions>,
        end: End,
        way: Way,
    ) -> Result<(), Full> {
        let mut all = self.all();
        if let Some(most) = most {
            let is_guest = listed.owner.guest.is_some();
            let same = |open: &&mut Open| open.listed.owner == listed.owner;
            for before in all.iter_mut().filter(same) {
                if is_guest || before.listed.browser.is_none() {
                    before.end(Over::Game);
                }
            }
            let counts = |open: &&Open| !open.is_over && open.listed.owner.guest.is_none();
            let number = |all: usize| u32::try_from(all).unwrap_or(u32::MAX);
            let is_own = |open: &&Open| counts(open) && open.listed.owner.who == listed.owner.who;
            if !is_guest && number(all.iter().filter(is_own).count()) >= most.per_person {
                // One whose page is closed makes room.
                let is_left = |open: &&mut Open| {
                    let browser = open.listed.browser.as_ref();
                    is_own(&&**open) && browser.is_some_and(|browser| !browser.is_here)
                };
                let left = all.iter_mut().find(is_left);
                left.ok_or(Full::Own(most.per_person))?.end(Over::Game);
            }
            if !is_guest && number(all.iter().filter(counts).count()) >= most.most {
                return Err(Full::All(most.most));
            }
        }
        all.push(Open {
            listed,
            end,
            way,
            is_over: false,
        });
        drop(all);
        self.changed();
        Ok(())
    }

    /// One is over.
    pub fn leave(&self, number: u32) {
        self.all().retain(|open| open.listed.number != number);
        self.changed();
    }

    /// This is its browser now.
    pub fn sees(&self, number: u32, browser: Option<Browser>) {
        let mut all = self.all();
        let own = all.iter_mut().find(|open| open.listed.number == number);
        let Some(own) = own.filter(|open| open.listed.browser != browser) else {
            return;
        };
        own.listed.browser = browser;
        drop(all);
        self.changed();
    }

    /// Those that are open.
    pub fn list(&self) -> Vec<Listed> {
        let all = self.all();
        let open = all.iter().filter(|open| !open.is_over);
        open.map(|open| open.listed.clone()).collect()
    }

    /// Ends one. Whether it was there.
    pub fn end(&self, number: u32, over: Over) -> bool {
        let mut all = self.all();
        let own = all.iter_mut();
        let own = own.filter(|open| open.listed.number == number && !open.is_over);
        let ended = own.map(|open| open.end(over)).count() > 0;
        drop(all);
        if ended {
            self.changed();
        }
        ended
    }

    /// Ends all of them.
    pub fn end_all(&self, over: Over) {
        self.all().iter_mut().for_each(|open| open.end(over));
    }

    /// Tells everybody that a list is different. What is in it they ask for. Guests may only have
    /// proposals.
    pub fn tell(&self, news: &str) {
        for open in self.all().iter() {
            let may = open.listed.owner.guest.is_none() || news == "proposals";
            if may && open.listed.browser.is_some() {
                (open.way)(data!({ "news": news }));
            }
        }
    }

    fn changed(&self) {
        self.tell("sessions");
        let has_guests = self
            .all()
            .iter()
            .any(|open| open.listed.owner.guest.is_some());
        if has_guests {
            self.tell("guests");
        }
    }

    /// Tells one session something.
    pub fn say(&self, number: u32, news: Data) {
        let all = self.all();
        if let Some(open) = all.iter().find(|open| open.listed.number == number) {
            (open.way)(news);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use soulkit::command::Sender;

    use super::*;
    use crate::Guest;

    fn owner(id: u128, guest: Option<&str>) -> Owner {
        Owner {
            who: Sender::Player(id),
            name: format!("player{id}"),
            guest: guest.map(|name| Guest {
                name: name.into(),
                role: "look".into(),
            }),
        }
    }

    #[test]
    fn a_new_link_replaces_an_unused_one_and_there_are_no_more_than_the_limits() {
        let sessions = Sessions::default();
        let ended = Arc::new(Mutex::new(Vec::new()));
        let limits = settings::Sessions {
            most: 3,
            per_person: 2,
            ..settings::Sessions::default()
        };
        let enter = |number: u32, owner: Owner| {
            let listed = Listed {
                number,
                owner,
                since: 0,
                browser: None,
            };
            let own = Arc::clone(&ended);
            let end = Box::new(move |_| own.lock().unwrap().push(number));
            sessions.enter(listed, Some(&limits), end, Box::new(|_| {}))
        };
        let browser = Browser {
            name: "Firefox".into(),
            sign: "ab".into(),
            is_here: true,
        };
        assert_eq!(enter(1, owner(1, None)), Ok(()));
        assert_eq!(enter(2, owner(1, None)), Ok(()));
        assert_eq!(*ended.lock().unwrap(), [1]);
        sessions.sees(2, Some(browser.clone()));
        assert_eq!(enter(3, owner(1, None)), Ok(()));
        sessions.sees(3, Some(browser.clone()));
        assert_eq!(enter(4, owner(1, None)), Err(Full::Own(2)));
        // One whose page is closed makes room.
        let away = Browser {
            is_here: false,
            ..browser.clone()
        };
        sessions.sees(2, Some(away));
        assert_eq!(enter(4, owner(1, None)), Ok(()));
        sessions.sees(4, Some(browser.clone()));
        // A guest takes no place of the others, and their new link ends the old browser.
        assert_eq!(enter(5, owner(1, Some("Lena"))), Ok(()));
        sessions.sees(5, Some(browser));
        assert_eq!(enter(6, owner(1, Some("Lena"))), Ok(()));
        assert_eq!(enter(7, owner(2, None)), Ok(()));
        assert_eq!(enter(8, owner(3, None)), Err(Full::All(3)));
        assert_eq!(*ended.lock().unwrap(), [1, 2, 5]);
        assert!(sessions.end(4, Over::Game) && !sessions.end(4, Over::Game));
        assert_eq!(enter(9, owner(3, None)), Ok(()));
        let open: Vec<_> = sessions.list().iter().map(|one| one.number).collect();
        assert_eq!(open, [3, 6, 7, 9]);
    }
}
