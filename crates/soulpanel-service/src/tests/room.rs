//! What goes through a room, and how it ends.

use super::*;

#[tokio::test(start_paused = true)]
async fn messages_go_both_ways_and_to_nobody_else() {
    let service = service(|_| ());
    let mut server = host(&service, HOST, token(1)).await.unwrap();
    let mut other = host(&service, HOST, token(2)).await.unwrap();
    let (mut first, said) = join(&service, HOME, token(1).room()).await.unwrap();
    assert_eq!(said, here());
    let (mut second, _) = join(&service, HOME, token(1).room()).await.unwrap();
    assert_eq!(server.hear().await, Ok(ToHost::Came(1).write()));
    assert_eq!(server.hear().await, Ok(ToHost::Came(2).write()));

    for length in [1_u32, 125, 126, 65_535, 65_536, 262_144] {
        let sealed: Vec<u8> = (0..length).map(|n| n.to_le_bytes()[0]).collect();
        first.say(FromBrowser::Pass(&sealed).write()).await;
        assert_eq!(server.hear().await, Ok(ToHost::Pass(1, &sealed).write()));
        server.say(FromHost::Pass(2, &sealed).write()).await;
        assert_eq!(second.hear().await, Ok(ToBrowser::Pass(&sealed).write()));
    }
    // To a browser that is not there, it is lost without harm.
    server.say(FromHost::Pass(9, b"x").write()).await;
    assert!(first.is_quiet().await && other.is_quiet().await);

    first.0.close(None).await.unwrap();
    assert_eq!(server.hear().await, Ok(ToHost::Left(1).write()));
    server.say(FromHost::Dismiss(2).write()).await;
    assert_eq!(second.ended().await, Close::Dismissed as u16);
    let (mut third, _) = join(&service, HOME, token(1).room()).await.unwrap();
    assert_eq!(server.hear().await, Ok(ToHost::Came(3).write()));
    server.say(FromHost::End.write()).await;
    assert_eq!(third.ended().await, Close::Over as u16);
    assert_eq!(server.ended().await, Close::Over as u16);
    assert!(other.is_quiet().await);
    drop((server, other, first, second, third));
    wait(60).await;
    assert_eq!((service.connections(), service.budget.in_use()), (0, 0));
}

#[tokio::test(start_paused = true)]
async fn a_game_server_comes_back_and_finds_its_browsers() {
    let service = service(|_| ());
    tick(&service);
    let mut server = host(&service, HOST, token(1)).await.unwrap();
    let (mut browser, _) = join(&service, HOME, token(1).room()).await.unwrap();
    server.0.close(None).await.unwrap();
    assert_eq!(browser.hear().await, Ok(ToBrowser::Away.write()));
    // Nobody is there to get it.
    browser.say(FromBrowser::Pass(b"lost").write()).await;
    wait(50).await;
    let mut server = host(&service, HOST, token(1)).await.unwrap();
    assert_eq!(server.hear().await, Ok(ToHost::Came(1).write()));
    assert_eq!(browser.hear().await, Ok(here()));

    // It comes over a new connection before the old one is known to be gone.
    let mut newer = host(&service, "203.0.113.5", token(1)).await.unwrap();
    assert_eq!(server.ended().await, Close::Replaced as u16);
    drop(server);
    assert_eq!(newer.hear().await, Ok(ToHost::Came(1).write()));
    assert_eq!(browser.hear().await, Ok(here()));
    newer.say(FromHost::Pass(1, b"new").write()).await;
    assert_eq!(browser.hear().await, Ok(ToBrowser::Pass(b"new").write()));

    drop(newer);
    assert_eq!(browser.hear().await, Ok(ToBrowser::Away.write()));
    wait(58).await;
    assert!(!service.rooms().is_empty());
    assert_eq!(browser.ended().await, Close::NoRoom as u16);
    assert!(service.rooms().is_empty());
}

#[tokio::test(start_paused = true)]
async fn rooms_do_not_live_for_ever() {
    let service = service(|_| ());
    tick(&service);
    let mut server = host(&service, HOST, token(1)).await.unwrap();
    let start = tokio::time::Instant::now();
    assert_eq!(server.ended().await, Close::Empty as u16);
    assert_eq!(start.elapsed().as_secs() / 60, 15);

    let mut server = host(&service, HOST, token(1)).await.unwrap();
    let (mut browser, _) = join(&service, HOME, token(1).room()).await.unwrap();
    let start = tokio::time::Instant::now();
    let (server, browser) = tokio::join!(server.ended(), browser.ended());
    assert_eq!((server, browser), (Close::Over as u16, Close::Over as u16));
    assert_eq!(start.elapsed().as_secs() / 3600, 24);
}

#[tokio::test(start_paused = true)]
async fn both_sides_are_told_that_the_service_stops() {
    let service = service(|_| ());
    let mut server = host(&service, HOST, token(1)).await.unwrap();
    let (mut browser, _) = join(&service, HOME, token(1).room()).await.unwrap();
    let mut silent = connect(&service, HOST, &[]).await.unwrap();
    let _idle = pipe(&service, HOME);
    let settings = Settings {
        listen: "127.0.0.1:0".parse().unwrap(),
        ..Settings::default()
    };
    let listener = crate::listen(&settings).unwrap();
    let start = tokio::time::Instant::now();
    let restart = Close::Restart as u16;
    let (server, browser, silent, ()) = tokio::join!(
        server.ended(),
        browser.ended(),
        silent.ended(),
        service.run(listener, async {})
    );
    assert_eq!([server, browser, silent], [restart; 3]);
    assert!(
        start.elapsed() < Duration::from_secs(5),
        "{:?}",
        start.elapsed()
    );
    assert_eq!(service.connections(), 0);
}

#[tokio::test(start_paused = true)]
async fn the_operator_ends_rooms_blocks_addresses_and_switches_versions_off() {
    let service = service(|_| ());
    let mut servers = Vec::new();
    let mut browsers = Vec::new();
    for number in 1..=3 {
        let from = format!("192.0.2.{number}");
        servers.push(host(&service, &from, token(number)).await.unwrap());
        let room = token(number).room();
        browsers.push(join(&service, HOME, room).await.unwrap().0);
    }
    let list = service.rooms().list(crate::service::now());
    let first = list.iter().find(|line| line.contains("192.0.2.1")).unwrap();
    let name = first.split(' ').nth(1).unwrap().to_owned();
    let obey = |text: &str| service.rooms().obey(Orders::parse(text).unwrap());
    let over = Close::Over as u16;

    obey(&format!("end {name}"));
    assert_eq!(
        (servers[0].ended().await, browsers[0].ended().await),
        (over, over)
    );
    assert_eq!(host(&service, HOST, token(1)).await.err(), Some(over));
    assert_eq!(
        join(&service, HOME, token(1).room()).await.err(),
        Some(over)
    );

    obey("block 192.0.2.2");
    assert_eq!(
        (servers[1].ended().await, browsers[1].ended().await),
        (over, over)
    );
    assert!(host(&service, "192.0.2.2", token(2)).await.is_err());
    assert!(service.rooms().len() == 1 && browsers[2].is_quiet().await);

    obey("version-off 1");
    let off = Close::VersionOff as u16;
    assert_eq!(
        (servers[2].ended().await, browsers[2].ended().await),
        (off, off)
    );
    assert_eq!(host(&service, HOST, token(4)).await.err(), Some(off));
    assert_eq!(join(&service, HOME, token(4).room()).await.err(), Some(off));

    obey("");
    assert!(host(&service, HOST, token(1)).await.is_ok());
}

/// Both directions of "old meets new": what a later version may add is passed over, and what it says
/// has to be understood is refused.
#[tokio::test(start_paused = true)]
async fn later_versions_are_understood_as_far_as_they_allow() {
    let service = service(|s| s.room_browsers = 20);
    let harmless = [200, 0, 2, 7, 7];
    let needed = [100, 0, 0];
    let open = FromHost::Open(
        token(1),
        About {
            can: vec!["later-1".into()],
            message: 1 << 20,
            browsers: 12,
        },
    );
    let mut server = connect(&service, HOST, &[]).await.unwrap();
    server.say([open.write(), harmless.to_vec()].concat()).await;
    // The service takes 20 and says so; the smaller number counts.
    let about = About {
        browsers: 20,
        ..About::default()
    };
    assert_eq!(server.hear().await, Ok(ToHost::Here(about.clone()).write()));
    let room = token(1).room();
    let mut browsers = Vec::new();
    for _ in 0..12 {
        let (browser, said) = join(&service, HOME, room).await.unwrap();
        assert_eq!(said, ToBrowser::Here(about.clone()).write());
        browsers.push(browser);
        server.hear().await.unwrap();
    }
    assert_eq!(
        join(&service, HOME, room).await.err(),
        Some(Close::Full as u16)
    );

    server.say(vec![130, 1, 2, 3]).await;
    browsers[0].say(vec![255]).await;
    assert!(server.is_quiet().await && browsers[0].is_quiet().await);
    server
        .say([FromHost::Dismiss(2).write(), harmless.to_vec()].concat())
        .await;
    assert_eq!(browsers[1].ended().await, Close::Dismissed as u16);
    let protocol = Close::Protocol as u16;
    browsers[0].say(vec![100]).await;
    assert_eq!(browsers[0].ended().await, protocol);
    server
        .say([FromHost::End.write(), needed.to_vec()].concat())
        .await;
    assert_eq!(server.ended().await, protocol);
    let mut other = connect(&service, HOST, &[]).await.unwrap();
    other.say([open.write(), needed.to_vec()].concat()).await;
    assert_eq!(other.ended().await, protocol);
    let mut version_2 = connect(&service, HOST, &[]).await.unwrap();
    version_2.say([&[2, 2][..], &[1; 32]].concat()).await;
    assert_eq!(version_2.ended().await, protocol);
}
