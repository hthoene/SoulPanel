//! Files into a plugin and out of it. Every one is hostile (specification 12.3).

use std::collections::BTreeMap;

use soulkit_api::panel::{Block, Mark};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;

use super::shop::{LIST, Way};
use super::{Scene, answer_of, at};
use crate::Desk;
use crate::data::{digest_of, hex};

const SEES: &str = "soulpanel.see.shop";
const BRINGS: &str = "soulpanel.import.shop";
const TAKES: &str = "soulpanel.export.shop";

fn scene(name: &str) -> Scene {
    let scene = Scene::new(name, &[("shop", Way::Fine)]);
    let mut shops = scene.town.shops();
    let shop = shops.get_mut("shop").unwrap();
    shop.files = Some(BTreeMap::new());
    shop.more = vec![
        Block::import("load", "Load", ["csv"], 1 << 20).mark(Mark::Normal),
        Block::export("save", "Save").mark(Mark::Normal),
        Block::button("feed", "Feed").mark(Mark::Normal),
    ];
    drop(shops);
    scene
}

fn step(ask: &str, id: &str, more: Data) -> Data {
    let mut all = data!({ "ask": ask, "id": id });
    if let (Data::Fields(all), Data::Fields(more)) = (&mut all, more) {
        all.extend(more);
    }
    all
}

fn begin(id: &str, name: &str, bytes: i64) -> Data {
    let place = data!({
        "plugin": "shop", "page": "prices", "block": "load", "name": name, "bytes": bytes
    });
    step("import", id, place)
}

fn piece(id: &str, at: i64, bytes: &[u8]) -> Data {
    step(
        "import",
        id,
        data!({ "at": at, "piece": Data::Bytes(bytes.to_vec()) }),
    )
}

fn end(id: &str, content: &[u8]) -> Data {
    let sum = hex(&digest_of(content));
    step("import", id, data!({ "checksum": sum }))
}

fn confirm(id: &str, file: &str) -> Data {
    let button = data!({ "plugin": "shop", "page": "prices", "button": "load", "file": file });
    step("do", id, button)
}

fn cancel(ask: &str, id: &str) -> Data {
    step(ask, id, data!({ "cancel": true }))
}

/// Brings a small file as far as its preview.
fn bring(desk: &Desk, id: &str, content: &[u8]) -> Data {
    let bytes = i64::try_from(content.len()).unwrap();
    assert_eq!(
        desk.answer(&begin(id, "list.csv", bytes)),
        data!({ "at": 0 })
    );
    assert_eq!(desk.answer(&piece(id, 0, content)), data!({ "at": bytes }));
    desk.answer(&end(id, content))
}

/// How many files the shop holds.
fn held(scene: &Scene) -> usize {
    scene.town.shops()["shop"].files.as_ref().unwrap().len()
}

#[test]
fn a_file_comes_in_pieces_and_does_something_once_somebody_has_agreed() {
    let scene = scene("files-in");
    let content = [&vec![b'a'; 65_536][..], b"very-hidden"].concat();
    let bytes = i64::try_from(content.len()).unwrap();
    let start = begin("f", "list.csv", bytes);
    assert_eq!(scene.ask(&start), data!({ "at": 0 }));
    let first = piece("f", 0, &content[..65_536]);
    assert_eq!(scene.ask(&first), data!({ "at": 65_536 }));
    // The answer was lost, and the connection with it: they go on from what is there.
    assert_eq!(scene.ask(&first), data!({ "at": 65_536 }));
    assert_eq!(scene.ask(&start), data!({ "at": 65_536 }));
    assert_eq!(scene.ask(&end("f", &content)), data!({ "at": 65_536 }));
    // Nothing is agreed to that nobody has seen.
    let early = scene.save(&confirm("a", "f"));
    assert_eq!(at(&early, "refused"), &"invalid".into(), "{early:?}");
    let last = piece("f", 65_536, &content[65_536..]);
    assert_eq!(scene.ask(&last), data!({ "at": bytes }));
    let seen = scene.ask(&end("f", &content));
    assert_eq!(at(&seen, "preview/text"), &"65547 bytes".into(), "{seen:?}");
    assert_eq!(at(&seen, "preview/mark"), &"normal".into());
    assert_eq!(at(&seen, "preview/blocks/0/id"), &"more".into());
    let done = scene.save(&confirm("b", "f"));
    assert_eq!(
        at(&done, "done/text"),
        &"The animals are fed.".into(),
        "{done:?}"
    );
    // The shop knows it by another number than the browser.
    let pressed = scene.town.shops()["shop"].pressed.clone();
    let file = pressed[0].file.clone().unwrap();
    assert_ne!(file, "f");
    assert_eq!(pressed.len(), 1);
    let kept = scene.town.shops()["shop"].files.as_ref().unwrap()[&file].clone();
    assert_eq!((kept.said.name.as_str(), kept.came), ("list.csv", content));
    // The same again gets the same answer, and the file is used up.
    assert_eq!(scene.save(&confirm("b", "f")), done);
    let again = scene.save(&confirm("c", "f"));
    assert_eq!(at(&again, "refused"), &"not-found".into());
    let files = scene.files();
    assert!(
        files.contains("list.csv, 65,547 bytes") && !files.contains("very-hidden"),
        "{files}"
    );
}

#[test]
fn a_hostile_file_goes_no_further() {
    let scene = scene("files-hostile");
    let refused = |question: &Data| {
        let answer = scene.ask(question);
        let Data::Text(word) = at(&answer, "refused").clone() else {
            panic!("{answer:?}")
        };
        word
    };
    let long = format!("{}.csv", "a".repeat(300));
    for (name, bytes) in [
        ("run.sh", 10),
        ("list.csv.exe", 10),
        (".csv", 10),
        ("", 10),
        (&long, 10),
        ("list.csv", 0),
        ("list.csv", -1),
        ("list.csv", (1 << 20) + 1),
        ("list.csv", i64::MAX),
    ] {
        assert_eq!(refused(&begin("f", name, bytes)), "invalid", "{name}");
    }
    assert_eq!(held(&scene), 0);
    // A name is a text to show, and nothing is hidden in it.
    scene.ask(&begin("n", "../../\u{202e}ops\n.csv", 5));
    let files = scene.town.shops()["shop"].files.clone().unwrap();
    assert_eq!(files.values().next().unwrap().said.name, "../../ops.csv");
    // More than was said, and a piece that is too large.
    assert_eq!(refused(&piece("n", 0, b"123456")), "invalid");
    assert_eq!(held(&scene), 0);
    assert_eq!(refused(&piece("n", 0, b"1")), "not-found");
    scene.ask(&begin("p", "list.csv", 100_000));
    assert_eq!(refused(&piece("p", 0, &vec![0; 65_537])), "invalid");
    scene.ask(&begin("q", "list.csv", 100_000));
    assert_eq!(
        refused(&step("import", "q", data!({ "piece": "text" }))),
        "not-understood"
    );
    assert_eq!(held(&scene), 0);
    // Damaged on its way.
    scene.ask(&begin("s", "list.csv", 3));
    scene.ask(&piece("s", 0, b"abc"));
    assert_eq!(refused(&end("s", b"abd")), "invalid");
    assert_eq!(held(&scene), 0);
    assert_eq!(refused(&begin("", "list.csv", 5)), "not-understood");
    // Not of the kind, or not there.
    for block in ["save", "feed", "none"] {
        let mut wrong = begin("w", "list.csv", 5);
        if let Data::Fields(wrong) = &mut wrong {
            wrong.insert("block".into(), block.into());
        }
        assert_eq!(refused(&wrong), "not-found", "{block}");
    }
    let mut plain = confirm("x", "f");
    if let Data::Fields(plain) = &mut plain {
        plain.remove("file");
    }
    assert_eq!(at(&scene.save(&plain), "refused"), &"invalid".into());
    assert_eq!(scene.town.shops()["shop"].pressed.len(), 0);
}

#[test]
fn a_session_brings_one_file_at_a_time_and_leaves_none_behind() {
    let scene = scene("files-one");
    scene.ask(&begin("f", "list.csv", 10));
    scene.ask(&piece("f", 0, b"12345"));
    let busy = scene.ask(&begin("g", "other.csv", 10));
    assert_eq!(at(&busy, "refused"), &"busy".into(), "{busy:?}");
    assert_eq!(at(&busy, "running/id"), &"f".into());
    assert_eq!(at(&busy, "running/at"), &5.into());
    // The number of one file is not that of another, and nobody else's.
    let other = scene.ask(&begin("f", "other.csv", 10));
    assert_eq!(at(&other, "refused"), &"invalid".into());
    let player = scene.joins(8, None);
    let theirs = player.answer(&piece("f", 5, b"12345"));
    assert_eq!(at(&theirs, "refused"), &"not-found".into());
    assert_eq!(
        player.answer(&begin("f", "list.csv", 10)),
        data!({ "at": 0 })
    );
    assert_eq!(held(&scene), 2);
    assert_eq!(scene.ask(&cancel("import", "f")), data!({}));
    assert_eq!(held(&scene), 1);
    assert_eq!(scene.ask(&begin("g", "other.csv", 10)), data!({ "at": 0 }));
    // With the session its file goes, too.
    scene.desk.close();
    scene.desk.forget_files();
    player.forget_files();
    assert_eq!(held(&scene), 0);
}

#[test]
fn files_have_limits_of_the_server() {
    let scene = scene("files-limits");
    let settings = &scene.shared.settings;
    settings.change(|all| (all.files.most_mb, all.files.per_day_mb) = (1, 1));
    let more = Block::import("load", "Load", ["csv"], 5 << 20).mark(Mark::Normal);
    scene.town.shops().get_mut("shop").unwrap().more = vec![more];
    let large = scene.ask(&begin("f", "list.csv", (1 << 20) + 1));
    assert_eq!(at(&large, "refused"), &"invalid".into());
    let bytes = vec![0; 65_536];
    let whole = |id: &str| {
        scene.ask(&begin(id, "list.csv", 1 << 20));
        let mut came = (0..16).map(|part| scene.ask(&piece(id, part * 65_536, &bytes)));
        came.find(|answer| at(answer, "refused") != &Data::Null)
    };
    assert_eq!(whole("a"), None);
    scene.ask(&cancel("import", "a"));
    let full = whole("b").unwrap();
    assert_eq!(at(&full, "refused"), &"limit".into(), "{full:?}");
    settings.change(|all| all.files.enabled = false);
    let off = scene.ask(&piece("b", 0, &bytes));
    assert_eq!(at(&off, "refused"), &"off".into());
    let start = scene.ask(&data!({ "ask": "start" }));
    assert_eq!(at(&start, "files"), &Data::Null);
}

#[test]
fn each_piece_needs_the_right() {
    let scene = scene("files-rights");
    let word = |answer: &Data| at(answer, "refused").clone();
    let sees = scene.joins(8, Some(&[SEES, "soulpanel.do.shop"]));
    let page = data!({ "ask": "page", "plugin": "shop", "page": "prices" });
    let page = format!("{:?}", sees.answer(&page));
    assert!(page.contains("soulpanel.import.shop.prices.load"), "{page}");
    assert!(page.contains("soulpanel.export.shop.prices.save"), "{page}");
    assert_eq!(
        word(&sees.answer(&begin("f", "list.csv", 5))),
        "not-allowed".into()
    );
    // Whoever may not see the page does not learn that it takes files.
    let blind = scene.joins(9, Some(&[BRINGS]));
    assert_eq!(
        word(&blind.answer(&begin("f", "list.csv", 5))),
        "not-found".into()
    );
    assert_eq!(held(&scene), 0);
    let brings = scene.joins(10, Some(&[SEES, BRINGS]));
    assert_eq!(
        brings.answer(&begin("f", "list.csv", 5)),
        data!({ "at": 0 })
    );
    assert_eq!(brings.answer(&piece("f", 0, b"123")), data!({ "at": 3 }));
    // The right is gone in the middle of it, and the file with it.
    let load = "soulpanel.import.shop.prices.load".to_owned();
    scene
        .town
        .others
        .lock()
        .unwrap()
        .get_mut(&10)
        .unwrap()
        .denied
        .push(load);
    assert_eq!(
        word(&brings.answer(&piece("f", 3, b"45"))),
        "not-allowed".into()
    );
    assert_eq!(held(&scene), 0);
}

#[test]
fn a_file_with_power_is_asked_about_in_the_game() {
    let scene = scene("files-power");
    let seen = bring(&scene.desk, "f", b"/op Tom");
    assert_eq!(at(&seen, "preview/mark"), &"power".into(), "{seen:?}");
    let answering = super::saves::reply(&scene, crate::ask::Said::No, || {});
    let no = scene.save(&confirm("a", "f"));
    answering.join().unwrap();
    assert!(at(&no, "refused") != &Data::Null, "{no:?}");
    let told = scene.told_in_english();
    assert!(told.contains("list.csv, 7 bytes: 7 bytes"), "{told}");
    // Nothing was done, so they can think again.
    let answering = super::saves::reply(&scene, crate::ask::Said::Yes, || {});
    let yes = scene.save(&confirm("b", "f"));
    answering.join().unwrap();
    assert!(at(&yes, "done") != &Data::Null, "{yes:?}");
    // The block alone gives none, so it is the file that needs the right.
    let brings = scene.joins(8, Some(&[SEES, BRINGS]));
    bring(&brings, "f", b"/op Tom");
    let no = answer_of(&brings, |desk, reply| desk.save(&confirm("c", "f"), reply));
    assert_eq!(at(&no, "refused"), &"not-allowed".into(), "{no:?}");
    assert!(
        format!("{no:?}").contains("soulpanel.power.shop.prices.load"),
        "{no:?}"
    );
    brings.answer(&cancel("import", "f"));
    bring(&brings, "g", b"harmless");
    let yes = answer_of(&brings, |desk, reply| desk.save(&confirm("d", "g"), reply));
    assert!(at(&yes, "done") != &Data::Null, "{yes:?}");
}

#[test]
fn what_a_plugin_says_of_a_file_is_agreed_to_once() {
    let scene = scene("files-once");
    let becomes = |text: &str| {
        let mut shops = scene.town.shops();
        let shop = shops.get_mut("shop").unwrap();
        (shop.way, shop.loose) = (Way::Asks, text.to_owned());
    };
    // The question had this already, with the file.
    becomes("7 bytes");
    bring(&scene.desk, "f", b"/op Tom");
    let answering = super::saves::reply(&scene, crate::ask::Said::Yes, || {});
    let yes = scene.save(&confirm("a", "f"));
    answering.join().unwrap();
    assert!(at(&yes, "done") != &Data::Null, "{yes:?}");
    // Another question, and another file with the same one.
    becomes("9 bytes");
    bring(&scene.desk, "g", b"/op Tom");
    let all = vec![crate::ask::Said::Yes, crate::ask::Said::No];
    let answering = super::saves::replies(&scene, all, || {});
    let no = scene.save(&confirm("b", "g"));
    answering.join().unwrap();
    assert_eq!(at(&no, "refused"), &"not-agreed".into(), "{no:?}");
    // What was only seen in the browser is no yes in the game.
    becomes("8 bytes");
    bring(&scene.desk, "h", b"harmless");
    let answering = super::saves::reply(&scene, crate::ask::Said::No, || {});
    let no = scene.save(&confirm("c", "h"));
    answering.join().unwrap();
    assert_eq!(at(&no, "refused"), &"not-agreed".into(), "{no:?}");
}

#[test]
fn what_was_seen_of_a_file_is_not_agreed_to_for_another_one() {
    let scene = scene("files-lost");
    let seen = bring(&scene.desk, "f", b"harmless");
    assert_eq!(at(&seen, "preview/mark"), &"normal".into(), "{seen:?}");
    // The plugin was loaded anew, or nobody has asked for the file in an hour.
    let forget = || {
        let mut shops = scene.town.shops();
        shops.get_mut("shop").unwrap().files = Some(BTreeMap::new());
    };
    forget();
    let again = scene.ask(&begin("f", "list.csv", 8));
    assert_eq!(at(&again, "refused"), &"not-found".into(), "{again:?}");
    let done = scene.save(&confirm("a", "f"));
    assert_eq!(at(&done, "refused"), &"not-found".into(), "{done:?}");
    assert_eq!(held(&scene), 0);
    let seen = bring(&scene.desk, "f", b"/op Tom.");
    assert_eq!(at(&seen, "preview/mark"), &"power".into(), "{seen:?}");
}

#[test]
fn a_file_goes_out_in_pieces_to_whoever_may_see_all_of_it() {
    let scene = scene("files-out");
    let place = data!({ "plugin": "shop", "page": "prices", "block": "save" });
    let start = step("export", "f", place);
    let fetch = |desk: &Desk| {
        assert_eq!(desk.answer(&start), data!({}));
        let mut all = Vec::<u8>::new();
        loop {
            let from = i64::try_from(all.len()).unwrap();
            let answer = desk.answer(&step("export", "f", data!({ "at": from })));
            let Data::Bytes(piece) = at(&answer, "piece") else {
                panic!("{answer:?}")
            };
            all.extend(piece);
            assert_eq!(at(&answer, "file/name"), &"../list.csv".into());
            if at(&answer, "file/bytes") == &i64::try_from(all.len()).unwrap().into() {
                return (all, at(&answer, "file/checksum").clone());
            }
        }
    };
    let (all, sum) = fetch(&scene.desk);
    assert_eq!(all, LIST);
    assert_eq!(sum, hex(&digest_of(LIST)).into());
    let files = scene.files();
    assert_eq!(files.matches("a file was taken out").count(), 1, "{files}");
    // The visitors are private, and nobody knows what of them is in the file.
    let takes = scene.joins(8, Some(&[SEES, TAKES]));
    let no = takes.answer(&start);
    assert!(
        format!("{no:?}").contains("soulpanel.private.shop"),
        "{no:?}"
    );
    let sees_all = scene.joins(9, Some(&[SEES, TAKES, "soulpanel.private.shop"]));
    assert_eq!(fetch(&sees_all).0, LIST);
}

#[test]
fn a_plugin_that_passes_no_files_on_says_so() {
    let scene = scene("files-old");
    scene.town.shops().get_mut("shop").unwrap().files = None;
    let no = scene.ask(&begin("f", "list.csv", 5));
    assert_eq!(at(&no, "refused"), &"off".into(), "{no:?}");
    let fed = scene.save(&step(
        "do",
        "a",
        data!({ "plugin": "shop", "page": "prices", "button": "feed" }),
    ));
    assert!(at(&fed, "done") != &Data::Null, "{fed:?}");
}
