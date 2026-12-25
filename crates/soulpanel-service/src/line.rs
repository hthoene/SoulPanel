//! What waits to be sent over one connection.

use std::collections::VecDeque;
use std::net::IpAddr;
use std::sync::{Mutex, MutexGuard, PoisonError};

use tokio::sync::Notify;

use crate::budget::Share;

/// What a message takes beside its bytes, roughly.
const ENTRY: usize = 128;
/// Words of the service itself are never held back, so they may go beyond the bound by this much.
const WORDS: usize = 64 * 1024;

/// A message to be sent: a head of its own, then a body without the head it came with.
#[derive(Debug)]
pub struct Item {
    head: Vec<u8>,
    body: Vec<u8>,
    skip: usize,
    /// Held until the message is sent.
    _share: Option<Share>,
}

impl Item {
    /// Something the service says itself.
    pub fn word(bytes: Vec<u8>) -> Self {
        Self {
            head: bytes,
            body: Vec::new(),
            skip: 0,
            _share: None,
        }
    }

    /// Passes on what came, with this head instead of its first `skip` bytes.
    pub fn pass(head: Vec<u8>, body: Vec<u8>, skip: usize, share: Share) -> Self {
        Self {
            head,
            skip: skip.min(body.len()),
            body,
            _share: Some(share),
        }
    }

    /// The message, in two parts.
    pub fn parts(&self) -> (&[u8], &[u8]) {
        (&self.head, &self.body[self.skip..])
    }

    fn size(&self) -> usize {
        self.head.len() + self.body.capacity() + ENTRY
    }
}

/// What to do next with a connection.
#[derive(Debug)]
pub enum Next {
    /// Send this, then call [`Line::sent`].
    Send(Item),
    /// Ask for a sign of life.
    Ping,
    /// Answer a ping.
    Pong(Vec<u8>),
    /// Say this code, then end the connection.
    Close(u16),
}

#[derive(Debug, Default)]
struct State {
    queue: VecDeque<Item>,
    /// What the queue and the message being sent take.
    bytes: usize,
    /// Only the last ping needs an answer.
    pong: Option<Vec<u8>>,
    close: Option<u16>,
    /// Everything that waits is worth nothing any more.
    cut: bool,
}

/// One connection, seen from those who send something over it.
#[derive(Debug)]
pub struct Line {
    /// Where it comes from.
    pub address: IpAddr,
    most: usize,
    state: Mutex<State>,
    work: Notify,
    space: Notify,
    ending: Notify,
}

impl Line {
    /// A connection over which at most this much may wait.
    pub fn new(address: IpAddr, most: usize) -> Self {
        Self {
            address,
            most,
            state: Mutex::default(),
            work: Notify::new(),
            space: Notify::new(),
            ending: Notify::new(),
        }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Sends a message, after waiting for space. After the end it is dropped, as it would be if it
    /// had come a moment later.
    pub async fn send(&self, item: Item) {
        loop {
            let space = self.space.notified();
            {
                let mut state = self.state();
                if state.cut || state.close.is_some() {
                    return;
                }
                let size = item.size();
                if state.bytes == 0 || state.bytes + size <= self.most {
                    state.bytes += size;
                    state.queue.push_back(item);
                    break;
                }
            }
            space.await;
        }
        self.work.notify_one();
    }

    /// Sends a word of the service, at once.
    pub fn say(&self, bytes: Vec<u8>) {
        let item = Item::word(bytes);
        let mut state = self.state();
        if state.cut || state.close.is_some() {
            return;
        }
        state.bytes += item.size();
        state.queue.push_back(item);
        let full = state.bytes > self.most + WORDS;
        drop(state);
        self.work.notify_one();
        if full {
            self.cut();
        }
    }

    /// Answers a ping.
    pub fn pong(&self, bytes: Vec<u8>) {
        self.state().pong = Some(bytes);
        self.work.notify_one();
    }

    /// Ends the connection with this code, once everything before is sent. The first call counts.
    pub fn close(&self, code: u16) {
        self.state().close.get_or_insert(code);
        self.work.notify_one();
        self.space.notify_waiters();
        self.ending.notify_one();
    }

    /// Ends the connection without another word.
    pub fn cut(&self) {
        self.state().cut = true;
        self.work.notify_one();
        self.space.notify_waiters();
        self.ending.notify_one();
    }

    /// Whether the connection is about to end.
    pub fn is_closing(&self) -> bool {
        let state = self.state();
        state.cut || state.close.is_some()
    }

    /// Waits until the connection is about to end. One caller only.
    pub async fn closed(&self) {
        while !self.is_closing() {
            self.ending.notified().await;
        }
    }

    /// Waits for something to do. `None`: the connection is cut. One caller only.
    pub async fn next(&self) -> Option<Next> {
        loop {
            {
                let mut state = self.state();
                if state.cut {
                    return None;
                }
                if let Some(bytes) = state.pong.take() {
                    return Some(Next::Pong(bytes));
                }
                if let Some(item) = state.queue.pop_front() {
                    return Some(Next::Send(item));
                }
                if state.queue.capacity() > 64 {
                    state.queue = VecDeque::new();
                }
                if let Some(code) = state.close {
                    return Some(Next::Close(code));
                }
            }
            self.work.notified().await;
        }
    }

    /// The message is sent.
    pub fn sent(&self, item: Item) {
        self.state().bytes -= item.size();
        drop(item);
        self.space.notify_waiters();
    }
}
