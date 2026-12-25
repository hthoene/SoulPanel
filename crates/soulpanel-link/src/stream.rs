//! What the WebSocket reads from and writes to. Only the thread of the connection waits for bytes, and
//! it does so without holding the socket, so that others can send meanwhile. What it gets it hands
//! in with [`Stream::take`]; reading gives only what is there.

use std::collections::VecDeque;
use std::io::{self, ErrorKind, Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use rustls::ClientConnection;
use rustls::pki_types::ServerName;

use crate::Address;

/// For each step until the connection stands.
const GREETING: Duration = Duration::from_secs(10);
/// The service sends something every 30 seconds.
const SILENCE: Duration = Duration::from_secs(90);
/// How long the service has to take a message.
const TAKING: Duration = Duration::from_secs(30);

#[derive(Debug)]
pub struct Stream {
    tcp: TcpStream,
    tls: Option<Box<ClientConnection>>,
    /// Come, decrypted and not read yet.
    come: VecDeque<u8>,
    /// The other side has said that nothing more comes. A proxy may leave it at that and keep the
    /// connection below open.
    is_over: bool,
    /// Whether reading waits, as it does until the connection stands.
    waits: bool,
}

impl Stream {
    pub fn new(tcp: TcpStream, address: &Address, trust: Option<&Path>) -> io::Result<Self> {
        tcp.set_nodelay(true)?;
        tcp.set_read_timeout(Some(GREETING))?;
        tcp.set_write_timeout(Some(GREETING))?;
        let tls = if address.is_secure {
            let name = ServerName::try_from(address.host.clone()).map_err(io::Error::other)?;
            let config = Arc::new(soulkit_web::trusting(trust)?);
            let connection = ClientConnection::new(config, name).map_err(io::Error::other)?;
            Some(Box::new(connection))
        } else {
            None
        };
        Ok(Self {
            tcp,
            tls,
            come: VecDeque::new(),
            is_over: false,
            waits: true,
        })
    }

    /// The connection stands: from now on reading does not wait.
    pub fn greeted(&mut self) -> io::Result<()> {
        self.waits = false;
        self.tcp.set_read_timeout(Some(SILENCE))?;
        self.tcp.set_write_timeout(Some(TAKING))
    }

    /// Takes in what has come over the network.
    pub fn take(&mut self, mut bytes: &[u8]) -> io::Result<()> {
        let Some(tls) = &mut self.tls else {
            self.come.extend(bytes);
            return Ok(());
        };
        // What comes after the end counts no more, and TLS does not take it.
        while !bytes.is_empty() && !self.is_over {
            tls.read_tls(&mut bytes)?;
            let state = tls.process_new_packets().map_err(io::Error::other)?;
            let mut plain = vec![0; state.plaintext_bytes_to_read()];
            tls.reader().read_exact(&mut plain)?;
            self.come.extend(plain);
            self.is_over = state.peer_has_closed();
        }
        self.push()
    }

    /// Whether nothing more comes, besides what was taken in already.
    pub const fn is_over(&self) -> bool {
        self.is_over
    }

    /// Sends what is encrypted and waits.
    fn push(&mut self) -> io::Result<()> {
        if let Some(tls) = &mut self.tls {
            while tls.wants_write() {
                tls.write_tls(&mut self.tcp)?;
            }
        }
        Ok(())
    }
}

impl Read for Stream {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        while self.come.is_empty() {
            if !self.waits {
                return Err(ErrorKind::WouldBlock.into());
            }
            if self.is_over {
                return Ok(0);
            }
            self.push()?;
            let mut piece = [0; 4096];
            let length = self
                .tcp
                .read(&mut piece)
                .map_err(|error| match error.kind() {
                    // The handshake would take the first as "ask again".
                    ErrorKind::WouldBlock | ErrorKind::TimedOut => ErrorKind::TimedOut.into(),
                    _ => error,
                })?;
            if length == 0 {
                return Ok(0);
            }
            self.take(&piece[..length])?;
        }
        self.come.read(buffer)
    }
}

impl Write for Stream {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let Some(tls) = &mut self.tls else {
            return whole(self.tcp.write(bytes));
        };
        // Takes as much as it has room for; the rest follows with the next call.
        let length = tls.writer().write(bytes)?;
        whole(self.push())?;
        Ok(length)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Half a message was sent when the time was over, so nothing can follow it.
fn whole<T>(written: io::Result<T>) -> io::Result<T> {
    written.map_err(|error| match error.kind() {
        ErrorKind::WouldBlock => ErrorKind::TimedOut.into(),
        _ => error,
    })
}
