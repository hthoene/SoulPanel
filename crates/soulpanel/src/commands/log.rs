use std::sync::Arc;

use soulkit::arguments;
use soulkit::command::kind::{PAGE, Word};
use soulkit::command::page::page;
use soulkit::command::{Sender, Optional, Outcome, Setting};
use soulkit::message::{Click, Message, Tone};
use soulpanel_core::record::person;
use soulpanel_core::{UNDO, now, plain};

use super::SOULPANEL;
use crate::{Command, SoulPanel};

/// Saves that are shown at most. The files have all.
const MOST: usize = 500;

arguments! {
    struct Input for SoulPanel {
        who: Option<String> = Optional(Word),
        page: Option<usize> = Setting('p', PAGE),
    }
}

pub const COMMAND: Command = Command::new(&["log"], "soulpanel.log", |given, call| {
    let input = Input::read(given)?;
    let state = Arc::clone(call.own());
    let is_console = !matches!(call.sender(), Sender::Player(_));
    let may_undo = call.may(UNDO);
    Ok(Outcome::later(move |_| {
        let who = input.who.as_deref();
        let lines = state.shared.disk.journal.last(MOST, |line| {
            let is = |name: &str| {
                let part = line[name].as_str().unwrap_or_default();
                who.is_none_or(|who| part.eq_ignore_ascii_case(who))
            };
            line["text"].is_string() && (is("person") || is("by") || is("plugin"))
        });
        if lines.is_empty() {
            return Ok(Message::new("log.empty").into());
        }
        let again = format!("/soulpanel log {}", who.unwrap_or_default());
        let now = now();
        let undos = state.shared.disk.undos.done();
        let title = Message::new("log.title");
        let shown = page(title, &lines, input.page, again.trim_end(), |line| {
            let part = |name: &str| plain(line[name].as_str().unwrap_or_default());
            let minutes = now.saturating_sub(line["at"].as_u64().unwrap_or(now)) / 60;
            let mut detail = part("detail");
            let why = part("why");
            if !why.is_empty() {
                detail = if detail.is_empty() { why } else { format!("{detail} · {why}") };
            }
            let shown = Message::new("log.line").arg(minutes).arg(plain(&person(line))).arg(part("text"));
            // The console cannot hover.
            let shown = if is_console || detail.is_empty() {
                shown.arg(detail)
            } else {
                shown.arg("…").hover(Message::text(detail))
            };
            let number = line["undo"].as_u64().filter(|number| may_undo && undos.get(number) == Some(&false));
            match number {
                Some(number) if is_console => {
                    Message::dotted([shown, Message::text(format!("soulpanel undo {number}"))])
                }
                Some(number) => {
                    let click = Click::Suggest(format!("/soulpanel undo {number}"));
                    Message::dotted([shown, Message::new("log.undo").tone(Tone::Command).click(click)])
                }
                None => shown,
            }
        })?;
        Ok(shown.into())
    }))
})
.within(&SOULPANEL)
.text("log")
.takes(Input::PARAMS);
