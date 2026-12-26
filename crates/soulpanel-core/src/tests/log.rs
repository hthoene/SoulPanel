//! What the log has, and who may read it.

use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;

use super::shop::Way;
use super::{Scene, at, save, set};

fn log(count: i64) -> Data {
    data!({ "ask": "log", "count": count })
}

fn texts(answer: &Data) -> Vec<String> {
    let Data::List(all) = at(answer, "log") else {
        panic!("{answer:?}")
    };
    let text = |line: &Data| match at(line, "text") {
        Data::Text(text) => text.clone(),
        other => panic!("{other:?}"),
    };
    all.iter().map(text).collect()
}

#[test]
fn others_are_read_only_with_the_right_and_only_where_one_sees() {
    let scene = Scene::new("log-others", &[("shop", Way::Fine), ("tent", Way::Fine)]);
    scene.save(&save("a", vec![set("shop", "price", 20, "1")]));
    scene.save(&save("b", vec![set("tent", "price", 13, "1")]));
    let sees = ["soulpanel.see.shop", "soulpanel.log"];
    let with = scene.joins(8, Some(&sees)).answer(&log(9));
    assert_eq!(texts(&with), ["shop: saved"]);
    assert_eq!(at(&with, "log/0/person"), &"Mia".into());
    assert_eq!(at(&with, "log/0/detail"), &"Price: 10 → 20".into());
    let without = scene.joins(9, Some(&sees[..1])).answer(&log(9));
    assert_eq!(texts(&without), Vec::<String>::new());
    // Without the value itself only that something was changed.
    let partly = ["soulpanel.see.shop", "soulpanel.log"];
    let desk = scene.joins(10, Some(&partly));
    let mut others = scene.town.others.lock().unwrap();
    let denied = &mut others.get_mut(&10).unwrap().denied;
    denied.push("soulpanel.see.shop.prices.price".into());
    drop(others);
    let answer = desk.answer(&log(9));
    assert_eq!(texts(&answer), ["shop: saved"]);
    assert_eq!(at(&answer, "log/0/detail"), &Data::Null);
    // One's own, also what was refused.
    let own = scene.ask(&log(9));
    assert_eq!(texts(&own), ["tent: refused", "shop: saved"]);
    assert_eq!(at(&own, "log/0/kind"), &"refusal".into());
    // What tells something about people needs its own right.
    let visitors = data!({ "plugin": "shop", "page": "prices", "add": data!({ "visitors": vec![Data::from("tom")] }) });
    scene.save(&save("c", vec![visitors]));
    let answer = scene.joins(8, Some(&sees)).answer(&log(1));
    assert_eq!(at(&answer, "log/0/detail"), &Data::Null);
}

#[test]
fn it_is_read_page_by_page_and_searched() {
    let scene = Scene::new("log-pages", &[("shop", Way::Fine), ("tent", Way::Fine)]);
    for (id, plugin, price) in [("a", "shop", 20), ("b", "tent", 30), ("c", "tent", 13)] {
        scene.save(&save(id, vec![set(plugin, "price", price, "1")]));
    }
    let mut question = log(1);
    let mut all = Vec::new();
    loop {
        let answer = scene.ask(&question);
        all.extend(texts(&answer));
        let more = at(&answer, "more").clone();
        if more == Data::Null {
            break;
        }
        question = data!({ "ask": "log", "count": 1, "before": more });
    }
    assert_eq!(all, ["tent: refused", "tent: saved", "shop: saved"]);
    let only = |wanted: Data| {
        let question = data!({ "ask": "log", "count": 9, "where": wanted });
        texts(&scene.ask(&question))
    };
    assert_eq!(
        only(data!({ "plugin": "tent", "kind": "change" })),
        ["tent: saved"]
    );
    assert_eq!(only(data!({ "person": "tom" })), Vec::<String>::new());
    assert_eq!(only(data!({ "to": 5 })), Vec::<String>::new());
    let found = scene.ask(&data!({ "ask": "log", "count": 9, "search": "→ 30" }));
    assert_eq!(texts(&found), ["tent: saved"]);
}

#[test]
fn it_can_leave_out_values_and_speak_on_the_console() {
    let scene = Scene::new("log-values", &[("shop", Way::Fine)]);
    let change = |settings: &mut crate::settings::Settings| {
        settings.log.values = false;
        settings.log.also_console = true;
    };
    assert_eq!(scene.shared.settings.change(change).len(), 0);
    scene.save(&save("a", vec![set("shop", "motd", "Welcome", "1")]));
    scene.save(&save("b", vec![set("shop", "price", 13, "1")]));
    let files = std::fs::read_dir(scene.folder.join("log")).unwrap();
    let files = files.map(|file| std::fs::read_to_string(file.unwrap().path()).unwrap());
    let files: String = files.collect();
    assert!(
        files.contains("Greeting") && !files.contains("Welcome"),
        "{files}"
    );
    assert!(!files.contains("13,") && !files.contains("= 13"), "{files}");
    let noted = scene.town.noted.lock().unwrap().join("\n");
    assert!(noted.contains("Mia · shop: saved · Greeting"), "{noted}");
}
