//! The recorded messages of plugins on every version of the interface, from the `SoulKit` this is built
//! with: each is answered to a desk, and nothing of it is lost on the way to the browser. With
//! `RECORDED=<file>` what the browser gets is written down for `site/tests/talk/recorded.ts`.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc::TryRecvError;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value as Json, json};
use soulkit::command::Sender;
use soulkit::config::Current;
use soulkit::message::Message;
use soulkit::testing::folder;
use soulkit_api::Value as _;
use soulkit_api::panel::{
    Block, CHOSEN, Column, Description, FILES, Limits, Mark, PageInfo, PageText, Part, Shape,
    UNSAVED,
};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::{self, data};

use super::shop::Town;
use super::{MIA, answer_of, at, owner};
use crate::ask::Said;
use crate::data::{count, from_json, hex, list, map, text};
use crate::disk::Disk;
use crate::{Ask, Away, Desk, Offers, Scope, Server, Shared, Standing, Then};

/// What a button, a file or a value is called on a page that is made up around a message.
const OWN: &str = "own";

/// A question and what its plugin has answered.
#[derive(Debug)]
struct Talk {
    /// Where it stands, such as `1.0/harbor/09-harbor.page`.
    name: String,
    plugin: String,
    version: (u32, u32),
    /// The function, or `event`.
    function: String,
    request: Data,
    answer: Data,
}

/// The folder of this `SoulKit`, wherever cargo has it.
fn recorded() -> PathBuf {
    let cargo = std::process::Command::new(env!("CARGO"))
        .args(["metadata", "--format-version=1", "--locked", "--offline"])
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .unwrap();
    let all: Json = serde_json::from_slice(&cargo.stdout).unwrap();
    let mut packages = all["packages"].as_array().unwrap().iter();
    let api = packages.find(|one| one["name"] == "soulkit-api").unwrap();
    let manifest = Path::new(api["manifest_path"].as_str().unwrap());
    manifest.with_file_name("recorded").join("panel")
}

/// All of a folder, each plugin by itself: in the older versions their messages stand side by side.
fn talks(folder: &Path, version: &str, all: &mut BTreeMap<String, Vec<Talk>>) {
    let paths = std::fs::read_dir(folder).unwrap();
    let mut paths: Vec<_> = paths.map(|one| one.unwrap().path()).collect();
    paths.sort();
    let number = |part: usize| version.split('.').nth(part).unwrap().parse().unwrap();
    let (mut asked, mut applied) = (None, None);
    for path in paths {
        let name = path.file_name().unwrap().to_str().unwrap();
        if path.is_dir() {
            talks(&path, version, all);
            continue;
        }
        // `<number>-<owner>.<function>.request.json`, or `….answer.json`.
        let parts: Vec<_> = name.split('.').collect();
        let (owner, function) = (parts[0].split_once('-').unwrap().1, parts[1]);
        let plugin = if folder.ends_with(version) {
            owner.split('-').next().unwrap()
        } else {
            owner
        };
        let said = std::fs::read_to_string(&path).unwrap();
        let said = from_json(&serde_json::from_str(&said).unwrap());
        if parts[2] == "request" {
            let said = sendable(&said);
            asked = Some((function.to_owned(), said));
            if function == "apply" {
                applied.clone_from(&asked);
            }
            continue;
        }
        let (function, request) = match function {
            "describe" | "event" => (function.to_owned(), Data::Null),
            // Some of 0.2 have only the refusal, which is another answer to the changes before.
            _ => asked.take().or_else(|| applied.clone()).unwrap(),
        };
        let place = format!("{version}/{plugin}");
        all.entry(place.clone()).or_default().push(Talk {
            name: format!("{place}/{}.{}", parts[0], parts[1]),
            plugin: plugin.to_owned(),
            version: (number(0), number(1)),
            function,
            request,
            answer: said,
        });
    }
}

type Answers = Box<dyn FnMut(&str, &Data) -> Data + Send>;

/// A server with one plugin, which answers as it is told.
struct Replay {
    town: Town,
    offers: Mutex<Offers>,
    answers: Mutex<Answers>,
    asked: Mutex<Vec<(String, Data)>>,
}

impl std::fmt::Debug for Replay {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Replay({:?})", self.offers)
    }
}

impl Server for Replay {
    fn offers(&self) -> Vec<Offers> {
        vec![self.offers.lock().unwrap().clone()]
    }

    fn call(&self, asks: Vec<Ask>, _: Instant) -> Vec<sdk::Result<Data>> {
        let one = |ask: Ask| {
            let answer = self.answers.lock().unwrap()(ask.function, &ask.request);
            let mut asked = self.asked.lock().unwrap();
            asked.push((ask.function.to_owned(), ask.request));
            Ok(answer)
        };
        asks.into_iter().map(one).collect()
    }

    fn when_free(&self, _: &str, _: Then) {}

    fn standing(&self, player: u128, nodes: &[&str]) -> Option<Standing> {
        self.town.standing(player, nodes)
    }

    fn away(&self, player: u128, nodes: &[&str]) -> Away {
        self.town.away(player, nodes)
    }

    fn players(&self) -> Vec<(u128, String)> {
        self.town.players()
    }

    fn player_name(&self, player: u128) -> Option<String> {
        self.town.player_name(player)
    }

    fn locale(&self, player: u128) -> Option<String> {
        self.town.locale(player)
    }

    fn name(&self) -> String {
        self.town.name()
    }

    fn words(&self, message: &Message, language: Option<&str>) -> String {
        self.town.words(message, language)
    }

    fn tell(&self, whom: Sender, lines: Vec<Message>) {
        self.town.tell(whom, lines);
    }

    fn note(&self, line: &str) {
        self.town.note(line);
    }

    fn warn(&self, line: &str) {
        self.town.warn(line);
    }
}

/// Everything of `old` is in `new`.
fn holds(new: &Data, old: &Data) -> bool {
    match (new, old) {
        (Data::Fields(new), Data::Fields(old)) => old
            .iter()
            .all(|(name, old)| new.get(name).is_some_and(|new| holds(new, old))),
        (Data::List(new), Data::List(old)) => {
            new.len() == old.len() && new.iter().zip(old).all(|(new, old)| holds(new, old))
        }
        _ => new == old,
    }
}

/// The same with more beside it.
fn with(all: Data, more: Data) -> Data {
    match (all, more) {
        (Data::Fields(mut all), Data::Fields(more)) => {
            all.extend(more);
            Data::Fields(all)
        }
        other => panic!("{other:?}"),
    }
}

/// A shape that takes this value.
fn shape(value: &Data) -> Shape {
    match value {
        Data::Bool(_) => Shape::yes_no(),
        Data::Int(_) => Shape::whole(i64::MIN, i64::MAX),
        Data::Float(_) => Shape::decimal(f64::MIN, f64::MAX),
        Data::List(all) => Shape::list(shape(all.first().unwrap_or(&Data::Null)), 999),
        Data::Fields(all) => {
            let part = |(name, one): (&String, &Data)| Part::new(name, shape(one)).optional();
            Shape::record(all.iter().map(part))
        }
        _ => Shape::text(0, None),
    }
}

/// A change without what no panel would send: the test kit also tries lists with nothing in them, and
/// sets values to nothing where it only wants to see a conflict.
fn sendable(change: &Data) -> Data {
    match change {
        Data::List(all) => {
            let all = all.iter().filter(|one| **one != Data::Null);
            Data::List(all.map(sendable).collect())
        }
        Data::Fields(all) => {
            let is_set = all.contains_key("version");
            let one = |(name, one): (&String, &Data)| {
                let is_nothing = is_set && name == "value" && *one == Data::Null;
                let one = if is_nothing { "".into() } else { sendable(one) };
                (name.clone(), one)
            };
            Data::Fields(all.iter().map(one).collect())
        }
        other => other.clone(),
    }
}

/// Values with their paths, wherever a message has them.
fn values(from: &Data, all: &mut BTreeMap<String, Data>) {
    for name in ["set", "make", "unset", "add", "take", "with", "values"] {
        for (path, one) in map(from, name).into_iter().flatten() {
            let one = one.field("value").unwrap_or(one);
            all.insert(path.clone(), one.clone());
        }
    }
    for name in ["changes", "rows"] {
        for one in list(from, name) {
            values(one, all);
        }
    }
}

/// A page with everything a message can be about, all of it open to everybody.
fn made_up(talk: &Talk) -> PageText {
    let mut all = BTreeMap::new();
    for from in [&talk.request, &talk.answer] {
        values(from, &mut all);
        values(from.field("done").unwrap_or(&Data::Null), &mut all);
        for name in ["paths", "path"] {
            let paths = match from.field(name) {
                Some(Data::List(paths)) => paths.clone(),
                one => one.cloned().into_iter().collect(),
            };
            for path in paths {
                let Data::Text(path) = path else { continue };
                all.entry(path).or_default();
            }
        }
    }
    let field = |(path, value): (&String, &Data)| {
        let field = Block::field(path, path, shape(value));
        field.mark(Mark::Normal).optional()
    };
    let fields: Vec<_> = all.iter().map(field).collect();
    let column = |(path, value): (&String, &Data)| Column::new(path, path, shape(value));
    let button = text(&talk.request, "button").unwrap_or(OWN);
    let press = Block::button(button, OWN).mark(Mark::Normal);
    let mut table = Block::table("table", all.iter().map(column));
    let mut blocks = vec![
        Block::import("in", OWN, ["csv"], 1 << 20).mark(Mark::Normal),
        Block::export("out", OWN).mark(Mark::Normal),
    ];
    if talk.request.field("objects").is_some() {
        table = table.for_chosen([press]);
    } else {
        blocks.push(press);
    }
    let mut page = PageText::new(Vec::new());
    if is_of_objects(talk) {
        blocks.push(table);
        page.object = Some(fields);
    } else {
        blocks.extend(fields);
    }
    page.blocks = blocks;
    page
}

fn is_of_objects(talk: &Talk) -> bool {
    let changes = list(&talk.request, "changes").iter();
    let mut all = changes.chain([&talk.request]);
    talk.function == "list" || all.any(|one| one.field("object").or(one.field("objects")).is_some())
}

/// The pages a message names, or one that is made up.
fn pages(talk: &Talk) -> BTreeSet<String> {
    let changes = list(&talk.request, "changes").iter();
    let all = changes.chain([&talk.request, &talk.answer]);
    let mut all: BTreeSet<_> = all
        .filter_map(|one| Some(text(one, "page")?.to_owned()))
        .collect();
    if all.is_empty() {
        all.insert(OWN.to_owned());
    }
    all
}

/// The plugin of a talk as far as it has described itself, and else made up.
struct Plugin<'a> {
    description: Option<&'a Data>,
    pages: BTreeMap<&'a str, &'a Data>,
}

impl<'a> Plugin<'a> {
    fn of(all: &'a [Talk]) -> Self {
        let fine = all
            .iter()
            .filter(|talk| talk.answer.field("refused").is_none());
        let pages = fine.clone().filter(|talk| talk.function == "page");
        let description = fine.clone().find(|talk| talk.function == "describe");
        Self {
            description: description.map(|talk| &talk.answer),
            pages: pages
                .map(|talk| (text(&talk.request, "page").unwrap(), &talk.answer))
                .collect(),
        }
    }

    /// Its description, if that names the page.
    fn described(&self, page: &str) -> Option<&'a Data> {
        let has = |one: &&Data| {
            let mut pages = list(one, "pages").iter();
            pages.any(|one| text(one, "id") == Some(page))
        };
        self.description.filter(has)
    }
}

struct Scene {
    server: Arc<Replay>,
    shared: Arc<Shared>,
    news: Arc<Mutex<Vec<Data>>>,
}

impl Scene {
    fn new() -> Self {
        let folder = folder("recorded");
        let (settings, _) = Current::open(folder.join("config.toml"));
        let server = Arc::new(Replay {
            town: Town::new(&[]),
            offers: Mutex::default(),
            answers: Mutex::new(Box::new(|_, _| Data::Null)),
            asked: Mutex::default(),
        });
        let shared = Shared::new(settings, server.clone(), Disk::new(&folder));
        Self {
            server,
            shared: Arc::new(shared),
            news: Arc::default(),
        }
    }

    /// A desk for this talk. `is_own`: its page is made up around it, so that whatever it is about is
    /// there and may be changed.
    fn desk(&self, plugin: &Plugin<'_>, talk: &Talk, is_own: bool) -> Desk {
        let page = pages(talk).pop_first().unwrap();
        let described = plugin.described(&page).filter(|_| !is_own);
        let description = described.cloned().unwrap_or_else(|| {
            let info = |page: String| {
                let mut info = if is_of_objects(talk) {
                    PageInfo::objects(page, OWN)
                } else {
                    PageInfo::new(page, OWN)
                };
                info.verbs = ["change", "make", "remove"].map(Into::into).into();
                info.mark = Mark::Normal;
                info
            };
            let mut said = Description::new(pages(talk).into_iter().map(info).collect());
            said.can = [CHOSEN, FILES, UNSAVED].map(str::to_owned).into();
            said.limits = Some(Limits::new());
            said.into_data()
        });
        let known = plugin.pages.get(&*page).filter(|_| described.is_some());
        let drawn = known.map_or_else(|| made_up(talk).into_data(), |page| (*page).clone());
        let (name, function, answer) = (
            talk.name.clone(),
            talk.function.clone(),
            talk.answer.clone(),
        );
        let is_there = talk.answer.field("saved") != Some(&Data::Bool(false));
        *self.server.answers.lock().unwrap() = Box::new(move |asked, request| {
            // The steps before the one the answer is from.
            let is_begun = request.field("begin").is_some() || request.field("piece").is_some();
            match asked {
                "import" if is_begun => {
                    let piece = request
                        .field("piece")
                        .map(|piece| match at(piece, "bytes") {
                            Data::Bytes(piece) => i64::try_from(piece.len()).unwrap(),
                            _ => 0,
                        });
                    data!({ "at": piece.unwrap_or(0) })
                }
                "export" if is_begun => Data::Fields(BTreeMap::new()),
                "describe" if function != "describe" => description.clone(),
                "page" if function != "page" => drawn.clone(),
                // What becomes of a save that is not on the disk yet.
                "order" if function == "apply" => {
                    data!({ "end": if is_there { "done" } else { "unsaved" } })
                }
                "do" if function == "order" => data!({ "order": name.clone() }),
                _ if asked == function => answer.clone(),
                "read" => data!({ "values": Data::Fields(BTreeMap::new()), "version": "1" }),
                "list" => data!({ "rows": Vec::<Data>::new() }),
                "apply" => data!({ "done": Vec::<Data>::new(), "saved": true }),
                "check" => data!({ "checked": Vec::<Data>::new() }),
                asked => panic!("{asked} of {function}?"),
            }
        });
        let all = [
            "describe", "page", "read", "list", "options", "check", "apply", "order", "do",
            "import", "export",
        ];
        *self.server.offers.lock().unwrap() = Offers {
            plugin: talk.plugin.clone(),
            version: "1.0.0".into(),
            api: talk.version,
            functions: all.map(str::to_owned).into(),
        };
        self.server.asked.lock().unwrap().clear();
        self.news.lock().unwrap().clear();
        let news = Arc::clone(&self.news);
        let way = Box::new(move |one| news.lock().unwrap().push(one));
        let desk = Desk::new(self.shared.clone(), 1, owner(), Scope::default(), way);
        desk.opened("Firefox", "en", &[]);
        desk
    }

    /// What its plugin was asked last with this function.
    fn heard(&self, function: &str) -> Data {
        let asked = self.server.asked.lock().unwrap();
        let mut asked = asked.iter().rev();
        let asked = asked.find(|(name, _)| name == function);
        asked
            .map(|(_, request)| request.clone())
            .unwrap_or_default()
    }

    /// What a browser gets that asks for the same.
    fn said(&self, plugin: &Plugin<'_>, talk: &Talk) -> Data {
        let request = |name: &str| talk.request.field(name).cloned();
        let page = pages(talk).pop_first().unwrap();
        let question = |ask: &str, names: &[&'static str]| {
            let mut all = BTreeMap::from([
                ("ask".to_owned(), ask.into()),
                ("id".to_owned(), talk.name.clone().into()),
                ("plugin".to_owned(), talk.plugin.clone().into()),
                ("page".to_owned(), page.clone().into()),
            ]);
            let named = names
                .iter()
                .filter_map(|name| Some((*name, request(name)?)));
            all.extend(named.map(|(name, one)| (name.to_owned(), one)));
            Data::Fields(all)
        };
        let desk = self.desk(plugin, talk, false);
        match &*talk.function {
            "describe" => desk.answer(&data!({ "ask": "start" })),
            "read" if talk.request.field("paths").is_some() => {
                let desk = self.desk(plugin, talk, true);
                desk.answer(&question("read", &["object", "paths", "with"]))
            }
            "page" | "read" => desk.answer(&question("page", &["object"])),
            "list" => desk.answer(&question("list", &[])),
            "options" => {
                let known = desk.answer(&question("options", &["object", "path"]));
                if known.field("refused") != Some(&"not-found".into()) {
                    return known;
                }
                // The page it stands on was not recorded.
                let desk = self.desk(plugin, talk, true);
                desk.answer(&question("options", &["object", "path"]))
            }
            "check" | "apply" => {
                let of_plugin =
                    |change: &Data| with(change.clone(), data!({ "plugin": talk.plugin.clone() }));
                let changes = list(&talk.request, "changes").iter().map(of_plugin);
                let changes: Vec<_> = changes.collect();
                let desk = self.desk(plugin, talk, true);
                let save = data!({ "ask": "save", "id": "save", "changes": changes });
                self.agreeing(&desk, &save)
            }
            "do" => {
                let desk = self.desk(plugin, talk, true);
                let names = ["button", "object", "objects", "values"];
                self.agreeing(&desk, &question("do", &names))
            }
            "order" => {
                let desk = self.desk(plugin, talk, true);
                let press = with(question("do", &[]), data!({ "button": OWN }));
                self.agreeing(&desk, &press);
                desk.answer(&data!({ "ask": "orders" }))
            }
            "import" => {
                let desk = self.desk(plugin, talk, true);
                let step = |more: Data| desk.answer(&with(question("import", &[]), more));
                let bytes = count(&talk.answer, "at").unwrap_or(1).max(1);
                step(
                    data!({ "block": "in", "name": "a.csv", "bytes": i64::try_from(bytes).unwrap() }),
                );
                step(data!({ "at": 0, "piece": Data::Bytes(vec![1; bytes]) }));
                step(data!({ "checksum": "0".repeat(64) }))
            }
            "export" => {
                let desk = self.desk(plugin, talk, true);
                desk.answer(&with(question("export", &[]), data!({ "block": "out" })));
                desk.answer(&data!({ "ask": "export", "id": talk.name.clone(), "at": 0 }))
            }
            "event" => {
                let object = talk.answer.field("object").cloned();
                let place = with(question("page", &[]), data!({ "object": object }));
                desk.answer(&place);
                let _ = self.desk(plugin, talk, true);
                *self.server.answers.lock().unwrap() =
                    Box::new(|_, _| data!({ "refused": "not-found" }));
                desk.changed(&talk.plugin, &talk.answer);
                self.news.lock().unwrap().pop().unwrap_or_default()
            }
            function => panic!("{function}?"),
        }
    }

    /// Saves or presses. Whatever a plugin wants to be agreed to is refused.
    fn agreeing(&self, desk: &Desk, question: &Data) -> Data {
        std::thread::scope(|scope| {
            // Gone when this ends, however it ends.
            let (_ends, ended) = std::sync::mpsc::channel::<()>();
            scope.spawn(move || {
                while ended.try_recv() == Err(TryRecvError::Empty) {
                    if let [number] = self.shared.questions.of(MIA)[..] {
                        self.shared.questions.say(MIA, number, Said::No);
                    }
                    std::thread::sleep(Duration::from_millis(1));
                }
            });
            answer_of(desk, |desk, reply| desk.save(question, reply))
        })
    }

    /// Whether all of an answer has arrived, as the browser is told it.
    fn is_whole(&self, talk: &Talk, sent: &Data) -> bool {
        let said = &talk.answer;
        if let Some(changes) = talk.request.field("changes")
            && !holds(at(&self.heard(&talk.function), "changes"), changes)
        {
            return false;
        }
        let same = |new: &str, old: &str| match said.field(old) {
            Some(old) => holds(at(sent, new), old),
            None => true,
        };
        if talk.function == "order" && said.field("refused").is_some() {
            // Its plugin does not know it any more, so nobody can say what became of it.
            return work_of(sent, talk).field("end").is_none();
        }
        if let Some(Data::Text(why)) = said.field("refused") {
            let own = text(said, "text").unwrap_or_default();
            let (word, told) = match at(sent, "plugins/0") {
                Data::Null => (text(sent, "refused"), text(sent, "text")),
                result => (text(result, "result"), text(result, "text")),
            };
            // A place nobody may see and one there is not are told in the same words.
            let is_hidden = word == Some("not-found");
            let is_it = word == Some(&**why)
                || word == Some("refused")
                || word == Some("conflict") && why == "conflict";
            return is_it && (is_hidden || told == Some(own)) && has_places(said, sent);
        }
        if said.field("ask").is_some() {
            let question = text(said, "text").unwrap();
            let told = std::mem::take(&mut *self.server.town.told.lock().unwrap());
            let told: Vec<_> = told
                .iter()
                .map(|line| self.server.words(line, None))
                .collect();
            return told.join("\n").contains(question);
        }
        match &*talk.function {
            "describe" => {
                let pages = at(sent, "plugins/0/pages");
                same("plugins/0/pages", "pages")
                    && matches!(pages, Data::List(all) if !all.is_empty())
            }
            "page" => holds(at(sent, "description"), said),
            "read" => {
                let secrets = ["stored", "value"];
                let all = map(said, "values").into_iter().flatten();
                let sent = at(sent, "values");
                let mut all = all.map(|(path, old)| {
                    let new = sent.field(path).unwrap_or(&Data::Null);
                    let is_secret = old.field("set").is_some();
                    !is_secret && holds(new, old)
                        || is_secret
                            && holds(new, old)
                            && secrets.iter().all(|one| new.field(one).is_none())
                });
                // Of single values nobody asks which object they belong to.
                let is_part = talk.request.field("paths").is_some();
                (is_part || same("version", "version")) && all.all(|is| is)
            }
            "list" => {
                list(said, "rows").iter().enumerate().all(|(row, old)| {
                    let new = at(at(sent, "rows"), &row.to_string());
                    let more = at(new, "3");
                    let cells = map(old, "values").into_iter().flatten();
                    let mut cells = cells.filter_map(|(path, old)| {
                        let paths = list(sent, "paths");
                        // What no column shows is not asked for by the site either.
                        let place = paths.iter().position(|one| *one == path.as_str().into())?;
                        let cell = at(at(new, "2"), &place.to_string());
                        Some(cell == old.field("value").unwrap_or(&Data::Null))
                    });
                    at(new, "0") == old.field("object").unwrap()
                        && old.field("title").is_none_or(|title| at(new, "1") == title)
                        && ["version", "help", "colour"]
                            .iter()
                            .all(|name| old.field(name) == more.field(name))
                        && cells.all(|is| is)
                }) && list(said, "rows").len() == list(sent, "rows").len()
                    && same("total", "total")
                    && at(sent, "more") == &Data::Bool(said.field("next").is_some())
            }
            "options" => same("options", "options"),
            "check" => at(sent, "plugins/0/result") == &"saved".into(),
            "apply" => {
                let word = if said.field("saved") == Some(&Data::Bool(false)) {
                    "in-force"
                } else {
                    "saved"
                };
                at(sent, "plugins/0/result") == &word.into()
            }
            "do" => {
                same("done", "done")
                    && sent.field("order").is_some() == said.field("order").is_some()
            }
            "order" => {
                let work = work_of(sent, talk);
                ["share", "text", "end", "cancel"].iter().all(|name| {
                    said.field(name)
                        .is_none_or(|old| work.field(name) == Some(old))
                })
            }
            "import" => {
                same("preview", "preview") && (same("at", "at") || at(said, "at") == &Data::Int(0))
            }
            "export" => same("file", "file"),
            "event" => ["page", "object"]
                .iter()
                .all(|name| sent.field(name) == said.field(name)),
            _ => false,
        }
    }
}

/// The work of a talk, in the list a browser has of it.
fn work_of<'a>(sent: &'a Data, talk: &Talk) -> &'a Data {
    let mut works = list(sent, "orders").iter();
    let work = works.find(|work| text(work, "id") == Some(&*talk.name));
    work.unwrap_or_else(|| panic!("{}: {sent:?}", talk.name))
}

/// Where something is wrong, as a save tells it.
fn has_places(said: &Data, sent: &Data) -> bool {
    let sent = at(sent, "plugins/0/at");
    let mut places = list(said, "at").iter().enumerate();
    *sent == Data::Null
        || places.all(|(number, old)| {
            let new = at(sent, &number.to_string());
            let now = new.field("now").unwrap_or(&Data::Null);
            let is_conflict = said.field("refused") == Some(&"conflict".into());
            let same = |new: &Data, names: &[&str]| {
                let mut names = names.iter();
                names.all(|name| {
                    old.field(name)
                        .is_none_or(|old| new.field(name) == Some(old))
                })
            };
            same(new, &["change", "path", "text"])
                && (!is_conflict || same(now, &["value", "version"]))
        })
}

#[test]
fn recorded_messages_reach_the_browser_without_a_loss() {
    let mut all = BTreeMap::new();
    for version in std::fs::read_dir(recorded()).unwrap() {
        let path = version.unwrap().path();
        if path.is_dir() {
            let name = path.file_name().unwrap().to_str().unwrap();
            talks(&path, name, &mut all);
        }
    }
    let scene = Scene::new();
    let mut lost = Vec::new();
    let mut written = Vec::new();
    for talks in all.values() {
        let plugin = Plugin::of(talks);
        for talk in talks {
            let sent = scene.said(&plugin, talk);
            if !scene.is_whole(talk, &sent) {
                lost.push(format!("{}:\n{:?}\n{sent:?}", talk.name, talk.answer));
            }
            written.push(json!({
                "name": talk.name,
                "function": talk.function,
                "said": crate::data::json(&talk.answer),
                "sent": hex(&sent.encode().unwrap()),
            }));
        }
    }
    assert!(lost.is_empty(), "{}", lost.join("\n\n"));
    assert!(
        all.keys().any(|place| place.starts_with("1.0/")),
        "{:?}",
        all.keys()
    );
    if let Some(file) = std::env::var_os("RECORDED") {
        std::fs::write(file, Json::from(written).to_string()).unwrap();
    }
}
