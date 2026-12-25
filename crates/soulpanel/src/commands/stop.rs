use std::sync::Arc;

use soulkit::command::Outcome;
use soulkit::message::{Message, Tone};
use soulpanel_core::Over;

use super::SOULPANEL;
use crate::Command;

pub const COMMAND: Command = Command::new(&["stop"], "soulpanel.stop", |_, call| {
    let state = Arc::clone(call.own());
    // At once; the file comes after it.
    state.end(None, Over::Game);
    Ok(Outcome::later(move |_| {
        let kept = state.stop(true);
        let mut lines = vec![Message::new("stop.done")];
        if let Err(error) = kept {
            lines.push(Message::new("stop.not-kept").arg(error.to_string()).tone(Tone::Error));
        }
        Ok(lines.into())
    }))
})
.within(&SOULPANEL)
.text("stop");
