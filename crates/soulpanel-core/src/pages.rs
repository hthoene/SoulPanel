//! Pages: which there are, what is on them, and what of that somebody gets to see. What we do not know
//! of a description goes on to the browser as it came; only what somebody may not see is taken out.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use std::time::Instant;

use soulkit_api::panel::{
    self, At, Block, Column, Description, Holds, Kind, Limits, List, Mark, Options, PageAsk,
    PageInfo, PageText, Read, Shape, Sort, Verb as Can, Where,
};
use soulkit_api::sdk::calls::{Data, FromData};
use soulkit_api::sdk::{self, data};
use soulkit_api::{Reason, Refused, Unknown, Value as _};

use crate::data::{Answer, Place, count, field, fields, hidden, list, map, nothing, sum, text};
use crate::desk::{Content, Desk, digest_of_values, rows_digest, texts};
use crate::raw::{
    Button, OF_VALUES, buttons_in, drawn, each_button, each_value, is_for_chosen, mark, nodes_of,
    proposed_of, rights_of_button, tables_of, values_in,
};
use crate::rights::{For, Grant, INVITE, Of, Reach, Rights, Verb, page_name};
use crate::server::{Ask, Offers};

/// The right to read what others have changed.
pub const LOG: &str = "soulpanel.log";
/// The right to take changes back.
pub const UNDO: &str = "soulpanel.undo";
pub const OTHERS: &str = "soulpanel.sessions.others";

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
pub const MOST_NAMES: usize = 200;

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
    /// Whether a change of it can only be proposed.
    pub proposes: bool,
    /// The objects for which it may be seen.
    pub reach: Reach,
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
    /// What is missing, for the page.
    pub fn missing(&self) -> Option<&str> {
        match self {
            Self::Right(node) => Some(node),
            Self::Newer => Some("a newer SoulPanel on the server"),
            // Its mark says it.
            Self::Locked => None,
        }
    }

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
    /// The paths of all there are.
    pub all_paths: BTreeSet<String>,
    /// The columns they may see, and the names of the tables.
    pub columns: Vec<Column>,
    /// What else of each row somebody needs who moves objects, as far as they may see it.
    order: Vec<String>,
    tables: Vec<String>,
    /// The values whose proposals are names of new objects or what a table can be filtered by.
    proposed: BTreeSet<String>,
    /// The verbs they may use.
    pub can: Vec<&'static str>,
    /// What can be done there, by its id.
    pub buttons: BTreeMap<String, Button>,
    /// Whether making and removing objects gives power.
    pub has_power: bool,
    /// The objects they may see, and those they may change.
    pub reach: Reach,
    pub changes: Reach,
    /// The objects for which each button may be pressed that is for several.
    presses: Vec<Reach>,
    /// Whether a search of the plugin looks into columns they may not see.
    hides_searched: bool,
}

/// Whether a person may do something, and else what is missing.
enum Allowed {
    Yes,
    Proposing,
    Missing(String),
}

/// What a page is asked for by whoever looks at it.
pub fn of_place<'a>(info: &PageInfo, object: Option<&'a str>) -> Of<'a> {
    match object {
        Some(object) => Of::Object(object),
        None if info.kind == Holds::Objects => Of::Any,
        None => Of::Nothing,
    }
}

impl View {
    pub fn may(&self, verb: &str) -> bool {
        self.can.contains(&verb)
    }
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
    pub(crate) fn known_or_asked(&self, plugin: &str, until: Instant) -> Answer<Arc<Described>> {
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
        // Everything about whole pages at once: what was heard now can be told from what is new later.
        let nodes = pages.flat_map(|described| {
            let pages = described.said.pages.iter();
            pages.flat_map(|page| {
                Verb::ALL.map(|verb| verb.node(&described.offers.plugin, &page.id, None))
            })
        });
        let plugin_nodes = all
            .iter()
            .map(|(offers, _)| format!("soulpanel.see.{}", offers.plugin));
        let own = [LOG, UNDO, OTHERS].map(str::to_owned);
        let nodes = nodes.chain(plugin_nodes).chain(own).collect();
        let files = self.files_allowed().ok();
        let (plugins, may) = self.rights(&nodes, For::Showing, |rights| {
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
                        let settings = Self::settings_for(described, |verb, page| {
                            let id = &offers.plugin;
                            let of = |verb: Verb| {
                                let node = verb.node(id, page, None);
                                rights.grants(&node, &page_name(id, page), Of::Nothing)
                            };
                            let least = if verb == Verb::Import {
                                Grant::Propose
                            } else {
                                Grant::Yes
                            };
                            self.scope.has(id, page)
                                && of(Verb::See) == Grant::Yes
                                && of(verb) >= least
                        });
                        if !settings.is_empty() && files.is_some() {
                            plugin.push(("settings", texts(settings)));
                        }
                    }
                    Err(_) if !sees_plugin(rights, &offers.plugin) => return None,
                    Err(why) => {
                        plugin.push(("title", offers.plugin.clone().into()));
                        plugin.push(("state", why.clone().into()));
                        plugin.push(("pages", Data::List(Vec::new())));
                    }
                }
                Some(fields(plugin))
            };
            let plugins = all.iter().filter_map(plugin).collect::<Vec<_>>();
            (plugins, self.may(rights, &all))
        })?;
        let state = self.state();
        let waiting = state.waiting.clone();
        drop(state);
        let mut waiting: Vec<_> = waiting.into_iter().collect();
        waiting.retain(|((place, path), _)| self.sees_value(place, path));
        let waiting = waiting.iter().map(|((place, path), title)| {
            let place = Data::Fields(place.fields());
            data!({ "place": place, "path": path.clone(), "text": title.clone() })
        });
        let waiting = waiting.collect::<Vec<_>>();
        let mut answer = data!({
            "server": self.shared.server.name(),
            "person": self.owner.shown().to_owned(),
            "role": self.role(),
            "may": may,
            "keep": self.keep()?,
            "plugins": plugins,
            "waiting": waiting,
        });
        if let (Data::Fields(answer), Some(files)) = (&mut answer, files) {
            let most = fields([
                ("most", field(files.most_mb << 20)),
                ("piece", field(panel::MOST_PIECE as u64)),
            ]);
            answer.insert("files".to_owned(), most);
        }
        Ok(answer)
    }

    /// The nodes of all pages and values there are.
    pub(crate) fn everything(&self, until: Instant) -> BTreeSet<String> {
        let plugins: Vec<_> = self.state().plugins.values().cloned().collect();
        let places = plugins.iter().flat_map(|described| {
            described.said.pages.iter().map(|page| Place {
                plugin: described.offers.plugin.clone(),
                page: page.id.clone(),
                object: None,
            })
        });
        let places: Vec<_> = places.filter(|place| self.within(place).is_ok()).collect();
        let mut nodes = BTreeSet::from([LOG, UNDO, OTHERS].map(str::to_owned));
        let ask = |place: &Place| {
            let page = place.page.clone();
            self.ask_of(place, "page", PageAsk { page })
        };
        let answers = self.call(places.iter().map(ask).collect(), until);
        for (place, answer) in places.iter().zip(answers) {
            let node = |verb: Verb, path: Option<&str>| verb.node(&place.plugin, &place.page, path);
            nodes.extend(Verb::ALL.map(|verb| node(verb, None)));
            let page = answer.unwrap_or_default();
            each_value(&page, &mut |path, _| {
                nodes.extend(OF_VALUES.map(|verb| node(verb, Some(path))));
            });
            each_button(&page, &mut |id, from| {
                let rights = rights_of_button(from).iter();
                nodes.extend(rights.map(|verb| node(*verb, Some(id))));
            });
        }
        nodes
    }

    /// The pages of a plugin somebody may see, as the plugin has sent them.
    fn pages_for(&self, rights: &Rights<'_>, described: &Described) -> Vec<Data> {
        let plugin = &described.offers.plugin;
        let both = described.said.pages.iter().zip(&described.pages);
        let node = |info: &PageInfo| Verb::See.node(plugin, &info.id, None);
        let seen = both.filter(|(info, _)| {
            let name = page_name(plugin, &info.id);
            info.needs_to_see.is_empty()
                && self.scope.has(plugin, &info.id)
                && rights.grants(&node(info), &name, of_place(info, None)) == Grant::Yes
        });
        let page = |(info, raw): (&PageInfo, &Data)| {
            let mut raw = raw.clone();
            // How many there are would tell of those that are not seen.
            if !rights
                .reach(&node(info), &page_name(plugin, &info.id))
                .is_all()
                && let Data::Fields(raw) = &mut raw
            {
                raw.remove("count");
            }
            raw
        };
        seen.map(page).collect()
    }

    /// What of the panel itself this person may open.
    fn may(&self, rights: &Rights<'_>, all: &[(Offers, Result<Arc<Described>, String>)]) -> Data {
        let pages = all.iter().filter_map(|(_, said)| said.as_ref().ok());
        let mut pages = pages.flat_map(|described| {
            let plugin = &described.offers.plugin;
            described
                .said
                .pages
                .iter()
                .map(move |page| (plugin, &page.id))
        });
        let proposes = pages.any(|(plugin, page)| {
            let grants = |verb: Verb| {
                rights.grants(
                    &verb.node(plugin, page, None),
                    &page_name(plugin, page),
                    Of::Any,
                )
            };
            let changes = [Verb::Edit, Verb::Make, Verb::Remove];
            grants(Verb::Propose) == Grant::Yes
                || grants(Verb::Approve) == Grant::Yes
                || changes
                    .into_iter()
                    .any(|verb| grants(verb) == Grant::Propose)
        });
        let may = [
            ("sessions", self.owner.guest.is_none()),
            ("guests", rights.holds(INVITE)),
            ("proposals", proposes),
            ("log", rights.holds(LOG)),
            ("undo", rights.holds(UNDO)),
        ];
        texts(
            may.into_iter()
                .filter(|(_, may)| *may)
                .map(|(name, _)| name),
        )
    }

    /// Whether this person may see a value now.
    fn sees_value(&self, place: &Place, path: &str) -> bool {
        self.sees_part(place, Some(path), false)
    }

    /// Whether they may see a place, or a value of it, also one that tells something about people.
    pub(crate) fn sees_part(&self, place: &Place, path: Option<&str>, is_private: bool) -> bool {
        let verbs = if is_private {
            &[Verb::See, Verb::Private][..]
        } else {
            &[Verb::See]
        };
        let has = |verb: &Verb| self.grants(*verb, place, path, For::Showing) == Ok(Grant::Yes);
        verbs.iter().all(has)
    }

    /// How far a right goes for a place, or a value of it.
    pub(crate) fn grants(
        &self,
        verb: Verb,
        place: &Place,
        path: Option<&str>,
        is_for: For,
    ) -> Answer<Grant> {
        self.within(place)?;
        let node = verb.node(&place.plugin, &place.page, path);
        let name = page_name(&place.plugin, &place.page);
        let of = place.object.as_deref().map_or(Of::Nothing, Of::Object);
        let nodes = [node.clone()].into();
        self.rights(&nodes, is_for, |rights| rights.grants(&node, &name, of))
    }

    /// Refuses a place somebody may not see, before anybody is asked about it: so the answer is the
    /// same as for one there is not.
    pub(crate) fn sees(&self, place: &Place, is_for: For) -> Answer<()> {
        self.within(place)?;
        let node = Verb::See.node(&place.plugin, &place.page, None);
        let name = page_name(&place.plugin, &place.page);
        let of = place.object.as_deref().map_or(Of::Any, Of::Object);
        let nodes = [node.clone()].into();
        match self.rights(&nodes, is_for, |rights| rights.grants(&node, &name, of))? {
            Grant::Yes => Ok(()),
            Grant::No | Grant::Propose => Err(hidden()),
        }
    }

    /// The description of a page, if it keeps to the rules.
    fn typed(&self, plugin: &str, page: &str, raw: &Data) -> Answer<PageText> {
        let wrong = |wrong: soulkit_api::Wrong| {
            self.shared.server.warn(&format!(
                "{plugin} describes its page {page} wrongly: {wrong}"
            ));
            let text = format!("{plugin} describes this page wrongly. The console says more.");
            Refused::new("failed".into(), text)
        };
        let typed = PageText::read(raw, Unknown::Skipped).map_err(wrong)?;
        panel::verify_page(&typed, &Limits::new()).map_err(wrong)?;
        Ok(typed)
    }

    /// A page as this person gets it, made from what its plugin says.
    pub(crate) fn view(
        &self,
        described: &Described,
        page: &str,
        raw: &Data,
        of: Of<'_>,
        is_for: For,
    ) -> Answer<View> {
        let plugin = described.offers.plugin.as_str();
        let info = described.page(page).ok_or_else(hidden)?.clone();
        if !info.needs_to_see.is_empty() {
            return Err(hidden());
        }
        let typed = self.typed(plugin, page, raw)?;
        let settings = self.shared.settings.get();
        // Settings name a page as it is called, rights only by the letters a node may have.
        let (name, at) = (format!("{plugin}.{page}"), page_name(plugin, page));
        let values = values_in(&settings.marks, &name, raw);
        let mut buttons = buttons_in(&settings.marks, &name, raw);
        let nodes = nodes_of(plugin, page, values.keys(), &buttons);
        let all_paths: BTreeSet<_> = values.keys().cloned().collect();
        let can_propose = self.state().can_propose;
        self.rights(&nodes, is_for, |rights| {
            let node = |verb: Verb, path: Option<&str>| verb.node(plugin, page, path);
            let has = |verb: Verb, path: Option<&str>| rights.grants(&node(verb, path), &at, of);
            let reach = |verb: Verb, path: Option<&str>| rights.reach(&node(verb, path), &at);
            if has(Verb::See, None) != Grant::Yes {
                return Err(hidden());
            }
            let allowed = |verb: Verb, path: Option<&str>, has_power: bool| {
                let may_touch = !has_power || has(Verb::Power, path) == Grant::Yes;
                let grant = has(verb, path);
                if grant == Grant::Yes && may_touch {
                    return Allowed::Yes;
                }
                let proposes = grant == Grant::Propose && may_touch;
                if can_propose && (proposes || has(Verb::Propose, path) == Grant::Yes) {
                    return Allowed::Proposing;
                }
                let lacks = if grant == Grant::Yes {
                    Verb::Power
                } else {
                    verb
                };
                Allowed::Missing(rights.missing(&node(lacks, path)).to_owned())
            };
            let is_shut = !info.needs_to_change.is_empty() || !info.allows(&Can::Change);
            let mut fields = BTreeMap::new();
            // The first right that is missing to see all there is.
            let mut unseen = None;
            for (path, (block, mark)) in values {
                let own = Some(&*path);
                let is_private = mark == Mark::Private;
                let sees = has(Verb::See, own) == Grant::Yes;
                let is_hidden = !sees
                    || is_private && has(Verb::Private, own) != Grant::Yes
                    || block
                        .as_ref()
                        .is_some_and(|block| !block.can_be_seen(|_| false));
                if is_hidden {
                    let verb = if sees { Verb::Private } else { Verb::See };
                    unseen.get_or_insert_with(|| node(verb, own));
                    continue;
                }
                let mut field = Field {
                    block,
                    mark,
                    closed: None,
                    proposes: false,
                    reach: if is_private {
                        reach(Verb::See, own).and(reach(Verb::Private, own))
                    } else {
                        reach(Verb::See, own)
                    },
                };
                let is_open = field
                    .block
                    .as_ref()
                    .is_none_or(|block| block.can_be_changed(|_| false));
                field.closed = if field.mark == Mark::Locked {
                    Some(Closed::Locked)
                } else if is_shut || !is_open {
                    Some(Closed::Newer)
                } else {
                    match allowed(Verb::Edit, own, field.has_power()) {
                        Allowed::Yes => None,
                        // A proposal is kept in a file, and a secret never is.
                        Allowed::Proposing if field.is_secret() => {
                            Some(Closed::Right(node(Verb::Edit, own)))
                        }
                        Allowed::Proposing => {
                            field.proposes = true;
                            None
                        }
                        Allowed::Missing(node) => Some(Closed::Right(node)),
                    }
                };
                fields.insert(path, field);
            }
            for (id, button) in &mut buttons {
                let missing = missing_for(id, button, &fields, unseen.as_ref(), &|verb, path| {
                    let node = node(verb, Some(path));
                    // A file is about all objects, whatever a click is about.
                    let is_file = button.block.is_import() || button.block.is_export();
                    let is_part = is_file && of == Of::Any && !rights.reach(&node, &at).is_all();
                    if rights.grants(&node, &at, of) == Grant::Yes {
                        is_part.then_some(node)
                    } else {
                        Some(rights.missing(&node).to_owned())
                    }
                });
                button.closed = button.closed_by(!info.needs_to_change.is_empty(), missing);
            }
            let presses = presses_of(&typed, &buttons, &reach);
            let description = drawn(raw, &all_paths, &fields, &buttons);
            let mark = mark(&settings.marks, &name, info.mark.clone().known());
            let has_power = mark == Mark::Power;
            let open = |proposes: bool| {
                let mut open = fields.values().filter(|field| field.closed.is_none());
                !is_shut && open.any(|field| field.proposes == proposes)
            };
            let mut can = Vec::from_iter(open(false).then_some("change"));
            can.extend(open(true).then_some("propose"));
            for (own, verb, words) in [
                (Can::Make, Verb::Make, ["make", "propose-make"]),
                (Can::Remove, Verb::Remove, ["remove", "propose-remove"]),
            ] {
                let is_there = info.allows(&own) && info.needs_to_change.is_empty();
                if is_there && mark != Mark::Locked {
                    match allowed(verb, None, has_power) {
                        Allowed::Yes => can.push(words[0]),
                        Allowed::Proposing => can.push(words[1]),
                        Allowed::Missing(_) => {}
                    }
                }
            }
            let mut changing = vec![Verb::Edit, Verb::Remove];
            changing.retain(|verb| has(*verb, None) > Grant::No);
            let changes = common(changing.into_iter().map(|verb| reach(verb, None)));
            let (tables, columns, order, hides_searched) = seen_tables(&typed, &fields);
            Ok(View {
                proposed: proposed_of(&typed, raw, &can),
                said: typed,
                description: description.unwrap_or_default(),
                info,
                fields,
                all_paths,
                columns,
                order,
                tables,
                can,
                buttons,
                has_power,
                reach: reach(Verb::See, None),
                hides_searched,
                changes,
                presses,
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
    pub(crate) fn known_view(
        &self,
        place: &Place,
        until: Instant,
    ) -> Answer<(Arc<Described>, View)> {
        self.view_for(place, For::Showing, until)
    }

    /// The same, also to change something there.
    pub(crate) fn view_for(
        &self,
        place: &Place,
        is_for: For,
        until: Instant,
    ) -> Answer<(Arc<Described>, View)> {
        self.sees(place, is_for)?;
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
        let info = described.page(&place.page).ok_or_else(hidden)?;
        let of = of_place(info, place.object.as_deref());
        let view = self.view(&described, &place.page, &raw, of, is_for)?;
        Ok((described, view))
    }

    pub(crate) fn page(&self, place: &Place, question: &Data, until: Instant) -> Answer {
        self.sees(place, For::Showing)?;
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
        let info = described.page(&place.page).ok_or_else(hidden)?;
        let of = of_place(info, place.object.as_deref());
        let view = self.view(&described, &place.page, &raw, of, For::Showing)?;
        let content = content.map_err(|no| {
            if no.reason == Reason::NotFound {
                hidden()
            } else {
                no
            }
        })?;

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
            let rows = self.first_rows(place, &view, &content, until)?;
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
                rows: self.first_rows(place, &view, &content, until)?,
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
            let own = value.get("value").into_iter();
            let shape = field.block.as_ref().and_then(Block::shape);
            let found = self.names_in(shape, own, &mut names);
            value.extend(found.map(|found| ("names".to_owned(), found)));
            shown.insert(path.clone(), Data::Fields(value));
        }
        Data::Fields(shown)
    }

    /// The names of the people in these values, if their shape is one of people.
    pub(crate) fn names_in<'a>(
        &self,
        shape: Option<Shape>,
        values: impl Iterator<Item = &'a Data>,
        most: &mut usize,
    ) -> Option<Data> {
        let shape = shape?.usable()?;
        let is_people = match shape.kind() {
            Kind::Player => true,
            Kind::List { of, .. } => of.kind() == Kind::Player,
            _ => false,
        };
        let names: BTreeMap<_, _> = values
            .filter(|_| is_people)
            .flat_map(|value| self.names(value, most))
            .collect();
        (!names.is_empty()).then_some(Data::Fields(names))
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
    fn rows(&self, view: &View, answer: &Data, passed: usize) -> Data {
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
            let is_open = |path: &&str| {
                let field = view.fields.get(*path);
                field.is_none_or(|field| !field.is_secret() && field.reach.has(&object))
            };
            let cells = paths.iter().map(|path| match cell(path) {
                Some(value) if is_open(path) => value.clone(),
                _ => Data::Null,
            });
            let cells = cells.collect();
            // Without its versions a row is only looked at.
            let is_changed = view.changes.has(&object);
            if !is_changed && !view.presses.iter().any(|reach| reach.has(&object)) {
                more.remove("version");
            }
            if is_edited && is_changed {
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
        let mut names = BTreeMap::new();
        let mut most = MOST_NAMES;
        for column in &view.columns {
            let at = paths.iter().position(|path| *path == column.path);
            let cells = rows.iter().filter_map(|row| {
                let Data::List(row) = row else { return None };
                let Some(Data::List(cells)) = row.get(2) else {
                    return None;
                };
                cells.get(at?)
            });
            let found = self.names_in(Some(column.shape.clone()), cells, &mut most);
            if let Some(Data::Fields(found)) = found {
                names.extend(found);
            }
        }
        let mut all = vec![
            ("paths", texts(paths.iter().copied())),
            ("rows", Data::List(rows)),
            ("more", (answer.field("next").is_some()).into()),
        ];
        if !names.is_empty() {
            all.push(("names", Data::Fields(names)));
        }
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
            let field = view.fields.get(path);
            field.is_some_and(|field| {
                !field.is_secret() && (field.reach.is_all() || field.reach == view.reach)
            })
        };
        let column =
            |path: &str| view.columns.iter().any(|column| column.path == path) && is_open(path);
        for (path, value) in map(question, "where").into_iter().flatten() {
            if !is_open(path) {
                return Err(hidden());
            }
            wanted.r#where.push(sieve(path, value)?);
        }
        for sort in list(question, "sort") {
            let path = text(sort, "path")
                .filter(|path| column(path))
                .ok_or_else(hidden)?;
            let mut by = Sort::by(path);
            by.down = sort.field("down") == Some(&Data::Bool(true));
            wanted.sort.push(by);
        }
        if is_sifted(&view, wanted.search.is_some()) {
            return self.sifted(place, &view, wanted, (from, most), until);
        }
        if from == 0 || described.said.can.iter().any(|can| can == panel::JUMP) {
            let mut ask = self.ask_of(place, "list", wanted);
            if from > 0
                && let Data::Fields(request) = &mut ask.request
            {
                request.insert("skip".to_owned(), Data::Int(from.into()));
            }
            return Ok(self.rows(&view, &self.read(ask, until)?, 0));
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
                return Ok(self.rows(&view, &rows, 0));
            }
            let came = list(&rows, "rows").len();
            match text(&rows, "next") {
                Some(next) if came > 0 => wanted.after = Some(next.to_owned()),
                _ => return Ok(self.rows(&view, &rows, came)),
            }
            left = left.saturating_sub(u32::try_from(came).unwrap_or(u32::MAX));
        }
    }

    /// The first rows of a table, of which its plugin has just sent these.
    fn first_rows(&self, place: &Place, view: &View, content: &Data, until: Instant) -> Answer {
        if is_sifted(view, false) {
            let first = List::new(&place.page);
            return self.sifted(place, view, first, (0, FIRST_ROWS), until);
        }
        Ok(self.rows(view, content, 0))
    }

    /// Rows for somebody who may not see all of them: the plugin does not know that, so everything
    /// is read from the beginning and what they may not see is left out, also of the numbers.
    fn sifted(
        &self,
        place: &Place,
        view: &View,
        mut wanted: List,
        (from, most): (u32, u32),
        until: Instant,
    ) -> Answer {
        let search = wanted.search.take().map(|text| text.to_lowercase());
        let fits = |row: &Data| {
            let object = text(row, "object").unwrap_or_default();
            let Some(search) = search.as_deref().filter(|_| view.reach.has(object)) else {
                return view.reach.has(object);
            };
            let has = |text: &str| text.to_lowercase().contains(search);
            let mut columns = view.columns.iter().filter(|column| column.search);
            has(object)
                || text(row, "title").is_some_and(has)
                || columns.any(|column| {
                    let field = view.fields.get(&column.path);
                    let is_open =
                        field.is_some_and(|field| !field.is_secret() && field.reach.has(object));
                    let value = row.field("values").and_then(|all| all.field(&column.path));
                    is_open
                        && value
                            .and_then(|value| text(value, "value"))
                            .is_some_and(has)
                })
        };
        wanted.count = Some(MOST_ROWS);
        let (from, most) = (from as usize, most as usize);
        let (mut found, mut rows, mut read) = (0, Vec::new(), 0);
        let is_whole = loop {
            let answer = self.read(self.ask_of(place, "list", wanted.clone()), until)?;
            let came = list(&answer, "rows");
            for row in came.iter().filter(|row| fits(row)) {
                if (from..from + most).contains(&found) {
                    rows.push(row.clone());
                }
                found += 1;
            }
            read += came.len();
            match text(&answer, "next") {
                Some(next) if !came.is_empty() && read < MOST_SKIPPED as usize => {
                    wanted.after = Some(next.to_owned());
                }
                next => break next.is_none(),
            }
            if found > from + most {
                break false;
            }
        };
        let mut answer = vec![("rows", Data::List(rows))];
        if is_whole {
            answer.push(("total", Data::Int(i64::try_from(found).unwrap_or(i64::MAX))));
        }
        if !is_whole || found > from + most {
            answer.push(("next", "more".into()));
        }
        Ok(self.rows(view, &fields(answer), 0))
    }

    pub(crate) fn options(&self, place: &Place, question: &Data, until: Instant) -> Answer {
        let (_, view) = self.known_view(place, until)?;
        let path = text(question, "path").ok_or_else(hidden)?;
        let is_asked_first = |button: &Button| {
            let has = |block: &Block| block.values().iter().any(|one| one.path() == Some(path));
            button.closed.is_none() && button.block.blocks().iter().any(has)
        };
        let is_closed = view.fields.get(path).map(|field| field.closed.is_some());
        let is_closed = match is_closed {
            Some(is_closed) => is_closed,
            None if view.buttons.values().any(is_asked_first) => false,
            None => return Err(hidden()),
        };
        // Names for a new object and values to filter by are asked for although nobody changes them.
        let is_new = place.object.is_none() && view.reach.is_all();
        if is_closed && !(is_new && view.proposed.contains(path)) {
            return Err(hidden());
        }
        let mut options = Options::new(&place.page, path);
        options.object.clone_from(&place.object);
        options.text = text(question, "text").map(str::to_owned);
        self.read(self.ask_of(place, "options", options), until)
    }

    /// Only these values of a page. What this person may not see is left out, like what there is not.
    pub(crate) fn read_some(&self, place: &Place, question: &Data, until: Instant) -> Answer {
        let Some(Data::List(paths)) = question.field("paths") else {
            return Err(hidden());
        };
        let typed = match question.field("with") {
            None | Some(Data::Null) => BTreeMap::new(),
            Some(Data::Fields(typed)) => typed.clone(),
            Some(_) => return Err(hidden()),
        };
        let (described, view) = self.known_view(place, until)?;
        let is_known = |path: &Data| match path {
            Data::Text(path) => view.fields.contains_key(path).then(|| path.clone()),
            _ => None,
        };
        let paths: BTreeSet<_> = paths.iter().filter_map(is_known).collect();
        for path in typed.keys() {
            let field = view.fields.get(path).ok_or_else(hidden)?;
            if field.is_secret() {
                let text = "What stands here is only sent once it is saved.";
                return Err(Refused::new(Reason::NotAllowed, text));
            }
        }
        let mut read = Read::new(&place.page, place.object.as_deref());
        let both: BTreeSet<_> = paths.iter().chain(typed.keys()).cloned().collect();
        read.paths = Some(both.into_iter().collect());
        let mut content = Data::Null;
        if !paths.is_empty() {
            content = self.read(self.ask_of(place, "read", read.clone()), until)?;
            let new = unsaved(typed, &view, &content)?;
            if !new.is_empty() {
                if !described.said.can.iter().any(|can| can == panel::UNSAVED) {
                    // The present ones would look as if they went with what is not saved yet.
                    let text = "This plugin cannot say it before the changes are saved.";
                    return Err(Refused::new(Reason::NotUnderstood, text));
                }
                read.paths = Some(paths.iter().cloned().collect());
                read.with = Some(new);
                content = self.read(self.ask_of(place, "read", read), until)?;
            }
        }
        // A plugin may also send all it has.
        if let Data::Fields(content) = &mut content
            && let Some(Data::Fields(values)) = content.get_mut("values")
        {
            values.retain(|path, _| paths.contains(path));
        }
        Ok(fields([("values", self.shown(place, &view, &content))]))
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

/// The objects each button for chosen ones can be pressed for.
fn presses_of(
    page: &PageText,
    buttons: &BTreeMap<String, Button>,
    reach: &dyn Fn(Verb, Option<&str>) -> Reach,
) -> Vec<Reach> {
    let is_open =
        |(id, button): &(&String, &Button)| button.closed.is_none() && is_for_chosen(page, id);
    let pressing = |(id, button): (&String, &Button)| {
        let and = |all: Reach, verb| all.and(reach(verb, Some(id)));
        button.needs().fold(reach(Verb::See, None), and)
    };
    buttons.iter().filter(is_open).map(pressing).collect()
}

/// The tables of a page with the columns and the order somebody sees, and whether a column that is
/// searched is hidden from them.
fn seen_tables(
    page: &PageText,
    fields: &BTreeMap<String, Field>,
) -> (Vec<String>, Vec<Column>, Vec<String>, bool) {
    let (tables, mut columns, mut order) = tables_of(page);
    let is_hidden = |column: &Column| !fields.contains_key(&column.path);
    let hides_searched = columns.iter().any(|one| one.search && is_hidden(one));
    columns.retain(|column| !is_hidden(column));
    order.retain(|path| fields.contains_key(path));
    (tables, columns, order, hides_searched)
}

/// What they may change. Where they are limited in two ways, the page says no more than one of them.
fn common(mut all: impl Iterator<Item = Reach>) -> Reach {
    let first = all.next().unwrap_or_default();
    all.fold(
        first,
        |all, one| if all == one { all } else { Reach::default() },
    )
}

/// Those of these values that differ from what is there, if they can be told to a plugin before they
/// are saved: they fit, and give no power.
fn unsaved(
    typed: BTreeMap<String, Data>,
    view: &View,
    content: &Data,
) -> Answer<BTreeMap<String, Data>> {
    let now = content.field("values");
    let mut new = BTreeMap::new();
    let mut wrong = Vec::new();
    for (path, value) in typed {
        let now = now.and_then(|now| now.field(&path));
        let stands = |name: &str| now.and_then(|now| now.field(name));
        if value
            == *stands("stored")
                .or_else(|| stands("value"))
                .unwrap_or(&Data::Null)
        {
            continue;
        }
        let field = view.fields.get(&path).ok_or_else(hidden)?;
        let Some(block) = field.block.as_ref().filter(|_| !field.has_power()) else {
            let text = "What stands here is only sent once it is saved.";
            return Err(Refused::new(Reason::NotAllowed, text));
        };
        let checked = match (&value, block.shape().and_then(|shape| shape.usable())) {
            (Data::Null, _) if block.is_optional() => Ok(()),
            (_, None) => Err("This version does not know what it may be.".to_owned()),
            _ => block.check(&value).map_err(|wrong| format!("{wrong}.")),
        };
        if let Err(text) = checked {
            wrong.push(At::new(0).path(&path).text(text));
        }
        new.insert(path, value);
    }
    if wrong.is_empty() {
        return Ok(new);
    }
    let first = wrong.iter().find_map(|at| at.text.clone());
    let refused = Refused::new(Reason::Invalid, first.unwrap_or_default());
    Err(refused.at_places(wrong))
}

/// The first right somebody lacks to click on something. `lacks` says it for one of them.
fn missing_for(
    id: &str,
    button: &Button,
    fields: &BTreeMap<String, Field>,
    unseen: Option<&String>,
    lacks: &impl Fn(Verb, &str) -> Option<String>,
) -> Option<String> {
    let missing = button.needs().find_map(|verb| lacks(verb, id));
    if missing.is_some() || !button.block.is_export() {
        return missing;
    }
    // Whoever has the file sees every value there is.
    let lacks_to_see = |(path, field): (&String, &Field)| {
        let is_private = field.mark == Mark::Private;
        let private = || is_private.then(|| lacks(Verb::Private, path)).flatten();
        lacks(Verb::See, path).or_else(private)
    };
    unseen
        .cloned()
        .or_else(|| fields.iter().find_map(lacks_to_see))
}

/// What a table is filtered by: one value, or the numbers between two.
fn sieve(path: &str, value: &Data) -> Answer<Where> {
    let Data::Fields(all) = value else {
        return Ok(Where::is(path, value.clone()));
    };
    let end = |name: &str| match all.get(name) {
        None | Some(Data::Null) => Ok(None),
        Some(end) => f64::from_data(end).map(Some).map_err(|_| hidden()),
    };
    let mut between = Where::new(path);
    (between.from, between.to) = (end("from")?, end("to")?);
    let is_known = all
        .keys()
        .all(|name| ["from", "to"].contains(&name.as_str()));
    if is_known && (between.from.is_some() || between.to.is_some()) {
        Ok(between)
    } else {
        // Whoever leaves out what is not understood shows rows nobody has asked for.
        let text = "This server does not know this filter.";
        Err(Refused::new(Reason::NotUnderstood, text))
    }
}

/// Whether a plugin cannot be let choose the rows alone: somebody may not see all of them, or a search
/// would find what is in a column they may not see.
fn is_sifted(view: &View, is_searched: bool) -> bool {
    let is_open = |column: &Column| {
        let field = view.fields.get(&column.path);
        field.is_some_and(|field| field.reach.is_all())
    };
    let hides_columns = view.hides_searched || !view.columns.iter().all(is_open);
    !view.reach.is_all() || is_searched && hides_columns
}

fn sees_plugin(rights: &Rights<'_>, plugin: &str) -> bool {
    let node = format!("soulpanel.see.{plugin}");
    rights.grants(&node, plugin, Of::Any) == Grant::Yes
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
