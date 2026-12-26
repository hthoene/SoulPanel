//! A game server for trying the service: one session over a real connection, that answers questions
//! with their own body. `site/tests/talk/service.ts` drives it.
//!
//! usage: `game <address>`, such as `ws://localhost:8080/ws`. TOKEN is shown to a
//! service that wants one. In, a line each: `type <code>`; `restart`
//! forgets everything but what a game server keeps, and connects anew; `new` begins another session.
//! Out: `link <text>`, `here`, `gone <code>`, `waits <browser>`, `opened <browser>`, `typed <what>`,
//! `refused <why>`.

use std::error::Error;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use ring::rand::SystemRandom;
use soulpanel_wire::relay::{About, FromHost, ToHost};
use soulpanel_wire::{Host, Invitation, Step};
use tokio::io::{AsyncBufReadExt, BufReader, Lines, Stdin, stdin};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest as _;
use tokio_tungstenite::{WebSocketStream, client_async};

type Fallible<T> = Result<T, Box<dyn Error>>;
type Socket = WebSocketStream<TcpStream>;

async fn say(socket: &mut Socket, message: FromHost<'_>) -> Fallible<()> {
    Ok(socket.send(Message::binary(message.write())).await?)
}

async fn carry_out(host: &mut Host, socket: &mut Socket, mut steps: Vec<Step>) -> Fallible<()> {
    while !steps.is_empty() {
        for step in std::mem::take(&mut steps) {
            match step {
                Step::Send(at, bytes) => say(socket, FromHost::Pass(at, &bytes)).await?,
                Step::Dismiss(at, why) => {
                    if let Some(why) = why {
                        println!("refused {why}");
                    }
                    say(socket, FromHost::Dismiss(at)).await?;
                }
                Step::Waits(details) => println!("waits {}", details.browser),
                Step::Opened(_, details) => println!("opened {}", details.browser),
                Step::Asked(number, body) => steps.extend(host.answer(number, &body)?),
            }
        }
    }
    Ok(())
}

fn new(random: &SystemRandom) -> Fallible<Host> {
    let host = Host::new(Invitation::new(random)?, None, "0.1.0", &["echo-1"]);
    println!("link {}", host.invitation().link());
    Ok(host)
}

/// One connection, until it ends. Gives whether to go on.
async fn talk(
    host: &mut Host,
    socket: &mut Socket,
    lines: &mut Lines<BufReader<Stdin>>,
    random: &SystemRandom,
) -> Fallible<bool> {
    let open = FromHost::Open(host.invitation().token().clone(), About::default());
    say(socket, open).await?;
    loop {
        tokio::select! {
            line = lines.next_line() => {
                let Some(line) = line? else { return Ok(false) };
                if let Some(code) = line.strip_prefix("type ") {
                    let (typed, steps) = host.typed(code);
                    println!("typed {typed:?}");
                    carry_out(host, socket, steps).await?;
                } else if line == "restart" {
                    let kept = Invitation::read(&host.invitation().write(), random)?;
                    *host = Host::new(kept, host.inside(), "0.1.0", &["echo-1"]);
                    return Ok(true);
                } else if line == "new" {
                    say(socket, FromHost::End).await?;
                    *host = new(random)?;
                    return Ok(true);
                }
            }
            message = socket.next() => match message {
                Some(Ok(Message::Binary(bytes))) => {
                    let steps = match ToHost::read(&bytes)? {
                        Some(ToHost::Here(about)) => {
                            host.passes(about.message);
                            println!("here");
                            Vec::new()
                        }
                        Some(ToHost::Came(at)) => host.came(at),
                        Some(ToHost::Left(at)) => { host.left(at); Vec::new() }
                        Some(ToHost::Pass(at, sealed)) => host.receive(at, sealed.to_vec(), |_| false),
                        None => Vec::new(),
                    };
                    carry_out(host, socket, steps).await?;
                }
                Some(Ok(Message::Close(frame))) => {
                    println!("gone {}", frame.map_or(0, |frame| frame.code.into()));
                    return Ok(true);
                }
                Some(Ok(_)) => {}
                Some(Err(_)) | None => { println!("gone 0"); return Ok(true) }
            }
        }
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Fallible<()> {
    let address = std::env::args().nth(1).ok_or("usage: game <address>")?;
    let place = address
        .strip_prefix("ws://")
        .and_then(|a| a.split('/').next());
    let place = place.ok_or("the address begins with ws://")?;
    let random = SystemRandom::new();
    let mut host = new(&random)?;
    let mut lines = BufReader::new(stdin()).lines();
    loop {
        let mut request = address.as_str().into_client_request()?;
        if let Ok(token) = std::env::var("TOKEN") {
            let shown = format!("Bearer {token}").parse()?;
            request.headers_mut().insert("authorization", shown);
        }
        if let Ok(stream) = TcpStream::connect(place).await
            && let Ok((mut socket, _)) = client_async(request, stream).await
        {
            // An error ends this connection, as anything else does.
            match talk(&mut host, &mut socket, &mut lines, &random).await {
                Ok(true) => {}
                Ok(false) => return Ok(()),
                Err(error) => println!("gone {error}"),
            }
            host.cut();
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
}
