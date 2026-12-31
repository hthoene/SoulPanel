//! All settings of a plugin as one text, and what such a text would change (specification 12.2).
//! That needs nothing of the plugin: its pages say what there is. What comes back is only compared;
//! it becomes something as an ordinary save, with its rights, versions and questions.

use std::collections::{BTreeMap, BTreeSet};
use std::time::{Duration, Instant};

use serde_json::{Map, Value, json};
use soulkit::message::Message;
use soulkit_api::panel::{Block, Holds, List, Origin, PageInfo, Read, Stamped, Values};
use soulkit_api::sdk::calls::Data;
use soulkit_api::{Reason, Unknown, Value as _, Version};

use crate::data::{
    Answer, Place, exact, field, fields, from_json, hidden, list, no_answer, nothing, plain, text,
};
use crate::desk::Desk;
use crate::pages::{Described, Field, MOST_NAMES, View, sentence};
use crate::refusal::Refusal;
use crate::rights::{For, Grant, Verb};

/// The version of these texts.
const FORMAT: u64 = 1;
/// Bytes of one. It has to fit into a message with all that is said about it.
const MOST_BYTES: usize = 512 << 10;
/// Objects of one page, such as groups with limits of their own.
const MOST_OBJECTS: usize = 200;
/// Questions to a plugin at the same time.
const AT_ONCE: usize = 32;
/// How long a plugin has for all of its settings.
const WORKING: Duration = Duration::from_secs(15);

/// Whether what is on a page is a setting, and nothing players have made.
fn is_setting(info: &PageInfo) -> bool {
    info.kind != Holds::Objects || info.settings
}

/// What of a sheet is not taken, and why.
struct Left<'a> {
    place: &'a Place,
    path: Option<(&'a str, String)>,
    why: Message,
}

impl Left<'_> {
    fn into_data(self, desk: &Desk) -> Data {
        let mut all = vec![("text", desk.words(&self.why).into())];
        if let Some((path, title)) = self.path {
            all.push(("path", plain(path).into()));
            all.push(("title", title.into()));
        }
        let place = Place {
            plugin: self.place.plugin.clone(),
            page: plain(&self.place.page),
            object: self.place.object.as_deref().map(plain),
        };
        place.with(all)
    }
}

impl Desk {
    /// Answers all settings somebody may take out, or compares a text with what is there.
    pub(crate) fn settings(&self, question: &Data) -> Answer {
        let limits = self.files_allowed()?;
        let until = Instant::now() + WORKING;
        let plugin = text(question, "plugin").ok_or_else(hidden)?;
        if !self.is_offered(plugin) {
            return Err(hidden());
        }
        let described = self.known_or_asked(plugin, until)?;
        let Some(sheet) = text(question, "text") else {
            let (text, left) = self.sheet(&described, until)?;
            self.amount(text.len(), &limits)?;
            return Ok(fields([
                ("name", format!("{plugin}-settings.json").into()),
                ("text", text.into()),
                ("left", Data::List(left)),
            ]));
        };
        self.amount(sheet.len(), &limits)?;
        self.compared(&described, sheet, until)
    }

    /// What of all settings of a plugin this person may do: `export`, `import`.
    pub(crate) fn settings_for(
        described: &Described,
        may: impl Fn(Verb, &str) -> bool,
    ) -> Vec<&'static str> {
        let pages = || described.said.pages.iter().filter(|info| is_setting(info));
        let verbs = [Verb::Export, Verb::Import].into_iter();
        let verbs = verbs.filter(|verb| pages().any(|info| may(*verb, &info.id)));
        verbs.map(Verb::word).collect()
    }

    /// A page of settings, if this person may do that with it.
    fn sheet_page(
        &self,
        verb: Verb,
        described: &Described,
        page: &str,
        until: Instant,
    ) -> Answer<View> {
        let place = Place {
            plugin: described.offers.plugin.clone(),
            page: page.to_owned(),
            object: None,
        };
        let info = described.page(page).filter(|info| is_setting(info));
        info.ok_or_else(hidden)?;
        let (_, view) = self.view_for(&place, For::Showing, until)?;
        let grant = self.grants(verb, &place, None, For::Showing)?;
        if grant == Grant::Yes || verb == Verb::Import && grant == Grant::Propose {
            return Ok(view);
        }
        let node = verb.node(&place.plugin, page, None);
        let text = Message::new("sheet.not-allowed").arg(node);
        Err(Refusal::new(Reason::NotAllowed, text))
    }

    fn sheet(&self, described: &Described, until: Instant) -> Answer<(String, Vec<Data>)> {
        let plugin = &described.offers.plugin;
        let mut pages = Map::new();
        let mut left = Vec::new();
        for info in described.said.pages.iter().filter(|info| is_setting(info)) {
            let view = match self.sheet_page(Verb::Export, described, &info.id, until) {
                Ok(view) => view,
                Err(no) if ["not-found", "not-allowed"].contains(&no.word()) => continue,
                Err(no) => return Err(no),
            };
            let place = Place {
                plugin: plugin.clone(),
                page: info.id.clone(),
                object: None,
            };
            let is_table = info.kind == Holds::Objects;
            let places = if is_table {
                let names = self.object_names(&place, until)?;
                let names = names.into_iter().filter(|name| view.reach.has(name));
                let one = |name| Place {
                    object: Some(name),
                    ..place.clone()
                };
                names.map(one).collect()
            } else {
                vec![place]
            };
            let paths = paths_of(&view, is_table);
            let mut objects = Map::new();
            for (place, values) in places.iter().zip(self.values_at(&places, until)) {
                let mut kept = Map::new();
                for (path, field) in open_fields(&view, &paths, place) {
                    let value = kept_value(field, values.as_ref().map_err(Clone::clone)?, path);
                    match value {
                        Ok(value) => kept.extend(value.map(|value| (path.clone(), value))),
                        Err(why) => left.push(
                            Left {
                                place,
                                path: Some((path, title_of(field, path))),
                                why,
                            }
                            .into_data(self),
                        ),
                    }
                }
                if let Some(object) = &place.object {
                    objects.insert(object.clone(), kept.into());
                } else {
                    pages.insert(info.id.clone(), json!({ "values": kept }));
                }
            }
            if is_table {
                pages.insert(info.id.clone(), json!({ "objects": objects }));
            }
        }
        if pages.is_empty() {
            return Err(hidden());
        }
        self.note_if_exported(plugin, pages.keys());
        let sheet = json!({
            "soulpanel": FORMAT, "plugin": plugin, "version": described.offers.version, "pages": pages,
        });
        let text = format!("{sheet:#}\n");
        if text.len() > MOST_BYTES {
            return Err(too_large());
        }
        Ok((text, left))
    }

    fn note_if_exported<'a>(&self, plugin: &str, pages: impl Iterator<Item = &'a String>) {
        let mut line = self.line("exported");
        line["plugin"] = plugin.into();
        line["places"] = pages
            .map(|page| json!({ "page": page, "paths": [] }))
            .collect();
        self.shared.say(
            &mut line,
            "text",
            &Message::new("done.settings").arg(plugin),
        );
        self.shared.note_if_possible(line);
    }

    /// The names of all objects of a page.
    fn object_names(&self, place: &Place, until: Instant) -> Answer<Vec<String>> {
        let mut names = Vec::new();
        let mut wanted = List::new(&place.page);
        wanted.count = Some(100);
        loop {
            let answer = self.read(self.ask_of(place, "list", wanted.clone()), until)?;
            let rows = list(&answer, "rows");
            names.extend(
                rows.iter()
                    .filter_map(|row| text(row, "object").map(str::to_owned)),
            );
            if names.len() > MOST_OBJECTS {
                return Err(too_large());
            }
            match text(&answer, "next") {
                Some(next) if !rows.is_empty() => wanted.after = Some(next.to_owned()),
                _ => return Ok(names),
            }
        }
    }

    /// The values of several places of one plugin.
    fn values_at(&self, places: &[Place], until: Instant) -> Vec<Answer<Values>> {
        let mut all = Vec::new();
        for some in places.chunks(AT_ONCE) {
            let ask = |place: &Place| {
                let read = Read::new(&place.page, place.object.as_deref());
                self.ask_of(place, "read", read)
            };
            let mut answers = self.call(some.iter().map(ask).collect(), until).into_iter();
            all.extend(some.iter().map(|place| {
                let answer = answers.next().unwrap_or_else(|| Err(nothing()));
                let first = self.given(&place.plugin, answer)?;
                let whole = self.rest(place, first, until)?;
                Values::read(&whole, Unknown::Skipped).map_err(|_| no_answer(&place.plugin))
            }));
        }
        all
    }

    /// What a text would change, in the words of a proposal, and what of it is not possible.
    fn compared(&self, described: &Described, sheet: &str, until: Instant) -> Answer {
        let pages = pages_of(&described.offers.plugin, sheet)?;
        // In the order somebody knows them from the site.
        let order = |page: &String| {
            described
                .said
                .pages
                .iter()
                .position(|info| info.id == *page)
        };
        let mut pages: Vec<_> = pages.into_iter().collect();
        pages.sort_by_key(|(page, _)| order(page).unwrap_or(usize::MAX));
        let mut found = Found {
            desk: self,
            changes: Vec::new(),
            left: Vec::new(),
            same: 0,
        };
        for (page, content) in &pages {
            let place = Place {
                plugin: described.offers.plugin.clone(),
                page: page.clone(),
                object: None,
            };
            let view = match self.sheet_page(Verb::Import, described, page, until) {
                Ok(view) => view,
                Err(no) if ["not-found", "not-allowed"].contains(&no.word()) => {
                    found.leave(&place, None, no.text().clone());
                    continue;
                }
                Err(no) => return Err(no),
            };
            let is_table = view.info.kind == Holds::Objects;
            let part = if is_table { "objects" } else { "values" };
            let Some(Value::Object(part)) = content.get(part) else {
                found.leave(&place, None, Message::new("sheet.nothing"));
                continue;
            };
            if is_table && part.len() > MOST_OBJECTS {
                return Err(too_large());
            }
            let all: Vec<(Place, &Value)> = if is_table {
                let one = |(name, values): (&String, _)| {
                    let object = Some(name.clone());
                    (
                        Place {
                            object,
                            ..place.clone()
                        },
                        values,
                    )
                };
                part.iter().map(one).collect()
            } else {
                vec![(place, &content["values"])]
            };
            let places: Vec<_> = all.iter().map(|(place, _)| place.clone()).collect();
            let paths = paths_of(&view, is_table);
            for ((place, wanted), now) in all.iter().zip(self.values_at(&places, until)) {
                let Value::Object(wanted) = wanted else {
                    found.leave(place, None, Message::new("sheet.not-understood"));
                    continue;
                };
                let now = match now {
                    Ok(now) => Some(now),
                    Err(no) if no.is(&Reason::NotFound) && is_table => None,
                    Err(no) => return Err(no),
                };
                if place
                    .object
                    .as_ref()
                    .is_some_and(|name| !view.reach.has(name))
                {
                    found.leave(place, None, hidden().text().clone());
                    continue;
                }
                let where_ = place_name(described, &view, place);
                self.compare(
                    &mut found,
                    (&view, &paths),
                    (place, &where_),
                    wanted,
                    now.as_ref(),
                );
            }
        }
        Ok(fields([
            ("changes", Data::List(found.changes)),
            ("left", Data::List(found.left)),
            ("same", field(found.same)),
        ]))
    }

    fn compare(
        &self,
        found: &mut Found<'_>,
        (view, paths): (&View, &BTreeSet<String>),
        (place, name): (&Place, &str),
        wanted: &Map<String, Value>,
        now: Option<&Values>,
    ) {
        let open: BTreeMap<_, _> = open_fields(view, paths, place).collect();
        let mut made = BTreeMap::new();
        let mut titles = BTreeMap::new();
        for (path, wanted) in wanted {
            let path = former(&open, path);
            let Some((path, one)) = open.get_key_value(path) else {
                let gone = view.description.field("gone");
                let why = gone.and_then(|gone| text(gone, path));
                let why = why.map_or_else(
                    || Message::new("sheet.no-value"),
                    |why| Message::text(plain(why)),
                );
                found.leave(place, Some((path, plain(path))), why);
                continue;
            };
            let title = title_of(one, path);
            let mut leave = |why: Message| found.leave(place, Some((path, title.clone())), why);
            let Some(block) = &one.block else { continue };
            if one.is_secret() {
                leave(Message::new("sheet.secret"));
                continue;
            }
            let there = now.and_then(|now| now.values.get(*path));
            let own = there.and_then(own_value);
            let value = (!wanted.is_null()).then(|| from_json(wanted));
            if own.map_or(value.is_none(), |own| {
                value.as_ref().is_some_and(|new| is_same(own, new))
            }) {
                found.same += 1;
                continue;
            }
            if let Some(closed) = &one.closed {
                leave(closed.text());
                continue;
            }
            if let Some(why) = value.as_ref().and_then(|value| block.check(value).err()) {
                leave(sentence(why.message()));
                continue;
            }
            if now.is_none() {
                titles.insert((*path).clone(), title.into());
                made.extend(value.map(|value| ((*path).clone(), value)));
                continue;
            }
            let mut all = vec![
                ("path", (*path).clone().into()),
                ("title", title.into()),
                ("where", name.into()),
                ("verb", if value.is_some() { "set" } else { "unset" }.into()),
                ("mark", one.mark.clone().into_data()),
                (
                    "version",
                    there
                        .map_or_else(Version::none, |there| there.version.clone())
                        .into_data(),
                ),
            ];
            let values = [&value, &there.and_then(|there| there.value.clone())];
            let mut most = MOST_NAMES;
            let names = self.names_in(block.shape(), values.into_iter().flatten(), &mut most);
            all.extend(names.map(|names| ("names", names)));
            all.extend(block.shape().map(|shape| ("shape", shape.into_data())));
            all.extend(one.proposes.then_some(("proposes", true.into())));
            all.extend(there.and_then(|there| Some(("now", there.value.clone()?))));
            all.extend(value.map(|value| ("value", value)));
            found.change(place, all);
        }
        if now.is_some() || place.object.is_none() {
            return;
        }
        if !view.may("make") && !view.may("propose-make") {
            let why = Message::new("sheet.not-made");
            return found.leave(place, None, why);
        }
        let mark = if view.has_power { "power" } else { "normal" };
        let mut all = vec![
            ("where", name.into()),
            ("title", "make".into()),
            ("verb", "make".into()),
            ("mark", mark.into()),
            ("value", Data::Fields(made)),
            ("titles", Data::Fields(titles)),
        ];
        all.extend((!view.may("make")).then_some(("proposes", true.into())));
        found.change(place, all);
    }
}

/// What came of comparing.
struct Found<'a> {
    desk: &'a Desk,
    changes: Vec<Data>,
    left: Vec<Data>,
    same: u64,
}

impl Found<'_> {
    fn leave(&mut self, place: &Place, path: Option<(&str, String)>, why: Message) {
        let left = Left { place, path, why };
        self.left.push(left.into_data(self.desk));
    }

    fn change(&mut self, place: &Place, mut all: Vec<(&'static str, Data)>) {
        all.push(("index", field(self.changes.len() as u64)));
        self.changes.push(place.with(all));
    }
}

fn too_large() -> Refusal {
    let text = Message::new("sheet.large").arg(MOST_BYTES >> 10);
    let text = text.arg(MOST_OBJECTS);
    Refusal::new(Reason::Limit, text)
}

/// The pages of a text, if it is one of these for this plugin.
fn pages_of(plugin: &str, sheet: &str) -> Answer<Map<String, Value>> {
    let no = |text: Message| Err(Refusal::new(Reason::Invalid, text));
    if sheet.len() > MOST_BYTES {
        return Err(too_large());
    }
    let read = serde_json::from_str::<Value>(sheet.trim_start_matches('\u{feff}'));
    let mut sheet = match read {
        Ok(sheet) => sheet,
        Err(why) => return no(Message::new("sheet.unread").arg(why.to_string())),
    };
    match sheet["soulpanel"].as_u64() {
        Some(FORMAT) => {}
        Some(later) if later > FORMAT => {
            return no(Message::new("sheet.newer"));
        }
        _ => return no(Message::new("sheet.no-sheet")),
    }
    let of = sheet["plugin"].as_str().unwrap_or_default();
    if of != plugin {
        return no(Message::new("sheet.other-plugin")
            .arg(plain(of))
            .arg(plugin));
    }
    match sheet["pages"].take() {
        Value::Object(pages) => Ok(pages),
        _ => no(Message::new("sheet.no-pages")),
    }
}

fn title_of(field: &Field, path: &str) -> String {
    plain(&field.title().unwrap_or_else(|| path.to_owned()))
}

fn place_name(described: &Described, view: &View, place: &Place) -> String {
    let mut name = format!("{} · {}", plain(&described.title), plain(&view.info.title));
    if let Some(object) = &place.object {
        name = format!("{name} · {}", plain(object));
    }
    name
}

/// The values of a page itself, or of its objects.
fn paths_of(view: &View, is_table: bool) -> BTreeSet<String> {
    let of_object = view.said.object.iter().flatten();
    let blocks: Vec<_> = if is_table {
        of_object.collect()
    } else {
        view.said.blocks.iter().collect()
    };
    let values = blocks.into_iter().flat_map(Block::values);
    values
        .filter_map(|block| block.path().map(str::to_owned))
        .collect()
}

/// Those of them this person may see there, and that can be written down.
fn open_fields<'a>(
    view: &'a View,
    paths: &'a BTreeSet<String>,
    place: &'a Place,
) -> impl Iterator<Item = (&'a String, &'a Field)> {
    let all = view.fields.iter().filter(|(path, _)| paths.contains(*path));
    all.filter(|(_, field)| {
        let object = place.object.as_deref();
        let is_seen = object.is_none_or(|object| field.reach.has(object));
        let shape = field.block.as_ref().and_then(Block::shape);
        is_seen && shape.is_some_and(|shape| shape.usable().is_some())
    })
}

/// The path a value has now, if it once had another one.
fn former<'a>(open: &BTreeMap<&'a String, &Field>, path: &'a String) -> &'a String {
    if open.contains_key(path) {
        return path;
    }
    let was = |field: &Field| {
        let was = field.block.as_ref()?.get::<Vec<String>>("was")?;
        was.contains(path).then_some(())
    };
    let mut found = open.iter().filter(|(_, field)| was(field).is_some());
    found.next().map_or(path, |(now, _)| *now)
}

/// What a value is set to there itself, also if that counts only after a restart.
fn own_value(there: &Stamped) -> Option<&Data> {
    if there.from == Some(Origin::Above) {
        return None;
    }
    let value = there.stored.as_ref().or(there.value.as_ref());
    value.filter(|value| **value != Data::Null)
}

/// A value for the text, null for one that is not set and may be missing. The error is why it
/// cannot be in there.
fn kept_value(field: &Field, values: &Values, path: &str) -> Result<Option<Value>, Message> {
    let there = values.values.get(path);
    if field.is_secret() {
        // One that waits for a restart is there as well, or still is.
        let is_set = there.is_some_and(|there| there.set != Some(false) || there.counts.is_some());
        let why = Message::new("sheet.secret-left");
        return if is_set { Err(why) } else { Ok(None) };
    }
    if there.is_some_and(|there| there.long.is_some()) {
        return Err(Message::new("sheet.long"));
    }
    if let Some(value) = there.and_then(own_value) {
        let kept = exact(value).ok_or_else(|| Message::new("sheet.no-text"))?;
        return Ok(Some(kept));
    }
    let is_above = there.is_some_and(|there| there.from == Some(Origin::Above));
    let is_optional = field.block.as_ref().is_some_and(Block::is_optional);
    Ok((is_above || is_optional).then_some(Value::Null))
}

/// Whether two values are the same. Written by hand, 1 and 1.0 are.
fn is_same(one: &Data, other: &Data) -> bool {
    #[allow(
        clippy::cast_precision_loss,
        reason = "it is compared with a decimal number"
    )]
    let is_whole = |whole: i64, decimal: f64| (whole as f64 - decimal).abs() < f64::EPSILON;
    match (one, other) {
        (Data::Int(whole), Data::Float(decimal)) | (Data::Float(decimal), Data::Int(whole)) => {
            is_whole(*whole, *decimal)
        }
        _ => one == other,
    }
}
