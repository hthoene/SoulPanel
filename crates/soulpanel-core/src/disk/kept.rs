//! `sessions.json`: the sessions that go on after a restart. Whoever has the file can pretend to be
//! this server towards their browsers, so only the user of the server can read it.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

use serde_json::Value;

use super::replace;

/// The file and what is in it.
#[derive(Debug)]
pub struct Sessions {
    path: PathBuf,
    all: Mutex<BTreeMap<u32, Value>>,
}

impl Sessions {
    pub(super) const fn new(path: PathBuf) -> Self {
        Self {
            path,
            all: Mutex::new(BTreeMap::new()),
        }
    }

    /// Those from before the start. The file is empty afterwards: whoever goes on with one keeps it
    /// again.
    pub fn take(&self) -> io::Result<Vec<Value>> {
        let text = match fs::read(&self.path) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            text => text?,
        };
        fs::remove_file(&self.path)?;
        Ok(serde_json::from_slice(&text)?)
    }

    /// Keeps one as it is now, or `None` once it is over.
    pub fn keep(&self, number: u32, session: Option<Value>) -> io::Result<()> {
        let mut all = self.all.lock().unwrap_or_else(PoisonError::into_inner);
        let is_new = match session {
            Some(session) => all.insert(number, session.clone()) != Some(session),
            None => all.remove(&number).is_some(),
        };
        if !is_new {
            return Ok(());
        }
        if all.is_empty() {
            return fs::remove_file(&self.path);
        }
        let list: Vec<_> = all.values().collect();
        replace(&self.path, &serde_json::to_vec(&list)?)
    }
}
