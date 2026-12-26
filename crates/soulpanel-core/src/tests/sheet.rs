//! All settings as one text.

use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;

use super::shop::{SECRET, Way};
use super::{Scene, at, save};

fn scene(name: &str) -> Scene {
    let scene = Scene::new(name, &[("shop", Way::Fine)]);
    scene.town.shops().get_mut("shop").unwrap().has_settings = true;
    scene
}

fn sheet(text: Option<&str>) -> Data {
    let mut all = data!({ "ask": "settings", "plugin": "shop" });
    if let (Data::Fields(all), Some(text)) = (&mut all, text) {
        all.insert("text".into(), text.into());
    }
    all
}

fn exported(scene: &Scene) -> String {
    match at(&scene.ask(&sheet(None)), "text") {
        Data::Text(text) => text.clone(),
        other => panic!("{other:?}"),
    }
}

/// The changes as a browser saves them.
fn changes(compared: &Data) -> Vec<Data> {
    let Data::List(all) = at(compared, "changes") else {
        panic!("{compared:?}")
    };
    let one = |one: &Data| {
        let part = |name: &str| at(one, name).clone();
        let path = || match part("path") {
            Data::Text(path) => path,
            other => panic!("{other:?}"),
        };
        let (name, what) = match part("verb") {
            Data::Text(verb) if verb == "set" => {
                let set = data!({ "value": part("value"), "version": part("version") });
                (verb, Data::Fields([(path(), set)].into()))
            }
            Data::Text(verb) if verb == "unset" => {
                (verb, Data::Fields([(path(), part("version"))].into()))
            }
            Data::Text(verb) => (verb, part("value")),
            other => panic!("{other:?}"),
        };
        let mut change = data!({ "plugin": part("plugin"), "page": part("page") });
        if let Data::Fields(change) = &mut change {
            change.insert(name, what);
            if part("object") != Data::Null {
                change.insert("object".into(), part("object"));
            }
        }
        change
    };
    all.iter().map(one).collect()
}

#[test]
fn all_settings_go_out_without_secrets_and_come_in_as_ordinary_changes() {
    let from = scene("sheet-from");
    let answer = from.ask(&sheet(None));
    assert_eq!(
        at(&answer, "name"),
        &"shop-settings.json".into(),
        "{answer:?}"
    );
    assert_eq!(at(&answer, "left/0/path"), &"password".into(), "{answer:?}");
    let text = exported(&from);
    assert!(
        text.contains("\"motd\": \"Hello\"") && !text.contains(SECRET),
        "{text}"
    );
    // Nothing is different on the server it comes from.
    let same = from.ask(&sheet(Some(&text)));
    assert_eq!(at(&same, "changes"), &Data::List(Vec::new()), "{same:?}");
    assert_eq!(at(&same, "left"), &Data::List(Vec::new()), "{same:?}");

    let to = scene("sheet-to");
    let mut shops = to.town.shops();
    let shop = shops.get_mut("shop").unwrap();
    shop.put("prices", "", &[("price", 50.into())]);
    shop.places.remove(&("animals".into(), "leo".into()));
    drop(shops);
    let compared = to.ask(&sheet(Some(&text)));
    assert_eq!(
        at(&compared, "changes/0/path"),
        &"price".into(),
        "{compared:?}"
    );
    assert_eq!(at(&compared, "changes/0/now"), &50.into());
    assert_eq!(at(&compared, "changes/0/value"), &10.into());
    assert_eq!(at(&compared, "changes/0/where"), &"shop · Prices".into());
    assert_eq!(at(&compared, "changes/1/verb"), &"make".into());
    assert_eq!(at(&compared, "changes/1/object"), &"leo".into());
    // Nothing has changed until it is saved.
    assert_eq!(to.town.shops()["shop"].applied.len(), 0);
    let saved = to.save(&save("a", changes(&compared)));
    assert_eq!(super::results(&saved), ["saved"], "{saved:?}");
    let same = to.ask(&sheet(Some(&text)));
    assert_eq!(at(&same, "changes"), &Data::List(Vec::new()), "{same:?}");
}

#[test]
fn a_text_that_is_none_or_wants_too_much_is_said_so() {
    let scene = scene("sheet-wrong");
    let huge = " ".repeat((512 << 10) + 1);
    let deep = "[".repeat(100_000);
    for (text, word) in [
        ("", "invalid"),
        ("rm -rf", "invalid"),
        (&deep, "invalid"),
        ("[]", "invalid"),
        (
            r#"{"soulpanel": 1, "plugin": "zoo", "pages": {}}"#,
            "invalid",
        ),
        (
            r#"{"soulpanel": 2, "plugin": "shop", "pages": {}}"#,
            "invalid",
        ),
        (r#"{"soulpanel": 1, "plugin": "shop"}"#, "invalid"),
        (&huge, "limit"),
    ] {
        let answer = scene.ask(&sheet(Some(text)));
        assert_eq!(at(&answer, "refused"), &word.into(), "{answer:?}");
    }
    let text = r#"{"soulpanel": 1, "plugin": "shop", "pages": {
        "none": {"values": {}},
        "prices": {"values": {"price": 500, "no-such": 1, "password": "x", "motd": null, "open": 1}},
        "animals": {"objects": {"leo": 5, "../max": {"weight": 70}}}
    }}"#;
    let answer = scene.ask(&sheet(Some(text)));
    let Data::List(left) = at(&answer, "left") else {
        panic!("{answer:?}")
    };
    let of: Vec<_> = left
        .iter()
        .map(|one| (at(one, "page"), at(one, "path")))
        .collect();
    let prices = Data::from("prices");
    for path in ["price", "no-such", "password", "open"] {
        assert!(of.contains(&(&prices, &path.into())), "{path}: {answer:?}");
    }
    assert_eq!(left.len(), 6, "{answer:?}");
    // What is left out of a text on purpose is taken away, and another name is another animal.
    let verbs = ["changes/0/verb", "changes/1/verb"].map(|path| at(&answer, path).clone());
    assert!(
        verbs.contains(&"unset".into()) && verbs.contains(&"make".into()),
        "{answer:?}"
    );
}

#[test]
fn settings_as_a_text_need_their_rights() {
    let scene = scene("sheet-rights");
    let text = exported(&scene);
    let sees = scene.joins(8, Some(&["soulpanel.see.shop"]));
    assert_eq!(
        at(&sees.answer(&sheet(None)), "refused"),
        &"not-found".into()
    );
    let compared = sees.answer(&sheet(Some(&text)));
    assert_eq!(
        at(&compared, "changes"),
        &Data::List(Vec::new()),
        "{compared:?}"
    );
    assert!(
        format!("{compared:?}").contains("soulpanel.import.shop.prices"),
        "{compared:?}"
    );
    let start = data!({ "ask": "start" });
    assert_eq!(at(&sees.answer(&start), "plugins/0/settings"), &Data::Null);
    // Only what somebody may see is in it.
    let takes = scene.joins(
        9,
        Some(&["soulpanel.see.shop", "soulpanel.export.shop.prices"]),
    );
    let answer = takes.answer(&sheet(None));
    let Data::Text(text) = at(&answer, "text") else {
        panic!("{answer:?}")
    };
    assert!(
        text.contains("motd") && !text.contains("visitors"),
        "{text}"
    );
    assert!(!text.contains("animals"), "{text}");
    assert_eq!(
        at(&takes.answer(&start), "plugins/0/settings/0"),
        &"export".into()
    );
}
