//! The WebSocket (RFC 6455) as the service needs it: whole binary messages from the other side, in
//! memory that is counted while it grows, and heads for what goes out.

use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader};
use tokio::time::{Instant as Clock, timeout, timeout_at};

use crate::budget::{Budget, Share};
use crate::line::Line;
use crate::meter::{Meter, Rate};

const GOES_ON: u8 = 0;
const BINARY: u8 = 2;
const CLOSE: u8 = 8;
const PING: u8 = 9;
const PONG: u8 = 10;
const LAST: u8 = 0x80;
const MASKED: u8 = 0x80;

/// What is read from the network at once, when it is no large message. One for each connection.
const BUFFER: usize = 2048;
/// The memory a message begins with.
const BEGIN: usize = 4096;

/// Why there is no further message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Broken {
    /// The other side has gone, or says that it goes.
    Gone,
    /// Not a WebSocket as the protocol has it.
    Wrong,
    /// Larger than allowed, too slow, or far too many small parts.
    TooMuch,
    /// Nothing heard for too long.
    Silent,
    /// There was no memory for it for too long.
    Full,
}

/// A whole message and its place in the budget.
#[derive(Debug)]
pub struct Whole {
    /// The bytes.
    pub bytes: Vec<u8>,
    /// What they take.
    pub share: Share,
}

/// How long to wait for what.
#[derive(Debug, Clone, Copy)]
pub struct Patience {
    /// For any sign of life.
    pub silent: Duration,
    /// For one message, from its beginning to its end.
    pub slow: Duration,
}

/// Reads messages.
#[derive(Debug)]
pub struct Reader<R> {
    from: BufReader<R>,
    line: Arc<Line>,
    budget: Arc<Budget>,
    patience: Patience,
    /// Pings, pongs and pieces of messages: they cost work and count for no other limit.
    small: Meter,
}

struct Head {
    word: u8,
    is_last: bool,
    length: usize,
    mask: [u8; 4],
}

/// Takes the mask off, or puts it on.
pub fn mask(bytes: &mut [u8], key: [u8; 4]) {
    let wide = u64::from_ne_bytes([
        key[0], key[1], key[2], key[3], key[0], key[1], key[2], key[3],
    ]);
    let (eights, rest) = bytes.as_chunks_mut::<8>();
    for eight in eights {
        *eight = (u64::from_ne_bytes(*eight) ^ wide).to_ne_bytes();
    }
    for (byte, key) in rest.iter_mut().zip(key.iter().cycle()) {
        *byte ^= key;
    }
}

/// The head of a frame from the service with this much behind it.
fn head(word: u8, length: usize) -> Vec<u8> {
    let mut head = Vec::with_capacity(16);
    head.push(LAST | word);
    match (u8::try_from(length), u16::try_from(length)) {
        (Ok(length @ ..=125), _) => head.push(length),
        (_, Ok(length)) => {
            head.push(126);
            head.extend(length.to_be_bytes());
        }
        _ => {
            head.push(127);
            head.extend((length as u64).to_be_bytes());
        }
    }
    head
}

/// The head of a message, with the first part of the message behind it.
pub fn binary(first: &[u8], rest: usize) -> Vec<u8> {
    let mut head = head(BINARY, first.len() + rest);
    head.extend(first);
    head
}

/// Asks for a sign of life.
pub fn ping() -> Vec<u8> {
    head(PING, 0)
}

/// Gives one.
pub fn pong(bytes: &[u8]) -> Vec<u8> {
    [head(PONG, bytes.len()), bytes.to_vec()].concat()
}

/// Says goodbye.
pub fn close(code: u16) -> Vec<u8> {
    [head(CLOSE, 2), code.to_be_bytes().to_vec()].concat()
}

async fn read_head(from: &mut (impl AsyncBufRead + Unpin)) -> Result<Head, Broken> {
    let gone = |_| Broken::Gone;
    let mut two = [0; 2];
    from.read_exact(&mut two).await.map_err(gone)?;
    let [first, second] = two;
    let length = match second & !MASKED {
        126 => u64::from(from.read_u16().await.map_err(gone)?),
        127 => from.read_u64().await.map_err(gone)?,
        short => u64::from(short),
    };
    // Everything sent to a server is masked, and nobody has agreed on extensions.
    if second & MASKED == 0 || first & 0x70 != 0 {
        return Err(Broken::Wrong);
    }
    let mut mask = [0; 4];
    from.read_exact(&mut mask).await.map_err(gone)?;
    Ok(Head {
        word: first & 0x0f,
        is_last: first & LAST != 0,
        length: usize::try_from(length).map_err(|_| Broken::TooMuch)?,
        mask,
    })
}

impl<R: AsyncRead + Unpin> Reader<R> {
    /// Reads what comes over this line.
    pub fn new(from: R, line: Arc<Line>, budget: Arc<Budget>, patience: Patience) -> Self {
        Self {
            from: BufReader::with_capacity(BUFFER, from),
            line,
            budget,
            patience,
            small: Meter::new(now()),
        }
    }

    /// The next message, of at most this length. Not to be asked again after it has failed or was
    /// dropped half way.
    pub async fn next(&mut self, most: usize) -> Result<Whole, Broken> {
        // Many at once are fine, for instance when a browser sends a large message in pieces.
        let small = Rate::new(100, Duration::from_secs(1), 1000);
        let mut begun: Option<Whole> = None;
        let mut until = None;
        loop {
            let first = timeout(self.patience.silent, self.from.fill_buf()).await;
            match first.map_err(|_| Broken::Silent)? {
                Ok([]) | Err(_) => return Err(Broken::Gone),
                Ok(_) => {}
            }
            let until = *until.get_or_insert_with(|| Clock::now() + self.patience.slow);
            let read = async {
                let head = read_head(&mut self.from).await?;
                if head.word >= CLOSE {
                    return self.control(&head).await.map(|()| false);
                }
                if head.word != if begun.is_some() { GOES_ON } else { BINARY } {
                    return Err(Broken::Wrong);
                }
                let whole = begun.get_or_insert_with(|| Whole {
                    bytes: Vec::new(),
                    share: Share::new(&self.budget, self.line.address),
                });
                if head.length > most.saturating_sub(whole.bytes.len()) {
                    return Err(Broken::TooMuch);
                }
                append(&mut self.from, whole, &head, self.patience.slow / 2).await?;
                Ok(head.is_last)
            };
            let is_whole = timeout_at(until, read)
                .await
                .map_err(|_| Broken::TooMuch)??;
            if is_whole && let Some(whole) = begun.take() {
                return Ok(whole);
            }
            if !self.small.spend(&small, 1, now()).is_zero() {
                return Err(Broken::TooMuch);
            }
        }
    }

    /// What is left of the connection.
    pub fn into_inner(self) -> R {
        self.from.into_inner()
    }

    async fn control(&mut self, head: &Head) -> Result<(), Broken> {
        if head.length > 125 || !head.is_last {
            return Err(Broken::Wrong);
        }
        let mut bytes = vec![0; head.length];
        let read = self.from.read_exact(&mut bytes).await;
        read.map_err(|_| Broken::Gone)?;
        match head.word {
            PING => {
                mask(&mut bytes, head.mask);
                self.line.pong(bytes);
                Ok(())
            }
            PONG => Ok(()),
            CLOSE => Err(Broken::Gone),
            _ => Err(Broken::Wrong),
        }
    }
}

/// Reads the rest of a frame. Memory is taken as the bytes come, not as they are announced.
async fn append(
    from: &mut (impl AsyncBufRead + Unpin),
    whole: &mut Whole,
    head: &Head,
    wait: Duration,
) -> Result<(), Broken> {
    let Whole { bytes, share } = whole;
    let start = bytes.len();
    let end = start + head.length;
    while bytes.len() < end {
        if bytes.len() == bytes.capacity() {
            // What is announced is only believed so far.
            let size = end.min((bytes.len() * 4).max(BEGIN));
            let grown = timeout(wait, share.grow(size)).await;
            grown.map_err(|_| Broken::Full)?;
            bytes.reserve_exact(size - bytes.len());
        }
        let space = bytes.capacity().min(end) - bytes.len();
        let mut limited = (&mut *from).take(space as u64);
        match limited.read_buf(bytes).await {
            Ok(0) | Err(_) => return Err(Broken::Gone),
            Ok(_) => {}
        }
    }
    mask(&mut bytes[start..], head.mask);
    Ok(())
}

fn now() -> Instant {
    Clock::now().into_std()
}
