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
    /// The session is over.
    Over,
}

#[derive(Debug)]
struct Question {
    whom: Sender,
    session: u32,
    said: Option<Said>,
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

    /// Asks somebody and waits for what they say. `show` gets the number they have to name.
    pub fn ask(&self, whom: Sender, session: u32, until: Instant, show: impl FnOnce(u32)) -> Said {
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
                .map_or(Some(Said::Over), |question| question.said);
            let said = said.or(left.is_zero().then_some(Said::Nothing));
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
        let own = own.filter(|(_, question)| question.whom == whom && question.said.is_none());
        own.map(|(number, _)| *number).collect()
    }

    /// Somebody answers. Whether there was such a question for them.
    pub fn say(&self, whom: Sender, number: u32, said: Said) -> bool {
        let mut open = self.open();
        let question = open.1.get_mut(&number);
        let question = question.filter(|asked| asked.whom == whom && asked.said.is_none());
        let is_asked = question
            .map(|question| question.said = Some(said))
            .is_some();
        self.answered.notify_all();
        is_asked
    }

    /// Ends what a session has asked.
    pub fn end(&self, session: u32) {
        let mut open = self.open();
        let own = open
            .1
            .values_mut()
            .filter(|question| question.session == session);
        own.for_each(|question| question.said = Some(Said::Over));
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
        let said = questions.ask(mia, 1, later, |number| {
            assert_eq!(
                (questions.of(mia), questions.of(tom)),
                (vec![number], vec![])
            );
            assert!(!questions.say(tom, number, Said::Yes));
            assert!(!questions.say(mia, number + 1, Said::Yes));
            assert!(questions.say(mia, number, Said::Yes));
            assert!(!questions.say(mia, number, Said::No));
        });
        assert_eq!(said, Said::Yes);
        assert_eq!(questions.of(mia), Vec::<u32>::new());
        assert_eq!(
            questions.ask(mia, 1, later, |_| questions.end(1)),
            Said::Over
        );
        assert_eq!(questions.ask(mia, 1, Instant::now(), |_| {}), Said::Nothing);
    }
}
