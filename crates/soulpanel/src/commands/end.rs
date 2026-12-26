use soulkit::arguments;
use soulkit::command::Optional;
use soulkit::command::kind::Word;
use soulkit::message::{Message, Tone};
use soulpanel_core::Over;

use super::sessions::visible;
use super::{SOULPANEL, USE};
use crate::{Command, SoulPanel};

arguments! {
    struct Input for SoulPanel {
        which: Option<String> = Optional(Word),
    }
}

pub const COMMAND: Command = Command::new(&["end"], USE, |given, call| {
    let which = Input::read(given)?.which;
    let mut all = visible(call);
    match which.as_deref() {
        Some("all") => {}
        Some(which) => all.retain(|session| {
            session.number.to_string() == which || session.owner.shown().eq_ignore_ascii_case(which)
        }),
        None => all.retain(|session| session.owner.who == call.sender() && session.owner.guest.is_none()),
    }
    if all.is_empty() {
        return Err(Message::new("session.none").tone(Tone::Error).into());
    }
    for session in &all {
        call.own().shared.sessions.end(session.number, Over::Game);
    }
    Ok(Message::new("end.done").arg(all.len()).into())
})
.within(&SOULPANEL)
.text("end")
.takes(Input::PARAMS);
