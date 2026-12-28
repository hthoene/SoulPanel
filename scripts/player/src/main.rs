//! A player for tests: `player <port> <name> [language]`. Types each line of stdin as a command and prints
//! `ready` once they are in the game, and what the server says, as `chat <JSON>`. The end of stdin lets
//! the player leave.

use std::error::Error;
use std::io::{BufRead as _, ErrorKind};
use std::net::TcpStream;
use std::sync::mpsc::{TryRecvError, channel};
use std::time::Duration;

use soulshale_protocol::client::{ClientError, TestClient};
use soulshale_protocol::packets::common::ClientInfo;
use soulshale_protocol::packets::handshake::Intent;
use soulshale_protocol::packets::play::serverbound as to;
use soulshale_protocol::sets::ClientboundPlay as From;

/// So long a line may wait while the server sends nothing.
const PATIENCE: Duration = Duration::from_millis(5);

fn main() -> Result<(), Box<dyn Error>> {
    let mut arguments = std::env::args().skip(1);
    let (port, name, language) = (arguments.next(), arguments.next(), arguments.next());
    let (Some(port), Some(name)) = (port, name) else {
        return Err("usage: player <port> <name> [language]".into());
    };
    let port: u16 = port.parse()?;
    let stream = TcpStream::connect(("127.0.0.1", port))?;
    stream.set_nodelay(true)?;
    let mut client = TestClient::new(stream);
    client.handshake("localhost", port, Intent::Login)?;
    client.login(&name, None)?;
    client.configure()?;
    client.stream_mut().set_read_timeout(Some(PATIENCE))?;
    if let Some(language) = language {
        client.send(&to::ClientInformation(ClientInfo {
            language: language.as_str().into(),
            ..ClientInfo::default()
        }))?;
    }
    let (typed, lines) = channel();
    std::thread::spawn(move || {
        let lines = std::io::stdin().lock().lines();
        lines
            .map_while(Result::ok)
            .try_for_each(|line| typed.send(line))
    });
    let mut is_in = false;
    loop {
        match lines.try_recv() {
            Ok(command) => client.send(&to::ChatCommand {
                command: command.as_str().into(),
            })?,
            Err(TryRecvError::Empty) => {}
            Err(TryRecvError::Disconnected) => return Ok(()),
        }
        let packet = match client.recv_raw() {
            Ok(packet) => packet,
            Err(ClientError::Io(e))
                if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) =>
            {
                continue;
            }
            Err(e) => return Err(e.into()),
        };
        match From::decode(&packet) {
            Ok(From::ChunkBatchFinished(_)) => client.send(&to::ChunkBatchReceived {
                desired_chunks_per_tick: 64.0,
            })?,
            Ok(From::KeepAlive(alive)) => client.send(&to::KeepAlive { id: alive.id })?,
            Ok(From::PlayerPosition(new)) => {
                client.send(&to::AcceptTeleportation {
                    id: new.teleport_id,
                    x: new.change.position.x,
                    y: new.change.position.y,
                    z: new.change.position.z,
                    y_rot: 0.0,
                    x_rot: 0.0,
                })?;
                // Only now do plugins find the player in the game.
                if !std::mem::replace(&mut is_in, true) {
                    println!("ready");
                }
            }
            Ok(From::SystemChat(message)) => println!("chat {}", message.content.to_json_string()),
            Ok(From::Disconnect(why)) => return Err(format!("sent away: {why:?}").into()),
            _ => {}
        }
    }
}
