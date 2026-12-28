//! Saves over several plugins (specification 9, architecture 7.2). Everything that can be known before
//! is asked of all plugins before one of them changes anything; from then on each has its own result.
//! A plugin is never sent the same twice: where nobody knows what has happened, it is looked up.

mod agree;
mod apply;
mod chosen;
mod judge;
mod press;
mod proposals;
mod settle;
mod undo;

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use soulkit::message::Message;
use soulkit_api::panel::Change;
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;
use soulkit_api::{Reason, Refused, Unknown, Value as _, Version};

use crate::data::{Answer, Place, fields, list, plain, random_name, text};
use crate::desk::Desk;
use crate::disk::{Care, Open, Proposal};
use crate::record;
use crate::refusal::Refusal;

use agree::No;
pub use judge::Seen;
use judge::{Manner, touched};
pub use press::Orders;
pub use proposals::Head;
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

/// Letters of what was refused, in the log.
const MOST_DETAIL: usize = 500;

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

/// A save at work.
#[derive(Clone, Copy, Debug)]
struct Job<'a> {
    /// The number its browser has given it.
    id: &'a str,
    cause: Cause<'a>,
}

/// Why something is changed.
#[derive(Clone, Copy, Debug)]
enum Cause<'a> {
    /// Somebody has typed it.
    Typed,
    /// They take these back.
    Undo(&'a [u64]),
    /// They agree to what is proposed there.
    Proposal(&'a Proposal),
}

impl Cause<'_> {
    /// The same for the log, behind what has happened.
    fn behind(self, says: Message) -> Message {
        match self {
            Self::Typed => says,
            Self::Undo(numbers) => {
                let numbers: Vec<_> = numbers.iter().map(u64::to_string).collect();
                let back = Message::new("done.takes-back").arg(says);
                back.arg(numbers.join(", "))
            }
            Self::Proposal(one) => Message::new("done.of-proposal")
                .arg(says)
                .arg(one.number)
                .arg(&*one.person),
        }
    }
}

/// What a save wants of one plugin.
#[derive(Debug)]
pub struct Part {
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

    /// What it is about, as the log has it.
    fn places(&self, seen: &Seen) -> serde_json::Value {
        let one = |(_, change): &'_ (usize, Change)| {
            let paths: BTreeSet<_> = touched(change).map(|(path, _)| path.clone()).collect();
            (change.page.clone(), change.object.clone(), paths)
        };
        let all: Vec<_> = self.changes.iter().map(one).collect();
        let all = all.iter().map(|(page, object, paths)| {
            let paths = paths.iter().map(String::as_str).collect();
            (&**page, object.as_deref(), paths)
        });
        record::places(seen, all)
    }

    fn all(&self) -> Vec<Change> {
        self.changes
            .iter()
            .map(|(_, change)| change.clone())
            .collect()
    }
}

/// The refusal in the answer of a plugin.
pub fn refusal(answer: &Data) -> Refusal {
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
    refused.into()
}

/// The result of one plugin as the browser gets it.
fn result(plugin: &str, result: &'static str, text: String) -> Vec<(&'static str, Data)> {
    let mut all = vec![("plugin", plugin.into()), ("result", result.into())];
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
    let mut all = result(&part.plugin, word, text.to_owned());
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
        let text = Message::new("save.many").arg(MOST_CHANGES);
        return Err(Refusal::new(Reason::Limit, text));
    }
    let read = |change: &Data| {
        let plugin = Place::read(change)?.plugin;
        let mut all = match change.clone() {
            Data::Fields(all) => all,
            _ => BTreeMap::new(),
        };
        all.remove("plugin");
        let change = Change::read(&Data::Fields(all), Unknown::Refused);
        let change = change.and_then(|change| change.verify().map(|()| change));
        let change = change.map_err(|wrong| {
            let text = Message::new("save.unknown-change").arg(wrong.message());
            Refusal::new(Reason::NotUnderstood, text)
        })?;
        Ok((plugin, change))
    };
    Ok(joined(
        changes.iter().map(read).collect::<Answer<Vec<_>>>()?,
    ))
}

/// The same for changes that are known already.
fn joined(changes: Vec<(String, Change)>) -> Vec<Part> {
    let mut parts = Vec::<Part>::new();
    for (number, (plugin, change)) in changes.into_iter().enumerate() {
        match parts.iter_mut().find(|part| part.plugin == plugin) {
            Some(part) => part.changes.push((number, change)),
            None => parts.push(Part {
                plugin,
                changes: vec![(number, change)],
            }),
        }
    }
    parts
}

impl Desk {
    /// Does what changes something: `save`, `propose`, `decide`, `undo` or `do`. Or answers what became of the
    /// same before. Waits for plugins, and for a person in the game if it gives power: on a thread of
    /// its own.
    pub fn save(&self, question: &Data, reply: Reply) {
        let Some(id) = text(question, "id").filter(|id| (1..=MOST_ID).contains(&id.len())) else {
            let text = Message::new("save.no-number");
            return reply(self.sent(Err(Refusal::new(Reason::NotUnderstood, text))));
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
            let text = Message::new("save.busy");
            return reply(self.sent(Err(Refusal::new(Reason::Busy, text))));
        }
        if !self.state().saves_left.take(Instant::now()) {
            drop(kept);
            let text = Message::new("save.too-often");
            return reply(self.sent(Err(Refusal::new(Reason::Limit, text))));
        }
        kept.all.insert(id.to_owned(), Known::Runs(vec![reply]));
        drop(kept);
        let job = Job {
            id,
            cause: Cause::Typed,
        };
        let changes = || parts(list(question, "changes"));
        let answer = self.sent(match text(question, "ask").unwrap_or_default() {
            "propose" => changes().and_then(|parts| {
                self.propose(job, &parts, text(question, "why").unwrap_or_default())
            }),
            "decide" => self.decide(id, question),
            "undo" => self.undo(id, question),
            "do" => self.press(job, question),
            _ => changes().and_then(|parts| self.save_all(job, &parts)),
        });
        self.saves.end(id, &answer);
    }

    /// Answers what became of a save, once that is known. `not-found`: it never arrived.
    pub fn saved(&self, question: &Data, reply: Reply) {
        let id = text(question, "id").unwrap_or_default();
        if let Err(reply) = self.saves.answer(id, reply) {
            // It may be from before the server was stopped.
            let settled = self.shared.settled(self.owner.who, id);
            let settled = settled.map(|all| {
                let one = |(plugin, word, says): &settle::Settling| {
                    fields(result(plugin, word, self.words(says)))
                };
                data!({ "plugins": all.iter().map(one).collect::<Vec<_>>() })
            });
            let settled = settled.or_else(|| self.proposed(id));
            let never = || Refusal::new(Reason::NotFound, Message::new("save.never"));
            reply(self.sent(settled.ok_or_else(never)));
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

    fn save_all(&self, job: Job<'_>, parts: &[Part]) -> Answer {
        let id = job.id;
        self.work(id, "checking", None);
        let until = Instant::now() + CHECKING;
        let seen = self.look(parts, until);
        let judged: Vec<_> = parts
            .iter()
            .zip(&seen)
            .map(|(part, seen)| self.judge(part, seen, Manner::Saves))
            .collect();
        // Rights nobody can check are a no to all of it.
        let absent = judged.iter().find_map(|one| match one {
            Err(refused) if refused.is(&Reason::Offline) => Some(refused.clone()),
            _ => None,
        });
        if let Some(absent) = absent {
            return Err(absent);
        }
        let mut refusals: BTreeMap<usize, Refusal> = BTreeMap::new();
        let mut asks = Vec::new();
        let mut lines = Vec::new();
        // What each plugin wants to be agreed to.
        let mut wants = vec![None; parts.len()];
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
            let text = Message::new("save.many-power").arg(asks.len());
            let text = text.arg(MOST_ASKED);
            return Err(Refusal::new(Reason::Limit, text));
        }
        if refusals.is_empty() {
            for (at, checked) in self.check(parts, &seen, until).into_iter().enumerate() {
                match checked {
                    Ok(ask) => {
                        let ask_of = |text: &String| judge::asked_by(&parts[at], &seen[at], text);
                        asks.extend(ask.as_ref().map(ask_of));
                        wants[at] = ask;
                    }
                    Err(refused) => {
                        refusals.insert(at, refused);
                    }
                }
            }
        }
        if !refusals.is_empty() {
            self.keep_refusals(job, parts, &seen, &refusals);
            return Ok(self.nothing_done(parts, &refusals));
        }
        if !asks.is_empty() {
            match self.agree(job, parts, &seen, &asks) {
                Ok(()) => {}
                // Somebody else can agree to it later.
                Err(No::Nobody) if self.can_leave(job) => {
                    return self.leave_to_others(job, parts, &seen);
                }
                Err(no) => {
                    let refused = no.refused();
                    self.keep_no(job, parts, &seen, &refused);
                    return Err(refused);
                }
            }
            // It may have taken minutes, and rights can be gone since.
            for (part, seen) in parts.iter().zip(&seen) {
                self.judge(part, seen, Manner::Saves)?;
            }
        }
        let orders = self.want(job, parts, &seen)?;
        let results = self.apply_all(job, parts, &seen, (&orders, &wants), &lines);
        Ok(data!({ "plugins": results }))
    }

    /// Keeps what somebody has not agreed to: perhaps it was not them who wanted it.
    fn keep_no(&self, job: Job<'_>, parts: &[Part], seen: &[Seen], refused: &Refusal) {
        for (part, seen) in parts.iter().zip(seen) {
            let says = "done.not-agreed";
            let line = self.line_of(job, "not-agreed", part, seen, says, refused.text());
            self.shared.note_if_possible(line);
        }
    }

    /// The same for what was refused before any plugin has heard of it.
    fn keep_refusals(
        &self,
        job: Job<'_>,
        parts: &[Part],
        seen: &[Seen],
        refusals: &BTreeMap<usize, Refusal>,
    ) {
        for (at, refused) in refusals {
            if let (Some(part), Some(seen)) = (parts.get(*at), seen.get(*at)) {
                let line = self.line_of(job, "refused", part, seen, "done.refused", refused.text());
                self.shared.note_if_possible(line);
            }
        }
    }

    /// A line about what was not changed.
    fn line_of(
        &self,
        job: Job<'_>,
        what: &str,
        part: &Part,
        seen: &Seen,
        says: &'static str,
        why: &Message,
    ) -> serde_json::Value {
        let has_values = self.shared.settings.get().log.values;
        let title = plain(seen.title().unwrap_or(&part.plugin));
        let detail = settle::in_words(&settle::wanted(part, seen), has_values);
        let mut line = self.line(what);
        line["id"] = job.id.into();
        line["plugin"] = part.plugin.clone().into();
        line["places"] = part.places(seen);
        line["result"] = "refused".into();
        let says = job.cause.behind(Message::new(says).arg(title));
        self.shared.say(&mut line, "text", &says);
        self.shared
            .say_short(&mut line, "detail", &detail, MOST_DETAIL);
        self.shared.say(&mut line, "why", why);
        line
    }

    /// Writes down what is wanted, before anybody hears of it. The numbers for the plugins.
    fn want(&self, job: Job<'_>, parts: &[Part], seen: &[Seen]) -> Answer<Vec<String>> {
        let name = random_name()?;
        let orders: Vec<_> = (1..=parts.len())
            .map(|number| format!("{name}-{number}"))
            .collect();
        let now = crate::now();
        let who = self.owner.player();
        let opens = parts.iter().zip(seen).zip(&orders);
        let opens: Vec<_> = opens
            .map(|((part, seen), order)| Open {
                order: order.clone(),
                id: job.id.to_owned(),
                who,
                person: self.owner.shown().to_owned(),
                by: self.owner.inviter().map(str::to_owned),
                plugin: part.plugin.clone(),
                at: now,
                wanted: settle::wanted(part, seen),
                places: part.places(seen),
                care: Care::Runs,
            })
            .collect();
        let disk = &self.shared.disk;
        // First what the next start looks at: so every line of the log that wants something gets its
        // end, wherever the server is killed.
        let write = || {
            disk.opens.add(&opens)?;
            let has_values = self.shared.settings.get().log.values;
            for open in &opens {
                let mut line = self.line("wanted");
                line["id"] = job.id.into();
                line["order"] = open.order.clone().into();
                line["plugin"] = open.plugin.clone().into();
                line["places"] = open.places.clone();
                if has_values {
                    line["wanted"] = open.wanted.clone();
                }
                self.shared.note(line)?;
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
            let text = Message::new("save.no-log");
            Refusal::new(Reason::NotSaved, text)
        })?;
        Ok(orders)
    }
}

impl Desk {
    /// The answer if one plugin has said no before anything was sent.
    fn nothing_done(&self, parts: &[Part], refusals: &BTreeMap<usize, Refusal>) -> Data {
        let names = refusals.keys();
        let names: Vec<_> = names
            .filter_map(|at| Some(&*parts.get(*at)?.plugin))
            .collect();
        let text = Message::new("save.others").arg(Message::count(names.len()));
        let text = self.words(&text.arg(names.join(", ")));
        let one = |(at, part): (usize, &Part)| match refusals.get(&at) {
            Some(no) => refused(part, &self.told(no)),
            None => fields(result(&part.plugin, "refused", text.clone())),
        };
        data!({ "plugins": parts.iter().enumerate().map(one).collect::<Vec<_>>() })
    }
}
