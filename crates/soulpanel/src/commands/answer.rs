//! Answering a question about a change that gives power.

use soulkit::arguments;
use soulkit::command::kind::Whole;
use soulkit::command::{Answer, Call, Optional};
use soulkit::message::{Message, Tone};
use soulpanel_core::ask::Said;

use crate::SoulPanel;

arguments! {
    pub struct Input for SoulPanel {
        number: Option<u32> = Optional(Whole(1, u32::MAX)),
    }
}

/// Only whoever is asked can answer. Without a number it is the one question there is.
pub fn say(input: &Input, call: &Call<'_, SoulPanel>, said: Said) -> Answer<SoulPanel> {
    let questions = &call.own().shared.questions;
    let error = |key: &'static str| Message::new(key).tone(Tone::Error);
    let own = questions.of(call.sender());
    let number = match (input.number, &own[..]) {
        (Some(number), _) => number,
        (None, [one]) => *one,
        (None, []) => return Err(error("answer.none").into()),
        (None, _) => return Err(error("answer.which").into()),
    };
    if !questions.say(call.sender(), number, said) {
        return Err(error("answer.unknown").arg(number).into());
    }
    let key = if said == Said::Yes {
        "answer.yes"
    } else {
        "answer.no"
    };
    Ok(Message::new(key).into())
}
