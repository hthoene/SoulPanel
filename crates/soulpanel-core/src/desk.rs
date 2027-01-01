//! What a browser asks and what it is answered. One desk for each session; several questions may be at
//! work at the same time, each on a thread of its caller.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Instant;

use soulkit::command::Sender;
use soulkit::message::Message;
use soulkit_api::panel::{self, Asked, Asks, Person};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::{self, Uuid, data};
use soulkit_api::{Reason, Refused, Value as _};

use crate::Shared;
use crate::data::{Answer, Place, count, fields, hidden, no_answer, nothing, sum, text};
use crate::files::{Files, Way as Going};
use crate::guests::Invited;
use crate::limit::Bucket;
use crate::pages::{Described, OTHERS};
use crate::refusal::{self, Refusal};
use crate::rights::{For, Grant, INVITE, Known, Of, Rights, Verb, page_name, way};
use crate::roles::{ADMIN, Role, Roles};
use crate::save::Saves;
use crate::server::{Ask, Away, Offers};
use crate::session::Over;
use crate::settings::fits;

/// Until when somebody waits for the answer of this function that is asked for now. Several plugins that
/// are asked side by side have that time together.
pub fn answer_by(function: &str) -> Instant {
    Instant::now() + panel::patience(function)
}

/// Who a session belongs to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Owner {
    /// The player, or the console.
    pub who: Sender,
    /// Their name.
    pub name: String,
    /// Somebody they have invited, whose session it is. The rights still come from them.
    pub guest: Option<Guest>,
}

/// Somebody without an account of the game.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Guest {
    /// What the invitation calls them.
    pub name: String,
    /// Their role.
    pub role: String,
}

impl Owner {
    /// The name of whoever sits at the browser.
    pub fn shown(&self) -> &str {
        self.guest.as_ref().map_or(&self.name, |guest| &guest.name)
    }

    /// Who has invited them.
    pub fn inviter(&self) -> Option<&str> {
        self.guest.as_ref().map(|_| &*self.name)
    }

    /// Their name with whoever has invited them, for the game.
    pub fn full_name(&self) -> Message {
        match self.inviter() {
            Some(by) => Message::new("guest.of").arg(self.shown()).arg(by),
            None => Message::text(self.name.clone()),
        }
    }

    /// The player whose rights count. `None`: the console.
    pub const fn player(&self) -> Option<u128> {
        match self.who {
            Sender::Player(player) => Some(player),
            _ => None,
        }
    }
}

/// What a session reaches at most.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Scope {
    /// Only this plugin.
    pub plugin: Option<String>,
    /// Only this page of it.
    pub page: Option<String>,
}

impl Scope {
    pub(crate) fn has_plugin(&self, plugin: &str) -> bool {
        self.plugin.as_deref().is_none_or(|only| only == plugin)
    }

    pub(crate) fn has(&self, plugin: &str, page: &str) -> bool {
        self.has_plugin(plugin) && self.page.as_deref().is_none_or(|only| only == page)
    }
}

/// Tells the browser something it has not asked for. Does not wait.
pub type Way = Box<dyn Fn(Data) + Send + Sync>;

/// Answers the questions of one session.
pub struct Desk {
    pub(crate) shared: Arc<Shared>,
    /// The number of the session.
    pub(crate) number: u32,
    pub(crate) owner: Owner,
    pub(crate) scope: Scope,
    way: Arc<Way>,
    /// The roles as they were when the session began.
    roles: Arc<Roles>,
    state: Arc<Mutex<State>>,
    pub(crate) saves: Saves,
    pub(crate) files: Files,
    is_closed: AtomicBool,
    is_looking: AtomicBool,
}

/// A plugin, and its pages or why it has none.
pub(crate) type Said = (Offers, Result<Arc<Described>, Message>);

/// Bytes of the name of a language, as in the greeting.
const LANGUAGE: usize = 35;

/// What a desk remembers.
#[derive(Debug)]
pub(crate) struct State {
    known: Known,
    /// How the browser calls itself.
    browser: String,
    language: Option<String>,
    /// Whether the page knows proposals.
    pub can_propose: bool,
    /// What somebody looks at, and a digest of what they see there.
    pub open: BTreeMap<Place, String>,
    /// What the plugins have said last of their pages.
    pub plugins: BTreeMap<String, Arc<Described>>,
    /// Plugins that were late to say that. They get more time the next time.
    pub slow: BTreeSet<String>,
    /// Plugins whose late answer the browser is told of when it comes.
    awaited: BTreeSet<String>,
    /// Pages as their plugins describe them.
    pub pages: BTreeMap<(String, String), Data>,
    /// Values that count after a restart, with what they are called.
    pub waiting: BTreeMap<(Place, String), String>,
    pub saves_left: Bucket,
}

impl State {
    /// Takes the language for texts of plugins, and says whether it is another one. What is too long
    /// for a language is none.
    fn speaks(&mut self, language: &str) -> bool {
        let language = Some(language).filter(|language| (1..=LANGUAGE).contains(&language.len()));
        let is_new = self.language.as_deref() != language;
        self.language = language.map(str::to_owned);
        is_new
    }

    /// What plugins have said of their pages is not true any more, or in another language.
    fn forget_pages(&mut self) {
        self.plugins.clear();
        self.slow.clear();
        self.awaited.clear();
        self.pages.clear();
    }
}

impl fmt::Debug for Desk {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Desk({} of {})", self.number, self.owner.name)
    }
}

impl Desk {
    /// A desk nobody sits at yet.
    pub fn new(shared: Arc<Shared>, number: u32, owner: Owner, scope: Scope, way: Way) -> Self {
        let saves = f64::from(shared.settings.get().limits.saves_a_minute);
        Self {
            number,
            owner,
            scope,
            way: Arc::new(way),
            roles: shared.roles(),
            state: Arc::new(Mutex::new(State {
                known: Known::default(),
                browser: String::new(),
                language: None,
                can_propose: false,
                open: BTreeMap::new(),
                plugins: BTreeMap::new(),
                slow: BTreeSet::new(),
                awaited: BTreeSet::new(),
                pages: BTreeMap::new(),
                waiting: BTreeMap::new(),
                saves_left: Bucket::new(saves.min(10.0), saves / 60.0, Instant::now()),
            })),
            saves: Saves::default(),
            files: Files::default(),
            is_closed: AtomicBool::new(false),
            is_looking: AtomicBool::new(false),
            shared,
        }
    }

    /// A desk without a browser, for what somebody does in the game, or to see what they may.
    pub fn aside(shared: &Arc<Shared>, owner: Owner) -> Self {
        Self::new(
            Arc::clone(shared),
            0,
            owner,
            Scope::default(),
            Box::new(|_| {}),
        )
    }

    /// The number of its session.
    pub const fn number(&self) -> u32 {
        self.number
    }

    /// Who it belongs to.
    pub const fn owner(&self) -> &Owner {
        &self.owner
    }

    pub(crate) fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A browser sits down at it. Nothing is open there yet.
    /// `can`: what its page can do.
    pub fn opened(&self, browser: &str, language: &str, can: &[String]) {
        let mut state = self.state();
        state.can_propose = can.iter().any(|can| can == "proposals-1");
        browser.clone_into(&mut state.browser);
        state.open.clear();
        if state.speaks(language) {
            state.forget_pages();
        }
    }

    /// Its person wants to read another language from now on.
    pub fn speaks(&self, language: &str) {
        if self.state().speaks(language) {
            self.plugins_changed();
        }
    }

    /// Nobody sits at it any more, and with that nobody may do anything. A plugin that is at work on a
    /// change is not stopped.
    pub fn close(&self) {
        self.is_closed.store(true, Ordering::Release);
    }

    /// Refuses whatever comes after the end of the session.
    pub(crate) fn is_open(&self) -> Answer<()> {
        if self.is_closed.load(Ordering::Acquire) {
            Err(Refusal::new("over".into(), Message::new("page.over")))
        } else {
            Ok(())
        }
    }

    /// A message in the language of the page. The one place that knows it.
    pub(crate) fn words(&self, message: &Message) -> String {
        let language = self.state().language.clone();
        self.shared.server.words(message, language.as_deref())
    }

    /// A refusal as this page reads it.
    pub(crate) fn told(&self, refusal: &Refusal) -> Refused {
        refusal.told(&|message| self.words(message))
    }

    /// An answer or a refusal as it goes to the browser.
    pub fn sent(&self, answer: Answer) -> Data {
        refusal::sent(answer, &|message| self.words(message))
    }

    /// How the browser calls itself.
    pub(crate) fn browser(&self) -> String {
        self.state().browser.clone()
    }

    pub(crate) fn tell(&self, news: Data) {
        (self.way)(news);
    }

    /// Until when these may say which pages they have: longer if one of them was late before.
    pub(crate) fn patient(&self, offers: &[Offers], until: Instant) -> Instant {
        let state = self.state();
        if offers.iter().any(|one| state.slow.contains(&one.plugin)) {
            until.max(answer_by("page"))
        } else {
            until
        }
    }

    /// What counts of a plugin that is late to say which pages it has. What it has said before still
    /// holds: it would have told of a change.
    pub(crate) fn late(&self, offers: Offers, is_busy: bool) -> Said {
        let known = self.known_plugin(&offers.plugin);
        if let Some(known) = known.filter(|known| known.offers == offers) {
            return (offers, Ok(known));
        }
        self.hears_from(&offers.plugin, is_busy);
        (offers, Err(Message::new("plugin.state.late")))
    }

    /// Has the browser ask again once a plugin is free that could not say which pages it has. `is_busy`:
    /// it was not even asked. One that needs too long each time is not asked over and over.
    fn hears_from(&self, plugin: &str, is_busy: bool) {
        let mut state = self.state();
        let is_first = state.slow.insert(plugin.to_owned());
        if !(is_busy || is_first) || !state.awaited.insert(plugin.to_owned()) {
            return;
        }
        drop(state);
        let (state, way) = (Arc::clone(&self.state), Arc::clone(&self.way));
        let name = plugin.to_owned();
        let then = move || {
            let mut state = state.lock().unwrap_or_else(PoisonError::into_inner);
            state.awaited.remove(&name);
            let is_known = state.plugins.contains_key(&name);
            drop(state);
            if !is_known {
                way(data!({ "news": "pages" }));
            }
        };
        self.shared.server.when_free(plugin, Box::new(then));
    }

    /// Whether its person may do nothing any more, so that it has to end. Asks the server.
    pub fn has_lost(&self) -> bool {
        let state = self.state();
        let plugins: Vec<_> = state.plugins.values().cloned().collect();
        drop(state);
        let pages = plugins.iter().flat_map(|described| {
            let pages = described.said.pages.iter();
            pages.map(|page| (described.offers.plugin.as_str(), page.id.as_str()))
        });
        let pages: Vec<_> = pages
            .filter(|(plugin, page)| self.scope.has(plugin, page))
            .collect();
        let node = |(plugin, page): &(&str, &str)| Verb::See.node(plugin, page, None);
        let nodes = pages.iter().map(node).collect();
        let lost = self.rights(&nodes, For::Showing, |rights| {
            let sees = |page: &(&str, &str)| {
                rights.grants(&node(page), &page_name(page.0, page.1), Of::Any) == Grant::Yes
            };
            !pages.is_empty() && !pages.iter().any(sees)
        });
        // Of whoever is not in the game nothing new is known.
        lost.unwrap_or(false) || self.is_known_to_have_lost()
    }

    /// Asks for the rights to everything there is, each page and each value: so that is what this
    /// session has at most, however rights change later. Waits for the plugins, so not on a tick.
    /// Whether there is anything to open.
    pub fn learn(&self) -> bool {
        self.describe(None, answer_by("describe"));
        let nodes = self.everything(answer_by("describe"));
        // Whether they are lost already is what `has_lost` finds out.
        let _ = self.rights(&nodes, For::Showing, |_| ());
        !self.has_lost()
    }

    /// Rights of its person have changed: what comes new does not count here.
    pub fn freeze(&self) {
        self.state().known.freeze();
    }

    /// What is known of their rights, to go on after a restart.
    pub(crate) fn known(&self) -> Known {
        self.state().known.clone()
    }

    /// Whether that is different, by another stamp.
    pub(crate) fn stamp(&self) -> (u64, bool, Option<bool>) {
        self.state().known.stamp()
    }

    /// Goes on with it.
    pub(crate) fn go_on(&self, known: Known) {
        self.state().known = known;
    }

    /// Stands for the roles its session began with.
    pub(crate) fn roles_digest(&self) -> String {
        self.roles.digest()
    }

    /// The sessions this person may see: their own with those of their guests, or all.
    fn sessions(&self) -> Answer {
        if self.owner.guest.is_some() {
            return Err(hidden());
        }
        let sees_all = self.holds(OTHERS, For::Showing).unwrap_or(false);
        let mut all = self.shared.sessions.list();
        all.retain(|one| sees_all || one.owner.who == self.owner.who);
        let one = |one: crate::Listed| {
            let kind = match (&one.owner.guest, one.owner.player()) {
                (Some(_), _) => "guest",
                (None, Some(_)) => "player",
                (None, None) => "console",
            };
            let mut all = vec![
                ("id", one.number.into_data()),
                ("person", one.owner.shown().into()),
                ("kind", kind.into()),
                ("since", one.since.into_data()),
                (
                    "here",
                    one.browser
                        .as_ref()
                        .is_some_and(|browser| browser.is_here)
                        .into(),
                ),
                ("can-end", true.into()),
            ];
            all.extend(one.owner.inviter().map(|by| ("by", by.into())));
            if let Some(browser) = one.browser {
                all.push(("browser", browser.name.into()));
                all.push(("sign", browser.sign.into()));
            }
            if one.number == self.number {
                all.push(("this", true.into()));
            }
            fields(all)
        };
        Ok(data!({ "sessions": all.into_iter().map(one).collect::<Vec<_>>() }))
    }

    /// Ends one of them. That takes something away, so their own ones end also while they are not in
    /// the game.
    fn end_session(&self, question: &Data) -> Answer {
        let number = count(question, "session").and_then(|number| u32::try_from(number).ok());
        let all = self.shared.sessions.list();
        let one = all.iter().find(|one| Some(one.number) == number);
        let one = one
            .filter(|_| self.owner.guest.is_none())
            .ok_or_else(hidden)?;
        if one.owner.who != self.owner.who && !self.holds(OTHERS, For::Changing)? {
            return Err(hidden());
        }
        let over = if one.number == self.number {
            Over::Browser
        } else {
            Over::Game
        };
        self.shared.sessions.end(one.number, over);
        Ok(Data::Fields(BTreeMap::new()))
    }

    /// The same as far as it is known already, without asking.
    pub fn is_known_to_have_lost(&self) -> bool {
        self.state().known.has_lost()
    }

    /// Finds out what the person may do of this and hands it to `then`.
    pub(crate) fn rights<T>(
        &self,
        nodes: &BTreeSet<String>,
        is_for: For,
        then: impl FnOnce(&Rights<'_>) -> T,
    ) -> Answer<T> {
        self.is_open()?;
        let now = self.shared.roles();
        let roles = [&*self.roles, &*now];
        let guest = self.owner.guest.as_ref().map(|guest| &*guest.role);
        let Some(player) = self.owner.player() else {
            return Ok(then(&Rights::new(None, roles, guest)));
        };
        let level = self.shared.settings.get().rights.level();
        let asked = Known::asked(nodes, &self.roles);
        let server = &self.shared.server;
        let names: Vec<_> = asked.iter().map(String::as_str).collect();
        let standing = server.standing(player, &names);
        let away = standing.is_none().then(|| server.away(player, &names));
        let mut state = self.state();
        let away = || {
            away.unwrap_or(Away {
                is_operator: true,
                may_join: true,
                denied: Vec::new(),
            })
        };
        let inviter = self.owner.inviter();
        state
            .known
            .take(&asked, standing, level, is_for, inviter, away)
            .map_err(|unsure| Refusal::new(Reason::Offline, unsure.message(inviter)))?;
        Ok(then(&Rights::new(Some(&state.known), roles, guest)))
    }

    /// What this person lacks to give somebody a role: the right, and the objects they have it for if
    /// not for all the role has.
    pub fn lacks(&self, role: &Role) -> Answer<Vec<(String, Vec<String>)>> {
        let nodes = self.everything(answer_by("describe"));
        self.rights(&nodes, For::Changing, |rights| {
            let mut all = Vec::<(String, Vec<String>)>::new();
            for node in &nodes {
                let page: Vec<_> = node.split('.').skip(2).take(2).collect();
                let page = page.join(".");
                let wanted = role.grants(node, &page, Of::Any);
                let is_said = all
                    .iter()
                    .any(|(said, _)| way(node).any(|step| step == said));
                if wanted == Grant::No || is_said {
                    continue;
                }
                if rights.grants(node, &page, Of::Any) < wanted {
                    all.push((node.clone(), Vec::new()));
                } else if let Some(only) = rights.reach(node, &page).lacks(role.limit(&page)) {
                    all.push((node.clone(), only));
                }
            }
            all
        })
    }

    /// The guests this person has invited, or all of them.
    fn guests(&self) -> Answer {
        if !self.holds(INVITE, For::Showing)? {
            return Err(hidden());
        }
        let sees_all = self.holds(OTHERS, For::Showing)?;
        let mut all = self.shared.guests.list();
        all.retain(|guest| sees_all || guest.is_by(self.owner.who));
        let one = |guest: Invited| {
            data!({
                "id": guest.name.clone(), "name": guest.name.clone(), "by": guest.by_name.clone(),
                "role": guest.role.clone(), "until": guest.until.into_data(),
                "state": self.shared.where_is(&guest).word(),
            })
        };
        Ok(data!({ "guests": all.into_iter().map(one).collect::<Vec<_>>() }))
    }

    /// Whether they have a right that is no place in the panel, such as that for the log.
    pub(crate) fn holds(&self, node: &str, is_for: For) -> Answer<bool> {
        self.rights(&[node.to_owned()].into(), is_for, |rights| {
            rights.holds(node)
        })
    }

    /// By what they are here, in a word or two.
    pub(crate) fn role(&self) -> Message {
        if let Some(guest) = &self.owner.guest {
            return Message::text(guest.role.clone());
        }
        if self.owner.player().is_none() {
            return Message::new("role.console");
        }
        let state = self.state();
        let held = state.known.roles(&self.roles);
        match &held[..] {
            [] => Message::new("role.player"),
            all if all.contains(&ADMIN) => Message::new("role.operator"),
            all => Message::text(all.join(", ")),
        }
    }

    /// Who asks, as the plugins are told.
    pub(crate) fn asked(&self) -> Asked {
        let mut by = match self.owner.player() {
            Some(player) => Person::player(Uuid::from_u128(player), &self.owner.name),
            None => Person::new(Asks::Console),
        };
        if let Some(guest) = &self.owner.guest {
            by = Person::new(Asks::Guest);
            by.name = Some(guest.name.clone());
            by.r#for = Some(self.owner.name.clone());
        }
        let mut asked = Asked::by(by);
        asked.language.clone_from(&self.state().language);
        asked
    }

    /// Asks one plugin after the other, or several at once.
    pub(crate) fn call(&self, asks: Vec<Ask>, until: Instant) -> Vec<sdk::Result<Data>> {
        self.shared.server.call(asks, until)
    }

    /// Asks a plugin something that changes nothing.
    pub(crate) fn read(&self, ask: Ask, until: Instant) -> Answer {
        let plugin = ask.plugin.clone();
        let answer = self.call(vec![ask], until).pop();
        self.given(&plugin, answer.unwrap_or_else(|| Err(nothing())))
    }

    /// What a plugin has answered to something that changes nothing.
    pub(crate) fn given(&self, plugin: &str, answer: sdk::Result<Data>) -> Answer {
        match answer {
            Ok(answer) if answer.field("refused").is_none() => Ok(answer),
            Ok(refused) => Err(crate::save::refusal(&refused)),
            Err(error) => match error.code() {
                sdk::ErrorCode::NotFound | sdk::ErrorCode::Disabled => Err(Refusal::new(
                    Reason::Off,
                    Message::new("plugin.off").arg(plugin),
                )),
                sdk::ErrorCode::Unclear | sdk::ErrorCode::Busy => Err(no_answer(plugin)),
                _ => {
                    self.shared
                        .server
                        .warn(&format!("{plugin} cannot answer the panel: {error}"));
                    let text = Message::new("plugin.mistake").arg(plugin);
                    Err(Refusal::new("failed".into(), text))
                }
            },
        }
    }

    /// Whether a plugin is offered here at all.
    pub(crate) fn is_offered(&self, plugin: &str) -> bool {
        self.scope.has_plugin(plugin) && !fits(&self.shared.settings.get().plugins.off, plugin)
    }

    /// Answers a question, except for those that change something and `saved`, `leave`, `drop` and `end`,
    /// which the session takes. Waits for plugins.
    pub fn answer(&self, question: &Data) -> Data {
        let until = answer_by("read");
        self.sent(match text(question, "ask").unwrap_or_default() {
            "start" => self.start(answer_by("describe")),
            "page" => Place::read(question).and_then(|place| self.page(&place, question, until)),
            "list" => Place::read(question).and_then(|place| self.list(&place, question, until)),
            "options" => {
                Place::read(question).and_then(|place| self.options(&place, question, until))
            }
            "find" => Ok(self.find(text(question, "text").unwrap_or_default(), until)),
            "sessions" => self.sessions(),
            "guests" => self.guests(),
            "end-session" => self.end_session(question),
            "log" => self.log(question),
            "orders" => self.orders(),
            "cancel" => self.cancel(question),
            "read" => {
                Place::read(question).and_then(|place| self.read_some(&place, question, until))
            }
            "import" => self.file(Going::In, question, until),
            "export" => self.file(Going::Out, question, until),
            "settings" => self.settings(question),
            "proposals" => self.proposals(),
            "proposal" => self.proposal(question, until),
            // A newer site has asked although we have not named the ability.
            _ => Err(Refusal::new(
                Reason::NotUnderstood,
                Message::new("page.older"),
            )),
        })
    }

    /// Nobody looks at this any more.
    pub fn leave(&self, question: &Data) {
        if let Ok(place) = Place::read(question) {
            self.state().open.remove(&place);
        }
    }

    /// The key for what the browser keeps: the same for the same person, also with the next link, and of
    /// no use to anybody who has only the browser. The browser's key is another one in each session.
    pub(crate) fn keep(&self) -> Answer {
        let secret = self.shared.disk.secret().map_err(|error| {
            self.shared
                .server
                .warn(&format!("secret.key cannot be used: {error}"));
            Refusal::new("failed".into(), Message::new("page.console"))
        })?;
        let mut who = self
            .owner
            .player()
            .map_or(Vec::new(), |player| player.to_be_bytes().to_vec());
        if let Some(guest) = &self.owner.guest {
            who.extend([b"guest", guest.name.as_bytes()].concat());
        }
        let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &secret);
        Ok(Data::bytes(ring::hmac::sign(&key, &who).as_ref()))
    }

    /// Something has changed in a plugin: a page or an object of it, by its event.
    pub fn changed(&self, plugin: &str, news: &Data) {
        let Some(page) = text(news, "page") else {
            return;
        };
        let page = Place {
            plugin: plugin.to_owned(),
            page: page.to_owned(),
            object: None,
        };
        let object = text(news, "object").map(str::to_owned);
        let place = Place {
            object,
            ..page.clone()
        };
        if place.object.is_some() {
            self.look_at(&page, true);
        }
        self.look_at(&place, true);
    }

    /// Whether somebody looks at anything.
    pub fn is_used(&self) -> bool {
        !self.state().open.is_empty()
    }

    /// Reads everything again that somebody looks at: a plugin need not tell of its changes. Looks
    /// also what became of saves that were not on the disk when they ended. Does
    /// nothing while an earlier look still waits.
    pub fn refresh(&self) {
        if self.is_looking.swap(true, Ordering::AcqRel) {
            return;
        }
        let open: Vec<_> = self.state().open.keys().cloned().collect();
        for place in open {
            self.look_at(&place, false);
        }
        self.shared.settle();
        self.is_looking.store(false, Ordering::Release);
    }

    /// Tells the browser what is different at a place, if somebody looks at it. `is_told`: its
    /// plugin has said that something is.
    fn look_at(&self, place: &Place, is_told: bool) {
        let Some(before) = self.state().open.get(place).cloned() else {
            return;
        };
        let mut is_certain = false;
        let (seen, news) = match self.content(place, answer_by("read")) {
            Ok(Content::Rows { rows, is_ordered }) => {
                // Whoever puts them in order has all of them, and only the first are compared here.
                is_certain = is_told && is_ordered;
                (rows_digest(&rows), rows_changed())
            }
            Ok(Content::Values(mut values)) => {
                let seen = digest_of_values(&values);
                values.push(("news", "changed".into()));
                (seen, values)
            }
            Err(refused) if refused.is(&Reason::NotFound) && place.object.is_some() => {
                (String::new(), vec![("news", "gone".into())])
            }
            // The next question gets the truth.
            Err(_) => return,
        };
        if seen == before && !is_certain {
            return;
        }
        let mut state = self.state();
        // Nobody looks at it any more by now.
        let Some(known) = state.open.get_mut(place) else {
            return;
        };
        *known = seen;
        drop(state);
        self.tell(place.with(news));
    }

    /// Plugins have come or gone.
    pub fn plugins_changed(&self) {
        self.state().forget_pages();
        self.tell(data!({ "news": "pages" }));
    }

    pub(crate) fn ask_of(
        &self,
        place: &Place,
        function: &'static str,
        request: impl soulkit_api::Value,
    ) -> Ask {
        Ask {
            plugin: place.plugin.clone(),
            function,
            request: self.asked().sign(request),
        }
    }

    pub(crate) fn known_plugin(&self, plugin: &str) -> Option<Arc<Described>> {
        self.state().plugins.get(plugin).cloned()
    }

    /// What is refused if somebody asks for a page outside of what this session reaches.
    pub(crate) fn within(&self, place: &Place) -> Answer<()> {
        if self.is_offered(&place.plugin) && self.scope.has(&place.plugin, &place.page) {
            Ok(())
        } else {
            Err(hidden())
        }
    }
}

/// What is at a place.
pub(crate) enum Content {
    /// The first rows of a table, and whether people put its objects in order.
    Rows { rows: Data, is_ordered: bool },
    /// Values, and what belongs to them.
    Values(Vec<(&'static str, Data)>),
}

pub(crate) fn rows_digest(rows: &Data) -> String {
    sum(&[&rows.encode().unwrap_or_default()])
}

pub(crate) fn digest_of_values(all: &[(&'static str, Data)]) -> String {
    let part = |name: &str| all.iter().find(|(is, _)| *is == name);
    let parts = ["values", "version"].map(|name| {
        let part = part(name).and_then(|(_, part)| part.encode().ok());
        part.unwrap_or_default()
    });
    sum(&[&parts[0], &parts[1]])
}

/// The page asks for its rows again if somebody wants to see them.
fn rows_changed() -> Vec<(&'static str, Data)> {
    vec![
        ("news", "rows".into()),
        ("paths", Data::List(Vec::new())),
        ("rows", Data::List(Vec::new())),
        ("order", true.into()),
    ]
}

/// Text as an answer has it.
pub(crate) fn texts(all: impl IntoIterator<Item = impl Into<String>>) -> Data {
    Data::List(all.into_iter().map(|one| one.into().into_data()).collect())
}
