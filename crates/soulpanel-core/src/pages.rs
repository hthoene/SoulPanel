//! Pages: which there are, what is on them, and what of that somebody gets to see. What we do not know
//! of a description goes on to the browser as it came; only what somebody may not see is taken out.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use std::time::Instant;

use soulkit::command::Sender;
use soulkit_api::panel::{
    self, Block, Column, Description, Holds, Kind, Limits, List, Mark, Options, PageAsk, PageInfo,
    PageText, Read, Sequence, Sort, Verb as Can, Where,
};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::{self, data};
use soulkit_api::{Reason, Refused, Unknown, Value as _};

use crate::data::{Answer, Place, count, fields, hidden, list, map, nothing, sum, text};
use crate::desk::{Content, Desk, digest_of_values, rows_digest, texts};
use crate::rights::{For, Rights, Verb};
use crate::server::{Ask, Offers};
use crate::settings::{Marks, fits};

/// Rows a table has at first.
const FIRST_ROWS: u32 = 25;
/// Rows of one answer at most.
const MOST_ROWS: u32 = 100;
/// So far a list is gone through that can only be read from its beginning.
const MOST_SKIPPED: u32 = 10_000;
/// Hits of a search.
const MOST_HITS: usize = 50;
/// Descriptions of pages kept at most.
const MOST_PAGES: usize = 64;
/// Names looked up for one answer at most.
const MOST_NAMES: usize = 200;

/// What a plugin has said of itself.
#[derive(Debug)]
pub struct Described {
    pub offers: Offers,
    pub title: String,
    pub said: Description,
    /// The pages as they came, in the same order.
    pages: Vec<Data>,
}

impl Described {
    fn read(offers: &Offers, answer: &Data) -> Result<Self, String> {
        let said =
            Description::read(answer, Unknown::Skipped).map_err(|wrong| wrong.to_string())?;
        panel::verify(&said, &Limits::new()).map_err(|wrong| wrong.to_string())?;
        Ok(Self {
            title: text(answer, "title").unwrap_or(&offers.plugin).to_owned(),
            offers: offers.clone(),
            pages: list(answer, "pages").to_vec(),
            said,
        })
    }

    pub fn page(&self, id: &str) -> Option<&PageInfo> {
        self.said.pages.iter().find(|page| page.id == id)
    }

    pub fn has(&self, function: &str) -> bool {
        self.offers.functions.iter().any(|has| has == function)
    }
}

/// What a person may do with one value.
#[derive(Clone, Debug)]
pub struct Field {
    /// As the plugin describes it. Missing for the column of a table.
    pub block: Option<Block>,
    pub mark: Mark,
    /// Why it cannot be changed, if it cannot.
    pub closed: Option<Closed>,
}

/// Why somebody cannot change a value they see.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Closed {
    /// This right is missing.
    Right(String),
    /// It can only be changed in the file.
    Locked,
    /// Its plugin asks for something this version does not know.
    Newer,
}

impl Closed {
    /// The sentence for a refusal.
    pub fn text(&self) -> String {
        match self {
            Self::Right(node) => format!("You may not change this: {node} is missing."),
            Self::Locked => "This can only be changed in the file.".to_owned(),
            Self::Newer => "This needs a newer SoulPanel on the server.".to_owned(),
        }
    }
}

impl Field {
    /// Whether changing it gives power, so that a yes in the browser is not enough.
    pub fn has_power(&self) -> bool {
        self.mark == Mark::Power || self.block.as_ref().is_some_and(Block::is_secret)
    }

    pub fn is_secret(&self) -> bool {
        // Of what cannot be read nothing is shown.
        self.block.as_ref().is_some_and(Block::is_secret)
    }

    pub fn title(&self) -> Option<String> {
        self.block.as_ref()?.get("title")
    }
}

/// A page as one person gets it.
#[derive(Debug)]
pub struct View {
    pub info: PageInfo,
    /// The page as its plugin describes it.
    pub said: PageText,
    /// What of the description they may see.
    pub description: Data,
    /// The values they may see.
    pub fields: BTreeMap<String, Field>,
    /// The columns they may see, and the names of the tables.
    pub columns: Vec<Column>,
    /// What else of each row somebody needs who moves objects, as far as they may see it.
    order: Vec<String>,
    tables: Vec<String>,
    /// The verbs they may use.
    pub can: Vec<&'static str>,
    /// Whether making and removing objects gives power.
    pub has_power: bool,
}

impl View {
    pub fn may(&self, verb: &str) -> bool {
        self.can.contains(&verb)
    }
}

/// Looks at everything in a description that is about one value, wherever it stands: also in blocks
/// nobody here knows, and in what they name to be drawn instead.
fn each_value(from: &Data, see: &mut impl FnMut(&str, &Data)) {
    match from {
        Data::List(all) => all.iter().for_each(|one| each_value(one, see)),
        Data::Fields(all) => {
            if let Some(path) = path_of(from) {
                see(path, from);
            }
            let inner = all.iter().filter(|(name, _)| !is_plain(name));
            inner.for_each(|(_, one)| each_value(one, see));
        }
        _ => {}
    }
}

/// Parts of a block that are values or say what values may be, and no blocks.
fn is_plain(name: &str) -> bool {
    matches!(name, "shape" | "default" | "none" | "when" | "sort" | "to")
}

fn path_of(from: &Data) -> Option<&str> {
    from.field("shape")?;
    text(from, "path")
}

/// The same without the values that `keep` does not give back.
fn reduced(from: &Data, keep: &impl Fn(&str, &Data) -> Option<Data>) -> Option<Data> {
    match from {
        Data::List(all) => Some(Data::List(
            all.iter().filter_map(|one| reduced(one, keep)).collect(),
        )),
        Data::Fields(_) => {
            let kept = match path_of(from) {
                Some(path) => keep(path, from)?,
                None => from.clone(),
            };
            let Data::Fields(all) = kept else {
                return Some(kept);
            };
            let inner = |(name, one): (String, Data)| {
                let one = if is_plain(&name) {
                    Some(one)
                } else {
                    reduced(&one, keep)
                };
                one.map(|one| (name, one))
            };
            Some(Data::Fields(all.into_iter().filter_map(inner).collect()))
        }
        other => Some(other.clone()),
    }
}

/// How much a value gives power over: as its author says, or stricter by the settings.
fn mark(marks: &Marks, name: &str, own: Mark) -> Mark {
    if own == Mark::Locked || fits(&marks.locked, name) {
        Mark::Locked
    } else if fits(&marks.power, name) {
        Mark::Power
    } else {
        own
    }
}

/// The blocks of a description that stand for a value, by its path. The strictest counts if one is
/// there twice, such as in something newer and in what is drawn instead.
fn values_in(marks: &Marks, name: &str, page: &Data) -> BTreeMap<String, (Option<Block>, Mark)> {
    let mut found = BTreeMap::<String, (Option<Block>, Mark)>::new();
    let rank = |mark: &Mark| match mark {
        Mark::Normal => 0,
        Mark::Careful => 1,
        Mark::Private => 2,
        Mark::Locked => 4,
        _ => 3,
    };
    each_value(page, &mut |path, from| {
        let block = Block::read(from, Unknown::Skipped).ok();
        // A column has no mark of its own: it is as private as the value itself.
        let own = block.as_ref().map_or(Mark::Normal, Block::power);
        let own = mark(marks, &format!("{name}.{path}"), own);
        let entry = found.entry(path.to_owned()).or_insert((None, Mark::Normal));
        if rank(&own) > rank(&entry.1) {
            entry.1 = own;
        }
        if entry.0.is_none() || block.as_ref().is_some_and(Block::is_secret) {
            entry.0 = block.or(entry.0.take());
        }
    });
    found
}

impl Desk {
    /// Asks the plugins which pages they have, all side by side, and keeps what they say.
    pub(crate) fn describe(
        &self,
        only: Option<&str>,
        until: Instant,
    ) -> Vec<(Offers, Result<Arc<Described>, String>)> {
        let offers = self.shared.server.offers().into_iter();
        let is_asked = |offers: &Offers| {
            self.is_offered(&offers.plugin) && only.is_none_or(|only| only == offers.plugin)
        };
        let (fitting, others): (Vec<_>, Vec<_>) = offers
            .filter(is_asked)
            .partition(|offers| offers.api == panel::VERSION);
        let asked = self.asked();
        let ask = |offers: &Offers| Ask {
            plugin: offers.plugin.clone(),
            function: "describe",
            request: asked.sign(()),
        };
        let answers = self.call(fitting.iter().map(ask).collect(), until);
        let mut all: Vec<_> = Vec::new();
        for (offers, answer) in fitting.into_iter().zip(answers) {
            let said = match answer {
                Ok(answer) => Described::read(&offers, &answer).map_err(|wrong| {
                    let line = format!("{} describes its pages wrongly: {wrong}", offers.plugin);
                    self.shared.server.warn(&line);
                    "It describes its pages wrongly. The console says more.".to_owned()
                }),
                Err(error) if error.code() == sdk::ErrorCode::Unclear => {
                    Err("It does not answer yet.".to_owned())
                }
                Err(_) => Err("It cannot say which pages it has.".to_owned()),
            };
            let said = said.map(Arc::new);
            let mut state = self.state();
            match &said {
                Ok(described) => state
                    .plugins
                    .insert(offers.plugin.clone(), Arc::clone(described)),
                Err(_) => state.plugins.remove(&offers.plugin),
            };
            all.push((offers, said));
        }
        for offers in others {
            let is_newer = offers.api > panel::VERSION;
            let which = if is_newer { "newer than" } else { "older than" };
            let text = format!("Its pages are {which} SoulPanel on this server. Update both.");
            all.push((offers, Err(text)));
        }
        all.sort_by(|(a, _), (b, _)| a.plugin.cmp(&b.plugin));
        all
    }

    /// What a plugin has said last, or says now.
    fn known_or_asked(&self, plugin: &str, until: Instant) -> Answer<Arc<Described>> {
        if let Some(known) = self.known_plugin(plugin) {
            return Ok(known);
        }
        match self.describe(Some(plugin), until).pop() {
            Some((_, Ok(described))) => Ok(described),
            Some((offers, Err(why))) => Err(Refused::new(
                "no-answer".into(),
                format!("{}: {why}", offers.plugin),
            )),
            None => Err(hidden()),
        }
    }

    pub(crate) fn start(&self, until: Instant) -> Answer {
        let all = self.describe(None, until);
        let pages = all.iter().filter_map(|(_, said)| said.as_ref().ok());
        let nodes = pages.flat_map(|described| {
            let pages = described.said.pages.iter();
            pages.map(|page| Verb::See.node(&described.offers.plugin, &page.id, None))
        });
        let nodes = nodes.chain(["soulpanel.see".to_owned()]).collect();
        let plugins = self.rights(&nodes, For::Showing, |rights| {
            let plugin = |(offers, said): &(Offers, Result<Arc<Described>, String>)| {
                let id = Data::from(offers.plugin.clone());
                let version = Data::from(offers.version.clone());
                let mut plugin = vec![("id", id), ("version", version)];
                match said {
                    Ok(described) => {
                        let pages = self.pages_for(rights, described);
                        if pages.is_empty() {
                            return None;
                        }
                        plugin.push(("title", described.title.clone().into()));
                        plugin.push(("pages", Data::List(pages)));
                    }
                    Err(_) if !rights.may("soulpanel.see") => return None,
                    Err(why) => {
                        plugin.push(("title", offers.plugin.clone().into()));
                        plugin.push(("state", why.clone().into()));
                        plugin.push(("pages", Data::List(Vec::new())));
                    }
                }
                Some(fields(plugin))
            };
            all.iter().filter_map(plugin).collect::<Vec<_>>()
        })?;
        let state = self.state();
        let waiting = state.waiting.iter().map(|((place, path), title)| {
            let place = Data::Fields(place.fields());
            data!({ "place": place, "path": path.clone(), "text": title.clone() })
        });
        let waiting = waiting.collect::<Vec<_>>();
        drop(state);
        Ok(data!({
            "server": self.shared.server.name(),
            "person": self.owner.name.clone(),
            "role": if matches!(self.owner.who, Sender::Player(_)) { "Operator" } else { "Console" },
            "keep": self.keep()?,
            "plugins": plugins,
            "waiting": waiting,
        }))
    }

    /// The pages of a plugin somebody may see, as the plugin has sent them.
    fn pages_for(&self, rights: &Rights<'_>, described: &Described) -> Vec<Data> {
        let plugin = &described.offers.plugin;
        let both = described.said.pages.iter().zip(&described.pages);
        let seen = both.filter(|(info, _)| {
            info.needs_to_see.is_empty()
                && self.scope.has(plugin, &info.id)
                && rights.may(&Verb::See.node(plugin, &info.id, None))
        });
        seen.map(|(_, raw)| raw.clone()).collect()
    }

    /// A page as this person gets it, made from what its plugin says.
    pub(crate) fn view(
        &self,
        described: &Described,
        page: &str,
        raw: &Data,
        is_for: For,
    ) -> Answer<View> {
        let plugin = described.offers.plugin.as_str();
        let info = described.page(page).ok_or_else(hidden)?.clone();
        if !info.needs_to_see.is_empty() {
            return Err(hidden());
        }
        let wrong = |wrong: soulkit_api::Wrong| {
            self.shared.server.warn(&format!(
                "{plugin} describes its page {page} wrongly: {wrong}"
            ));
            let text = format!("{plugin} describes this page wrongly. The console says more.");
            Refused::new("failed".into(), text)
        };
        let typed = PageText::read(raw, Unknown::Skipped).map_err(wrong)?;
        panel::verify_page(&typed, &Limits::new()).map_err(wrong)?;
        let settings = self.shared.settings.get();
        let name = format!("{plugin}.{page}");
        let values = values_in(&settings.marks, &name, raw);
        let whole = |verb: Verb| verb.node(plugin, page, None);
        let mut nodes: BTreeSet<_> = [Verb::See, Verb::Edit, Verb::Make, Verb::Remove, Verb::Power]
            .map(whole)
            .into();
        for path in values.keys() {
            let verbs = [Verb::See, Verb::Edit, Verb::Power, Verb::Private];
            nodes.extend(verbs.map(|verb| verb.node(plugin, page, Some(path))));
        }
        self.rights(&nodes, is_for, |rights| {
            if !rights.may(&whole(Verb::See)) {
                return Err(hidden());
            }
            let is_shut = !info.needs_to_change.is_empty() || !info.allows(&Can::Change);
            let mut fields = BTreeMap::new();
            for (path, (block, mark)) in values {
                let missing = |verb: Verb| rights.missing(&verb.node(plugin, page, Some(&path)));
                let is_hidden = missing(Verb::See).is_some()
                    || mark == Mark::Private && missing(Verb::Private).is_some()
                    || block
                        .as_ref()
                        .is_some_and(|block| !block.can_be_seen(|_| false));
                if is_hidden {
                    continue;
                }
                let mut field = Field {
                    block,
                    mark,
                    closed: None,
                };
                let is_open = field
                    .block
                    .as_ref()
                    .is_none_or(|block| block.can_be_changed(|_| false));
                let right = missing(Verb::Edit)
                    .or_else(|| field.has_power().then(|| missing(Verb::Power)).flatten());
                field.closed = if field.mark == Mark::Locked {
                    Some(Closed::Locked)
                } else if is_shut || !is_open {
                    Some(Closed::Newer)
                } else {
                    right.map(Closed::Right)
                };
                fields.insert(path, field);
            }
            let description = reduced(raw, &|path, from| {
                let field = fields.get(path)?;
                let Data::Fields(mut all) = from.clone() else {
                    return None;
                };
                if field.block.is_some() && all.contains_key("kind") {
                    all.insert("mark".to_owned(), field.mark.clone().into_data());
                    let missing = match &field.closed {
                        Some(Closed::Right(node)) => Some(node.as_str()),
                        Some(Closed::Newer) => Some("a newer SoulPanel on the server"),
                        // Its mark says it.
                        Some(Closed::Locked) | None => None,
                    };
                    if let Some(missing) = missing {
                        all.insert("missing".to_owned(), missing.into());
                    }
                }
                Some(Data::Fields(all))
            });
            let mark = mark(&settings.marks, &name, info.mark.clone().known());
            let has_power = mark == Mark::Power;
            let may = |own: Can, verb: Verb| {
                let has = info.allows(&own) && info.needs_to_change.is_empty();
                has && mark != Mark::Locked
                    && rights.may(&whole(verb))
                    && (!has_power || rights.may(&whole(Verb::Power)))
            };
            let mut can = Vec::new();
            if !is_shut && fields.values().any(|field| field.closed.is_none()) {
                can.push("change");
            }
            if may(Can::Make, Verb::Make) {
                can.push("make");
            }
            if may(Can::Remove, Verb::Remove) {
                can.push("remove");
            }
            let mut tables = Vec::new();
            let mut columns: Vec<Column> = Vec::new();
            let mut order = Vec::new();
            for block in &typed.blocks {
                find_tables(block, 0, &mut |table| {
                    tables.push(table.id().to_owned());
                    columns.extend(table.get::<Vec<Column>>("columns").unwrap_or_default());
                    if let Some(Sequence { path, within, .. }) = table.get("order") {
                        order.extend(within.into_iter().chain([path]));
                    }
                });
            }
            columns.retain(|column| fields.contains_key(&column.path));
            order.retain(|path| fields.contains_key(path));
            Ok(View {
                said: typed,
                description: description.unwrap_or_default(),
                info,
                fields,
                columns,
                order,
                tables,
                can,
                has_power,
            })
        })?
    }

    pub(crate) fn keep_page(&self, place: &Place, raw: Data) {
        let mut state = self.state();
        if state.pages.len() >= MOST_PAGES {
            state.pages.clear();
        }
        state
            .pages
            .insert((place.plugin.clone(), place.page.clone()), raw);
    }

    /// The page somebody has open, without asking its plugin again.
    fn known_view(&self, place: &Place, until: Instant) -> Answer<(Arc<Described>, View)> {
        self.within(place)?;
        let described = self.known_or_asked(&place.plugin, until)?;
        let key = (place.plugin.clone(), place.page.clone());
        let known = self.state().pages.get(&key).cloned();
        let raw = if let Some(raw) = known {
            raw
        } else {
            described.page(&place.page).ok_or_else(hidden)?;
            let page = place.page.clone();
            let raw = self.read(self.ask_of(place, "page", PageAsk { page }), until)?;
            self.keep_page(place, raw.clone());
            raw
        };
        let view = self.view(&described, &place.page, &raw, For::Showing)?;
        Ok((described, view))
    }

    pub(crate) fn page(&self, place: &Place, question: &Data, until: Instant) -> Answer {
        self.within(place)?;
        // Everything at once, so that the way there and back is gone only once.
        let known = self.known_or_asked(&place.plugin, until)?;
        let info = known.page(&place.page).ok_or_else(hidden)?;
        let is_table = info.kind == Holds::Objects && place.object.is_none();
        let page = place.page.clone();
        let mut asks = vec![
            Ask {
                plugin: place.plugin.clone(),
                function: "describe",
                request: self.asked().sign(()),
            },
            self.ask_of(place, "page", PageAsk { page }),
        ];
        asks.push(self.first(place, is_table));
        let mut answers = self.call(asks, until).into_iter();
        let mut next = || {
            let none = || Err(nothing());
            self.given(&place.plugin, answers.next().unwrap_or_else(none))
        };
        let described = next()?;
        let raw = next()?;
        let content = next();
        let described = self.describes(&known.offers, &described)?;
        self.keep_page(place, raw.clone());
        let view = self.view(&described, &place.page, &raw, For::Showing)?;
        let content = content?;

        let language = self.asked().language.unwrap_or_default();
        let bytes = view.description.encode().unwrap_or_default();
        let hash = sum(&[&bytes, language.as_bytes()]);
        let mut answer = vec![
            ("title", Data::from(view.info.title.clone())),
            ("can", texts(view.can.iter().copied())),
        ];
        answer.extend(view.info.help.clone().map(|help| ("help", help.into())));
        if text(question, "have") != Some(&*hash) {
            answer.push(("description", view.description.clone()));
        }
        answer.push(("hash", hash.into()));
        let seen;
        if is_table {
            let rows = Self::rows(&view, &content, 0);
            seen = rows_digest(&rows);
            let tables = view.tables.iter().map(|id| (id.clone(), rows.clone()));
            answer.push(("rows", Data::Fields(tables.collect())));
            answer.push(("values", Data::Fields(BTreeMap::new())));
        } else {
            let content = self.rest(place, content, until)?;
            answer.push(("values", self.shown(place, &view, &content)));
            answer.extend(
                content
                    .field("version")
                    .map(|version| ("version", version.clone())),
            );
            seen = digest_of_values(&answer);
            if let Some(object) = &place.object {
                let title = text(&content, "title").unwrap_or(object);
                let mut head = vec![("title", title.into())];
                head.extend(content.field("help").map(|help| ("help", help.clone())));
                answer.push(("object", fields(head)));
            }
        }
        self.state().open.insert(place.clone(), seen);
        Ok(fields(answer))
    }

    /// The rest of the values of a page, if one answer was too small for them.
    pub(crate) fn rest(&self, place: &Place, first: Data, until: Instant) -> Answer {
        let mut all = first;
        while let Some(next) = text(&all, "next").map(str::to_owned) {
            let mut read = Read::new(&place.page, place.object.as_deref());
            read.after = Some(next.clone());
            let more = self.read(self.ask_of(place, "read", read), until)?;
            let Data::Fields(all) = &mut all else { break };
            all.remove("next");
            // Whoever names the same place for ever would keep us here.
            if let Some(after) = text(&more, "next").filter(|after| *after != next) {
                all.insert("next".to_owned(), after.into());
            }
            if let (Some(Data::Fields(values)), Some(more)) =
                (all.get_mut("values"), map(&more, "values"))
            {
                values.extend(more.clone());
            }
        }
        Ok(all)
    }

    /// Asks for the first rows of a table, or for the values of a page or object.
    fn first(&self, place: &Place, is_table: bool) -> Ask {
        if is_table {
            let mut first = List::new(&place.page);
            first.count = Some(FIRST_ROWS);
            return self.ask_of(place, "list", first);
        }
        let read = Read::new(&place.page, place.object.as_deref());
        self.ask_of(place, "read", read)
    }

    /// What is at a place now, for whoever has it open.
    pub(crate) fn content(&self, place: &Place, until: Instant) -> Answer<Content> {
        let (_, view) = self.known_view(place, until)?;
        let is_table = view.info.kind == Holds::Objects && place.object.is_none();
        let content = self.read(self.first(place, is_table), until)?;
        if is_table {
            return Ok(Content::Rows {
                rows: Self::rows(&view, &content, 0),
                is_ordered: !view.order.is_empty(),
            });
        }
        let content = self.rest(place, content, until)?;
        let mut values = vec![("values", self.shown(place, &view, &content))];
        values.extend(
            content
                .field("version")
                .map(|version| ("version", version.clone())),
        );
        Ok(Content::Values(values))
    }

    /// The values somebody may see, as their plugin has sent them, and never a secret.
    pub(crate) fn shown(&self, place: &Place, view: &View, content: &Data) -> Data {
        let mut names = MOST_NAMES;
        let mut shown = BTreeMap::new();
        for (path, value) in map(content, "values").into_iter().flatten() {
            let Some(field) = view.fields.get(path) else {
                continue;
            };
            let Data::Fields(mut value) = value.clone() else {
                continue;
            };
            if field.is_secret() {
                value.remove("value");
                value.remove("stored");
            }
            let key = (place.clone(), path.clone());
            let mut state = self.state();
            if value.contains_key("stored") {
                let title = field.title().unwrap_or_else(|| path.clone());
                state.waiting.insert(key, title);
            } else {
                state.waiting.remove(&key);
            }
            drop(state);
            let shape = field.block.as_ref().and_then(Block::shape);
            let kind = shape
                .and_then(|shape| shape.usable())
                .map(|shape| shape.kind());
            let is_people = match &kind {
                Some(Kind::Player) => true,
                Some(Kind::List { of, .. }) => of.kind() == Kind::Player,
                _ => false,
            };
            if is_people {
                let found = value
                    .get("value")
                    .map(|value| self.names(value, &mut names));
                if let Some(found) = found.filter(|found| !found.is_empty()) {
                    value.insert("names".to_owned(), Data::Fields(found));
                }
            }
            shown.insert(path.clone(), Data::Fields(value));
        }
        Data::Fields(shown)
    }

    fn names(&self, value: &Data, most: &mut usize) -> BTreeMap<String, Data> {
        let one = std::slice::from_ref(value);
        let all = if let Data::List(all) = value {
            all.as_slice()
        } else {
            one
        };
        let mut names = BTreeMap::new();
        for id in all {
            let Data::Text(id) = id else { continue };
            let Ok(number) = u128::from_str_radix(&id.replace('-', ""), 16) else {
                continue;
            };
            if *most == 0 {
                break;
            }
            *most -= 1;
            if let Some(name) = self.shared.server.player_name(number) {
                names.insert(id.clone(), name.into());
            }
        }
        names
    }

    /// Rows as the browser gets them: their columns named once.
    fn rows(view: &View, answer: &Data, passed: usize) -> Data {
        let mut paths: Vec<&str> = view
            .columns
            .iter()
            .map(|column| column.path.as_str())
            .collect();
        paths.dedup();
        for path in &view.order {
            if !paths.contains(&&**path) {
                paths.push(path);
            }
        }
        let is_edited = !view.order.is_empty() || view.columns.iter().any(|column| column.edit);
        let row = |row: &Data| {
            let Data::Fields(mut more) = row.clone() else {
                return None;
            };
            let Some(Data::Text(object)) = more.remove("object") else {
                return None;
            };
            let title = match more.remove("title") {
                Some(Data::Text(title)) => title,
                _ => object.clone(),
            };
            let values = more.remove("values").unwrap_or_default();
            let cell = |path: &&str| values.field(path).and_then(|value| value.field("value"));
            let is_secret = |path: &&str| view.fields.get(*path).is_some_and(Field::is_secret);
            let cells = paths.iter().map(|path| match cell(path) {
                Some(value) if !is_secret(path) => value.clone(),
                _ => Data::Null,
            });
            let cells = cells.collect();
            if is_edited {
                let version =
                    |path: &&str| values.field(path).and_then(|value| text(value, "version"));
                more.insert(
                    "versions".to_owned(),
                    texts(paths.iter().map(|path| version(path).unwrap_or("none"))),
                );
            }
            Some(Data::List(vec![
                object.into(),
                title.into(),
                Data::List(cells),
                Data::Fields(more),
            ]))
        };
        let rows: Vec<_> = list(answer, "rows")
            .iter()
            .skip(passed)
            .filter_map(row)
            .collect();
        let mut all = vec![
            ("paths", texts(paths.iter().copied())),
            ("rows", Data::List(rows)),
            ("more", (answer.field("next").is_some()).into()),
        ];
        let is_exact = answer.field("more") != Some(&Data::Bool(true));
        all.extend(
            answer
                .field("total")
                .filter(|_| is_exact)
                .map(|total| ("total", total.clone())),
        );
        fields(all)
    }

    pub(crate) fn list(&self, place: &Place, question: &Data, until: Instant) -> Answer {
        let (described, view) = self.known_view(&place.whole(), until)?;
        let number = |name: &str| u32::try_from(count(question, name)?).ok();
        let from = number("from").unwrap_or(0);
        let most = number("count").unwrap_or(FIRST_ROWS).clamp(1, MOST_ROWS);
        let mut wanted = List::new(&place.page);
        wanted.count = Some(most);
        wanted.search = text(question, "search").map(str::to_owned);
        // Rows that fit a secret, or stand in its order, would tell what it is.
        let is_open = |path: &str| {
            view.fields
                .get(path)
                .is_some_and(|field| !field.is_secret())
        };
        let column =
            |path: &str| view.columns.iter().any(|column| column.path == path) && is_open(path);
        for (path, value) in map(question, "where").into_iter().flatten() {
            if !is_open(path) {
                return Err(hidden());
            }
            wanted.r#where.push(Where::is(path, value.clone()));
        }
        for sort in list(question, "sort") {
            let path = text(sort, "path")
                .filter(|path| column(path))
                .ok_or_else(hidden)?;
            let mut by = Sort::by(path);
            by.down = sort.field("down") == Some(&Data::Bool(true));
            wanted.sort.push(by);
        }
        if from == 0 || described.said.can.iter().any(|can| can == panel::JUMP) {
            let mut ask = self.ask_of(place, "list", wanted);
            if from > 0
                && let Data::Fields(request) = &mut ask.request
            {
                request.insert("skip".to_owned(), Data::Int(from.into()));
            }
            return Ok(Self::rows(&view, &self.read(ask, until)?, 0));
        }
        // It can only be read from the beginning.
        let mut left = from.min(MOST_SKIPPED);
        wanted.count = Some(MOST_ROWS);
        loop {
            if left == 0 {
                wanted.count = Some(most);
            } else if left < MOST_ROWS {
                wanted.count = Some(left);
            }
            let rows = self.read(self.ask_of(place, "list", wanted.clone()), until)?;
            if left == 0 {
                return Ok(Self::rows(&view, &rows, 0));
            }
            let came = list(&rows, "rows").len();
            match text(&rows, "next") {
                Some(next) if came > 0 => wanted.after = Some(next.to_owned()),
                _ => return Ok(Self::rows(&view, &rows, came)),
            }
            left = left.saturating_sub(u32::try_from(came).unwrap_or(u32::MAX));
        }
    }

    pub(crate) fn options(&self, place: &Place, question: &Data, until: Instant) -> Answer {
        let (_, view) = self.known_view(place, until)?;
        let path = text(question, "path").ok_or_else(hidden)?;
        let field = view.fields.get(path).ok_or_else(hidden)?;
        if field.closed.is_some() {
            return Err(hidden());
        }
        let mut options = Options::new(&place.page, path);
        options.object.clone_from(&place.object);
        options.text = text(question, "text").map(str::to_owned);
        self.read(self.ask_of(place, "options", options), until)
    }

    /// Keeps what a plugin has just said of its pages.
    pub(crate) fn describes(&self, offers: &Offers, answer: &Data) -> Answer<Arc<Described>> {
        let plugin = &offers.plugin;
        let described = Described::read(offers, answer)
            .map(Arc::new)
            .map_err(|wrong| {
                self.shared
                    .server
                    .warn(&format!("{plugin} describes its pages wrongly: {wrong}"));
                let text = format!("{plugin} describes its pages wrongly. The console says more.");
                Refused::new("failed".into(), text)
            })?;
        self.state()
            .plugins
            .insert(plugin.clone(), Arc::clone(&described));
        Ok(described)
    }

    /// Searches names and explanations of everything somebody may see. The descriptions are asked for
    /// with the first search.
    pub(crate) fn find(&self, wanted: &str, until: Instant) -> Data {
        let wanted = wanted.trim().to_lowercase();
        let mut hits = Vec::new();
        if wanted.is_empty() {
            return data!({ "hits": hits });
        }
        if self.state().plugins.is_empty() {
            self.describe(None, until);
        }
        let plugins: Vec<_> = self.state().plugins.values().cloned().collect();
        let places = plugins.iter().flat_map(|described| {
            described.said.pages.iter().map(|page| Place {
                plugin: described.offers.plugin.clone(),
                page: page.id.clone(),
                object: None,
            })
        });
        let places: Vec<_> = places.filter(|place| self.within(place).is_ok()).collect();
        let is_new = |place: &&Place| {
            !self
                .state()
                .pages
                .contains_key(&(place.plugin.clone(), place.page.clone()))
        };
        let new: Vec<_> = places.iter().filter(is_new).take(MOST_PAGES).collect();
        let ask = |place: &&Place| {
            self.ask_of(
                place,
                "page",
                PageAsk {
                    page: place.page.clone(),
                },
            )
        };
        let answers = self.call(new.iter().map(ask).collect(), until);
        for (place, answer) in new.into_iter().zip(answers) {
            if let Ok(raw) = answer.filter_refused() {
                self.keep_page(place, raw);
            }
        }
        for place in &places {
            let known = self
                .state()
                .pages
                .contains_key(&(place.plugin.clone(), place.page.clone()));
            let Ok((described, view)) = (if known {
                self.known_view(place, until)
            } else {
                Err(hidden())
            }) else {
                continue;
            };
            let has = |text: &str| text.to_lowercase().contains(&wanted);
            let group = format!("{} · {}", described.title, view.info.title);
            if has(&view.info.title) || view.info.help.as_deref().is_some_and(has) {
                hits.push(fields([
                    ("place", Data::Fields(place.fields())),
                    ("title", view.info.title.clone().into()),
                    ("group", described.title.clone().into()),
                ]));
            }
            // The values of an object have no place without the object.
            let is_page = view.info.kind != Holds::Objects;
            for (path, field) in view.fields.iter().filter(|_| is_page) {
                let title = field.title().unwrap_or_else(|| path.clone());
                let help = field
                    .block
                    .as_ref()
                    .and_then(|block| block.get::<String>("help"));
                if has(&title) || has(path) || help.as_deref().is_some_and(has) {
                    let mut hit = vec![
                        ("place", Data::Fields(place.fields())),
                        ("title", title.into()),
                        ("group", group.clone().into()),
                        ("path", path.clone().into()),
                    ];
                    hit.extend(help.map(|help| ("help", help.into())));
                    hits.push(fields(hit));
                }
            }
            if hits.len() >= MOST_HITS {
                hits.truncate(MOST_HITS);
                break;
            }
        }
        data!({ "hits": hits })
    }
}

trait NotRefused {
    fn filter_refused(self) -> Answer;
}

impl NotRefused for sdk::Result<Data> {
    fn filter_refused(self) -> Answer {
        let answer =
            self.map_err(|error| Refused::new(Reason::Other(String::new()), error.to_string()))?;
        if answer.field("refused").is_some() {
            Err(hidden())
        } else {
            Ok(answer)
        }
    }
}

fn find_tables(block: &Block, level: usize, found: &mut impl FnMut(&Block)) {
    let known = ["table", "section"];
    let Some(drawn) = block.drawn(|kind| known.contains(&kind)) else {
        return;
    };
    if drawn.kind() == "table" {
        found(&drawn);
    } else if level < panel::MOST_LEVELS {
        drawn
            .blocks()
            .iter()
            .for_each(|block| find_tables(block, level + 1, found));
    }
}
