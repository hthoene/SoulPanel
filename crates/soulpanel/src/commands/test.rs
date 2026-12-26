use std::sync::Arc;

use soulkit::arguments;
use soulkit::command::caller::{Caller, OnlinePlayer};
use soulkit::command::kind::OnePlayer;
use soulkit::command::{Fault, Kind, Offers, Outcome, Required};
use soulkit::message::{Message, Tone};
use soulpanel_core::rights::{Decides, Verb};

use super::SOULPANEL;
use crate::{Command, SoulPanel};

/// A right for a page, without `soulpanel.` in front.
#[derive(Clone, Copy, Debug)]
struct Right;

impl Kind<SoulPanel> for Right {
    type Value = String;

    fn parse(&self, text: &str, _: &dyn Caller<SoulPanel>) -> Result<String, Fault> {
        let right = text.strip_prefix("soulpanel.").unwrap_or(text).to_lowercase();
        let verbs = Verb::ALL.map(Verb::word);
        if right.split('.').next().is_some_and(|verb| verbs.contains(&verb)) {
            return Ok(format!("soulpanel.{right}"));
        }
        let no = Message::new("test.no-verb").arg(text).arg(verbs.join(", "));
        Err(Fault::all(text, no))
    }

    fn suggest(&self, _: &dyn Caller<SoulPanel>, offers: &mut Offers<'_>) {
        for verb in Verb::ALL {
            offers.add(verb.word());
        }
    }

    fn explain(&self) -> Message {
        Message::new("kind.right")
    }
}

arguments! {
    struct Input for SoulPanel {
        person: OnlinePlayer = Required(OnePlayer),
        right: String = Required(Right),
    }
}

/// Who decides, in a line. The word for all of it, by the best of them.
fn line(decides: &Decides) -> (&'static str, Message) {
    match decides {
        Decides::NoUse => ("test.no", Message::new("test.no-use")),
        Decides::Denied(step) => ("test.no", Message::new("test.denied").arg(step.clone())),
        Decides::Allowed(step) => ("test.yes", Message::new("test.allowed").arg(step.clone())),
        Decides::Nobody(roles) if roles.is_empty() => ("test.no", Message::new("test.no-roles")),
        Decides::Nobody(roles) => ("test.no", Message::new("test.nobody").arg(roles.join(", "))),
        Decides::Role { name, entry, only, proposes } => {
            let word = if *proposes { "test.proposes" } else { "test.yes" };
            let key = if only.is_empty() { "test.role" } else { "test.role-only" };
            let line = Message::new(key).arg(name.clone()).arg(entry.clone());
            (word, if only.is_empty() { line } else { line.arg(only.join(", ")) })
        }
    }
}

pub const COMMAND: Command = Command::new(&["test"], "soulpanel.roles", |given, call| {
    let Input { person, right } = Input::read(given)?;
    let state = Arc::clone(call.own());
    Ok(Outcome::later(move |_| {
        let known = state.shared.known_now(person.id, std::slice::from_ref(&right));
        let gone = || Message::new("test.gone").arg(person.name.clone()).tone(Tone::Error);
        let known = known.ok_or_else(gone)?;
        // The page is the plugin and the page after the verb.
        let page = right.split('.').skip(2).take(2).collect::<Vec<_>>().join(".");
        let all = known.explain(&state.shared.roles(), &right, &page);
        let lines: Vec<_> = all.iter().map(line).collect();
        let words = lines.iter().map(|(word, _)| *word);
        let best = words.max_by_key(|word| ["test.no", "test.proposes", "test.yes"].iter().position(|one| one == word));
        let first = Message::new(best.unwrap_or("test.no")).arg(person.name).arg(right);
        Ok(std::iter::once(first).chain(lines.into_iter().map(|(_, line)| line)).collect::<Vec<_>>().into())
    }))
})
.within(&SOULPANEL)
.text("test")
.takes(Input::PARAMS);
