use soulkit::command::Call;
use soulkit::message::{Click, Message, Tone};
use soulpanel_core::{Listed, now};

use super::{SOULPANEL, USE};
use crate::{Command, SoulPanel};

/// The right for the sessions of others.
pub const OTHERS: &str = "soulpanel.sessions.others";

/// The sessions whoever has typed this may see.
pub fn visible(call: &Call<'_, SoulPanel>) -> Vec<Listed> {
    let mut all = call.own().shared.sessions.list();
    let sees_all = call.may(OTHERS);
    all.retain(|session| sees_all || session.owner.who == call.sender());
    all
}

pub const COMMAND: Command = Command::new(&["sessions"], USE, |_, call| {
    let all = visible(call);
    if all.is_empty() {
        return Ok(Message::new("sessions.none").into());
    }
    let line = |session: &Listed| {
        let browser = match &session.browser {
            None => Message::new("sessions.waits"),
            Some(browser) if browser.is_here => Message::text(format!("{} ({})", browser.name, browser.sign)),
            Some(browser) => Message::new("sessions.away").arg(format!("{} ({})", browser.name, browser.sign)),
        };
        let end = Click::Suggest(format!("/soulpanel end {}", session.number));
        let end = Message::new("sessions.end").tone(Tone::Command).click(end);
        let line = Message::new("sessions.line").arg(session.number).arg(session.owner.shown());
        line.arg(browser).arg(now().saturating_sub(session.since) / 60).arg(end)
    };
    let title = Message::new("sessions.title").heading();
    Ok(std::iter::once(title).chain(all.iter().map(line)).collect::<Vec<_>>().into())
})
.within(&SOULPANEL)
.text("sessions");
