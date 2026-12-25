use std::sync::Arc;

use soulkit::command::{Outcome, Sender};
use soulkit::message::{Message, Tone};

use super::SOULPANEL;
use crate::Command;

pub const COMMAND: Command = Command::new(&["start"], "soulpanel.stop", |_, call| {
    // Whoever has got hold of an operator's account must not undo the emergency stop.
    if call.sender() != Sender::Console {
        return Err(Message::new("start.console").tone(Tone::Error).into());
    }
    let state = Arc::clone(call.own());
    Ok(Outcome::later(move |_| {
        let failed = |error: std::io::Error| Message::new("start.failed").arg(error.to_string()).tone(Tone::Error);
        state.stop(false).map_err(failed)?;
        Ok(Message::new("start.done").into())
    }))
})
.within(&SOULPANEL)
.text("start");
