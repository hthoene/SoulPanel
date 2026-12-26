//! Against a WebSocket server by other people, on this machine.

use std::net::TcpListener;
use std::sync::mpsc::{Receiver, channel};
use std::time::Duration;

use rustls::{ServerConfig, ServerConnection, StreamOwned};
use soulkit::testing::folder;
use tungstenite::protocol::CloseFrame;

use super::*;

type Server = WebSocket<TcpStream>;

/// A service that does this with the first connection.
fn service(serve: impl FnOnce(Server) + Send + 'static) -> (Link, Receiver<Heard>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = Address::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    thread::spawn(move || {
        let (tcp, _) = listener.accept().unwrap();
        serve(tungstenite::accept(tcp).unwrap());
    });
    let (says, heard) = channel();
    let link = Link::begin(address, None, None, move |news| says.send(news).unwrap()).unwrap();
    (link, heard)
}

fn next(heard: &Receiver<Heard>) -> Heard {
    heard.recv_timeout(Duration::from_secs(20)).unwrap()
}

#[test]
fn messages_go_both_ways_until_the_service_says_why_it_ends() {
    let (link, heard) = service(|mut server| {
        // Together with the answer to the greeting, and a ping between.
        server.send(Message::binary(vec![1])).unwrap();
        server.send(Message::Ping(vec![7].into())).unwrap();
        server.send(Message::binary(vec![2; 200_000])).unwrap();
        let mut got = Vec::new();
        while got.len() < 2 {
            got.push(server.read().unwrap());
        }
        assert!(got.contains(&Message::Pong(vec![7].into())));
        assert!(got.contains(&Message::binary(vec![3; 200_000])));
        let code = 4009.into();
        let reason = "".into();
        server.close(Some(CloseFrame { code, reason })).unwrap();
        while server.read().is_ok() {}
    });
    assert_eq!(next(&heard), Heard::Open);
    assert_eq!(next(&heard), Heard::Message(vec![1]));
    assert_eq!(next(&heard), Heard::Message(vec![2; 200_000]));
    link.send(vec![3; 200_000]).unwrap();
    assert_eq!(next(&heard), Heard::Closed(Closed::Code(4009)));
    assert!(link.send(vec![1]).is_err());
}

#[test]
fn no_more_is_read_than_somebody_takes() {
    const COUNT: usize = 100_000;
    let (link, heard) = service(|mut server| {
        for _ in 0..COUNT {
            if server.send(Message::binary(vec![6; 5])).is_err() {
                return;
            }
        }
        while server.read().is_ok() {}
    });
    assert_eq!(next(&heard), Heard::Open);
    let quiet = Duration::from_millis(500);
    let waiting = std::iter::from_fn(|| heard.recv_timeout(quiet).ok()).count();
    assert!(waiting < COUNT / 4, "{waiting}");
    for _ in 0..waiting {
        link.took(5);
    }
    for _ in waiting..COUNT {
        assert_eq!(next(&heard), Heard::Message(vec![6; 5]));
        link.took(5);
    }
    // It ends also while it waits for that.
    let (link, heard) =
        service(|mut server| while server.send(Message::binary(vec![6; 5])).is_ok() {});
    assert_eq!(next(&heard), Heard::Open);
    while heard.recv_timeout(quiet).is_ok() {}
    drop(link);
}

#[test]
fn it_ends_from_outside_while_it_waits() {
    let (link, heard) = service(|mut server| while server.read().is_ok() {});
    assert_eq!(next(&heard), Heard::Open);
    link.stop()();
    assert!(matches!(next(&heard), Heard::Closed(Closed::Lost(_))));

    // Somebody takes the connection and says nothing.
    let silent = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = Address::parse(&format!("http://{}", silent.local_addr().unwrap())).unwrap();
    let link = Link::begin(address, None, None, |_| {}).unwrap();
    let _taken = silent.accept().unwrap();
    drop(link);
}

/// What becomes of a connection that is answered like this, and what was asked.
fn answered(answer: &'static str, token: &str) -> (Heard, String) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let asked = thread::spawn(move || {
        let (mut tcp, _) = listener.accept().unwrap();
        // It has to be read, or closing cuts the answer off.
        let mut asked = [0; 1024];
        let length = io::Read::read(&mut tcp, &mut asked).unwrap();
        let answer = format!("HTTP/1.1 {answer}\r\ncontent-length: 0\r\n\r\n");
        io::Write::write_all(&mut tcp, answer.as_bytes()).unwrap();
        String::from_utf8_lossy(&asked[..length]).into_owned()
    });
    let (says, heard) = channel();
    let address = Address::parse(&address).unwrap();
    let hear = move |news| says.send(news).unwrap();
    let _link = Link::begin(address, None, Some(token.to_owned()), hear).unwrap();
    (next(&heard), asked.join().unwrap())
}

#[test]
fn whoever_is_no_service_is_told_apart() {
    for answer in [
        "429 Too Many Requests",
        // A proxy with a password of its own, which is not ours to give.
        "401 Unauthorized\r\nwww-authenticate: Basic realm=x",
    ] {
        let (heard, _) = answered(answer, "mine");
        let Heard::Closed(Closed::Lost(why)) = heard else {
            panic!()
        };
        assert!(why.contains(&answer[..3]), "{why}");
    }
}

#[test]
fn a_service_that_wants_another_token_is_understood() {
    let (heard, asked) = answered("401 Unauthorized\r\nwww-authenticate: Bearer", "mine");
    assert_eq!(heard, Heard::Closed(Closed::Token));
    assert!(asked.contains("Bearer mine"), "{asked}");
}

#[test]
fn the_end_of_the_encryption_is_the_end_although_the_connection_stays_open() {
    let own = rcgen::generate_simple_self_signed(["localhost".to_owned()]).unwrap();
    let trust = folder("link").join("own.pem");
    std::fs::write(&trust, own.cert.pem()).unwrap();
    let key = own.signing_key.serialize_der().try_into().unwrap();
    #[allow(deprecated, reason = "as for the plugin, see soulkit-web")]
    let provider = rustls::crypto::ring::default_provider();
    let config = ServerConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![own.cert.der().clone()], key)
        .unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    // A proxy whose service was killed.
    let proxy = thread::spawn(move || {
        let (tcp, _) = listener.accept().unwrap();
        let connection = ServerConnection::new(Arc::new(config)).unwrap();
        let mut socket = tungstenite::accept(StreamOwned::new(connection, tcp)).unwrap();
        socket.send(Message::binary(vec![1])).unwrap();
        let stream = socket.get_mut();
        stream.conn.send_close_notify();
        io::Write::flush(stream).unwrap();
        socket
    });
    let (says, heard) = channel();
    let address = Address::parse(&format!("https://localhost:{port}")).unwrap();
    let _link = Link::begin(address, Some(trust), None, move |news| {
        says.send(news).unwrap();
    })
    .unwrap();
    assert_eq!(next(&heard), Heard::Open);
    assert_eq!(next(&heard), Heard::Message(vec![1]));
    let _open = proxy.join().unwrap();
    assert!(matches!(next(&heard), Heard::Closed(Closed::Lost(_))));
}
