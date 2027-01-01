//! A made-up game server with made-up plugins, written by hand as somebody without `SoulKit` would.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::sync::{LazyLock, Mutex, MutexGuard};
use std::time::Instant;

use soulkit::command::Sender;
use soulkit::message::Message;
use soulkit_api::panel::{
    Apply, Asked, At, Block, Change, Changed, Check, Column, Counts, Description, Each, End,
    Export, Given, Import, Incoming, List, Mark, Order, Outcome, PageAsk, PageInfo, PageText,
    Press, Pressed, Preview, Progress, Read, Row, Rows, Sequence, Shape, Stamped, Taken, Values,
    Where, Whole, refused,
};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::{self, Error, ErrorCode, data};
use soulkit_api::{Bytes, Reason, Refused, Value as _, Version};

use crate::data::{digest_of, hex};
use crate::{Ask, Away, Offers, Server, Standing, Then};

/// Never to be found anywhere outside the shop.
pub const SECRET: &str = "sesame-sesame";

/// The texts as the server has them: English, then a few that somebody has added in German.
static LANGUAGES: LazyLock<[BTreeMap<String, String>; 2]> = LazyLock::new(|| {
    [
        include_str!("../../../../lang/en_us.json"),
        r#"{
            "soulpanel.away.you": "Du bist nicht im Spiel.",
            "soulpanel.done.saved": "%s: gespeichert",
            "soulpanel.page.hidden": "Das gibt es nicht."
        }"#,
    ]
    .map(|texts| serde_json::from_str(texts).unwrap())
});

/// How a plugin behaves.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Way {
    #[default]
    Fine,
    /// Says no only once something is really to be changed.
    RefusesLate,
    /// Does it, but nobody hears the answer.
    LosesAnswer,
    /// Does nothing, and nobody hears about it.
    HearsNothing,
    /// Has it in force, and on the disk after so many questions.
    SavesAfter(u32),
    /// Wants a person to agree.
    Asks,
    /// Of a later version: answers with a kind nobody knows, after doing it.
    Newer,
    /// Without `check` and `order`.
    Older,
    /// Never answers.
    Sleeps,
}

type Held = BTreeMap<String, (Data, u64)>;

#[derive(Debug, Default)]
pub struct Shop {
    pub way: Way,
    /// The version of the interface it offers.
    pub api: (u32, u32),
    /// By page and object; the object of a page without some is empty.
    pub places: BTreeMap<(String, String), Held>,
    count: u64,
    answers: BTreeMap<String, Data>,
    asked_for: BTreeMap<String, u32>,
    /// The numbers of the requests that wanted a change.
    pub applied: Vec<String>,
    /// What the last list was filtered by.
    pub listed: Vec<Where>,
    /// The buttons that were pressed.
    pub pressed: Vec<Press>,
    /// What goes on for longer.
    pub works: BTreeMap<String, Progress>,
    /// More that a later version says of its page.
    pub more: Vec<Block>,
    /// What has come in files, by their numbers. `None`: it passes none on.
    pub files: Option<BTreeMap<String, Coming>>,
    /// Whether its animals are settings, too.
    pub has_settings: bool,
    /// Whether its table names who looks after them.
    pub has_keepers: bool,
    /// Whether it does things to several objects, and works with what is not saved.
    pub is_newer: bool,
    /// What it wants to be agreed to when it is asked whether a change would work.
    pub doubts: Option<String>,
    /// What it wants to be agreed to when it is asked to change something, if its way is to ask.
    pub loose: String,
}

/// A file on its way into a shop.
#[derive(Clone, Debug)]
pub struct Coming {
    pub said: Incoming,
    pub came: Vec<u8>,
}

/// What a shop asks that is not sure.
pub const LION: &str = "The lion is loose.";

/// What a shop gives as a file.
pub const LIST: &[u8] = &[b'x'; 70_000];

impl Shop {
    pub fn new(way: Way) -> Self {
        let mut shop = Self {
            way,
            api: soulkit_api::panel::VERSION,
            loose: LION.to_owned(),
            ..Self::default()
        };
        shop.put(
            "prices",
            "",
            &[
                ("open", true.into()),
                ("price", 10.into()),
                ("motd", "Hello".into()),
                ("command", "say hi".into()),
                ("password", SECRET.into()),
                ("visitors", vec![Data::from("mia")].into()),
            ],
        );
        for (name, weight) in [("leo", 190), ("max", 60), ("tom", 200)] {
            let values = [("weight", weight.into()), ("place", 10.into())];
            shop.put("animals", name, &values);
        }
        shop
    }

    pub fn put(&mut self, page: &str, object: &str, values: &[(&str, Data)]) {
        self.count += 1;
        let held = self.places.entry((page.into(), object.into())).or_default();
        for (path, value) in values {
            held.insert((*path).to_owned(), (value.clone(), self.count));
        }
    }

    pub fn value(&self, page: &str, object: &str, path: &str) -> Option<Data> {
        let held = self.places.get(&(page.into(), object.into()))?;
        held.get(path).map(|(value, _)| value.clone())
    }

    pub fn functions(&self) -> Vec<String> {
        let all = [
            "describe", "page", "read", "list", "options", "check", "apply", "order", "do",
        ];
        let is_old = self.way == Way::Older;
        let has = all
            .into_iter()
            .filter(|name| !is_old || !["check", "order", "do"].contains(name));
        let files = self.files.iter().flat_map(|_| ["import", "export"]);
        has.chain(files).map(str::to_owned).collect()
    }

    fn page(&self, name: &str) -> Option<PageText> {
        let whole = Shape::whole(1, 9000);
        Some(match name {
            "prices" => {
                let door = Block::field("password", "Password", Shape::text(1, None)).secret();
                let mut blocks = vec![
                    Block::field("open", "Open", Shape::yes_no()).mark(Mark::Normal),
                    Block::field("price", "Price", Shape::whole(1, 100)).mark(Mark::Normal),
                    Block::field("motd", "Greeting", Shape::text(0, None))
                        .mark(Mark::Normal)
                        .optional(),
                    Block::field("command", "Command", Shape::text(1, None)),
                    Block::section("door", "Door", [door.mark(Mark::Normal)]),
                    Block::field("visitors", "Visitors", Shape::list(Shape::text(1, None), 9))
                        .mark(Mark::Private),
                ];
                blocks.extend(self.more.clone());
                if self.is_newer {
                    let twice = Block::field("twice", "Two of them", Shape::whole(2, 200));
                    blocks.push(twice.mark(Mark::Locked).made_of(["price"]));
                }
                PageText::new(blocks)
            }
            "animals" => {
                let mut column = Column::new("weight", "Weight", whole.clone());
                column.sort = true;
                let people = Shape::list(Shape::player(), 9);
                let keepers = Column::new("keepers", "Keepers", people);
                let keepers = self.has_keepers.then_some(keepers);
                let mut table = Block::table("all", [column].into_iter().chain(keepers))
                    .order(Sequence::by("place"))
                    .filters(["weight"]);
                if self.is_newer {
                    let weigh = Block::button("weigh", "Weigh").mark(Mark::Normal);
                    table = table.for_chosen([weigh, Block::button("sell", "Sell")]);
                }
                let mut page = PageText::new(vec![table]);
                page.object = Some(vec![
                    Block::field("weight", "Weight", whole.clone()).mark(Mark::Normal),
                    Block::field("place", "Place", whole)
                        .mark(Mark::Normal)
                        .optional(),
                ]);
                page
            }
            _ => return None,
        })
    }

    fn stamped(path: &str, (value, count): &(Data, u64)) -> Stamped {
        if path == "password" {
            let mut stamped = Stamped::secret(true, version(*count));
            // Another one than at the start.
            stamped.counts = (*count > 1).then_some(Counts::Restart);
            stamped
        } else {
            Stamped::new(value.clone(), version(*count))
        }
    }

    fn values(held: &Held) -> BTreeMap<String, Stamped> {
        held.iter()
            .map(|(path, held)| (path.clone(), Self::stamped(path, held)))
            .collect()
    }

    pub fn answer(&mut self, function: &str, request: &Data) -> sdk::Result<Data> {
        let silent = || Err(Error::new(ErrorCode::Unclear, "no answer in time"));
        if self.way == Way::Sleeps {
            return silent();
        }
        if function == "do" {
            let read = Asked::read::<Press>(request);
            let (_, press) = read.map_err(|no| Error::new(ErrorCode::Other, no.text))?;
            return self.press(press);
        }
        if function == "options" {
            return Ok(data!({ "options": Vec::from([data!({ "value": 190 })]) }));
        }
        if let ("import", Some(files)) = (function, &mut self.files) {
            let read = Asked::read::<Import>(request);
            let (_, step) = read.map_err(|no| Error::new(ErrorCode::Other, no.text))?;
            return Ok(import(files, step).unwrap_or_else(refused));
        }
        if function == "export" {
            let read = Asked::read::<Export>(request);
            let (_, step) = read.map_err(|no| Error::new(ErrorCode::Other, no.text))?;
            let mut given = Given::new();
            if let Some(at) = step.at.map(|at| usize::try_from(at).unwrap()) {
                given.file = Some(Whole {
                    name: "../list\n.csv".into(),
                    bytes: LIST.len() as u64,
                    checksum: hex(&digest_of(LIST)),
                });
                let end = LIST.len().min(at + 65_536);
                given.piece = Some(Bytes(LIST[at..end].to_vec()));
            }
            return Ok(given.into_data());
        }
        if function != "apply" {
            return Ok(self.told(function, request).unwrap_or_else(refused));
        }
        let read = Asked::read::<Apply>(request);
        let (_, apply) = read.map_err(|no| Error::new(ErrorCode::Other, no.text))?;
        self.applied.push(apply.id.clone());
        match self.way {
            Way::HearsNothing => return silent(),
            Way::RefusesLate => return Ok(refused(Refused::new(Reason::Busy, "the lion sleeps"))),
            Way::Asks if !apply.asked => {
                return Ok(Outcome::<Data>::Ask(self.loose.clone()).into_data());
            }
            _ => {}
        }
        let done = match self.change(&apply.changes) {
            Ok(done) => done,
            Err(no) => return Ok(refused(no)),
        };
        let is_saved = !matches!(self.way, Way::SavesAfter(_));
        let answer = Outcome::done(done, is_saved).into_data();
        if self.way == Way::LosesAnswer {
            return silent();
        }
        self.answers.insert(apply.id, answer.clone());
        Ok(if self.way == Way::Newer {
            data!({ "dreamt": true })
        } else {
            answer
        })
    }

    fn press(&mut self, press: Press) -> sdk::Result<Data> {
        self.applied.push(press.id.clone());
        if self.way == Way::HearsNothing {
            return Err(Error::new(ErrorCode::Unclear, "no answer in time"));
        }
        if self.way == Way::Asks && !press.asked {
            return Ok(Outcome::<Data>::Ask(self.loose.clone()).into_data());
        }
        if press.button == "count" {
            self.works.insert("counting".into(), Progress::going_on());
            return Ok(Outcome::<Data>::Order("counting".into()).into_data());
        }
        if let Some(chosen) = &press.objects {
            let mut done = Pressed::text("Weighed.");
            let mut each = Vec::new();
            for one in chosen {
                let held = self
                    .places
                    .get_mut(&(press.page.clone(), one.object.clone()));
                let Some(held) = held else {
                    each.push(Each::refused(&*one.object, Refused::not_found("animal")));
                    continue;
                };
                if whole(held) != one.version {
                    let refused = Refused::new(Reason::Conflict, "it is another one by now");
                    each.push(Each::refused(&*one.object, refused));
                    continue;
                }
                self.count += 1;
                held.insert("weight".into(), (77.into(), self.count));
                let mut one = Each::done(&*one.object);
                one.version = Some(whole(held));
                each.push(one);
            }
            done.objects = Some(each);
            self.pressed.push(press);
            return Ok(Outcome::done(done, true).into_data());
        }
        let secret = ("password".to_owned(), Data::from(SECRET));
        let price = ("price".to_owned(), Data::from(12));
        let mut done = Pressed::text("The animals are fed.");
        done.values = Some([secret, price].into());
        done.blocks = Some(vec![
            Block::field("price", "Price", Shape::whole(1, 100)),
            Block::text("note", "All of them."),
        ]);
        self.pressed.push(press);
        let answer = Outcome::done(done, true).into_data();
        if self.way == Way::LosesAnswer {
            return Err(Error::new(ErrorCode::Unclear, "no answer in time"));
        }
        Ok(answer)
    }

    fn told(&mut self, function: &str, request: &Data) -> Result<Data, Refused> {
        Ok(match function {
            "describe" => {
                let mut animals = PageInfo::objects("animals", "Animals");
                animals.verbs = ["change", "make", "remove"].map(Into::into).into();
                animals.mark = Mark::Normal;
                animals.settings = self.has_settings;
                let mut said = Description::new(vec![PageInfo::new("prices", "Prices"), animals]);
                said.can.extend(self.files.iter().map(|_| "file-1".into()));
                if self.is_newer {
                    said.can.extend(["chosen-1", "unsaved-1"].map(Into::into));
                }
                said.into_data()
            }
            "page" => {
                let (_, PageAsk { page }) = Asked::read(request)?;
                self.page(&page)
                    .ok_or_else(|| Refused::not_found("page"))?
                    .into_data()
            }
            "read" => {
                let (_, read) = Asked::read::<Read>(request)?;
                let place = (read.page, read.object.clone().unwrap_or_default());
                let held = self
                    .places
                    .get(&place)
                    .ok_or_else(|| Refused::not_found("object"))?;
                let mut values = Values::new(Self::values(held));
                values.version = read.object.map(|_| whole(held));
                if self.is_newer && values.version.is_none() {
                    let typed = read.with.as_ref().and_then(|with| with.get("price"));
                    let price = typed.or_else(|| Some(&held.get("price")?.0));
                    if let Some(Data::Int(price)) = price {
                        let twice = Stamped::new(price * 2, version(1));
                        values.values.insert("twice".into(), twice);
                    }
                }
                values.into_data()
            }
            "list" => {
                let (_, list) = Asked::read::<List>(request)?;
                self.listed.clone_from(&list.r#where);
                let after = list.after.and_then(|after| after.parse().ok()).unwrap_or(0);
                let all: Vec<_> = self
                    .places
                    .iter()
                    .filter(|((page, _), _)| *page == list.page)
                    .collect();
                // Fewer than were wanted, as an owner may.
                let rows = all
                    .iter()
                    .skip(after)
                    .take(2.min(list.count.unwrap_or(2) as usize));
                let rows = rows.map(|((_, name), held)| {
                    let mut row = Row::new(name, Self::values(held));
                    row.version = Some(whole(held));
                    row
                });
                let mut rows = Rows::new(rows.collect());
                let end = after + rows.rows.len();
                rows.total = Some(all.len() as u64);
                rows.next = (end < all.len()).then(|| end.to_string());
                rows.into_data()
            }
            "check" => {
                let (_, Check { changes }) = Asked::read(request)?;
                let before = (self.places.clone(), self.count);
                let done = self.change(&changes);
                (self.places, self.count) = before;
                done?;
                if let Some(text) = &self.doubts {
                    return Ok(Outcome::<Data>::Ask(text.clone()).into_data());
                }
                data!({ "checked": Vec::<Data>::new() })
            }
            "order" => {
                let (_, order) = Asked::read::<Order>(request)?;
                if let Some(work) = self.works.get_mut(&order.id) {
                    if order.cancel {
                        *work = Progress::over(End::Failed, None);
                    }
                    return Ok(work.clone().into_data());
                }
                let answer = self.answers.get(&order.id);
                let answer = answer.ok_or_else(|| Refused::not_found("order"))?.clone();
                let asked = self.asked_for.entry(order.id).or_default();
                *asked += 1;
                let is_saved = !matches!(self.way, Way::SavesAfter(times) if *asked < times);
                let mut progress = if is_saved {
                    Progress::over(End::Done, None)
                } else {
                    Progress::going_on()
                };
                progress.answer = Some(answer);
                progress.into_data()
            }
            _ => return Err(Refused::not_found("function")),
        })
    }

    fn change(&mut self, changes: &[Change]) -> Result<Vec<Changed>, Refused> {
        let before = self.places.clone();
        self.count += 1;
        let mut all = Vec::new();
        for (index, change) in changes.iter().enumerate() {
            let done = self
                .one(index, change)
                .inspect_err(|_| self.places = before.clone())?;
            all.push(done);
        }
        Ok(all)
    }

    fn one(&mut self, index: usize, change: &Change) -> Result<Changed, Refused> {
        // A name of its own, as an owner may give.
        let object = change.object.as_ref().map(|object| object.to_lowercase());
        let place = (change.page.clone(), object.clone().unwrap_or_default());
        let count = self.count;
        let done = Changed::new(&*change.page, object);
        if let Some(make) = &change.make {
            let make = make
                .iter()
                .map(|(path, value)| (path.clone(), (value.clone(), count)));
            if self.places.contains_key(&place) {
                return Err(Refused::new(Reason::Exists, "the name is taken"));
            }
            self.places.insert(place, make.collect());
            let mut done = done;
            done.version = Some(version(count));
            return Ok(done);
        }
        let held = self
            .places
            .get_mut(&place)
            .ok_or_else(|| Refused::not_found("object"))?;
        let conflict = |path: Option<&String>, now: Option<Data>, version: Version| {
            let at = At::new(index).now(now, version);
            let at = path.map(|path| at.clone().path(path)).unwrap_or(at);
            Err(Refused::new(Reason::Conflict, "it is another one by now").at_places(vec![at]))
        };
        if let Some(seen) = &change.remove {
            if *seen != whole(held) {
                return conflict(None, None, whole(held));
            }
            self.places.remove(&place);
            return Ok(done);
        }
        let set = change
            .set
            .iter()
            .flatten()
            .map(|(path, set)| (path, Some(&set.value), &set.version));
        let unset = change
            .unset
            .iter()
            .flatten()
            .map(|(path, seen)| (path, None, seen));
        for (path, all) in change.add.iter().flatten() {
            if let Some((Data::List(now), _)) = held.get_mut(path) {
                now.extend(all.clone());
            }
        }
        for (path, all) in change.take.iter().flatten() {
            if let Some((Data::List(now), _)) = held.get_mut(path) {
                now.retain(|one| !all.contains(one));
            }
        }
        for (path, value, seen) in set.chain(unset) {
            let now = held.get(path).cloned();
            let is = now
                .as_ref()
                .map_or_else(Version::none, |(_, count)| version(*count));
            if *seen != is {
                return conflict(Some(path), now.map(|(value, _)| value), is);
            }
            match value {
                Some(Data::Int(13)) => {
                    let at = At::new(index).path(path).text("Thirteen brings bad luck.");
                    return Err(
                        Refused::new(Reason::Invalid, "a value is wrong").at_places(vec![at])
                    );
                }
                Some(value) => held.insert(path.clone(), (value.clone(), count)),
                None => held.remove(path),
            };
        }
        Ok(done)
    }
}

fn import(files: &mut BTreeMap<String, Coming>, step: Import) -> Result<Data, Refused> {
    if let Some(said) = step.begin {
        let came = Vec::new();
        let file = files.entry(step.id).or_insert(Coming { said, came });
        return Ok(Taken::new(file.came.len() as u64).into_data());
    }
    if step.cancel {
        files.remove(&step.id);
        return Ok(data!({ "at": 0 }));
    }
    let file = files
        .get_mut(&step.id)
        .ok_or_else(|| Refused::not_found("file"))?;
    if let Some(piece) = step.piece {
        assert_eq!(piece.at, file.came.len() as u64);
        file.came.extend(piece.bytes.0);
    }
    let mut taken = Taken::new(file.came.len() as u64);
    if let Some(sum) = step.checksum {
        if sum != hex(&digest_of(&file.came)) {
            files.remove(&step.id);
            return Err(Refused::new(Reason::Invalid, "the file is damaged"));
        }
        let mut preview = Preview::new(format!("{} bytes", file.came.len()));
        preview.blocks = Some(vec![
            Block::text("more", "What is in it."),
            Block::field("visitors", "Visitors", Shape::text(1, None)),
        ]);
        preview.mark = file.came.starts_with(b"/").then_some(Mark::Power);
        taken.preview = Some(preview);
    }
    Ok(taken.into_data())
}

pub fn version(count: u64) -> Version {
    count.to_string().parse().unwrap()
}

pub fn whole(held: &Held) -> Version {
    version(held.values().map(|(_, count)| *count).max().unwrap_or(0))
}

/// The game server of the tests.
#[derive(Default)]
pub struct Town {
    pub shops: Mutex<BTreeMap<String, Shop>>,
    pub is_away: Mutex<bool>,
    pub is_operator: Mutex<bool>,
    pub is_unwanted: Mutex<bool>,
    pub denied: Mutex<BTreeSet<String>>,
    pub allowed: Mutex<BTreeSet<String>>,
    /// Others than Mia who are in the game.
    pub others: Mutex<BTreeMap<u128, Standing>>,
    /// Is denied as soon as a plugin has changed something.
    pub denied_then: Mutex<Option<String>>,
    /// What waits for a plugin that is late.
    pub when_free: Mutex<Vec<Then>>,
    pub told: Mutex<Vec<Message>>,
    pub warned: Mutex<Vec<String>>,
    pub noted: Mutex<Vec<String>>,
    /// The language a plugin was asked in last.
    pub language: Mutex<Option<Data>>,
}

impl fmt::Debug for Town {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Town")
    }
}

impl Town {
    pub fn new(shops: &[(&str, Way)]) -> Self {
        let shops = shops
            .iter()
            .map(|(name, way)| ((*name).to_owned(), Shop::new(*way)));
        let town = Self {
            shops: Mutex::new(shops.collect()),
            ..Self::default()
        };
        *town.is_operator.lock().unwrap() = true;
        town
    }

    pub fn shops(&self) -> MutexGuard<'_, BTreeMap<String, Shop>> {
        self.shops.lock().unwrap()
    }
}

impl Server for Town {
    fn offers(&self) -> Vec<Offers> {
        let shops = self.shops();
        let offers = shops.iter().map(|(name, shop)| Offers {
            plugin: name.clone(),
            version: "1.0.0".into(),
            api: shop.api,
            functions: shop.functions(),
        });
        offers.collect()
    }

    fn call(&self, asks: Vec<Ask>, _: Instant) -> Vec<sdk::Result<Data>> {
        let mut shops = self.shops();
        let one = |ask: Ask| {
            // As it goes over the interface of the server.
            let request = Data::decode(&ask.request.encode().unwrap()).unwrap();
            *self.language.lock().unwrap() = request.field("_language").cloned();
            if ask.function == "apply" {
                let then = self.denied_then.lock().unwrap().take();
                self.denied.lock().unwrap().extend(then);
            }
            match shops.get_mut(&ask.plugin) {
                Some(shop) => shop.answer(ask.function, &request),
                None => Err(Error::new(ErrorCode::NotFound, "no such plugin")),
            }
        };
        asks.into_iter().map(one).collect()
    }

    fn when_free(&self, _: &str, then: Then) {
        self.when_free.lock().unwrap().push(then);
    }

    fn standing(&self, player: u128, nodes: &[&str]) -> Option<Standing> {
        if player != 7 {
            return self.others.lock().unwrap().get(&player).cloned();
        }
        if *self.is_away.lock().unwrap() {
            return None;
        }
        let of = |own: &Mutex<BTreeSet<String>>| {
            let own = own.lock().unwrap();
            let nodes = nodes.iter().filter(|node| own.contains(**node));
            nodes.map(|node| (*node).to_owned()).collect()
        };
        Some(Standing {
            level: if *self.is_operator.lock().unwrap() {
                4
            } else {
                0
            },
            allowed: of(&self.allowed),
            denied: of(&self.denied),
        })
    }

    fn away(&self, _: u128, nodes: &[&str]) -> Away {
        let denied = self.denied.lock().unwrap();
        let denied = nodes.iter().filter(|node| denied.contains(**node));
        Away {
            is_operator: *self.is_operator.lock().unwrap(),
            may_join: !*self.is_unwanted.lock().unwrap(),
            denied: denied.map(|node| (*node).to_owned()).collect(),
        }
    }

    fn players(&self) -> Vec<(u128, String)> {
        let others = self.others.lock().unwrap();
        let others = others
            .keys()
            .map(|&player| (player, format!("Player{player}")));
        let mia = (!*self.is_away.lock().unwrap()).then(|| (7, "Mia".to_owned()));
        mia.into_iter().chain(others).collect()
    }

    fn player_name(&self, player: u128) -> Option<String> {
        (player == 7).then(|| "Mia".to_owned())
    }

    fn name(&self) -> String {
        "Town".into()
    }

    fn locale(&self, _: u128) -> Option<String> {
        None
    }

    fn words(&self, message: &Message, language: Option<&str>) -> String {
        let [english, german] = &*LANGUAGES;
        let texts = if language == Some("de") {
            german
        } else {
            english
        };
        let own = |key: &str| {
            let key = format!("soulpanel.{key}");
            texts.get(&key).or_else(|| english.get(&key)).cloned()
        };
        let library = |key: &str| soulkit::texts::own(key).map(str::to_owned);
        message.render(&|key| own(key).or_else(|| library(key)))
    }

    fn tell(&self, _: Sender, lines: Vec<Message>) {
        self.told.lock().unwrap().extend(lines);
    }

    fn note(&self, line: &str) {
        self.noted.lock().unwrap().push(line.to_owned());
    }

    fn warn(&self, line: &str) {
        self.warned.lock().unwrap().push(line.to_owned());
    }
}
