use std::sync::{Arc, Mutex};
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
        Self::with(name, Box::new(|_| {}))
    }

    /// Whose browser is told news this way.
    fn with(name: &str, way: crate::Way) -> Self {
        let scene = Scene::new(name, &[("shop", Way::Fine)]);
        let now = Instant::now();
        let shared = Arc::clone(&scene.shared);
        let session = Session::new(shared, 1, owner(), Scope::default(), way, now);
        let session = session.unwrap();
        session.desk().learn();
        Self {
            scene,
            session,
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
fn a_browser_that_comes_again_and_again_does_not_fill_the_chat() {
    let mut game = Game::new("chat");
    let browser = Browser::new().unwrap();
    for at in 1..100 {
        game.join(&browser, at);
        game.session.heard(&left(at), game.now).unwrap();
    }
    let lines = |game: &Game| game.scene.told().matches("open.waits").count();
    assert_eq!(lines(&game), 8);
    game.now += Duration::from_secs(60);
    game.join(&browser, 100);
    assert_eq!(lines(&game), 1);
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
fn whoever_could_not_come_back_has_no_session_any_more() {
    let mut game = Game::new("unwanted");
    game.enter(&Browser::new().unwrap(), 1);
    *game.scene.town.is_away.lock().unwrap() = true;
    game.session.person_is_here(false, game.now);
    assert_eq!(over(&game.after(5)), None);
    // Nobody asks anything in the browser, and the server does not tell.
    *game.scene.town.is_unwanted.lock().unwrap() = true;
    assert!(game.session.next() <= game.now + Duration::from_secs(5));
    assert_eq!(over(&game.after(5)), Some(Over::Rights));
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

#[test]
fn a_session_goes_on_after_a_restart_and_nothing_else_does() {
    let mut game = Game::new("restart");
    let shared = Arc::clone(&game.scene.shared);
    let mia = Browser::new().unwrap();
    // A link nobody has used is worth nothing afterwards.
    assert_eq!(over(&game.session.stops()), Some(Over::Stopping));
    assert_eq!(Session::kept(&shared).unwrap().len(), 0);

    let mut game = Game::new("restart");
    game.enter(&mia, 1);
    assert!(game.session.desk().learn());
    let link = game.session.link();
    let shared = Arc::clone(&game.scene.shared);
    assert_eq!(game.session.stops(), [Do::Rest]);
    let now = game.now;
    let start = |shared: &Arc<crate::Shared>| {
        let mut all = Session::kept(shared).unwrap();
        let kept = all.pop()?;
        Some(Session::with_kept(
            Arc::clone(shared),
            kept,
            Box::new(|_| {}),
            now,
        ))
    };
    let again = start(&shared).unwrap();
    assert_eq!(again.link(), link);
    // It is the same person, but so far nobody can say what they may do now.
    game.session = again;
    *game.scene.town.is_away.lock().unwrap() = true;
    let page = data!({ "ask": "page", "plugin": "shop", "page": "prices" });
    let desk = Arc::clone(game.session.desk());
    assert_eq!(at(&desk.answer(&page), "title"), &Data::from("Prices"));
    let answer = |id: &str| {
        let (send, take) = std::sync::mpsc::channel();
        let wanted = super::save(id, vec![super::set("shop", "price", 20, "1")]);
        desk.save(&wanted, Box::new(move |answer| send.send(answer).unwrap()));
        take.recv().unwrap()
    };
    assert_eq!(at(&answer("a"), "refused"), &Data::from("offline"));
    *game.scene.town.is_away.lock().unwrap() = false;
    game.session.person_is_here(true, game.now);
    assert_eq!(super::results(&answer("b")), ["saved"]);
    // The same browser needs no code, and no other gets in.
    let (_, told) = game.join(&mia, 1);
    assert_eq!(at(&told[0], "news"), &Data::from("open"));
    let (_, told) = game.join(&Browser::new().unwrap(), 2);
    assert_eq!(at(&told[0], "reason"), &Data::from("used"));

    // What is over does not come back, and neither does one that began with other roles.
    game.session.keep();
    game.session.end(Over::Game);
    assert!(start(&shared).is_none());
    let mut game = Game::new("restart");
    game.enter(&mia, 1);
    game.session.keep();
    let folder = &game.scene.folder;
    std::fs::write(folder.join("roles.toml"), "[roles.new]\nrights = ['see']").unwrap();
    game.scene.shared.read_roles().unwrap();
    assert!(Session::kept(&game.scene.shared).unwrap().is_empty());
}

/// A session for Lena, whom Mia has invited for so long.
fn invited(name: &str, seconds: u64) -> Game {
    let mut game = Game::new(name);
    let invited = crate::guests::Invited {
        name: "Lena".into(),
        role: "look".into(),
        by: Some(7),
        by_name: "Mia".into(),
        until: crate::now() + seconds,
    };
    let _ = game.scene.shared.guests.invite(invited, 9);
    let mut owner = owner();
    owner.guest = Some(crate::Guest {
        name: "Lena".into(),
        role: "look".into(),
    });
    let shared = Arc::clone(&game.scene.shared);
    let way = Box::new(|_| {});
    game.session = Session::new(shared, 1, owner, Scope::default(), way, game.now).unwrap();
    game.session.desk().learn();
    game
}

#[test]
fn an_invitation_waits_and_ends_by_itself() {
    const HOUR: u64 = 3600;
    // The link waits for a day, whether Mia is there or not, also over a restart.
    let mut game = invited("invited", 72 * HOUR);
    game.session.person_is_here(false, game.now);
    assert_eq!(over(&game.after(23 * HOUR)), None);
    assert_eq!(game.session.stops(), [Do::Rest]);
    let shared = Arc::clone(&game.scene.shared);
    let kept = Session::kept(&shared).unwrap().pop().unwrap();
    game.session = Session::with_kept(shared, kept, Box::new(|_| {}), game.now);
    let mut channel = game.enter(&Browser::new().unwrap(), 1);
    let all = game.ask(&mut channel, 1, &data!({ "ask": "start" }));
    let [Do::Answer(_, question)] = &all[..] else {
        panic!("{all:?}")
    };
    let start = game.session.desk().answer(question);
    assert_eq!(at(&start, "person"), &Data::from("Lena"));
    // Once she is in, she stays as long as others would.
    game.after(10 * 60);
    game.ask(&mut channel, 1, &data!({ "ask": "start" }));
    assert_eq!(over(&game.after(20 * 60)), Some(Over::Left));

    let mut game = invited("invited-late", 72 * HOUR);
    assert_eq!(over(&game.after(24 * HOUR)), Some(Over::Expired));
    let mut game = invited("invited-short", HOUR);
    let mut channel = game.enter(&Browser::new().unwrap(), 1);
    for _ in 0..2 {
        assert_eq!(over(&game.after(29 * 60)), None);
        game.ask(&mut channel, 1, &data!({ "ask": "start" }));
    }
    assert_eq!(over(&game.after(2 * 60)), Some(Over::Uninvited));

    // Whoever loses the right to invite takes the guest along.
    let mut game = invited("invited-lost", 72 * HOUR);
    game.enter(&Browser::new().unwrap(), 1);
    let denied = "soulpanel.invite".to_owned();
    game.scene.town.denied.lock().unwrap().insert(denied);
    assert_eq!(
        over(&game.session.rights_changed(game.now)),
        Some(Over::Rights)
    );
    let told = format!("{:?}", game.scene.town.told.lock().unwrap());
    assert!(
        told.contains("guest.in") && told.contains("guest.over"),
        "{told}"
    );

    // An invitation that was taken back does not come back with a restart.
    let mut game = invited("invited-gone", 72 * HOUR);
    assert_eq!(game.session.stops(), [Do::Rest]);
    game.scene.shared.guests.remove("Lena").unwrap();
    assert!(Session::kept(&game.scene.shared).unwrap().is_empty());
}

#[test]
fn another_language_counts_from_the_next_question_on() {
    let news = Arc::new(Mutex::new(Vec::new()));
    let heard = Arc::clone(&news);
    let way = Box::new(move |one| heard.lock().unwrap().push(one));
    let mut game = Game::with("language", way);
    let mut channel = game.enter(&Browser::new().unwrap(), 1);
    let mut asked = |game: &mut Game, language: Option<&str>| {
        if let Some(language) = language {
            let question = data!({ "ask": "language", "language": language });
            assert_eq!(game.ask(&mut channel, 1, &question), []);
        }
        let page = data!({ "ask": "page", "plugin": "shop", "page": "prices" });
        let hash = at(&game.session.desk().answer(&page), "hash").clone();
        (game.scene.town.language.lock().unwrap().clone(), hash)
    };
    let (language, english) = asked(&mut game, None);
    assert_eq!(language, Some("en".into()));
    let (language, german) = asked(&mut game, Some("de"));
    assert_eq!(language, Some("de".into()));
    assert_ne!(german, english);
    assert_eq!(*news.lock().unwrap(), [data!({ "news": "pages" })]);
    // The same one again is no news, and what cannot be a language is none.
    asked(&mut game, Some("de"));
    assert_eq!(news.lock().unwrap().len(), 1);
    assert_eq!(asked(&mut game, Some(&"x".repeat(36))).0, None);
}
