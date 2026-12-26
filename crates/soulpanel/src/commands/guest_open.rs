use std::sync::Arc;

use soulkit::arguments;
use soulkit::command::caller::Caller;
use soulkit::command::{Fault, Kind, Offers, Outcome, Required};
use soulkit::message::{Message, Tone};

use super::guests::{guest, link};
use super::{INVITE, SOULPANEL, owner};
use crate::{Command, SoulPanel};

/// The name of a guest. Whether there is one says the command, by who asks.
#[derive(Clone, Copy, Debug)]
pub struct GuestName;

impl Kind<SoulPanel> for GuestName {
    type Value = String;

    fn parse(&self, text: &str, _: &dyn Caller<SoulPanel>) -> Result<String, Fault> {
        Ok(text.to_owned())
    }

    fn suggest(&self, caller: &dyn Caller<SoulPanel>, offers: &mut Offers<'_>) {
        for guest in caller.own().shared.guests.list() {
            if guest.is_by(caller.sender()) {
                offers.add(&guest.name);
            }
        }
    }

    fn explain(&self) -> Message {
        Message::new("kind.guest")
    }
}

arguments! {
    pub struct Input for SoulPanel {
        name: String = Required(GuestName),
    }
}

pub const COMMAND: Command = Command::new(&["guest open"], INVITE, |given, call| {
    let guest = guest(call, &Input::read(given)?.name)?;
    let by = owner(call);
    // The code comes back to whoever has invited them, and their rights count.
    if !guest.is_by(by.who) {
        return Err(Message::new("guest-open.others").arg(guest.by_name).tone(Tone::Error).into());
    }
    let state = Arc::clone(call.own());
    state.address()?;
    Ok(Outcome::later(move |_| {
        let url = state.open_for(by.who, by.name, &guest)?;
        Ok(link(by.who, url).into())
    }))
})
.within(&SOULPANEL)
.text("guest-open")
.takes(Input::PARAMS);
