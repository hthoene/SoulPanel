//! Saves over several plugins (specification 9, architecture 7.2). Everything that can be known before
//! is asked of all plugins before one of them changes anything; from then on each has its own result.
//! A plugin is never sent the same twice: where nobody knows what has happened, it is looked up.

mod apply;
mod judge;
mod settle;

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde_json::json;
use soulkit::command::Sender;
use soulkit::message::{Click, Message, Tone};
use soulkit_api::panel::{At, Change};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;
use soulkit_api::{Reason, Refused, Unknown, Value as _, Version};

use crate::ask::Said;
use crate::data::{Answer, Place, fields, list, plain, random_name, sent, text};
use crate::desk::Desk;
use crate::disk::{Care, Open};

use judge::Manner;
pub use settle::Settled;

/// How long all plugins have to say whether it would work.
const CHECKING: Duration = Duration::from_secs(10);
/// Changes in one save.
const MOST_CHANGES: usize = 100;
/// Letters of the number a browser gives to a save.
const MOST_ID: usize = 64;
/// Saves of one session that run or wait at the same time.
const MOST_RUNNING: usize = 3;
/// Saves whose answers are kept, for whoever has lost the connection.
const MOST_KEPT: usize = 64;
/// Changes a question in the game names. All of them are shown there, so that nothing hides behind
/// others.
const MOST_ASKED: usize = 20;

/// Takes the answer to a question of the browser.
pub type Reply = Box<dyn FnOnce(Data) + Send>;

/// The saves of a session, by the numbers the browser has given them.
#[derive(Default)]
pub struct Saves(Mutex<Kept>);

#[derive(Default)]
struct Kept {
    all: BTreeMap<String, Known>,
    /// Those that are over, the oldest first.
    over: Vec<String>,
}

enum Known {
    /// It runs, and these want to know how it ends.
    Runs(Vec<Reply>),
    Over(Data),
}

impl fmt::Debug for Saves {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Saves({})", self.kept().all.len())
    }
}

impl Saves {
    fn kept(&self) -> MutexGuard<'_, Kept> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Answers with what is known of a save, now or once it is over. Gives the reply back if nothing
    /// is known.
    fn answer(&self, id: &str, reply: Reply) -> Result<(), Reply> {
        let mut kept = self.kept();
        match kept.all.get_mut(id) {
            Some(Known::Runs(waiting)) => waiting.push(reply),
            Some(Known::Over(answer)) => {
                let answer = answer.clone();
                drop(kept);
                reply(answer);
            }
            None => return Err(reply),
        }
        Ok(())
    }

    fn end(&self, id: &str, answer: &Data) {
        let mut kept = self.kept();
        let before = kept.all.insert(id.to_owned(), Known::Over(answer.clone()));
        kept.over.push(id.to_owned());
        if kept.over.len() > MOST_KEPT {
            let oldest = kept.over.remove(0);
            kept.all.remove(&oldest);
        }
        drop(kept);
        if let Some(Known::Runs(waiting)) = before {
            for reply in waiting {
                reply(answer.clone());
            }
        }
    }

    /// Whether one runs, whose plugins may have been sent something.
    pub fn are_running(&self) -> bool {
        self.kept()
            .all
            .values()
            .any(|known| matches!(known, Known::Runs(_)))
    }
}

/// What a save wants of one plugin.
#[derive(Debug)]
struct Part {
    plugin: String,
    /// With the number each change has for the browser.
    changes: Vec<(usize, Change)>,
}

impl Part {
    fn place(&self, change: &Change) -> Place {
        Place {
            plugin: self.plugin.clone(),
            page: change.page.clone(),
            object: change.object.clone(),
        }
    }

    /// Which pages it touches.
    fn pages(&self) -> BTreeSet<&str> {
        self.changes
            .iter()
            .map(|(_, change)| &*change.page)
            .collect()
    }

    fn all(&self) -> Vec<Change> {
        self.changes
            .iter()
            .map(|(_, change)| change.clone())
            .collect()
    }
}

/// The refusal in the answer of a plugin.
pub fn refusal(answer: &Data) -> Refused {
    let word = text(answer, "refused").unwrap_or_default();
    let mut refused = Refused::new(word.into(), text(answer, "text").unwrap_or_default());
    if let Data::Fields(all) = answer {
        let more = all
            .iter()
            .filter(|(name, _)| !matches!(name.as_str(), "refused" | "text"));
        for (name, value) in more {
            refused = refused.with(name, value.clone());
        }
    }
    refused
}

/// The result of one plugin as the browser gets it.
fn result(
    plugin: &str,
    result: &'static str,
    text: impl Into<String>,
) -> Vec<(&'static str, Data)> {
    let mut all = vec![("plugin", plugin.into()), ("result", result.into())];
    let text = text.into();
    if !text.is_empty() {
        all.push(("text", text.into()));
    }
    all
}

/// The same for a refusal: a conflict, or nothing but a no.
fn refused(part: &Part, refused: &Refused) -> Data {
    let is_conflict = refused.reason == Reason::Conflict;
    let word = if is_conflict { "conflict" } else { "refused" };
    let text = if refused.text.is_empty() {
        refused.reason.word()
    } else {
        &refused.text
    };
    let mut all = result(&part.plugin, word, text);
    let places = refused.places().into_iter().filter_map(|at| {
        // Its number among those of this plugin becomes the one among all.
        let (number, _) = part.changes.get(usize::try_from(at.change).ok()?)?;
        let mut place = vec![("change", number_of(*number))];
        place.extend(at.path.clone().map(|path| ("path", path.into())));
        place.extend(at.text.clone().map(|text| ("text", text.into())));
        if is_conflict {
            let mut now = vec![(
                "version",
                at.version.map_or("none".into(), Version::into_data),
            )];
            now.extend(at.value.map(|value| ("value", value)));
            now.extend(at.by.map(|by| ("by", by.into_data())));
            place.push(("now", fields(now)));
        }
        Some(fields(place))
    });
    all.push(("at", Data::List(places.collect())));
    fields(all)
}

fn number_of(number: usize) -> Data {
    Data::Int(i64::try_from(number).unwrap_or(i64::MAX))
}

/// Splits a save by its plugins, in the order they come first.
fn parts(changes: &[Data]) -> Answer<Vec<Part>> {
    if changes.is_empty() || changes.len() > MOST_CHANGES {
        let text = format!("A save has 1 to {MOST_CHANGES} changes. Save them in several steps.");
        return Err(Refused::new(Reason::Limit, text));
    }
    let mut parts = Vec::<Part>::new();
    for (number, change) in changes.iter().enumerate() {
        let plugin = Place::read(change)?.plugin;
        let Data::Fields(mut all) = change.clone() else {
            continue;
        };
        all.remove("plugin");
        let change = Change::read(&Data::Fields(all), Unknown::Refused);
        let change = change.and_then(|change| change.verify().map(|()| change));
        let change = change.map_err(|wrong| {
            let text = format!("SoulPanel on this server cannot do this change: {wrong}.");
            Refused::new(Reason::NotUnderstood, text)
        })?;
        match parts.iter_mut().find(|part| part.plugin == plugin) {
            Some(part) => part.changes.push((number, change)),
            None => parts.push(Part {
                plugin,
                changes: vec![(number, change)],
            }),
        }
    }
    Ok(parts)
}

impl Desk {
    /// Saves, or answers what became of the same save before. Waits for plugins, and for a person in
    /// the game if it gives power: on a thread of its own.
    pub fn save(&self, question: &Data, reply: Reply) {
        let Some(id) = text(question, "id").filter(|id| (1..=MOST_ID).contains(&id.len())) else {
            return reply(sent(Err(Refused::new(
                Reason::NotUnderstood,
                "This save has no number.",
            ))));
        };
        let mut kept = self.saves.kept();
        if kept.all.contains_key(id) {
            drop(kept);
            // It arrived twice, and is done once.
            let _ = self.saves.answer(id, reply);
            return;
        }
        let running = kept
            .all
            .values()
            .filter(|known| matches!(known, Known::Runs(_)))
            .count();
        if running >= MOST_RUNNING {
            drop(kept);
            let text = "Other saves are still running. Wait until they are done.";
            return reply(sent(Err(Refused::new(Reason::Busy, text))));
        }
        if !self.state().saves_left.take(Instant::now()) {
            drop(kept);
            let text = "These were many saves. Wait a few seconds and save again.";
            return reply(sent(Err(Refused::new(Reason::Limit, text))));
        }
        kept.all.insert(id.to_owned(), Known::Runs(vec![reply]));
        drop(kept);
        let answer = sent(self.save_all(id, list(question, "changes")));
        self.saves.end(id, &answer);
    }

    /// Answers what became of a save, once that is known. `not-found`: it never arrived.
    pub fn saved(&self, question: &Data, reply: Reply) {
        let id = text(question, "id").unwrap_or_default();
        if let Err(reply) = self.saves.answer(id, reply) {
            // It may be from before the server was stopped.
            let settled = self.shared.settled(self.owner.who, id);
            let text = "This save has never arrived, so nothing has happened.";
            reply(sent(
                settled.ok_or_else(|| Refused::new(Reason::NotFound, text)),
            ));
        }
    }

    pub(crate) fn work(&self, id: &str, step: &'static str, plugin: Option<&str>) {
        let mut news = vec![
            ("news", "work".into()),
            ("id", id.into()),
            ("step", step.into()),
        ];
        news.extend(plugin.map(|plugin| ("plugin", plugin.into())));
        self.tell(fields(news));
    }

    fn save_all(&self, id: &str, changes: &[Data]) -> Answer {
        let parts = parts(changes)?;
        self.work(id, "checking", None);
        let until = Instant::now() + CHECKING;
        let seen = self.look(&parts, until);
        let judged: Vec<_> = parts
            .iter()
            .zip(&seen)
            .map(|(part, seen)| self.judge(part, seen, Manner::Saves))
            .collect();
        // Rights nobody can check are a no to all of it.
        let absent = judged.iter().find_map(|one| match one {
            Err(refused) if refused.reason == Reason::Offline => Some(refused.clone()),
            _ => None,
        });
        if let Some(absent) = absent {
            return Err(absent);
        }
        let mut refusals: BTreeMap<usize, Refused> = BTreeMap::new();
        let mut asks = Vec::new();
        let mut lines = Vec::new();
        for (at, judged) in judged.into_iter().enumerate() {
            match judged {
                Ok(judged) => {
                    asks.extend(judged.asks);
                    lines.push(judged.lines);
                }
                Err(refused) => {
                    refusals.insert(at, refused);
                }
            }
        }
        if asks.len() > MOST_ASKED {
            let text = format!(
                "{} of these changes give power over the server, and the game asks about {MOST_ASKED} \
                 at once. Save them in several steps.",
                asks.len()
            );
            return Err(Refused::new(Reason::Limit, text));
        }
        if refusals.is_empty() {
            for (at, checked) in self.check(&parts, &seen, until).into_iter().enumerate() {
                match checked {
                    Ok(ask) => asks.extend(ask),
                    Err(refused) => {
                        refusals.insert(at, refused);
                    }
                }
            }
        }
        if !refusals.is_empty() {
            return Ok(nothing_done(&parts, &refusals));
        }
        if !asks.is_empty() {
            if let Err(refused) = self.agree(id, &asks) {
                self.keep_no(id, &parts, &seen, &refused);
                return Err(refused);
            }
            // It may have taken minutes, and rights can be gone since.
            for (part, seen) in parts.iter().zip(&seen) {
                self.judge(part, seen, Manner::Saves)?;
            }
        }
        let orders = self.want(id, &parts, &seen)?;
        let results = self.apply_all(id, &parts, &seen, &orders, &lines);
        Ok(data!({ "plugins": results }))
    }

    /// Asks the person in the game to agree to exactly this.
    fn agree(&self, id: &str, asks: &[Message]) -> Answer<()> {
        self.work(id, "asked", None);
        let minutes = self.shared.settings.get().confirm.valid_minutes;
        let until = Instant::now() + Duration::from_secs(u64::from(minutes) * 60);
        let whom = self.owner.who;
        let said = self
            .shared
            .questions
            .ask(whom, self.number, until, |number| {
                let mut lines = vec![Message::new("ask.title").arg(plain(&self.browser()))];
                lines.extend(asks.iter().cloned());
                let button = |key: &'static str, word: &str| {
                    let command = format!("/soulpanel {word} {number}");
                    Message::new(key)
                        .tone(Tone::Command)
                        .click(Click::Suggest(command))
                };
                lines.push(Message::dotted([
                    button("ask.allow", "allow"),
                    button("ask.refuse", "refuse"),
                ]));
                lines.push(Message::new("ask.hint").tone(Tone::Quiet));
                self.shared.server.tell(whom, lines);
            });
        let text = match said {
            Said::Yes => return Ok(()),
            Said::No => "You have said no in the game. Nothing was changed.".to_owned(),
            Said::Nothing => {
                format!("Nobody agreed in the game within {minutes} minutes. Nothing was changed.")
            }
            Said::Over if self.is_open().is_ok() => {
                "You left the game before you said yes. Nothing was changed.".to_owned()
            }
            Said::Over => "The session is over. Nothing was changed.".to_owned(),
        };
        Err(Refused::new("not-agreed".into(), text))
    }

    /// Keeps what somebody has not agreed to: perhaps it was not them who wanted it.
    fn keep_no(&self, id: &str, parts: &[Part], seen: &[judge::Seen], refused: &Refused) {
        let settings = self.shared.settings.get();
        for (part, seen) in parts.iter().zip(seen) {
            let line = json!({
                "what": "not-agreed", "id": id, "person": self.owner.name,
                "browser": self.browser(), "plugin": part.plugin, "pages": part.pages(),
                "result": "refused",
                "text": format!("{}: not changed, nobody agreed in the game", part.plugin),
                "detail": settle::in_words(&settle::wanted(part, seen)), "why": refused.text,
            });
            let written = self
                .shared
                .disk
                .journal
                .write(line, crate::now(), &settings.log);
            if let Err(error) = written {
                let line = format!("the log cannot be written: {error}");
                self.shared.server.warn(&line);
            }
        }
    }

    /// Writes down what is wanted, before anybody hears of it. The numbers for the plugins.
    fn want(&self, id: &str, parts: &[Part], seen: &[judge::Seen]) -> Answer<Vec<String>> {
        let name = random_name()?;
        let orders: Vec<_> = (1..=parts.len())
            .map(|number| format!("{name}-{number}"))
            .collect();
        let now = crate::now();
        let who = match self.owner.who {
            Sender::Player(player) => Some(player),
            _ => None,
        };
        let opens = parts.iter().zip(seen).zip(&orders);
        let opens: Vec<_> = opens
            .map(|((part, seen), order)| Open {
                order: order.clone(),
                id: id.to_owned(),
                who,
                person: self.owner.name.clone(),
                plugin: part.plugin.clone(),
                at: now,
                wanted: settle::wanted(part, seen),
                care: Care::Runs,
            })
            .collect();
        let disk = &self.shared.disk;
        // First what the next start looks at: so every line of the log that wants something gets its
        // end, wherever the server is killed.
        let write = || {
            disk.opens.add(&opens)?;
            let settings = self.shared.settings.get();
            for open in &opens {
                let line = json!({
                    "what": "wanted", "id": id, "order": open.order, "person": open.person,
                    "browser": self.browser(), "plugin": open.plugin, "wanted": open.wanted,
                });
                disk.journal.write(line, now, &settings.log)?;
            }
            Ok(())
        };
        write().map_err(|error: std::io::Error| {
            // Nobody has heard of it. If this fails as well, the next start finds nothing changed.
            let orders: Vec<_> = orders.iter().map(String::as_str).collect();
            let _ = disk.opens.close(&orders);
            self.shared
                .server
                .warn(&format!("the log cannot be written: {error}"));
            let text =
                "SoulPanel cannot write its log, so nothing was changed. The console says more.";
            Refused::new(Reason::NotSaved, text)
        })?;
        Ok(orders)
    }
}

/// The answer if one plugin has said no before anything was sent.
fn nothing_done(parts: &[Part], refusals: &BTreeMap<usize, Refused>) -> Data {
    let names: Vec<_> = refusals
        .keys()
        .filter_map(|at| Some(&*parts.get(*at)?.plugin))
        .collect();
    let text = format!("Not changed, because {} has refused.", names.join(", "));
    let one = |(at, part): (usize, &Part)| match refusals.get(&at) {
        Some(no) => refused(part, no),
        None => fields(result(&part.plugin, "refused", &*text)),
    };
    data!({ "plugins": parts.iter().enumerate().map(one).collect::<Vec<_>>() })
}

/// The place of a refusal in a change of one plugin.
fn at(change: usize, path: Option<&str>, text: impl Into<String>) -> At {
    let at = At::new(change).text(text);
    match path {
        Some(path) => at.path(path),
        None => at,
    }
}
