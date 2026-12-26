//! Questions to a person in the game, for what a yes in the browser is not enough.

use std::collections::BTreeMap;
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Instant;

use soulkit::command::Sender;

/// How a question ends.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Said {
    /// They agree to exactly this.
    Yes,
    /// They do not.
    No,
    /// Nobody has answered in time.
    Nothing,
    /// The session is over, or nobody who was asked is in the game any more.
    Over,
}

#[derive(Debug)]
struct Question {
    whom: Vec<Sender>,
    session: u32,
    said: Option<(Said, Option<Sender>)>,
}

/// The questions that wait.
#[derive(Debug, Default)]
pub struct Questions {
    open: Mutex<(u32, BTreeMap<u32, Question>)>,
    answered: Condvar,
}

impl Questions {
    fn open(&self) -> MutexGuard<'_, (u32, BTreeMap<u32, Question>)> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Asks these and waits for the first who says something: what, and who it was. `show` gets the
    /// number they have to name.
    pub fn ask(
        &self,
        whom: Vec<Sender>,
        session: u32,
        until: Instant,
        show: impl FnOnce(u32),
    ) -> (Said, Option<Sender>) {
        let number = {
            let mut open = self.open();
            open.0 += 1;
            let number = open.0;
            let said = None;
            open.1.insert(
                number,
                Question {
                    whom,
                    session,
                    said,
                },
            );
            number
        };
        show(number);
        let mut open = self.open();
        loop {
            let left = until.saturating_duration_since(Instant::now());
            let said = open
                .1
                .get(&number)
                .map_or(Some((Said::Over, None)), |question| question.said);
            let said = said.or(left.is_zero().then_some((Said::Nothing, None)));
            if let Some(said) = said {
                open.1.remove(&number);
                return said;
            }
            let waited = self.answered.wait_timeout(open, left);
            open = waited.unwrap_or_else(PoisonError::into_inner).0;
        }
    }

    /// The questions somebody is asked, by their numbers.
    pub fn of(&self, whom: Sender) -> Vec<u32> {
        let open = self.open();
        let own = open.1.iter();
        let is_asked = |question: &Question| question.whom.contains(&whom);
        let own = own.filter(|(_, question)| is_asked(question) && question.said.is_none());
        own.map(|(number, _)| *number).collect()
    }

    /// Somebody answers. Whether there was such a question for them.
    pub fn say(&self, whom: Sender, number: u32, said: Said) -> bool {
        let mut open = self.open();
        let question = open.1.get_mut(&number);
        let question = question.filter(|asked| asked.whom.contains(&whom) && asked.said.is_none());
        let is_asked = question
            .map(|question| question.said = Some((said, Some(whom))))
            .is_some();
        self.answered.notify_all();
        is_asked
    }

    /// Somebody has left the game, and with that the chat the questions stood in. One nobody else was
    /// asked is over.
    pub fn left(&self, who: Sender) {
        let mut open = self.open();
        for question in open.1.values_mut() {
            question.whom.retain(|whom| *whom != who);
            if question.whom.is_empty() {
                question.said.get_or_insert((Said::Over, None));
            }
        }
        self.answered.notify_all();
    }

    /// Ends what a session has asked.
    pub fn end(&self, session: u32) {
        let mut open = self.open();
        let own = open
            .1
            .values_mut()
            .filter(|question| question.session == session);
        own.for_each(|question| question.said = Some((Said::Over, None)));
        self.answered.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn only_who_was_asked_can_answer_and_only_once() {
        let questions = Questions::default();
        let (mia, tom) = (Sender::Player(1), Sender::Player(2));
        let later = Instant::now() + Duration::from_secs(60);
        let said = questions.ask(vec![mia], 1, later, |number| {
            assert_eq!(
                (questions.of(mia), questions.of(tom)),
                (vec![number], vec![])
            );
            assert!(!questions.say(tom, number, Said::Yes));
            assert!(!questions.say(mia, number + 1, Said::Yes));
            assert!(questions.say(mia, number, Said::Yes));
            assert!(!questions.say(mia, number, Said::No));
        });
        assert_eq!(said, (Said::Yes, Some(mia)));
        assert_eq!(questions.of(mia), Vec::<u32>::new());
        let over = (Said::Over, None);
        assert_eq!(
            questions.ask(vec![mia], 1, later, |_| questions.end(1)),
            over
        );
        assert_eq!(
            questions.ask(vec![mia], 1, Instant::now(), |_| {}),
            (Said::Nothing, None)
        );
        // Of several the first one counts, and the last one who leaves ends it.
        let said = questions.ask(vec![mia, tom], 1, later, |number| {
            questions.left(mia);
            assert!(!questions.say(mia, number, Said::Yes));
            assert!(questions.say(tom, number, Said::No));
        });
        assert_eq!(said, (Said::No, Some(tom)));
        let both = questions.ask(vec![mia, tom], 1, later, |_| {
            questions.left(tom);
            questions.left(mia);
        });
        assert_eq!(both, over);
    }
}
