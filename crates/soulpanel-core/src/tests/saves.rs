use std::sync::Arc;

use soulkit::command::Sender;
use soulkit::message::{Content, Message};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;

use super::shop::{LION, SECRET, Way};
use super::{MIA, Scene, at, results, save, set};
use crate::ask::Said;

const APE: &str = "The ape is loose.";

fn price(scene: &Scene, plugin: &str) -> Data {
    scene.town.shops()[plugin]
        .value("prices", "", "price")
        .unwrap()
}

fn applied(scene: &Scene, plugin: &str) -> usize {
    scene.town.shops()[plugin].applied.len()
}

#[test]
fn two_plugins_are_changed_once_and_the_log_knows_it() {
    let scene = Scene::new("two", &[("shop", Way::Fine), ("tent", Way::SavesAfter(3))]);
    scene.ask(&data!({ "ask": "page", "plugin": "shop", "page": "prices" }));
    let wanted = save(
        "a1",
        vec![set("shop", "price", 20, "1"), set("tent", "price", 30, "1")],
    );
    let answer = scene.save(&wanted);
    assert_eq!(results(&answer), ["saved", "saved"]);
    assert_eq!(
        (price(&scene, "shop"), price(&scene, "tent")),
        (20.into(), 30.into())
    );
    // The same again, by a browser that has lost its connection.
    assert_eq!(scene.save(&wanted), answer);
    let saved = scene.answer_of(|desk, reply| desk.saved(&data!({ "id": "a1" }), reply));
    assert_eq!(saved, answer);
    assert_eq!((applied(&scene, "shop"), applied(&scene, "tent")), (1, 1));
    let news = scene.news.lock().unwrap().clone();
    let steps: Vec<_> = news
        .iter()
        .map(|news| (at(news, "news"), at(news, "step")))
        .collect();
    let work = Data::from("work");
    let step = |step: &'static str| Data::from(step);
    assert_eq!(
        steps[..3],
        [
            (&work, &step("checking")),
            (&work, &step("saving")),
            (&work, &step("in-force"))
        ]
    );
    assert_eq!(at(&news[3], "values/price/value"), &Data::from(20));
    assert_eq!(scene.shared.disk.opens.all().unwrap().len(), 0);
    let log = scene.ask(&data!({ "ask": "log", "count": 8 }));
    assert_eq!(at(&log, "log/1/detail"), &Data::from("Price: 10 → 20"));
    let never = scene.answer_of(|desk, reply| desk.saved(&data!({ "id": "b" }), reply));
    assert_eq!(at(&never, "refused"), &Data::from("not-found"));
}

#[test]
fn if_one_refuses_before_nobody_is_changed() {
    let scene = Scene::new("refused", &[("shop", Way::Fine), ("tent", Way::Fine)]);
    // 13 is what only the plugin itself can judge.
    let answer = scene.save(&save(
        "a",
        vec![set("shop", "price", 20, "1"), set("tent", "price", 13, "1")],
    ));
    assert_eq!(results(&answer), ["refused", "refused"]);
    assert_eq!(at(&answer, "plugins/1/at/0/change"), &Data::from(1));
    assert_eq!(
        at(&answer, "plugins/1/at/0/text"),
        &Data::from("Thirteen brings bad luck.")
    );
    assert_eq!(price(&scene, "shop"), 10.into());
    // By its description.
    let answer = scene.save(&save("b", vec![set("shop", "price", 1000, "1")]));
    assert_eq!(at(&answer, "plugins/0/at/0/path"), &Data::from("price"));
    // A value there is not.
    let answer = scene.save(&save("c", vec![set("shop", "cellar", 1, "none")]));
    assert_eq!(results(&answer), ["refused"]);
    // Nothing nobody understands goes out.
    let mut strange = set("shop", "price", 20, "1");
    let Data::Fields(all) = &mut strange else {
        unreachable!()
    };
    all.insert("dream".into(), 1.into());
    let answer = scene.save(&save("d", vec![strange]));
    assert_eq!(at(&answer, "refused"), &Data::from("not-understood"));
    assert_eq!((applied(&scene, "shop"), applied(&scene, "tent")), (0, 0));
}

#[test]
fn a_conflict_brings_what_is_there_now() {
    let scene = Scene::new("conflict", &[("shop", Way::Fine)]);
    scene
        .town
        .shops()
        .get_mut("shop")
        .unwrap()
        .put("prices", "", &[("price", 33.into())]);
    let answer = scene.save(&save("a", vec![set("shop", "price", 20, "1")]));
    assert_eq!(results(&answer), ["conflict"]);
    let place = at(&answer, "plugins/0/at/0");
    assert_eq!(
        (at(place, "now/value"), at(place, "path")),
        (&33.into(), &"price".into())
    );
    // Whatever version a page without one names for a removal.
    let remove = data!({ "plugin": "shop", "page": "animals", "object": "leo", "remove": "none" });
    assert_eq!(results(&scene.save(&save("b", vec![remove]))), ["conflict"]);
}

#[test]
fn a_late_refusal_leaves_the_others_as_they_are() {
    let scene = Scene::new("late", &[("shop", Way::Fine), ("tent", Way::RefusesLate)]);
    let answer = scene.save(&save(
        "a",
        vec![set("tent", "price", 20, "1"), set("shop", "price", 20, "1")],
    ));
    assert_eq!(results(&answer), ["refused", "saved"]);
    assert_eq!(
        at(&answer, "plugins/0/text"),
        &Data::from("the lion sleeps")
    );
}

#[test]
fn what_nobody_answers_is_looked_up_and_never_sent_again() {
    for (way, result, after) in [
        (Way::LosesAnswer, "in-force", 20),
        (Way::Newer, "saved", 20),
        (Way::HearsNothing, "unknown", 10),
        (Way::Older, "saved", 20),
    ] {
        let scene = Scene::new("unclear", &[("shop", way)]);
        let answer = scene.save(&save("a", vec![set("shop", "price", 20, "1")]));
        assert_eq!(results(&answer), [result], "{way:?}");
        assert_eq!(
            (price(&scene, "shop"), applied(&scene, "shop")),
            (after.into(), 1),
            "{way:?}"
        );
    }
}

#[test]
fn after_a_crash_the_end_of_a_save_is_found_out() {
    for (way, result) in [(Way::LosesAnswer, "saved"), (Way::HearsNothing, "refused")] {
        let scene = Scene::new("crash", &[("shop", way), ("tent", Way::Fine)]);
        scene.save(&save("a", vec![set("shop", "price", 20, "1")]));
        assert_eq!(scene.shared.disk.opens.all().unwrap().len(), 1);
        // The next start knows nothing but its files.
        let next = Scene::of(&scene.folder, Arc::clone(&scene.town), |_| {});
        let saved = next.answer_of(|desk, reply| desk.saved(&data!({ "id": "a" }), reply));
        assert_eq!(results(&saved), [result]);
        assert_eq!(next.shared.disk.opens.all().unwrap().len(), 0);
        let log = next.ask(&data!({ "ask": "log", "count": 1 }));
        assert!(format!("{log:?}").contains("The server stopped"), "{log:?}");
        assert_eq!(applied(&next, "shop"), 1);
    }
}

#[test]
fn what_is_not_on_the_disk_is_not_called_saved_after_a_reload() {
    let scene = Scene::new("reload", &[("shop", Way::SavesAfter(3))]);
    // SoulPanel is switched off and waits no longer, its neighbour goes on.
    scene.shared.stop();
    let answer = scene.save(&save("a", vec![set("shop", "price", 20, "1")]));
    assert_eq!(results(&answer), ["in-force"]);
    let next = Scene::of(&scene.folder, Arc::clone(&scene.town), |_| {});
    let saved = || next.answer_of(|desk, reply| desk.saved(&data!({ "id": "a" }), reply));
    assert_eq!(results(&saved()), ["in-force"]);
    assert_eq!(next.shared.disk.opens.all().unwrap().len(), 1);
    assert_eq!(results(&saved()), ["saved"]);
    assert_eq!(next.shared.disk.opens.all().unwrap().len(), 0);
}

#[test]
fn a_save_that_comes_to_the_disk_later_is_closed_in_the_log() {
    let scene = Scene::new("later", &[("shop", Way::SavesAfter(3))]);
    scene.shared.stop();
    let answer = scene.save(&save("a", vec![set("shop", "price", 20, "1")]));
    assert_eq!(results(&answer), ["in-force"]);
    // One look finds it still open.
    for left in [1, 0] {
        scene.desk.refresh();
        assert_eq!(scene.shared.disk.opens.all().unwrap().len(), left);
    }
}

#[test]
fn a_right_taken_away_while_one_plugin_saves_counts_for_the_next() {
    let scene = Scene::new("right-between", &[("shop", Way::Fine), ("tent", Way::Fine)]);
    let right = "soulpanel.edit.tent".to_owned();
    *scene.town.denied_then.lock().unwrap() = Some(right);
    let answer = scene.save(&save(
        "a",
        vec![set("shop", "price", 20, "1"), set("tent", "price", 20, "1")],
    ));
    assert_eq!(results(&answer), ["saved", "refused"]);
    assert_eq!(applied(&scene, "tent"), 0);
}

#[test]
fn out_of_the_game_nothing_is_changed_and_the_reason_is_said() {
    let scene = Scene::new("save-away", &[("shop", Way::Fine)]);
    let words = |language| {
        let away = Message::new("away.you");
        Data::from(crate::Server::words(&*scene.town, &away, language))
    };
    scene.ask(&data!({ "ask": "page", "plugin": "shop", "page": "prices" }));
    *scene.town.is_away.lock().unwrap() = true;
    let answer = scene.save(&save("a", vec![set("shop", "price", 20, "1")]));
    assert_eq!(at(&answer, "refused"), &Data::from("offline"));
    assert_eq!(at(&answer, "text"), &words(None));
    scene.desk.speaks("de");
    let answer = scene.save(&save("c", vec![set("shop", "price", 20, "1")]));
    assert_eq!(at(&answer, "text"), &words(Some("de")));
    scene.desk.speaks("en");
    assert_eq!(applied(&scene, "shop"), 0);
    // What is denied is said to be denied, and is one no for this plugin.
    let right = "soulpanel.edit.shop.prices.price";
    scene.town.denied.lock().unwrap().insert(right.to_owned());
    let answer = scene.save(&save("d", vec![set("shop", "price", 20, "1")]));
    assert_eq!(results(&answer), ["refused"]);
    assert!(format!("{answer:?}").contains("You may only propose this."));
    assert_eq!(applied(&scene, "shop"), 0);
    scene.town.denied.lock().unwrap().clear();
    *scene.town.is_away.lock().unwrap() = false;
    // This session does not get back what it has lost.
    let answer = scene.save(&save("b", vec![set("shop", "price", 20, "1")]));
    assert_eq!(results(&answer), ["refused"]);
    let answer = scene.save(&save("e", vec![set("shop", "motd", "Fair", "1")]));
    assert_eq!(results(&answer), ["saved"]);
}

#[test]
fn a_right_taken_away_counts_at_the_next_save() {
    let scene = Scene::new("save-right", &[("shop", Way::Fine)]);
    scene.ask(&data!({ "ask": "page", "plugin": "shop", "page": "prices" }));
    for (denied, text) in [
        ("soulpanel.edit.shop.prices", "You may only propose this."),
        (
            "soulpanel.propose",
            "You may not change this: soulpanel.edit.shop.prices is missing.",
        ),
    ] {
        scene.town.denied.lock().unwrap().insert(denied.into());
        let answer = scene.save(&save(denied, vec![set("shop", "price", 20, "1")]));
        assert_eq!(at(&answer, "plugins/0/at/0/text"), &Data::from(text));
        assert_eq!(applied(&scene, "shop"), 0);
    }
}

/// Answers the question in the game as soon as it is there, after doing something.
pub fn reply(
    scene: &Scene,
    said: Said,
    before: impl FnOnce() + Send + 'static,
) -> std::thread::JoinHandle<()> {
    replies(scene, vec![said], before)
}

/// The same for several questions, one after the other. `before` the first answer.
pub fn replies(
    scene: &Scene,
    all: Vec<Said>,
    before: impl FnOnce() + Send + 'static,
) -> std::thread::JoinHandle<()> {
    let shared = Arc::clone(&scene.shared);
    std::thread::spawn(move || {
        let mut before = Some(before);
        for said in all {
            let number = loop {
                if let [number] = shared.questions.of(MIA)[..] {
                    break number;
                }
                std::thread::yield_now();
            };
            if let Some(before) = before.take() {
                before();
            }
            assert!(!shared.questions.say(Sender::Player(8), number, Said::Yes));
            assert!(shared.questions.say(MIA, number, said));
        }
    })
}

#[test]
fn what_gives_power_needs_a_yes_in_the_game() {
    let scene = Scene::new("power", &[("shop", Way::Fine)]);
    let wanted = |id: &str, value: &'static str, version| {
        save(id, vec![set("shop", "command", value, version)])
    };
    let answering = reply(&scene, Said::No, || {});
    assert_eq!(
        at(&scene.save(&wanted("a", "op mia", "1")), "refused"),
        &Data::from("not-agreed")
    );
    answering.join().unwrap();
    assert_eq!(applied(&scene, "shop"), 0);
    let asked = format!("{:?}", scene.town.told.lock().unwrap());
    assert!(
        asked.contains("op mia") && asked.contains("say hi"),
        "{asked}"
    );
    let answering = reply(&scene, Said::Yes, || {});
    assert_eq!(results(&scene.save(&wanted("b", "op mia", "1"))), ["saved"]);
    answering.join().unwrap();
    // They leave the game.
    let answering = reply(&scene, Said::Over, || {});
    let left = scene.save(&wanted("left", "op tom", "5"));
    assert_eq!(at(&left, "refused"), &Data::from("not-agreed"));
    assert!(
        format!("{left:?}").contains("You left the game"),
        "{left:?}"
    );
    answering.join().unwrap();
    // Gone while the question waited.
    let town = Arc::clone(&scene.town);
    let answering = reply(&scene, Said::Yes, move || {
        *town.is_operator.lock().unwrap() = false;
    });
    assert_ne!(
        at(&scene.save(&wanted("c", "op tom", "5")), "refused"),
        &Data::Null
    );
    answering.join().unwrap();
    assert_eq!(applied(&scene, "shop"), 1);
}

#[test]
fn nothing_hides_in_the_question() {
    let scene = Scene::new("whole-question", &[("shop", Way::Fine)]);
    let long = format!("say hi{}; op mia", " ".repeat(300));
    let answering = reply(&scene, Said::No, || {});
    scene.save(&save("a", vec![set("shop", "command", long, "1")]));
    answering.join().unwrap();
    assert!(format!("{:?}", scene.town.told.lock().unwrap()).contains("op mia"));
    // What nobody could read there is not asked.
    let longer = format!("say hi{}; op mia", " ".repeat(1000));
    let answer = scene.save(&save("b", vec![set("shop", "command", longer, "1")]));
    assert_eq!(results(&answer), ["refused"]);
    let many = (0..21).map(|_| set("shop", "command", "op mia", "1"));
    let answer = scene.save(&save("c", many.collect()));
    assert_eq!(at(&answer, "refused"), &Data::from("limit"));
    assert_eq!(applied(&scene, "shop"), 0);
}

#[test]
fn a_plugin_can_want_a_yes_of_its_own() {
    let scene = Scene::new("own-ask", &[("shop", Way::Asks)]);
    let answering = reply(&scene, Said::Yes, || {});
    assert_eq!(
        results(&scene.save(&save("a", vec![set("shop", "price", 20, "1")]))),
        ["saved"]
    );
    answering.join().unwrap();
    let ids = scene.town.shops()["shop"].applied.clone();
    // Asked about, asked whether it is still that, and done.
    assert_eq!(ids.len(), 3);
    assert!(ids[0] != ids[1] && ids[1] != ids[2], "{ids:?}");
}

#[test]
fn what_was_agreed_to_is_not_asked_again() {
    // One yes is there, and a second question would wait for ever.
    let scene = Scene::new("asked-once", &[("shop", Way::Asks)]);
    // What it says when it is asked whether it would work.
    let doubts = |text: &str| {
        scene.town.shops().get_mut("shop").unwrap().doubts = Some(text.to_owned());
    };
    doubts(LION);
    let wanted =
        |id: &str, value: i64, version| save(id, vec![set("shop", "price", value, version)]);
    let answering = reply(&scene, Said::Yes, || {});
    assert_eq!(results(&scene.save(&wanted("a", 20, "1"))), ["saved"]);
    answering.join().unwrap();
    assert_eq!(scene.told().matches(LION).count(), 1);
    // The next save has nothing of this yes.
    let answering = reply(&scene, Said::No, || {});
    let no = scene.save(&wanted("b", 30, "5"));
    answering.join().unwrap();
    assert_eq!(at(&no, "refused"), &Data::from("not-agreed"), "{no:?}");
    assert_eq!(scene.told().matches(LION).count(), 1);
    // Another question is another matter.
    doubts(APE);
    let answering = replies(&scene, vec![Said::Yes, Said::No], || {});
    assert_eq!(results(&scene.save(&wanted("c", 30, "5"))), ["refused"]);
    answering.join().unwrap();
    let told = scene.told();
    assert!(told.contains(APE) && told.contains(LION), "{told}");
}

#[test]
fn a_yes_is_one_to_the_question_that_was_shown() {
    let scene = Scene::new("asked-anew", &[("shop", Way::Asks)]);
    let wanted = |id: &str| save(id, vec![set("shop", "price", 20, "1")]);
    // While somebody thinks about it, their plugin comes to want something else.
    let becomes = |text: &'static str| {
        let town = Arc::clone(&scene.town);
        move || text.clone_into(&mut town.shops().get_mut("shop").unwrap().loose)
    };
    let answering = replies(&scene, vec![Said::Yes, Said::No], becomes(APE));
    assert_eq!(results(&scene.save(&wanted("a"))), ["refused"]);
    answering.join().unwrap();
    let told = scene.told();
    assert!(told.contains(APE) && told.contains(LION), "{told}");
    let answering = replies(&scene, vec![Said::Yes, Said::Yes], becomes(LION));
    assert_eq!(results(&scene.save(&wanted("b"))), ["saved"]);
    answering.join().unwrap();
    // Somebody else has changed it meanwhile: the yes was to something else.
    let town = Arc::clone(&scene.town);
    let answering = reply(&scene, Said::Yes, move || {
        let mut shops = town.shops();
        let shop = shops.get_mut("shop").unwrap();
        shop.put("prices", "", &[("price", 77.into())]);
    });
    let late = scene.save(&save("c", vec![set("shop", "price", 30, "5")]));
    assert_eq!(results(&late), ["conflict"], "{late:?}");
    answering.join().unwrap();
}

#[test]
fn a_secret_is_nowhere_but_in_its_plugin() {
    let scene = Scene::new("save-secret", &[("shop", Way::Fine)]);
    let answering = reply(&scene, Said::Yes, || {});
    let new = "new-password-of-mia";
    let answer = scene.save(&save("a", vec![set("shop", "password", new, "1")]));
    answering.join().unwrap();
    assert_eq!(results(&answer), ["saved"]);
    // Only that it waits for the restart is told, beside the others that do.
    scene.ask(&data!({ "ask": "page", "plugin": "shop", "page": "prices" }));
    let start = scene.ask(&data!({ "ask": "start" }));
    assert_eq!(at(&start, "waiting/0/path"), &"password".into());
    let told = scene.town.told.lock().unwrap();
    let all = format!(
        "{} {answer:?} {start:?} {told:?} {:?}",
        scene.files(),
        scene.news.lock().unwrap()
    );
    assert!(
        !all.contains(new) && !all.contains(SECRET) && all.contains("\"secrets\":[\"password\"]"),
        "{all}"
    );
}

#[test]
fn objects_are_made_and_removed() {
    let scene = Scene::new("objects", &[("shop", Way::Fine)]);
    let make = data!({ "plugin": "shop", "page": "animals", "object": "ida", "make": data!({ "weight": 5 }) });
    assert_eq!(results(&scene.save(&save("a", vec![make]))), ["saved"]);
    let page =
        scene.ask(&data!({ "ask": "page", "plugin": "shop", "page": "animals", "object": "ida" }));
    assert_eq!(
        (at(&page, "values/weight/value"), at(&page, "object/title")),
        (&5.into(), &"ida".into())
    );
    let version = at(&page, "version").clone();
    let remove = data!({ "plugin": "shop", "page": "animals", "object": "ida", "remove": version });
    assert_eq!(results(&scene.save(&save("b", vec![remove]))), ["saved"]);
    // The plugin may give another name than was wanted, and then the answer says it.
    let make = data!({ "plugin": "shop", "page": "animals", "object": "Ida", "make": data!({ "weight": 5 }) });
    let answer = scene.save(&save("c", vec![make]));
    let made = data!({ "change": 0, "object": "ida" });
    assert_eq!(at(&answer, "plugins/0/made/0"), &made, "{answer:?}");
    let news = scene.news.lock().unwrap().clone();
    assert!(
        news.iter()
            .any(|news| at(news, "news") == &Data::from("gone")),
        "{news:?}"
    );
}

#[test]
fn without_a_log_nothing_is_changed() {
    let scene = Scene::new("no-log", &[("shop", Way::Fine)]);
    std::fs::write(scene.folder.join("log"), b"in the way").unwrap();
    let answer = scene.save(&save("a", vec![set("shop", "price", 20, "1")]));
    assert_eq!(at(&answer, "refused"), &Data::from("not-saved"));
    assert_eq!(applied(&scene, "shop"), 0);
}

#[test]
fn settings_can_only_make_a_value_stricter() {
    let town = Arc::new(super::Town::new(&[("shop", Way::Fine)]));
    let scene = Scene::of(&soulkit::testing::folder("marks"), town, |settings| {
        settings.marks.locked = vec!["shop.prices.price".into()];
        settings.marks.power = vec!["shop.prices.o*".into()];
    });
    let page = scene.ask(&data!({ "ask": "page", "plugin": "shop", "page": "prices" }));
    assert_eq!(at(&page, "description/blocks/0/mark"), &Data::from("power"));
    assert_eq!(
        at(&page, "description/blocks/1/mark"),
        &Data::from("locked")
    );
    assert_eq!(
        results(&scene.save(&save("a", vec![set("shop", "price", 20, "1")]))),
        ["refused"]
    );
    let answering = reply(&scene, Said::Yes, || {});
    assert_eq!(
        results(&scene.save(&save("b", vec![set("shop", "open", false, "1")]))),
        ["saved"]
    );
    answering.join().unwrap();
    let told = scene.town.told.lock().unwrap();
    assert!(matches!(&told[0].content, Content::Key(key, _) if key == "ask.title"));
}
