//! The outgoing connection to the service: one WebSocket, on a thread of its own that sleeps while
//! nobody says anything. What is said is not looked at here.
//!
//! [`Link::begin`] connects beside its caller and tells everything that happens; [`pause`] says how
//! long to wait before the next attempt.

#![forbid(unsafe_code)]

mod address;
mod pause;
mod stream;
#[cfg(test)]
mod tests;

use std::io;
use std::net::{Shutdown, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};

use tungstenite::client::IntoClientRequest as _;
use tungstenite::http::header::{AUTHORIZATION, WWW_AUTHENTICATE};
use tungstenite::http::{HeaderValue, Response, StatusCode};
use tungstenite::protocol::WebSocketConfig;
use tungstenite::{Error, Message, WebSocket};

pub use address::{Address, BadAddress};
pub use pause::pause;

use stream::Stream;

/// The largest message the service passes on, with its envelope. More is a mistake of the service.
const MOST_MESSAGE: usize = (256 << 10) + 1024;

/// Bytes that wait to be [taken](Link::took) before nothing more is read, and what each message counts
/// for besides its own.
const MOST_WAITING: usize = 4 << 20;
const MESSAGE: usize = 256;

/// What happens on the way, in this order.
#[derive(Debug, PartialEq, Eq)]
pub enum Heard {
    /// It is connected. From now on [`Link::send`] works.
    Open,
    /// The service has sent this. [`Link::took`] says that it is done with.
    Message(Vec<u8>),
    /// It is over, or never came about. Nothing follows.
    Closed(Closed),
}

/// Why a connection is over.
#[derive(Debug, PartialEq, Eq)]
pub enum Closed {
    /// The service has said so, with this code.
    Code(u16),
    /// The service lets in only game servers with a token, and ours is none of its own or missing.
    Token,
    /// There is no connection to the service, or no longer; for the log.
    Lost(String),
}

type Hears<'a> = dyn FnMut(Heard) + 'a;

/// One connection, or the attempt at one. Dropping it ends it and waits for its thread.
#[derive(Debug)]
pub struct Link {
    shared: Arc<Shared>,
    thread: Option<JoinHandle<()>>,
}

#[derive(Debug, Default)]
struct Shared {
    /// To end everything that waits for the network, from outside.
    line: Mutex<Line>,
    /// Told when something was taken, and at the end.
    taken: Condvar,
    socket: Mutex<Option<WebSocket<Stream>>>,
}

#[derive(Debug, Default)]
struct Line {
    is_ended: bool,
    waiting: usize,
    tcp: Option<TcpStream>,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Shared {
    /// Takes the connection in, unless it is over already.
    fn keep(&self, tcp: &TcpStream) -> io::Result<()> {
        let mut line = locked(&self.line);
        if line.is_ended {
            return Err(io::ErrorKind::ConnectionAborted.into());
        }
        line.tcp = Some(tcp.try_clone()?);
        Ok(())
    }

    fn end(&self) {
        let mut line = locked(&self.line);
        line.is_ended = true;
        if let Some(tcp) = line.tcp.take() {
            // It may be over already.
            let _ = tcp.shutdown(Shutdown::Both);
        }
        drop(line);
        self.taken.notify_all();
    }

    /// Waits until there is room for one more message of this length.
    fn has_room(&self, length: usize) {
        let is_full = |line: &mut Line| line.waiting >= MOST_WAITING && !line.is_ended;
        let line = self.taken.wait_while(locked(&self.line), is_full);
        line.unwrap_or_else(PoisonError::into_inner).waiting += length + MESSAGE;
    }

    fn run(
        &self,
        address: &Address,
        trust: Option<&Path>,
        token: Option<&str>,
        hear: &mut Hears<'_>,
    ) -> Result<(), Closed> {
        let mut request = address.socket().into_client_request().map_err(lost)?;
        if let Some(token) = token {
            // Letters no header takes are in no token.
            let shown = HeaderValue::from_str(&format!("Bearer {token}"));
            let mut shown = shown.map_err(|_| Closed::Token)?;
            shown.set_sensitive(true);
            request.headers_mut().insert(AUTHORIZATION, shown);
        }
        let tcp = address.connect().map_err(lost)?;
        self.keep(&tcp).map_err(lost)?;
        let mut incoming = tcp.try_clone().map_err(lost)?;
        let stream = Stream::new(tcp, address, trust).map_err(lost)?;
        let config = WebSocketConfig::default()
            .max_message_size(Some(MOST_MESSAGE))
            .max_frame_size(Some(MOST_MESSAGE));
        let greeted = tungstenite::client::client_with_config(request, stream, Some(config));
        let (mut socket, _) = greeted.map_err(|error| match error {
            tungstenite::HandshakeError::Failure(Error::Http(answer)) if wants_token(&answer) => {
                Closed::Token
            }
            tungstenite::HandshakeError::Failure(Error::Http(answer)) => {
                Closed::Lost(format!("it answers with {}", answer.status()))
            }
            other => lost(other),
        })?;
        socket.get_mut().greeted().map_err(lost)?;
        *locked(&self.socket) = Some(socket);
        hear(Heard::Open);
        let mut piece = vec![0; 16 << 10];
        loop {
            // Something may have come together with the greeting.
            while let Some(message) = self.next()? {
                self.has_room(message.len());
                hear(Heard::Message(message));
            }
            let cut = || Closed::Lost("the connection was cut".to_owned());
            let is_over = |socket: &WebSocket<Stream>| socket.get_ref().is_over();
            if locked(&self.socket).as_ref().is_some_and(is_over) {
                return Err(cut());
            }
            let length = io::Read::read(&mut incoming, &mut piece).map_err(|error| {
                if error.kind() == io::ErrorKind::WouldBlock
                    || error.kind() == io::ErrorKind::TimedOut
                {
                    Closed::Lost("nothing was heard for too long".to_owned())
                } else {
                    lost(error)
                }
            })?;
            if length == 0 {
                return Err(cut());
            }
            if let Some(socket) = locked(&self.socket).as_mut() {
                socket.get_mut().take(&piece[..length]).map_err(lost)?;
            }
        }
    }

    /// The next message among what has come so far.
    fn next(&self) -> Result<Option<Vec<u8>>, Closed> {
        let mut socket = locked(&self.socket);
        let Some(socket) = socket.as_mut() else {
            return Ok(None);
        };
        loop {
            match socket.read() {
                Ok(Message::Binary(bytes)) => return Ok(Some(bytes.into())),
                Ok(Message::Close(frame)) => {
                    // The answer to it is a courtesy.
                    let _ = socket.flush();
                    let code = frame.map(|frame| frame.code.into());
                    return Err(code.map_or_else(|| lost("the service ended it"), Closed::Code));
                }
                // The answer to a ping goes out with this.
                Ok(_) => socket.flush().map_err(lost)?,
                Err(Error::Io(error)) if error.kind() == io::ErrorKind::WouldBlock => {
                    return Ok(None);
                }
                Err(error) => return Err(lost(error)),
            }
        }
    }
}

/// Whether it is the service that wants a token, and not a proxy in front of it that wants a password.
fn wants_token<B>(answer: &Response<B>) -> bool {
    let way = answer.headers().get(WWW_AUTHENTICATE);
    answer.status() == StatusCode::UNAUTHORIZED && way.is_some_and(|way| way == "Bearer")
}

#[allow(
    clippy::needless_pass_by_value,
    reason = "it stands where errors are mapped"
)]
fn lost(why: impl ToString) -> Closed {
    Closed::Lost(why.to_string())
}

impl Link {
    /// Begins to connect. `trust` is a file with certificates that count besides those of the system,
    /// `token` what the service wants to see if it is not open to everybody.
    /// `hear` is called on the thread of the connection; while it runs nothing more is read.
    pub fn begin(
        address: Address,
        trust: Option<PathBuf>,
        token: Option<String>,
        mut hear: impl FnMut(Heard) + Send + 'static,
    ) -> io::Result<Self> {
        let shared = Arc::<Shared>::default();
        let own = Arc::clone(&shared);
        let thread = thread::Builder::new().name("soulpanel-link".to_owned());
        let thread = thread.spawn(move || {
            let ended = own.run(&address, trust.as_deref(), token.as_deref(), &mut hear);
            own.end();
            *locked(&own.socket) = None;
            if let Err(why) = ended {
                hear(Heard::Closed(why));
            }
        })?;
        Ok(Self {
            shared,
            thread: Some(thread),
        })
    }

    /// Sends a message. Waits while the service does not take it, 30 seconds at most. After an error
    /// the connection is over, and [`Heard::Closed`] follows.
    pub fn send(&self, message: Vec<u8>) -> io::Result<()> {
        let mut socket = locked(&self.shared.socket);
        let sent = match socket.as_mut() {
            Some(socket) => socket.send(Message::Binary(message.into())),
            None => return Err(io::ErrorKind::NotConnected.into()),
        };
        drop(socket);
        sent.map_err(|error| {
            self.shared.end();
            io::Error::other(error)
        })
    }

    /// A message of this length is done with. While too many are not, nothing more is read, so that a
    /// service cannot fill the memory with what nobody gets to.
    pub fn took(&self, length: usize) {
        let mut line = locked(&self.shared.line);
        line.waiting = line.waiting.saturating_sub(length + MESSAGE);
        drop(line);
        self.shared.taken.notify_all();
    }

    /// Ends it from another thread than the one that sends, also while that one waits.
    pub fn stop(&self) -> impl Fn() + Send + Sync + 'static {
        let shared = Arc::clone(&self.shared);
        move || shared.end()
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        self.shared.end();
        if let Some(thread) = self.thread.take() {
            // A panic there was reported there.
            let _ = thread.join();
        }
    }
}
