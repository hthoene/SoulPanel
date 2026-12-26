//! Taking changes back.

use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;

use super::shop::{SECRET, Way};
use super::{Scene, answer_of, at, results, save, set};

fn undo(id: &str, numbers: &[i64]) -> Data {
    let numbers: Vec<_> = numbers.iter().map(|&number| Data::from(number)).collect();
    data!({ "ask": "undo", "id": id, "numbers": numbers })
}

/// The number of the last change.
fn last(scene: &Scene) -> Data {
    let log = scene.ask(&data!({ "ask": "log", "count": 1 }));
    at(&log, "log/0/number").clone()
}

fn animal(verb: &str, value: Data) -> Data {
    let mut change = data!({ "plugin": "shop", "page": "animals", "object": "pia" });
    if let Data::Fields(change) = &mut change {
        change.insert(verb.into(), value);
    }
    change
}

#[test]
fn a_change_is_taken_back_once_and_only_if_nobody_was_there_since() {
    let scene = Scene::new("undo", &[("shop", Way::Fine)]);
    let value = |path: &str| scene.town.shops()["shop"].value("prices", "", path);
    let unset = data!({ "plugin": "shop", "page": "prices", "unset": data!({ "motd": "1" }) });
    let visitors = data!({ "visitors": vec![Data::from("mia"), Data::from("tom")] });
    let visitors = data!({ "plugin": "shop", "page": "prices", "add": visitors });
    scene.save(&save(
        "a",
        vec![set("shop", "price", 20, "1"), unset, visitors],
    ));
    assert_eq!((value("price"), value("motd")), (Some(20.into()), None));
    assert_eq!(last(&scene), 1.into());
    let answer = scene.save(&undo("b", &[1]));
    assert_eq!(results(&answer), ["saved"], "{answer:?}");
    assert_eq!(
        (value("price"), value("motd")),
        (Some(10.into()), Some("Hello".into()))
    );
    // Mia was there before, so only Tom goes. The made-up shop keeps lists as they come.
    let Some(Data::List(visitors)) = value("visitors") else {
        panic!()
    };
    assert!(!visitors.contains(&"tom".into()) && visitors.contains(&"mia".into()));
    // Not twice; and taking it back can be taken back.
    let again = scene.save(&undo("c", &[1]));
    assert_eq!(at(&again, "refused"), &"not-found".into());
    let log = scene.ask(&data!({ "ask": "log", "count": 3 }));
    assert_eq!(at(&log, "log/0/text"), &"shop: saved, takes back 1".into());
    assert_eq!(
        (at(&log, "log/0/undo"), at(&log, "log/1/undo")),
        (&"yes".into(), &"done".into())
    );
    assert_eq!(results(&scene.save(&undo("d", &[2]))), ["saved"]);
    assert_eq!(value("price"), Some(20.into()));
    // Somebody else was there since.
    let mut shops = scene.town.shops();
    shops
        .get_mut("shop")
        .unwrap()
        .put("prices", "", &[("price", 33.into())]);
    drop(shops);
    let answer = scene.save(&undo("e", &[3]));
    assert_eq!(results(&answer), ["conflict"]);
    assert_eq!(at(&answer, "plugins/0/at/0/now/value"), &33.into());
    assert_eq!(value("price"), Some(33.into()));
}

#[test]
fn objects_go_and_come_back() {
    let scene = Scene::new("undo-objects", &[("shop", Way::Fine)]);
    let weight = || scene.town.shops()["shop"].value("animals", "pia", "weight");
    let values = data!({ "weight": 80, "place": 4 });
    scene.save(&save("a", vec![animal("make", values)]));
    let version = {
        let shops = scene.town.shops();
        let held = &shops["shop"].places[&("animals".into(), "pia".into())];
        held["weight"].1.to_string()
    };
    assert_eq!(results(&scene.save(&undo("b", &[1]))), ["saved"]);
    assert_eq!(weight(), None);
    // The removal was one, too.
    assert_ne!(version, "0");
    assert_eq!(results(&scene.save(&undo("c", &[2]))), ["saved"]);
    assert_eq!(weight(), Some(80.into()));
    // It was changed since it was made again.
    let mut shops = scene.town.shops();
    shops
        .get_mut("shop")
        .unwrap()
        .put("animals", "pia", &[("weight", 81.into())]);
    drop(shops);
    assert_eq!(results(&scene.save(&undo("d", &[3]))), ["conflict"]);
    assert_eq!(weight(), Some(81.into()));
}

#[test]
fn it_needs_the_right_and_those_for_the_values_and_never_keeps_a_secret() {
    let scene = Scene::new("undo-rights", &[("shop", Way::Fine)]);
    scene.save(&save("a", vec![set("shop", "price", 20, "1")]));
    let edits = ["soulpanel.see.shop", "soulpanel.edit.shop"];
    let try_it = |desk: &crate::Desk, id: &str| {
        answer_of(desk, |desk, reply| desk.save(&undo(id, &[1]), reply))
    };
    let without = scene.joins(8, Some(&edits));
    assert_eq!(at(&try_it(&without, "x"), "refused"), &"not-allowed".into());
    let sees = [edits[0], "soulpanel.undo"];
    let answer = try_it(&scene.joins(9, Some(&sees)), "y");
    assert_eq!(results(&answer), ["refused"]);
    // A conflict does not tell what is there either.
    let mut shops = scene.town.shops();
    shops
        .get_mut("shop")
        .unwrap()
        .put("prices", "", &[("price", 77.into())]);
    drop(shops);
    let answer = try_it(&scene.joins(10, Some(&sees[1..])), "z");
    assert_eq!(results(&answer), ["refused"]);
    assert!(!format!("{answer:?}").contains("77"), "{answer:?}");
    // A secret: there is no number.
    let answering = super::saves::reply(&scene, crate::ask::Said::Yes, || {});
    scene.save(&save(
        "s",
        vec![set("shop", "password", "another-secret", "1")],
    ));
    answering.join().unwrap();
    assert_eq!(last(&scene), Data::Null);
    let kept = std::fs::read_to_string(scene.folder.join("undo.jsonl")).unwrap();
    assert!(!kept.contains("another-secret") && !kept.contains(SECRET));
}
