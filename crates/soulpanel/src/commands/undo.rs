use std::sync::Arc;

use soulkit::arguments;
use soulkit::command::{Required, Sender};
use soulkit::command::kind::Whole;
use soulkit::message::{Message, Tone};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;
use soulpanel_core::Desk;

use super::{SOULPANEL, owner};
use crate::{Command, SoulPanel};

arguments! {
    struct Input for SoulPanel {
        number: u32 = Required(Whole(1, u32::MAX)),
    }
}

fn text<'a>(from: &'a Data, name: &str) -> &'a str {
    match from.field(name) {
        Some(Data::Text(text)) => text,
        _ => "",
    }
}

/// What has become of it, a line for each plugin.
fn said(number: u32, answer: &Data) -> Vec<Message> {
    let no = |why: &str| Message::new("undo.no").arg(number).arg(why).tone(Tone::Error);
    let Some(Data::List(plugins)) = answer.field("plugins") else {
        return vec![no(text(answer, "text"))];
    };
    let one = |plugin: &Data| match text(plugin, "result") {
        "saved" | "in-force" => Message::new("undo.done").arg(number),
        _ => no(text(plugin, "text")),
    };
    plugins.iter().map(one).collect()
}

pub const COMMAND: Command = Command::new(&["undo"], soulpanel_core::UNDO, |given, call| {
    let number = Input::read(given)?.number;
    let (state, owner) = (Arc::clone(call.own()), owner(call));
    let shared = Arc::clone(&state.shared);
    // It may wait for minutes until somebody has agreed to it.
    let begun = state.on_its_own(move || {
        let who = owner.who;
        let desk = Desk::aside(&shared, owner);
        // What is refused is said in the game, so in the language that is set there.
        let locale = match who {
            Sender::Player(player) => shared.server.locale(player),
            _ => None,
        };
        desk.speaks(&locale.unwrap_or_default());
        let question = data!({
            "ask": "undo", "id": format!("undo-{number}"), "numbers": vec![Data::from(i64::from(number))],
        });
        let server = Arc::clone(&shared.server);
        desk.save(&question, Box::new(move |answer| server.tell(who, said(number, &answer))));
    });
    begun.map_err(|error| Message::new("undo.no").arg(number).arg(error.to_string()).tone(Tone::Error))?;
    Ok(Vec::new().into())
})
.within(&SOULPANEL)
.text("undo")
.takes(Input::PARAMS);
