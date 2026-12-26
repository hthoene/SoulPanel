//! Saves whose end is not known. An entry is on the disk before a plugin hears of its save, so that
//! the next start can look up what became of it.

use std::fs;
use std::io;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde_json::{Value, json};

use super::replace;

/// Who still cares for an open save.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Care {
    /// The save itself is at work on it.
    Runs,
    /// Nobody: the save is over, and its end was not known then.
    Left,
    /// Nobody: it was open when the server started.
    Old,
}

/// A save of one plugin.
#[derive(Clone, Debug, PartialEq)]
pub struct Open {
    /// Its number for the plugin.
    pub order: String,
    /// The number the browser has given to the whole save.
    pub id: String,
    /// Whose it is: the id of a player, or nothing for the console.
    pub who: Option<u128>,
    /// The name of whoever has saved it.
    pub person: String,
    /// Who has invited them, if it is a guest.
    pub by: Option<String>,
    /// The plugin.
    pub plugin: String,
    /// Since when, in seconds since 1970.
    pub at: u64,
    /// What was wanted, as `save` writes it.
    pub wanted: Value,
    /// Which places and values it is about, as the log has it.
    pub places: Value,
    /// Whether somebody is still at work on it.
    pub care: Care,
}

impl Open {
    fn line(&self) -> String {
        let who = self.who.map(|who| format!("{who:032x}"));
        let line = json!({
            "order": self.order, "id": self.id, "who": who, "person": self.person, "by": self.by,
            "plugin": self.plugin, "at": self.at, "wanted": self.wanted,
            "places": self.places,
        });
        format!("{line}\n")
    }

    fn read(line: &str) -> Option<Self> {
        let line: Value = serde_json::from_str(line).ok()?;
        let text = |name: &str| line[name].as_str().map(str::to_owned);
        let who = match &line["who"] {
            Value::Null => None,
            who => Some(u128::from_str_radix(who.as_str()?, 16).ok()?),
        };
        Some(Self {
            order: text("order")?,
            id: text("id")?,
            who,
            person: text("person")?,
            by: text("by"),
            plugin: text("plugin")?,
            at: line["at"].as_u64()?,
            wanted: line["wanted"].clone(),
            places: line["places"].clone(),
            care: Care::Old,
        })
    }
}

/// `open.jsonl`.
#[derive(Debug)]
pub struct Opens {
    path: PathBuf,
    all: Mutex<Option<Vec<Open>>>,
}

type Held<'a> = MutexGuard<'a, Option<Vec<Open>>>;

impl Opens {
    pub(super) const fn new(path: PathBuf) -> Self {
        Self {
            path,
            all: Mutex::new(None),
        }
    }

    /// What is in it; it is read once.
    fn held(&self) -> io::Result<Held<'_>> {
        let mut all = self.all.lock().unwrap_or_else(PoisonError::into_inner);
        if all.is_none() {
            let text = match fs::read(&self.path) {
                Err(error) if error.kind() == io::ErrorKind::NotFound => Vec::new(),
                text => text?,
            };
            // The last line may be cut off: then its plugin has heard nothing of it.
            let text = String::from_utf8_lossy(&text);
            *all = Some(text.lines().filter_map(Open::read).collect());
        }
        Ok(all)
    }

    /// Those that are open.
    pub fn all(&self) -> io::Result<Vec<Open>> {
        Ok(self.held()?.clone().unwrap_or_default())
    }

    /// Adds these. Once this returns, they are on the disk.
    pub fn add(&self, new: &[Open]) -> io::Result<()> {
        let mut held = self.held()?;
        let all = held.get_or_insert_default();
        let before = all.len();
        all.extend_from_slice(new);
        // There are few of them, and written whole a line that was cut off does not swallow the next.
        let written = self.write(all);
        if written.is_err() {
            all.truncate(before);
        }
        written
    }

    /// The save of this one is over, and nobody knows its end yet.
    pub fn leave(&self, order: &str) -> io::Result<()> {
        let mut held = self.held()?;
        let own = held.iter_mut().flatten().find(|open| open.order == order);
        if let Some(open) = own {
            open.care = Care::Left;
        }
        Ok(())
    }

    /// The end of these is known.
    pub fn close(&self, orders: &[&str]) -> io::Result<()> {
        let mut held = self.held()?;
        let all = held.get_or_insert_default();
        let before = all.len();
        all.retain(|open| !orders.contains(&&*open.order));
        if all.len() == before {
            Ok(())
        } else {
            self.write(all)
        }
    }

    fn write(&self, all: &[Open]) -> io::Result<()> {
        let lines: String = all.iter().map(Open::line).collect();
        replace(&self.path, lines.as_bytes())
    }
}

#[cfg(test)]
mod tests {
    use soulkit::testing::folder;

    use super::*;

    #[test]
    fn open_saves_come_back_and_a_line_that_was_cut_off_is_passed_over() {
        let folder = folder("open");
        let path = folder.join("open.jsonl");
        let open = |order: &str| Open {
            order: order.to_owned(),
            id: "7f3a".to_owned(),
            who: Some(5),
            person: "Mia".to_owned(),
            by: None,
            plugin: "shop".to_owned(),
            at: 12,
            wanted: json!([{ "page": "prices" }]),
            places: json!([{ "page": "prices", "paths": ["price"] }]),
            care: Care::Old,
        };
        let opens = Opens::new(path.clone());
        opens.add(&[open("a"), open("b")]).unwrap();
        opens.add(&[open("c")]).unwrap();
        opens.close(&["b"]).unwrap();
        let mut text = fs::read_to_string(&path).unwrap();
        text.push_str("{\"order\": \"d\", \"i");
        fs::write(&path, text).unwrap();
        let again = Opens::new(path);
        assert_eq!(again.all().unwrap(), [open("a"), open("c")]);
        again.add(&[open("e")]).unwrap();
        let path = folder.join("open.jsonl");
        assert_eq!(
            Opens::new(path).all().unwrap(),
            [open("a"), open("c"), open("e")]
        );
    }
}
