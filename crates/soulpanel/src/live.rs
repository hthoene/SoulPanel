//! What the core needs from the game server.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::sync::mpsc::{Sender as Way, channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Instant;

use soulkit::command::Sender;
use soulkit::language;
use soulkit::message::Message;
use soulkit_api::panel;
use soulkit_api::sdk::calls::{ApiInfo, Data, PluginApi, apis};
use soulkit_server::sdk::slots::Permission;
use soulkit_server::sdk::{
    self, Error, ErrorCode, OfflinePlayer, Owner, Player, Uuid, info, server, warn,
};
use soulkit_server::texts::Texts;
use soulkit_server::who;
use soulpanel_core::{Ask, Away, Offers, Server, Standing, Then};

/// The running server.
pub struct Live {
    texts: Arc<Texts>,
    calls: Arc<Calls>,
    /// The interfaces of plugins, by name and the version that is looked for. The SDK wants names that
    /// live for ever, and there are only as many as plugins with pages were ever loaded.
    known: Mutex<BTreeMap<(String, Version), &'static PluginApi>>,
}

type Version = (u32, u32);

#[derive(Default)]
struct Calls(Mutex<Open>);

/// The calls whose answer is still to come.
#[derive(Default)]
struct Open {
    is_closed: bool,
    count: u64,
    waiting: BTreeMap<u64, Waiting>,
    /// What to do once a plugin is not late any more.
    then: Vec<(String, Then)>,
}

impl Open {
    fn is_late(&self, plugin: &str) -> bool {
        let mut waiting = self.waiting.values();
        waiting.any(|one| one.is_late && one.plugin == plugin)
    }
}

struct Waiting {
    plugin: String,
    place: usize,
    way: Way<(usize, sdk::Result<Data>)>,
    /// Nobody waits any more, but the plugin is still at it.
    is_late: bool,
}

impl fmt::Debug for Live {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Live")
    }
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The id of a plugin that offers this interface, if it is one with pages.
pub fn plugin_of(name: &str) -> Option<&str> {
    let (plugin, what) = name.rsplit_once(':')?;
    (what == panel::NAME).then_some(plugin)
}

/// The words of a text component without their look.
fn written(component: &str) -> String {
    fn add(part: &serde_json::Value, all: &mut String) {
        match part {
            serde_json::Value::String(text) => all.push_str(text),
            serde_json::Value::Array(parts) => parts.iter().for_each(|part| add(part, all)),
            serde_json::Value::Object(_) => {
                add(&part["text"], all);
                add(&part["extra"], all);
            }
            _ => {}
        }
    }
    let mut all = String::new();
    if let Ok(component) = serde_json::from_str(component) {
        add(&component, &mut all);
    }
    all
}

impl Live {
    pub fn new(texts: Arc<Texts>) -> Self {
        Self {
            texts,
            calls: Arc::default(),
            known: Mutex::default(),
        }
    }

    pub const fn texts(&self) -> &Arc<Texts> {
        &self.texts
    }

    /// Ends all waiting: no answer comes any more while this plugin stops.
    pub fn close(&self) {
        let mut open = locked(&self.calls.0);
        open.is_closed = true;
        open.waiting.clear();
        open.then.clear();
    }

    /// The pages of this plugin, among those that are offered now.
    fn api(&self, plugin: &str, offered: &[ApiInfo]) -> sdk::Result<&'static PluginApi> {
        let name = format!("{plugin}:{}", panel::NAME);
        let own = offered
            .iter()
            .filter(|api| api.plugin == plugin && api.name == name);
        // So nobody can fill the memory with names of plugins there are not, either.
        let Some(found) = panel::readable(own.map(|api| api.version)) else {
            let why = "the plugin offers no pages this version can read";
            return Err(Error::new(ErrorCode::NotFound, why));
        };
        let version = found.look_for;
        let mut known = locked(&self.known);
        if let Some(api) = known.get(&(name.clone(), version)) {
            return Ok(api);
        }
        let leaked: &'static str = Box::leak(name.clone().into_boxed_str());
        let api: &'static PluginApi = Box::leak(Box::new(PluginApi::new(leaked, version)));
        known.insert((name, version), api);
        Ok(api)
    }

    /// Sends a question. The answer goes to `way` with this place.
    fn send(
        &self,
        ask: Ask,
        offered: &[ApiInfo],
        place: usize,
        way: &Way<(usize, sdk::Result<Data>)>,
    ) -> sdk::Result<u64> {
        let api = self.api(&ask.plugin, offered)?;
        let number = {
            let mut open = locked(&self.calls.0);
            if open.is_closed {
                return Err(Error::new(ErrorCode::Unclear, "SoulPanel is stopping"));
            }
            // Whoever is still busy with something is not asked for more, except for what is there.
            if ask.function != "order" && open.is_late(&ask.plugin) {
                return Err(Error::new(
                    ErrorCode::Busy,
                    "it has not answered the question before",
                ));
            }
            open.count += 1;
            let number = open.count;
            open.waiting.insert(
                number,
                Waiting {
                    plugin: ask.plugin,
                    place,
                    way: way.clone(),
                    is_late: false,
                },
            );
            number
        };
        let calls = Arc::clone(&self.calls);
        let sent = api.call_later(
            Owner::Background,
            ask.function,
            ask.request,
            move |_, answer| {
                let mut open = locked(&calls.0);
                let Some(waiting) = open.waiting.remove(&number) else {
                    return Ok(());
                };
                // Nobody waits any more if it took too long.
                let _ = waiting.way.send((waiting.place, answer));
                if !waiting.is_late || open.is_late(&waiting.plugin) {
                    return Ok(());
                }
                let is_for = |(plugin, _): &mut (String, Then)| *plugin == waiting.plugin;
                let all: Vec<_> = open.then.extract_if(.., is_for).collect();
                drop(open);
                for (_, then) in all {
                    then();
                }
                Ok(())
            },
        );
        if let Err(error) = sent {
            locked(&self.calls.0).waiting.remove(&number);
            return Err(error);
        }
        Ok(number)
    }
}

impl Server for Live {
    fn offers(&self) -> Vec<Offers> {
        let versions: BTreeMap<_, _> = sdk::plugins().unwrap_or_default().into_iter().collect();
        let interfaces = apis().unwrap_or_default().into_iter();
        let one = |api: ApiInfo| {
            // Only a plugin itself speaks for its pages.
            let plugin = plugin_of(&api.name).filter(|plugin| *plugin == api.plugin)?;
            Some(Offers {
                plugin: plugin.to_owned(),
                version: versions.get(plugin).cloned().unwrap_or_default(),
                api: api.version,
                functions: api
                    .functions
                    .into_iter()
                    .map(|function| function.name)
                    .collect(),
            })
        };
        Offers::chosen(interfaces.filter_map(one).collect())
    }

    fn call(&self, asks: Vec<Ask>, until: Instant) -> Vec<sdk::Result<Data>> {
        let (way, answers) = channel();
        // Looked up each time: a plugin can come back with another version.
        let offered = apis().unwrap_or_default();
        let mut numbers = BTreeSet::new();
        let mut all: Vec<Option<sdk::Result<Data>>> = Vec::new();
        for (place, ask) in asks.into_iter().enumerate() {
            all.push(match self.send(ask, &offered, place, &way) {
                Ok(number) => {
                    numbers.insert(number);
                    None
                }
                Err(error) => Some(Err(error)),
            });
        }
        drop(way);
        while all.iter().any(Option::is_none) {
            let left = until.saturating_duration_since(Instant::now());
            // Too late, or SoulPanel stops.
            let Ok((place, answer)) = answers.recv_timeout(left) else {
                break;
            };
            if let Some(one) = all.get_mut(place) {
                *one = Some(answer);
            }
        }
        let mut open = locked(&self.calls.0);
        for (number, waiting) in &mut open.waiting {
            waiting.is_late |= numbers.contains(number);
        }
        drop(open);
        // What came between the last look and now.
        for (place, answer) in answers.try_iter() {
            if let Some(one) = all.get_mut(place) {
                *one = Some(answer);
            }
        }
        let late = || Err(Error::new(ErrorCode::Unclear, "no answer in time"));
        all.into_iter()
            .map(|answer| answer.unwrap_or_else(late))
            .collect()
    }

    fn when_free(&self, plugin: &str, then: Then) {
        let mut open = locked(&self.calls.0);
        if open.is_late(plugin) {
            open.then.push((plugin.to_owned(), then));
            return;
        }
        let is_closed = open.is_closed;
        drop(open);
        if !is_closed {
            then();
        }
    }

    fn standing(&self, player: u128, nodes: &[&str]) -> Option<Standing> {
        let player = Player::new(Uuid::from_u128(player));
        let level = player.info().ok()?.op_level;
        let (mut allowed, mut denied) = (Vec::new(), Vec::new());
        for node in nodes {
            match player.permission_state(node) {
                Ok(Permission::Allow) => allowed.push((*node).to_owned()),
                Ok(Permission::Undefined | Permission::Unknown) => {}
                // Whoever cannot answer has not allowed it.
                _ => denied.push((*node).to_owned()),
            }
        }
        // Gone meanwhile: then the answers were about nobody.
        player.info().ok()?;
        let level = u8::try_from(level).unwrap_or(u8::MAX);
        Some(Standing {
            level,
            allowed,
            denied,
        })
    }

    fn away(&self, player: u128, nodes: &[&str]) -> Away {
        let player = Uuid::from_u128(player);
        let lists = OfflinePlayer::of(player);
        let player = Player::new(player);
        let is_denied =
            |node: &&&str| matches!(player.permission_state(node), Ok(Permission::Deny));
        let denied = nodes.iter().filter(is_denied);
        Away {
            is_operator: lists.is_op().unwrap_or(false),
            // Whoever cannot answer has let nobody in.
            may_join: lists.may_join().unwrap_or(false),
            denied: denied.map(|node| (*node).to_owned()).collect(),
        }
    }

    fn players(&self) -> Vec<(u128, String)> {
        let players = who::online().into_iter();
        players.map(|player| (player.id, player.name)).collect()
    }

    fn player_name(&self, player: u128) -> Option<String> {
        who::name(player)
    }

    fn locale(&self, player: u128) -> Option<String> {
        Player::new(Uuid::from_u128(player)).locale().ok().flatten()
    }

    fn name(&self) -> String {
        let motd = server::motd()
            .map(|motd| written(motd.as_str()))
            .unwrap_or_default();
        let first = motd.lines().map(str::trim).find(|line| !line.is_empty());
        first.unwrap_or("Soulshale").to_owned()
    }

    fn words(&self, message: &Message, language: Option<&str>) -> String {
        let language = language.and_then(|tag| language::name(&tag.replace('-', "_")));
        let is_other = |name: &String| name != "en" && !name.starts_with("en_");
        match language.filter(is_other) {
            Some(language) => self.texts.spoken_in(message, &language),
            None => self.texts.plain(message),
        }
    }

    fn tell(&self, whom: Sender, lines: Vec<Message>) {
        self.texts.send(whom, lines);
    }

    fn note(&self, line: &str) {
        info!("{line}");
    }

    fn warn(&self, line: &str) {
        warn!("{line}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_name_of_a_server_is_plain() {
        let motd = r#"{"text":"A ","extra":[{"text":"fine","bold":true}," server\nto play on"]}"#;
        assert_eq!(written(motd), "A fine server\nto play on");
        assert_eq!(written(r#""short""#), "short");
        assert_eq!(written("{"), "");
        assert_eq!(plugin_of("shop:panel"), Some("shop"));
        assert_eq!(plugin_of("shop:prices"), None);
    }
}
