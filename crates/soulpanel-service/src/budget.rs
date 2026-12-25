//! The memory for messages that are on their way, for all connections together.

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use crate::addresses::Source;

/// Messages up to this size find room when there is none for larger ones any more. So those who read
/// slowly do not hold up everybody's questions and short answers.
const SMALL: usize = 16 * 1024;

/// How often somebody looks who waits for memory. Waking all of them whenever a message is sent would
/// cost most just when there is most to do.
const LOOK: Duration = Duration::from_millis(50);

#[derive(Debug, Default)]
struct Used {
    all: usize,
    by: HashMap<Source, usize>,
}

/// What may be in memory at the same time, and what is.
#[derive(Debug)]
pub struct Budget {
    most: usize,
    used: Mutex<Used>,
}

impl Budget {
    /// Nothing is used yet.
    pub fn new(most: usize) -> Arc<Self> {
        Arc::new(Self {
            most,
            used: Mutex::default(),
        })
    }

    fn used(&self) -> MutexGuard<'_, Used> {
        self.used.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// How much is used at the moment.
    pub fn in_use(&self) -> usize {
        self.used().all
    }

    fn take(&self, source: Source, bytes: usize, is_small: bool) -> bool {
        let most = if is_small {
            self.most
        } else {
            self.most / 8 * 7
        };
        let mut used = self.used();
        let own = used.by.get(&source).copied().unwrap_or(0) + bytes;
        // One address must not be able to use up what all others need.
        if used.all + bytes > most || own > self.most / 4 {
            return false;
        }
        used.all += bytes;
        used.by.insert(source, own);
        true
    }

    fn give_back(&self, source: Source, bytes: usize) {
        let mut used = self.used();
        used.all -= bytes;
        if let Some(own) = used.by.get_mut(&source) {
            *own -= bytes;
            if *own == 0 {
                used.by.remove(&source);
            }
        }
    }
}

/// A part of the [`Budget`]. It is given back when this is dropped.
#[derive(Debug)]
pub struct Share {
    budget: Arc<Budget>,
    source: Source,
    bytes: usize,
}

impl Share {
    /// Nothing yet, for something that came from this address.
    pub fn new(budget: &Arc<Budget>, address: IpAddr) -> Self {
        Self {
            budget: Arc::clone(budget),
            source: address.into(),
            bytes: 0,
        }
    }

    /// Takes as much as is needed for `bytes` in all, and waits until there is so much.
    pub async fn grow(&mut self, bytes: usize) {
        let more = bytes.saturating_sub(self.bytes);
        if more == 0 {
            return;
        }
        while !self.budget.take(self.source, more, bytes <= SMALL) {
            tokio::time::sleep(LOOK).await;
        }
        self.bytes += more;
    }
}

impl Drop for Share {
    fn drop(&mut self) {
        if self.bytes > 0 {
            self.budget.give_back(self.source, self.bytes);
        }
    }
}
