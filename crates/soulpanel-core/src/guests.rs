//! People without an account of the game: who has invited them, with which role, and for how long.
//! `guests.toml` holds them; the commands write it, and it can be read.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::io;
use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

use soulkit::command::Sender;
use soulkit::files::Kept;
use toml::de::{DeTable, DeValue};

/// Letters of a name at most.
const LETTERS: usize = 32;

const HEAD: &str = "\
# People without an account of the game who may use the panel, with a role of roles.toml and never more
# than whoever has invited them. SoulPanel writes this file: /soulpanel invite, guests, guest remove.
";

/// An invitation.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Invited {
    /// What the guest is called.
    pub name: String,
    /// Their role.
    pub role: String,
    /// The player who has invited them. `None`: the console.
    pub by: Option<u128>,
    /// That one's name.
    pub by_name: String,
    /// When it ends, in seconds since 1970.
    pub until: u64,
}

impl Invited {
    /// Whether this one has invited them.
    pub fn is_by(&self, who: Sender) -> bool {
        match (self.by, who) {
            (Some(by), Sender::Player(player)) => by == player,
            (None, Sender::Player(_)) | (Some(_), _) => false,
            (None, _) => true,
        }
    }
}

/// Why somebody is not invited.
#[derive(Debug)]
pub enum No {
    /// The name has other signs than letters, digits, `-` and `_`, or too many.
    Name,
    /// Somebody is invited by this name.
    Taken,
    /// There are as many as there may be.
    Full(usize),
    /// The file cannot be read or written.
    File(io::Error),
}

/// All of them.
#[derive(Debug)]
pub struct Guests {
    file: Kept,
    /// By their names in lower case.
    all: Mutex<BTreeMap<String, Invited>>,
}

fn read(text: &str) -> Result<BTreeMap<String, Invited>, String> {
    let file = DeTable::parse(text).map_err(|error| error.message().to_owned())?;
    let mut all = BTreeMap::new();
    let guests = file
        .get_ref()
        .iter()
        .find(|(name, _)| *name.get_ref() == "guests");
    let Some((_, guests)) = guests else {
        return Ok(all);
    };
    let DeValue::Table(guests) = guests.get_ref() else {
        return Err("guests has to be a section".to_owned());
    };
    for (name, guest) in guests {
        let name = name.get_ref().to_string();
        let part = |part: &str| match guest.get_ref() {
            DeValue::Table(parts) => {
                let found = parts.iter().find(|(name, _)| *name.get_ref() == part);
                found.map(|(_, value)| value.get_ref())
            }
            _ => None,
        };
        let text = |name: &str| match part(name) {
            Some(DeValue::String(text)) => Some(text.to_string()),
            _ => None,
        };
        let guest = || {
            let by = text("by")?;
            let until = match part("until") {
                Some(DeValue::Integer(until)) => until.to_string().parse().ok()?,
                _ => return None,
            };
            Some(Invited {
                name: name.clone(),
                role: text("role")?,
                by: if by == "console" {
                    None
                } else {
                    Some(u128::from_str_radix(&by.replace('-', ""), 16).ok()?)
                },
                by_name: text("by-name")?,
                until,
            })
        };
        let guest = guest().ok_or_else(|| format!("the guest {name} is not complete"))?;
        all.insert(name.to_lowercase(), guest);
    }
    Ok(all)
}

fn write(all: &BTreeMap<String, Invited>) -> String {
    let mut text = HEAD.to_owned();
    // Names of players and roles have no signs that need another writing.
    let plain = |text: &str| text.replace(['"', '\\', '\n', '\r'], "");
    for guest in all.values() {
        let by = guest
            .by
            .map_or_else(|| "console".to_owned(), soulkit::uuid::write);
        let _ = write!(
            text,
            "\n[guests.{}]\nrole = \"{}\"\nby = \"{by}\"\nby-name = \"{}\"\n# In seconds since 1970.\nuntil = {}\n",
            guest.name,
            plain(&guest.role),
            plain(&guest.by_name),
            guest.until
        );
    }
    text
}

impl Guests {
    pub(crate) fn new(path: PathBuf) -> Self {
        Self {
            file: Kept::new(path),
            all: Mutex::default(),
        }
    }

    fn change<T>(
        &self,
        change: impl FnOnce(&mut BTreeMap<String, Invited>) -> Result<T, No>,
    ) -> Result<T, No> {
        let mut held = self.all.lock().unwrap_or_else(PoisonError::into_inner);
        let mut all = self.in_file()?;
        let done = change(&mut all);
        if done.is_ok() && all != *held {
            self.file.write(write(&all).as_bytes()).map_err(No::File)?;
        }
        *held = all;
        done
    }

    /// What is in the file, also what somebody has edited, without those whose time is over.
    fn in_file(&self) -> Result<BTreeMap<String, Invited>, No> {
        let content = self.file.read().map_err(No::File)?.unwrap_or_default();
        let wrong = |what: String| No::File(io::Error::new(io::ErrorKind::InvalidData, what));
        let mut all = read(&String::from_utf8_lossy(&content)).map_err(wrong)?;
        let now = crate::now();
        all.retain(|_, guest| guest.until > now);
        Ok(all)
    }

    /// Reads the file. If it cannot be read nobody is invited.
    pub fn read(&self) -> io::Result<()> {
        let mut held = self.all.lock().unwrap_or_else(PoisonError::into_inner);
        *held = BTreeMap::new();
        match self.in_file() {
            Ok(all) => *held = all,
            Err(No::File(error)) => return Err(error),
            Err(_) => {}
        }
        Ok(())
    }

    /// Invites somebody. Touches the file.
    pub fn invite(&self, guest: Invited, most: usize) -> Result<(), No> {
        let is_letter = |c: char| c.is_ascii_alphanumeric() || "-_".contains(c);
        let is_name = guest.name.len() <= LETTERS && guest.name.chars().all(is_letter);
        if guest.name.is_empty() || !is_name {
            return Err(No::Name);
        }
        self.change(|all| {
            let name = guest.name.to_lowercase();
            if all.contains_key(&name) {
                return Err(No::Taken);
            }
            if all.len() >= most {
                return Err(No::Full(most));
            }
            all.insert(name, guest);
            Ok(())
        })
    }

    /// Takes an invitation back. `None`: there was none by this name.
    pub fn remove(&self, name: &str) -> io::Result<Option<Invited>> {
        match self.change(|all| Ok(all.remove(&name.to_lowercase()))) {
            Ok(removed) => Ok(removed),
            Err(No::File(error)) => Err(error),
            Err(_) => Ok(None),
        }
    }

    /// Those whose invitation counts now, by their names.
    pub fn list(&self) -> Vec<Invited> {
        let now = crate::now();
        let all = self.all.lock().unwrap_or_else(PoisonError::into_inner);
        let all = all.values().filter(|guest| guest.until > now);
        all.cloned().collect()
    }

    /// One of them.
    pub fn get(&self, name: &str) -> Option<Invited> {
        let mut all = self.list().into_iter();
        all.find(|guest| guest.name.eq_ignore_ascii_case(name))
    }
}

/// `90m`, `12h` or `3d` in seconds.
pub fn duration(text: &str) -> Option<u64> {
    let unit = match text.chars().last()?.to_ascii_lowercase() {
        'm' => 60,
        'h' => 3600,
        'd' => 24 * 3600,
        _ => return None,
    };
    let number: u64 = text.get(..text.len() - 1)?.parse().ok()?;
    number.checked_mul(unit).filter(|seconds| *seconds > 0)
}

#[cfg(test)]
mod tests {
    use soulkit::testing::folder;

    use super::*;

    fn guest(name: &str, until: u64) -> Invited {
        Invited {
            name: name.into(),
            role: "shop".into(),
            by: Some(7),
            by_name: "Mia".into(),
            until,
        }
    }

    #[test]
    fn invitations_are_kept_until_they_end() {
        let path = folder("guests").join("guests.toml");
        let guests = Guests::new(path.clone());
        let later = crate::now() + 1000;
        guests.invite(guest("Lena", later), 2).unwrap();
        let of_console = Invited {
            by: None,
            ..guest("max", later)
        };
        assert!(matches!(
            guests.invite(guest("lena", later), 9),
            Err(No::Taken)
        ));
        assert!(matches!(
            guests.invite(guest("a b", later), 9),
            Err(No::Name)
        ));
        guests.invite(of_console.clone(), 2).unwrap();
        assert!(matches!(
            guests.invite(guest("tom", later), 2),
            Err(No::Full(2))
        ));
        // Another start.
        let guests = Guests::new(path.clone());
        guests.read().unwrap();
        assert_eq!(guests.list(), [guest("Lena", later), of_console]);
        assert!(guests.get("LENA").unwrap().is_by(Sender::Player(7)));
        assert!(!guests.get("max").unwrap().is_by(Sender::Player(7)));
        assert_eq!(guests.remove("LENA").unwrap(), Some(guest("Lena", later)));
        assert_eq!(guests.remove("Lena").unwrap(), None);
        // Whoever edits the file is heard, and a damaged one lets nobody in.
        let text = std::fs::read_to_string(&path).unwrap();
        std::fs::write(&path, text.replace("max", "moritz")).unwrap();
        assert!(guests.invite(guest("Eva", 1), 9).is_ok());
        assert!(guests.get("moritz").is_some() && guests.get("Eva").is_none());
        std::fs::write(&path, "guests = 1").unwrap();
        assert!(guests.read().is_err() && guests.list().is_empty());
    }

    #[test]
    fn times_have_a_unit() {
        let all = ["3d", "12H", "90m", "3", "d", "0d", "-1d", "", "ä"].map(duration);
        assert_eq!(all[..3], [Some(259_200), Some(43_200), Some(5400)]);
        assert!(all[3..].iter().all(Option::is_none));
    }
}
