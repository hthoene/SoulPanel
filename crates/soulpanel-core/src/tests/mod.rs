//! Pages, saves and whole sessions against made-up plugins.

mod files;
mod log;
mod pages;
mod people;
mod press;
mod proposals;
mod saves;
mod session;
mod sheet;
mod shop;
mod undo;
mod words;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use soulkit::command::Sender;
use soulkit::config::Current;
use soulkit::testing::folder;
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;

use crate::disk::Disk;
use crate::settings::Settings;
use crate::{Desk, Owner, Scope, Shared};
use shop::{Town, Way};

const MIA: Sender = Sender::Player(7);

/// A desk with somebody at it, and everything around.
struct Scene {
    town: Arc<Town>,
    shared: Arc<Shared>,
    desk: Arc<Desk>,
    news: Arc<Mutex<Vec<Data>>>,
    folder: PathBuf,
}

fn owner() -> Owner {
    Owner {
        who: MIA,
        name: "Mia".into(),
        guest: None,
    }
}

impl Scene {
    fn new(name: &str, shops: &[(&str, Way)]) -> Self {
        Self::of(&folder(name), Arc::new(Town::new(shops)), |_| {})
    }

    /// A server that starts in this folder.
    fn of(folder: &Path, town: Arc<Town>, change: impl FnOnce(&mut Settings)) -> Self {
        let (settings, _) = Current::open(folder.join("config.toml"));
        assert_eq!(settings.change(change).len(), 0);
        let server: Arc<dyn crate::Server> = town.clone();
        let shared = Shared::new(settings, server, Disk::new(folder));
        let shared = Arc::new(shared);
        let news = Arc::new(Mutex::new(Vec::new()));
        let heard = Arc::clone(&news);
        let way = Box::new(move |one| heard.lock().unwrap().push(one));
        let desk = Desk::new(shared.clone(), 1, owner(), Scope::default(), way);
        desk.opened(b"key", "Firefox", "en", &["proposals-1".to_owned()]);
        Self {
            town,
            shared,
            desk: Arc::new(desk),
            news,
            folder: folder.to_owned(),
        }
    }

    /// Another desk on the same server, whose person sits down now.
    fn desk_of(&self, owner: Owner) -> Arc<Desk> {
        let desk = Desk::new(
            self.shared.clone(),
            2,
            owner,
            Scope::default(),
            Box::new(|_| {}),
        );
        desk.opened(b"other", "Chrome", "en", &["proposals-1".to_owned()]);
        desk.learn();
        Arc::new(desk)
    }

    /// Lets Mia be no operator, and have these rights.
    fn only(&self, rights: &[&str], roles: &str) {
        *self.town.is_operator.lock().unwrap() = false;
        let rights = rights.iter().chain(&["soulpanel.use"]);
        *self.town.allowed.lock().unwrap() = rights.map(|&node| node.to_owned()).collect();
        std::fs::write(self.folder.join("roles.toml"), roles).unwrap();
        self.shared.read_roles().unwrap();
    }

    fn ask(&self, question: &Data) -> Data {
        self.desk.answer(question)
    }

    fn save(&self, question: &Data) -> Data {
        self.answer_of(|desk, reply| desk.save(question, reply))
    }

    fn answer_of(&self, ask: impl FnOnce(&Desk, crate::Reply)) -> Data {
        answer_of(&self.desk, ask)
    }

    /// Another player in the game, with all rights an operator has or only these.
    fn joins(&self, player: u128, rights: Option<&[&str]>) -> Arc<Desk> {
        let mut allowed: Vec<_> = rights
            .into_iter()
            .flatten()
            .map(|&node| node.into())
            .collect();
        allowed.push("soulpanel.use".to_owned());
        let standing = crate::Standing {
            level: if rights.is_some() { 0 } else { 4 },
            allowed,
            denied: Vec::new(),
        };
        self.town.others.lock().unwrap().insert(player, standing);
        self.desk_of(Owner {
            who: Sender::Player(player),
            name: format!("Player{player}"),
            guest: None,
        })
    }

    /// Everything the game has said since the last time.
    fn told(&self) -> String {
        let told = std::mem::take(&mut *self.town.told.lock().unwrap());
        format!("{told:?}")
    }

    /// The same as somebody reads it who plays in English.
    fn told_in_english(&self) -> String {
        let told = std::mem::take(&mut *self.town.told.lock().unwrap());
        let lines = told.iter().map(|line| self.shared.server.words(line, None));
        lines.collect::<Vec<_>>().join("\n")
    }

    /// Everything that is on the disk now.
    fn files(&self) -> String {
        let log = std::fs::read_dir(self.folder.join("log"))
            .into_iter()
            .flatten();
        let log = log.map(|file| std::fs::read_to_string(file.unwrap().path()).unwrap());
        let open = std::fs::read_to_string(self.folder.join("open.jsonl")).unwrap_or_default();
        log.chain([open]).collect()
    }
}

fn answer_of(desk: &Desk, ask: impl FnOnce(&Desk, crate::Reply)) -> Data {
    let (send, take) = std::sync::mpsc::channel();
    ask(desk, Box::new(move |answer| send.send(answer).unwrap()));
    take.recv().unwrap()
}

/// Follows names and numbers into an answer.
fn at<'a>(from: &'a Data, path: &str) -> &'a Data {
    path.split('/').fold(from, |from, step| match from {
        Data::List(all) => all
            .get(step.parse::<usize>().unwrap())
            .unwrap_or(&Data::Null),
        other => other.field(step).unwrap_or(&Data::Null),
    })
}

/// A change of one value that had this version.
fn set(plugin: &str, path: &str, value: impl Into<Data>, version: &str) -> Data {
    let mut values = std::collections::BTreeMap::new();
    let value: Data = value.into();
    values.insert(
        path.to_owned(),
        data!({ "value": value, "version": version }),
    );
    data!({ "plugin": plugin, "page": "prices", "set": Data::Fields(values) })
}

fn save(id: &str, changes: Vec<Data>) -> Data {
    data!({ "ask": "save", "id": id, "changes": changes })
}

fn results(answer: &Data) -> Vec<String> {
    let Data::List(all) = at(answer, "plugins") else {
        panic!("{answer:?}")
    };
    let word = |one: &Data| match at(one, "result") {
        Data::Text(word) => word.clone(),
        other => panic!("{other:?}"),
    };
    all.iter().map(word).collect()
}
