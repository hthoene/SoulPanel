use soulkit::message::Message;
use soulkit_api::panel;

use super::SOULPANEL;
use crate::Command;

pub const COMMAND: Command = Command::new(&["status"], "soulpanel.reload", |_, call| {
    let state = call.own();
    let first = match state.address() {
        Ok(address) => Message::new("status.ready").arg(address.to_string()),
        Err(why) => why,
    };
    let offers = state.shared.server.offers();
    let names = offers.iter().map(|offers| {
        let name = Message::text(offers.plugin.clone());
        if offers.api == panel::VERSION { name } else { Message::new("status.other-version").arg(name) }
    });
    let names: Vec<_> = names.collect();
    let plugins = if names.is_empty() {
        Message::new("status.no-plugins")
    } else {
        Message::new("status.plugins").arg(Message::listed(names))
    };
    let version = Message::new("status.version").arg(env!("CARGO_PKG_VERSION"));
    let sessions = Message::new("status.sessions").arg(state.shared.sessions.list().len());
    Ok(vec![first, version, plugins, sessions].into())
})
.within(&SOULPANEL)
.text("status");
