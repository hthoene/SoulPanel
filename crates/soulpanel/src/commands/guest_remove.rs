use std::sync::Arc;

use soulkit::command::Outcome;
use soulkit::message::{Message, Tone};

use super::guest_open::Input;
use super::guests::guest;
use super::{INVITE, SOULPANEL};
use crate::Command;

pub const COMMAND: Command = Command::new(&["guest remove"], INVITE, |given, call| {
    let name = guest(call, &Input::read(given)?.name)?.name;
    let state = Arc::clone(call.own());
    Ok(Outcome::later(move |_| {
        let failed = |error: std::io::Error| Message::new("guest.file").arg(error.to_string()).tone(Tone::Error);
        state.shared.guests.remove(&name).map_err(failed)?;
        state.end_uninvited();
        Ok(Message::new("guest-remove.done").arg(name).into())
    }))
})
.within(&SOULPANEL)
.text("guest-remove")
.takes(Input::PARAMS);
