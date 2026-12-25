//! The whole service without a network: connections are pipes in memory, and the time is made up, so
//! that waiting costs nothing and nothing depends on the machine.

mod files;
mod limits;
mod room;

use std::net::IpAddr;
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use hyper::header::HeaderValue;
use soulpanel_wire::relay::{About, Close, FromBrowser, FromHost, ToBrowser, ToHost};
use soulpanel_wire::{Room, Token};
use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream, duplex};
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::{Error, Message};
use tokio_tungstenite::{WebSocketStream, client_async};

use crate::orders::Orders;
use crate::site::Site;
use crate::{Service, Settings};

const HOST: &str = "192.0.2.1";
const HOME: &str = "198.51.100.1";
const PAGE: &str = "https://panel.example.org";
/// What the pipe of a connection holds, as the system would.
const PIPE: usize = 64 * 1024;

fn ip(text: &str) -> IpAddr {
    text.parse().unwrap()
}

fn token(number: u8) -> Token {
    Token([number; 32])
}

fn service(change: impl FnOnce(&mut Settings)) -> Arc<Service> {
    let mut settings = Settings::default();
    change(&mut settings);
    let mut site = Site::default();
    let script = "say('hello');".repeat(100);
    site.add("1/index.html", "<!doctype html>".into()).unwrap();
    site.add("1/main-ABC.js", script.into()).unwrap();
    Service::new(settings, site, Orders::default())
}

fn pipe(service: &Arc<Service>, from: &str) -> DuplexStream {
    let (near, far) = duplex(PIPE);
    tokio::spawn(Arc::clone(service).serve(far, ip(from)));
    near
}

/// A connection by a WebSocket client that is not ours.
struct Socket(WebSocketStream<DuplexStream>);

/// The status of a refused connection, or 0.
fn status(error: &Error) -> u16 {
    match error {
        Error::Http(answer) => answer.status().as_u16(),
        _ => 0,
    }
}

async fn connect(
    service: &Arc<Service>,
    from: &str,
    headers: &[(&'static str, &str)],
) -> Result<Socket, u16> {
    let mut request = "ws://panel.example.org/ws".into_client_request().unwrap();
    for (name, value) in headers {
        let value = HeaderValue::from_str(value).unwrap();
        request.headers_mut().insert(*name, value);
    }
    match client_async(request, pipe(service, from)).await {
        Ok((socket, _)) => Ok(Socket(socket)),
        Err(error) => Err(status(&error)),
    }
}

impl Socket {
    async fn say(&mut self, bytes: Vec<u8>) {
        self.0.send(Message::binary(bytes)).await.unwrap();
    }

    /// The next message, or the code with which the connection has ended; 0 without one.
    async fn hear(&mut self) -> Result<Vec<u8>, u16> {
        loop {
            match self.0.next().await {
                Some(Ok(Message::Binary(bytes))) => return Ok(bytes.to_vec()),
                Some(Ok(Message::Close(frame))) => return Err(frame.map_or(0, |f| f.code.into())),
                Some(Ok(_)) => {}
                Some(Err(_)) | None => return Err(0),
            }
        }
    }

    async fn ended(&mut self) -> u16 {
        loop {
            if let Err(code) = self.hear().await {
                return code;
            }
        }
    }

    async fn is_quiet(&mut self) -> bool {
        timeout(Duration::from_millis(100), self.hear())
            .await
            .is_err()
    }
}

/// A game server that has opened a room.
async fn host(service: &Arc<Service>, from: &str, token: Token) -> Result<Socket, u16> {
    let mut socket = connect(service, from, &[]).await?;
    socket
        .say(FromHost::Open(token, About::default()).write())
        .await;
    let here = socket.hear().await?;
    assert!(matches!(ToHost::read(&here), Ok(Some(ToHost::Here(_)))));
    Ok(socket)
}

/// A browser that has said which room it wants, and the first answer.
async fn join(service: &Arc<Service>, from: &str, room: Room) -> Result<(Socket, Vec<u8>), u16> {
    let mut socket = connect(service, from, &[("origin", PAGE)]).await?;
    socket
        .say(FromBrowser::Join(room, About::default()).write())
        .await;
    let first = socket.hear().await?;
    Ok((socket, first))
}

fn here() -> Vec<u8> {
    ToBrowser::Here(About::default()).write()
}

async fn wait(seconds: u64) {
    tokio::time::sleep(Duration::from_secs(seconds)).await;
}

/// The service goes on as in the program, with everything that is due every second.
fn tick(service: &Arc<Service>) {
    let service = Arc::clone(service);
    tokio::spawn(async move {
        loop {
            wait(1).await;
            service.rooms().sweep(crate::service::now());
        }
    });
}
