//! The commands, all below `/soulpanel`, one file each, and what they share.

use soulkit::command::{Call, Commands, Group, Sender};
use soulkit::message::{Click, Message, Tone};
use soulpanel_core::{Owner, Scope};

use crate::{Command, SoulPanel};

mod answer;

soulkit::area! { Command: allow, end, guest_open, guest_remove, guests, invite, log, no, only, open, proposals, refuse, reload, roles, sessions, start, status, stop, test, undo, yes }

/// All commands of the plugin.
pub const ALL: Commands<SoulPanel> = &[COMMANDS];

const SOULPANEL: Group<SoulPanel> = Group::new(&["soulpanel"]).alone("open");

/// The right to open the panel at all.
const USE: &str = "soulpanel.use";

/// The right to let guests in.
const INVITE: &str = soulpanel_core::rights::INVITE;

/// Whoever has typed the command.
fn owner(call: &Call<'_, SoulPanel>) -> Owner {
    let who = call.sender();
    let name = match who {
        Sender::Player(id) => call
            .caller()
            .player_name(id)
            .unwrap_or_else(|| soulkit::uuid::write(id)),
        _ => "console".to_owned(),
    };
    Owner {
        who,
        name,
        guest: None,
    }
}

/// Opens a session and shows its link, off the tick.
fn opened(call: &Call<'_, SoulPanel>, scope: Scope) -> soulkit::command::Answer<SoulPanel> {
    let state = std::sync::Arc::clone(call.own());
    let owner = owner(call);
    // What needs no waiting is said at once.
    state.address()?;
    Ok(soulkit::command::Outcome::later(move |_| {
        let is_console = !matches!(owner.who, Sender::Player(_));
        let url = state.open(owner, scope)?;
        let minutes = state.shared.settings.get().links.valid_minutes;
        let link = if is_console {
            Message::text(url)
        } else {
            Message::new("open.link")
                .tone(Tone::Command)
                .click(Click::Open(url))
        };
        Ok(vec![
            Message::new("open.done").arg(link).arg(minutes),
            Message::new("open.hint").tone(Tone::Quiet),
        ]
        .into())
    }))
}
