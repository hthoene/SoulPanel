use std::sync::Arc;

use soulkit::command::Outcome;
use soulkit::message::{Click, Message, Tone};
use soulpanel_core::{Desk, Head, now};

use super::guests::time;
use super::{SOULPANEL, USE, owner};
use crate::Command;

/// What stands in one line; the others are in the browser.
const MOST_PLACES: usize = 3;

fn line(head: &Head) -> Message {
    let person = match &head.by {
        Some(by) => format!("{} (guest of {by})", head.person),
        None => head.person.clone(),
    };
    let names: Vec<_> = head.places.iter().take(MOST_PLACES).map(|(.., name)| name.clone()).collect();
    let more = if head.places.len() > MOST_PLACES { ", …" } else { "" };
    let line = Message::new("proposals.line").arg(head.number).arg(person).arg(Message::count(head.count));
    let line = line.arg(format!("{}{more}", names.join(", "))).arg(now().saturating_sub(head.at) / 60);
    let line = line.arg(time(head.until));
    if head.why.is_empty() {
        line
    } else {
        Message::dotted([line, Message::text(head.why.clone()).tone(Tone::Value)])
    }
}

pub const COMMAND: Command = Command::new(&["proposals"], USE, |_, call| {
    let shared = Arc::clone(&call.own().shared);
    let owner = owner(call);
    Ok(Outcome::later(move |_| {
        let heads = Desk::aside(&shared, owner).heads();
        if heads.is_empty() {
            return Ok(Message::new("proposals.none").into());
        }
        let mut all = vec![Message::new("proposals.title").heading()];
        all.extend(heads.iter().map(line));
        let open = Message::new("open.link").tone(Tone::Command).click(Click::Suggest("/soulpanel".to_owned()));
        all.push(Message::new("proposals.hint").arg(open));
        Ok(all.into())
    }))
})
.within(&SOULPANEL)
.text("proposals");
