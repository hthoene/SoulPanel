//! `/soulpanel <plugin> [page]`: a session that reaches nothing else.

use soulkit::arguments;
use soulkit::command::caller::Caller;
use soulkit::command::kind::Word;
use soulkit::command::{Fault, Kind, Offers, Optional, Required};
use soulkit::message::Message;
use soulpanel_core::Scope;

use super::{SOULPANEL, USE, opened};
use crate::{Command, SoulPanel};

/// The id of a plugin with pages.
#[derive(Clone, Copy, Debug)]
struct PluginId;

impl Kind<SoulPanel> for PluginId {
    type Value = String;

    fn parse(&self, text: &str, caller: &dyn Caller<SoulPanel>) -> Result<String, Fault> {
        let offers = caller.own().shared.server.offers();
        let found = offers.into_iter().find(|offers| offers.plugin.eq_ignore_ascii_case(text));
        found.map(|offers| offers.plugin).ok_or_else(|| Fault::all(text, Message::new("only.unknown").arg(text)))
    }

    fn suggest(&self, caller: &dyn Caller<SoulPanel>, offers: &mut Offers<'_>) {
        for plugin in caller.own().shared.server.offers() {
            offers.add(&plugin.plugin);
        }
    }

    fn explain(&self) -> Message {
        Message::new("kind.plugin")
    }
}

arguments! {
    struct Input for SoulPanel {
        plugin: String = Required(PluginId),
        page: Option<String> = Optional(Word),
    }
}

pub const COMMAND: Command = Command::new(&[], USE, |given, call| {
    let input = Input::read(given)?;
    let plugin = Some(input.plugin);
    opened(call, Scope { plugin, page: input.page })
})
.within(&SOULPANEL)
.text("only")
.takes(Input::PARAMS);
