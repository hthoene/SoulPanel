//! Every limit, reached.

use super::*;

const FULL: u16 = Close::Full as u16;
const TOO_MUCH: u16 = Close::TooMuch as u16;

#[tokio::test(start_paused = true)]
async fn rooms_are_limited_in_all_and_for_each_address() {
    let service = service(|s| {
        s.rooms = 5;
        s.address_rooms = 2;
    });
    let (a, same, b, c) = (
        "2001:db8:0:1::1",
        "2001:db8:0:1:9::2",
        "2001:db8:0:2::1",
        HOST,
    );
    let mut held = Vec::new();
    held.push(host(&service, a, token(1)).await.unwrap());
    held.push(host(&service, same, token(2)).await.unwrap());
    assert_eq!(host(&service, same, token(3)).await.err(), Some(FULL));
    // One it has already may be opened again.
    held.push(host(&service, same, token(1)).await.unwrap());
    held.push(host(&service, b, token(4)).await.unwrap());
    held.push(host(&service, b, token(5)).await.unwrap());
    held.push(host(&service, c, token(6)).await.unwrap());
    assert_eq!(host(&service, c, token(7)).await.err(), Some(FULL));
    held[1].say(FromHost::End.write()).await;
    held[1].ended().await;
    held.push(host(&service, a, token(7)).await.unwrap());
    // Going on from another address is no way around it.
    assert_eq!(host(&service, a, token(4)).await.err(), Some(FULL));
    held[4].say(FromHost::End.write()).await;
    assert_eq!(held[4].ended().await, Close::Over as u16);
}

#[tokio::test(start_paused = true)]
async fn whoever_is_sent_away_again_and_again_is_shut_out() {
    let service = service(|s| s.address_mistakes = 5);
    let mut server = host(&service, HOST, token(1)).await.unwrap();
    for at in 1..=5 {
        let (mut browser, _) = join(&service, HOME, token(1).room()).await.unwrap();
        server.say(FromHost::Dismiss(at).write()).await;
        assert_eq!(browser.ended().await, Close::Dismissed as u16);
    }
    assert_eq!(connect(&service, HOME, &[]).await.err(), Some(429));
}

#[tokio::test(start_paused = true)]
async fn new_rooms_in_an_hour_are_limited() {
    let service = service(|s| s.address_new_rooms = 3);
    for number in 1..=3 {
        let mut server = host(&service, HOST, token(number)).await.unwrap();
        server.say(FromHost::End.write()).await;
        server.ended().await;
    }
    assert_eq!(host(&service, HOST, token(4)).await.err(), Some(FULL));
    wait(20 * 60).await;
    assert!(host(&service, HOST, token(4)).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn a_room_takes_eight_browsers() {
    let service = service(|_| ());
    let _server = host(&service, HOST, token(1)).await.unwrap();
    let mut held = Vec::new();
    for _ in 0..8 {
        held.push(join(&service, HOME, token(1).room()).await.unwrap());
    }
    assert_eq!(
        join(&service, HOME, token(1).room()).await.err(),
        Some(FULL)
    );
    held.pop();
    wait(1).await;
    assert!(join(&service, HOME, token(1).room()).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn connections_are_limited_in_all_and_for_each_address() {
    let service = service(|s| {
        s.connections = 10;
        s.address_connections = 4;
    });
    let mut held = Vec::new();
    for from in [HOST, HOME] {
        for _ in 0..4 {
            held.push(connect(&service, from, &[]).await.unwrap());
        }
        assert_eq!(connect(&service, from, &[]).await.err(), Some(0));
    }
    held.push(connect(&service, "203.0.113.1", &[]).await.unwrap());
    held.push(connect(&service, "203.0.113.2", &[]).await.unwrap());
    assert_eq!(connect(&service, "203.0.113.3", &[]).await.err(), Some(0));
    held.clear();
    wait(5).await;
    assert_eq!(service.connections(), 0);
}

#[tokio::test(start_paused = true)]
async fn wrong_tokens_unknown_rooms_and_silence_shut_an_address_out() {
    let service = service(|s| s.address_mistakes = 5);
    let no_room = Close::NoRoom as u16;
    assert_eq!(
        join(&service, HOME, Room([9; 16])).await.err(),
        Some(no_room)
    );
    // Half a token, a page that opens a room, a program that joins one.
    let mut half = connect(&service, HOME, &[]).await.unwrap();
    half.say(vec![2, 1, 7, 7]).await;
    let mut page = connect(&service, HOME, &[("origin", PAGE)]).await.unwrap();
    page.say(FromHost::Open(token(1), About::default()).write())
        .await;
    let mut program = connect(&service, HOME, &[]).await.unwrap();
    program
        .say(FromBrowser::Join(token(1).room(), About::default()).write())
        .await;
    for wrong in [&mut half, &mut page, &mut program] {
        assert_eq!(wrong.ended().await, Close::Protocol as u16);
    }
    let start = tokio::time::Instant::now();
    let mut silent = connect(&service, HOME, &[]).await.unwrap();
    assert_eq!(silent.ended().await, Close::Silent as u16);
    assert_eq!(start.elapsed().as_secs(), 10);

    assert_eq!(connect(&service, HOME, &[]).await.err(), Some(429));
    assert!(host(&service, HOST, token(1)).await.is_ok());
    wait(15 * 60).await;
    assert!(connect(&service, HOME, &[]).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn pages_from_elsewhere_may_not_connect() {
    let service = service(|s| s.origins = vec!["https://mirror.example".into()]);
    for (origin, status) in [
        (PAGE, None),
        ("https://mirror.example", None),
        ("https://evil.example", Some(403)),
        ("null", Some(403)),
    ] {
        let refused = connect(&service, HOME, &[("origin", origin)]).await.err();
        assert_eq!(refused, status, "{origin}");
    }
}

#[tokio::test(start_paused = true)]
async fn behind_a_trusted_proxy_the_visitor_counts_and_nobody_can_pretend() {
    let service = service(|s| {
        s.trusted_proxies = vec!["127.0.0.1".parse().unwrap()];
        s.address_connections = 1;
    });
    let through = async |peer: &str, named: &str| {
        connect(&service, peer, &[("x-forwarded-for", named)]).await
    };
    let first = through("127.0.0.1", "192.0.2.1").await.unwrap();
    let second = through("127.0.0.1", "192.0.2.2").await.unwrap();
    // What stands before the last address was written by the visitor.
    assert_eq!(
        through("127.0.0.1", "6.6.6.6, 192.0.2.1").await.err(),
        Some(429)
    );
    let third = through("203.0.113.1", "192.0.2.3").await.unwrap();
    assert!(through("203.0.113.1", "192.0.2.4").await.is_err());
    drop((first, second, third));
    wait(5).await;
    assert_eq!(service.connections(), 0);
    let orders = Orders::parse("block 192.0.2.1").unwrap();
    service.rooms().obey(orders);
    assert_eq!(through("127.0.0.1", "192.0.2.1").await.err(), Some(403));
    assert!(through("127.0.0.1", "192.0.2.2").await.is_ok());
}

/// A proxy keeps its connections and uses each for one visitor after the other.
#[tokio::test(start_paused = true)]
async fn behind_a_proxy_files_count_for_their_visitor() {
    let service = service(|s| {
        s.trusted_proxies = vec!["127.0.0.1".parse().unwrap()];
        s.address_connections = 1;
    });
    let ask = async |stream: &mut DuplexStream, visitor: &str| {
        let request =
            format!("GET /healthz HTTP/1.1\r\nhost: a\r\nx-forwarded-for: {visitor}\r\n\r\n");
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut answer = vec![0; 4096];
        let length = stream.read(&mut answer).await.unwrap();
        String::from_utf8_lossy(&answer[9..12.min(length)]).into_owned()
    };
    let mut first = pipe(&service, "127.0.0.1");
    let mut second = pipe(&service, "127.0.0.1");
    assert_eq!(ask(&mut first, "192.0.2.1").await, "200");
    assert_eq!(ask(&mut first, "192.0.2.1").await, "200");
    assert_eq!(ask(&mut second, "192.0.2.1").await, "429");
    assert_eq!(ask(&mut first, "192.0.2.2").await, "200");
    assert_eq!(ask(&mut second, "192.0.2.1").await, "200");
    drop((first, second));
    wait(1).await;
    assert_eq!(service.connections(), 0);
}

/// A client that reads answers its pings by itself; one that does not is silent.
#[tokio::test(start_paused = true)]
async fn who_gives_no_sign_of_life_is_let_go() {
    let service = service(|_| ());
    let mut server = host(&service, HOST, token(1)).await.unwrap();
    let (mut silent, _) = join(&service, HOME, token(1).room()).await.unwrap();
    server.hear().await.unwrap();
    let start = tokio::time::Instant::now();
    assert_eq!(server.hear().await, Ok(ToHost::Left(1).write()));
    assert_eq!(start.elapsed().as_secs(), 90);
    assert_eq!(silent.ended().await, Close::Silent as u16);
    assert!(
        timeout(Duration::from_secs(600), server.hear())
            .await
            .is_err()
    );
}

#[tokio::test(start_paused = true)]
async fn a_slow_reader_is_cut_off_and_nobody_else() {
    let service = service(|s| s.waiting_kb = 512);
    let mut server = host(&service, HOST, token(1)).await.unwrap();
    let (mut slow, _) = join(&service, HOME, token(1).room()).await.unwrap();
    let (mut good, _) = join(&service, HOME, token(1).room()).await.unwrap();
    server.hear().await.unwrap();
    server.hear().await.unwrap();
    let start = tokio::time::Instant::now();
    let sealed = vec![7; 200_000];
    let sending = async {
        for _ in 0..8 {
            server.say(FromHost::Pass(1, &sealed).write()).await;
        }
        server.say(FromHost::Pass(2, b"still here").write()).await;
        server.hear().await
    };
    let watching = async {
        let mut most = 0;
        for _ in 0..600 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            most = most.max(service.budget.in_use());
        }
        most
    };
    let (gone, heard, most) = tokio::join!(sending, good.hear(), watching);
    assert_eq!(gone, Ok(ToHost::Left(1).write()));
    assert_eq!(heard, Ok(ToBrowser::Pass(b"still here").write()));
    assert!(start.elapsed() < Duration::from_secs(61));
    // What waits for the browser, and one more message that waits to be let in.
    assert!((300_000..800_000).contains(&most), "{most}");
    assert_eq!(slow.ended().await, 0);
    assert_eq!(service.budget.in_use(), 0);
}

/// Many addresses, each with rooms full of browsers that read nothing: the memory for messages stays
/// within its bound, no address gets more than a quarter, and afterwards everything is given back.
#[tokio::test(start_paused = true)]
async fn the_memory_for_all_is_bounded() {
    let service = service(|s| {
        s.waiting_mb = 8;
        s.waiting_kb = 512;
    });
    let mut tasks = Vec::new();
    for number in 1..=12 {
        let service = Arc::clone(&service);
        tasks.push(tokio::spawn(async move {
            // Four rooms for each of three addresses.
            let from = format!("192.0.2.{}", number % 3);
            let mut server = host(&service, &from, token(number)).await.unwrap();
            let mut slow = Vec::new();
            for _ in 0..4 {
                slow.push(join(&service, HOME, token(number).room()).await.unwrap());
            }
            let sealed = vec![7; 250_000];
            for at in [1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4] {
                let sent = FromHost::Pass(at, &sealed).write();
                if server.0.send(Message::binary(sent)).await.is_err() {
                    break;
                }
            }
        }));
    }
    let mut most = 0;
    while tasks.iter().any(|task| !task.is_finished()) {
        tokio::time::sleep(Duration::from_millis(50)).await;
        most = most.max(service.budget.in_use());
    }
    assert!((5 << 20..=8 << 20).contains(&most), "{most}");
    wait(120).await;
    assert_eq!((service.budget.in_use(), service.connections()), (0, 0));
}

#[tokio::test(start_paused = true)]
async fn a_room_has_an_amount_and_a_speed() {
    let service = service(|s| {
        s.room_mb = 10;
        s.room_burst_mb = 2;
        s.room_kb_per_second = 256;
    });
    let mut server = host(&service, HOST, token(1)).await.unwrap();
    let (mut browser, _) = join(&service, HOME, token(1).room()).await.unwrap();
    let start = tokio::time::Instant::now();
    let sealed = vec![7; 256 << 10];
    let sending = async {
        for _ in 0..50 {
            if server
                .0
                .send(Message::binary(FromHost::Pass(1, &sealed).write()))
                .await
                .is_err()
            {
                break;
            }
        }
        server.ended().await
    };
    let taking = async {
        let mut got = 0;
        loop {
            match browser.hear().await {
                Ok(bytes) => got += bytes.len(),
                Err(code) => return (got, code),
            }
        }
    };
    let (_, (got, code)) = tokio::join!(sending, taking);
    assert_eq!((got >> 18, code), (39, TOO_MUCH));
    // 2 MB at once, then one of these messages in a second.
    let seconds = start.elapsed().as_secs();
    assert!((30..=33).contains(&seconds), "{seconds}");
}

#[tokio::test(start_paused = true)]
async fn all_rooms_together_have_a_speed() {
    let service = service(|s| {
        s.mb_per_second = 1;
        s.room_kb_per_second = 1_000_000;
    });
    let start = tokio::time::Instant::now();
    let mut rooms = Vec::new();
    for number in 1..=2 {
        let from = format!("192.0.2.{number}");
        let mut server = host(&service, &from, token(number)).await.unwrap();
        let (mut browser, _) = join(&service, HOME, token(number).room()).await.unwrap();
        rooms.push(tokio::spawn(async move {
            let sent = FromHost::Pass(1, &vec![7; 256 << 10]).write();
            for _ in 0..24 {
                server.say(sent.clone()).await;
                browser.hear().await.unwrap();
            }
        }));
    }
    // Somebody who only works on a page notices nothing.
    let mut server = host(&service, HOST, token(3)).await.unwrap();
    let (mut browser, _) = join(&service, HOME, token(3).room()).await.unwrap();
    server.hear().await.unwrap();
    for _ in 0..100 {
        tokio::time::sleep(Duration::from_millis(20)).await;
        let asked = tokio::time::Instant::now();
        for _ in 0..2 {
            browser.say(FromBrowser::Pass(&[1; 300]).write()).await;
            server.hear().await.unwrap();
        }
        assert!(asked.elapsed().as_millis() < 5, "{:?}", asked.elapsed());
    }
    for room in rooms {
        room.await.unwrap();
    }
    // 12 MB, of which 2 at once.
    let seconds = start.elapsed().as_secs();
    assert!((9..=11).contains(&seconds), "{seconds}");
}

/// The amounts are so large that they are only told, not sent.
#[tokio::test(start_paused = true)]
async fn an_address_and_all_together_have_an_amount_for_a_day() {
    let service = service(|s| {
        s.day_gb = 1;
        s.address_day_mb = 600;
        s.room_mb = 600;
    });
    let mut servers = Vec::new();
    for (number, most) in [(1, 599), (2, 423)] {
        let from = format!("192.0.2.{number}");
        // A new room as soon as the one before has used up its amount.
        let mut passed = 0;
        for room in 10 * number.. {
            let Ok(server) = host(&service, &from, token(room)).await else {
                break;
            };
            servers.push(server);
            let pass = || {
                let mut rooms = service.rooms();
                rooms.from_browser(&token(room).room(), 1 << 20, crate::service::now())
            };
            passed += std::iter::repeat_with(pass)
                .take_while(Result::is_ok)
                .count();
        }
        assert_eq!(passed, most);
    }
    assert_eq!(servers[0].ended().await, TOO_MUCH);
    // The day is over for everybody, also for who has not used anything.
    assert_eq!(
        host(&service, "192.0.2.3", token(3)).await.err(),
        Some(FULL)
    );
    wait(24 * 60 * 60).await;
    assert!(host(&service, HOST, token(3)).await.is_ok());
}

/// A connection after its handshake, for frames no proper client sends.
async fn raw(service: &Arc<Service>, from: &str) -> DuplexStream {
    let mut stream = pipe(service, from);
    let request = "GET /ws HTTP/1.1\r\nhost: panel.example.org\r\nconnection: keep-alive, Upgrade\r\n\
        upgrade: websocket\r\nsec-websocket-version: 13\r\nsec-websocket-key: AAAAAAAAAAAAAAAAAAAAAA==\r\n\r\n";
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") {
        head.push(stream.read_u8().await.unwrap());
    }
    assert!(head.starts_with(b"HTTP/1.1 101"));
    stream
}

/// The code the service closes with. Everything before is passed over.
async fn code(stream: &mut DuplexStream) -> u16 {
    let mut all = Vec::new();
    let _ = timeout(Duration::from_secs(300), stream.read_to_end(&mut all)).await;
    match all[..] {
        [.., 0x88, 2, high, low] => u16::from_be_bytes([high, low]),
        _ => 0,
    }
}

/// A frame as a client sends it, masked with zeros.
fn frame(first: u8, bytes: &[u8]) -> Vec<u8> {
    let length = u8::try_from(bytes.len()).unwrap();
    [&[first, 0x80 | length, 0, 0, 0, 0], bytes].concat()
}

#[tokio::test(start_paused = true)]
async fn frames_come_in_pieces_and_wrong_ones_end_the_connection() {
    let service = service(|_| ());
    let open = FromHost::Open(token(1), About::default()).write();
    let mut pieces = raw(&service, HOST).await;
    for bytes in [
        frame(2, &open[..5]),
        frame(0x89, b"hi"),
        frame(0, &[]),
        frame(0x80, &open[5..]),
    ] {
        pieces.write_all(&bytes).await.unwrap();
    }
    let mut answer = [0; 7];
    pieces.read_exact(&mut answer).await.unwrap();
    // The answer to the ping, then that the room is open.
    assert_eq!(answer, [0x8a, 2, b'h', b'i', 0x82, 1, 4]);

    let protocol = Close::Protocol as u16;
    let unmasked = [&[0x82, 34][..], &open].concat();
    let announced = [&[0x82, 0xff][..], &u64::MAX.to_be_bytes(), &[0; 4]].concat();
    for wrong in [
        unmasked,
        frame(0x81, b"text"),
        frame(0x80, b"goes on with nothing"),
        frame(0xc2, &open),
        frame(0x83, &open),
        frame(0x8b, b""),
        frame(0x09, b"a ping in pieces"),
        [frame(2, b"a"), frame(0x82, b"b")].concat(),
        announced.clone(),
    ] {
        let mut stream = raw(&service, HOST).await;
        stream.write_all(&wrong).await.unwrap();
        assert_eq!(code(&mut stream).await, protocol, "{wrong:?}");
    }

    // Inside a room a length alone takes no memory.
    let mut stream = raw(&service, HOST).await;
    stream.write_all(&frame(0x82, &open)).await.unwrap();
    let most = u32::try_from(soulpanel_wire::limits::MAX_SEALED + 5).unwrap();
    let large = [
        &[0x82, 0xff, 0, 0, 0, 0][..],
        &most.to_be_bytes(),
        &[0; 4],
        &[7; 100],
    ]
    .concat();
    stream.write_all(&large).await.unwrap();
    wait(1).await;
    assert!(service.budget.in_use() <= 8192);
    // And it has to come to an end in time.
    let start = tokio::time::Instant::now();
    assert_eq!(code(&mut stream).await, TOO_MUCH);
    assert!((29..=31).contains(&start.elapsed().as_secs()));

    let mut stream = raw(&service, HOST).await;
    stream.write_all(&frame(0x82, &open)).await.unwrap();
    stream.write_all(&announced).await.unwrap();
    assert_eq!(code(&mut stream).await, TOO_MUCH);
    let mut stream = raw(&service, HOST).await;
    stream.write_all(&frame(0x82, &open)).await.unwrap();
    stream
        .write_all(&frame(0x89, b"").repeat(2000))
        .await
        .unwrap();
    assert_eq!(code(&mut stream).await, TOO_MUCH);
}

#[tokio::test(start_paused = true)]
async fn random_bytes_end_connections_and_nothing_else() {
    let service = service(|s| s.address_mistakes = 1_000_000);
    let mut server = host(&service, HOST, token(1)).await.unwrap();
    let mut seed = 5_u64;
    for round in 0..300 {
        let mut stream = raw(&service, HOME).await;
        let bytes: Vec<u8> = std::iter::repeat_with(|| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed.to_be_bytes()[0]
        })
        .take(round)
        .collect();
        // It may be ended before everything is written.
        let _ = stream.write_all(&bytes).await;
    }
    // Whoever listens answers pings, and hears nothing of all this.
    let heard = timeout(Duration::from_secs(200), server.hear()).await;
    assert!(heard.is_err(), "{heard:?}");
    assert_eq!(service.connections(), 1);
}

/// Ten addresses, three of them with a whole /48 of IPv6 behind them.
fn crowd() -> impl Iterator<Item = String> {
    let network = |net| (0..4).map(move |half| format!("2001:db8:{net}:{half}::1"));
    let single = (0..7).map(|last| format!("198.51.100.{last}"));
    single.chain((0..3).flat_map(network))
}

#[tokio::test(start_paused = true)]
async fn a_few_addresses_cannot_take_all_rooms() {
    let service = service(|s| {
        s.rooms = 500;
        s.connections = 1000;
    });
    let mut held = Vec::new();
    for from in crowd() {
        for _ in 0..50 {
            let mut token = token(1);
            token.0[..8].copy_from_slice(&held.len().to_be_bytes());
            let Ok(one) = host(&service, &from, token).await else {
                break;
            };
            held.push(one);
        }
    }
    assert!(held.len() > 200, "{} rooms", held.len());
    let left = 500 - held.len();
    assert!(left > 50, "only {left} rooms are left");
    assert!(host(&service, HOST, token(2)).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn a_few_addresses_cannot_take_all_connections() {
    let service = service(|s| s.connections = 1000);
    let mut held = Vec::new();
    for from in crowd() {
        for _ in 0..128 {
            let Ok(one) = connect(&service, &from, &[]).await else {
                break;
            };
            held.push(one);
        }
    }
    let left = 1000 - held.len();
    assert!(left > 100, "only {left} connections are left");
    assert!(host(&service, HOST, token(2)).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn a_few_addresses_cannot_take_the_amount_of_a_day() {
    let service = service(|_| ());
    let mut left = 50 << 10;
    let mut number = 0;
    for from in crowd() {
        // A new room as soon as the one before has used up its amount.
        loop {
            number += 1;
            let mut token = token(1);
            token.0[..8].copy_from_slice(&u64::to_be_bytes(number));
            let room = token.room();
            let Ok(_server) = host(&service, &from, token).await else {
                break;
            };
            let pass = || {
                let mut rooms = service.rooms();
                rooms.from_browser(&room, 1 << 20, crate::service::now())
            };
            let passed = std::iter::repeat_with(pass).take_while(Result::is_ok);
            left -= passed.count();
        }
    }
    assert!(left > 5 << 10, "only {left} MB are left");
    assert!(host(&service, HOST, token(2)).await.is_ok());
}
