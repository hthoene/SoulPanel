//! What became of a save nobody has the answer of: it is looked up, never sent again.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::sync::{Mutex, PoisonError};
use std::time::Instant;

use serde_json::{Map, Value, json};
use soulkit::command::Sender;
use soulkit_api::panel::{Asked, Asks, Block, Person, Read, Stamped, State, Values};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::{self, Uuid, data};
use soulkit_api::{Unknown, Value as _};

use super::judge::Seen;
use super::{Part, result};
use crate::Shared;
use crate::data::{fields, json as as_json, text};
use crate::desk::READING;
use crate::disk::Open;
use crate::server::Ask;

/// Answers of saves from before the last start that are kept for their browsers.
const MOST_KEPT: usize = 64;
/// Days after which nobody looks any more for the end of a save.
const MOST_DAYS: u64 = 30;

/// The results of saves that were open at the last start, by whom and the number of the browser.
#[derive(Debug, Default)]
pub struct Settled {
    results: Mutex<BTreeMap<Whose, Vec<Data>>>,
    /// Held by whoever looks them up, so that each ends in the log once.
    turn: Mutex<()>,
}

/// Whose save it is, and its number.
type Whose = (Option<u128>, String);

/// What a look at the values says of changes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Found {
    /// Everything is as it was wanted, and on the disk as far as the plugin says.
    All,
    /// The same, but the plugin has not written it yet.
    NotSaved,
    /// Nothing is.
    Nothing,
    /// Something is, or nobody can say.
    Unclear,
}

/// What the log keeps of the changes for one plugin: everything but secrets.
pub fn wanted(part: &Part, seen: &Seen) -> Value {
    let one = |(_, change): &(usize, soulkit_api::panel::Change)| {
        let blocks = seen.blocks(&change.page);
        let is_secret = |path: &str| blocks.get(path).is_none_or(Block::is_secret);
        let mut secrets = Vec::new();
        let mut values = |all: Vec<(&String, &Data)>| {
            let mut kept = Map::new();
            for (path, value) in all {
                if is_secret(path) {
                    secrets.push(path.clone());
                } else {
                    kept.insert(path.clone(), as_json(value));
                }
            }
            Value::Object(kept)
        };
        let lists = |lists: &Option<BTreeMap<String, Vec<Data>>>| -> Option<Value> {
            let lists = lists.as_ref()?.iter();
            let list = |all: &Vec<Data>| all.iter().map(as_json).collect::<Value>();
            Some(Value::Object(
                lists.map(|(path, all)| (path.clone(), list(all))).collect(),
            ))
        };
        let mut line = json!({ "page": change.page });
        if let Some(object) = &change.object {
            line["object"] = object.clone().into();
        }
        if let Some(set) = &change.set {
            line["set"] = values(set.iter().map(|(path, set)| (path, &set.value)).collect());
        }
        if let Some(make) = &change.make {
            line["make"] = values(make.iter().collect());
        }
        if let Some(unset) = &change.unset {
            line["unset"] = unset.keys().cloned().collect();
        }
        for (name, all) in [("add", lists(&change.add)), ("take", lists(&change.take))] {
            if let Some(all) = all {
                line[name] = all;
            }
        }
        if change.remove.is_some() {
            line["remove"] = true.into();
        }
        if !secrets.is_empty() {
            line["secrets"] = secrets.into();
        }
        line
    };
    part.changes.iter().map(one).collect()
}

/// The same in one line, by the names of the values.
pub fn in_words(wanted: &Value) -> String {
    let one = |change: &Value| {
        let mut place = change["page"].as_str().unwrap_or_default().to_owned();
        if let Some(object) = change["object"].as_str() {
            let _ = write!(place, "/{object}");
        }
        let parts = change.as_object().into_iter().flatten();
        let parts = parts.filter(|(kind, _)| !["page", "object"].contains(&kind.as_str()));
        let parts = parts.map(|(kind, what)| match (kind.as_str(), what) {
            ("set" | "make", Value::Object(values)) => {
                let values = values
                    .iter()
                    .map(|(path, value)| format!("{path} = {value}"));
                let values = values.collect::<Vec<_>>().join(", ");
                if kind == "make" {
                    format!("new, {values}")
                } else {
                    values
                }
            }
            ("remove", _) => "removed".to_owned(),
            _ => format!("{kind} {what}"),
        });
        format!("{place}: {}", parts.collect::<Vec<_>>().join(", "))
    };
    let all = wanted.as_array().into_iter().flatten();
    all.map(one).collect::<Vec<_>>().join("; ")
}

/// Whether one value is as it was wanted, and whether it is on the disk.
fn is_so(now: Option<&Stamped>, fits: impl Fn(&Value) -> bool, unsaved: &mut bool) -> bool {
    let Some(now) = now else {
        return fits(&Value::Null);
    };
    *unsaved |= matches!(now.state, Some(State::Saving | State::NotSaved));
    let of = |value: Option<&Data>| value.map_or(Value::Null, as_json);
    fits(&of(now.value.as_ref())) || now.stored.is_some() && fits(&of(now.stored.as_ref()))
}

impl Shared {
    /// Compares what is there now with what was wanted. `asked` says for whom.
    pub(super) fn find_out(
        &self,
        plugin: &str,
        asked: &Asked,
        wanted: &Value,
        until: Instant,
    ) -> Found {
        let all = wanted.as_array().map(Vec::as_slice).unwrap_or_default();
        let mut held = Vec::new();
        let mut unsaved = false;
        for change in all {
            let page = change["page"].as_str().unwrap_or_default();
            let object = change["object"].as_str();
            let part = |name: &str| change[name].as_object().into_iter().flatten();
            let is_made = change["make"].is_object();
            if is_made && object.is_none() || change["secrets"].is_array() {
                return Found::Unclear;
            }
            let values = match self.values_of(plugin, asked, Read::new(page, object), until) {
                Ok(values) => values,
                Err(true) if is_made => {
                    held.push(false);
                    continue;
                }
                Err(true) if change["remove"] == true => {
                    held.push(true);
                    continue;
                }
                Err(_) => return Found::Unclear,
            };
            if change["remove"] == true {
                held.push(false);
                continue;
            }
            let now = |path: &str| values.get(path);
            for (path, value) in part("set").chain(part("make")) {
                held.push(is_so(now(path), |now| now == value, &mut unsaved));
            }
            for path in change["unset"].as_array().into_iter().flatten() {
                let path = path.as_str().unwrap_or_default();
                held.push(is_so(now(path), Value::is_null, &mut unsaved));
            }
            for (name, is_in) in [("add", true), ("take", false)] {
                for (path, list) in part(name) {
                    let list = list.as_array().map(Vec::as_slice).unwrap_or_default();
                    let has = |now: &Value| {
                        let has = |one| now.as_array().is_some_and(|now| now.contains(one));
                        list.iter().all(|one| has(one) == is_in)
                    };
                    held.push(is_so(now(path), has, &mut unsaved));
                }
            }
        }
        match (held.contains(&true), held.contains(&false)) {
            (true, false) if unsaved => Found::NotSaved,
            (true, false) => Found::All,
            (false, true) => Found::Nothing,
            _ => Found::Unclear,
        }
    }

    /// All values of a place. An error says whether there is no such place.
    fn values_of(
        &self,
        plugin: &str,
        asked: &Asked,
        mut read: Read,
        until: Instant,
    ) -> Result<BTreeMap<String, Stamped>, bool> {
        let mut all = BTreeMap::new();
        loop {
            let ask = Ask {
                plugin: plugin.to_owned(),
                function: "read",
                request: asked.sign(read.clone()),
            };
            let answer = self.server.call(vec![ask], until).pop();
            let answer = answer.and_then(sdk::Result::ok).ok_or(false)?;
            if answer.field("refused").is_some() {
                return Err(text(&answer, "refused") == Some("not-found"));
            }
            let values = Values::read(&answer, Unknown::Skipped).map_err(|_| false)?;
            all.extend(values.values);
            if values.next.is_none() || values.next == read.after {
                return Ok(all);
            }
            read.after = values.next;
        }
    }

    /// Looks up what became of the saves that were open when the server stopped, as far as their
    /// plugins are there, and closes them in the log.
    pub fn settle(&self) {
        let turn = self.settled.turn.lock();
        let _turn = turn.unwrap_or_else(PoisonError::into_inner);
        let opens = match self.disk.opens.all() {
            Ok(opens) => opens,
            Err(error) => {
                return self
                    .server
                    .warn(&format!("open.jsonl cannot be read: {error}"));
            }
        };
        let opens = opens.into_iter().filter(|open| open.is_old);
        let opens: Vec<_> = opens.collect();
        if opens.is_empty() {
            return;
        }
        let offers = self.server.offers();
        for open in opens {
            let is_there = offers.iter().any(|offers| offers.plugin == open.plugin);
            if is_there {
                let who = open
                    .who
                    .map(|who| Person::player(Uuid::from_u128(who), &open.person));
                let asked = Asked::by(who.unwrap_or_else(|| Person::new(Asks::Console)));
                let until = Instant::now() + READING;
                self.close(
                    &open,
                    self.find_out(&open.plugin, &asked, &open.wanted, until),
                );
            } else if open.at + MOST_DAYS * 24 * 3600 < crate::now() {
                self.close(&open, Found::Unclear);
            }
        }
    }

    fn close(&self, open: &Open, found: Found) {
        let (word, says) = match found {
            // The plugin will write it, or its own log says why not.
            Found::All | Found::NotSaved => {
                ("saved", "The server stopped meanwhile. It was saved.")
            }
            Found::Nothing => ("refused", "The server stopped before this was changed."),
            Found::Unclear => (
                "unknown",
                "The server stopped meanwhile, and nobody can say whether this was saved. Look at it.",
            ),
        };
        let line = json!({
            "what": "looked-up", "id": open.id, "order": open.order, "person": open.person,
            "plugin": open.plugin, "result": word, "text": format!("{}: {says}", open.plugin),
            "detail": in_words(&open.wanted),
        });
        let settings = self.settings.get();
        let written = self.disk.journal.write(line, crate::now(), &settings.log);
        let closed = written.and_then(|()| self.disk.opens.close(&[&open.order]));
        if let Err(error) = closed {
            // It is looked up again next time.
            self.server
                .warn(&format!("the log cannot be written: {error}"));
        }
        let mut settled = self
            .settled
            .results
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if settled.len() >= MOST_KEPT {
            settled.pop_first();
        }
        let of = settled.entry((open.who, open.id.clone())).or_default();
        of.push(fields(result(&open.plugin, word, says)));
    }

    /// The answer for a save from before the last start, if it was open then.
    pub(super) fn settled(&self, who: Sender, id: &str) -> Option<Data> {
        let who = if let Sender::Player(player) = who {
            Some(player)
        } else {
            None
        };
        let is_it = |open: &Open| open.who == who && open.id == id && open.is_old;
        if self.disk.opens.all().unwrap_or_default().iter().any(is_it) {
            self.settle();
        }
        let key = (who, id.to_owned());
        let settled = self
            .settled
            .results
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let mut results = settled.get(&key).cloned().unwrap_or_default();
        drop(settled);
        // Those whose plugin is not there yet.
        for open in self
            .disk
            .opens
            .all()
            .unwrap_or_default()
            .iter()
            .filter(|open| is_it(open))
        {
            let says = "The server stopped meanwhile, and this plugin does not run now.";
            results.push(fields(result(&open.plugin, "unknown", says)));
        }
        (!results.is_empty()).then(|| data!({ "plugins": results }))
    }
}
