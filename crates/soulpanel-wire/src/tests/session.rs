//! Whole sessions: one game server, several browsers, and a service between them that does what it
//! wants.

use crate::door::{At, Typed};
use crate::exchange::BrowserKey;
use crate::frame::Kind;
use crate::limits::{MAX_BODY, MAX_BROWSERS, MAX_SEALED, Most};
use crate::news::{Details, End, News, read};
use crate::testing::{Browser, details};
use crate::{Channel, Host, Invitation, Link, Message, Refused, Step};
use ring::rand::SystemRandom;

fn host() -> Host {
    Host::new(
        Invitation::new(&SystemRandom::new()).unwrap(),
        None,
        "0.1.0",
        &[],
    )
}

fn stranger(_: &BrowserKey) -> bool {
    false
}

/// What the steps send to a browser.
fn sent(steps: &[Step], to: At) -> Vec<Vec<u8>> {
    let mut sent = Vec::new();
    for step in steps {
        if let Step::Send(at, bytes) = step
            && *at == to
        {
            sent.push(bytes.clone());
        }
    }
    sent
}

fn news(channel: &mut Channel, steps: &[Step], to: At) -> News {
    let [sealed] = &sent(steps, to)[..] else {
        panic!("one message: {steps:?}")
    };
    let message = channel.open(sealed.clone()).unwrap().unwrap();
    assert_eq!(message.kind, Kind::News);
    read(&message.body).unwrap()
}

/// A browser comes and greets.
fn come(host: &mut Host, at: At, browser: &Browser, link: &Link) -> (Channel, News, Vec<Step>) {
    assert_eq!(host.came(at), []);
    let begun = browser.begin(link).unwrap();
    let answer = sent(&host.receive(at, begun.hello.clone(), stranger), at).concat();
    let (mut channel, greeting) = browser.greet(begun, &answer, &details()).unwrap();
    let steps = host.receive(at, greeting, stranger);
    let news = news(&mut channel, &steps, at);
    (channel, news, steps)
}

fn waits(host: &mut Host, at: At, browser: &Browser) -> (Channel, String) {
    let link = host.invitation().link();
    match come(host, at, browser, &link) {
        (channel, News::Code { code }, _) => (channel, code),
        (_, other, _) => panic!("{other:?}"),
    }
}

/// A session that is open for a new browser with the number 1.
fn opened() -> (Host, Browser, Channel) {
    let (mut host, browser) = (host(), Browser::new().unwrap());
    let (mut channel, code) = waits(&mut host, 1, &browser);
    let (typed, steps) = host.typed(&code);
    assert!(matches!(typed, Typed::In { at: Some(1), .. }), "{typed:?}");
    assert!(matches!(news(&mut channel, &steps, 1), News::Open { .. }));
    (host, browser, channel)
}

fn ask(channel: &mut Channel, number: u32) -> Vec<u8> {
    channel
        .seal(Kind::Question, number, b"a question")
        .unwrap()
        .concat()
}

fn dismissed(at: At, why: Refused) -> Vec<Step> {
    vec![Step::Dismiss(at, Some(why))]
}

#[test]
fn only_the_browser_whose_code_is_typed_gets_in() {
    let mut host = host();
    let (mine, other) = (Browser::new().unwrap(), Browser::new().unwrap());
    let (mut first, code) = waits(&mut host, 1, &mine);
    let (mut second, _) = waits(&mut host, 2, &other);
    let (typed, steps) = host.typed(&code);
    assert!(matches!(typed, Typed::In { at: Some(1), .. }));
    assert_eq!(
        news(&mut second, &steps, 2),
        News::End { reason: End::Used }
    );
    assert!(steps.contains(&Step::Dismiss(2, None)));
    assert!(matches!(news(&mut first, &steps, 1), News::Open { .. }));
    assert_eq!(
        host.receive(1, ask(&mut first, 5), stranger),
        [Step::Asked(5, b"a question".to_vec())]
    );
    // The link is worth nothing from now on, neither to the one sent away nor to a new one.
    let link = host.invitation().link();
    for (at, browser) in [(3, other), (4, Browser::new().unwrap())] {
        let (_, news, steps) = come(&mut host, at, &browser, &link);
        assert_eq!(news, News::End { reason: End::Used });
        assert!(steps.contains(&Step::Dismiss(at, None)));
    }
}

#[test]
fn three_wrong_codes_end_the_session_without_a_word_about_it() {
    let mut host = host();
    let (mut channel, code) = waits(&mut host, 1, &Browser::new().unwrap());
    let wrong = if code == "000000" { "000001" } else { "000000" };
    for left in [2, 1] {
        assert_eq!(host.typed(wrong), (Typed::Wrong { left }, vec![]));
    }
    let (typed, steps) = host.typed(wrong);
    assert_eq!(typed, Typed::Wrong { left: 0 });
    assert_eq!(
        news(&mut channel, &steps, 1),
        News::End {
            reason: End::Refused
        }
    );
    assert_eq!(host.typed(&code).0, Typed::Nobody);
    let link = host.invitation().link();
    let (_, news, _) = come(&mut host, 2, &Browser::new().unwrap(), &link);
    assert_eq!(
        news,
        News::End {
            reason: End::Refused
        }
    );
}

#[test]
fn a_waiting_browser_learns_nothing_and_may_not_ask() {
    let mut host = host();
    let (mut channel, code) = waits(&mut host, 1, &Browser::new().unwrap());
    assert_eq!(host.answer(1, b"secret"), Err(Refused::Closed));
    assert_eq!(host.tell(b"secret"), Err(Refused::Closed));
    assert_eq!(
        host.receive(1, ask(&mut channel, 1), stranger),
        dismissed(1, Refused::Order)
    );
    // Its code stays its own: it can come back, but it is not in by having asked.
    assert!(matches!(host.typed(&code).0, Typed::In { at: None, .. }));
}

#[test]
fn who_does_not_know_the_whole_link_gets_no_code() {
    let mut host = host();
    let link = host.invitation().link();
    let browser = Browser::new().unwrap();

    // The service knows the room and, after one exchange, the server's key, but not the secret.
    let guessed = Link {
        secret: [0; 16],
        ..link.clone()
    };
    host.came(1);
    let begun = browser.begin(&guessed).unwrap();
    let answer = sent(&host.receive(1, begun.hello.clone(), stranger), 1).concat();
    let (_, greeting) = browser.greet(begun, &answer, &details()).unwrap();
    assert_eq!(
        host.receive(1, greeting, stranger),
        dismissed(1, Refused::Seal)
    );

    // A game server with another key is not the one the link names, even with everything else.
    let begun = browser
        .begin(&Link {
            server: [0; 16],
            ..link.clone()
        })
        .unwrap();
    host.came(2);
    let answer = sent(&host.receive(2, begun.hello.clone(), stranger), 2).concat();
    assert_eq!(
        browser.greet(begun, &answer, &details()).unwrap_err(),
        Refused::Key
    );

    // An answer recorded earlier does not fit a new connection.
    let begun = browser.begin(&link).unwrap();
    assert_eq!(
        browser.greet(begun, &answer, &details()).unwrap_err(),
        Refused::Proof
    );
}

#[test]
fn a_recorded_connection_cannot_be_played_again() {
    let (mut host, browser) = (host(), Browser::new().unwrap());
    let begun = browser.begin(&host.invitation().link()).unwrap();
    let hello = begun.hello.clone();
    host.came(1);
    let answer = sent(&host.receive(1, hello.clone(), stranger), 1).concat();
    let (_, greeting) = browser.greet(begun, &answer, &details()).unwrap();
    host.receive(1, greeting.clone(), stranger);
    host.came(2);
    assert_eq!(sent(&host.receive(2, hello, stranger), 2).len(), 1);
    assert_eq!(
        host.receive(2, greeting, stranger),
        dismissed(2, Refused::Seal)
    );
}

#[test]
fn every_changed_byte_ends_the_connection() {
    let (host, browser) = (host(), Browser::new().unwrap());
    let link = host.invitation().link();
    let mut host = host;
    let begun = browser.begin(&link).unwrap();
    for at in 0..begun.hello.len() {
        let mut hello = begun.hello.clone();
        hello[at] ^= 0x40;
        host.came(1);
        let steps = host.receive(1, hello, stranger);
        assert!(
            matches!(steps[..], [Step::Dismiss(1, Some(_))]),
            "byte {at}: {steps:?}"
        );
    }
    host.came(1);
    let answer = sent(&host.receive(1, begun.hello.clone(), stranger), 1).concat();
    for at in 0..answer.len() {
        let begun = browser.begin(&link).unwrap();
        let mut answer = answer.clone();
        answer[at] ^= 0x40;
        assert!(
            browser.greet(begun, &answer, &details()).is_err(),
            "byte {at}"
        );
    }
    let (_, _, mut channel) = opened();
    let sealed = ask(&mut channel, 1);
    for at in 0..sealed.len() {
        let (mut host, _, mut channel) = opened();
        let mut sealed = ask(&mut channel, 1);
        sealed[at] ^= 0x40;
        assert_eq!(
            host.receive(1, sealed, stranger),
            dismissed(1, Refused::Seal),
            "byte {at}"
        );
        // Nothing more is taken from it, not even what is right.
        assert_eq!(host.receive(1, ask(&mut channel, 2), stranger), []);
    }
}

#[test]
fn repeated_swapped_and_missing_messages_end_the_connection() {
    let played: [&[usize]; 3] = [&[0, 0], &[1], &[0, 2]];
    for order in played {
        let (mut host, _, mut channel) = opened();
        let sealed: Vec<_> = (0..3).map(|number| ask(&mut channel, number)).collect();
        let (last, good) = order.split_last().unwrap();
        for &message in good {
            assert!(matches!(
                host.receive(1, sealed[message].clone(), stranger)[..],
                [Step::Asked(..)]
            ));
        }
        assert_eq!(
            host.receive(1, sealed[*last].clone(), stranger),
            dismissed(1, Refused::Seal),
            "{order:?}"
        );
    }
}

#[test]
fn the_same_browser_comes_back_without_a_code_also_after_a_restart() {
    let (mut host, browser, _) = opened();
    let link = host.invitation().link();
    host.left(1);
    assert_eq!(host.answer(1, b"late"), Err(Refused::Closed));
    let (mut channel, news_, _) = come(&mut host, 2, &browser, &link);
    assert!(matches!(news_, News::Open { .. }));

    // Another tab takes over, and the older one is told.
    let (_, news_, steps) = come(&mut host, 3, &browser, &link);
    assert!(matches!(news_, News::Open { .. }));
    assert_eq!(
        news(&mut channel, &steps, 2),
        News::End {
            reason: End::Elsewhere
        }
    );

    let kept = Invitation::read(&host.invitation().write(), &SystemRandom::new()).unwrap();
    let mut host = Host::new(kept, host.inside(), "0.1.0", &[]);
    assert_eq!(host.invitation().link(), link);
    let (_, news, _) = come(&mut host, 1, &Browser::new().unwrap(), &link);
    assert_eq!(news, News::End { reason: End::Used });
    let (_, news, _) = come(&mut host, 2, &browser, &link);
    assert!(matches!(news, News::Open { .. }));
}

#[test]
fn a_remembered_browser_needs_no_code_and_sends_the_others_away() {
    let (mut host, browser) = (host(), Browser::new().unwrap());
    let (mut waiting, _) = waits(&mut host, 1, &Browser::new().unwrap());
    let begun = browser.begin(&host.invitation().link()).unwrap();
    host.came(2);
    let answer = sent(&host.receive(2, begun.hello.clone(), stranger), 2).concat();
    let (mut channel, greeting) = browser.greet(begun, &answer, &details()).unwrap();
    let steps = host.receive(2, greeting, |_| true);
    assert!(matches!(news(&mut channel, &steps, 2), News::Open { .. }));
    assert_eq!(
        news(&mut waiting, &steps, 1),
        News::End { reason: End::Used }
    );
}

#[test]
fn connections_and_greetings_are_bounded() {
    let mut host = host();
    let most = At::try_from(MAX_BROWSERS).unwrap();
    for at in 0..most {
        assert_eq!(host.came(at), []);
        assert!(host.is_silent(at));
    }
    assert_eq!(host.came(most), [Step::Dismiss(most, None)]);
    assert_eq!(host.dismiss(0), [Step::Dismiss(0, None)]);
    assert_eq!(host.came(most), []);

    let long = Details {
        browser: "x".repeat(65),
        ..details()
    };
    let browser = Browser::new().unwrap();
    let begun = browser.begin(&host.invitation().link()).unwrap();
    let answer = sent(&host.receive(1, begun.hello.clone(), stranger), 1).concat();
    let (_, greeting) = browser.greet(begun, &answer, &long).unwrap();
    assert_eq!(
        host.receive(1, greeting, stranger),
        dismissed(1, Refused::Body)
    );
}

#[test]
fn large_bodies_travel_in_pieces_and_too_large_ones_not_at_all() {
    let (mut host, _, mut channel) = opened();
    // Bytes that cannot be packed, so that several pieces are needed.
    let mut seed = 7_u32;
    let mut body = Vec::with_capacity(MAX_BODY + 1);
    body.resize_with(MAX_BODY, || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        seed.to_be_bytes()[0]
    });
    let question = channel.seal(Kind::Question, 3, &body).unwrap();
    assert_eq!(question.len(), 5);
    assert!(question.iter().all(|piece| piece.len() <= MAX_SEALED));
    let steps: Vec<_> = question
        .into_iter()
        .flat_map(|piece| host.receive(1, piece, stranger))
        .collect();
    assert_eq!(steps, [Step::Asked(3, body.clone())]);

    let steps = host.answer(3, &body).unwrap();
    let mut opened: Vec<_> = sent(&steps, 1)
        .into_iter()
        .map(|piece| channel.open(piece).unwrap())
        .collect();
    let last = opened.pop().unwrap();
    assert!(opened.iter().all(Option::is_none));
    assert_eq!(
        last,
        Some(Message {
            kind: Kind::Answer,
            number: 3,
            body: body.clone()
        })
    );

    body.push(0);
    assert_eq!(host.answer(4, &body), Err(Refused::TooLarge));
    assert_eq!(
        channel.seal(Kind::Question, 4, &body),
        Err(Refused::TooLarge)
    );
    let huge = vec![0; MAX_SEALED + 1];
    assert_eq!(
        host.receive(1, huge, stranger),
        dismissed(1, Refused::TooLarge)
    );
}

#[test]
fn random_bytes_are_refused_without_a_panic() {
    let mut seed = 1_u64;
    let mut random = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let mut host = host();
    for round in 0..20_000 {
        let length = usize::try_from(random() % 300).unwrap();
        let mut bytes: Vec<u8> = (0..length).map(|_| random().to_be_bytes()[0]).collect();
        let _ = crate::frame::Frame::read(&bytes);
        let _ = crate::relay::FromHost::read(&bytes);
        let _ = crate::relay::ToHost::read(&bytes);
        assert!(read::<Details>(&bytes).is_err(), "round {round}");
        assert!(Link::parse(&String::from_utf8_lossy(&bytes)).is_err());
        if let Some(first) = bytes.first_mut() {
            *first = 1;
        }
        host.came(1);
        let could_be_one = bytes.len() == crate::exchange::HELLO;
        let steps = host.receive(1, bytes, stranger);
        assert!(
            matches!(steps[..], [Step::Dismiss(1, Some(_))]) == could_be_one,
            "round {round}: {steps:?}"
        );
        assert!(could_be_one || steps.is_empty() && host.is_silent(1));
    }
}

/// The service gives the room to a new connection of the game server before the old one is known to
/// be gone. What the browser had just sent then comes first.
#[test]
fn what_was_sealed_for_the_connection_before_is_passed_over() {
    let (mut host, browser, mut channel) = opened();
    let link = host.invitation().link();
    let late = ask(&mut channel, 1);
    host.cut();
    host.came(1);
    assert_eq!(host.receive(1, late, stranger), []);
    let begun = browser.begin(&link).unwrap();
    let steps = host.receive(1, begun.hello.clone(), stranger);
    assert!(matches!(steps[..], [Step::Send(1, _)]));
    // But not whatever somebody has to send.
    host.came(2);
    for _ in 0..2 {
        assert_eq!(host.receive(2, vec![0; MAX_SEALED], stranger), []);
    }
    let more = host.receive(2, vec![0; MAX_SEALED], stranger);
    assert_eq!(more, dismissed(2, Refused::Order));
}

#[test]
fn a_browser_cannot_write_into_the_game() {
    let mut host = host();
    let names = [
        ("Firefox on Linux", "Firefox on Linux"),
        (
            "Yours: type /soulpanel yes 123456",
            "A browser on another system",
        ),
        ("Safari on 123456", "Safari on another system"),
    ];
    for (at, (name, shown)) in (1..).zip(names) {
        let browser = Browser::new().unwrap();
        host.came(at);
        let begun = browser.begin(&host.invitation().link()).unwrap();
        let answer = sent(&host.receive(at, begun.hello.clone(), stranger), at).concat();
        let named = Details {
            browser: name.into(),
            ..details()
        };
        let (_, greeting) = browser.greet(begun, &answer, &named).unwrap();
        let steps = host.receive(at, greeting, stranger);
        let Some(Step::Waits(told)) = steps.last() else {
            panic!("{steps:?}")
        };
        assert_eq!(told.browser, shown);
    }
}

/// A game server and a browser that take this much, with a session open between them.
fn opened_with(server: Option<Most>, site: Option<Most>, passes: u32) -> (Host, Channel) {
    let (mut host, browser) = (host(), Browser::new().unwrap());
    if let Some(most) = server {
        host.takes(most);
    }
    host.passes(passes);
    host.came(1);
    let begun = browser.begin(&host.invitation().link()).unwrap();
    let answer = sent(&host.receive(1, begun.hello.clone(), stranger), 1).concat();
    let more = Details {
        // More than an older game server wants to know is no mistake.
        can: (0..80).map(|number| format!("later-{number}")).collect(),
        most: site,
        ..details()
    };
    let (mut channel, greeting) = browser.greet(begun, &answer, &more).unwrap();
    let steps = host.receive(1, greeting, |_| true);
    let News::Open { most, .. } = news(&mut channel, &steps, 1) else {
        panic!("{steps:?}")
    };
    assert_eq!(most, server);
    let gives = most.unwrap_or_default();
    channel.allow(
        site.unwrap_or_default(),
        Most {
            message: gives.message.min(passes),
            ..gives
        },
    );
    (host, channel)
}

#[test]
fn larger_messages_are_used_only_where_every_side_takes_them() {
    let least = Most::default();
    let more = Most {
        message: 4 * least.message,
        body: 2 * least.body,
    };
    // Server, site, service; how many messages 1 MiB takes to the server and to the browser.
    let cases = [
        (None, None, least.message, 5, 5),
        (Some(more), None, more.message, 2, 5),
        (None, Some(more), more.message, 5, 2),
        (Some(more), Some(more), more.message, 2, 2),
        (Some(more), Some(more), least.message, 5, 5),
    ];
    let mut seed = 9_u32;
    let body: Vec<u8> = std::iter::repeat_with(|| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        seed.to_be_bytes()[0]
    })
    .take(MAX_BODY)
    .collect();
    for (server, site, passes, up, down) in cases {
        let (mut host, mut channel) = opened_with(server, site, passes);
        let asked = channel.seal(Kind::Question, 1, &body).unwrap();
        assert_eq!(asked.len(), up);
        let steps: Vec<_> = asked
            .into_iter()
            .flat_map(|piece| host.receive(1, piece, stranger))
            .collect();
        assert_eq!(steps, [Step::Asked(1, body.clone())]);
        let told = sent(&host.answer(1, &body).unwrap(), 1);
        assert_eq!(told.len(), down);
        let last = told.into_iter().map(|p| channel.open(p).unwrap()).last();
        assert_eq!(last.unwrap().unwrap().body, body);
        let twice = [&body[..], &body].concat();
        assert_eq!(host.answer(2, &twice).is_ok(), site.is_some());
        assert_eq!(
            channel.seal(Kind::Question, 2, &twice).is_ok(),
            server.is_some()
        );
    }
}
