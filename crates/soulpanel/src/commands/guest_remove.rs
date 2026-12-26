use std::sync::Arc;

use soulkit::command::Outcome;
use soulkit::message::{Message, Tone};

use super::guest_open::Input;
use super::guests::guest;
use super::{INVITE, SOULPANEL, owner};
use crate::Command;

pub const COMMAND: Command = Command::new(&["guest remove"], INVITE, |given, call| {
    let guest = guest(call, &Input::read(given)?.name)?;
    let (state, by) = (Arc::clone(call.own()), owner(call));
    Ok(Outcome::later(move |_| {
        let failed = |error: std::io::Error| Message::new("guest.file").arg(error.to_string()).tone(Tone::Error);
        state.shared.guests.remove(&guest.name).map_err(failed)?;
        state.shared.note_guest(&by, &guest, false);
        state.end_uninvited();
        Ok(Message::new("guest-remove.done").arg(guest.name).into())
    }))
})
.within(&SOULPANEL)
.text("guest-remove")
.takes(Input::PARAMS);
