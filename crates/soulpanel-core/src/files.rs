//! Files into a plugin and out of it, piece by piece (specification 12). A piece is handed on and
//! forgotten: here is only how far a file is, and for each step the rights are looked at again.

use std::collections::VecDeque;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use soulkit_api::panel::{
    self, Block, Export, Given, Import, Incoming, Limits, MOST_PIECE, Mark, Outgoing, PageText,
    Taken,
};
use soulkit_api::sdk::calls::Data;
use soulkit_api::{Reason, Refused, Unknown, Value as _, Wrong};

use crate::data::{
    Answer, Place, count, field, fields, hidden, map, plain, random_name, short, text,
};
use crate::desk::{Desk, READING};
use crate::pages::View;
use crate::raw::{Button, blocks_for};
use crate::rights::{For, Grant, Verb};
use crate::settings;

/// How long somebody can go on with a file after the last step of it. Until then another one waits.
const RESUMED: Duration = Duration::from_secs(600);
/// Letters of the number a browser gives to a file, and of the name of a file.
const MOST_ID: usize = 64;
const MOST_NAME: usize = 255;
/// Letters of what a plugin says about a file.
const MOST_SAID: usize = 2000;
/// Hours that count for the amount of a day.
const DAY: u64 = 24;

/// Which way a file goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Way {
    In,
    Out,
}

impl Way {
    const fn function(self) -> &'static str {
        match self {
            Self::In => "import",
            Self::Out => "export",
        }
    }

    fn fits(self, block: &Block) -> bool {
        match self {
            Self::In => block.is_import(),
            Self::Out => block.is_export(),
        }
    }
}

/// A file on its way.
#[derive(Clone, Debug)]
pub struct Moving {
    /// The number its browser has given it, and the one its plugin knows. What a browser makes up
    /// could be the number of somebody else's.
    pub id: String,
    pub file: String,
    pub place: Place,
    pub block: String,
    pub name: String,
    pub bytes: u64,
    at: u64,
    needs: Vec<Verb>,
    /// What it would do, as far as somebody has seen it, and how much power that gives.
    pub preview: Option<(String, Mark)>,
    used: Instant,
    /// Whether all of it was fetched, so that it holds up no other one.
    is_over: bool,
}

/// The files of one session: one in each way.
#[derive(Debug, Default)]
pub struct Files(Mutex<[Option<Moving>; 2]>);

impl Files {
    fn all(&self) -> MutexGuard<'_, [Option<Moving>; 2]> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// What is on this way, if it has this number.
    pub fn get(&self, way: Way, id: &str) -> Option<Moving> {
        let one = self.all()[way as usize].clone();
        one.filter(|moving| moving.id == id)
    }

    /// The same, and it is not there any more.
    pub fn take(&self, way: Way, id: &str) -> Option<Moving> {
        self.all()[way as usize].take_if(|moving| moving.id == id)
    }

    /// Notes something about a file, unless it has gone meanwhile.
    fn change(&self, way: Way, id: &str, change: impl FnOnce(&mut Moving)) {
        let mut all = self.all();
        let one = all[way as usize].as_mut();
        if let Some(moving) = one.filter(|moving| moving.id == id) {
            moving.used = Instant::now();
            change(moving);
        }
    }

    /// Puts a new one there. What was there before and nobody has used for long comes back, and one
    /// that is still at work refuses it.
    fn begin(&self, way: Way, new: Moving) -> Answer<Option<Moving>> {
        let mut all = self.all();
        let place = &mut all[way as usize];
        let at_work = place.as_ref().filter(|before| {
            before.id != new.id && !before.is_over && before.used.elapsed() < RESUMED
        });
        if let Some(before) = at_work {
            let running = before.place.with([
                ("id", before.id.clone().into()),
                ("block", before.block.clone().into()),
                ("name", before.name.clone().into()),
                ("bytes", field(before.bytes)),
                ("at", field(before.at)),
            ]);
            let text = "Another file is on its way in this session. Wait for it or cancel it.";
            return Err(Refused::new(Reason::Busy, text).with("running", running));
        }
        Ok(place.replace(new))
    }
}

/// How many bytes have come and gone in files, by the hour.
#[derive(Debug, Default)]
pub struct Amount(Mutex<VecDeque<(u64, u64)>>);

impl Amount {
    /// Counts these, if they are not too many for a day.
    fn take(&self, bytes: u64, most: u64, hour: u64) -> bool {
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        all.retain(|(then, _)| *then + DAY > hour);
        let sum: u64 = all.iter().map(|(_, bytes)| bytes).sum();
        let fits = sum.saturating_add(bytes) <= most;
        match all.back_mut() {
            _ if !fits => {}
            Some((then, all)) if *then == hour => *all += bytes,
            _ => all.push_back((hour, bytes)),
        }
        fits
    }
}

/// Whether nothing more can become of a file after this.
fn is_final(no: &Refused) -> bool {
    let word = no.reason.word();
    !["busy", "offline", "limit", "no-answer"].contains(&word)
}

fn invalid(text: impl Into<String>) -> Refused {
    Refused::new(Reason::Invalid, text)
}

impl Desk {
    /// One step of a file. Whatever a step cannot do ends the file, except for what passes.
    pub(crate) fn file(&self, way: Way, question: &Data, until: Instant) -> Answer {
        let id = text(question, "id").filter(|id| (1..=MOST_ID).contains(&id.len()));
        let id = id.ok_or_else(|| {
            Refused::new(Reason::NotUnderstood, "This file has no number of its own.")
        })?;
        if question.field("cancel") == Some(&Data::Bool(true)) {
            if let Some(moving) = self.files.take(way, id) {
                self.forget(way, &moving);
            }
            return Ok(fields([]));
        }
        let limits = self.files_allowed()?;
        if question.field("block").is_some() {
            return self.begin_file(way, id, question, &limits, until);
        }
        let moving = self.files.get(way, id).ok_or_else(|| {
            let text = "This file is not on its way any more. Begin again.";
            Refused::new(Reason::NotFound, text)
        })?;
        let answer = self.may_move(&moving).and_then(|()| match way {
            Way::In => self.take_in(&moving, question, &limits, until),
            Way::Out => self.give_out(&moving, question, &limits, until),
        });
        if answer.as_ref().is_err_and(is_final)
            && let Some(moving) = self.files.take(way, id)
        {
            self.forget(way, &moving);
        }
        answer
    }

    /// The limits for files, if there can be any.
    pub(crate) fn files_allowed(&self) -> Answer<settings::Files> {
        let limits = self.shared.settings.get().files.clone();
        if limits.enabled {
            return Ok(limits);
        }
        let text = "Files are switched off on this server.";
        Err(Refused::new(Reason::Off, text))
    }

    /// Counts these bytes for the day.
    pub(crate) fn amount(&self, bytes: usize, limits: &settings::Files) -> Answer<()> {
        let bytes = u64::try_from(bytes).unwrap_or(u64::MAX);
        let is_taken = self
            .shared
            .amount
            .take(bytes, limits.per_day_mb << 20, crate::now() / 3600);
        is_taken.then_some(()).ok_or_else(|| {
            let text = format!(
                "This server passes on {} MB in files a day, and that was reached.",
                limits.per_day_mb
            );
            Refused::new(Reason::Limit, text)
        })
    }

    /// The session is over: what has not become anything is given up. Waits for plugins.
    pub fn forget_files(&self) {
        for way in [Way::In, Way::Out] {
            let moving = self.files.all()[way as usize].take();
            if let Some(moving) = moving {
                self.forget(way, &moving);
            }
        }
    }

    /// Lets a plugin throw a file away. If it does not hear that, it does so by itself later.
    fn forget(&self, way: Way, moving: &Moving) {
        let ask = match way {
            Way::In => self.ask_of(&moving.place, "import", Import::cancel(&*moving.file)),
            Way::Out => self.ask_of(&moving.place, "export", Export::cancel(&*moving.file)),
        };
        self.call(vec![ask], Instant::now() + READING);
    }

    /// Whether they still may, asked again for each piece.
    fn may_move(&self, moving: &Moving) -> Answer<()> {
        self.sees(&moving.place, For::Changing)?;
        for verb in &moving.needs {
            let (place, path) = (&moving.place, Some(&*moving.block));
            if self.grants(*verb, place, path, For::Changing)? != Grant::Yes {
                let node = verb.node(&place.plugin, &place.page, path);
                let text = format!("You may not do this any more: {node} is missing.");
                return Err(Refused::new(Reason::NotAllowed, text));
            }
        }
        Ok(())
    }

    /// The block somebody wants to use, if they may.
    fn button_for_file(
        &self,
        way: Way,
        place: &Place,
        name: &str,
        until: Instant,
    ) -> Answer<Button> {
        let (described, view) = self.view_for(place, For::Changing, until)?;
        let button = view.buttons.get(name);
        let button = button.filter(|button| way.fits(&button.block));
        let button = button.ok_or_else(hidden)?.clone();
        if let Some(closed) = &button.closed {
            return Err(Refused::new(Reason::NotAllowed, closed.text()));
        }
        let can = described.said.can.iter().any(|can| can == panel::FILES);
        if !can || !described.has(way.function()) {
            let text = format!("{} offers files, but cannot pass any on.", described.title);
            return Err(Refused::new(Reason::Off, text));
        }
        Ok(button)
    }

    fn begin_file(
        &self,
        way: Way,
        id: &str,
        question: &Data,
        limits: &settings::Files,
        until: Instant,
    ) -> Answer {
        let place = Place::read(question)?;
        let block = text(question, "block").ok_or_else(hidden)?;
        let button = self.button_for_file(way, &place, block, until)?;
        let (mut name, mut bytes) = (String::new(), 0);
        if way == Way::In {
            name = plain(text(question, "name").unwrap_or_default());
            bytes = count(question, "bytes").map_or(0, |bytes| bytes as u64);
            if name.chars().count() > MOST_NAME {
                return Err(invalid("The name of this file is too long."));
            }
            let taken = button.block.takes(&name, bytes);
            taken.map_err(|why| invalid(format!("This file is not taken: {why}.")))?;
            fits_server(bytes, limits)?;
        }
        let known = self.files.get(way, id);
        if let Some(known) = &known {
            let is_same = known.place == place && known.block == block;
            if !is_same || way == Way::In && (&known.name, known.bytes) != (&name, bytes) {
                return Err(invalid("This number belongs to another file."));
            }
        } else {
            let new = Moving {
                id: id.to_owned(),
                file: random_name()?,
                place: place.clone(),
                block: block.to_owned(),
                name: name.clone(),
                bytes,
                at: 0,
                needs: button.needs().collect(),
                preview: None,
                used: Instant::now(),
                is_over: false,
            };
            if let Some(before) = self.files.begin(way, new)? {
                self.forget(way, &before);
            }
        }
        let moving = self.files.get(way, id).ok_or_else(hidden)?;
        let ask = match way {
            Way::In => {
                let mut file = Incoming::new(&*place.page, block, name, bytes);
                file.object.clone_from(&place.object);
                self.ask_of(&place, "import", Import::begin(&*moving.file, file))
            }
            Way::Out => {
                let mut file = Outgoing::new(&*place.page, block);
                file.object.clone_from(&place.object);
                self.ask_of(&place, "export", Export::begin(&*moving.file, file))
            }
        };
        let answer = self.read(ask, until).and_then(|answer| match way {
            Way::In => self.taken(&moving, &answer, None),
            Way::Out => self.given_file(&moving, &answer, limits),
        });
        if answer.as_ref().is_err_and(is_final)
            && let Some(moving) = self.files.take(way, id)
            && known.is_some()
        {
            self.forget(way, &moving);
        }
        answer
    }

    /// The next piece, or the end.
    fn take_in(
        &self,
        moving: &Moving,
        question: &Data,
        limits: &settings::Files,
        until: Instant,
    ) -> Answer {
        let here = || Ok(fields([("at", field(moving.at))]));
        if let Some(sum) = text(question, "checksum") {
            if moving.at < moving.bytes {
                return here();
            }
            let is_sum = sum.len() == 64 && sum.bytes().all(|digit| digit.is_ascii_hexdigit());
            if !is_sum {
                return Err(invalid("This is no checksum of a file."));
            }
            let (_, view) = self.view_for(&moving.place, For::Changing, until)?;
            let end = Import::end(&*moving.file, sum.to_ascii_lowercase());
            let answer = self.read(self.ask_of(&moving.place, "import", end), until)?;
            return self.taken(moving, &answer, Some(&view));
        }
        let Some(Data::Bytes(piece)) = question.field("piece") else {
            let text = "A step of a file has a piece, a checksum, or the place it begins at.";
            return Err(Refused::new(Reason::NotUnderstood, text));
        };
        if piece.is_empty() || piece.len() > MOST_PIECE {
            let text = format!("A piece of a file has 1 to {MOST_PIECE} bytes.");
            return Err(invalid(text));
        }
        // Sent twice or too early: they go on from what is there.
        if count(question, "at").map(|at| at as u64) != Some(moving.at) {
            return here();
        }
        if moving.at + piece.len() as u64 > moving.bytes {
            return Err(invalid("There is more of this file than was said."));
        }
        self.amount(piece.len(), limits)?;
        let piece = Import::piece(&*moving.file, moving.at, piece.clone());
        let answer = self.read(self.ask_of(&moving.place, "import", piece), until)?;
        self.taken(moving, &answer, None)
    }

    /// How much a plugin has, and what the file would do if `view` is there to show it.
    fn taken(&self, moving: &Moving, answer: &Data, view: Option<&View>) -> Answer {
        let wrong = |wrong: &Wrong| self.wrong_step(moving, wrong);
        let taken = Taken::read(answer, Unknown::Skipped).map_err(|why| wrong(&why))?;
        if taken.at > moving.bytes {
            return Err(wrong(&Wrong::new("it has more of the file than there is")));
        }
        // What was seen of it belongs to what came then. What comes now may be something else.
        if taken.at < moving.at {
            let text = "Its plugin has lost this file. Begin again.";
            return Err(Refused::new(Reason::NotFound, text));
        }
        self.files
            .change(Way::In, &moving.id, |moving| moving.at = taken.at);
        let mut all = vec![("at", field(taken.at))];
        if let (Some(preview), Some(view)) = (taken.preview, view) {
            if let Some(blocks) = &preview.blocks {
                panel::verify_page(&PageText::new(blocks.clone()), &Limits::new())
                    .map_err(|why| wrong(&why))?;
            }
            // The page may be a new one by now.
            let mut button = view.buttons.get(&moving.block).ok_or_else(hidden)?.clone();
            if let Some(mark) = &preview.mark {
                button.raise(mark);
            }
            let said = short(&plain(&preview.text), MOST_SAID);
            let mut shown = vec![
                ("text", said.clone().into()),
                ("mark", button.mark.clone().into_data()),
            ];
            let raw = map(answer, "preview").and_then(|preview| preview.get("blocks"));
            shown.extend(raw.map(|blocks| ("blocks", blocks_for(view, blocks))));
            all.push(("preview", fields(shown)));
            self.files.change(Way::In, &moving.id, |moving| {
                moving.preview = Some((said, button.mark));
            });
        }
        Ok(fields(all))
    }

    fn give_out(
        &self,
        moving: &Moving,
        question: &Data,
        limits: &settings::Files,
        until: Instant,
    ) -> Answer {
        let at = count(question, "at").ok_or_else(hidden)? as u64;
        let ask = self.ask_of(&moving.place, "export", Export::at(&*moving.file, at));
        let answer = self.read(ask, until)?;
        let shown = self.given_file(moving, &answer, limits)?;
        if let Some(Data::Bytes(piece)) = shown.field("piece") {
            self.amount(piece.len(), limits)?;
            let end = at + piece.len() as u64;
            self.files.change(Way::Out, &moving.id, |moving| {
                moving.at = end;
                moving.is_over = end >= moving.bytes;
            });
        }
        Ok(shown)
    }

    /// What a plugin gives of a file, once there is one.
    fn given_file(&self, moving: &Moving, answer: &Data, limits: &settings::Files) -> Answer {
        let given = Given::read(answer, Unknown::Skipped);
        let given = given.map_err(|why| self.wrong_step(moving, &why))?;
        let Some(file) = given.file else {
            return Ok(fields([]));
        };
        fits_server(file.bytes, limits)?;
        let name = short(&plain(&file.name), MOST_NAME);
        if moving.name.is_empty() {
            let place = &moving.place;
            let mut line = self.line("exported");
            line["plugin"] = place.plugin.clone().into();
            line["places"] = serde_json::json!([{
                "page": place.page, "object": place.object, "paths": []
            }]);
            line["text"] =
                format!("{}: a file was taken out ({})", place.plugin, moving.block).into();
            line["detail"] = format!("{name}, {} bytes", file.bytes).into();
            self.shared.note_if_possible(line);
        }
        self.files.change(Way::Out, &moving.id, |moving| {
            (moving.name, moving.bytes) = (name.clone(), file.bytes);
        });
        let mut all = vec![(
            "file",
            fields([
                ("name", name.into()),
                ("bytes", field(file.bytes)),
                ("checksum", file.checksum.into()),
            ]),
        )];
        if let Some(piece) = given.piece {
            if piece.0.len() > MOST_PIECE {
                return Err(self.wrong_step(moving, &Wrong::new("its piece is too long")));
            }
            all.push(("piece", Data::Bytes(piece.0)));
        }
        Ok(fields(all))
    }

    fn wrong_step(&self, moving: &Moving, wrong: &Wrong) -> Refused {
        let plugin = &moving.place.plugin;
        self.shared
            .server
            .warn(&format!("{plugin} answers wrongly about a file: {wrong}"));
        let text = format!("{plugin} has made a mistake. The console says more.");
        Refused::new("failed".into(), text)
    }
}

fn fits_server(bytes: u64, limits: &settings::Files) -> Answer<()> {
    if bytes <= limits.most_mb << 20 {
        return Ok(());
    }
    let text = format!("A file may have {} MB on this server.", limits.most_mb);
    Err(invalid(text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_day_has_so_many_bytes() {
        let amount = Amount::default();
        assert!(amount.take(60, 100, 5) && amount.take(40, 100, 20));
        assert!(!amount.take(1, 100, 28));
        // What came first is a day old.
        assert!(amount.take(60, 100, 29) && !amount.take(1, 100, 29));
    }
}
