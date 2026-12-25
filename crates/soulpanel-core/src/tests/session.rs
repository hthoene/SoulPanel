use std::sync::Arc;
use std::time::{Duration, Instant};

use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;
use soulpanel_wire::door::{At, Typed};
use soulpanel_wire::frame::Kind;
use soulpanel_wire::testing::{Browser, details};
use soulpanel_wire::{Channel, Link};

use super::shop::Way;
use super::{Scene, at, owner};
use crate::{Do, Over, Scope, Session};

/// The words of the service, as it writes them.
fn came(at: At) -> Vec<u8> {
    [&[6][..], &at.to_be_bytes()].concat()
}

fn left(at: At) -> Vec<u8> {
    [&[7][..], &at.to_be_bytes()].concat()
}

fn pass(at: At, sealed: &[u8]) -> Vec<u8> {
    [&[3][..], &at.to_be_bytes(), sealed].concat()
}

struct Game {
    scene: Scene,
    session: Session,
    now: Instant,
}

/// What a browser has been sent.
fn sealed(all: &[Do], to: At) -> Vec<Vec<u8>> {
    let head = pass(to, &[]);
    let one = |one: &Do| match one {
        Do::Send(bytes) => bytes.strip_prefix(&head[..]).map(<[u8]>::to_vec),
        _ => None,
    };
    all.iter().filter_map(one).collect()
}

fn read(channel: &mut Channel, all: &[Do], to: At) -> Vec<Data> {
    let messages = sealed(all, to)
        .into_iter()
        .filter_map(|bytes| channel.open(bytes).unwrap());
    messages
        .map(|message| Data::decode(&message.body).unwrap())
        .collect()
}

impl Game {
    fn new(name: &str) -> Self {
        let scene = Scene::new(name, &[("shop", Way::Fine)]);
        let now = Instant::now();
        let shared = Arc::clone(&scene.shared);
        let session = Session::new(shared, 1, owner(), Scope::default(), Box::new(|_| {}), now);
        Self {
            scene,
            session: session.unwrap(),
            now,
        }
    }

    /// A browser follows the link; what it is told.
    fn join(&mut self, browser: &Browser, at: At) -> (Channel, Vec<Data>) {
        let link = Link::parse(&self.session.link()).unwrap();
        let begun = browser.begin(&link).unwrap();
        self.session.heard(&came(at), self.now).unwrap();
        let answer = self
            .session
            .heard(&pass(at, &begun.hello), self.now)
            .unwrap();
        let answer = &sealed(&answer, at)[0];
        let (mut channel, greeting) = browser.greet(begun, answer, &details()).unwrap();
        let all = self.session.heard(&pass(at, &greeting), self.now).unwrap();
        let told = read(&mut channel, &all, at);
        (channel, told)
    }

    fn ask(&mut self, channel: &mut Channel, from: At, question: &Data) -> Vec<Do> {
        let mut all = Vec::new();
        for sealed in channel
            .seal(Kind::Question, 5, &question.encode().unwrap())
            .unwrap()
        {
            all.extend(self.session.heard(&pass(from, &sealed), self.now).unwrap());
        }
        all
    }

    fn enter(&mut self, browser: &Browser, number: At) -> Channel {
        let (mut channel, told) = self.join(browser, number);
        let Data::Text(code) = at(&told[0], "code").clone() else {
            panic!("{told:?}")
        };
        let (typed, all) = self.session.typed(&code, self.now);
        assert!(matches!(typed, Typed::In { .. }));
        assert_eq!(
            at(&read(&mut channel, &all, number)[0], "news"),
            &Data::from("open")
        );
        channel
    }

    fn after(&mut self, seconds: u64) -> Vec<Do> {
        self.now += Duration::from_secs(seconds);
        self.session.tick(self.now)
    }
}

fn over(all: &[Do]) -> Option<Over> {
    all.iter().find_map(|one| {
        if let Do::End(over) = one {
            Some(*over)
        } else {
            None
        }
    })
}

#[test]
fn a_browser_comes_in_by_its_code_and_only_that_one() {
    let mut game = Game::new("enter");
    let (mia, tom) = (Browser::new().unwrap(), Browser::new().unwrap());
    let (_, told) = game.join(&tom, 1);
    // Before the code nothing is said but the code.
    assert_eq!((told.len(), at(&told[0], "news")), (1, &"code".into()));
    let mut channel = game.enter(&mia, 2);
    let all = game.ask(&mut channel, 2, &data!({ "ask": "start" }));
    let [Do::Answer(ticket, question)] = &all[..] else {
        panic!("{all:?}")
    };
    let answer = game.session.desk().answer(question);
    let all = game.session.answered(*ticket, &answer, game.now);
    let answer = read(&mut channel, &all, 2);
    assert_eq!(at(&answer[0], "server"), &Data::from("Town"));
    // Whoever finds the link later learns nothing.
    let (_, told) = game.join(&tom, 3);
    assert_eq!(at(&told[0], "reason"), &Data::from("used"));
    // The same browser needs no code, and an answer for its old connection is dropped.
    game.session.heard(&left(2), game.now).unwrap();
    let ticket = *ticket;
    game.now += Duration::from_secs(60);
    let (_, told) = game.join(&mia, 4);
    assert_eq!(at(&told[0], "news"), &Data::from("open"));
    let late = game.session.answered(ticket, &Data::Null, game.now);
    assert_eq!(late.len(), 0);
    let told = format!("{:?}", game.scene.town.told.lock().unwrap());
    assert!(
        told.contains("open.in") && told.contains("open.back"),
        "{told}"
    );
}

#[test]
fn three_wrong_codes_end_everything() {
    let mut game = Game::new("codes");
    let (mut channel, _) = game.join(&Browser::new().unwrap(), 1);
    for left in [2, 1] {
        assert_eq!(game.session.typed("x", game.now).0, Typed::Wrong { left });
    }
    let (_, all) = game.session.typed("x", game.now);
    assert_eq!(over(&all), Some(Over::WrongCodes));
    assert_eq!(
        at(&read(&mut channel, &all, 1)[0], "reason"),
        &Data::from("refused")
    );
}

#[test]
fn a_session_ends_by_itself() {
    let mut game = Game::new("ends");
    assert_eq!(over(&game.after(599)), None);
    assert_eq!(over(&game.after(1)), Some(Over::Expired));

    let mut game = Game::new("ends");
    let mut channel = game.enter(&Browser::new().unwrap(), 1);
    assert_eq!(over(&game.after(29 * 60)), None);
    game.ask(&mut channel, 1, &data!({ "ask": "start" }));
    assert_eq!(over(&game.after(29 * 60)), None);
    let all = game.after(60);
    assert_eq!(over(&all), Some(Over::Idle));
    assert_eq!(
        at(&read(&mut channel, &all, 1)[0], "reason"),
        &Data::from("idle")
    );

    let mut game = Game::new("ends");
    let mut channel = game.enter(&Browser::new().unwrap(), 1);
    game.session.person_is_here(false, game.now);
    game.after(20 * 60);
    game.ask(&mut channel, 1, &data!({ "ask": "start" }));
    assert_eq!(over(&game.after(10 * 60)), Some(Over::Left));

    let mut game = Game::new("ends");
    let mut channel = game.enter(&Browser::new().unwrap(), 1);
    assert_eq!(
        over(&game.ask(&mut channel, 1, &data!({ "ask": "end" }))),
        Some(Over::Browser)
    );
    // Every right has ended with it.
    let page = game
        .session
        .desk()
        .answer(&data!({ "ask": "page", "plugin": "shop", "page": "prices" }));
    assert_eq!(at(&page, "refused"), &Data::from("over"));

    let mut game = Game::new("ends");
    let mut channel = game.enter(&Browser::new().unwrap(), 1);
    let all = game.session.end(Over::Stopping);
    let told = read(&mut channel, &all, 1);
    assert_eq!(at(&told[0], "reason"), &Data::from("stopping"));

    let mut game = Game::new("ends");
    game.enter(&Browser::new().unwrap(), 1);
    let mut denied = game.scene.town.denied.lock().unwrap();
    denied.insert("soulpanel.use".into());
    drop(denied);
    assert_eq!(
        over(&game.session.rights_changed(game.now)),
        Some(Over::Rights)
    );

    let mut game = Game::new("ends");
    game.enter(&Browser::new().unwrap(), 1);
    *game.scene.town.is_operator.lock().unwrap() = false;
    assert_eq!(
        over(&game.session.rights_changed(game.now)),
        Some(Over::Rights)
    );
}

#[test]
fn a_silent_browser_and_too_many_questions_are_turned_away() {
    let mut game = Game::new("silent");
    game.session.heard(&came(1), game.now).unwrap();
    assert_eq!(game.session.next(), game.now + Duration::from_secs(10));
    assert_eq!(
        game.after(10),
        [Do::Send([&[8][..], &1_u32.to_be_bytes()].concat())]
    );
    assert!(game.session.heard(b"?", game.now).is_none());

    let mut channel = game.enter(&Browser::new().unwrap(), 2);
    let find = data!({ "ask": "find", "text": "x" });
    let all: Vec<_> = (0..40)
        .flat_map(|_| game.ask(&mut channel, 2, &find))
        .collect();
    let answers = read(&mut channel, &all, 2);
    assert_eq!(
        (answers.len(), at(&answers[0], "refused")),
        (8, &"busy".into())
    );
}
