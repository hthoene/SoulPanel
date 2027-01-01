//! What is needed from the game server.

use std::fmt;
use std::time::Instant;

use soulkit::command::Sender;
use soulkit::message::Message;
use soulkit_api::sdk::calls::Data;
use soulkit_api::{panel, sdk};

/// A plugin that offers `<its id>:panel`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Offers {
    /// Its id.
    pub plugin: String,
    /// Its own version.
    pub version: String,
    /// The version of the interface.
    pub api: (u32, u32),
    /// The functions it has.
    pub functions: Vec<String>,
}

impl Offers {
    /// Whether we can read its pages.
    pub fn is_readable(&self) -> bool {
        panel::readable([self.api]).is_some()
    }

    /// One of each plugin, in the order of their ids: the newest version we can read, or the newest
    /// at all.
    pub fn chosen(mut all: Vec<Self>) -> Vec<Self> {
        all.sort_by(|a, b| {
            let rank = |one: &Self| (one.is_readable(), one.api);
            a.plugin.cmp(&b.plugin).then_with(|| rank(b).cmp(&rank(a)))
        });
        all.dedup_by(|next, first| next.plugin == first.plugin);
        all
    }
}

/// A question to a plugin.
#[derive(Clone, Debug)]
pub struct Ask {
    /// Its id.
    pub plugin: String,
    /// The function of `<plugin>:panel`.
    pub function: &'static str,
    /// What it gets.
    pub request: Data,
}

/// What the server says of a player who is in the game now.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Standing {
    /// The level as an operator, 0 for none.
    pub level: u8,
    /// Of the nodes that were asked for, those that were allowed on purpose.
    pub allowed: Vec<String>,
    /// Those that are denied, or of which nobody can say.
    pub denied: Vec<String>,
}

/// What the server knows of a player who need not be in the game.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Away {
    /// Whether they are an operator.
    pub is_operator: bool,
    /// Whether they could come back: neither banned nor missing on a whitelist that counts.
    pub may_join: bool,
    /// Of the nodes that were asked for, those the permission plugin denies all the same. Of all others
    /// nobody can say anything for certain: "not set" can also mean that it does not know the player.
    pub denied: Vec<String>,
}

/// Something to do later. Does not wait.
pub type Then = Box<dyn FnOnce() + Send>;

/// The game server. Nothing here waits for a tick.
pub trait Server: fmt::Debug + Send + Sync {
    /// The plugins that offer pages now, in the order of their ids.
    fn offers(&self) -> Vec<Offers>;

    /// Asks side by side and waits until this moment at most. What has no answer by then is
    /// [`Unclear`](sdk::ErrorCode::Unclear). The answers are in the order of the questions.
    fn call(&self, asks: Vec<Ask>, until: Instant) -> Vec<sdk::Result<Data>>;

    /// Runs this once the plugin has answered everything it is late with, at once if there is nothing.
    /// Never if it goes before that.
    fn when_free(&self, plugin: &str, then: Then);

    /// What a player may do. `None`: they are not in the game, so nobody can say.
    fn standing(&self, player: u128, nodes: &[&str]) -> Option<Standing>;

    /// What is known of a player while they are not in the game.
    fn away(&self, player: u128, nodes: &[&str]) -> Away;

    /// Everybody who is in the game, with their names.
    fn players(&self) -> Vec<(u128, String)>;

    /// The name of a player, if the server knows it.
    fn player_name(&self, player: u128) -> Option<String>;

    /// The language a player who is in the game has set there.
    fn locale(&self, player: u128) -> Option<String>;

    /// The name of this server, for the title of the page.
    fn name(&self) -> String;

    /// A message for a page in this language, or in English.
    fn words(&self, message: &Message, language: Option<&str>) -> String;

    /// Tells somebody something in the game.
    fn tell(&self, whom: Sender, lines: Vec<Message>);

    /// Writes a line of the log on the console as well.
    fn note(&self, line: &str);

    /// Writes a line for the operator.
    fn warn(&self, line: &str);
}
