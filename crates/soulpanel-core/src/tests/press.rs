//! Buttons, and work that goes on for longer.

use soulkit::message::Message;
use soulkit_api::panel::{Block, End, Mark, Progress, Shape};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;

use super::shop::{LION, SECRET, Way};
use super::{Scene, answer_of, at};

const SEES: &str = "soulpanel.see.shop";
const DOES: &str = "soulpanel.do.shop";

fn scene(name: &str, way: Way) -> Scene {
    let scene = Scene::new(name, &[("shop", way)]);
    let amount = Block::field("amount", "Amount", Shape::whole(1, 9));
    let code = Block::field("code", "Code", Shape::text(1, None)).secret();
    let feed = Block::button("feed", "Feed")
        .mark(Mark::Normal)
        .with("blocks", vec![amount, code]);
    let motd = Block::field("tells", "Tells", Shape::text(0, None))
        .mark(Mark::Normal)
        .with("tell", true);
    scene.town.shops().get_mut("shop").unwrap().more = vec![
        feed,
        Block::button("count", "Count").mark(Mark::Normal),
        Block::button("fire", "Fire"),
        motd,
    ];
    scene
}

fn press(id: &str, button: &str, values: Data) -> Data {
    data!({
        "ask": "do", "id": id, "plugin": "shop", "page": "prices", "button": button,
        "values": values
    })
}

fn pressed(scene: &Scene) -> usize {
    scene.town.shops()["shop"].pressed.len()
}

fn nothing() -> Data {
    data!({})
}

#[test]
fn a_button_is_pressed_once_and_shows_only_what_may_be_seen() {
    let scene = scene("press", Way::Fine);
    let wanted = press("a", "feed", data!({ "amount": 3, "code": "very-hidden" }));
    let answer = scene.save(&wanted);
    assert_eq!(at(&answer, "done/text"), &"The animals are fed.".into());
    assert_eq!(at(&answer, "done/values"), &data!({ "price": 12 }));
    assert_eq!(at(&answer, "done/blocks/0/path"), &"price".into());
    assert!(!format!("{answer:?}").contains(SECRET));
    // The same request again gets the same answer, and nothing is done twice.
    assert_eq!(scene.save(&wanted), answer);
    assert_eq!(pressed(&scene), 1);
    let files = scene.files();
    assert!(
        files.contains("feed") && !files.contains("very-hidden"),
        "{files}"
    );
    // Somebody who may do it, but not see the price.
    let other = scene.joins(8, Some(&[SEES, DOES]));
    let price = "soulpanel.see.shop.prices.price".to_owned();
    let mut others = scene.town.others.lock().unwrap();
    others.get_mut(&8).unwrap().denied.push(price);
    drop(others);
    let other = answer_of(&other, |desk, reply| {
        desk.save(&press("b", "feed", nothing()), reply);
    });
    assert_eq!(at(&other, "done/values"), &nothing(), "{other:?}");
    assert_eq!(at(&other, "done/blocks/0/id"), &"note".into(), "{other:?}");
}

#[test]
fn what_is_typed_has_to_fit() {
    let scene = scene("press-typed", Way::Fine);
    for (index, (values, path)) in [
        (data!({ "amount": 10 }), "amount"),
        (data!({ "amount": "many" }), "amount"),
        (data!({ "price": 5 }), "price"),
    ]
    .into_iter()
    .enumerate()
    {
        let answer = scene.save(&press(&format!("t{index}"), "feed", values));
        assert_eq!(at(&answer, "refused"), &"invalid".into(), "{answer:?}");
        assert_eq!(at(&answer, "at/0/path"), &path.into(), "{answer:?}");
    }
    // One step is only checked, and nothing is done.
    let step = |id: &str, amount: i64| {
        let mut step = press(id, "feed", data!({ "amount": amount }));
        if let Data::Fields(step) = &mut step {
            step.insert("step".into(), "first".into());
        }
        scene.save(&step)
    };
    assert_eq!(step("s", 3), data!({ "done": nothing() }));
    assert_eq!(at(&step("s2", 10), "at/0/path"), &"amount".into());
    assert_eq!(pressed(&scene), 0);
}

#[test]
fn a_button_needs_its_right_and_what_is_not_seen_is_not_there() {
    let scene = scene("press-rights", Way::Fine);
    let sees = scene.joins(8, Some(&[SEES]));
    let page = data!({ "ask": "page", "plugin": "shop", "page": "prices" });
    let page = format!("{:?}", sees.answer(&page));
    assert!(page.contains("soulpanel.do.shop.prices.feed"), "{page}");
    let ask =
        |desk: &crate::Desk, wanted: &Data| answer_of(desk, |desk, reply| desk.save(wanted, reply));
    // What can be chosen in a field of a button is said to whoever may press it.
    let options = data!({ "ask": "options", "plugin": "shop", "page": "prices", "path": "amount" });
    assert_eq!(at(&sees.answer(&options), "refused"), &"not-found".into());
    assert_eq!(at(&scene.ask(&options), "options/0/value"), &190.into());
    let answer = ask(&sees, &press("a", "feed", nothing()));
    assert_eq!(at(&answer, "refused"), &"not-allowed".into(), "{answer:?}");
    // Without the right to see it, it is like a page there is not.
    let blind = scene.joins(9, Some(&[DOES]));
    let hidden = ask(&blind, &press("b", "feed", nothing()));
    let mut none = press("b2", "feed", nothing());
    if let Data::Fields(none) = &mut none {
        none.insert("page".into(), "no-such".into());
    }
    assert_eq!(hidden, ask(&blind, &none));
    // With power it needs that right, too.
    let does = scene.joins(10, Some(&[SEES, DOES]));
    let answer = ask(&does, &press("c", "fire", nothing()));
    assert_eq!(at(&answer, "refused"), &"not-allowed".into(), "{answer:?}");
    // A field that tells its plugin at once needs the right to edit it.
    let answer = ask(&does, &press("d", "tells", data!({ "tells": "x" })));
    assert_eq!(at(&answer, "refused"), &"not-allowed".into(), "{answer:?}");
    assert_eq!(pressed(&scene), 0);
    let edits = scene.joins(11, Some(&[SEES, "soulpanel.edit.shop"]));
    let answer = ask(&edits, &press("e", "tells", data!({ "tells": "x" })));
    assert_eq!(
        at(&answer, "done/text"),
        &"The animals are fed.".into(),
        "{answer:?}"
    );
    // A value that tells nothing is no button.
    let answer = ask(&edits, &press("f", "price", nothing()));
    assert_eq!(at(&answer, "refused"), &"not-found".into(), "{answer:?}");
}

#[test]
fn power_and_what_the_plugin_doubts_are_asked_in_the_game() {
    let scene = scene("press-power", Way::Asks);
    let answering = super::saves::reply(&scene, crate::ask::Said::No, || {});
    let answer = scene.save(&press("a", "fire", nothing()));
    answering.join().unwrap();
    assert!(at(&answer, "refused") != &Data::Null, "{answer:?}");
    assert_eq!(scene.town.shops()["shop"].applied.len(), 0);
    assert!(scene.told().contains("Fire"));
    // Only the plugin asks here, and it is sent again with another number.
    let answering = super::saves::reply(&scene, crate::ask::Said::Yes, || {});
    let answer = scene.save(&press("b", "feed", nothing()));
    answering.join().unwrap();
    assert!(at(&answer, "done/text") != &Data::Null, "{answer:?}");
    let applied = scene.town.shops()["shop"].applied.clone();
    assert_eq!(applied.len(), 3);
    assert_eq!(applied[2], format!("{}-asked", applied[0]));
    assert_eq!(scene.told().matches(LION).count(), 1);
    // A yes is one to the question that was shown, for this one time.
    let town = std::sync::Arc::clone(&scene.town);
    let becomes =
        move || "The ape is loose.".clone_into(&mut town.shops().get_mut("shop").unwrap().loose);
    let all = vec![crate::ask::Said::Yes, crate::ask::Said::No];
    let answering = super::saves::replies(&scene, all, becomes);
    let answer = scene.save(&press("c", "feed", nothing()));
    answering.join().unwrap();
    assert_eq!(at(&answer, "refused"), &"not-agreed".into(), "{answer:?}");
    let told = scene.told();
    assert!(
        told.contains(LION) && told.contains("The ape is loose."),
        "{told}"
    );
}

#[test]
fn a_button_that_asks_by_itself_is_asked_about_once() {
    let scene = scene("press-once", Way::Asks);
    let says = Block::field("says", "Says", Shape::text(0, None));
    let fire = Block::button("fire", "Fire").with("blocks", vec![says]);
    let of_shop = |button: Block| {
        scene.town.shops().get_mut("shop").unwrap().more = vec![button];
    };
    of_shop(fire.clone().with("asks", true));
    let wanted = |id: &str| press(id, "fire", data!({ "says": "to Tom" }));
    // All of it is in the one question, and a no is one to all of it.
    let answering = super::saves::reply(&scene, crate::ask::Said::No, || {});
    let answer = scene.save(&wanted("a"));
    answering.join().unwrap();
    assert_eq!(at(&answer, "refused"), &"not-agreed".into(), "{answer:?}");
    let told = scene.told();
    assert!(told.contains("to Tom") && told.contains(LION), "{told}");
    let answering = super::saves::reply(&scene, crate::ask::Said::Yes, || {});
    let answer = scene.save(&wanted("b"));
    answering.join().unwrap();
    assert!(at(&answer, "done/text") != &Data::Null, "{answer:?}");
    // Without that word nobody knows whether its plugin will ask.
    of_shop(fire);
    let all = vec![crate::ask::Said::Yes, crate::ask::Said::Yes];
    let answering = super::saves::replies(&scene, all, || {});
    let answer = scene.save(&wanted("c"));
    answering.join().unwrap();
    assert!(at(&answer, "done/text") != &Data::Null, "{answer:?}");
}

#[test]
fn what_is_typed_for_power_is_asked_about_as_it_is_or_not_at_all() {
    let scene = scene("press-power-typed", Way::Fine);
    let says = Block::field("says", "Says", Shape::text(0, None));
    let fire = Block::button("fire", "Fire").with("blocks", vec![says]);
    scene.town.shops().get_mut("shop").unwrap().more = vec![fire];
    let long = format!("{}/op Tom", "a".repeat(1000));
    let answer = scene.save(&press("a", "fire", data!({ "says": long })));
    assert_eq!(at(&answer, "refused"), &"limit".into(), "{answer:?}");
    let answering = super::saves::reply(&scene, crate::ask::Said::No, || {});
    let typed = "say hi\n/op Tom\u{200b}\", \"x";
    scene.save(&press("b", "fire", data!({ "says": typed })));
    answering.join().unwrap();
    let told = scene.town.told.lock().unwrap();
    let is_there = |all: &[Message]| {
        let shown = format!("{all:?}");
        let wanted = r#"Says: "say hi\n/op Tom\u{200b}\", \"x""#;
        shown.contains(&format!("{wanted:?}").trim_matches('"').to_owned())
    };
    assert!(is_there(&told), "{told:?}");
}

#[test]
fn nobody_presses_twice_when_the_answer_is_lost() {
    for way in [Way::LosesAnswer, Way::HearsNothing] {
        let scene = scene("press-lost", way);
        let answer = scene.save(&press("a", "feed", nothing()));
        assert_eq!(at(&answer, "refused"), &"unknown".into(), "{answer:?}");
        assert_eq!(scene.town.shops()["shop"].applied.len(), 1);
        scene.desk.shared.settle();
        assert_eq!(scene.town.shops()["shop"].applied.len(), 1);
    }
}

#[test]
fn long_work_is_found_again_by_whoever_began_it_and_can_be_stopped() {
    let scene = scene("press-long", Way::Fine);
    let answer = scene.save(&press("a", "count", nothing()));
    assert_eq!(answer, data!({ "order": "counting" }));
    let orders = data!({ "ask": "orders" });
    let mut going = Progress::going_on().can_stop(true);
    (going.share, going.text) = (Some(0.5), Some("Half of them.".into()));
    let set = |to: Progress| {
        let mut shops = scene.town.shops();
        shops
            .get_mut("shop")
            .unwrap()
            .works
            .insert("counting".into(), to);
    };
    set(going);
    let shown = scene.ask(&orders);
    assert_eq!(at(&shown, "orders/0/text"), &"Half of them.".into());
    assert_eq!(at(&shown, "orders/0/share"), &0.5.into());
    assert_eq!(at(&shown, "orders/0/page"), &"prices".into());
    assert_eq!(at(&shown, "orders/0/cancel"), &true.into());
    // Only what says that it can be stopped is offered to be.
    for silent in [Progress::going_on(), Progress::going_on().can_stop(false)] {
        set(silent);
        let shown = scene.ask(&orders);
        assert_eq!(at(&shown, "orders/0/cancel"), &false.into());
    }
    // For anybody else it is not there, also not to be stopped.
    let other = scene.joins(8, None);
    assert_eq!(
        at(&other.answer(&orders), "orders"),
        &Data::List(Vec::new())
    );
    let cancel = data!({ "ask": "cancel", "order": "counting" });
    assert_eq!(at(&other.answer(&cancel), "refused"), &"not-found".into());
    // Out of the game nothing is changed, and stopping it is a change.
    *scene.town.is_away.lock().unwrap() = true;
    assert_eq!(at(&scene.ask(&cancel), "refused"), &"offline".into());
    *scene.town.is_away.lock().unwrap() = false;
    assert_eq!(scene.ask(&cancel), data!({}));
    let shown = scene.ask(&orders);
    assert_eq!(at(&shown, "orders/0/end"), &"failed".into(), "{shown:?}");
    assert_eq!(at(&scene.ask(&cancel), "refused"), &"not-found".into());
    // After a restart it is still there, if its plugin knows it.
    scene.save(&press("c", "count", nothing()));
    set(Progress::going_on());
    let again = Scene::of(&scene.folder, scene.town.clone(), |_| {});
    let shown = again.ask(&orders);
    assert_eq!(
        at(&shown, "orders/0/title"),
        &"shop: Count".into(),
        "{shown:?}"
    );
    assert_eq!(at(&shown, "orders/0/cancel"), &false.into());
    let shown = again.joins(8, None).answer(&orders);
    assert_eq!(at(&shown, "orders"), &Data::List(Vec::new()));
    // The log hears of its end, although nobody has looked.
    scene.save(&press("b", "count", nothing()));
    set(Progress::over(End::Done, None));
    scene.desk.shared.settle();
    assert!(scene.files().contains("It is done."), "{}", scene.files());
}

#[test]
fn some_values_are_read_and_none_that_may_not_be_seen() {
    let scene = scene("read-some", Way::Fine);
    let paths = ["price", "visitors", "password", "no-such"].map(Data::from);
    let read =
        data!({ "ask": "read", "plugin": "shop", "page": "prices", "paths": paths.to_vec() });
    let answer = scene.joins(8, Some(&[SEES])).answer(&read);
    assert_eq!(at(&answer, "values/price/value"), &10.into(), "{answer:?}");
    assert_eq!(at(&answer, "values/visitors"), &Data::Null);
    assert_eq!(at(&answer, "values/motd"), &Data::Null);
    assert!(!format!("{answer:?}").contains(SECRET));
    // What would be with other values this one cannot say, and the present ones are no answer.
    assert_eq!(
        at(&scene.ask(&with(3)), "refused"),
        &"not-understood".into()
    );
    // Nothing is typed.
    let answer = scene.ask(&with(10));
    assert_eq!(at(&answer, "values/price/value"), &10.into(), "{answer:?}");
}

/// Reads with a price nobody has saved.
fn with(price: i64) -> Data {
    let paths = ["price", "twice"].map(Data::from).to_vec();
    data!({
        "ask": "read", "plugin": "shop", "page": "prices", "paths": paths,
        "with": data!({ "price": price })
    })
}

#[test]
fn what_is_typed_is_worked_with_unless_it_gives_power_or_is_secret() {
    let scene = scene("read-typed", Way::Fine);
    scene.town.shops().get_mut("shop").unwrap().is_newer = true;
    let twice = |price| at(&scene.ask(&with(price)), "values/twice/value").clone();
    assert_eq!((twice(3), twice(10)), (6.into(), 20.into()));
    let answer = scene.ask(&with(3));
    assert_eq!(at(&answer, "values/price/value"), &10.into(), "{answer:?}");
    let answer = scene.ask(&with(300));
    assert_eq!(at(&answer, "refused"), &"invalid".into(), "{answer:?}");
    assert_eq!(at(&answer, "at/0/path"), &"price".into(), "{answer:?}");
    let other = |path: &str| {
        let mut read = with(3);
        if let Data::Fields(read) = &mut read {
            let typed = [(path.to_owned(), Data::from("op me"))].into();
            read.insert("with".into(), Data::Fields(typed));
        }
        read
    };
    for path in ["command", "password"] {
        let answer = scene.ask(&other(path));
        assert_eq!(at(&answer, "refused"), &"not-allowed".into(), "{answer:?}");
    }
    // Somebody who may not see a value cannot try it out either.
    let sees = scene.joins(8, Some(&[SEES]));
    let answer = sees.answer(&other("visitors"));
    assert_eq!(at(&answer, "refused"), &"not-found".into(), "{answer:?}");
    assert_eq!(at(&sees.answer(&with(3)), "values/twice/value"), &6.into());
}

fn chosen(id: &str, button: &str, objects: &[(&str, &str)]) -> Data {
    let one = |(object, version): &(&str, &str)| data!({ "object": *object, "version": *version });
    let objects: Vec<_> = objects.iter().map(one).collect();
    data!({
        "ask": "do", "id": id, "plugin": "shop", "page": "animals", "button": button,
        "objects": objects
    })
}

/// What has become of each object, in words.
fn ends(answer: &Data) -> String {
    let Data::List(all) = at(answer, "done/objects") else {
        panic!("{answer:?}")
    };
    let word = |one: &Data| match (at(one, "object"), at(one, "refused")) {
        (Data::Text(object), Data::Text(why)) => format!("{object}: {why}"),
        (Data::Text(object), _) => object.clone(),
        _ => panic!("{one:?}"),
    };
    all.iter().map(word).collect::<Vec<_>>().join(", ")
}

#[test]
fn a_button_for_several_objects_is_pressed_once_and_each_has_its_own_end() {
    let scene = scene("press-chosen", Way::Fine);
    scene.town.shops().get_mut("shop").unwrap().is_newer = true;
    let all = [("max", "3"), ("leo", "1"), ("nobody", "2"), ("tom", "4")];
    let wanted = chosen("a", "weigh", &all);
    let answer = scene.save(&wanted);
    assert_eq!(ends(&answer), "max, leo: conflict, nobody: not-found, tom");
    assert_eq!(scene.save(&wanted), answer);
    assert_eq!(pressed(&scene), 1);
    let files = scene.files();
    assert!(
        files.contains("leo: conflict, nobody: not-found"),
        "{files}"
    );
    for (id, wanted) in [
        ("b", chosen("b", "weigh", &[("max", "5"), ("max", "5")])),
        ("c", chosen("c", "weigh", &[])),
    ] {
        let answer = scene.save(&wanted);
        assert_eq!(
            at(&answer, "refused"),
            &"not-understood".into(),
            "{id} {answer:?}"
        );
    }
    // One for several needs to know which, and another one takes none.
    let answer = scene.save(&data!({
        "ask": "do", "id": "d", "plugin": "shop", "page": "animals", "button": "weigh"
    }));
    assert_eq!(at(&answer, "refused"), &"invalid".into(), "{answer:?}");
    assert_eq!(pressed(&scene), 1);
    // With power the game names all of them.
    let answering = super::saves::reply(&scene, crate::ask::Said::No, || {});
    let answer = scene.save(&chosen("e", "sell", &[("max", "5"), ("tom", "6")]));
    answering.join().unwrap();
    assert_eq!(at(&answer, "refused"), &"not-agreed".into(), "{answer:?}");
    let told = scene.told();
    assert!(told.contains("max") && told.contains("tom"), "{told}");
    assert_eq!(pressed(&scene), 1);
}
