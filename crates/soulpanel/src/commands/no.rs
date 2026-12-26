use soulkit::arguments;
use soulkit::command::Optional;
use soulkit::command::kind::Word;
use soulkit::message::{Message, Tone};
use soulpanel_core::Over;

use super::{SOULPANEL, USE};
use crate::{Command, SoulPanel};

arguments! {
    struct Input for SoulPanel {
        code: Option<String> = Optional(Word),
    }
}

pub const COMMAND: Command = Command::new(&["no"], USE, |given, call| {
    // Whoever else has the link can try again, so the link goes and not only the browser with this
    // code. The links nobody is in with yet: which one was meant nobody can say.
    let _ = Input::read(given)?.code;
    let (state, who) = (call.own(), call.sender());
    let sessions = &state.shared.sessions;
    let mut own = sessions.list();
    own.retain(|session| session.owner.who == who && session.browser.is_none());
    if own.is_empty() {
        return Err(Message::new("no.nobody").tone(Tone::Error).into());
    }
    for session in &own {
        sessions.end(session.number, Over::Game);
    }
    Ok(Message::new("no.done").into())
})
.within(&SOULPANEL)
.text("no")
.takes(Input::PARAMS);
