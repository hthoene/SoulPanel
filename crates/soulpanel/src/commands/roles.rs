use soulkit::arguments;
use soulkit::command::Optional;
use soulkit::command::kind::Word;
use soulkit::message::{Message, Tone};
use soulpanel_core::roles::{ROLE, Role};

use super::SOULPANEL;
use crate::{Command, SoulPanel};

arguments! {
    struct Input for SoulPanel {
        name: Option<String> = Optional(Word),
    }
}

/// Everything about one role.
fn whole(name: &str, role: &Role) -> Vec<Message> {
    let mut all = vec![
        Message::text(name).heading(),
        Message::new("roles.right").arg(format!("{ROLE}{name}")),
    ];
    if role.proposes() {
        all.push(Message::new("roles.proposes"));
    }
    let only = role.only().iter();
    all.extend(only.map(|(page, names)| Message::new("roles.only").arg(page.clone()).arg(names.join(", "))));
    all.extend(role.entries().iter().map(|entry| Message::text(entry.to_string())));
    all
}

pub const COMMAND: Command = Command::new(&["roles"], "soulpanel.roles", |given, call| {
    let roles = call.own().shared.roles();
    if let Some(name) = Input::read(given)?.name {
        let role = roles.get(&name);
        let role = role.ok_or_else(|| Message::new("roles.unknown").arg(name.clone()).tone(Tone::Error))?;
        return Ok(whole(&name, role).into());
    }
    let line = |(name, role): (&str, &Role)| {
        let entries: Vec<_> = role.entries().iter().map(ToString::to_string).collect();
        Message::new("roles.line").arg(name).arg(entries.join(", "))
    };
    let title = Message::new("roles.title").heading();
    Ok(std::iter::once(title).chain(roles.iter().map(line)).collect::<Vec<_>>().into())
})
.within(&SOULPANEL)
.text("roles")
.takes(Input::PARAMS);
