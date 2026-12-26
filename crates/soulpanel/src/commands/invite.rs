use std::sync::Arc;

use soulkit::arguments;
use soulkit::command::caller::Caller;
use soulkit::command::kind::Word;
use soulkit::command::{Fault, Kind, Offers, Optional, Outcome, Required};
use soulkit::message::Message;
use soulpanel_core::guests::duration;

use super::guests::{link, time};
use super::{INVITE, SOULPANEL, owner};
use crate::{Command, SoulPanel};

/// The name of a role.
#[derive(Clone, Copy, Debug)]
struct RoleName;

impl Kind<SoulPanel> for RoleName {
    type Value = String;

    fn parse(&self, text: &str, caller: &dyn Caller<SoulPanel>) -> Result<String, Fault> {
        let is_there = caller.own().shared.roles().get(text).is_some();
        let unknown = || Fault::all(text, Message::new("roles.unknown").arg(text));
        is_there.then(|| text.to_owned()).ok_or_else(unknown)
    }

    fn suggest(&self, caller: &dyn Caller<SoulPanel>, offers: &mut Offers<'_>) {
        for (name, _) in caller.own().shared.roles().iter() {
            offers.add(name);
        }
    }

    fn explain(&self) -> Message {
        Message::new("kind.role")
    }
}

/// A time such as `3d`.
#[derive(Clone, Copy, Debug)]
struct Time;

impl Kind<SoulPanel> for Time {
    type Value = u64;

    fn parse(&self, text: &str, _: &dyn Caller<SoulPanel>) -> Result<u64, Fault> {
        duration(text).ok_or_else(|| Fault::all(text, Message::new("invite.time").arg(text)))
    }

    fn suggest(&self, _: &dyn Caller<SoulPanel>, offers: &mut Offers<'_>) {
        for time in ["2h", "1d", "7d"] {
            offers.add(time);
        }
    }

    fn explain(&self) -> Message {
        Message::new("kind.time")
    }
}

arguments! {
    struct Input for SoulPanel {
        name: String = Required(Word),
        role: String = Required(RoleName),
        time: Option<u64> = Optional(Time),
    }
}

pub const COMMAND: Command = Command::new(&["invite"], INVITE, |given, call| {
    let Input { name, role, time: seconds } = Input::read(given)?;
    let (state, by) = (Arc::clone(call.own()), owner(call));
    // What needs no waiting is said at once.
    state.address()?;
    Ok(Outcome::later(move |_| {
        let who = by.who;
        let (url, invited) = state.invite(&by, &name, role, seconds)?;
        let done = Message::new("invite.done").arg(invited.name.clone()).arg(invited.role.clone());
        let mut all = vec![done.arg(time(invited.until))];
        all.extend(link(who, url));
        Ok(all.into())
    }))
})
.within(&SOULPANEL)
.text("invite")
.takes(Input::PARAMS);
