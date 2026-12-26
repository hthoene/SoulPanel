//! The only place that touches files, all of them in the plugin's own folder. No function here takes a
//! path or a name of a file from anybody.

mod journal;
mod kept;
mod open;
mod proposals;
mod undo;

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use ring::rand::{SecureRandom as _, SystemRandom};

use crate::roles;

pub use journal::Journal;
pub use kept::Sessions;
pub use open::{Care, Open, Opens};
pub use proposals::{Item, NotKept, Proposal, Proposals};
pub use undo::Undos;

/// It is there while nobody may open anything.
const STOPPED: &str = "stopped";

/// Our files.
#[derive(Debug)]
pub struct Disk {
    folder: PathBuf,
    /// What was changed: `log/<day>.jsonl`.
    pub journal: Journal,
    /// Saves whose end is not known: `open.jsonl`.
    pub opens: Opens,
    /// Sessions that go on after a restart: `sessions.json`.
    pub sessions: Sessions,
    /// Changes that wait for somebody else: `proposals/<number>.json`.
    pub proposals: Proposals,
    /// How changes are taken back: `undo.jsonl`.
    pub undos: Undos,
    secret: Mutex<Option<[u8; 32]>>,
}

impl Disk {
    /// The files in the folder of the plugin. Nothing is made before it is needed.
    pub fn new(folder: &Path) -> Self {
        Self {
            folder: folder.to_owned(),
            journal: Journal::new(folder.join("log")),
            opens: Opens::new(folder.join("open.jsonl")),
            sessions: Sessions::new(folder.join("sessions.json")),
            proposals: Proposals::new(folder.join("proposals")),
            undos: Undos::new(folder.join("undo.jsonl")),
            secret: Mutex::default(),
        }
    }

    /// Whether an operator has stopped everything, also before the last start. While that cannot be
    /// read, it is.
    pub fn is_stopped(&self) -> bool {
        self.folder.join(STOPPED).try_exists().unwrap_or(true)
    }

    /// Keeps that for the next start.
    pub fn keep_stop(&self, is_stopped: bool) -> io::Result<()> {
        let path = self.folder.join(STOPPED);
        if is_stopped {
            let text = "SoulPanel was stopped with /soulpanel stop. The console starts it again: soulpanel start\n";
            return replace(&path, text.as_bytes());
        }
        match fs::remove_file(path) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
            _ => Ok(()),
        }
    }

    /// Where `guests.toml` is.
    pub(crate) fn guests(&self) -> PathBuf {
        self.folder.join("guests.toml")
    }

    /// The text of `roles.toml`. The first time it is written with explanations and examples.
    pub fn roles(&self) -> io::Result<String> {
        let path = self.folder.join("roles.toml");
        match fs::read_to_string(&path) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                soulkit::files::write(&path, roles::FILE.as_bytes())?;
                Ok(roles::FILE.to_owned())
            }
            text => text,
        }
    }

    /// Of `secret.key`: makes the keys for what browsers keep. Without it they lose what was typed
    /// and not saved, and nothing else.
    pub fn secret(&self) -> io::Result<[u8; 32]> {
        let mut known = self.secret.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(secret) = *known {
            return Ok(secret);
        }
        let path = self.folder.join("secret.key");
        let secret = match fs::read(&path) {
            Ok(held) => <[u8; 32]>::try_from(held).map_err(|_| {
                let text = "it has not 32 bytes. Delete it to get a new one";
                io::Error::new(io::ErrorKind::InvalidData, text)
            })?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                let mut secret = [0; 32];
                let failed = |_| io::Error::other("the system gives no random numbers");
                SystemRandom::new().fill(&mut secret).map_err(failed)?;
                replace(&path, &secret)?;
                secret
            }
            Err(error) => return Err(error),
        };
        *known = Some(secret);
        Ok(secret)
    }
}

/// Options for a file that only the user of the server can read, from its first byte on.
fn private() -> OpenOptions {
    let mut options = OpenOptions::new();
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options
}

/// Writes a file whole. Whenever the server stops meanwhile, the old one is there or the new one.
fn replace(path: &Path, content: &[u8]) -> io::Result<()> {
    let folder = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(folder)?;
    let part = path.with_extension("part");
    match fs::remove_file(&part) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
        _ => {}
    }
    let mut file = private().write(true).create_new(true).open(&part)?;
    file.write_all(content)?;
    file.sync_all()?;
    drop(file);
    fs::rename(&part, path)?;
    sync_folder(folder)
}

/// Makes a new name in a folder last. Not every system can.
fn sync_folder(folder: &Path) -> io::Result<()> {
    if cfg!(unix) {
        File::open(folder)?.sync_all()
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use soulkit::testing::folder;

    use super::*;

    #[test]
    fn the_secret_is_made_once_and_a_broken_one_is_kept() {
        let folder = folder("secret");
        let first = Disk::new(&folder).secret().unwrap();
        assert_eq!(Disk::new(&folder).secret().unwrap(), first);
        let path = folder.join("secret.key");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        let disk = Disk::new(&folder);
        for is_stopped in [true, true, false, false] {
            disk.keep_stop(is_stopped).unwrap();
            assert_eq!(disk.is_stopped(), is_stopped);
        }
        fs::write(&path, b"short").unwrap();
        assert!(Disk::new(&folder).secret().is_err());
        assert_eq!(fs::read(&path).unwrap(), b"short");
    }
}
