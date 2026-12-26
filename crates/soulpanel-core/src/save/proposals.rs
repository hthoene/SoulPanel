//! Changes that wait for somebody else (specification 14.1).

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::time::Instant;

use serde_json::{Map, Value};
use soulkit::command::Sender;
use soulkit::message::{Message, Tone};
use soulkit_api::panel::{Block, Change, Mark, Set, Stamped};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;
use soulkit_api::{Reason, Value as _, Version};

use super::judge::{Manner, Seen};
use super::{CHECKING, Cause, Job, Part, joined, number_of};
use crate::Shared;
use crate::data::{
    Answer, Place, count, exact, field, fields, from_json, hidden, list, plain, short, text,
};
use crate::desk::{Desk, Owner};
use crate::disk::{Item, NotKept, Proposal};
use crate::pages::{MOST_NAMES, of_place};
use crate::record;
use crate::refusal::Refusal;
use crate::rights::{For, Grant, Verb};

/// Those of one person and their guests at the same time.
const MOST_OWN: usize = 20;
/// Letters of a reason.
const MOST_WHY: usize = 500;

/// A proposal, for lists.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Head {
    /// Its number.
    pub number: u64,
    /// Who has proposed it.
    pub person: String,
    /// Who has invited them.
    pub by: Option<String>,
    /// Since when, in seconds since 1970.
    pub at: u64,
    /// Until when it is kept.
    pub until: u64,
    /// Why, in their words.
    pub why: String,
    /// Whether whoever asks has proposed it.
    pub is_own: bool,
    /// How many changes of it wait for a decision, as far as they may be seen.
    pub count: usize,
    /// Where these are: the plugin, page and object, and their name for people.
    pub places: Vec<(String, String, Option<String>, String)>,
}

/// The verb of a part of a change, the path, the value and the version that was seen.
type Split<'a> = (
    &'static str,
    Option<&'a String>,
    Option<Data>,
    Option<String>,
);

/// The parts of a change a proposal decides about one by one.
fn split(change: &Change) -> Vec<Split<'_>> {
    let version = |version: &Version| Some(version.to_string());
    let list = |all: &Vec<Data>| Some(Data::List(all.clone()));
    let mut all = Vec::new();
    for (path, set) in change.set.iter().flatten() {
        let Set {
            value,
            version: seen,
            ..
        } = set;
        all.push(("set", Some(path), Some(value.clone()), version(seen)));
    }
    for (path, seen) in change.unset.iter().flatten() {
        all.push(("unset", Some(path), None, version(seen)));
    }
    for (verb, lists) in [("add", &change.add), ("take", &change.take)] {
        for (path, values) in lists.iter().flatten() {
            all.push((verb, Some(path), list(values), None));
        }
    }
    if let Some(make) = &change.make {
        all.push(("make", None, Some(Data::Fields(make.clone())), None));
    }
    if let Some(seen) = &change.remove {
        all.push(("remove", None, None, version(seen)));
    }
    all
}

/// The same again as a change. `version`: of what whoever decides has seen, or else of what was there
/// then.
fn change_of(item: &Item, version: Option<&str>) -> Option<Change> {
    let change = Change::on(&*item.page, item.object.as_deref());
    let seen = version.or(item.version.as_deref()).unwrap_or("none");
    let seen: Version = seen.parse().ok()?;
    let value = item.value.as_ref().map(from_json);
    let lists = |path: &String, value: Option<Data>| match value {
        Some(Data::List(all)) => Some(BTreeMap::from([(path.clone(), all)])),
        _ => None,
    };
    Some(match (&*item.verb, &item.path) {
        ("set", Some(path)) => change.set(path, value?, seen),
        ("unset", Some(path)) => change.unset(path, seen),
        ("add", Some(path)) => {
            let mut change = change;
            change.add = Some(lists(path, value)?);
            change
        }
        ("take", Some(path)) => {
            let mut change = change;
            change.take = Some(lists(path, value)?);
            change
        }
        ("make", None) => match value? {
            Data::Fields(all) => change.make(all),
            _ => return None,
        },
        ("remove", None) => change.remove(seen),
        _ => return None,
    })
}

fn place_of(item: &Item) -> Place {
    Place {
        plugin: item.plugin.clone(),
        page: item.page.clone(),
        object: item.object.clone(),
    }
}

/// How what was proposed stands to what is there now.
fn state(
    item: &Item,
    change: &Change,
    now: Option<&Stamped>,
    whole: Option<&Answer<Option<Version>>>,
) -> &'static str {
    let is_there = matches!(whole, Some(Ok(_)));
    match &*item.verb {
        // Of something new nothing was read.
        "make" => "same",
        "remove" if !is_there => "done",
        _ if !is_there => "gone",
        "remove" => {
            let version = whole.and_then(|whole| whole.as_ref().ok()?.as_ref());
            if version.map(Version::as_str) == item.version.as_deref() {
                "same"
            } else {
                "changed"
            }
        }
        "set" | "unset" => {
            let value = now.and_then(|now| now.value.as_ref());
            let wanted = change
                .set
                .iter()
                .flatten()
                .next()
                .map(|(_, set)| &set.value);
            let version = now.map_or("none", |now| now.version.as_str());
            if value == wanted {
                "done"
            } else if Some(version) == item.version.as_deref() {
                "same"
            } else {
                "changed"
            }
        }
        verb => {
            let Some(Data::List(now)) = now.and_then(|now| now.value.as_ref()) else {
                return "same";
            };
            let lists = change.add.iter().chain(&change.take).flatten();
            let is_so = lists
                .flat_map(|(_, all)| all)
                .all(|one| now.contains(one) == (verb == "add"));
            if is_so { "done" } else { "same" }
        }
    }
}

impl Shared {
    /// Those that wait. What is too old goes, and the log says so.
    pub fn proposals(&self) -> Vec<Proposal> {
        let warn = |error: std::io::Error| {
            self.server
                .warn(&format!("the proposals cannot be read: {error}"));
        };
        let store = &self.disk.proposals;
        let mut all = match store.all() {
            Ok(all) => all,
            Err(error) => {
                warn(error);
                return Vec::new();
            }
        };
        for name in store.unread().unwrap_or_default() {
            self.server.warn(&format!(
                "proposals/{name} cannot be read and is left as it is"
            ));
        }
        let now = crate::now();
        let (old, new) = all
            .drain(..)
            .partition(|one: &Proposal| self.ends(one) <= now);
        let old: Vec<Proposal> = old;
        for one in &old {
            let every: Vec<_> = (0..one.items.len()).collect();
            if let Err(error) = store.decide(one.number, &every) {
                warn(error);
                continue;
            }
            let owner = proposer(one);
            for mut line in lines(self, &record::line("expired", &owner), one, &every) {
                let title = line["text"].as_str().unwrap_or_default().to_owned();
                let says = Message::new("done.expired").arg(title).arg(one.number);
                self.say(&mut line, "text", &says);
                self.note_if_possible(line);
            }
        }
        new
    }

    fn ends(&self, one: &Proposal) -> u64 {
        let days = self.settings.get().proposals.keep_days;
        one.at.saturating_add(u64::from(days) * 24 * 3600)
    }

    /// Tells a player who has just come what waits for them. Asks no plugin.
    pub fn tell_what_waits(self: &std::sync::Arc<Self>, player: u128, name: String) {
        if self.proposals().is_empty() {
            return;
        }
        let owner = Owner {
            who: Sender::Player(player),
            name,
            guest: None,
        };
        let heads = Desk::aside(self, owner).heads();
        let count = heads.iter().filter(|head| !head.is_own).count();
        if count > 0 {
            let line = Message::new("proposals.wait").arg(Message::count(count));
            self.server.tell(Sender::Player(player), vec![line]);
        }
    }
}

/// Whoever has proposed it, for the log.
fn proposer(one: &Proposal) -> Owner {
    let guest = one.by.as_ref().map(|_| crate::Guest {
        name: one.person.clone(),
        role: String::new(),
    });
    Owner {
        who: one.sender(),
        name: one.by.as_ref().unwrap_or(&one.person).clone(),
        guest,
    }
}

/// What a part of a proposal is called: the title of its value, or what becomes of the object.
fn title_of(item: &Item) -> Message {
    match &*item.verb {
        "make" => Message::new("saves.new"),
        "remove" => Message::new("saves.removed"),
        _ => Message::text(item.title.clone()),
    }
}

/// A line for each plugin of these parts of a proposal; its text is the name of the plugin so far.
fn lines(shared: &Shared, line: &Value, one: &Proposal, items: &[usize]) -> Vec<Value> {
    let items = items.iter().filter_map(|index| one.items.get(*index));
    let mut plugins = Vec::<(String, Vec<&Item>)>::new();
    for item in items {
        match plugins
            .iter_mut()
            .find(|(plugin, _)| *plugin == item.plugin)
        {
            Some((_, all)) => all.push(item),
            None => plugins.push((item.plugin.clone(), vec![item])),
        }
    }
    let of_plugin = |(plugin, items): (String, Vec<&Item>)| {
        let mut line = line.clone();
        let place = |item: &&Item| {
            let paths: Vec<_> = item.path.iter().cloned().collect();
            let paths = match (&item.value, &*item.verb) {
                (Some(Value::Object(all)), "make") => all.keys().cloned().collect(),
                _ => paths,
            };
            let mut place = serde_json::json!({ "page": item.page, "paths": paths });
            if let Some(object) = &item.object {
                place["object"] = object.clone().into();
            }
            if item.is_private {
                place["private"] = place["paths"].clone();
            }
            place
        };
        line["places"] = items.iter().map(place).collect();
        let titles = Message::listed(items.iter().map(|item| title_of(item)));
        shared.say(&mut line, "detail", &titles);
        let first = items.first().map(|item| &*item.place).unwrap_or_default();
        line["text"] = first.split(" · ").next().unwrap_or(&plugin).into();
        line["plugin"] = plugin.into();
        line["proposal"] = one.number.into();
        line
    };
    plugins.into_iter().map(of_plugin).collect()
}

impl Desk {
    /// Keeps changes for somebody else to decide about.
    pub(super) fn propose(&self, job: Job<'_>, parts: &[Part], why: &str) -> Answer {
        self.work(job.id, "checking", None);
        let until = Instant::now() + CHECKING;
        let seen = self.look(parts, until);
        let mut refusals = BTreeMap::new();
        for (at, (part, seen)) in parts.iter().zip(&seen).enumerate() {
            match self.judge(part, seen, Manner::Proposes) {
                Err(refused) if refused.is(&Reason::Offline) => return Err(refused),
                Err(refused) => {
                    refusals.insert(at, refused);
                }
                Ok(_) => {}
            }
        }
        if refusals.is_empty() {
            for (at, checked) in self.check(parts, &seen, until).into_iter().enumerate() {
                refusals.extend(checked.err().map(|refused| (at, refused)));
            }
        }
        if !refusals.is_empty() {
            self.keep_refusals(job, parts, &seen, &refusals);
            return Ok(self.nothing_done(parts, &refusals));
        }
        self.leave_for(job, parts, &seen, why)
    }

    /// Whether a change nobody agrees to now can become a proposal.
    pub(super) fn can_leave(&self, job: Job<'_>) -> bool {
        matches!(job.cause, Cause::Typed) && self.state().can_propose
    }

    /// Makes a proposal of a change whose question nobody could be asked.
    pub(super) fn leave_to_others(&self, job: Job<'_>, parts: &[Part], seen: &[Seen]) -> Answer {
        for (part, seen) in parts.iter().zip(seen) {
            self.judge(part, seen, Manner::Proposes)?;
        }
        self.leave_for(job, parts, seen, "")
    }

    fn leave_for(&self, job: Job<'_>, parts: &[Part], seen: &[Seen], why: &str) -> Answer {
        let settings = self.shared.settings.get().proposals.clone();
        let all = self.shared.proposals();
        // Of guests, too: else whoever may invite some could fill all places.
        let own = all.iter().filter(|one| one.who == self.owner.player());
        let most = usize::try_from(settings.most).unwrap_or(usize::MAX);
        let many = match self.owner.inviter() {
            _ if all.len() >= most => Some(Message::new("propose.many")),
            _ if own.count() < MOST_OWN => None,
            Some(inviter) => Some(Message::new("propose.many-inviter").arg(plain(inviter))),
            None => Some(Message::new("propose.many-own")),
        };
        if let Some(text) = many {
            return Err(Refusal::new(Reason::Limit, text));
        }
        let mut proposal = Proposal {
            number: 0,
            id: job.id.to_owned(),
            at: crate::now(),
            who: self.owner.player(),
            person: self.owner.shown().to_owned(),
            by: self.owner.inviter().map(str::to_owned),
            why: short(plain(why).trim(), MOST_WHY),
            items: items(parts, seen)?,
        };
        let kept = self.shared.disk.proposals.add(proposal.clone());
        proposal.number = kept.map_err(|why| match why {
            NotKept::Large => {
                let text = Message::new("propose.large");
                Refusal::new(Reason::Limit, text)
            }
            NotKept::File(error) => {
                let line = format!("a proposal cannot be written: {error}");
                self.shared.server.warn(&line);
                let text = Message::new("propose.not-written");
                Refusal::new(Reason::NotSaved, text)
            }
        })?;
        let every: Vec<_> = (0..proposal.items.len()).collect();
        for mut line in lines(&self.shared, &self.line("proposed"), &proposal, &every) {
            let title = line["text"].as_str().unwrap_or_default().to_owned();
            let says = Message::new("done.proposed").arg(title);
            let says = says.arg(proposal.number);
            self.shared.say(&mut line, "text", &says);
            line["why"] = proposal.why.clone().into();
            self.shared.note_if_possible(line);
        }
        self.tell_others(&proposal, parts, seen);
        self.shared.sessions.tell("proposals");
        Ok(data!({ "proposal": field(proposal.number) }))
    }

    /// Tells those in the game who could do it themselves.
    fn tell_others(&self, proposal: &Proposal, parts: &[Part], seen: &[Seen]) {
        for (player, name) in self.shared.server.players() {
            if proposal.who == Some(player) && proposal.by.is_none() {
                continue;
            }
            let owner = Owner {
                who: Sender::Player(player),
                name,
                guest: None,
            };
            let desk = Self::aside(&self.shared, owner);
            let may = |(part, seen): (&Part, &Seen)| {
                desk.may_approve(part) && desk.judge(part, seen, Manner::Saves).is_ok()
            };
            if parts.iter().zip(seen).any(may) {
                let line = Message::new("proposals.new")
                    .arg(self.owner.full_name())
                    .arg(proposal.number);
                self.shared.server.tell(Sender::Player(player), vec![line]);
            }
        }
    }

    /// The answer for a proposal whose number has not reached its browser.
    pub(super) fn proposed(&self, id: &str) -> Option<Data> {
        let all = self.shared.proposals().into_iter();
        let mut own = all.filter(|one| one.id == id && one.is_of(&self.owner));
        own.next()
            .map(|one| data!({ "proposal": field(one.number) }))
    }

    /// Whether this person may see a part of a proposal of somebody, and decide about it if it is not
    /// their own.
    fn may_decide(&self, item: &Item, is_for: For) -> Answer<bool> {
        let place = place_of(item);
        let path = item.path.as_deref();
        let is_private = item.is_private && path.is_some();
        // Without a right for others nobody learns that there is one.
        Ok(self.is_offered(&item.plugin)
            && self
                .grants(Verb::Approve, &place, path, is_for)
                .or_else(gone)?
                == Grant::Yes
            && self.sees_part(&place, None, false)
            && (path.is_none() || self.sees_part(&place, path, is_private)))
    }

    /// The parts that wait, as far as this person may see them.
    fn visible<'a>(&self, one: &'a Proposal) -> Vec<(usize, &'a Item)> {
        let is_own = one.is_of(&self.owner);
        let is_there = |(_, item): &(usize, &Item)| {
            is_own || self.may_decide(item, For::Showing).unwrap_or(false)
        };
        one.open().filter(is_there).collect()
    }

    /// The proposals this person has made, and those they may decide about.
    pub fn heads(&self) -> Vec<Head> {
        let head = |one: Proposal| {
            let visible = self.visible(&one);
            let mut places = Vec::new();
            for (_, item) in &visible {
                let place = place_of(item);
                let place = (place.plugin, place.page, place.object, item.place.clone());
                if !places.contains(&place) {
                    places.push(place);
                }
            }
            (!visible.is_empty()).then(|| Head {
                number: one.number,
                person: one.person.clone(),
                by: one.by.clone(),
                at: one.at,
                until: self.shared.ends(&one),
                why: one.why.clone(),
                is_own: one.is_of(&self.owner),
                count: visible.len(),
                places,
            })
        };
        self.shared
            .proposals()
            .into_iter()
            .filter_map(head)
            .collect()
    }

    pub(crate) fn proposals(&self) -> Answer {
        let all = self.heads();
        // A refusal says more than an empty list.
        self.is_open()?;
        let all: Vec<_> = all.iter().map(|head| fields(written(head))).collect();
        Ok(data!({ "proposals": all }))
    }

    /// One of them, with what is there now.
    pub(crate) fn proposal(&self, question: &Data, until: Instant) -> Answer {
        let one = self.known_proposal(question)?;
        let head = self
            .heads()
            .into_iter()
            .find(|head| head.number == one.number);
        let head = head.ok_or_else(hidden)?;
        let visible = self.visible(&one);
        let changes = visible.iter().filter_map(|(index, item)| {
            Some((*index, (item.plugin.clone(), change_of(item, None)?)))
        });
        let (indexes, changes): (Vec<_>, Vec<_>) = changes.unzip();
        let parts = joined(changes);
        let seen = self.look(&parts, until);
        let mut all = BTreeMap::new();
        for (part, seen) in parts.iter().zip(&seen) {
            for (at, change) in &part.changes {
                let index = indexes[*at];
                if let Some(item) = one.items.get(index) {
                    let shown = self.shown_item(&one, index, item, part, change, seen);
                    all.insert(index, shown);
                }
            }
        }
        let mut answer = written(&head);
        answer.push(("changes", Data::List(all.into_values().flatten().collect())));
        Ok(fields(answer))
    }

    fn known_proposal(&self, question: &Data) -> Answer<Proposal> {
        let number = count(question, "proposal").and_then(|number| u64::try_from(number).ok());
        let mut all = self.shared.proposals().into_iter();
        let one = all.find(|one| Some(one.number) == number);
        one.filter(|one| !self.visible(one).is_empty())
            .ok_or_else(hidden)
    }

    /// One part of a proposal as a browser gets it. `None`: they may not see it.
    fn shown_item(
        &self,
        one: &Proposal,
        index: usize,
        item: &Item,
        part: &Part,
        change: &Change,
        seen: &Seen,
    ) -> Option<Data> {
        let is_own = one.is_of(&self.owner);
        let place = part.place(change);
        let values = seen.places.get(&place);
        let now = values.and_then(|values| values.as_ref().ok());
        let now = now.and_then(|now| now.values.get(item.path.as_ref()?));
        let whole = values.map(|values| match values {
            Ok(values) => Ok(values.version.clone()),
            Err(refused) => Err(refused.clone()),
        });
        let info = seen.known().and_then(|known| known.page(&item.page));
        let of = info.map(|info| of_place(info, item.object.as_deref()));
        let view = of.map(|of| seen.view(self, &item.page, of, For::Showing));
        let view = view.and_then(Result::ok);
        let mut all = vec![
            ("index", number_of(index)),
            ("plugin", item.plugin.clone().into()),
            ("page", item.page.clone().into()),
            ("where", item.place.clone().into()),
            ("title", item.title.clone().into()),
            ("verb", item.verb.clone().into()),
        ];
        all.extend(item.object.clone().map(|object| ("object", object.into())));
        all.extend(item.path.clone().map(|path| ("path", path.into())));
        let field = view
            .as_ref()
            .and_then(|view| view.fields.get(item.path.as_ref()?));
        // The page may be another one by now; only whoever has proposed it learns so.
        let is_seen = view.is_some() && (item.path.is_none() || field.is_some());
        if !is_seen && !is_own {
            return None;
        }
        let mark = match (field, &view) {
            (Some(field), _) => field.mark.clone(),
            (None, Some(view)) if !view.has_power => Mark::Normal,
            _ => Mark::Power,
        };
        all.push(("mark", mark.into_data()));
        let mut lacks = None;
        let mut most_names = MOST_NAMES;
        match (&item.value, &*item.verb) {
            (Some(Value::Object(made)), "make") => {
                let mut titles = BTreeMap::new();
                let mut kept = Map::new();
                for (path, value) in made {
                    let field = view.as_ref().and_then(|view| view.fields.get(path));
                    if field.is_none() && !is_own {
                        lacks = Some(Message::new("propose.unseen"));
                        continue;
                    }
                    let title = field.and_then(crate::pages::Field::title);
                    titles.insert(
                        path.clone(),
                        title.unwrap_or_else(|| path.clone()).into_data(),
                    );
                    kept.insert(path.clone(), value.clone());
                }
                let names = kept.iter().filter_map(|(path, value)| {
                    let shape = view.as_ref()?.fields.get(path)?.block.as_ref()?.shape();
                    self.names_in(shape, [&from_json(value)].into_iter(), &mut most_names)
                });
                let names = names.filter_map(|names| match names {
                    Data::Fields(names) => Some(names),
                    _ => None,
                });
                let names: BTreeMap<_, _> = names.flatten().collect();
                if !names.is_empty() {
                    all.push(("names", Data::Fields(names)));
                }
                all.push(("value", from_json(&Value::Object(kept))));
                all.push(("titles", Data::Fields(titles)));
            }
            (Some(value), _) => all.push(("value", from_json(value))),
            (None, _) => {}
        }
        all.extend(item.was.as_ref().map(|was| ("was", from_json(was))));
        if is_seen {
            let block = field.and_then(|field| field.block.as_ref());
            let shape = block.and_then(Block::shape);
            let kept = [&item.value, &item.was].into_iter().flatten();
            let kept: Vec<_> = kept.map(from_json).collect();
            let present = now.and_then(|now| now.value.as_ref());
            let people = kept.iter().chain(present);
            let names = self.names_in(shape.clone(), people, &mut most_names);
            all.extend(names.map(|names| ("names", names)));
            all.extend(shape.map(|shape| ("shape", shape.into_data())));
            all.extend(now.and_then(|now| Some(("now", now.value.clone()?))));
            let version = if item.verb == "remove" {
                whole
                    .as_ref()
                    .and_then(|whole| whole.as_ref().ok()?.clone())
            } else {
                now.map(|now| now.version.clone())
            };
            all.extend(version.map(|version| ("version", version.into_data())));
        }
        let state = if is_seen {
            state(item, change, now, whole.as_ref())
        } else {
            "gone"
        };
        all.push(("state", state.into()));
        let may = lacks.map_or_else(|| self.lacks_to_agree(one, item, part, change, seen), Err);
        match may {
            Ok(()) => all.push(("can", true.into())),
            Err(why) => all.push(("missing", self.words(&why).into())),
        }
        Some(fields(all))
    }

    /// Why this person cannot agree to a part of a proposal.
    fn lacks_to_agree(
        &self,
        one: &Proposal,
        item: &Item,
        part: &Part,
        change: &Change,
        seen: &Seen,
    ) -> Result<(), Message> {
        self.may_agree(one)?;
        if !self
            .may_decide(item, For::Changing)
            .map_err(|no| no.text().clone())?
        {
            return Err(hidden().text().clone());
        }
        let only = Part {
            plugin: part.plugin.clone(),
            changes: vec![(0, change.clone())],
        };
        let judged = self.judge(&only, seen, Manner::Saves);
        judged.map(drop).map_err(|no| no.text().clone())
    }

    fn may_agree(&self, one: &Proposal) -> Result<(), Message> {
        if one.is_of(&self.owner) && !self.shared.settings.get().proposals.own {
            return Err(Message::new("propose.own"));
        }
        Ok(())
    }

    /// Agrees to parts of a proposal, which are changed now, and refuses others.
    pub(super) fn decide(&self, id: &str, question: &Data) -> Answer {
        let one = self.known_proposal(question)?;
        let is_own = one.is_of(&self.owner);
        let mut yes = BTreeMap::new();
        for part in list(question, "yes") {
            let index = count(part, "index").ok_or_else(hidden)?;
            yes.insert(index, text(part, "version").map(str::to_owned));
        }
        let no = list(question, "no").iter().map(|index| match index {
            Data::Int(index) => usize::try_from(*index).map_err(|_| hidden()),
            _ => Err(hidden()),
        });
        let no = no.collect::<Answer<BTreeSet<_>>>()?;
        if yes.is_empty() && no.is_empty() || no.iter().any(|index| yes.contains_key(index)) {
            let text = Message::new("propose.each");
            return Err(Refusal::new(Reason::NotUnderstood, text));
        }
        if !yes.is_empty() {
            let text = self.may_agree(&one);
            text.map_err(|text| Refusal::new(Reason::NotAllowed, text))?;
        }
        for index in yes.keys().chain(&no) {
            let item = one.items.get(*index).filter(|item| !item.is_over);
            let item = item.ok_or_else(|| {
                let text = Message::new("propose.decided");
                Refusal::new(Reason::Conflict, text)
            })?;
            let is_withdrawn = is_own && no.contains(index);
            if !is_withdrawn && !self.may_decide(item, For::Changing)? {
                return Err(hidden());
            }
        }
        let mut answer = data!({ "plugins": Vec::<Data>::new() });
        let mut over: Vec<usize> = Vec::new();
        if !yes.is_empty() {
            let changes = yes.iter().filter_map(|(index, version)| {
                let item = one.items.get(*index)?;
                Some((item.plugin.clone(), change_of(item, version.as_deref())?))
            });
            let job = Job {
                id,
                cause: Cause::Proposal(&one),
            };
            answer = self.save_all(job, &joined(changes.collect()))?;
            let is_done = |index: &usize| {
                let plugin = one.items.get(*index).map(|item| &*item.plugin);
                list(&answer, "plugins").iter().any(|part| {
                    text(part, "plugin") == plugin
                        && matches!(text(part, "result"), Some("saved" | "in-force"))
                })
            };
            over.extend(yes.keys().filter(|index| is_done(index)));
        }
        let agreed = over.clone();
        over.extend(&no);
        if let Err(error) = self.shared.disk.proposals.decide(one.number, &over) {
            let line = format!("a proposal cannot be written: {error}");
            self.shared.server.warn(&line);
        }
        let why = text(question, "why").unwrap_or_default();
        let why = short(plain(why).trim(), MOST_WHY);
        self.tell_decision(
            &one,
            &agreed,
            &no.into_iter().collect::<Vec<_>>(),
            &why,
            is_own,
        );
        self.shared.sessions.tell("proposals");
        Ok(answer)
    }

    /// Writes a no into the log, and says in the game what has become of it. A yes is in the log as
    /// the change it was.
    fn tell_decision(&self, one: &Proposal, yes: &[usize], no: &[usize], why: &str, is_own: bool) {
        let (word, says) = if is_own {
            ("withdrawn", "done.withdrawn")
        } else {
            ("refused", "done.declined")
        };
        for mut line in lines(&self.shared, &self.line("decided"), one, no) {
            let title = line["text"].as_str().unwrap_or_default().to_owned();
            let says = Message::new(says).arg(title).arg(one.number);
            self.shared.say(&mut line, "text", &says);
            line["for"] = one.person.clone().into();
            line["result"] = word.into();
            if !why.is_empty() {
                line["why"] = why.into();
            }
            self.shared.note_if_possible(line);
        }
        if is_own {
            return;
        }
        let titles = |indexes: &[usize]| {
            let titles = indexes.iter().filter_map(|index| one.items.get(*index));
            let titles: BTreeMap<_, _> = titles
                .map(|item| ((&item.place, &item.title), title_of(item)))
                .collect();
            let titles = titles
                .into_iter()
                .map(|((place, _), title)| Message::join([format!("{place} · ").into(), title]));
            Message::listed(titles).tone(Tone::Value)
        };
        let mut told = Vec::new();
        for (key, indexes) in [("proposals.yes", yes), ("proposals.no", no)] {
            if !indexes.is_empty() {
                let line = Message::new(key)
                    .arg(self.owner.full_name())
                    .arg(one.number);
                told.push(line.arg(titles(indexes)));
            }
        }
        if !why.is_empty() && !told.is_empty() {
            told.push(Message::new("proposals.why").arg(why));
        }
        if !told.is_empty() {
            self.shared.server.tell(one.sender(), told);
        }
    }
}

/// The parts of these changes as they are kept.
fn items(parts: &[Part], seen: &[Seen]) -> Answer<Vec<Item>> {
    let mut items = Vec::new();
    for (part, seen) in parts.iter().zip(seen) {
        for (_, change) in &part.changes {
            let blocks = seen.blocks(&change.page);
            let place = part.place(change);
            let now = seen.places.get(&place).and_then(|now| now.as_ref().ok());
            let info = seen.known().and_then(|known| known.page(&change.page));
            let mut name = plain(seen.title().unwrap_or(&part.plugin));
            let _ = write!(
                name,
                " · {}",
                plain(info.map_or(&change.page, |info| &info.title))
            );
            if let Some(object) = &change.object {
                let _ = write!(name, " · {}", plain(object));
            }
            for (verb, path, value, version) in split(change) {
                let block = path.and_then(|path| blocks.get(path));
                let was = path.and_then(|path| now?.values.get(path)?.value.as_ref());
                let title = block.and_then(|block| block.get::<String>("title"));
                let title = title.or_else(|| path.cloned());
                let is_private = |block: &Block| block.power() == Mark::Private;
                let made = change.make.iter().flatten();
                let has_private = made
                    .map(|(path, _)| blocks.get(path))
                    .any(|block| block.is_none_or(is_private));
                let value = value
                    .map(|value| {
                        let text = Message::new("propose.not-kept");
                        exact(&value).ok_or_else(|| Refusal::new(Reason::Invalid, text))
                    })
                    .transpose()?;
                items.push(Item {
                    plugin: part.plugin.clone(),
                    page: change.page.clone(),
                    object: change.object.clone(),
                    verb: verb.to_owned(),
                    path: path.cloned(),
                    value,
                    was: was.and_then(exact),
                    version,
                    place: name.clone(),
                    title: plain(&title.unwrap_or_else(|| verb.to_owned())),
                    is_private: has_private || path.is_some() && block.is_none_or(is_private),
                    is_over: false,
                });
            }
        }
    }
    Ok(items)
}

/// A place outside of what a session reaches is none for it.
fn gone(refused: Refusal) -> Answer<Grant> {
    if refused.is(&Reason::NotFound) {
        Ok(Grant::No)
    } else {
        Err(refused)
    }
}

fn written(head: &Head) -> Vec<(&'static str, Data)> {
    let place = |(plugin, page, object, title): &(String, String, Option<String>, String)| {
        let place = Place {
            plugin: plugin.clone(),
            page: page.clone(),
            object: object.clone(),
        };
        place.with([("title", title.clone().into())])
    };
    let mut all = vec![
        ("id", field(head.number)),
        ("person", head.person.clone().into()),
        ("at", field(head.at)),
        ("until", field(head.until)),
        ("count", number_of(head.count)),
        (
            "places",
            Data::List(head.places.iter().map(place).collect()),
        ),
    ];
    all.extend(head.by.clone().map(|by| ("by", by.into())));
    if !head.why.is_empty() {
        all.push(("why", head.why.clone().into()));
    }
    if head.is_own {
        all.push(("own", true.into()));
    }
    all
}
