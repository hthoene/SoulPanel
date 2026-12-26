//! Whether changes are allowed and make sense, before a plugin hears of them.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use std::time::Instant;

use soulkit::message::{Message, Tone};
use soulkit_api::panel::{
    At, Block, Change, Check, Checked, PageAsk, PageText, Read, Reader, Stamped, Values,
};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::{self, Error};
use soulkit_api::{Fault, Reason, Refused, Unknown, Value as _};

use super::{Part, at};
use crate::data::{Answer, Place, asked, exactly, hidden, no_answer, nothing, plain, shown};
use crate::desk::Desk;
use crate::pages::{Described, View};
use crate::rights::{For, Of};
use crate::server::Ask;

/// What a plugin says of the places of a save, just before it.
#[derive(Debug, Default)]
pub struct Seen {
    pub(super) described: Option<Answer<Arc<Described>>>,
    /// By the ids of the pages.
    pages: BTreeMap<String, Answer>,
    /// Without those that are made.
    pub(super) places: BTreeMap<Place, Answer<Values>>,
}

impl Seen {
    pub(super) fn view(&self, desk: &Desk, page: &str, of: Of<'_>, is_for: For) -> Answer<View> {
        let described = self.described.clone().unwrap_or_else(|| Err(hidden()))?;
        let raw = self
            .pages
            .get(page)
            .cloned()
            .unwrap_or_else(|| Err(hidden()))?;
        desk.view(&described, page, &raw, of, is_for)
    }

    pub fn has(&self, function: &str) -> bool {
        self.described
            .iter()
            .flatten()
            .any(|described| described.has(function))
    }

    pub fn title(&self) -> Option<&str> {
        self.described
            .iter()
            .flatten()
            .next()
            .map(|described| &*described.title)
    }

    /// The values of a page as its plugin describes them.
    pub fn blocks(&self, page: &str) -> BTreeMap<String, Block> {
        let raw = self.pages.get(page).and_then(|raw| raw.as_ref().ok());
        let said = raw.and_then(|raw| PageText::read(raw, Unknown::Skipped).ok());
        said.map(|said| said.values()).unwrap_or_default()
    }

    pub fn known(&self) -> Option<&Arc<Described>> {
        self.described.as_ref()?.as_ref().ok()
    }
}

/// What is to become of changes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Manner {
    /// They are made.
    Saves,
    /// They wait for somebody else, so that it is enough if they may be proposed.
    Proposes,
}

/// Changes nothing speaks against.
#[derive(Debug, Default)]
pub struct Judged {
    /// What a person has to agree to in the game.
    pub asks: Vec<Message>,
    /// What is changed, in words, without secrets.
    pub lines: Vec<Words>,
}

/// A change in words, without secrets.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Words {
    /// What is changed.
    pub what: String,
    /// From what to what.
    pub how: String,
}

impl Words {
    /// All of it, or only what.
    pub fn text(&self, has_values: bool) -> String {
        if has_values {
            format!("{}{}", self.what, self.how)
        } else {
            self.what.clone()
        }
    }
}

impl Desk {
    /// Asks all plugins of a save what they have there now, all side by side.
    pub(super) fn look(&self, parts: &[Part], until: Instant) -> Vec<Seen> {
        enum What {
            Pages,
            Page(String),
            Values(Place),
        }
        let offers = self.shared.server.offers();
        let mut asks = Vec::new();
        let mut whats = Vec::new();
        for (index, part) in parts.iter().enumerate() {
            let mut ask = |function, request, what| {
                let plugin = part.plugin.clone();
                asks.push(Ask {
                    plugin,
                    function,
                    request,
                });
                whats.push((index, what));
            };
            ask("describe", self.asked().sign(()), What::Pages);
            let pages: BTreeSet<_> = part
                .changes
                .iter()
                .map(|(_, change)| &change.page)
                .collect();
            for page in pages {
                let request = self.asked().sign(PageAsk { page: page.clone() });
                ask("page", request, What::Page(page.clone()));
            }
            let is_there = part
                .changes
                .iter()
                .filter(|(_, change)| change.make.is_none());
            let places: BTreeSet<_> = is_there.map(|(_, change)| part.place(change)).collect();
            for place in places {
                let read = Read::new(&place.page, place.object.as_deref());
                ask("read", self.asked().sign(read), What::Values(place));
            }
        }
        // Whoever this session does not reach hears nothing of it.
        let is_open = |plugin: &str| self.is_offered(plugin);
        let (asks, whats): (Vec<_>, Vec<_>) = asks
            .into_iter()
            .zip(whats)
            .filter(|(ask, _)| is_open(&ask.plugin))
            .unzip();
        let answers = self.call(asks, until);
        let mut seen: Vec<_> = parts.iter().map(|_| Seen::default()).collect();
        for ((index, what), answer) in whats.into_iter().zip(answers) {
            let plugin = &parts[index].plugin;
            let answer = self.given(plugin, answer);
            let seen = &mut seen[index];
            match what {
                What::Pages => {
                    let own = offers.iter().find(|offers| offers.plugin == *plugin);
                    let own = own.ok_or_else(hidden);
                    seen.described = Some(own.and_then(|own| self.describes(own, &answer?)));
                }
                What::Page(page) => {
                    if let Ok(raw) = &answer {
                        let page = Place {
                            plugin: plugin.clone(),
                            page: page.clone(),
                            object: None,
                        };
                        self.keep_page(&page, raw.clone());
                    }
                    seen.pages.insert(page, answer);
                }
                What::Values(place) => {
                    let all = answer.and_then(|first| self.rest(&place, first, until));
                    let all = all.and_then(|all| {
                        Values::read(&all, Unknown::Skipped).map_err(|_| no_answer(plugin))
                    });
                    seen.places.insert(place, all);
                }
            }
        }
        seen
    }

    /// Whether these changes are allowed now and fit what the plugin says of its values.
    pub(super) fn judge(&self, part: &Part, seen: &Seen, manner: Manner) -> Answer<Judged> {
        self.judge_for(part, seen, manner, For::Changing)
            .map_err(|refused| {
                if refused.reason != Reason::Offline {
                    return refused;
                }
                // Out of the game nothing is changed. What they may not do anyway is said to be that.
                let anyway = self.judge_for(part, seen, manner, For::Showing);
                let anyway = anyway.err().filter(|no| no.reason != Reason::Offline);
                anyway.unwrap_or(refused)
            })
    }

    /// For [`Showing`](For::Showing) only whether they are known not to be allowed.
    fn judge_for(&self, part: &Part, seen: &Seen, manner: Manner, is_for: For) -> Answer<Judged> {
        let mut judged = Judged::default();
        let mut wrong = Vec::new();
        for (index, (_, change)) in part.changes.iter().enumerate() {
            let place = part.place(change);
            let of = change.object.as_deref().map_or(Of::Nothing, Of::Object);
            let is_new = change.make.is_some();
            // Whatever is refused here is refused before the plugin's own answers are looked at.
            self.sees(&if is_new { place.whole() } else { place.clone() }, is_for)?;
            let view = match seen.view(self, &change.page, of, is_for) {
                Err(no) if is_new && no.reason == Reason::NotFound => {
                    seen.view(self, &change.page, Of::Any, is_for)?;
                    let text =
                        "You may make only some things here, by their names. This is none of them.";
                    wrong.push(at(index, None, text));
                    continue;
                }
                view => view?,
            };
            let mut found = refusals(&view, index, change, manner);
            if is_for == For::Showing {
                wrong.append(&mut found);
                continue;
            }
            let none = BTreeMap::new();
            let now = match seen.places.get(&place) {
                Some(Ok(values)) => &values.values,
                Some(Err(gone)) if gone.reason == Reason::NotFound && change.object.is_some() => {
                    let text = "This does not exist any more.";
                    let places = vec![at(index, None, text)];
                    return Err(Refused::new(Reason::NotFound, text).at_places(places));
                }
                Some(Err(refused)) => return Err(refused.clone()),
                None => &none,
            };
            found.append(&mut hardly_shown(&view, index, change));
            if found.is_empty()
                && let Err(why) = Reader::verify(change, &view.said.values(), now)
            {
                let path = Some(why.field()).filter(|path| view.fields.contains_key(*path));
                found.push(at(index, path, format!("{why}.")));
            }
            wrong.append(&mut found);
            judged.add(seen, &view, &place, change, now);
        }
        if wrong.is_empty() {
            return Ok(judged);
        }
        let first = wrong
            .iter()
            .find_map(|at| at.text.clone())
            .unwrap_or_default();
        Err(Refused::new(Reason::Invalid, first).at_places(wrong))
    }

    /// Asks the plugins that can say it whether it would work. What a person has to
    /// agree to first, in the words of the plugin.
    pub(super) fn check(
        &self,
        parts: &[Part],
        seen: &[Seen],
        until: Instant,
    ) -> Vec<Answer<Option<String>>> {
        let can = parts.iter().zip(seen).filter(|(_, seen)| seen.has("check"));
        let ask = |(part, _): (&Part, &Seen)| Ask {
            plugin: part.plugin.clone(),
            function: "check",
            request: self.asked().sign(Check {
                changes: part.all(),
            }),
        };
        let mut answers = self.call(can.map(ask).collect(), until).into_iter();
        let one = |(part, seen): (&Part, &Seen)| {
            if !seen.has("check") {
                return Ok(None);
            }
            let answer = answers.next().unwrap_or_else(|| Err(nothing()));
            match Checked::read(answer) {
                Ok(Checked::Ask(text)) => Ok(Some(text)),
                Ok(_) => Ok(None),
                Err(Fault::Refused(refused)) => Err(refused),
                Err(fault) => Err(self
                    .given(&part.plugin, Err(failed(fault)))
                    .err()
                    .unwrap_or_else(hidden)),
            }
        };
        parts.iter().zip(seen).map(one).collect()
    }
}

fn failed(fault: Fault) -> sdk::Error {
    match fault {
        Fault::Failed(error) => error,
        other => Error::new(sdk::ErrorCode::NotFound, other.to_string()),
    }
}

/// A plugin itself wants a person to agree to this.
pub fn asked_by(part: &Part, seen: &Seen, text: &str) -> Message {
    let title = seen.title().unwrap_or(&part.plugin);
    Message::new("ask.own")
        .arg(plain(title))
        .arg(Message::text(plain(text)).tone(Tone::Value))
}

/// The paths a change touches, with the new values.
pub fn touched(change: &Change) -> impl Iterator<Item = (&String, Option<Data>)> {
    let set = change
        .set
        .iter()
        .flatten()
        .map(|(path, set)| (path, Some(set.value.clone())));
    let made = change
        .make
        .iter()
        .flatten()
        .map(|(path, value)| (path, Some(value.clone())));
    let unset = change.unset.iter().flatten().map(|(path, _)| (path, None));
    let list = |(path, all): (_, &Vec<Data>)| (path, Some(Data::List(all.clone())));
    let lists = change
        .add
        .iter()
        .flatten()
        .chain(change.take.iter().flatten())
        .map(list);
    set.chain(made).chain(unset).chain(lists)
}

/// What of a change this person may not do. A value they may not see does not exist for them.
fn refusals(view: &View, index: usize, change: &Change, manner: Manner) -> Vec<At> {
    let is_open = |proposes: bool| !proposes || manner == Manner::Proposes;
    let mut wrong = Vec::new();
    for (path, _) in touched(change) {
        let Some(field) = view.fields.get(path) else {
            wrong.push(at(index, Some(path), hidden().text));
            continue;
        };
        if let Some(closed) = &field.closed {
            wrong.push(at(index, Some(path), closed.text()));
        } else if !is_open(field.proposes) {
            wrong.push(at(index, Some(path), "You may only propose this."));
        } else if field.is_secret() && manner == Manner::Proposes {
            let text = "This is a secret, and proposals are kept in a file. It cannot be proposed.";
            wrong.push(at(index, Some(path), text));
        }
    }
    let verb = match change {
        change if change.make.is_some() => "make",
        change if change.remove.is_some() => "remove",
        _ => "change",
    };
    let proposal = match verb {
        "make" => "propose-make",
        "remove" => "propose-remove",
        _ => "propose",
    };
    if wrong.is_empty() && !view.may(verb) {
        match (view.may(proposal), manner) {
            (false, _) => wrong.push(at(index, None, format!("You may not {verb} this here."))),
            (true, Manner::Saves) => wrong.push(at(index, None, "You may only propose this.")),
            (true, Manner::Proposes) => {}
        }
    }
    wrong
}

/// What gives power and is so long that nobody could see in the game what they agree to.
fn hardly_shown(view: &View, index: usize, change: &Change) -> Vec<At> {
    let is_so = |path: &str, new: Option<&Data>| {
        let field = view.fields.get(path);
        field.is_some_and(|field| field.has_power() && !field.is_secret()) && asked(new).is_none()
    };
    let text = "This gives power over the server, and is too long to be shown in the game, where you \
                would have to agree to it. Change it in the file of its plugin.";
    touched(change)
        .filter(|(path, new)| is_so(path, new.as_ref()))
        .map(|(path, _)| at(index, Some(path), text))
        .collect()
}

impl Judged {
    /// Puts a change into words, made from what is really sent and not from what the browser says.
    fn add(
        &mut self,
        seen: &Seen,
        view: &View,
        place: &Place,
        change: &Change,
        now: &BTreeMap<String, Stamped>,
    ) {
        let plugin = seen.title().unwrap_or(&place.plugin);
        let mut whole = format!("{} · {}", plain(plugin), plain(&view.info.title));
        if let Some(object) = &change.object {
            whole = format!("{whole} · {}", exactly(object));
        }
        let ask = |key: &'static str, what: Message| {
            Message::new(key)
                .arg(whole.clone())
                .arg(what.tone(Tone::Value))
        };
        let verb = [
            ("make", change.make.is_some()),
            ("remove", change.remove.is_some()),
        ];
        for (verb, _) in verb.into_iter().filter(|(_, is)| *is) {
            let object = exactly(change.object.as_deref().unwrap_or("a new one"));
            self.lines.push(Words {
                what: format!("{} {verb}: {object}", plain(&view.info.title)),
                how: String::new(),
            });
            if view.has_power {
                let key = if verb == "make" {
                    "ask.make"
                } else {
                    "ask.remove"
                };
                self.asks.push(ask(key, Message::text(object)));
            }
        }
        for (path, new) in touched(change) {
            let Some(field) = view.fields.get(path) else {
                continue;
            };
            let title = plain(&field.title().unwrap_or_else(|| path.clone()));
            let is_part = |lists: &Option<BTreeMap<String, Vec<Data>>>| {
                lists.as_ref().is_some_and(|lists| lists.contains_key(path))
            };
            let in_words = |shown_new: &dyn Fn(Option<&Data>) -> String| {
                if field.is_secret() {
                    ": a new secret".to_owned()
                } else if is_part(&change.add) || is_part(&change.take) {
                    let list = |lists: &Option<BTreeMap<String, Vec<Data>>>| {
                        let list = lists.as_ref().and_then(|lists| lists.get(path));
                        list.map(|list| shown_new(Some(&Data::List(list.clone()))))
                    };
                    let added = list(&change.add)
                        .map(|list| format!(" + {list}"))
                        .unwrap_or_default();
                    let taken = list(&change.take)
                        .map(|list| format!(" − {list}"))
                        .unwrap_or_default();
                    format!(":{added}{taken}")
                } else if change.make.is_some() {
                    format!(": {}", shown_new(new.as_ref()))
                } else {
                    let old = now.get(path).and_then(|now| now.value.as_ref());
                    format!(": {} → {}", shown(old), shown_new(new.as_ref()))
                }
            };
            if field.has_power() {
                // All of it: whoever agrees has to see the end, too.
                let whole = |new: Option<&Data>| asked(new).unwrap_or_else(|| shown(new));
                let what = if field.is_secret() {
                    Message::new("ask.secret").arg(title.clone())
                } else if is_part(&change.add) || is_part(&change.take) {
                    Message::text(format!("{title}{}", in_words(&whole)))
                } else if change.make.is_some() {
                    let new = in_language(new.as_ref(), &whole);
                    Message::new("ask.first").arg(title.clone()).arg(new)
                } else {
                    let old = now.get(path).and_then(|now| now.value.as_ref());
                    Message::new("ask.change")
                        .arg(title.clone())
                        .arg(in_language(old, &shown))
                        .arg(in_language(new.as_ref(), &whole))
                };
                self.asks.push(ask("ask.value", what));
            }
            let what = Words {
                how: in_words(&shown),
                what: title,
            };
            if change.make.is_none() && !self.lines.contains(&what) {
                self.lines.push(what);
            }
        }
    }
}

/// A value for the question in the game: what is a word of ours is said in the language of the player.
fn in_language(value: Option<&Data>, words: &dyn Fn(Option<&Data>) -> String) -> Message {
    match value {
        None | Some(Data::Null) => Message::new("ask.not-set"),
        Some(Data::Bool(true)) => Message::new("ask.on"),
        Some(Data::Bool(false)) => Message::new("ask.off"),
        _ => Message::text(words(value)),
    }
}
