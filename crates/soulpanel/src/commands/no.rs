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
    // code.
    let _ = Input::read(given)?.code;
    let (state, who) = (call.own(), call.sender());
    let own = state.sessions().into_iter().find(|session| session.owner.who == who);
    let own = own.ok_or_else(|| Message::new("session.none").tone(Tone::Error))?;
    state.end(Some(own.number), Over::Game);
    Ok(Message::new("no.done").into())
})
.within(&SOULPANEL)
.text("no")
.takes(Input::PARAMS);
