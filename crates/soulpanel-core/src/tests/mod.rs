//! Pages, saves and whole sessions against made-up plugins.

mod pages;
mod saves;
mod session;
mod shop;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use soulkit::command::Sender;
use soulkit::config::Current;
use soulkit::testing::folder;
use soulkit_api::sdk::calls::Data;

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
        desk.opened(b"key", "Firefox", "en");
        Self {
            town,
            shared,
            desk: Arc::new(desk),
            news,
            folder: folder.to_owned(),
        }
    }

    fn ask(&self, question: &Data) -> Data {
        self.desk.answer(question)
    }

    fn save(&self, question: &Data) -> Data {
        self.answer_of(|desk, reply| desk.save(question, reply))
    }

    fn answer_of(&self, ask: impl FnOnce(&Desk, crate::Reply)) -> Data {
        let (send, take) = std::sync::mpsc::channel();
        ask(
            &self.desk,
            Box::new(move |answer| send.send(answer).unwrap()),
        );
        take.recv().unwrap()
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

/// Follows names and numbers into an answer.
fn at<'a>(from: &'a Data, path: &str) -> &'a Data {
    path.split('/').fold(from, |from, step| match from {
        Data::List(all) => all
            .get(step.parse::<usize>().unwrap())
            .unwrap_or(&Data::Null),
        other => other.field(step).unwrap_or(&Data::Null),
    })
}
