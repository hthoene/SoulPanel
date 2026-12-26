//! Doing what a plugin offers as a button, and work of it that goes on for longer.

use std::collections::BTreeMap;
use std::fmt;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde_json::json;
use soulkit::message::{Message, Tone};
use soulkit_api::panel::{
    Block, CHOSEN, Change, Chosen, Each, End, Mark, Order, Outcome, Press, Pressed, Progress,
};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;
use soulkit_api::{Fault, Reason, Refused, Unknown, Value as _};

use super::agree::Wish;
use super::apply::{APPLYING, MOST_QUESTIONS, NOT_CERTAIN};
use super::judge::{Seen, asked_by};
use super::{CHECKING, Job, Part, at, chosen};
use crate::data::{
    Answer, MOST_ASKED, Place, asked, exactly, field, fields, hidden, map, plain, short, shown,
    text,
};
use crate::desk::{Desk, Owner};
use crate::disk::{Care, Open};
use crate::files::{Moving, Way};
use crate::pages::{Closed, Described, View, of_place};
use crate::raw::{Button, blocks_for, is_for_chosen, rank};
use crate::rights::{For, Grant, Verb};

/// Work of all people that is remembered. The oldest that is over goes first.
const MOST: usize = 100;
/// How long what is over can still be found.
const KEPT: Duration = Duration::from_secs(600);

/// Work that goes on after the answer to whoever has begun it.
#[derive(Clone)]
struct Work {
    order: String,
    owner: Owner,
    place: Place,
    title: String,
    since: u64,
    progress: Progress,
    over: Option<Instant>,
}

/// All of it. After a restart it is found again by `open.jsonl`, and the log hears its end in any case.
#[derive(Default)]
pub struct Orders(Mutex<Vec<Work>>);

impl fmt::Debug for Orders {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Orders({})", self.all().len())
    }
}

impl Orders {
    fn all(&self) -> MutexGuard<'_, Vec<Work>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn add(&self, work: Work) {
        let mut all = self.all();
        if all.len() >= MOST {
            let over = all.iter().position(|work| work.over.is_some());
            all.remove(over.unwrap_or(0));
        }
        all.push(work);
    }
}

/// What a button is called, and what was typed, for the question and the log.
#[derive(Clone)]
struct Said {
    title: String,
    asks: Vec<Message>,
    /// It gives power, and nobody has been asked yet: its plugin always asks before it does anything,
    /// and `asks` belongs to that question.
    is_open: bool,
    /// Without secrets.
    detail: String,
    names: String,
    /// The file whose preview was agreed to.
    file: Option<Moving>,
    /// The objects it is done to, of a button for several.
    chosen: Option<Vec<Chosen>>,
    /// What its plugin has said and a person has agreed to in the game already.
    agreed: Option<String>,
}

impl Desk {
    /// Does something on a page, once.
    pub(super) fn press(&self, job: Job<'_>, question: &Data) -> Answer {
        let place = Place::read(question)?;
        let name = text(question, "button").ok_or_else(hidden)?;
        let typed = map(question, "values").cloned().unwrap_or_default();
        let wanted = chosen::read(question, &place)?;
        // Whether there is anything at all comes first.
        let absent = match self.sees(&place, For::Changing) {
            Err(absent) if absent.reason == Reason::Offline => {
                self.sees(&place, For::Showing)?;
                Some(absent)
            }
            seen => seen.map(|()| None)?,
        };
        self.work(job.id, "checking", None);
        let part = Part {
            plugin: place.plugin.clone(),
            changes: vec![(0, Change::on(&*place.page, place.object.as_deref()))],
        };
        let until = Instant::now() + CHECKING;
        let seen = self.look(std::slice::from_ref(&part), until);
        let seen = seen.into_iter().next().unwrap_or_default();
        if !seen.has("do") {
            return Err(hidden());
        }
        if let Some(absent) = absent {
            // Out of the game nothing is done. What they may not do anyway is said to be that.
            let view = self.pressed_view(&place, &seen, For::Showing)?;
            let closed = view.buttons.get(name).and_then(|own| own.closed.as_ref());
            let refuse = |closed: &Closed| Refused::new(Reason::NotAllowed, closed.text());
            return Err(closed.map_or(absent, refuse));
        }
        let view = self.pressed_view(&place, &seen, For::Changing)?;
        if place.object.is_some()
            && let Some(Err(refused)) = seen.places.get(&place)
        {
            return Err(refused.clone());
        }
        let file = text(question, "file").map(|id| {
            let file = self.files.get(Way::In, id);
            let file = file.filter(|file| file.place == place && file.block == name);
            file.ok_or_else(|| {
                let text = "This file is not there any more. Begin again.";
                Refused::new(Reason::NotFound, text)
            })
        });
        let file = file.transpose()?;
        let (button, fields) = self.may_press(&view, name, file.as_ref())?;
        verify(&fields, &typed)?;
        if is_for_chosen(&view.said, name) != wanted.is_some() {
            let text = "This does not say which objects are meant, or it is not for several.";
            return Err(Refused::new(Reason::Invalid, text));
        }
        let step = question.field("step");
        if step.is_some_and(|step| *step != Data::Null) {
            // The interface cannot ask a plugin about one step, and with all of it, it would be done.
            return Ok(data!({ "done": Data::Fields(BTreeMap::new()) }));
        }
        if rank(&button.mark) == rank(&Mark::Power) {
            hardly_shown(&fields, &typed)?;
        }
        let mut said = said(&seen, &view, &place, &button, &fields, &typed);
        if let Some(file) = file {
            said.add(file)?;
        }
        let has_power = rank(&button.mark) == rank(&Mark::Power);
        let asks_itself = said.file.is_none() && button.block.get("asks") == Some(true);
        said.is_open = has_power && asks_itself;
        let Some(wanted) = wanted else {
            if has_power && !said.is_open {
                self.agree_to_press(job, &place, &seen, name, &said)?;
                // What its plugin has said of the file was in the question.
                let preview = said.file.as_ref().and_then(|file| file.preview.as_ref());
                said.agreed = preview.map(|(text, _)| text.clone());
            }
            return self.send(job, (&place, &part), &seen, name, &typed, &said);
        };
        let can = |known: &Arc<Described>| known.said.can.iter().any(|can| can == CHOSEN);
        if !seen.known().is_some_and(can) {
            let text = "This plugin cannot do it to several objects at once.";
            return Err(Refused::new(Reason::NotUnderstood, text));
        }
        // What this person may not do to one is no reason to leave the others.
        let refusals = self.closed_for(&place, &button, &wanted)?;
        let is_open = |one: &&Chosen| !refusals.contains_key(&one.object);
        let open: Vec<_> = wanted.iter().filter(is_open).cloned().collect();
        if open.is_empty() {
            let ends = chosen::ends(&wanted, &refusals, Vec::new());
            return Ok(data!({ "done": data!({ "objects": ends.into_data() }) }));
        }
        said.name(&open, has_power)?;
        let part = chosen::part(&place, &open);
        said.chosen = Some(open);
        if has_power && !said.is_open {
            self.agree_to_press(job, &place, &seen, name, &said)?;
        }
        let mut answer = self.send(job, (&place, &part), &seen, name, &typed, &said)?;
        let Data::Fields(all) = &mut answer else {
            return Ok(answer);
        };
        if let Some(Data::Fields(done)) = all.get_mut("done") {
            let said = done.get("objects");
            let said = said.and_then(|all| Vec::<Each>::read(all, Unknown::Skipped).ok());
            let ends = chosen::ends(&wanted, &refusals, said.unwrap_or_default());
            done.insert("objects".to_owned(), ends.into_data());
        } else {
            // It goes on, and its end tells of the others.
            let mut ends = chosen::ends(&wanted, &refusals, Vec::new());
            ends.retain(|one| refusals.contains_key(&one.object));
            all.insert("objects".to_owned(), ends.into_data());
        }
        Ok(answer)
    }

    /// The page as this person has it at this moment.
    fn pressed_view(&self, place: &Place, seen: &Seen, is_for: For) -> Answer<View> {
        let known = seen.known().ok_or_else(hidden)?;
        let info = known.page(&place.page).ok_or_else(hidden)?;
        let of = of_place(info, place.object.as_deref());
        seen.view(self, &place.page, of, is_for)
    }

    /// Whether they may do it, and the fields that are typed before. A field that tells its plugin
    /// what stands in it is one as well, if it may be changed.
    /// Of what takes a file, `file` is the one whose preview was seen.
    fn may_press(
        &self,
        view: &View,
        name: &str,
        file: Option<&Moving>,
    ) -> Answer<(Button, BTreeMap<String, Block>)> {
        self.is_open()?;
        let by_path = |blocks: Vec<Block>| {
            let named = blocks
                .into_iter()
                .filter_map(|block| Some((block.path()?.to_owned(), block)));
            named.collect()
        };
        if let Some(button) = view.buttons.get(name) {
            if let Some(closed) = &button.closed {
                return Err(Refused::new(Reason::NotAllowed, closed.text()));
            }
            let mut button = button.clone();
            if button.block.is_export() || !button.block.is_import() && file.is_some() {
                return Err(hidden());
            }
            if button.block.is_import() {
                let preview = file.and_then(|file| Some((file, file.preview.as_ref()?)));
                let (file, (_, mark)) = preview.ok_or_else(|| {
                    let text = "Look first at what the file would do.";
                    Refused::new(Reason::Invalid, text)
                })?;
                self.raise(&mut button, mark, file)?;
            }
            let inner = button.block.blocks().into_iter();
            let fields = inner.flat_map(|block| block.values()).collect();
            return Ok((button, by_path(fields)));
        }
        let field = view.fields.get(name);
        let block = field.and_then(|field| field.block.as_ref());
        let block = block.filter(|block| block.get::<bool>("tell") == Some(true));
        let (Some(field), Some(block), None) = (field, block, file) else {
            return Err(hidden());
        };
        if let Some(closed) = &field.closed {
            return Err(Refused::new(Reason::NotAllowed, closed.text()));
        }
        if field.has_power() || field.proposes {
            let text = "What stands here is only sent once it is saved.";
            return Err(Refused::new(Reason::NotAllowed, text));
        }
        let button = Button {
            block: block.clone(),
            mark: field.mark.clone(),
            closed: None,
        };
        Ok((button, by_path(vec![block.clone()])))
    }

    /// A file can give more power than others, and then needs more rights.
    fn raise(&self, button: &mut Button, mark: &Mark, file: &Moving) -> Answer<()> {
        button.raise(mark);
        let refuse = |closed: Closed| Err(Refused::new(Reason::NotAllowed, closed.text()));
        if button.mark == Mark::Locked {
            return refuse(Closed::Locked);
        }
        for verb in button.needs() {
            let (place, path) = (&file.place, Some(&*file.block));
            if self.grants(verb, place, path, For::Changing)? != Grant::Yes {
                let node = verb.node(&place.plugin, &place.page, path);
                return refuse(Closed::Right(node));
            }
        }
        Ok(())
    }

    fn agree_to_press(
        &self,
        job: Job<'_>,
        place: &Place,
        seen: &Seen,
        name: &str,
        said: &Said,
    ) -> Answer<()> {
        let file = said.file.as_ref();
        let may = |desk: &Self| -> Answer<()> {
            let (button, _) =
                desk.may_press(&desk.pressed_view(place, seen, For::Changing)?, name, file)?;
            let chosen = said.chosen.as_deref().unwrap_or_default();
            let closed = desk.closed_for(place, &button, chosen)?;
            closed.into_values().next().map_or(Ok(()), Err)
        };
        let places = said.chosen.as_ref().map_or_else(
            || vec![place.clone()],
            |chosen| {
                let of = |one: &Chosen| Place {
                    object: Some(one.object.clone()),
                    ..place.clone()
                };
                chosen.iter().map(of).collect()
            },
        );
        let approves = |desk: &Self| {
            let has = |place| desk.grants(Verb::Approve, place, None, For::Changing);
            places.iter().all(|place| has(place) == Ok(Grant::Yes))
        };
        let wish = Wish {
            asks: &said.asks,
            may: &|desk| may(desk).is_ok(),
            approves: &approves,
        };
        let agreed = self.agree_to(job, &wish).map_err(super::No::refused);
        // It may have taken minutes, and rights can be gone since.
        agreed.and_then(|()| may(self))
    }

    fn send(
        &self,
        job: Job<'_>,
        (place, part): (&Place, &Part),
        seen: &Seen,
        name: &str,
        typed: &BTreeMap<String, Data>,
        said: &Said,
    ) -> Answer {
        let order = crate::data::random_name()?;
        // It is used up by this, whatever becomes of it.
        if let Some(file) = &said.file
            && self.files.take(Way::In, &file.id).is_none()
        {
            return Err(hidden());
        }
        let has_values = self.shared.settings.get().log.values;
        let detail = if has_values {
            &said.detail
        } else {
            &said.names
        };
        let line = |what: &str, order: &str| {
            let mut line = self.line(what);
            line["id"] = job.id.into();
            line["order"] = order.into();
            line["plugin"] = place.plugin.clone().into();
            line["places"] = part.places(seen);
            line["button"] = name.into();
            line["detail"] = detail.as_str().into();
            line
        };
        let open = Open {
            order: order.clone(),
            id: job.id.to_owned(),
            who: self.owner.player(),
            person: self.owner.shown().to_owned(),
            by: self.owner.inviter().map(str::to_owned),
            plugin: place.plugin.clone(),
            at: crate::now(),
            // Only its plugin can say what has become of it.
            wanted: json!([{ "page": place.page, "object": place.object, "do": name, "title": said.title }]),
            places: part.places(seen),
            care: Care::Runs,
        };
        let disk = &self.shared.disk;
        let begun = disk.opens.add(std::slice::from_ref(&open));
        let begun = begun.and_then(|()| self.shared.note(line("wanted", &order)));
        begun.map_err(|error| {
            let _ = disk.opens.close(&[&order]);
            self.shared
                .server
                .warn(&format!("the log cannot be written: {error}"));
            let text =
                "SoulPanel cannot write its log, so nothing was done. The console says more.";
            Refused::new(Reason::NotSaved, text)
        })?;
        self.work(job.id, "saving", None);
        let mut press = Press::new(&*order, &*place.page, name);
        press.object.clone_from(&place.object);
        press.values.clone_from(typed);
        press.objects.clone_from(&said.chosen);
        press.file = said.file.as_ref().map(|file| file.file.clone());
        let ended = self.sent(job, part, seen, &mut press, said);
        let (word, says, why, is_over) = match &ended {
            Ended::Done(done) | Ended::Unsaved(done) if is_nothing(done) => {
                ("refused", "done to none of them", why_not(done), true)
            }
            Ended::Done(done) => ("saved", "done", why_not(done), true),
            Ended::Unsaved(done) => (
                "in-force",
                "done, not on the disk yet",
                why_not(done),
                false,
            ),
            Ended::Works(_) => ("unknown", "it is at work on it", String::new(), false),
            Ended::Refused(no) => ("refused", "refused", no.text.clone(), true),
            Ended::Unknown => (
                "unknown",
                "nobody knows whether it was done",
                String::new(),
                false,
            ),
        };
        let mut line = line("done", &order);
        line["result"] = word.into();
        line["text"] = format!("{}: {says}", said.title).into();
        if !why.is_empty() {
            line["why"] = why.into();
        }
        self.shared.note_if_possible(line);
        let closed = if is_over {
            disk.opens.close(&[&order])
        } else {
            // From now on it is asked for by the number its plugin knows.
            let known = if let Ended::Works(id) = &ended {
                id
            } else {
                &press.id
            };
            if *known == order {
                disk.opens.leave(&order)
            } else {
                let left = Open {
                    order: known.clone(),
                    care: Care::Left,
                    ..open
                };
                let kept = disk.opens.add(&[left]);
                kept.and_then(|()| disk.opens.close(&[&order]))
            }
        };
        if let Err(error) = closed {
            self.shared
                .server
                .warn(&format!("open.jsonl cannot be written: {error}"));
        }
        if self.shared.settings.get().messages.saves && matches!(word, "saved" | "in-force") {
            let what = Message::text(said.title.clone()).tone(Tone::Value);
            self.shared
                .server
                .tell(self.owner.who, vec![Message::new("saves.done").arg(what)]);
        }
        if !matches!(ended, Ended::Refused(_)) {
            self.show_again(part);
        }
        match ended {
            Ended::Done(pressed) | Ended::Unsaved(pressed) => {
                let view = self.pressed_view(place, seen, For::Changing);
                Ok(data!({ "done": self.shown_end(place, view.ok().as_ref(), *pressed) }))
            }
            Ended::Works(order) => {
                self.shared.orders.add(Work {
                    order: order.clone(),
                    owner: self.owner.clone(),
                    place: place.clone(),
                    title: said.title.clone(),
                    since: crate::now(),
                    progress: Progress::going_on(),
                    over: None,
                });
                Ok(data!({ "order": order }))
            }
            Ended::Refused(no) => Err(no),
            Ended::Unknown => Err(Refused::new("unknown".into(), NOT_CERTAIN)),
        }
    }

    /// Sends it, and again only if the plugin wants a yes, which is another request each time.
    fn sent(
        &self,
        job: Job<'_>,
        part: &Part,
        seen: &Seen,
        press: &mut Press,
        said: &Said,
    ) -> Ended {
        let place = Place {
            plugin: part.plugin.clone(),
            page: press.page.clone(),
            object: press.object.clone(),
        };
        let order = press.id.clone();
        // What a file would do was part of the question, if there was one.
        let mut agreed = said.agreed.clone();
        let mut questions = 0;
        loop {
            let request = self.asked().sign(press.clone());
            let answer = self.ask_once(&place.plugin, "do", request, APPLYING);
            let outcome = Outcome::<Pressed>::read(answer);
            if said.is_open
                && !press.asked
                && matches!(outcome, Ok(Outcome::Done { .. } | Outcome::Order(_)))
            {
                self.shared.server.warn(&format!(
                    "{} says that its button {} always asks first, and it has not",
                    place.plugin,
                    exactly(&press.button)
                ));
            }
            let wants = match outcome {
                Ok(Outcome::Done { done, saved, .. }) => {
                    return if saved {
                        Ended::Done(Box::new(done))
                    } else {
                        Ended::Unsaved(Box::new(done))
                    };
                }
                Ok(Outcome::Order(order)) => return Ended::Works(order),
                Ok(Outcome::Ask(text)) => text,
                Err(Fault::Refused(no)) => return Ended::Refused(no),
                Err(Fault::Missing(_)) => {
                    let text = format!("{} was switched off. Nothing was done.", place.plugin);
                    return Ended::Refused(Refused::new(Reason::Off, text));
                }
                Ok(_) | Err(_) => return self.ended(&place.plugin, seen, &press.id),
            };
            if press.asked {
                break;
            }
            // Nobody is asked twice for the same.
            if agreed.as_ref() == Some(&plain(&wants)) {
                press.id = format!("{order}-asked");
                press.asked = true;
                continue;
            }
            if questions == MOST_QUESTIONS {
                break;
            }
            questions += 1;
            let mut said = said.clone();
            if !said.is_open {
                said.asks.clear();
            }
            said.asks.push(asked_by(part, seen, &wants));
            if let Err(no) = self.agree_to_press(job, &place, seen, &press.button, &said) {
                return Ended::Refused(no);
            }
            // As for a save: the yes is one to this question only.
            agreed = Some(plain(&wants));
            press.id = format!("{order}-again-{questions}");
        }
        let text = "The plugin wants to be asked again and again. Nothing was done.";
        Ended::Refused(Refused::new("not-agreed".into(), text))
    }

    /// What became of something without an answer, as far as its plugin knows it.
    fn ended(&self, plugin: &str, seen: &Seen, order: &str) -> Ended {
        if !seen.has("order") {
            return Ended::Unknown;
        }
        let Some(progress) = self.shared.progress(plugin, &self.asked(), order) else {
            return Ended::Unknown;
        };
        let answer = progress
            .answer
            .map(|answer| Outcome::<Pressed>::read(Ok(answer)));
        match (progress.end, answer) {
            (None, _) => Ended::Works(order.to_owned()),
            (Some(End::Done), Some(Ok(Outcome::Done { done, .. }))) => Ended::Done(Box::new(done)),
            (Some(End::Unsaved), Some(Ok(Outcome::Done { done, .. }))) => {
                Ended::Unsaved(Box::new(done))
            }
            (Some(End::Refused), Some(Err(Fault::Refused(no)))) => Ended::Refused(no),
            _ => Ended::Unknown,
        }
    }

    /// What was done as a browser gets it, without values this person may not see.
    fn shown_end(&self, place: &Place, view: Option<&View>, pressed: Pressed) -> Data {
        let mut all = Vec::new();
        all.extend(pressed.text.map(|text| ("text", text.into())));
        let is_for_one = pressed.objects.is_none();
        if let Some(each) = pressed.objects {
            all.push(("objects", self.seen_of(place, each).into_data()));
        }
        // Of several objects nobody could say whose values these are.
        if let Some(values) = pressed.values.filter(|_| is_for_one) {
            let sees = |path: &str| {
                view.map_or_else(
                    || self.sees_part(place, Some(path), true),
                    |view| {
                        view.fields
                            .get(path)
                            .is_some_and(|field| !field.is_secret())
                    },
                )
            };
            let values = values.into_iter().filter(|(path, _)| sees(path));
            all.push(("values", Data::Fields(values.collect())));
        }
        all.extend(pressed.link.map(|link| ("link", link.into_data())));
        if let (Some(blocks), Some(view)) = (pressed.blocks, view) {
            all.push(("blocks", blocks_for(view, &blocks.into_data())));
        }
        fields(all)
    }

    fn own_works(&self) -> Vec<Work> {
        let mut all = self.shared.orders.all();
        all.retain(|work| work.over.is_none_or(|over| over.elapsed() < KEPT));
        let own = all.iter().filter(|work| work.owner == self.owner);
        own.cloned().collect()
    }

    /// Takes up what went on before the last start of the server, if its plugin still knows it.
    fn find_old_works(&self) {
        let opens = self.shared.disk.opens.all().unwrap_or_default();
        for open in opens {
            let wanted = &open.wanted[0];
            let (Some(page), Some(button)) = (wanted["page"].as_str(), wanted["do"].as_str())
            else {
                continue;
            };
            let is_own = open.who == self.owner.player()
                && open.person == self.owner.shown()
                && open.by.as_deref() == self.owner.inviter();
            let is_it = |work: &Work| work.order == open.order && work.place.plugin == open.plugin;
            if !is_own || open.care == Care::Runs || self.shared.orders.all().iter().any(is_it) {
                continue;
            }
            let Some(progress) = self
                .shared
                .progress(&open.plugin, &self.asked(), &open.order)
            else {
                continue;
            };
            let title = wanted["title"].as_str().unwrap_or(button).to_owned();
            self.shared.orders.add(Work {
                place: Place {
                    plugin: open.plugin,
                    page: page.to_owned(),
                    object: wanted["object"].as_str().map(str::to_owned),
                },
                order: open.order,
                owner: self.owner.clone(),
                title,
                since: open.at,
                over: progress.end.is_some().then(Instant::now),
                progress,
            });
        }
    }

    /// The work this person has begun, how far it is, and what is over since a short time.
    pub(crate) fn orders(&self) -> Answer {
        self.is_open()?;
        self.find_old_works();
        let mut all = Vec::new();
        for mut work in self.own_works() {
            if work.over.is_none() {
                let plugin = &work.place.plugin;
                if let Some(progress) = self.shared.progress(plugin, &self.asked(), &work.order) {
                    work.over = progress.end.is_some().then(Instant::now);
                    work.progress = progress;
                    let mut held = self.shared.orders.all();
                    let is_it = |held: &&mut Work| {
                        held.order == work.order && held.place.plugin == work.place.plugin
                    };
                    if let Some(held) = held.iter_mut().find(is_it) {
                        (held.over, held.progress) = (work.over, work.progress.clone());
                    }
                }
            }
            all.push(self.shown_work(work));
        }
        Ok(data!({ "orders": all }))
    }

    fn shown_work(&self, work: Work) -> Data {
        let Work {
            order,
            place,
            title,
            since,
            progress,
            ..
        } = work;
        let mut all = vec![
            ("id", order.into()),
            ("title", title.into()),
            ("since", field(since)),
        ];
        all.extend(progress.share.map(|share| ("share", share.into())));
        all.extend(progress.text.map(|text| ("text", text.into())));
        match progress.end {
            Some(end) => all.push(("end", end.into_data())),
            None => all.push(("cancel", (progress.cancel == Some(true)).into())),
        }
        let answer = progress
            .answer
            .map(|answer| Outcome::<Pressed>::read(Ok(answer)));
        match answer {
            Some(Ok(Outcome::Done { done, .. })) => {
                let done = self.shown_end(&place, None, done);
                all.push(("answer", data!({ "done": done })));
            }
            Some(Err(Fault::Refused(no))) => {
                all.push(("answer", crate::data::sent(Err(no))));
            }
            _ => {}
        }
        place.with(all)
    }

    /// Asks the plugin to stop work this person has begun. Whether it does, its progress says.
    pub(crate) fn cancel(&self, question: &Data) -> Answer {
        let wanted = text(question, "order").ok_or_else(hidden)?;
        let plugin = text(question, "plugin");
        let is_it = |work: &&Work| {
            work.order == wanted
                && work.over.is_none()
                && plugin.is_none_or(|plugin| plugin == work.place.plugin)
        };
        self.find_old_works();
        let all = self.own_works();
        let work = all.iter().find(is_it).ok_or_else(hidden)?;
        self.sees(&work.place, For::Changing)?;
        let mut order = Order::new(&*work.order);
        order.cancel = true;
        let until = Instant::now() + crate::desk::READING;
        self.read(self.ask_of(&work.place, "order", order), until)?;
        Ok(fields([]))
    }
}

impl Said {
    /// The same with a file: whoever is asked in the game sees all its plugin has said of it.
    fn add(&mut self, file: Moving) -> Answer<()> {
        let (text, mark) = file.preview.clone().ok_or_else(hidden)?;
        let name = format!("{}, {} bytes", file.name, file.bytes);
        if rank(&mark) == rank(&Mark::Power) && text.chars().count() > MOST_ASKED {
            let text = "This file gives power over the server, and what it would do is too long to be \
                        shown in the game, where you would have to agree to it.";
            return Err(Refused::new(Reason::Limit, text));
        }
        let shown = Message::text(format!("{name}: {text}")).tone(Tone::Value);
        self.asks
            .push(Message::new("ask.value").arg(self.title.clone()).arg(shown));
        self.detail = format!("{name}: {}", short(&text, 200));
        "a file".clone_into(&mut self.names);
        self.file = Some(file);
        Ok(())
    }
}

impl Said {
    /// The same with the objects it is done to: whoever is asked in the game sees all of them.
    fn name(&mut self, chosen: &[Chosen], has_power: bool) -> Answer<()> {
        let names = chosen.iter().map(|one| Data::from(one.object.clone()));
        let names = asked(Some(&names.collect::<Vec<_>>().into()));
        if let Some(names) = names {
            let shown = Message::text(names).tone(Tone::Value);
            self.asks
                .push(Message::new("ask.value").arg(self.title.clone()).arg(shown));
        } else if has_power {
            let text = "This gives power over the server, and the names of these objects are too long \
                        to be shown in the game, where you would have to agree to it. Choose fewer.";
            return Err(Refused::new(Reason::Limit, text));
        }
        Ok(())
    }
}

/// Whether a button for several objects was done to none.
fn is_nothing(done: &Pressed) -> bool {
    let mut each = done.objects.iter().flatten().peekable();
    each.peek().is_some() && each.all(|one| one.refused.is_some())
}

/// What a plugin has not done to some of several objects, for the log.
fn why_not(done: &Pressed) -> String {
    let each = done.objects.iter().flatten();
    let one = |one: &Each| {
        let why = one.refused.as_ref()?.word();
        Some(format!("{}: {}", exactly(&one.object), plain(why)))
    };
    let all: Vec<_> = each.filter_map(one).collect();
    short(&all.join(", "), super::MOST_DETAIL)
}

/// How pressing a button has ended.
enum Ended {
    Done(Box<Pressed>),
    Unsaved(Box<Pressed>),
    Works(String),
    Refused(Refused),
    Unknown,
}

/// Whether what was typed fits the fields of the button.
fn verify(fields: &BTreeMap<String, Block>, typed: &BTreeMap<String, Data>) -> Answer<()> {
    let one = |(path, value): (&String, &Data)| {
        let Some(block) = fields.get(path) else {
            return Some(at(0, Some(path), "There is no such field."));
        };
        let is_known = block.shape().and_then(|shape| shape.usable()).is_some();
        if !is_known {
            return Some(at(
                0,
                Some(path),
                "This version does not know what it may be.",
            ));
        }
        let wrong = block.check(value).err()?;
        Some(at(0, Some(path), format!("{wrong}.")))
    };
    let wrong: Vec<_> = typed.iter().filter_map(one).collect();
    if wrong.is_empty() {
        return Ok(());
    }
    let first = wrong.iter().find_map(|at| at.text.clone());
    let refused = Refused::new(Reason::Invalid, first.unwrap_or_default());
    Err(refused.at_places(wrong))
}

/// Refuses what was typed for a button that gives power if nobody could read all of it in the game.
fn hardly_shown(fields: &BTreeMap<String, Block>, typed: &BTreeMap<String, Data>) -> Answer<()> {
    let is_so = |(path, value): &(&String, &Data)| {
        let is_open = fields.get(*path).is_some_and(|block| !block.is_secret());
        is_open && asked(Some(value)).is_none()
    };
    let text = "This gives power over the server, and is too long to be shown in the game, where you \
                would have to agree to it.";
    let wrong: Vec<_> = typed
        .iter()
        .filter(is_so)
        .map(|(path, _)| at(0, Some(path), text))
        .collect();
    if wrong.is_empty() {
        return Ok(());
    }
    Err(Refused::new(Reason::Limit, text).at_places(wrong))
}

fn said(
    seen: &Seen,
    view: &View,
    place: &Place,
    button: &Button,
    fields: &BTreeMap<String, Block>,
    typed: &BTreeMap<String, Data>,
) -> Said {
    let plugin = plain(seen.title().unwrap_or(&place.plugin));
    let mut whole = format!("{plugin} · {}", plain(&view.info.title));
    if let Some(object) = &place.object {
        whole = format!("{whole} · {}", exactly(object));
    }
    let title = button.block.get::<String>("title");
    let title = plain(&title.unwrap_or_else(|| button.block.id().to_owned()));
    let name = |path: &String| {
        let title = fields
            .get(path)
            .and_then(|block| block.get::<String>("title"));
        plain(&title.unwrap_or_else(|| path.clone()))
    };
    let is_secret = |path: &String| fields.get(path).is_none_or(Block::is_secret);
    let line = |all: &dyn Fn(&Data) -> String| {
        let one = |(path, value): (&String, &Data)| {
            let value = if is_secret(path) {
                "a secret".to_owned()
            } else {
                all(value)
            };
            format!("{}: {value}", name(path))
        };
        typed.iter().map(one).collect::<Vec<_>>().join(", ")
    };
    let ask = |what: String| {
        Message::new("ask.value")
            .arg(whole.clone())
            .arg(Message::text(what).tone(Tone::Value))
    };
    let mut asks = vec![ask(title.clone())];
    if !typed.is_empty() {
        asks.push(ask(line(&|value| {
            asked(Some(value)).unwrap_or_else(|| shown(Some(value)))
        })));
    }
    Said {
        title: format!("{plugin}: {title}"),
        asks,
        is_open: false,
        detail: line(&|value| shown(Some(value))),
        names: typed.keys().map(name).collect::<Vec<_>>().join(", "),
        file: None,
        chosen: None,
        agreed: None,
    }
}
