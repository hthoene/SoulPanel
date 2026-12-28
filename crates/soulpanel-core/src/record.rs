//! What the log says, and who may read which line of it in the browser.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::io;

use serde_json::{Value, json};
use soulkit::command::Sender;
use soulkit::message::Message;
use soulkit_api::panel::Mark;
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;

use crate::Shared;
use crate::data::{Answer, Place, count, field, fields, plain, short, text};
use crate::desk::{Desk, Owner};
use crate::guests::Invited;
use crate::pages::{LOG, UNDO};
use crate::refusal;
use crate::rights::For;
use crate::save::Seen;

/// Where a line keeps its texts for other languages.
const KEYS: &str = "keys";
/// Lines of one answer at most.
const MOST_LINES: usize = 100;

/// What a line is about, for whoever looks for some of them. `None`: it is only for the files.
fn kind(line: &Value) -> Option<&'static str> {
    line["text"].as_str()?;
    Some(match line["what"].as_str()? {
        "done" if line["result"] == "refused" => "refusal",
        "done" | "looked-up" => "change",
        "refused" | "not-agreed" => "refusal",
        "opened" | "ended" => "session",
        "question" => "question",
        "invited" | "uninvited" => "guest",
        "proposed" | "decided" | "expired" => "proposal",
        _ => "other",
    })
}

/// The beginning of a line about somebody.
pub fn line(what: &str, owner: &Owner) -> Value {
    let mut line = json!({ "what": what, "person": owner.shown() });
    line["who"] = owner.player().map(|who| format!("{who:032x}")).into();
    if let Some(by) = owner.inviter() {
        line["by"] = by.into();
    }
    line
}

/// Which places and values changes are about, as the log keeps it. `private`: those that tell
/// something about people, or of which nobody knows.
pub fn places<'a>(
    seen: &Seen,
    changes: impl IntoIterator<Item = (&'a str, Option<&'a str>, Vec<&'a str>)>,
) -> Value {
    let one = |(page, object, paths): (&str, Option<&str>, Vec<&str>)| {
        let blocks = seen.blocks(page);
        let is_private = |path: &&&str| {
            let block = blocks.get(**path);
            block.is_none_or(|block| block.power() == Mark::Private)
        };
        let private: Vec<_> = paths.iter().filter(is_private).collect();
        let mut place = json!({ "page": page, "paths": paths });
        if let Some(object) = object {
            place["object"] = object.into();
        }
        if !private.is_empty() {
            place["private"] = json!(private);
        }
        place
    };
    changes.into_iter().map(one).collect()
}

fn part<'a>(line: &'a Value, name: &str) -> &'a str {
    line[name].as_str().unwrap_or_default()
}

/// The names in a list.
pub fn names(from: &Value) -> impl Iterator<Item = &str> {
    let all = from.as_array().into_iter().flatten();
    all.filter_map(Value::as_str)
}

/// What a part of a line says, for whoever reads it in their own language. The keys of the texts stand
/// beside the English ones; a line of an older version has only those.
pub fn said(line: &Value, name: &str) -> Message {
    let kept = refusal::read(&line[KEYS][name]);
    kept.unwrap_or_else(|| Message::text(plain(part(line, name))))
}

/// The same for the console, with whoever has invited them.
fn person(line: &Value) -> String {
    match line["by"].as_str() {
        Some(by) => format!("{} (guest of {by})", part(line, "person")),
        None => part(line, "person").to_owned(),
    }
}

/// Who a line is about, with whoever has invited them.
pub fn whose(line: &Value) -> Message {
    let person = plain(part(line, "person"));
    match line["by"].as_str() {
        Some(by) => Message::new("guest.of").arg(person).arg(plain(by)),
        None => Message::text(person),
    }
}

impl Shared {
    /// Lets a line say something: in English for the files and the console, and as a message for
    /// whoever reads the log in another language.
    pub(crate) fn say(&self, line: &mut Value, name: &str, message: &Message) {
        let english = self.server.words(message, None);
        if english.is_empty() {
            return;
        }
        line[name] = english.into();
        if let Some(kept) = refusal::kept(message) {
            line[KEYS][name] = kept;
        }
    }

    /// The same with at most so many letters. What is longer is only there in English.
    pub(crate) fn say_short(&self, line: &mut Value, name: &str, message: &Message, most: usize) {
        self.say(line, name, message);
        let all = plain(part(line, name));
        if all.chars().count() > most {
            line[name] = short(&all, most).into();
            line[KEYS][name] = Value::Null;
        }
    }

    /// Writes a line. Once this returns, it is on the disk.
    pub(crate) fn note(&self, line: Value) -> io::Result<()> {
        let settings = self.settings.get();
        if settings.log.also_console && kind(&line).is_some() {
            let mut all = vec![person(&line)];
            let more = ["text", "detail", "why"].map(|name| part(&line, name).to_owned());
            all.extend(more.into_iter().filter(|part| !part.is_empty()));
            self.server.note(&plain(&all.join(" · ")));
        }
        self.disk.journal.write(line, crate::now(), &settings.log)
    }

    /// The same for what has happened already: it does not wait for the log.
    pub(crate) fn note_if_possible(&self, line: Value) {
        if let Err(error) = self.note(line) {
            self.server
                .warn(&format!("the log cannot be written: {error}"));
        }
    }

    /// Somebody was invited, or is not any more.
    pub fn note_guest(&self, by: &Owner, guest: &Invited, is_invited: bool) {
        let name = &*guest.name;
        let (what, says) = if is_invited {
            let says = Message::new("done.invited").arg(name).arg(&*guest.role);
            ("invited", says)
        } else {
            ("uninvited", Message::new("done.uninvited").arg(name))
        };
        let mut line = line(what, by);
        self.say(&mut line, "text", &says);
        if is_invited {
            line["until"] = guest.until.into();
        }
        self.note_if_possible(line);
    }
}

impl Desk {
    /// The beginning of a line about whoever sits here.
    pub(crate) fn line(&self, what: &str) -> Value {
        let mut line = line(what, &self.owner);
        let browser = self.browser();
        if !browser.is_empty() {
            line["browser"] = browser.into();
        }
        line["session"] = self.number.into();
        line
    }

    /// The last lines this person may read: their own, or all with the right for it, and each only as
    /// far as they still see here what it is about.
    pub(crate) fn log(&self, question: &Data) -> Answer {
        let nobody = data!({});
        let wanted = question.field("where").unwrap_or(&nobody);
        let is_wanted = |name: &str, is: &str| {
            text(wanted, name).is_none_or(|wanted| wanted.eq_ignore_ascii_case(is))
        };
        let search = text(question, "search").unwrap_or_default().to_lowercase();
        let time = |name: &str| match wanted.field(name) {
            Some(Data::Int(time)) => u64::try_from(*time).ok(),
            _ => None,
        };
        let (from, to) = (time("from"), time("to"));
        let sees_all = self.holds(LOG, For::Showing)?;
        let may_undo = self.holds(UNDO, For::Showing)?;
        let own = line("", &self.owner);
        let is_own = |line: &Value| {
            let is_same = ["who", "person", "by"]
                .iter()
                .all(|name| line[name] == own[name]);
            // Somebody has decided about what they have proposed.
            is_same || self.owner.guest.is_none() && line["for"] == own["person"]
        };
        let known = RefCell::new(BTreeMap::new());
        let undone = self.shared.disk.undos.done();
        let take = |place: &str, line: Value| {
            let kind = kind(&line)?;
            let at = line["at"].as_u64().unwrap_or_default();
            let is_in = from.is_none_or(|from| at >= from) && to.is_none_or(|to| at < to);
            let is_it = is_in
                && is_wanted("kind", kind)
                && is_wanted("plugin", part(&line, "plugin"))
                && (is_wanted("person", part(&line, "person"))
                    || is_wanted("person", part(&line, "by")));
            if !is_it || !sees_all && !is_own(&line) {
                return None;
            }
            let sees_values = self.reads(&line, &known)?;
            let mut all = vec![
                ("id", place.into()),
                ("at", field(at)),
                ("kind", kind.into()),
                ("person", part(&line, "person").into()),
            ];
            let more = ["by", "browser", "result"].into_iter();
            let more = more.filter(|name| line[name].is_string());
            all.extend(more.map(|name| (name, part(&line, name).into())));
            let says = ["text", "why"].into_iter();
            let says = says.filter(|name| line[name].is_string());
            let says = says.chain(sees_values.then_some("detail"));
            all.extend(says.map(|name| {
                let kept = refusal::read(&line[KEYS][name]);
                let says =
                    kept.map_or_else(|| part(&line, name).to_owned(), |kept| self.words(&kept));
                (name, says.into())
            }));
            if let Some(number) = line["undo"].as_u64().filter(|_| may_undo) {
                let is_done = undone.get(&number);
                if let Some(is_done) = is_done {
                    all.push(("undo", if *is_done { "done" } else { "yes" }.into()));
                    all.push(("number", field(number)));
                }
            }
            let has = |(_, part): &(&str, Data)| matches!(part, Data::Text(text) if text.to_lowercase().contains(&search));
            (search.is_empty() || all.iter().skip(3).any(has)).then(|| fields(all))
        };
        let most = count(question, "count").unwrap_or(8).clamp(1, MOST_LINES);
        let journal = &self.shared.disk.journal;
        let (lines, more) = journal.read(most, text(question, "before"), take);
        let mut answer = vec![("log", Data::List(lines))];
        answer.extend(more.map(|more| ("more", more.into())));
        Ok(fields(answer))
    }

    /// Whether they may read a line at all, and then whether also its values.
    fn reads(&self, line: &Value, known: &RefCell<BTreeMap<Read, bool>>) -> Option<bool> {
        let Some(plugin) = line["plugin"].as_str() else {
            return Some(true);
        };
        let may = |place: &Place, path: Option<&str>, is_private: bool| {
            let key = (place.clone(), path.map(str::to_owned), is_private);
            if let Some(may) = known.borrow().get(&key) {
                return *may;
            }
            let may = self.sees_part(place, path, is_private);
            known.borrow_mut().insert(key, may);
            may
        };
        let places = line["places"].as_array().filter(|all| !all.is_empty())?;
        let mut sees_values = true;
        for one in places {
            let place = Place {
                plugin: plugin.to_owned(),
                page: part(one, "page").to_owned(),
                object: one["object"].as_str().map(str::to_owned),
            };
            if !may(&place, None, false) {
                return None;
            }
            let private: Vec<_> = names(&one["private"]).collect();
            sees_values &=
                names(&one["paths"]).all(|path| may(&place, Some(path), private.contains(&path)));
        }
        Some(sees_values)
    }
}

/// A value of a place, or the place itself, and whether it tells something about people.
type Read = (Place, Option<String>, bool);

/// The id of a player as a line has it.
pub fn who(line: &Value) -> Option<Sender> {
    match &line["who"] {
        Value::Null => Some(Sender::Console),
        who => u128::from_str_radix(who.as_str()?, 16)
            .ok()
            .map(Sender::Player),
    }
}
