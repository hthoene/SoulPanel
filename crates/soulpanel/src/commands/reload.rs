use std::sync::Arc;

use soulkit::command::Outcome;
use soulkit::config;
use soulpanel_core::Over;

use super::SOULPANEL;
use crate::Command;

pub const COMMAND: Command = Command::new(&["reload"], "soulpanel.reload", |_, call| {
    let state = Arc::clone(call.own());
    Ok(Outcome::later(move |caller| {
        let before = state.shared.settings.get();
        let mut problems = state.shared.settings.reload();
        problems.extend(state.read_roles());
        problems.extend(state.read_guests());
        state.use_look();
        // Who may do what and where the website is count from the beginning of a session on.
        let now = state.shared.settings.get();
        if before.site != now.site || before.rights != now.rights || before.plugins != now.plugins {
            state.end_all(Over::Stopping);
        }
        Ok(config::reloaded(&problems, &caller.reload_texts()).into())
    }))
})
.within(&SOULPANEL)
.text("reload");
