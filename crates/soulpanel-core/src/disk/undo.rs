//! What is needed to take a change back: `undo.jsonl`, a line for each. Only where each line stands is
//! kept in memory.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Read as _, Seek as _, SeekFrom, Write as _};
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde_json::{Value, json};

use super::{private, replace};

/// The file is written anew without its oldest half once it is larger than this.
const MOST_BYTES: u64 = 32 << 20;
/// What takes more than this cannot be taken back.
const MOST_LINE: usize = 4 << 20;
const DAY: u64 = 24 * 3600;

/// Where a line is.
#[derive(Clone, Copy, Debug)]
struct Kept {
    start: u64,
    length: usize,
    at: u64,
    is_done: bool,
}

#[derive(Debug, Default)]
struct Held {
    /// The number that was given last. None comes twice.
    last: u64,
    all: BTreeMap<u64, Kept>,
    bytes: u64,
}

/// `undo.jsonl`.
#[derive(Debug)]
pub struct Undos {
    path: PathBuf,
    held: Mutex<Option<Held>>,
}

impl Undos {
    pub(super) const fn new(path: PathBuf) -> Self {
        Self {
            path,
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
        let bytes = match fs::read(&self.path) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Held::default()),
            bytes => bytes?,
        };
        let mut held = Held::default();
        for line in bytes.split_inclusive(|byte| *byte == b'\n') {
            let start = held.bytes;
            held.bytes += line.len() as u64;
            // One that was cut off belongs to a change that counts all the same.
            let Ok(read) = serde_json::from_slice::<Value>(line) else {
                continue;
            };
            if let Some(last) = read["last"].as_u64() {
                held.last = held.last.max(last);
            }
            if let Some(done) = read["undone"].as_u64()
                && let Some(kept) = held.all.get_mut(&done)
            {
                kept.is_done = true;
            }
            if let (Some(number), Some(at)) = (read["n"].as_u64(), read["at"].as_u64()) {
                held.last = held.last.max(number);
                let kept = Kept {
                    start,
                    length: line.len(),
                    at,
                    is_done: false,
                };
                held.all.insert(number, kept);
            }
        }
        Ok(held)
    }

    fn add(&self, held: &mut Held, line: &Value) -> io::Result<(u64, usize)> {
        let mut file = private().append(true).create(true).open(&self.path)?;
        let before = file.metadata()?.len();
        // The one before may have been cut off.
        let line = format!("\n{line}\n");
        let written = file
            .write_all(line.as_bytes())
            .and_then(|()| file.sync_data());
        if let Err(error) = written {
            let _ = file.set_len(before);
            return Err(error);
        }
        held.bytes = before + line.len() as u64;
        Ok((before + 1, line.len() - 1))
    }

    /// Keeps how something is taken back. Its number, or nothing if it is too much.
    pub fn keep(&self, mut line: Value, now: u64, days: u32) -> io::Result<Option<u64>> {
        let mut held = self.held()?;
        let held = held.get_or_insert_default();
        self.tidy(held, now, days)?;
        let number = held.last + 1;
        line["n"] = number.into();
        line["at"] = now.into();
        if line.to_string().len() > MOST_LINE {
            return Ok(None);
        }
        let (start, length) = self.add(held, &line)?;
        held.last = number;
        let kept = Kept {
            start,
            length,
            at: now,
            is_done: false,
        };
        held.all.insert(number, kept);
        Ok(Some(number))
    }

    /// Leaves out what is too old or too much.
    fn tidy(&self, held: &mut Held, now: u64, days: u32) -> io::Result<()> {
        let oldest = now.saturating_sub(u64::from(days) * DAY);
        let is_large = held.bytes > MOST_BYTES;
        // A day late is early enough, so that not each change writes it anew.
        let is_old = held
            .all
            .values()
            .next()
            .is_some_and(|kept| kept.at + DAY < oldest);
        if !is_old && !is_large {
            return Ok(());
        }
        let bytes = fs::read(&self.path)?;
        let mut left = held.all.values().map(|kept| kept.length).sum::<usize>() as u64;
        let mut text = format!("{}\n", json!({ "last": held.last })).into_bytes();
        for (number, kept) in &held.all {
            let is_too_much = is_large && left > MOST_BYTES / 2;
            left = left.saturating_sub(kept.length as u64);
            let start = usize::try_from(kept.start).unwrap_or(usize::MAX);
            let line = bytes.get(start..start.saturating_add(kept.length));
            if let Some(line) = line.filter(|_| kept.at >= oldest && !is_too_much) {
                text.extend(line);
                if kept.is_done {
                    text.extend(format!("{}\n", json!({ "undone": number })).bytes());
                }
            }
        }
        replace(&self.path, &text)?;
        *held = self.look()?;
        Ok(())
    }

    /// What was kept under a number, and whether it is taken back already.
    pub fn get(&self, number: u64) -> io::Result<Option<(Value, bool)>> {
        let mut held = self.held()?;
        let Some(kept) = held.get_or_insert_default().all.get(&number).copied() else {
            return Ok(None);
        };
        let mut file = File::open(&self.path)?;
        file.seek(SeekFrom::Start(kept.start))?;
        let mut line = vec![0; kept.length];
        file.read_exact(&mut line)?;
        let line = serde_json::from_slice::<Value>(&line)?;
        Ok((line["n"] == number).then_some((line, kept.is_done)))
    }

    /// These are taken back.
    pub fn close(&self, numbers: &[u64]) -> io::Result<()> {
        let mut held = self.held()?;
        let held = held.get_or_insert_default();
        for number in numbers {
            if let Some(kept) = held.all.get_mut(number) {
                // It is so, also if it cannot be written.
                kept.is_done = true;
                self.add(held, &json!({ "undone": number }))?;
            }
        }
        Ok(())
    }

    /// Those that are kept, and whether each is taken back.
    pub fn done(&self) -> BTreeMap<u64, bool> {
        let held = self.held();
        let mut held = held.ok();
        let all = held.as_mut().and_then(|held| held.as_ref());
        all.map(|held| {
            let all = held.all.iter();
            all.map(|(number, kept)| (*number, kept.is_done)).collect()
        })
        .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use soulkit::testing::folder;

    use super::*;

    #[test]
    fn numbers_stay_and_old_ones_go() {
        let folder = folder("undo");
        let path = folder.join("undo.jsonl");
        let undos = Undos::new(path.clone());
        let keep = |undos: &Undos, name: &str, day: u64| {
            undos
                .keep(json!({ "name": name }), day * DAY, 14)
                .unwrap()
                .unwrap()
        };
        assert_eq!((keep(&undos, "a", 1), keep(&undos, "b", 2)), (1, 2));
        undos.close(&[2]).unwrap();
        // Cut off by a crash.
        let mut text = fs::read(&path).unwrap();
        text.extend(b"{\"n\": 3, \"a");
        fs::write(&path, text).unwrap();
        let undos = Undos::new(path.clone());
        assert_eq!(keep(&undos, "c", 3), 3);
        let get = |undos: &Undos, number| {
            let found = undos.get(number).unwrap();
            found.map(|(line, is_done)| (line["name"].as_str().unwrap().to_owned(), is_done))
        };
        assert_eq!(get(&undos, 1), Some(("a".into(), false)));
        assert_eq!(get(&undos, 2), Some(("b".into(), true)));
        assert_eq!(keep(&undos, "d", 17), 4);
        for undos in [undos, Undos::new(path.clone())] {
            let all: Vec<_> = undos.done().into_iter().collect();
            assert_eq!(all, [(3, false), (4, false)]);
            assert_eq!(get(&undos, 3), Some(("c".into(), false)));
        }
        // Nothing is left, and still no number comes twice.
        let undos = Undos::new(path);
        undos.keep(json!({}), 99 * DAY, 14).unwrap();
        assert_eq!(keep(&undos, "e", 199), 6);
    }
}
