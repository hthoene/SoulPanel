//! Taking back what was changed (specification 14.3): a new change with the old values, which goes the
//! same way as any other.

use std::collections::{BTreeMap, BTreeSet};
use std::time::Instant;

use serde_json::{Map, Value, json};
use soulkit::message::Message;
use soulkit_api::panel::{Block, Change, Changed, Stamped};
use soulkit_api::sdk::calls::Data;
use soulkit_api::{Reason, Version};

use super::judge::{Manner, Seen, Words};
use super::{CHECKING, Cause, Job, Part, joined};
use crate::data::{Answer, exact, from_json, list, text};
use crate::desk::Desk;
use crate::pages::UNDO;
use crate::refusal::{Refusal, Spot};
use crate::rights::For;

/// Changes that can be taken back in one step.
const MOST: usize = 20;

/// What a value is, or the one it will be.
fn held(now: &Stamped) -> Option<&Data> {
    now.stored.as_ref().or(now.value.as_ref())
}

/// How a value is set back: to what it was, or that it is not there. `None`: nobody knows it.
fn before(
    path: &str,
    now: Option<&Stamped>,
    made: Option<&Changed>,
    block: &Block,
) -> Option<Value> {
    // It came from somewhere else and was not set here.
    let is_own = now.is_some_and(|now| now.from.is_none());
    if !is_own && block.is_optional() {
        return Some(json!({}));
    }
    let was = now
        .and_then(held)
        .or_else(|| made.and_then(|made| made.before.get(path)));
    Some(json!({ "was": exact(was?)? }))
}

/// How one change is taken back. `None`: it cannot be.
fn inverse(part: &Part, change: &Change, seen: &Seen, made: Option<&Changed>) -> Option<Value> {
    let blocks = seen.blocks(&change.page);
    let values = seen.places.get(&part.place(change));
    let values = values.and_then(|values| values.as_ref().ok());
    let mut line = json!({ "page": change.page });
    if let Some(object) = made
        .and_then(|made| made.object.as_ref())
        .or(change.object.as_ref())
    {
        line["object"] = object.clone().into();
    }
    if change.make.is_some() {
        // Without a name nobody could find it again.
        line["object"].as_str()?;
        let version = made?.version.as_ref()?;
        line["made"] = version.as_str().into();
        return Some(line);
    }
    if change.remove.is_some() {
        let whole = made.map(|made| &made.before).filter(|all| !all.is_empty());
        let mut all = Map::new();
        for (path, block) in &blocks {
            let seen = || values.and_then(|values| values.values.get(path));
            let was = match whole {
                Some(whole) => whole.get(path),
                None => seen().filter(|now| now.from.is_none()).and_then(held),
            };
            let is_secret =
                |now: &Stamped| now.set == Some(true) || now.set.is_some() && now.counts.is_some();
            let is_set = seen().is_some_and(|now| is_secret(now) || now.long.is_some());
            if is_set && was.is_none() {
                return None;
            }
            if let Some(was) = was.filter(|_| block.can_be_changed(|_| true)) {
                all.insert(path.clone(), exact(was)?);
            }
        }
        line["removed"] = all.into();
        return Some(line);
    }
    let mut own = Map::new();
    let set = change.set.iter().flatten();
    let set = set.map(|(path, set)| (path, Some(&set.value), &set.version));
    let unset = change.unset.iter().flatten();
    let unset = unset.map(|(path, version)| (path, None, version));
    for (path, value, version) in set.chain(unset) {
        let block = blocks.get(path).filter(|block| !block.is_secret())?;
        let now = values.and_then(|values| values.values.get(path));
        // What was read is what was changed only if it is the same one.
        let now = now.filter(|now| now.version == *version);
        let mut back = before(path, now, made, block)?;
        // The plugin may have written it in its own way.
        let is = made.and_then(|made| made.values.get(path)).and_then(held);
        if let Some(is) = is.or(value) {
            back["is"] = exact(is)?;
        }
        own.insert(path.clone(), back);
    }
    line["values"] = own.into();
    // Only what was not there before goes again, and only what was there comes back.
    let lists = [("take", &change.add, false), ("add", &change.take, true)];
    for (name, lists, was_in) in lists {
        let mut all = Map::new();
        for (path, list) in lists.iter().flatten() {
            let now = values.and_then(|values| values.values.get(path));
            let now = match now.and_then(held) {
                Some(Data::List(now)) => &now[..],
                None if now.is_none_or(Stamped::is_known) => &[],
                _ => return None,
            };
            let list = list.iter().filter(|one| now.contains(one) == was_in);
            all.insert(path.clone(), list.map(exact).collect::<Option<Value>>()?);
        }
        if !all.is_empty() {
            line[name] = all.into();
        }
    }
    Some(line)
}

/// A change made of what was kept, and what of it is another one by now.
fn back(line: &Value, plugin: &str, seen: &Seen) -> (Change, Vec<Spot>) {
    let page = line["page"].as_str().unwrap_or_default();
    let mut change = Change::on(page, line["object"].as_str());
    let place = crate::data::Place {
        plugin: plugin.to_owned(),
        page: page.to_owned(),
        object: change.object.clone(),
    };
    let values = seen.places.get(&place);
    let values = values.and_then(|values| values.as_ref().ok());
    let mut other = Vec::new();
    let text = || Message::new("undo.changed");
    if let Some(removed) = line["removed"].as_object() {
        let removed = removed.iter();
        change = change.make(
            removed
                .map(|(path, value)| (path.clone(), from_json(value)))
                .collect(),
        );
    } else if let Some(made) = line["made"].as_str() {
        let version = values.and_then(|values| values.version.clone());
        let version = version.unwrap_or_else(Version::none);
        if version.as_str() != made {
            let mut spot = Spot::new(0, None, text());
            spot.at = spot.at.now(None, version.clone());
            other.push(spot);
        }
        change = change.remove(version);
    } else {
        for (path, back) in line["values"].as_object().into_iter().flatten() {
            let now = values.and_then(|values| values.values.get(path));
            let is = now.filter(|now| now.from.is_none()).and_then(held);
            let version = now.map_or_else(Version::none, |now| now.version.clone());
            if is.and_then(exact).as_ref() != back.get("is") {
                let mut spot = Spot::new(0, Some(path), text());
                spot.at = spot.at.now(is.cloned(), version.clone());
                other.push(spot);
            }
            change = match back.get("was") {
                Some(was) => change.set(path, from_json(was), version),
                None => change.unset(path, version),
            };
        }
        let lists = |name: &str| {
            let lists = line[name].as_object()?.iter();
            let list = |all: &Value| {
                all.as_array()
                    .into_iter()
                    .flatten()
                    .map(from_json)
                    .collect()
            };
            Some(lists.map(|(path, all)| (path.clone(), list(all))).collect())
        };
        (change.add, change.take) = (lists("add"), lists("take"));
    }
    (change, other)
}

/// Every place and value something is about. A whole object is about each of its values.
fn about(line: &Value) -> Vec<(String, Option<String>)> {
    let place = format!("{} {}", line["page"], line["object"]);
    let paths = ["values", "add", "take"].into_iter();
    let paths = paths.flat_map(|name| line[name].as_object().into_iter().flatten());
    let mut all: Vec<_> = paths
        .map(|(path, _)| (place.clone(), Some(path.clone())))
        .collect();
    if all.is_empty() {
        all.push((place, None));
    }
    all
}

impl Desk {
    /// Keeps how something is taken back. Its number, if it can be.
    pub(super) fn keep_undo(
        &self,
        part: &Part,
        seen: &Seen,
        made: Option<&[Changed]>,
        lines: &[Words],
    ) -> Option<u64> {
        let days = self.shared.settings.get().undo.keep_days;
        if days == 0 {
            return None;
        }
        let one = |(at, (_, change)): (usize, &(usize, Change))| {
            inverse(part, change, seen, made.and_then(|made| made.get(at)))
        };
        let changes = part.changes.iter().enumerate().map(one);
        let changes = changes.collect::<Option<Vec<_>>>()?;
        let mut line = crate::record::line("", &self.owner);
        line["plugin"] = part.plugin.clone().into();
        let about = lines.iter();
        let about = about.map(|line| self.shared.server.words(line.text(true), None));
        line["about"] = about.collect();
        line["changes"] = changes.into();
        let kept = self.shared.disk.undos.keep(line, crate::now(), days);
        kept.unwrap_or_else(|error| {
            let line =
                format!("undo.jsonl cannot be written, so this cannot be taken back: {error}");
            self.shared.server.warn(&line);
            None
        })
    }

    /// Takes changes back.
    pub(super) fn undo(&self, id: &str, question: &Data) -> Answer {
        if !self.holds(UNDO, For::Changing)? {
            let text = Message::new("undo.not-allowed").arg(UNDO);
            return Err(Refusal::new(Reason::NotAllowed, text));
        }
        let number = |one: &Data| match one {
            Data::Int(number) => u64::try_from(*number).ok(),
            _ => None,
        };
        let numbers: BTreeSet<_> = list(question, "numbers")
            .iter()
            .filter_map(number)
            .collect();
        if numbers.is_empty() || numbers.len() > MOST {
            let text = Message::new("undo.many").arg(MOST);
            return Err(Refusal::new(Reason::Limit, text));
        }
        let numbers: Vec<_> = numbers.into_iter().collect();
        let mut all = Vec::<(u64, String, Vec<Value>)>::new();
        let mut known = BTreeSet::new();
        for number in &numbers {
            let kept = self.shared.disk.undos.get(*number).map_err(|error| {
                let line = format!("undo.jsonl cannot be read: {error}");
                self.shared.server.warn(&line);
                Refusal::new("failed".into(), Message::new("page.console"))
            })?;
            let gone = || {
                let text = Message::new("undo.nothing").arg(*number);
                Refusal::new(Reason::NotFound, text)
            };
            let (line, is_done) = kept.ok_or_else(gone)?;
            if is_done {
                let text = Message::new("undo.already").arg(*number);
                return Err(Refusal::new(Reason::NotFound, text));
            }
            let plugin = line["plugin"].as_str().unwrap_or_default().to_owned();
            let changes = line["changes"].as_array().cloned().unwrap_or_default();
            for (place, path) in changes.iter().flat_map(about) {
                let place = format!("{plugin} {place}");
                let is_same = |(other, other_path): &(String, Option<String>)| {
                    *other == place
                        && (path.is_none() || other_path.is_none() || *other_path == path)
                };
                if known.iter().any(is_same) {
                    let text = Message::new("undo.twice");
                    return Err(Refusal::new(Reason::Invalid, text));
                }
                known.insert((place, path));
            }
            all.push((*number, plugin, changes));
        }
        self.take_back(id, &numbers, &all)
    }

    fn take_back(&self, id: &str, numbers: &[u64], all: &[(u64, String, Vec<Value>)]) -> Answer {
        let lines = all.iter();
        let lines =
            lines.flat_map(|(_, plugin, changes)| changes.iter().map(move |one| (plugin, one)));
        let lines: Vec<_> = lines.collect();
        // First only to look what is there now.
        let nothing = Seen::default();
        let naive = lines.iter();
        let naive = naive.map(|(plugin, line)| ((*plugin).clone(), back(line, plugin, &nothing).0));
        let looked = joined(naive.collect());
        let until = Instant::now() + CHECKING;
        let seen = self.look(&looked, until);
        let seen_of = |plugin: &str| {
            let at = looked.iter().position(|part| part.plugin == plugin);
            at.and_then(|at| seen.get(at)).unwrap_or(&nothing)
        };
        let made = lines.iter();
        let made = made.map(|(plugin, line)| back(line, plugin, seen_of(plugin)));
        let (changes, others): (Vec<_>, Vec<_>) = made.unzip();
        let plugins = lines.iter().map(|(plugin, _)| (*plugin).clone());
        let parts = joined(plugins.zip(changes).collect());
        let mut refusals = BTreeMap::new();
        for (index, part) in parts.iter().enumerate() {
            let places = part.changes.iter().enumerate();
            let places = places.flat_map(|(at, (number, _))| {
                let places = others.get(*number).cloned().unwrap_or_default().into_iter();
                places.map(move |mut place| {
                    place.at.change = u32::try_from(at).unwrap_or(u32::MAX);
                    place
                })
            });
            let places: Vec<_> = places.collect();
            if places.is_empty() {
                continue;
            }
            // Whoever may not change it does not hear what it is.
            let judged = self.judge(part, seen_of(&part.plugin), Manner::Saves);
            let text = Message::new("undo.conflict");
            let other = Refusal::new(Reason::Conflict, text).at_places(places);
            refusals.insert(index, judged.err().unwrap_or(other));
        }
        if !refusals.is_empty() {
            return Ok(self.nothing_done(&parts, &refusals));
        }
        let job = Job {
            id,
            cause: Cause::Undo(numbers),
        };
        let answer = self.save_all(job, &parts)?;
        let is_done = |plugin: &str| {
            list(&answer, "plugins").iter().any(|one| {
                text(one, "plugin") == Some(plugin)
                    && matches!(text(one, "result"), Some("saved" | "in-force"))
            })
        };
        let done: Vec<_> = all
            .iter()
            .filter(|(_, plugin, _)| is_done(plugin))
            .map(|(number, ..)| *number)
            .collect();
        if let Err(error) = self.shared.disk.undos.close(&done) {
            let line = format!("undo.jsonl cannot be written: {error}");
            self.shared.server.warn(&line);
        }
        Ok(answer)
    }
}
