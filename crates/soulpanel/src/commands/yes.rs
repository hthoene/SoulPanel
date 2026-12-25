use std::sync::Arc;

use soulkit::arguments;
use soulkit::command::kind::Word;
use soulkit::command::{Outcome, Required};
use soulkit::message::{Message, Tone};
use soulpanel_wire::door::Typed;

use super::{SOULPANEL, USE};
use crate::{Command, SoulPanel};

arguments! {
    struct Input for SoulPanel {
        code: String = Required(Word),
    }
}

pub const COMMAND: Command = Command::new(&["yes"], USE, |given, call| {
    let code = Input::read(given)?.code;
    let (state, who) = (Arc::clone(call.own()), call.sender());
    Ok(Outcome::later(move |_| {
        match state.typed(who, &code) {
            // The session itself says that the browser is in, or that this was the last attempt.
            Some(Typed::In { .. } | Typed::Wrong { left: 0 }) => Ok(Vec::new().into()),
            Some(Typed::Wrong { left }) => Err(Message::new("yes.wrong").arg(u32::from(left)).tone(Tone::Error).into()),
            Some(Typed::Nobody) => Err(Message::new("yes.nobody").tone(Tone::Error).into()),
            None => Err(Message::new("session.none").tone(Tone::Error).into()),
        }
    }))
})
.within(&SOULPANEL)
.text("yes")
.takes(Input::PARAMS);
