//! Sending changes to their plugins, one plugin after the other, and finding out how that ends.

use std::thread;
use std::time::{Duration, Instant};

use serde_json::Value;
use soulkit::message::{Message, Tone};
use soulkit_api::panel::{Apply, Changed, Description, End, Outcome, Progress};
use soulkit_api::sdk;
use soulkit_api::sdk::calls::Data;
use soulkit_api::{Fault, Reason, Value as _};

use super::judge::{Manner, Seen, Words, asked_by};
use super::settle::{Found, wanted};
use super::{Cause, Job, Part, number_of, refused, result};
use crate::data::{fields, nothing, plain};
use crate::desk::{Desk, READING};
use crate::refusal::Refusal;
use crate::server::Ask;

/// How long a plugin has to change something. The server ends calls after the same time.
pub const APPLYING: Duration = Duration::from_secs(30);
/// How long the browser waits for "saved" after "in force".
const SAVING: Duration = Duration::from_secs(30);
/// Pauses between two questions whether something is on the disk: at first, and at most.
const PAUSES: (Duration, Duration) = (Duration::from_millis(50), Duration::from_secs(1));

/// How often a plugin can ask something else about the same, while it is carried out.
pub const MOST_QUESTIONS: usize = 3;

/// What a plugin says it has changed, if it has said so.
type Made = Option<Vec<Changed>>;

/// How it stands with the changes of one plugin.
#[derive(Debug)]
enum Stand {
    /// In force and on the disk.
    Saved,
    /// In force and not on the disk yet; this one is asked for. Why it takes so long, if its plugin
    /// says so.
    InForce(String, Option<Message>),
    /// In force; nobody tries to write it any more, or nobody can say.
    NotSaved(Option<Message>),
    /// It is at work on it.
    Works(String),
    Refused(Refusal),
    Unknown,
}

/// Nobody can say whether something was changed.
pub fn not_certain() -> Refusal {
    Refusal::new("unknown".into(), Message::new("save.not-certain"))
}

/// The names new objects have got, where they are others than those that were wanted.
fn names_of_new(part: &Part, done: Option<&[Changed]>) -> Option<Data> {
    let all = part.changes.iter().zip(done?);
    let all = all.filter_map(|((number, change), done)| {
        let object = done.object.as_ref()?;
        let is_other = change.make.is_some() && change.object.as_ref() != Some(object);
        is_other.then(|| {
            fields([
                ("change", number_of(*number)),
                ("object", object.clone().into()),
            ])
        })
    });
    let all: Vec<_> = all.collect();
    (!all.is_empty()).then(|| all.into())
}

impl Desk {
    /// Sends everything and answers a result for each plugin. `agreed`: what each has wanted to be
    /// agreed to before, which a person has done.
    pub(super) fn apply_all(
        &self,
        job: Job<'_>,
        parts: &[Part],
        seen: &[Seen],
        (orders, agreed): (&[String], &[Option<String>]),
        lines: &[Vec<Words>],
    ) -> Vec<Data> {
        let id = job.id;
        self.work(id, "saving", None);
        let mut stands = Vec::new();
        let mut all_made = Vec::new();
        for (((part, seen), order), agreed) in parts.iter().zip(seen).zip(orders).zip(agreed) {
            // The plugins before may have taken their time, and rights can be gone since.
            let may = self
                .is_open()
                .and_then(|()| self.judge(part, seen, Manner::Saves));
            let mut made = None;
            let stand = match may {
                Ok(_) => self.apply(job, (part, seen), (order, agreed.as_deref()), &mut made),
                Err(no) => Stand::Refused(no),
            };
            all_made.push(made);
            if matches!(stand, Stand::InForce(..)) {
                self.work(id, "in-force", Some(&part.plugin));
            }
            stands.push(stand);
        }
        self.wait(parts, seen, &mut stands, &mut all_made);
        let mut results = Vec::new();
        for (index, stand) in stands.into_iter().enumerate() {
            let (part, order) = (&parts[index], &orders[index]);
            let title = plain(seen[index].title().unwrap_or(&part.plugin));
            let undo = matches!(
                stand,
                Stand::Saved | Stand::InForce(..) | Stand::NotSaved(_)
            )
            .then(|| {
                self.keep_undo(
                    part,
                    &seen[index],
                    all_made[index].as_deref(),
                    &lines[index],
                )
            })
            .flatten();
            let line = self.line_of_end(
                job,
                order,
                &title,
                &lines[index],
                (part, &seen[index], &stand),
            );
            self.finish(line, order, &title, &lines[index], (&stand, undo));
            // Whatever has happened, open pages show it.
            if !matches!(stand, Stand::Refused(_)) {
                self.show_again(part);
            }
            let made = names_of_new(part, all_made[index].as_deref());
            let good = |word, why: Option<Message>| {
                let why = why.map(|why| self.words(&why)).unwrap_or_default();
                let mut all = result(&part.plugin, word, why);
                all.extend(made.map(|made| ("made", made)));
                fields(all)
            };
            results.push(match stand {
                Stand::Saved => good("saved", None),
                Stand::NotSaved(why) => good("in-force", why),
                Stand::InForce(_, why) => {
                    let trying = || Message::new("save.trying");
                    good("in-force", Some(why.unwrap_or_else(trying)))
                }
                Stand::Refused(no) => refused(part, &self.told(&no)),
                Stand::Works(_) | Stand::Unknown => {
                    let why = self.words(not_certain().text());
                    fields(result(&part.plugin, "unknown", why))
                }
            });
        }
        results
    }

    fn apply(
        &self,
        job: Job<'_>,
        (part, seen): (&Part, &Seen),
        (order, agreed): (&str, Option<&str>),
        made: &mut Made,
    ) -> Stand {
        let mut apply = Apply::new(order, part.all());
        if let Some(most) = seen.known().map(|known| takes(&known.said))
            && (apply.size() > most.request_bytes || apply.changes.len() > most.changes)
        {
            let text = Message::new("save.too-much");
            return Stand::Refused(Refusal::new(Reason::Limit, text));
        }
        let mut agreed = agreed.map(str::to_owned);
        let mut questions = 0;
        // Again if the plugin wants a yes, and then it is another request.
        loop {
            let answer = self.ask_once(
                &part.plugin,
                "apply",
                self.asked().sign(apply.clone()),
                APPLYING,
            );
            let text = match Outcome::<Vec<Changed>>::read(answer) {
                Ok(Outcome::Done { done, saved, .. }) => {
                    *made = Some(done);
                    return if saved {
                        Stand::Saved
                    } else {
                        Stand::InForce(apply.id, None)
                    };
                }
                Ok(Outcome::Order(order)) => return Stand::Works(order),
                Ok(Outcome::Ask(text)) => text,
                Err(Fault::Refused(no)) => return Stand::Refused(no.into()),
                Err(Fault::Missing(_)) => {
                    let text = Message::new("save.switched-off").arg(&*part.plugin);
                    return Stand::Refused(Refusal::new(Reason::Off, text));
                }
                Ok(_) | Err(_) => return self.look_up(part, seen, &apply.id),
            };
            if apply.asked {
                break;
            }
            // Nobody is asked twice for the same.
            if agreed.as_ref() == Some(&text) {
                apply.id = format!("{order}-asked");
                apply.asked = true;
                continue;
            }
            if questions == MOST_QUESTIONS {
                break;
            }
            questions += 1;
            let (parts, all) = (std::slice::from_ref(part), std::slice::from_ref(seen));
            if let Err(no) = self.agree(job, parts, all, &[asked_by(part, seen, &text)]) {
                return Stand::Refused(no.refused());
            }
            if let Err(no) = self.judge(part, seen, Manner::Saves) {
                return Stand::Refused(no);
            }
            // The yes may have taken minutes, and is one to this question only: the plugin says once
            // more what it asks now.
            agreed = Some(text);
            apply.id = format!("{order}-again-{questions}");
        }
        let text = Message::new("save.again-and-again").arg(&*part.plugin);
        Stand::Refused(Refusal::new("not-agreed".into(), text))
    }

    pub(super) fn ask_once(
        &self,
        plugin: &str,
        function: &'static str,
        request: Data,
        time: Duration,
    ) -> sdk::Result<Data> {
        let ask = Ask {
            plugin: plugin.to_owned(),
            function,
            request,
        };
        let answer = self.call(vec![ask], Instant::now() + time).pop();
        answer.unwrap_or_else(|| Err(nothing()))
    }

    /// Nobody knows what became of it: asks the plugin, or compares. Nothing is sent again.
    fn look_up(&self, part: &Part, seen: &Seen, order: &str) -> Stand {
        if seen.has("order")
            && let Some(progress) = self.shared.progress(&part.plugin, &self.asked(), order)
        {
            return stand(order, progress);
        }
        let until = Instant::now() + READING;
        let wanted = wanted(part, seen);
        match self
            .shared
            .find_out(&part.plugin, &self.asked(), &wanted, until)
        {
            Found::All | Found::NotSaved => Stand::NotSaved(Some(Message::new("save.not-said"))),
            // It may still be at work on it.
            Found::Nothing | Found::Unclear | Found::Works => Stand::Unknown,
        }
    }

    /// Waits until everything is on the disk, or for as long as somebody waits for an answer.
    fn wait(&self, parts: &[Part], seen: &[Seen], stands: &mut [Stand], made: &mut [Made]) {
        let until = Instant::now() + SAVING;
        let (mut pause, most) = PAUSES;
        loop {
            let mut is_open = false;
            let all = parts
                .iter()
                .zip(seen)
                .zip(stands.iter_mut().zip(&mut *made));
            for ((part, seen), (now, made)) in all {
                let (Stand::InForce(order, _) | Stand::Works(order)) = &*now else {
                    continue;
                };
                if !seen.has("order") {
                    continue;
                }
                let order = order.clone();
                let progress = self.shared.progress(&part.plugin, &self.asked(), &order);
                if let Some(progress) = progress {
                    let text = said(progress.text.clone());
                    let answer = progress.answer.clone().filter(|_| made.is_none());
                    let answer = answer.map(|answer| Outcome::<Vec<Changed>>::read(Ok(answer)));
                    if let Some(Ok(Outcome::Done { done, .. })) = answer {
                        *made = Some(done);
                    }
                    match (&mut *now, stand(&order, progress)) {
                        // What counts already does not become less certain by a question.
                        (Stand::InForce(_, why), Stand::Works(_)) => *why = text,
                        (now, next) => *now = next,
                    }
                }
                is_open |= matches!(now, Stand::InForce(..) | Stand::Works(_));
            }
            if !is_open || Instant::now() >= until || self.shared.is_stopping() {
                return;
            }
            thread::sleep(pause);
            pause = (pause * 2).min(most);
        }
    }

    /// How it has ended, for the log.
    fn line_of_end(
        &self,
        job: Job<'_>,
        order: &str,
        title: &str,
        lines: &[Words],
        (part, seen, stand): (&Part, &Seen, &Stand),
    ) -> Value {
        let (word, says) = match stand {
            Stand::Saved => ("saved", "done.saved"),
            Stand::InForce(..) | Stand::NotSaved(_) => ("in-force", "done.in-force"),
            Stand::Refused(no) if no.is(&Reason::Conflict) => ("conflict", "done.conflict"),
            Stand::Refused(_) => ("refused", "done.refused"),
            Stand::Works(_) | Stand::Unknown => ("unknown", "done.unknown"),
        };
        let mut line = self.line("done");
        line["id"] = job.id.into();
        line["order"] = order.into();
        line["plugin"] = part.plugin.clone().into();
        line["places"] = part.places(seen);
        line["result"] = word.into();
        let shared = &self.shared;
        let says = job.cause.behind(Message::new(says).arg(title));
        shared.say(&mut line, "text", &says);
        let detail = all_of(lines, shared.settings.get().log.values);
        shared.say(&mut line, "detail", &detail);
        let why = match stand {
            Stand::Refused(no) => Some(no.text()),
            Stand::InForce(_, why) | Stand::NotSaved(why) => why.as_ref(),
            _ => None,
        };
        if let Some(why) = why {
            shared.say(&mut line, "why", why);
        }
        match job.cause {
            Cause::Typed => {}
            Cause::Undo(numbers) => line["takes-back"] = numbers.into(),
            Cause::Proposal(one) => {
                line["proposal"] = one.number.into();
                line["for"] = one.person.clone().into();
            }
        }
        line
    }

    /// Writes how it has ended into the log, and says it in the game. `undo`: the number under which
    /// it can be taken back.
    fn finish(
        &self,
        mut line: Value,
        order: &str,
        title: &str,
        lines: &[Words],
        (stand, undo): (&Stand, Option<u64>),
    ) {
        if let Some(undo) = undo {
            line["undo"] = undo.into();
        }
        let disk = &self.shared.disk;
        let settings = self.shared.settings.get();
        let written = self.shared.note(line);
        // What is not certain is looked up from now on.
        let is_over = matches!(stand, Stand::Saved | Stand::Refused(_));
        let closed = written.and_then(|()| {
            if is_over {
                disk.opens.close(&[order])
            } else {
                disk.opens.leave(order)
            }
        });
        if let Err(error) = closed {
            self.shared
                .server
                .warn(&format!("the log cannot be written: {error}"));
        }
        if settings.messages.saves
            && matches!(
                stand,
                Stand::Saved | Stand::InForce(..) | Stand::NotSaved(_)
            )
        {
            let key = if matches!(stand, Stand::Saved) {
                "saves.saved"
            } else {
                "saves.in-force"
            };
            let what = all_of(lines, true).tone(Tone::Value);
            let line = Message::new(key).arg(title.to_owned()).arg(what);
            self.shared.server.tell(self.owner.who, vec![line]);
        }
    }

    /// Shows open pages what is there now: a plugin's own news of a change we have asked for do not
    /// come to us.
    pub(super) fn show_again(&self, part: &Part) {
        let mut told = Vec::new();
        for (_, change) in &part.changes {
            let place = part.place(change);
            if !told.contains(&place) {
                let mut news = vec![("page", Data::from(place.page.clone()))];
                news.extend(place.object.clone().map(|object| ("object", object.into())));
                self.changed(&place.plugin, &fields(news));
                told.push(place);
            }
        }
    }
}

/// All changes in one line.
fn all_of(lines: &[Words], has_values: bool) -> Message {
    if let [one] = lines {
        return one.text(has_values).clone();
    }
    let mut all = Vec::new();
    for line in lines {
        if !all.is_empty() {
            all.push("; ".into());
        }
        all.push(line.text(has_values).clone());
    }
    Message::new("saves.changes")
        .arg(Message::count(lines.len()))
        .arg(Message::join(all))
}

/// What a plugin says of its work, if it is anything.
fn said(text: Option<String>) -> Option<Message> {
    text.filter(|text| !text.is_empty()).map(Message::text)
}

fn takes(said: &Description) -> soulkit_api::panel::Most {
    said.limits.clone().unwrap_or_default().most()
}

/// What the answer to `order` means.
fn stand(order: &str, progress: Progress) -> Stand {
    let why = said(progress.text);
    match progress.end {
        // In force or not: the answer says it, if there is one already.
        None => match progress
            .answer
            .map(|answer| Outcome::<Data>::read(Ok(answer)))
        {
            Some(Ok(Outcome::Done { .. })) => Stand::InForce(order.to_owned(), why),
            _ => Stand::Works(order.to_owned()),
        },
        Some(End::Done) => Stand::Saved,
        Some(End::Unsaved) => Stand::NotSaved(why),
        Some(End::Refused) => Stand::Refused(match progress.answer {
            Some(answer) if answer.field("refused").is_some() => super::refusal(&answer),
            _ => Refusal::new("refused".into(), why.unwrap_or_else(|| Message::text(""))),
        }),
        Some(_) => Stand::Unknown,
    }
}
