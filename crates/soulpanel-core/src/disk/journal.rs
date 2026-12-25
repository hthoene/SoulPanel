//! What was changed in the browser: a line of JSON for each step of a save, a file for each day.

use std::fs::{self, File};
use std::io::{self, Read as _, Seek as _, SeekFrom, Write as _};
use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

use serde_json::Value;

use super::private;
use crate::settings::Log;

const DAY: u64 = 24 * 3600;
/// So much of a day is read at most, from its end.
const MOST_BYTES: u64 = 2 << 20;

/// The log.
#[derive(Debug)]
pub struct Journal {
    folder: PathBuf,
    open: Mutex<Option<(u64, File)>>,
}

impl Journal {
    pub(super) const fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            open: Mutex::new(None),
        }
    }

    /// Writes a line, at this time. Once this returns, it is on the disk, or nothing of it is.
    pub fn write(&self, mut line: Value, now: u64, settings: &Log) -> io::Result<()> {
        line["at"] = now.into();
        let mut open = self.open.lock().unwrap_or_else(PoisonError::into_inner);
        let day = now / DAY;
        if open.as_ref().is_none_or(|(is, _)| *is != day) {
            fs::create_dir_all(&self.folder)?;
            self.tidy(day, settings);
            let path = self.folder.join(name(day));
            let file = private().read(true).append(true).create(true).open(path)?;
            super::sync_folder(&self.folder)?;
            *open = Some((day, file));
        }
        let Some((_, file)) = open.as_mut() else {
            return Ok(());
        };
        let before = file.metadata()?.len();
        let written = is_cut_off(file, before).and_then(|is_cut_off| {
            let end = if is_cut_off { "\n" } else { "" };
            file.write_all(format!("{end}{line}\n").as_bytes())?;
            file.sync_data()
        });
        if written.is_err() {
            // A full disk takes the beginning of a line. If even that cannot be taken back, the next
            // line begins a new one.
            let _ = file.set_len(before);
            *open = None;
        }
        written
    }

    /// The last lines for which this holds, newest first.
    pub fn last(&self, most: usize, fits: impl Fn(&Value) -> bool) -> Vec<Value> {
        let mut found = Vec::new();
        for (day, _) in self.days().into_iter().rev() {
            // A day that cannot be read has nothing to say here.
            let Ok(text) = self.end_of(day) else { continue };
            let lines = text.lines().rev();
            let lines = lines.filter_map(|line| serde_json::from_str::<Value>(line).ok());
            found.extend(lines.filter(&fits).take(most - found.len()));
            if found.len() >= most {
                break;
            }
        }
        found
    }

    fn end_of(&self, day: u64) -> io::Result<String> {
        let mut file = File::open(self.folder.join(name(day)))?;
        let start = file.metadata()?.len().saturating_sub(MOST_BYTES);
        file.seek(SeekFrom::Start(start))?;
        let mut bytes = Vec::new();
        file.take(MOST_BYTES).read_to_end(&mut bytes)?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }

    /// The days there are, the oldest first, with their bytes. Other files are not ours.
    fn days(&self) -> Vec<(u64, u64)> {
        let Ok(files) = fs::read_dir(&self.folder) else {
            return Vec::new();
        };
        let day = |file: io::Result<fs::DirEntry>| {
            let file = file.ok()?;
            Some((
                day_of(file.file_name().to_str()?)?,
                file.metadata().ok()?.len(),
            ))
        };
        let mut days: Vec<_> = files.filter_map(day).collect();
        days.sort_unstable();
        days
    }

    fn tidy(&self, today: u64, settings: &Log) {
        let days = self.days();
        let mut bytes: u64 = days.iter().map(|(_, bytes)| bytes).sum();
        for (day, own) in days {
            let is_old = day + u64::from(settings.days) <= today;
            if day != today && (is_old || bytes > settings.size_mb.saturating_mul(1 << 20)) {
                // What cannot be removed now is tried again tomorrow.
                let _ = fs::remove_file(self.folder.join(name(day)));
                bytes -= own;
            }
        }
    }
}

/// Whether the last line has no end, as after a power failure.
fn is_cut_off(file: &mut File, length: u64) -> io::Result<bool> {
    if length == 0 {
        return Ok(false);
    }
    let mut last = [0];
    file.seek(SeekFrom::Start(length - 1))?;
    file.read_exact(&mut last)?;
    Ok(last != *b"\n")
}

/// The name of a day's file, such as `2026-12-25.jsonl`.
fn name(day: u64) -> String {
    let (year, month, day) = date(day);
    format!("{year:04}-{month:02}-{day:02}.jsonl")
}

fn day_of(name: &str) -> Option<u64> {
    let mut parts = name
        .strip_suffix(".jsonl")?
        .splitn(3, '-')
        .map(|part| part.parse().ok());
    let (year, month, day): (u64, u64, u64) = (parts.next()??, parts.next()??, parts.next()??);
    if !(1970..=9999).contains(&year) {
        return None;
    }
    // At most two days beside it, since every month is taken as 30.4 days long.
    let about = (year - 1970) * 1461 / 4 + (month.clamp(1, 12) - 1) * 306 / 10 + day.min(31);
    (about.saturating_sub(4)..about + 4).find(|at| date(*at) == (year, month, day))
}

/// The date of a day since 1970, in a year that begins in March, so that February is its end.
const fn date(day: u64) -> (u64, u64, u64) {
    let day = day + 719_468;
    let era = day / 146_097;
    let of_era = day % 146_097;
    let year = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year + year / 4 - year / 100);
    let from_march = (5 * of_year + 2) / 153;
    let month = if from_march < 10 {
        from_march + 3
    } else {
        from_march - 9
    };
    let year = year + era * 400 + (month <= 2) as u64;
    (year, month, of_year - (153 * from_march + 2) / 5 + 1)
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use soulkit::testing::folder;

    use super::*;

    #[test]
    fn days_have_names_and_names_have_days() {
        assert_eq!(name(0), "1970-01-01.jsonl");
        assert_eq!(name(951_782_400 / DAY), "2000-02-29.jsonl");
        assert_eq!(name(1_798_192_800 / DAY), "2026-12-25.jsonl");
        for day in 0..60_000 {
            assert_eq!(day_of(&name(day)), Some(day));
        }
        for wrong in [
            "2026-02-30.jsonl",
            "x.jsonl",
            "2026-12-25.txt",
            "0001-01-01.jsonl",
        ] {
            assert_eq!(day_of(wrong), None, "{wrong}");
        }
    }

    #[test]
    fn the_newest_lines_come_first_and_old_days_go() {
        let folder = folder("journal");
        let settings = Log {
            days: 2,
            ..Log::default()
        };
        let journal = Journal::new(folder.join("log"));
        for (at, name) in [(0, "a"), (DAY, "b"), (DAY + 1, "c"), (2 * DAY, "d")] {
            journal
                .write(json!({ "name": name }), at, &settings)
                .unwrap();
        }
        let names = |most, all: &dyn Fn(&Value) -> bool| {
            let lines = journal.last(most, all).into_iter();
            lines
                .map(|line| line["name"].as_str().unwrap().to_owned())
                .collect::<Vec<_>>()
        };
        assert_eq!(names(9, &|_| true), ["d", "c", "b"]);
        assert_eq!(names(2, &|_| true), ["d", "c"]);
        assert_eq!(names(9, &|line| line["name"] == "b"), ["b"]);
    }

    #[test]
    fn a_line_that_was_cut_off_does_not_swallow_the_next() {
        let folder = folder("journal-cut");
        fs::write(folder.join(name(0)), b"{\"name\": \"a\"}\n{\"na").unwrap();
        let journal = Journal::new(folder);
        for name in ["b", "c"] {
            journal
                .write(json!({ "name": name }), 1, &Log::default())
                .unwrap();
        }
        let lines = journal.last(9, |_| true).into_iter();
        let names: Vec<_> = lines.map(|line| line["name"].clone()).collect();
        assert_eq!(names, ["c", "b", "a"]);
    }
}
