//! Against a WebSocket server by other people, on this machine.

use std::net::TcpListener;
use std::sync::mpsc::{Receiver, channel};
use std::time::Duration;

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
    let link = Link::begin(address, None, move |news| says.send(news).unwrap()).unwrap();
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
fn it_ends_from_outside_while_it_waits() {
    let (link, heard) = service(|mut server| while server.read().is_ok() {});
    assert_eq!(next(&heard), Heard::Open);
    link.stop()();
    assert!(matches!(next(&heard), Heard::Closed(Closed::Lost(_))));

    // Somebody takes the connection and says nothing.
    let silent = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = Address::parse(&format!("http://{}", silent.local_addr().unwrap())).unwrap();
    let link = Link::begin(address, None, |_| {}).unwrap();
    let _taken = silent.accept().unwrap();
    drop(link);
}

#[test]
fn whoever_is_no_service_is_told_apart() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    thread::spawn(move || {
        let (mut tcp, _) = listener.accept().unwrap();
        // It has to be read, or closing cuts the answer off.
        let _ = io::Read::read(&mut tcp, &mut [0; 1024]).unwrap();
        let answer = b"HTTP/1.1 429 Too Many Requests\r\ncontent-length: 0\r\n\r\n";
        io::Write::write_all(&mut tcp, answer).unwrap();
    });
    let (says, heard) = channel();
    let address = Address::parse(&address).unwrap();
    let _link = Link::begin(address, None, move |news| says.send(news).unwrap()).unwrap();
    let Heard::Closed(Closed::Lost(why)) = next(&heard) else {
        panic!()
    };
    assert!(why.contains("429"), "{why}");
}
