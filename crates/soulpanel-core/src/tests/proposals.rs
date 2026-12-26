//! Changes that wait for somebody else, and the question to others.

use soulkit::command::Sender;
use soulkit_api::panel::{Block, Mark, Shape};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;

use super::shop::{LION, Way};
use super::{Scene, answer_of, at, results, save, set};
use crate::ask::Said;
use crate::settings::Who;
use crate::{Desk, Guest, Owner};

const PROPOSES: [&str; 2] = ["soulpanel.see.shop", "soulpanel.propose.shop"];

fn propose(id: &str, changes: Vec<Data>, why: &str) -> Data {
    data!({ "ask": "propose", "id": id, "changes": changes, "why": why })
}

fn decide(id: &str, yes: &[(i64, &str)], no: &[i64]) -> Data {
    let yes = yes.iter();
    let yes = yes.map(|&(index, version)| data!({ "index": index, "version": version }));
    let no = no.iter().map(|&index| Data::from(index));
    data!({
        "ask": "decide", "id": id, "proposal": 1, "yes": yes.collect::<Vec<_>>(),
        "no": no.collect::<Vec<_>>(), "why": "too much",
    })
}

fn does(desk: &Desk, question: &Data) -> Data {
    answer_of(desk, |desk, reply| desk.save(question, reply))
}

fn price(scene: &Scene) -> Data {
    let shops = scene.town.shops();
    shops["shop"].value("prices", "", "price").unwrap()
}

#[test]
fn somebody_else_decides_about_each_part_with_what_is_there_now() {
    let scene = Scene::new("propose", &[("shop", Way::Fine)]);
    let tom = scene.joins(8, Some(&PROPOSES));
    let changes = || {
        let animal = data!({ "plugin": "shop", "page": "animals", "object": "pia", "make": data!({ "weight": 80 }) });
        vec![
            set("shop", "price", 20, "1"),
            set("shop", "motd", "Welcome", "1"),
            animal,
        ]
    };
    let saved = does(&tom, &save("a", changes()));
    assert_eq!(
        at(&saved, "plugins/0/at/0/text"),
        &"You may only propose this.".into()
    );
    let answer = does(&tom, &propose("b", changes(), "it is cheap"));
    assert_eq!(at(&answer, "proposal"), &1.into(), "{answer:?}");
    // Mia could do it, and hears of it.
    assert!(scene.told().contains("proposals.new"));
    assert_eq!(price(&scene), 10.into());
    let head = scene.ask(&data!({ "ask": "proposals" }));
    assert_eq!(at(&head, "proposals/0/count"), &3.into());
    assert_eq!(at(&head, "proposals/0/why"), &"it is cheap".into());
    assert_eq!(at(&head, "proposals/0/own"), &Data::Null);
    // Somebody was there since.
    let mut shops = scene.town.shops();
    shops
        .get_mut("shop")
        .unwrap()
        .put("prices", "", &[("price", 15.into())]);
    drop(shops);
    let look = |desk: &Desk| desk.answer(&data!({ "ask": "proposal", "proposal": 1 }));
    let seen = look(&scene.desk);
    let part = |name: &str| at(at(&seen, "changes/0"), name).clone();
    let index = |path: &str| {
        let Data::List(all) = at(&seen, "changes") else {
            panic!("{seen:?}")
        };
        let own = all.iter().find(|one| at(one, "title") == &Data::from(path));
        own.unwrap().clone()
    };
    let own = index("Price");
    assert_eq!(
        ["was", "now", "value", "state", "can"].map(|name| at(&own, name).clone()),
        [
            10.into(),
            15.into(),
            20.into(),
            "changed".into(),
            true.into()
        ]
    );
    assert_ne!(part("where"), Data::Null);
    let Data::Int(number) = at(&own, "index") else {
        panic!()
    };
    let Data::Text(version) = at(&own, "version") else {
        panic!()
    };
    // Agreeing to what was seen then is a conflict; to what is there now it is not.
    let answer = scene.save(&decide("c", &[(*number, "1")], &[]));
    assert_eq!(results(&answer), ["conflict"]);
    let Data::Int(motd) = *at(&index("Greeting"), "index") else {
        panic!()
    };
    let answer = scene.save(&decide("d", &[(*number, version)], &[motd]));
    assert_eq!(results(&answer), ["saved"]);
    assert_eq!(price(&scene), 20.into());
    let told = scene.told();
    let said = ["proposals.yes", "proposals.no", "proposals.why", "too much"];
    assert!(said.iter().all(|key| told.contains(key)), "{told}");
    // The third is still open, and nobody decides twice.
    let twice = scene.save(&decide("e", &[], &[motd]));
    assert_eq!(at(&twice, "refused"), &"conflict".into());
    let Data::List(left) = at(&look(&scene.desk), "changes").clone() else {
        panic!()
    };
    assert_eq!(left.len(), 1);
    // Tom may see and withdraw it, and not agree to it.
    let Data::Int(last) = *at(&left[0], "index") else {
        panic!()
    };
    let no = does(&tom, &decide("f", &[(last, "none")], &[]));
    assert_eq!(at(&no, "refused"), &"not-allowed".into());
    does(&tom, &decide("g", &[], &[last]));
    assert_eq!(at(&look(&tom), "refused"), &"not-found".into());
    // The log has all of it, and Tom reads what became of theirs.
    let log = tom.answer(&data!({ "ask": "log", "count": 9 }));
    let log = format!("{log:?}");
    let said = [
        "proposal 1 withdrawn",
        "proposal 1 refused",
        "saved, proposal 1 of Player8",
    ];
    assert!(said.iter().all(|text| log.contains(text)), "{log}");
}

#[test]
fn whoever_agrees_to_a_proposal_is_asked_the_same_once() {
    let scene = Scene::new("propose-once", &[("shop", Way::Asks)]);
    scene.town.shops().get_mut("shop").unwrap().doubts = Some(LION.to_owned());
    let tom = scene.joins(8, Some(&PROPOSES));
    does(&tom, &propose("a", vec![set("shop", "price", 20, "1")], ""));
    scene.told();
    let answering = super::saves::reply(&scene, Said::Yes, || {});
    assert_eq!(
        results(&scene.save(&decide("b", &[(0, "1")], &[]))),
        ["saved"]
    );
    answering.join().unwrap();
    assert_eq!(scene.told().matches(LION).count(), 1);
}

#[test]
fn nobody_learns_of_a_proposal_or_agrees_to_it_without_the_rights() {
    let scene = Scene::new("propose-rights", &[("shop", Way::Fine)]);
    let tom = scene.joins(8, Some(&PROPOSES));
    does(&tom, &propose("a", vec![set("shop", "price", 20, "1")], ""));
    let look = data!({ "ask": "proposal", "proposal": 1 });
    let nothing = data!({ "ask": "proposal", "proposal": 2 });
    // With the right to approve, and without that to change it.
    let approves = [PROPOSES[0], "soulpanel.approve.shop"];
    let approver = scene.joins(9, Some(&approves));
    assert_eq!(at(&approver.answer(&look), "changes/0/can"), &Data::Null);
    let answer = does(&approver, &decide("b", &[(0, "1")], &[]));
    assert_eq!(results(&answer), ["refused"]);
    // Without one of the two others it does not exist.
    for (player, rights) in [(10, &approves[1..]), (11, &approves[..1])] {
        let desk = scene.joins(player, Some(rights));
        assert_eq!(desk.answer(&look), desk.answer(&nothing));
        let tried = does(&desk, &decide("c", &[(0, "1")], &[]));
        assert_eq!(tried, desk.answer(&nothing));
        let all = desk.answer(&data!({ "ask": "proposals" }));
        assert_eq!(all, data!({ "proposals": Vec::<Data>::new() }));
    }
    assert_eq!(price(&scene), 10.into());
    // A secret is never kept, nor what nobody may change.
    for path in ["password", "cellar"] {
        let answer = does(
            &tom,
            &propose(path, vec![set("shop", path, "xyzzy", "1")], ""),
        );
        assert_eq!(results(&answer), ["refused"]);
    }
    assert!(!scene.folder.join("proposals/2.json").exists());
}

#[test]
fn an_old_proposal_goes_and_the_log_says_so() {
    let scene = Scene::new("propose-old", &[("shop", Way::Fine)]);
    scene.save(&propose("a", vec![set("shop", "price", 20, "1")], ""));
    let path = scene.folder.join("proposals/1.json");
    let mut kept: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    kept["at"] = 5.into();
    std::fs::write(&path, kept.to_string()).unwrap();
    let again = Scene::of(&scene.folder, scene.town.clone(), |_| {});
    assert_eq!(again.desk.heads(), []);
    assert!(!path.exists());
    assert!(
        again
            .files()
            .contains("nobody has decided about proposal 1")
    );
}

/// Answers as somebody else once there is a question for them.
fn says(scene: &Scene, whom: Sender, said: Said) -> std::thread::JoinHandle<()> {
    let shared = scene.shared.clone();
    std::thread::spawn(move || {
        let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while std::time::Instant::now() < until {
            if let [number] = shared.questions.of(whom)[..] {
                assert!(shared.questions.say(whom, number, said));
                return;
            }
            std::thread::yield_now();
        }
        panic!("{whom:?} is not asked");
    })
}

#[test]
fn somebody_else_or_the_console_can_be_the_one_who_agrees() {
    let scene = Scene::new("ask-others", &[("shop", Way::Fine)]);
    let who = |who: Who| {
        let change = |settings: &mut crate::settings::Settings| settings.confirm.power = who;
        assert_eq!(scene.shared.settings.change(change).len(), 0);
    };
    let wanted = |id: &str, value: &str, version: &str| {
        save(id, vec![set("shop", "command", value, version)])
    };
    who(Who::Other);
    // Nobody is there who could: it waits.
    scene.joins(8, Some(&PROPOSES));
    let answer = scene.save(&wanted("a", "op mia", "1"));
    assert_eq!(at(&answer, "proposal"), &1.into(), "{answer:?}");
    // A secret does not.
    let answer = scene.save(&save("s", vec![set("shop", "password", "xyzzy", "1")]));
    assert!(format!("{answer:?}").contains("secret"), "{answer:?}");
    // Tom, who may do the same, agrees to what Mia has proposed, and needs no third one.
    let tom = scene.joins(9, None);
    let answering = says(&scene, Sender::Player(9), Said::Yes);
    assert_eq!(
        results(&does(&tom, &decide("b", &[(0, "1")], &[]))),
        ["saved"]
    );
    answering.join().unwrap();
    let answering = says(&scene, Sender::Player(9), Said::No);
    let answer = scene.save(&wanted("c", "op tom", "5"));
    answering.join().unwrap();
    assert!(
        format!("{answer:?}").contains("Player9 has said no"),
        "{answer:?}"
    );
    who(Who::Console);
    let answering = says(&scene, Sender::Console, Said::Yes);
    assert_eq!(results(&scene.save(&wanted("d", "op tom", "5"))), ["saved"]);
    answering.join().unwrap();
    let log =
        scene.ask(&data!({ "ask": "log", "count": 9, "where": data!({ "kind": "question" }) }));
    assert_eq!(
        at(&log, "log/0/text"),
        &"Asked in the game: yes, from the console".into()
    );
}

#[test]
fn for_a_guest_the_inviter_is_asked_or_whoever_may_approve() {
    let scene = Scene::new("ask-guest", &[("shop", Way::Fine)]);
    let roles = "[roles.helper]\nrights = ['see.shop', 'edit.shop', 'power.shop']\n";
    std::fs::write(scene.folder.join("roles.toml"), roles).unwrap();
    scene.shared.read_roles().unwrap();
    let lena = scene.desk_of(Owner {
        guest: Some(Guest {
            name: "Lena".into(),
            role: "helper".into(),
        }),
        ..super::owner()
    });
    // This one may not approve, and is not asked.
    scene.joins(
        8,
        Some(&["soulpanel.see", "soulpanel.edit", "soulpanel.power"]),
    );
    let approver = [
        "soulpanel.see",
        "soulpanel.edit",
        "soulpanel.power",
        "soulpanel.approve",
    ];
    scene.joins(9, Some(&approver));
    for (id, version, whom) in [("a", "1", super::MIA), ("b", "5", Sender::Player(9))] {
        let answering = says(&scene, whom, Said::Yes);
        let wanted = save(id, vec![set("shop", "command", id, version)]);
        assert_eq!(results(&does(&lena, &wanted)), ["saved"]);
        answering.join().unwrap();
        assert!(scene.told().contains("ask.title-guest"));
        assert_eq!(scene.shared.questions.of(Sender::Player(8)).len(), 0);
    }
    let files = scene.files();
    assert!(
        files.contains("\"by\":\"Mia\"") && files.contains("\"person\":\"Lena\""),
        "{files}"
    );
}

#[test]
fn whoever_decides_sees_people_by_their_names() {
    let scene = Scene::new("propose-names", &[("shop", Way::Fine)]);
    let people = Shape::list(Shape::player(), 9);
    let owners = Block::field("owners", "Owners", people).mark(Mark::Normal);
    scene.town.shops().get_mut("shop").unwrap().more = vec![owners];
    let tom = scene.joins(8, Some(&PROPOSES));
    let mia = "00000000-0000-0000-0000-000000000007";
    let change = set("shop", "owners", vec![Data::from(mia)], "none");
    does(&tom, &propose("a", vec![change], ""));
    let seen = scene.ask(&data!({ "ask": "proposal", "proposal": 1 }));
    let names = at(&seen, "changes/0/names");
    assert_eq!(at(names, mia), &"Mia".into(), "{seen:?}");
}

#[test]
fn proposals_of_guests_count_for_whoever_has_invited_them() {
    let scene = Scene::new("propose-many", &[("shop", Way::Fine)]);
    let roles = "[roles.idea]\nrights = ['see', 'propose']\n";
    std::fs::write(scene.folder.join("roles.toml"), roles).unwrap();
    scene.shared.read_roles().unwrap();
    let guest = |name: &str| {
        scene.desk_of(Owner {
            guest: Some(Guest {
                name: name.into(),
                role: "idea".into(),
            }),
            ..super::owner()
        })
    };
    let (lena, max) = (guest("Lena"), guest("Max"));
    let tries = |desk: &Desk, id: String| {
        does(desk, &propose(&id, vec![set("shop", "price", 20, "1")], ""))
    };
    for number in 0..10 {
        for (name, desk) in [("l", &lena), ("m", &max)] {
            let answer = tries(desk, format!("{name}{number}"));
            assert!(
                matches!(at(&answer, "proposal"), Data::Int(_)),
                "{answer:?}"
            );
        }
    }
    let answer = tries(&guest("Eva"), "e".into());
    assert_eq!(at(&answer, "refused"), &"limit".into(), "{answer:?}");
    let text = format!("{:?}", at(&answer, "text"));
    assert!(text.contains("of Mia and their guests"), "{text}");
    // It is nobody else's limit.
    let tom = scene.joins(8, Some(&PROPOSES));
    let answer = tries(&tom, "t".into());
    assert_eq!(at(&answer, "proposal"), &21.into(), "{answer:?}");
}
