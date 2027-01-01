use soulkit::command::Sender;
use soulkit_api::panel::{Block, Mark, Shape, Where};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;

use super::shop::{SECRET, Way};
use super::{Scene, at, owner};
use crate::{Desk, Guest, Offers, Owner, Scope};

fn prices() -> Data {
    data!({ "ask": "page", "plugin": "shop", "page": "prices" })
}

fn names(from: &Data) -> Vec<&str> {
    match from {
        Data::Fields(all) => all.keys().map(String::as_str).collect(),
        _ => Vec::new(),
    }
}

#[test]
fn the_start_names_what_there_is_and_who_does_not_answer() {
    let scene = Scene::new("start", &[("shop", Way::Fine), ("tent", Way::Sleeps)]);
    let start = scene.ask(&data!({ "ask": "start" }));
    assert_eq!(at(&start, "person"), &Data::from("Mia"));
    assert_eq!(at(&start, "plugins/0/pages/1/id"), &Data::from("animals"));
    assert_eq!(
        at(&start, "plugins/1/state"),
        &Data::from("It does not answer yet.")
    );
    let Data::Bytes(keep) = at(&start, "keep").clone() else {
        panic!("{start:?}")
    };
    assert_eq!(keep.len(), 32);
    // The next session of the same person finds what this one has kept, another person does not.
    let keep_of = |owner| {
        let start = scene.desk_of(owner).answer(&data!({ "ask": "start" }));
        at(&start, "keep").clone()
    };
    assert_eq!(keep_of(owner()), Data::Bytes(keep.clone()));
    let leo = Owner {
        who: Sender::Player(8),
        name: "Leo".into(),
        guest: None,
    };
    assert_ne!(keep_of(leo), Data::Bytes(keep.clone()));
    // Nor does a guest of theirs, or another guest.
    let guest = |name: &str| Owner {
        guest: Some(Guest {
            name: name.to_owned(),
            role: "admin".to_owned(),
        }),
        ..owner()
    };
    let lena = keep_of(guest("Lena"));
    assert_ne!(lena, Data::Bytes(keep));
    assert_ne!(lena, keep_of(guest("Tom")));
}

#[test]
fn a_plugin_that_was_late_once_comes_by_itself_and_stays() {
    let scene = Scene::new("slow", &[("shop", Way::Sleeps)]);
    let start = || scene.ask(&data!({ "ask": "start" }));
    let state = |start: &Data| at(start, "plugins/0/state").clone();
    let late = Data::from("It does not answer yet.");
    assert_eq!(state(&start()), late);
    let page = scene.ask(&prices());
    assert!(format!("{page:?}").contains("It does not answer yet."));
    assert!(scene.news.lock().unwrap().is_empty());

    // However often it was asked, the browser is told once.
    let free = || {
        let all = std::mem::take(&mut *scene.town.when_free.lock().unwrap());
        let count = all.len();
        for then in all {
            then();
        }
        (count, scene.news.lock().unwrap().drain(..).count())
    };
    assert_eq!(free(), (1, 1));
    // One that takes too long each time is not asked over and over.
    assert_eq!(state(&start()), late);
    assert_eq!(free(), (0, 0));

    scene.town.shops().get_mut("shop").unwrap().way = Way::Fine;
    assert_eq!(state(&start()), Data::Null);
    // What it has said holds while it is late again.
    scene.town.shops().get_mut("shop").unwrap().way = Way::Sleeps;
    let start = start();
    assert_eq!(state(&start), Data::Null);
    assert_eq!(at(&start, "plugins/0/pages/0/id"), &Data::from("prices"));
    assert_eq!(free(), (0, 0));
}

#[test]
fn plugins_on_the_last_draft_and_on_every_1_x_have_their_pages() {
    let all = [
        ("draft", (0, 2)),
        ("one", (1, 0)),
        ("seven", (1, 7)),
        ("two", (2, 0)),
    ];
    let scene = Scene::new("versions", &all.map(|(name, _)| (name, Way::Fine)));
    for (name, api) in all {
        scene.town.shops().get_mut(name).unwrap().api = api;
    }
    let start = scene.ask(&data!({ "ask": "start" }));
    let page = |plugin: &str| {
        let page = scene.ask(&data!({ "ask": "page", "plugin": plugin, "page": "prices" }));
        at(&page, "values/price/value").clone()
    };
    for (place, plugin) in ["draft", "one", "seven"].iter().enumerate() {
        assert_eq!(
            at(&start, &format!("plugins/{place}/id")),
            &Data::from(*plugin)
        );
        assert_eq!(at(&start, &format!("plugins/{place}/state")), &Data::Null);
        assert_eq!(page(plugin), Data::from(10), "{plugin}");
    }
    assert_eq!(at(&start, "plugins/3/pages/0"), &Data::Null);
    assert_eq!(
        at(&start, "plugins/3/state"),
        &Data::from("Its pages are newer than SoulPanel on this server. Update both.")
    );
    assert_eq!(page("two"), Data::Null);
}

#[test]
fn of_several_versions_the_newest_one_we_can_read_counts() {
    let offers = |plugin: &str, api| Offers {
        plugin: plugin.to_owned(),
        api,
        ..Offers::default()
    };
    let all = [
        ("b", (2, 0)),
        ("a", (0, 2)),
        ("a", (1, 0)),
        ("a", (2, 0)),
        ("b", (0, 3)),
    ];
    let all = all.map(|(plugin, api)| offers(plugin, api));
    assert_eq!(
        Offers::chosen(all.into()),
        [offers("a", (1, 0)), offers("b", (2, 0))]
    );
}

#[test]
fn a_page_has_its_values_but_never_a_secret() {
    let scene = Scene::new("page", &[("shop", Way::Fine)]);
    let page = scene.ask(&prices());
    assert_eq!(at(&page, "values/price/value"), &Data::from(10));
    assert_eq!(at(&page, "values/password/set"), &Data::Bool(true));
    assert_eq!(at(&page, "can"), &vec![Data::from("change")].into());
    assert!(!format!("{page:?}").contains(SECRET));
    // Who has the description already gets only the values.
    let mut again = prices();
    let Data::Fields(all) = &mut again else {
        unreachable!()
    };
    all.insert("have".into(), at(&page, "hash").clone());
    let again = scene.ask(&again);
    assert_eq!(
        (at(&again, "description"), at(&again, "hash")),
        (&Data::Null, at(&page, "hash"))
    );
    let gone = scene.ask(&data!({ "ask": "page", "plugin": "shop", "page": "cellar" }));
    assert_eq!(at(&gone, "refused"), &Data::from("not-found"));
}

#[test]
fn what_somebody_may_not_see_is_in_no_answer() {
    let scene = Scene::new("hidden", &[("shop", Way::Fine)]);
    scene.town.shops().get_mut("shop").unwrap().more = vec![
        // Hidden in what an older reader draws instead.
        Block::new("dial", "both").with("face", vec![data!({
            "kind": "field", "id": "x", "path": "price", "title": "Price again", "shape": data!({ "kind": "whole" })
        })]),
    ];
    let denied = ["soulpanel.see.shop.prices.price", "soulpanel.private"].map(str::to_owned);
    *scene.town.denied.lock().unwrap() = denied.into();
    let page = scene.ask(&prices());
    assert_eq!(
        names(at(&page, "values")),
        ["command", "motd", "open", "password"]
    );
    let text = format!("{page:?}");
    assert!(
        !text.contains("Price again")
            && !text.contains("\"price\"")
            && !text.contains("Visitors")
            && !text.contains("mia"),
        "{text}"
    );
    let hits = scene.ask(&data!({ "ask": "find", "text": "pri" }));
    assert_eq!(at(&hits, "hits/1"), &Data::Null, "{hits:?}");
    // The whole plugin.
    scene
        .town
        .denied
        .lock()
        .unwrap()
        .insert("soulpanel.see.shop".into());
    let start = scene.ask(&data!({ "ask": "start" }));
    assert_eq!(at(&start, "plugins"), &Data::List(vec![]));
    assert_eq!(
        at(&scene.ask(&prices()), "refused"),
        &Data::from("not-found")
    );
}

#[test]
fn what_a_later_version_says_arrives_whole_and_gives_no_right() {
    let scene = Scene::new("newer-page", &[("shop", Way::Fine)]);
    let shape = Shape::new("moon-phase").with("tides", 4);
    let strange = Block::field("moon", "Moon", shape)
        .mark(Mark::Other("holy".into()))
        .with("glow", vec![data!({ "at": 3 })]);
    let mut shops = scene.town.shops();
    let shop = shops.get_mut("shop").unwrap();
    shop.more = vec![strange];
    shop.put(
        "prices",
        "",
        &[("moon", data!({ "full": true, "new-part": 1 }))],
    );
    drop(shops);
    let page = scene.ask(&prices());
    let moon = at(&page, "description/blocks/6");
    assert_eq!(at(moon, "glow/0/at"), &Data::from(3));
    assert_eq!(at(moon, "shape/tides"), &Data::from(4));
    // A mark nobody knows counts as power, and the site is told so.
    assert_eq!(at(moon, "mark"), &Data::from("power"));
    assert_eq!(at(&page, "values/moon/value/new-part"), &Data::from(1));
}

#[test]
fn a_table_can_be_read_from_anywhere() {
    let scene = Scene::new("list", &[("shop", Way::Fine)]);
    let page = scene.ask(&data!({ "ask": "page", "plugin": "shop", "page": "animals" }));
    let rows = at(&page, "rows/all");
    // The place is no column, but animals are moved by it.
    let paths = vec![Data::from("weight"), "place".into()];
    assert_eq!(at(rows, "paths"), &paths.into());
    assert_ne!(at(rows, "rows/0/3/versions/1"), &Data::from("none"));
    assert_eq!(
        (at(rows, "rows/0/0"), at(rows, "rows/0/2/0")),
        (&"leo".into(), &190.into())
    );
    assert_eq!(
        (at(rows, "total"), at(rows, "more")),
        (&3.into(), &true.into())
    );
    let list = |from: i64| {
        let question = data!({
            "ask": "list", "plugin": "shop", "page": "animals", "block": "all", "from": from, "count": 2
        });
        scene.ask(&question)
    };
    let sorted = |path: &str| {
        let sort = data!([data!({ "path": path, "down": true })]);
        scene.ask(&data!({
            "ask": "list", "plugin": "shop", "page": "animals", "block": "all", "sort": sort
        }))
    };
    assert!(sorted("weight").field("rows").is_some());
    assert!(sorted("place").field("rows").is_none());
    // This plugin can only be read from the beginning.
    assert_eq!(at(&list(2), "rows/0/0"), &Data::from("tom"));
    assert_eq!(at(&list(1), "rows/0/0"), &Data::from("max"));
    assert_eq!(at(&list(9), "rows"), &Data::List(vec![]));
}

#[test]
fn a_change_nobody_tells_of_is_found_and_told_once() {
    let scene = Scene::new("look", &[("shop", Way::Fine)]);
    scene.ask(&prices());
    scene.ask(&data!({ "ask": "page", "plugin": "shop", "page": "animals" }));
    let told = || {
        scene.desk.refresh();
        let news = std::mem::take(&mut *scene.news.lock().unwrap());
        let one = |news: &Data| crate::data::text(news, "news").unwrap().to_owned();
        news.iter().map(one).collect::<Vec<_>>()
    };
    let nothing: [&str; 0] = [];
    assert_eq!(told(), nothing);
    let put = |page: &str, object: &str, path: &str, value: i64| {
        let mut shops = scene.town.shops();
        shops
            .get_mut("shop")
            .unwrap()
            .put(page, object, &[(path, value.into())]);
    };
    put("prices", "", "price", 99);
    assert_eq!(told(), ["changed"]);
    put("animals", "leo", "weight", 191);
    assert_eq!(told(), ["rows"]);
    assert_eq!(told(), nothing);
    // People put the animals in order, and this one may stand behind the rows that are compared.
    let news = data!({ "page": "animals", "object": "zoe" });
    scene.desk.changed("shop", &news);
    assert_eq!(told(), ["rows"]);
}

#[test]
fn out_of_the_game_pages_can_be_read_as_long_as_somebody_is_an_operator() {
    let scene = Scene::new("away", &[("shop", Way::Fine)]);
    let before = scene.ask(&prices());
    *scene.town.is_away.lock().unwrap() = true;
    assert_eq!(scene.ask(&prices()), before);
    *scene.town.is_operator.lock().unwrap() = false;
    assert_eq!(
        at(&scene.ask(&prices()), "refused"),
        &Data::from("not-found")
    );
    assert!(scene.desk.has_lost());
}

#[test]
fn a_table_is_filtered_by_a_value_or_by_what_lies_between() {
    let scene = Scene::new("between", &[("shop", Way::Fine)]);
    let list = |weight: Data| {
        let by = data!({ "weight": weight });
        scene.ask(&data!({ "ask": "list", "plugin": "shop", "page": "animals", "where": by }))
    };
    let between = |from, to| {
        let mut between = Where::new("weight");
        (between.from, between.to) = (from, to);
        between
    };
    for (wanted, by) in [
        (190.into(), Where::is("weight", 190)),
        (
            data!({ "from": 5, "to": 8.5 }),
            between(Some(5.0), Some(8.5)),
        ),
        (data!({ "to": 8 }), between(None, Some(8.0))),
    ] {
        assert_eq!(at(&list(wanted), "refused"), &Data::Null);
        assert_eq!(scene.town.shops()["shop"].listed, [by]);
    }
    assert_eq!(
        at(&list(data!({ "near": 5 })), "refused"),
        &"not-understood".into()
    );
}

#[test]
fn a_filter_does_not_tell_what_a_secret_is() {
    let scene = Scene::new("guess", &[("shop", Way::Fine)]);
    let filter = |path: &str| {
        let filter = Data::Fields([(path.to_owned(), Data::from(SECRET))].into());
        scene.ask(&data!({ "ask": "list", "plugin": "shop", "page": "prices", "where": filter }))
    };
    assert_eq!(at(&filter("motd"), "refused"), &Data::Null);
    assert_eq!(at(&filter("password"), "refused"), &Data::from("not-found"));
}

#[test]
fn the_log_shows_only_what_the_session_reaches() {
    let scene = Scene::new("log-scope", &[("shop", Way::Fine), ("tent", Way::Fine)]);
    let set = data!({ "price": data!({ "value": 20, "version": "1" }) });
    let change =
        |plugin: &'static str| data!({ "plugin": plugin, "page": "prices", "set": set.clone() });
    scene.save(&data!({ "id": "a", "changes": vec![change("shop"), change("tent")] }));
    let count = |scope: Scope| {
        let desk = Desk::new(scene.shared.clone(), 2, owner(), scope, Box::new(|_| {}));
        let Data::List(lines) = at(&desk.answer(&data!({ "ask": "log" })), "log").clone() else {
            unreachable!()
        };
        lines.len()
    };
    let only = |page: Option<&str>| Scope {
        plugin: Some("shop".into()),
        page: page.map(str::to_owned),
    };
    assert_eq!(count(Scope::default()), 2);
    assert_eq!((count(only(None)), count(only(Some("animals")))), (1, 0));
    let denied = "soulpanel.see.tent.prices".to_owned();
    scene.town.denied.lock().unwrap().insert(denied);
    assert_eq!(count(Scope::default()), 1);
}

#[test]
fn rows_with_people_bring_their_names() {
    let scene = Scene::new("rows-names", &[("shop", Way::Fine)]);
    let mia = "00000000-0000-0000-0000-000000000007";
    let mut shops = scene.town.shops();
    let shop = shops.get_mut("shop").unwrap();
    shop.has_keepers = true;
    shop.put(
        "animals",
        "leo",
        &[("keepers", vec![Data::from(mia)].into())],
    );
    drop(shops);
    let table = data!({ "ask": "page", "plugin": "shop", "page": "animals" });
    let answer = scene.ask(&table);
    let names = at(&answer, "rows/all/names");
    assert_eq!(at(names, mia), &"Mia".into(), "{answer:?}");
}
