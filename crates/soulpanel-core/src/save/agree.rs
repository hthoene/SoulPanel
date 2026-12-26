//! The question to a person in the game before something is changed that gives power.

use std::time::{Duration, Instant};

use soulkit::command::Sender;
use soulkit::message::{Click, Message, Tone};
use soulkit_api::Refused;

use super::judge::{Manner, Seen, touched};
use super::{Cause, Job, Part};
use crate::ask::Said;
use crate::data::plain;
use crate::desk::{Desk, Owner};
use crate::rights::{For, Grant, Verb};
use crate::settings::Who;

/// What somebody is asked about, and by what it is known who may agree to it.
pub(super) struct Wish<'a> {
    /// All of it in words.
    pub asks: &'a [Message],
    /// Whether somebody may do it themselves.
    pub may: &'a dyn Fn(&Desk) -> bool,
    /// Whether they may decide about it for a guest.
    pub approves: &'a dyn Fn(&Desk) -> bool,
}

/// Why nobody has agreed.
pub(super) enum No {
    /// Somebody has said no, or nobody anything.
    Refused(Refused),
    /// There is nobody in the game who could be asked.
    Nobody,
}

impl No {
    pub fn refused(self) -> Refused {
        match self {
            Self::Refused(refused) => refused,
            Self::Nobody => {
                let text = "Somebody else has to agree to this, and nobody who may is in the game. \
                            Nothing was changed.";
                Refused::new("not-agreed".into(), text)
            }
        }
    }
}

fn no(text: impl Into<String>) -> No {
    No::Refused(Refused::new("not-agreed".into(), text.into()))
}

impl Desk {
    /// Whether they may decide about what others want to change there.
    pub(super) fn may_approve(&self, part: &Part) -> bool {
        part.changes.iter().all(|(_, change)| {
            let place = part.place(change);
            let has = |path: Option<&str>| {
                let grant = self.grants(Verb::Approve, &place, path, For::Changing);
                grant == Ok(Grant::Yes)
            };
            let mut paths = touched(change).map(|(path, _)| path).peekable();
            if change.make.is_some() || paths.peek().is_none() {
                return has(None);
            }
            paths.all(|path| has(Some(path)))
        })
    }

    /// Who may agree to this, each with a desk by which it is checked again once they have. None for
    /// whoever wants it themselves: that is checked in any case.
    fn asked_ones(&self, job: Job<'_>, wish: &Wish<'_>) -> Vec<(Sender, Option<Self>)> {
        let own = self.owner.who;
        let who = self.shared.settings.get().confirm.power;
        // Of what somebody else has proposed they are the second pair of eyes already.
        let is_second = matches!(job.cause, Cause::Proposal(one) if one.who != self.owner.player());
        if own == Sender::Console || who == Who::Itself && self.owner.guest.is_none() {
            return vec![(own, None)];
        }
        if who == Who::Console {
            return vec![(Sender::Console, None)];
        }
        if who == Who::Other && is_second {
            return vec![(own, None)];
        }
        let others = self.shared.server.players().into_iter();
        let others = others.filter(|(player, _)| Sender::Player(*player) != own);
        let others = others.filter_map(|(player, name)| {
            let owner = Owner {
                who: Sender::Player(player),
                name,
                guest: None,
            };
            let desk = Self::aside(&self.shared, owner);
            let may = (who == Who::Other || (wish.approves)(&desk)) && (wish.may)(&desk);
            may.then(|| (Sender::Player(player), Some(desk)))
        });
        let others = others.collect::<Vec<_>>();
        let inviter = (who == Who::Itself).then_some((own, None));
        inviter.into_iter().chain(others).collect()
    }

    /// The first line of the question, for one of those who are asked.
    fn title(&self, whom: Sender) -> Message {
        let browser = plain(&self.browser());
        if whom != self.owner.who {
            return Message::new("ask.title-other").arg(self.owner.full_name());
        }
        match &self.owner.guest {
            Some(guest) => Message::new("ask.title-guest")
                .arg(guest.name.clone())
                .arg(browser),
            // From a command in the game.
            None if browser.is_empty() => Message::new("ask.title-game"),
            None => Message::new("ask.title").arg(browser),
        }
    }

    /// Asks whether these changes shall be. Waits for minutes.
    pub(super) fn agree(
        &self,
        job: Job<'_>,
        parts: &[Part],
        seen: &[Seen],
        asks: &[Message],
    ) -> Result<(), No> {
        let may = |desk: &Self| {
            let may = |(part, seen)| desk.judge(part, seen, Manner::Saves).is_ok();
            parts.iter().zip(seen).all(may)
        };
        let wish = Wish {
            asks,
            may: &may,
            approves: &|desk| parts.iter().all(|part| desk.may_approve(part)),
        };
        self.agree_to(job, &wish)
    }

    /// Asks in the game whether exactly this shall be. Waits for minutes.
    pub(super) fn agree_to(&self, job: Job<'_>, wish: &Wish<'_>) -> Result<(), No> {
        let ones = self.asked_ones(job, wish);
        if ones.is_empty() {
            return Err(No::Nobody);
        }
        self.work(job.id, "asked", None);
        let minutes = self.shared.settings.get().confirm.valid_minutes;
        let until = Instant::now() + Duration::from_secs(u64::from(minutes) * 60);
        let whom: Vec<_> = ones.iter().map(|(whom, _)| *whom).collect();
        let is_itself = whom[..] == [self.owner.who];
        let show = |number: u32| {
            for whom in &whom {
                let mut lines = vec![self.title(*whom)];
                lines.extend(wish.asks.iter().cloned());
                let button = |key: &'static str, word: &str| {
                    let command = format!("/soulpanel {word} {number}");
                    Message::new(key)
                        .tone(Tone::Command)
                        .click(Click::Suggest(command))
                };
                lines.push(Message::dotted([
                    button("ask.allow", "allow"),
                    button("ask.refuse", "refuse"),
                ]));
                let is_own = *whom == self.owner.who && self.owner.guest.is_none();
                let hint = if is_own { "ask.hint" } else { "ask.hint-other" };
                lines.push(Message::new(hint).tone(Tone::Quiet));
                self.shared.server.tell(*whom, lines);
            }
        };
        let questions = &self.shared.questions;
        let (said, by) = questions.ask(whom.clone(), self.number, until, show);
        let name = by.map(|by| self.name_of(by));
        let word = match said {
            Said::Yes => "yes",
            Said::No => "no",
            Said::Nothing => "no answer",
            Said::Over => "nobody was there any more",
        };
        let mut line = self.line("question");
        line["id"] = job.id.into();
        line["result"] = word.into();
        let shown = name.as_ref().map(|name| format!(", from {name}"));
        let shown = shown.unwrap_or_default();
        line["text"] = format!("Asked in the game: {word}{shown}").into();
        self.shared.note_if_possible(line);
        if let Some(name) = &name {
            for other in whom.iter().filter(|whom| Some(**whom) != by) {
                let line = Message::new("ask.over").arg(name.clone());
                self.shared
                    .server
                    .tell(*other, vec![line.tone(Tone::Quiet)]);
            }
        }
        let name = name.unwrap_or_default();
        match said {
            Said::Yes => {}
            Said::No if is_itself && self.owner.guest.is_none() => {
                return Err(no("You have said no in the game. Nothing was changed."));
            }
            Said::No => return Err(no(format!("{name} has said no. Nothing was changed."))),
            Said::Nothing => {
                return Err(no(format!(
                    "Nobody agreed in the game within {minutes} minutes. Nothing was changed."
                )));
            }
            Said::Over if self.is_open().is_err() => {
                return Err(no("The session is over. Nothing was changed."));
            }
            Said::Over if is_itself && self.owner.guest.is_none() => {
                return Err(no(
                    "You left the game before you said yes. Nothing was changed.",
                ));
            }
            Said::Over => {
                let text =
                    "Whoever was asked left the game before they said yes. Nothing was changed.";
                return Err(no(text));
            }
        }
        // It may have taken minutes, and rights can be gone since.
        let desk = ones.into_iter().find(|(whom, _)| Some(*whom) == by);
        if let Some(desk) = desk.and_then(|(_, desk)| desk)
            && !(wish.may)(&desk)
        {
            let text = format!("{name} may not do this any more. Nothing was changed.");
            return Err(no(text));
        }
        Ok(())
    }

    fn name_of(&self, who: Sender) -> String {
        if who == self.owner.who {
            return self.owner.name.clone();
        }
        let Sender::Player(player) = who else {
            return "the console".to_owned();
        };
        let players = self.shared.server.players().into_iter();
        let mut players = players.filter(|(other, _)| *other == player);
        players.next().map(|(_, name)| name).unwrap_or_default()
    }
}
