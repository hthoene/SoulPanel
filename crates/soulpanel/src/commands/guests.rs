use soulkit::command::{Call, Sender};
use soulkit::message::{Click, Message, Tone};
use soulpanel_core::guests::Invited;
use soulpanel_core::now;

use super::sessions::OTHERS;
use super::{INVITE, SOULPANEL};
use crate::{Command, SoulPanel};

/// How long it is until then, in the largest unit that says enough.
pub fn time(until: u64) -> Message {
    let minutes = until.saturating_sub(now()).div_ceil(60);
    let (key, number) = match minutes {
        ..120 => ("time.minutes", minutes),
        120..2880 => ("time.hours", minutes / 60),
        _ => ("time.days", minutes / 1440),
    };
    Message::new(key).arg(Message::count(number))
}

/// The link of a guest, for whoever has to send it to them.
pub fn link(who: Sender, url: String) -> Vec<Message> {
    let link = if matches!(who, Sender::Player(_)) {
        let copy = Click::Copy(url);
        Message::new("invite.copy").tone(Tone::Command).click(copy)
    } else {
        Message::text(url)
    };
    vec![Message::new("invite.link").arg(link), Message::new("invite.hint").tone(Tone::Quiet)]
}

/// A guest whoever has typed this has invited, or anybody with the right for those of others.
pub fn guest(call: &Call<'_, SoulPanel>, name: &str) -> Result<Invited, Message> {
    let found = call.own().shared.guests.get(name);
    let found = found.filter(|guest| guest.is_by(call.sender()) || call.may(OTHERS));
    found.ok_or_else(|| Message::new("guest.unknown").arg(name).tone(Tone::Error))
}

pub const COMMAND: Command = Command::new(&["guests"], INVITE, |_, call| {
    let shared = &call.own().shared;
    let mut all = shared.guests.list();
    let sees_all = call.may(OTHERS);
    all.retain(|guest| sees_all || guest.is_by(call.sender()));
    if all.is_empty() {
        return Ok(Message::new("guests.none").into());
    }
    let line = |guest: &Invited| {
        let place = match shared.where_is(guest).word() {
            "open" => "guests.open",
            "here" => "guests.here",
            "away" => "guests.away",
            _ => "guests.closed",
        };
        let button = |key: &'static str, word: &str| {
            let command = format!("/soulpanel guest {word} {}", guest.name);
            Message::new(key).tone(Tone::Command).click(Click::Suggest(command))
        };
        let line = Message::new("guests.line").arg(guest.name.clone()).arg(guest.role.clone());
        let line = line.arg(guest.by_name.clone()).arg(Message::new(place)).arg(time(guest.until));
        Message::dotted([line, button("guests.link", "open"), button("guests.remove", "remove")])
    };
    let title = Message::new("guests.title").heading();
    Ok(std::iter::once(title).chain(all.iter().map(line)).collect::<Vec<_>>().into())
})
.within(&SOULPANEL)
.text("guests");
