//! The values and what is answered. Everything is under one lock and changes at once; the file
//! follows, and only then something counts as saved.

use std::collections::BTreeMap;
use std::fmt;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use soulkit_api::panel::{
    Apply, Asked, At, Change, Changed, Check, Checked, End, List, Mark, Order, Outcome, Owner,
    PageAsk, Press, Pressed, Progress, Read, Row, Rows, Stamped, State, Values, Would,
    not_understood,
};
use soulkit_api::sdk::calls::{Data, FromData};
use soulkit_api::sdk::{Error, ErrorCode, Result as SdkResult};
use soulkit_api::{Reason, Refused, Value as _, Version};

use crate::pages::{ANIMALS, COUNT, PASSWORD, SELL, SETTINGS, SUGGEST, WRITING, description, page};

/// So many answers are kept for whoever asks what became of a request.
const KEPT: usize = 1000;

/// How long the eggs are counted.
const COUNTING: Duration = Duration::from_secs(10);

/// Values with the number of the change that made them.
type Held = BTreeMap<String, (Data, u64)>;

#[derive(Clone, Default)]
struct Stock {
    /// The number of the last change.
    count: u64,
    settings: Held,
    animals: BTreeMap<String, Held>,
}

#[derive(Default)]
struct Inner {
    state: Stock,
    /// What was answered to each request, and the number of its change.
    answers: BTreeMap<String, (Data, u64)>,
    /// When the eggs were begun to be counted, by request; nothing if it was stopped.
    counts: BTreeMap<String, Option<Instant>>,
    /// The last change that is on the disk.
    written: u64,
    /// Why the later ones are not, if that has a reason.
    why: Option<String>,
}

impl Inner {
    /// Keeps an answer for whoever asks again.
    fn keep(&mut self, id: String, answer: &Data, count: u64) {
        if self.answers.len() >= KEPT {
            let oldest = self.answers.iter().min_by_key(|(_, (_, count))| *count);
            if let Some(oldest) = oldest.map(|(id, _)| id.clone()) {
                self.answers.remove(&oldest);
            }
        }
        self.answers.insert(id, (answer.clone(), count));
    }
}

/// A shop with some animals.
pub struct Shop {
    inner: Mutex<Inner>,
    changed: Mutex<Box<dyn Fn() + Send>>,
}

impl fmt::Debug for Shop {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Shop")
    }
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn version(count: u64) -> Version {
    count
        .to_string()
        .parse()
        .unwrap_or_else(|_| Version::none())
}

/// The version of a whole object.
fn whole(held: &Held) -> Version {
    version(held.values().map(|(_, count)| *count).max().unwrap_or(0))
}

fn stamped(path: &str, (value, count): &(Data, u64)) -> Stamped {
    if path == PASSWORD {
        Stamped::secret(*value != Data::from(""), version(*count))
    } else {
        Stamped::new(value.clone(), version(*count))
    }
}

fn all(held: &Held, paths: Option<&[String]>) -> Result<BTreeMap<String, Stamped>, Refused> {
    let one = |path: &String| {
        let held = held.get(path).ok_or_else(|| Refused::not_found(path))?;
        Ok((path.clone(), stamped(path, held)))
    };
    match paths {
        Some(paths) => paths.iter().map(one).collect(),
        None => held.keys().map(one).collect(),
    }
}

/// Whether a value can be this. The place in the request is for the refusal.
fn check(on: &str, path: &str, value: &Data, index: usize) -> Result<(), Refused> {
    let at = At::new(index).path(path);
    let fields = page(on).map(|page| page.values()).unwrap_or_default();
    let block = fields
        .get(path)
        .filter(|block| block.power() != Mark::Locked);
    let block = block.ok_or_else(|| Refused::not_found(path).at_places(vec![at.clone()]))?;
    let wrong = |text: String| {
        Refused::new(Reason::Invalid, "A value is wrong.").at_places(vec![at.text(text)])
    };
    if (path, value) == ("name", &Data::from("closed")) {
        return Err(wrong(
            "A shop called \"closed\" has no customers.".to_owned(),
        ));
    }
    block.check(value).map_err(|why| wrong(why.to_string()))
}

impl Stock {
    fn new() -> Self {
        let held = |values: Vec<(&str, Data)>| {
            let one = |(path, value): (&str, Data)| (path.to_owned(), (value, 1));
            values.into_iter().map(one).collect::<Held>()
        };
        let animal = |(name, kind, weight): (&str, &str, i64)| {
            let values = vec![("kind", kind.into()), ("weight", weight.into())];
            (name.to_owned(), held(values))
        };
        let animals = [
            ("leo", "lion", 190),
            ("max", "ape", 60),
            ("zoe", "zebra", 300),
        ];
        Self {
            count: 1,
            settings: held(vec![
                ("name", "Corner shop".into()),
                ("open", true.into()),
                ("price", 10.into()),
                ("command", "say Sold!".into()),
                (WRITING, 0.into()),
                ("door.greeting", "Hello".into()),
                (PASSWORD, "sesame-sesame".into()),
            ]),
            animals: animals.map(animal).into(),
        }
    }

    fn held(&self, on: &str, object: Option<&str>) -> Result<&Held, Refused> {
        let held = match (on, object) {
            (SETTINGS, None) => Some(&self.settings),
            (ANIMALS, Some(name)) => self.animals.get(name),
            _ => None,
        };
        held.ok_or_else(|| Refused::not_found("page or object"))
    }

    fn held_mut(&mut self, on: &str, object: Option<&str>) -> Result<&mut Held, Refused> {
        let held = match (on, object) {
            (SETTINGS, None) => Some(&mut self.settings),
            (ANIMALS, Some(name)) => self.animals.get_mut(name),
            _ => None,
        };
        held.ok_or_else(|| Refused::not_found("page or object"))
    }

    /// The state after these changes, and what they do. Nothing happens to this one.
    fn after(&self, changes: &[Change]) -> Result<(Self, Vec<Changed>), Refused> {
        let mut state = self.clone();
        state.count += 1;
        let one = |(index, change)| state.change(index, change);
        let done = changes
            .iter()
            .enumerate()
            .map(one)
            .collect::<Result<_, _>>()?;
        Ok((state, done))
    }

    fn change(&mut self, index: usize, change: &Change) -> Result<Changed, Refused> {
        change.verify().map_err(|wrong| not_understood(&wrong))?;
        let count = self.count;
        let object = change.object.as_deref();
        let mut done = Changed::new(&*change.page, change.object.clone());
        if let Some(values) = &change.make {
            let name = object.filter(|name| !name.is_empty() && change.page == ANIMALS);
            let name = name.ok_or_else(|| Refused::new(Reason::Invalid, "It needs a name."))?;
            if self.animals.contains_key(name) {
                return Err(Refused::new(Reason::Exists, "The name is taken."));
            }
            for (path, value) in values {
                check(ANIMALS, path, value, index)?;
            }
            for path in ["kind", "weight"] {
                if !values.contains_key(path) {
                    let at = At::new(index).path(path).text("An animal needs it.");
                    return Err(
                        Refused::new(Reason::Invalid, "A value is missing.").at_places(vec![at])
                    );
                }
            }
            let held = values
                .iter()
                .map(|(path, value)| (path.clone(), (value.clone(), count)));
            let held: Held = held.collect();
            (done.values, done.version) = (all(&held, None)?, Some(whole(&held)));
            self.animals.insert(name.to_owned(), held);
            return Ok(done);
        }
        let conflict = |at: At| {
            Err(Refused::new(Reason::Conflict, "It is another one by now.").at_places(vec![at]))
        };
        let held = self.held_mut(&change.page, object)?;
        if let Some(seen) = &change.remove {
            if change.page != ANIMALS {
                return Err(Refused::new(
                    Reason::Invalid,
                    "The settings cannot be removed.",
                ));
            }
            let now = whole(held);
            if *seen != now {
                return conflict(At::new(index).now(None, now));
            }
            self.animals.remove(object.unwrap_or_default());
            done.version = Some(Version::none());
            return Ok(done);
        }
        if change.unset.is_some() || change.add.is_some() || change.take.is_some() {
            return Err(Refused::new(
                Reason::Invalid,
                "Every value is always there.",
            ));
        }
        for (path, set) in change.set.iter().flatten() {
            let (old, seen) = held.get(path).cloned().unwrap_or((Data::Null, 0));
            let is_secret = path == PASSWORD;
            if set.version != version(seen) {
                let value = (!is_secret).then_some(old);
                return conflict(At::new(index).path(path).now(value, version(seen)));
            }
            check(&change.page, path, &set.value, index)?;
            if !is_secret {
                done.before.insert(path.clone(), old);
            }
            let new = (set.value.clone(), count);
            done.values.insert(path.clone(), stamped(path, &new));
            held.insert(path.clone(), new);
        }
        done.version = object.is_some().then(|| whole(held));
        Ok(done)
    }

    fn list(&self, list: &List) -> Result<Rows, Refused> {
        if list.page != ANIMALS {
            return Err(Refused::not_found("page with objects"));
        }
        let named = list.r#where.iter().map(|one| &one.path);
        let mut named = named.chain(list.sort.iter().map(|sort| &sort.path));
        if let Some(path) = named.find(|path| !["kind", "weight"].contains(&path.as_str())) {
            return Err(Refused::not_found(path));
        }
        let mut all_rows: Vec<_> = self.animals.iter().collect();
        if let Some(search) = &list.search {
            all_rows.retain(|(name, _)| name.contains(&search.to_lowercase()));
        }
        for one in &list.r#where {
            if one.from.is_some() || one.to.is_some() {
                return Err(Refused::new(Reason::NotUnderstood, "Only `is`."));
            }
            let is = one.is.clone().unwrap_or_default();
            all_rows.retain(|(_, held)| {
                held.get(&one.path)
                    .is_some_and(|(value, _)| is.contains(value))
            });
        }
        for sort in list.sort.iter().rev() {
            let key = |held: &Held| match held.get(&sort.path) {
                Some((Data::Int(number), _)) => (*number, String::new()),
                Some((Data::Text(text), _)) => (0, text.clone()),
                _ => (0, String::new()),
            };
            all_rows.sort_by(|(_, a), (_, b)| {
                let order = key(a).cmp(&key(b));
                if sort.down { order.reverse() } else { order }
            });
        }
        let start: usize = list
            .after
            .as_ref()
            .and_then(|after| after.parse().ok())
            .unwrap_or(0);
        let count = list.count.map_or(50, |count| count as usize).clamp(1, 1000);
        let row = |(name, held): &(&String, &Held)| {
            let mut row = Row::new(*name, all(held, list.paths.as_deref())?);
            row.version = Some(whole(held));
            Ok(row)
        };
        let rows = all_rows.iter().skip(start).take(count).map(row);
        let mut rows = Rows::new(rows.collect::<Result<_, Refused>>()?);
        rows.total = u64::try_from(all_rows.len()).ok();
        rows.next = (start + count < all_rows.len()).then(|| (start + count).to_string());
        Ok(rows)
    }
}

impl Shop {
    /// As it is at the first start.
    pub fn new() -> Self {
        Self::of(Inner {
            state: Stock::new(),
            written: 1,
            ..Inner::default()
        })
    }

    fn of(inner: Inner) -> Self {
        Self {
            inner: Mutex::new(inner),
            changed: Mutex::new(Box::new(|| {})),
        }
    }

    /// Calls this after each change, which then has to be written.
    pub fn when_changed(&self, call: impl Fn() + Send + 'static) {
        *locked(&self.changed) = Box::new(call);
    }

    /// How long writing takes, as the settings say.
    pub fn writing_seconds(&self) -> u64 {
        let inner = locked(&self.inner);
        match inner.state.settings.get(WRITING) {
            Some((Data::Int(seconds), _)) => u64::try_from(*seconds).unwrap_or(0),
            _ => 0,
        }
    }

    /// Everything, and the number of its last change for [`is_written`](Self::is_written).
    pub fn to_file(&self) -> (Vec<u8>, u64) {
        let inner = locked(&self.inner);
        let pair = |(name, (value, count)): (&String, &(Data, u64))| {
            let count = i64::try_from(*count).unwrap_or(i64::MAX);
            (
                name.clone(),
                Data::List(vec![value.clone(), Data::Int(count)]),
            )
        };
        let held = |held: &Held| Data::Fields(held.iter().map(pair).collect());
        let animals = inner
            .state
            .animals
            .iter()
            .map(|(name, one)| (name.clone(), held(one)));
        let file = Data::Fields(BTreeMap::from([
            (
                "count".to_owned(),
                Data::Int(i64::try_from(inner.state.count).unwrap_or(i64::MAX)),
            ),
            ("settings".to_owned(), held(&inner.state.settings)),
            ("animals".to_owned(), Data::Fields(animals.collect())),
            ("answers".to_owned(), held(&inner.answers)),
        ]));
        (file.encode().unwrap_or_default(), inner.state.count)
    }

    /// Reads what [`to_file`](Self::to_file) has made.
    pub fn from_file(file: &Data) -> SdkResult<Self> {
        fn number(data: &Data) -> SdkResult<u64> {
            let wrong = |_| Error::new(ErrorCode::Other, "a number in the file is wrong");
            u64::try_from(i64::from_data(data)?).map_err(wrong)
        }
        fn held(data: &Data) -> SdkResult<Held> {
            let one = |(name, pair): (&String, &Data)| match pair {
                Data::List(pair) if pair.len() == 2 => {
                    Ok((name.clone(), (pair[0].clone(), number(&pair[1])?)))
                }
                _ => Err(Error::new(ErrorCode::Other, "a value in the file is wrong")),
            };
            fields(data)?.iter().map(one).collect()
        }
        fn fields(data: &Data) -> SdkResult<&BTreeMap<String, Data>> {
            match data {
                Data::Fields(fields) => Ok(fields),
                _ => Err(Error::new(ErrorCode::Other, "the file is wrong")),
            }
        }
        let part = |name: &str| file.field(name).unwrap_or(&Data::Null);
        let count = number(part("count"))?;
        let animals = fields(part("animals"))?.iter();
        let animals = animals.map(|(name, one)| Ok((name.clone(), held(one)?)));
        Ok(Self::of(Inner {
            state: Stock {
                count,
                settings: held(part("settings"))?,
                animals: animals.collect::<SdkResult<_>>()?,
            },
            answers: held(part("answers"))?,
            written: count,
            why: None,
            ..Inner::default()
        }))
    }

    /// Everything up to this change is on the disk.
    pub fn is_written(&self, count: u64) {
        let mut inner = locked(&self.inner);
        inner.written = inner.written.max(count);
        inner.why = None;
    }

    /// What was changed cannot be written for now.
    pub fn is_not_written(&self, why: &impl fmt::Display) {
        locked(&self.inner).why = Some(format!("Its file cannot be written: {why}."));
    }

    /// Somebody types a setting in the game. Whether it can be that.
    pub fn set_by_hand(&self, path: &str, value: &str) -> bool {
        let mut inner = locked(&self.inner);
        let value = match (value, value.parse()) {
            ("true" | "false", _) => Data::Bool(value == "true"),
            (_, Ok(number)) => Data::Int(number),
            _ => Data::from(value),
        };
        if check(SETTINGS, path, &value, 0).is_err() {
            return false;
        }
        inner.state.count += 1;
        let count = inner.state.count;
        inner.state.settings.insert(path.to_owned(), (value, count));
        true
    }

    fn apply(&self, apply: Apply) -> Result<Data, Refused> {
        let mut inner = locked(&self.inner);
        // The same request again: it has happened already.
        if let Some((answer, _)) = inner.answers.get(&apply.id) {
            return Ok(answer.clone());
        }
        let (state, done) = inner.state.after(&apply.changes)?;
        let count = state.count;
        inner.state = state;
        let answer = Outcome::done(done, false).into_data();
        inner.keep(apply.id, &answer, count);
        drop(inner);
        locked(&self.changed)();
        Ok(answer)
    }

    /// Does what a button says. Only selling would do harm if it were done twice.
    fn press(&self, press: Press) -> Result<Data, Refused> {
        let mut inner = locked(&self.inner);
        if let Some((answer, _)) = inner.answers.get(&press.id) {
            return Ok(answer.clone());
        }
        let done = match (&*press.page, &*press.button) {
            (SETTINGS, SUGGEST) => {
                let Some(Data::Int(costs @ 1..=500)) = press.values.get("costs") else {
                    let at = At::new(0).path("costs").text("Say what it costs you.");
                    let refused = Refused::new(Reason::Invalid, "Say what it costs you.");
                    return Err(refused.at_places(vec![at]));
                };
                let price = Data::Int(costs * 2);
                let mut done = Pressed::text("Twice of what it costs you.");
                done.values = Some([("price".to_owned(), price)].into());
                done
            }
            (SETTINGS, COUNT) => {
                let id = press.id;
                inner
                    .counts
                    .retain(|_, since| since.is_some_and(|since| since.elapsed() < COUNTING * 60));
                inner.counts.insert(id.clone(), Some(Instant::now()));
                return Ok(Outcome::<Data>::Order(id).into_data());
            }
            (SETTINGS, SELL) => Pressed::text("Sold."),
            _ => return Err(Refused::not_found("button")),
        };
        let answer = Outcome::done(done, true).into_data();
        let count = inner.state.count;
        inner.keep(press.id, &answer, count);
        Ok(answer)
    }

    fn order(&self, order: &Order) -> Result<Progress, Refused> {
        let mut inner = locked(&self.inner);
        if let Some(since) = inner.counts.get_mut(&order.id) {
            let share = since.map(|since| since.elapsed().as_secs_f64() / COUNTING.as_secs_f64());
            return Ok(match share {
                Some(share) if share >= 1.0 => {
                    let done = Pressed::text("There are 12 eggs.");
                    let answer = Outcome::done(done, true).into_data();
                    Progress::over(End::Done, Some(answer))
                }
                Some(share) if !order.cancel => {
                    let mut progress = Progress::going_on();
                    (progress.share, progress.text) = (Some(share), Some("Counting.".into()));
                    progress
                }
                _ => {
                    *since = None;
                    let mut progress = Progress::over(End::Failed, None);
                    progress.text = Some("It was stopped.".into());
                    progress
                }
            });
        }
        let answer = inner.answers.get(&order.id);
        let (answer, count) = answer.ok_or_else(|| Refused::not_found("order"))?;
        Ok(if *count > inner.written {
            let mut progress = Progress::going_on();
            progress.text.clone_from(&inner.why);
            progress.answer = Some(answer.clone());
            progress
        } else {
            Progress::over(End::Done, Some(answer.clone()))
        })
    }

    fn answered(&self, function: &str, request: &Data) -> Result<Data, Refused> {
        Ok(match function {
            "describe" => description().into_data(),
            "page" => {
                let (_, PageAsk { page: name }) = Asked::read(request)?;
                page(&name)
                    .ok_or_else(|| Refused::not_found("page"))?
                    .into_data()
            }
            "read" => {
                let (_, read): (_, Read) = Asked::read(request)?;
                let inner = locked(&self.inner);
                let held = inner.state.held(&read.page, read.object.as_deref())?;
                let mut values = Values::new(all(held, read.paths.as_deref())?);
                values.version = read.object.is_some().then(|| whole(held));
                for (path, value) in &mut values.values {
                    if held
                        .get(path)
                        .is_some_and(|(_, count)| *count > inner.written)
                    {
                        let is_stuck = inner.why.is_some();
                        value.state = Some(if is_stuck {
                            State::NotSaved
                        } else {
                            State::Saving
                        });
                        value.text.clone_from(&inner.why);
                    }
                }
                values.into_data()
            }
            "list" => {
                let (_, list) = Asked::read(request)?;
                locked(&self.inner).state.list(&list)?.into_data()
            }
            "check" => {
                let (_, Check { changes }) = Asked::read(request)?;
                locked(&self.inner).state.after(&changes)?;
                let would = changes
                    .into_iter()
                    .map(|one| Would::new(one.page, one.object));
                Checked::Fine(would.collect()).into_data()
            }
            "apply" => self.apply(Asked::read(request)?.1)?,
            "do" => self.press(Asked::read(request)?.1)?,
            "order" => self.order(&Asked::read(request)?.1)?.into_data(),
            _ => return Err(Refused::not_found("function")),
        })
    }
}

impl Owner for Shop {
    fn answer(&self, function: &str, request: &Data) -> Data {
        let answered = self.answered(function, request);
        answered.unwrap_or_else(soulkit_api::panel::refused)
    }

    fn has(&self, function: &str) -> bool {
        function != "options"
    }
}

#[cfg(test)]
mod tests {
    use soulkit_api::panel::testing::Trial;

    use super::*;

    #[test]
    fn a_panel_finds_nothing_wrong() {
        let shop = Shop::new();
        let save = || {
            let (file, count) = shop.to_file();
            let again = Shop::from_file(&Data::decode(&file).unwrap()).unwrap();
            assert_eq!(again.to_file(), (file, count));
            shop.is_written(count);
        };
        let by_hand = || assert!(shop.set_by_hand("price", "33"));
        let tried = Trial::new(&shop)
            .settled(save)
            .by_hand(SETTINGS, None, "price", by_hand)
            .run();
        assert_eq!((tried.pages, tried.objects, tried.secrets), (2, 1, 1));
    }
}
