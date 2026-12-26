//! Changes that wait for somebody else: a file for each below `proposals`.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde_json::{Value, json};
use soulkit::command::Sender;

use super::replace;
use crate::desk::Owner;
use crate::record::who;

/// Bytes of one at most.
const MOST_BYTES: usize = 64 << 10;

/// One change of a proposal.
#[derive(Clone, Debug, PartialEq)]
pub struct Item {
    /// The plugin.
    pub plugin: String,
    /// The page.
    pub page: String,
    /// The object, on a page that has some.
    pub object: Option<String>,
    /// `set`, `unset`, `add`, `take`, `make` or `remove`.
    pub verb: String,
    /// The value it is about. Missing for a whole object.
    pub path: Option<String>,
    /// What it shall be: a value, a list of them, or those of a new object.
    pub value: Option<Value>,
    /// What it was then.
    pub was: Option<Value>,
    /// The version of that.
    pub version: Option<String>,
    /// Where that is, and what the value is called, for people.
    pub place: String,
    /// The name of the value for people.
    pub title: String,
    /// Whether it tells something about people.
    pub is_private: bool,
    /// Whether somebody has decided.
    pub is_over: bool,
}

/// Changes somebody has proposed.
#[derive(Clone, Debug, PartialEq)]
pub struct Proposal {
    /// Its number.
    pub number: u64,
    /// The number the browser has given it.
    pub id: String,
    /// Since when, in seconds since 1970.
    pub at: u64,
    /// The player who has proposed it, or whose guest has. `None`: the console.
    pub who: Option<u128>,
    /// The name of whoever has proposed it.
    pub person: String,
    /// Who has invited them.
    pub by: Option<String>,
    /// Why, in their words.
    pub why: String,
    /// What it is.
    pub items: Vec<Item>,
}

impl Item {
    fn write(&self) -> Value {
        json!({
            "plugin": self.plugin, "page": self.page, "object": self.object, "verb": self.verb,
            "path": self.path, "value": self.value, "was": self.was, "version": self.version,
            "place": self.place, "title": self.title, "private": self.is_private, "over": self.is_over,
        })
    }

    fn read(from: &Value) -> Option<Self> {
        let text = |name: &str| from[name].as_str().map(str::to_owned);
        let value = |name: &str| from.get(name).filter(|value| !value.is_null()).cloned();
        Some(Self {
            plugin: text("plugin")?,
            page: text("page")?,
            object: text("object"),
            verb: text("verb")?,
            path: text("path"),
            value: value("value"),
            was: value("was"),
            version: text("version"),
            place: text("place")?,
            title: text("title")?,
            is_private: from["private"].as_bool()?,
            is_over: from["over"].as_bool()?,
        })
    }
}

impl Proposal {
    /// Whether this is whoever has proposed it. A guest of theirs is, too: their rights are the same.
    pub fn is_of(&self, owner: &Owner) -> bool {
        self.who == owner.player()
            && (self.by.is_none() || owner.guest.is_some() && self.person == owner.shown())
    }

    /// The player whose rights stood behind it, or the console.
    pub fn sender(&self) -> Sender {
        self.who.map_or(Sender::Console, Sender::Player)
    }

    /// What nobody has decided about yet.
    pub fn open(&self) -> impl Iterator<Item = (usize, &Item)> {
        self.items
            .iter()
            .enumerate()
            .filter(|(_, one)| !one.is_over)
    }

    fn write(&self) -> Value {
        json!({
            "number": self.number, "id": self.id, "at": self.at,
            "who": self.who.map(|who| format!("{who:032x}")), "person": self.person, "by": self.by,
            "why": self.why, "items": self.items.iter().map(Item::write).collect::<Vec<_>>(),
        })
    }

    fn read(from: &Value) -> Option<Self> {
        let text = |name: &str| from[name].as_str().map(str::to_owned);
        let sender = match who(from)? {
            Sender::Player(player) => Some(player),
            _ => None,
        };
        Some(Self {
            number: from["number"].as_u64()?,
            id: text("id")?,
            at: from["at"].as_u64()?,
            who: sender,
            person: text("person")?,
            by: text("by"),
            why: text("why")?,
            items: from["items"]
                .as_array()?
                .iter()
                .map(Item::read)
                .collect::<Option<_>>()?,
        })
    }
}

/// Why a proposal is not kept.
#[derive(Debug)]
pub enum NotKept {
    /// It is larger than one may be.
    Large,
    /// The file cannot be written.
    File(io::Error),
}

#[derive(Debug, Default)]
struct Held {
    last: u64,
    all: BTreeMap<u64, Proposal>,
    /// Files nobody can read. They are left as they are.
    unread: Vec<String>,
}

/// The folder `proposals`.
#[derive(Debug)]
pub struct Proposals {
    folder: PathBuf,
    held: Mutex<Option<Held>>,
}

impl Proposals {
    pub(super) const fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            held: Mutex::new(None),
        }
    }

    fn held(&self) -> io::Result<MutexGuard<'_, Option<Held>>> {
        let mut held = self.held.lock().unwrap_or_else(PoisonError::into_inner);
        if held.is_none() {
            *held = Some(self.look()?);
        }
        Ok(held)
    }

    fn look(&self) -> io::Result<Held> {
        let mut held = Held::default();
        let files = match fs::read_dir(&self.folder) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(held),
            files => files?,
        };
        for file in files {
            let file = file?;
            let name = file.file_name().to_string_lossy().into_owned();
            if name == "last" {
                let last = fs::read_to_string(file.path())?;
                held.last = held.last.max(last.trim().parse().unwrap_or(0));
            }
            let number = name.strip_suffix(".json").map(str::parse::<u64>);
            let Some(Ok(number)) = number else { continue };
            held.last = held.last.max(number);
            let text = fs::read(file.path())?;
            let read = serde_json::from_slice(&text).ok();
            let read = read.and_then(|read| Proposal::read(&read));
            match read.filter(|read| read.number == number) {
                Some(read) => {
                    held.all.insert(number, read);
                }
                None => held.unread.push(name),
            }
        }
        Ok(held)
    }

    fn path(&self, number: u64) -> PathBuf {
        self.folder.join(format!("{number}.json"))
    }

    /// The names of files nobody can read. They are named once.
    pub fn unread(&self) -> io::Result<Vec<String>> {
        let mut held = self.held()?;
        Ok(std::mem::take(&mut held.get_or_insert_default().unread))
    }

    /// Those that wait, the oldest first.
    pub fn all(&self) -> io::Result<Vec<Proposal>> {
        let held = self.held()?;
        let all = held.as_ref().map(|held| held.all.values().cloned());
        Ok(all.into_iter().flatten().collect())
    }

    /// Keeps a new one. Its number.
    pub fn add(&self, mut proposal: Proposal) -> Result<u64, NotKept> {
        let mut held = self.held().map_err(NotKept::File)?;
        let held = held.get_or_insert_default();
        proposal.number = held.last + 1;
        self.write(&proposal)?;
        // A number that was named in the game stands for the same for ever.
        let last = replace(
            &self.folder.join("last"),
            proposal.number.to_string().as_bytes(),
        );
        last.map_err(NotKept::File)?;
        held.last = proposal.number;
        held.all.insert(proposal.number, proposal);
        Ok(held.last)
    }

    fn write(&self, proposal: &Proposal) -> Result<(), NotKept> {
        let text = proposal.write().to_string();
        if text.len() > MOST_BYTES {
            return Err(NotKept::Large);
        }
        replace(&self.path(proposal.number), text.as_bytes()).map_err(NotKept::File)
    }

    /// Somebody has decided about these parts of one. How many are still open, or nothing if it is
    /// not there any more.
    pub fn decide(&self, number: u64, over: &[usize]) -> io::Result<Option<usize>> {
        let mut held = self.held()?;
        let held = held.get_or_insert_default();
        let Some(proposal) = held.all.get_mut(&number) else {
            return Ok(None);
        };
        for index in over {
            if let Some(item) = proposal.items.get_mut(*index) {
                item.is_over = true;
            }
        }
        let left = proposal.open().count();
        if left == 0 {
            held.all.remove(&number);
            fs::remove_file(self.path(number))?;
        } else if let Err(NotKept::File(error)) = self.write(proposal) {
            return Err(error);
        }
        Ok(Some(left))
    }
}

#[cfg(test)]
mod tests {
    use soulkit::testing::folder;

    use super::*;

    #[test]
    fn a_proposal_comes_back_and_its_number_never_does() {
        let folder = folder("proposals").join("proposals");
        let item = |path: &str| Item {
            plugin: "shop".into(),
            page: "prices".into(),
            object: None,
            verb: "set".into(),
            path: Some(path.into()),
            value: Some(json!(2.0)),
            was: None,
            version: Some("none".into()),
            place: "Shop · Prices".into(),
            title: "Price".into(),
            is_private: false,
            is_over: false,
        };
        let proposal = Proposal {
            number: 0,
            id: "7f".into(),
            at: 12,
            who: Some(7),
            person: "Lena".into(),
            by: Some("Mia".into()),
            why: "cheaper".into(),
            items: vec![item("a"), item("b")],
        };
        let proposals = Proposals::new(folder.clone());
        assert_eq!(proposals.add(proposal.clone()).unwrap(), 1);
        fs::write(folder.join("9.json"), "{").unwrap();
        let again = Proposals::new(folder.clone());
        let mut kept = proposal.clone();
        kept.number = 1;
        assert_eq!(again.all().unwrap(), [kept]);
        assert_eq!(again.unread().unwrap(), ["9.json"]);
        assert_eq!(again.decide(1, &[1]).unwrap(), Some(1));
        assert_eq!(
            Proposals::new(folder.clone()).all().unwrap()[0]
                .open()
                .count(),
            1
        );
        assert_eq!(again.decide(1, &[0]).unwrap(), Some(0));
        assert_eq!(again.decide(1, &[0]).unwrap(), None);
        fs::remove_file(folder.join("9.json")).unwrap();
        let again = Proposals::new(folder);
        assert_eq!(again.add(proposal.clone()).unwrap(), 2);
        let mut large = proposal;
        large.items[0].value = Some("x".repeat(MOST_BYTES).into());
        assert!(matches!(again.add(large), Err(NotKept::Large)));
    }
}
