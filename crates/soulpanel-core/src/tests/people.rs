//! What people with roles, and guests, get to see and may change.

use soulkit::message::Message;
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::data;

use super::shop::Way;
use super::{MIA, Scene, at, owner, results, save, set};
use crate::{Guest, Over, Owner};

fn page(name: &str) -> Data {
    data!({ "ask": "page", "plugin": "shop", "page": name })
}

fn animal(name: &str) -> Data {
    data!({ "ask": "page", "plugin": "shop", "page": "animals", "object": name })
}

fn guest(role: &str) -> Owner {
    let name = "Lena".to_owned();
    Owner {
        guest: Some(Guest {
            name,
            role: role.to_owned(),
        }),
        ..owner()
    }
}

/// Only the animals whose name begins with t, of leo, max and tom.
const CARER: &str = "[roles.carer]\nrights = ['see.shop.animals', 'edit.shop.animals', 'make.shop.animals', \
                     'remove.shop.animals']\nonly = { 'shop.animals' = ['t*'] }\n";

fn carer(name: &str) -> Scene {
    let scene = Scene::new(name, &[("shop", Way::Fine)]);
    scene.only(&["soulpanel.role.carer"], CARER);
    scene
}

#[test]
fn values_to_filter_by_are_proposed_to_whoever_sees_every_object() {
    let scene = Scene::of(
        &soulkit::testing::folder("proposed"),
        std::sync::Arc::new(super::shop::Town::new(&[("shop", Way::Fine)])),
        |settings| settings.marks.locked = vec!["shop.animals.*".into()],
    );
    let options = |path: &str| {
        let question = data!({ "ask": "options", "plugin": "shop", "page": "animals", "path": path, "text": "" });
        scene.desk_of(owner()).answer(&question)
    };
    assert_eq!(at(&options("weight"), "options/0/value"), &Data::from(190));
    // Nobody can change it, and no table is filtered by it.
    assert_eq!(at(&options("place"), "options"), &Data::Null);
    scene.only(&["soulpanel.role.carer"], CARER);
    assert_eq!(at(&options("weight"), "options"), &Data::Null);
}

#[test]
fn what_somebody_may_not_see_answers_like_what_there_is_not() {
    let scene = carer("not-there");
    let desk = scene.desk_of(owner());
    let ask = |question: Data| desk.answer(&question);
    // A page and an object there are, and those there are not.
    assert_eq!(ask(page("prices")), ask(page("cellar")));
    let plugin = |name: &str| data!({ "ask": "page", "plugin": name, "page": "prices" });
    assert_eq!(ask(plugin("shop")), ask(plugin("market")));
    assert_eq!(ask(animal("leo")), ask(animal("unicorn")));
    assert_eq!(ask(animal("leo")), ask(animal("tiger")));
    let options = |page: &str| {
        ask(
            data!({ "ask": "options", "plugin": "shop", "page": page, "path": "price", "text": "" }),
        )
    };
    assert_eq!(options("prices"), options("cellar"));
    let tried = |id: &str, page: &str, object: Option<&str>| {
        let mut change = data!({ "plugin": "shop", "page": page, "set": data!({ "x": data!({ "value": 1, "version": "1" }) }) });
        if let (Data::Fields(change), Some(object)) = (&mut change, object) {
            change.insert("object".into(), object.into());
        }
        let (send, take) = std::sync::mpsc::channel();
        desk.save(
            &save(id, vec![change]),
            Box::new(move |answer| send.send(answer).unwrap()),
        );
        take.recv().unwrap()
    };
    assert_eq!(tried("a", "prices", None), tried("b", "cellar", None));
    assert_eq!(
        tried("c", "animals", Some("leo")),
        tried("d", "animals", Some("unicorn"))
    );
    // Whether its plugin answers tells nothing either.
    let start = || at(&ask(data!({ "ask": "start" })), "plugins").clone();
    let before = start();
    scene.town.shops().get_mut("shop").unwrap().way = Way::Sleeps;
    assert_eq!(ask(page("prices")), ask(page("cellar")));
    assert_eq!(start(), before);
}

#[test]
fn of_a_limited_role_only_its_objects_are_there() {
    let scene = carer("limited");
    let desk = scene.desk_of(owner());
    let start = desk.answer(&data!({ "ask": "start" }));
    assert_eq!(
        (at(&start, "role"), at(&start, "plugins/0/pages/1")),
        (&"carer".into(), &Data::Null)
    );
    assert_eq!(at(&start, "may"), &vec![Data::from("sessions")].into());
    let rows = desk.answer(&page("animals"));
    let rows = at(&rows, "rows/all");
    assert_eq!(
        (at(rows, "rows/0/0"), at(rows, "rows/1")),
        (&"tom".into(), &Data::Null)
    );
    assert_eq!(
        (at(rows, "total"), at(rows, "more")),
        (&1.into(), &false.into())
    );
    // A search tells nothing about the others.
    let list = |search: &str| {
        let question =
            data!({ "ask": "list", "plugin": "shop", "page": "animals", "search": search });
        at(&desk.answer(&question), "total").clone()
    };
    assert_eq!((list("tom"), list("leo")), (1.into(), 0.into()));

    let one = |name: &str, more: (&str, Data)| {
        let mut change = data!({ "plugin": "shop", "page": "animals", "object": name });
        let Data::Fields(all) = &mut change else {
            unreachable!()
        };
        all.insert(more.0.into(), more.1);
        change
    };
    let change = |change: Data| {
        let (send, take) = std::sync::mpsc::channel();
        let id = format!("{change:?}").len().to_string();
        desk.save(
            &save(&id, vec![change]),
            Box::new(move |answer| send.send(answer).unwrap()),
        );
        results(&take.recv().unwrap())
    };
    let weight = || data!({ "weight": 5 });
    assert_eq!(change(one("tina", ("make", weight()))), ["saved"]);
    // Nothing is made or moved out of the limit, not even without saying its name.
    assert_eq!(change(one("berta", ("make", weight()))), ["refused"]);
    let nameless = data!({ "plugin": "shop", "page": "animals", "make": weight() });
    assert_eq!(change(nameless), ["refused"]);
    assert_eq!(change(one("leo", ("remove", "2".into()))), ["refused"]);
    let set = data!({ "weight": data!({ "value": 9, "version": "4" }) });
    assert_eq!(change(one("tom", ("set", set))), ["saved"]);
    assert_eq!(scene.town.shops()["shop"].places.len(), 5);
}

#[test]
fn a_button_for_several_objects_keeps_to_the_limit_of_a_role() {
    let scene = carer("limited-chosen");
    let role = CARER.replace("'edit.shop.animals'", "'do.shop.animals'");
    scene.only(&["soulpanel.role.carer"], &role);
    scene.town.shops().get_mut("shop").unwrap().is_newer = true;
    let desk = scene.desk_of(owner());
    // Its version comes with a row although nothing else of it may be changed.
    let rows = desk.answer(&page("animals"));
    let row = at(&rows, "rows/all/rows/0");
    let version = at(row, "3/version");
    assert_eq!((at(row, "0"), version), (&"tom".into(), &"4".into()));
    let press = |id: &str, names: &[&str]| {
        let one = |name: &&str| data!({ "object": *name, "version": "4" });
        let objects: Vec<_> = names.iter().map(one).collect();
        let question = data!({
            "ask": "do", "id": id, "plugin": "shop", "page": "animals", "button": "weigh",
            "objects": objects
        });
        super::answer_of(&desk, |desk, reply| desk.save(&question, reply))
    };
    let answer = press("a", &["max", "tom", "nobody"]);
    // What there is and may not be seen looks like what there is not.
    let hidden = |at_: &str| at(&answer, at_).clone();
    assert_eq!(
        hidden("done/objects/0/refused"),
        "not-found".into(),
        "{answer:?}"
    );
    assert_eq!(hidden("done/objects/0/text"), hidden("done/objects/2/text"));
    assert_eq!(hidden("done/objects/1/refused"), Data::Null, "{answer:?}");
    let shops = scene.town.shops();
    let pressed = shops["shop"].pressed[0].objects.clone().unwrap();
    assert_eq!((pressed.len(), &*pressed[0].object), (1, "tom"));
    drop(shops);
    // With nobody left their plugin is not asked at all.
    press("b", &["max"]);
    assert_eq!(scene.town.shops()["shop"].pressed.len(), 1);
}

#[test]
fn a_column_of_some_objects_shows_nothing_of_the_others() {
    let scene = Scene::new("column", &[("shop", Way::Fine)]);
    let roles = "[roles.a]\nrights = ['see.shop.animals', '-see.shop.animals.weight']\n\
                 [roles.b]\nrights = ['see.shop.animals.weight']\nonly = { 'shop.animals' = ['tom'] }";
    scene.only(&["soulpanel.role.a", "soulpanel.role.b"], roles);
    let desk = scene.desk_of(owner());
    let list = |more: (&str, Data)| {
        let mut question =
            data!({ "ask": "list", "plugin": "shop", "page": "animals", "count": 9 });
        let Data::Fields(all) = &mut question else {
            unreachable!()
        };
        all.insert(more.0.into(), more.1);
        desk.answer(&question)
    };
    let rows = list(("search", "".into()));
    let weights: Vec<_> = (0..3)
        .map(|row| at(&rows, &format!("rows/{row}/2/0")).clone())
        .collect();
    assert_eq!(weights, [Data::Null, Data::Null, 200.into()]);
    // To sort or to filter by it would tell it all the same.
    let sorted = list(("sort", data!([data!({ "path": "weight" })])));
    let filtered = list(("where", data!({ "weight": 190 })));
    assert_eq!(
        (at(&sorted, "refused"), at(&filtered, "refused")),
        (&"not-found".into(), &"not-found".into())
    );
}

#[test]
fn a_right_that_comes_while_the_session_is_open_does_not_count() {
    let scene = Scene::new("gains", &[("shop", Way::Fine)]);
    scene.only(&["soulpanel.see"], "");
    let desk = scene.desk_of(owner());
    let new = [
        "soulpanel.edit",
        "soulpanel.private",
        "soulpanel.role.admin",
    ];
    scene
        .town
        .allowed
        .lock()
        .unwrap()
        .extend(new.map(str::to_owned));
    desk.freeze();
    let prices = desk.answer(&page("prices"));
    assert_eq!(at(&prices, "can"), &Data::List(vec![]));
    assert_eq!(at(&prices, "values/visitors"), &Data::Null);
    // It counts with the next link, and what goes away counts at once.
    assert_ne!(
        at(&scene.desk_of(owner()).answer(&page("prices")), "can"),
        &Data::List(vec![])
    );
    scene.town.allowed.lock().unwrap().remove("soulpanel.see");
    assert!(desk.has_lost());
    assert_eq!(
        at(&desk.answer(&page("prices")), "refused"),
        &Data::from("not-found")
    );
}

#[test]
fn a_guest_has_what_the_role_and_the_inviter_have_now() {
    let scene = Scene::new("guest", &[("shop", Way::Fine)]);
    let roles = "[roles.shop]\nrights = ['see.shop', 'edit.shop.prices']";
    std::fs::write(scene.folder.join("roles.toml"), roles).unwrap();
    scene.shared.read_roles().unwrap();
    let desk = scene.desk_of(guest("shop"));
    let start = desk.answer(&data!({ "ask": "start" }));
    assert_eq!(
        (at(&start, "person"), at(&start, "role")),
        (&"Lena".into(), &"shop".into())
    );
    assert_eq!(at(&start, "may"), &Data::List(vec![]));
    let prices = desk.answer(&page("prices"));
    assert_eq!(at(&prices, "values/visitors"), &Data::Null);
    assert_eq!(at(&prices, "can"), &vec![Data::from("change")].into());
    // Not to be changed: the role lacks `power`.
    let missing = at(&prices, "description/blocks/3/missing");
    assert_eq!(missing, &Data::from("soulpanel.power.shop.prices.command"));
    // The inviter loses it, so the guest does.
    scene
        .town
        .denied
        .lock()
        .unwrap()
        .insert("soulpanel.edit.shop".into());
    let (send, take) = std::sync::mpsc::channel();
    let wanted = save("a", vec![set("shop", "price", 20, "1")]);
    desk.save(&wanted, Box::new(move |answer| send.send(answer).unwrap()));
    assert_eq!(results(&take.recv().unwrap()), ["refused"]);
    // Not even while the inviter is away, and what nobody denies is refused for that.
    *scene.town.is_away.lock().unwrap() = true;
    let (send, take) = std::sync::mpsc::channel();
    let wanted = save("b", vec![set("shop", "price", 20, "1")]);
    desk.save(&wanted, Box::new(move |answer| send.send(answer).unwrap()));
    assert_eq!(results(&take.recv().unwrap()), ["refused"]);
    scene.town.denied.lock().unwrap().clear();
    let desk = scene.desk_of(guest("shop"));
    let (send, take) = std::sync::mpsc::channel();
    desk.save(&wanted, Box::new(move |answer| send.send(answer).unwrap()));
    let answer = take.recv().unwrap();
    assert_eq!(at(&answer, "refused"), &Data::from("offline"));
    let inviter =
        crate::Server::words(&*scene.town, &Message::new("away.inviter").arg("Mia"), None);
    assert_eq!(at(&answer, "text"), &Data::from(inviter));
    *scene.town.is_away.lock().unwrap() = false;
    scene
        .town
        .denied
        .lock()
        .unwrap()
        .insert("soulpanel.invite".into());
    assert!(desk.has_lost());
    assert_eq!(desk.owner().who, MIA);
}

#[test]
fn everybody_sees_and_ends_their_own_sessions_and_others_only_with_the_right() {
    let scene = Scene::new("list", &[("shop", Way::Fine)]);
    scene.only(&["soulpanel.see"], "");
    let ended = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let tom = Owner {
        who: soulkit::command::Sender::Player(9),
        name: "Tom".into(),
        guest: None,
    };
    for (number, owner) in [(2, owner()), (3, guest("look")), (4, tom)] {
        let ended = std::sync::Arc::clone(&ended);
        let listed = crate::Listed {
            number,
            owner,
            since: 5,
            browser: None,
        };
        let end = Box::new(move |over| ended.lock().unwrap().push((number, over)));
        let entered = scene
            .shared
            .sessions
            .enter(listed, None, end, Box::new(|_| {}));
        entered.unwrap();
    }
    let ask = |desk: &crate::Desk| {
        let Data::List(all) = at(&desk.answer(&data!({ "ask": "sessions" })), "sessions").clone()
        else {
            return Vec::new();
        };
        let names = all.iter().map(|one| at(one, "person").clone());
        names.collect()
    };
    let end = |desk: &crate::Desk, number: i64| {
        at(
            &desk.answer(&data!({ "ask": "end-session", "session": number })),
            "refused",
        )
        .clone()
    };
    let desk = scene.desk_of(owner());
    assert_eq!(ask(&desk), ["Mia".into(), "Lena".into()]);
    // Tom's is answered like one there is not.
    assert_eq!(
        desk.answer(&data!({ "ask": "end-session", "session": 4 })),
        desk.answer(&data!({ "ask": "end-session", "session": 40 }))
    );
    assert_eq!(end(&desk, 3), Data::Null);
    // A guest learns nothing of it.
    let lena = scene.desk_of(guest("look"));
    assert_eq!((ask(&lena), end(&lena, 2)), (vec![], "not-found".into()));
    let right = "soulpanel.sessions.others".to_owned();
    scene.town.allowed.lock().unwrap().insert(right);
    let desk = scene.desk_of(owner());
    assert_eq!(ask(&desk), ["Mia".into(), "Tom".into()]);
    assert_eq!((end(&desk, 4), end(&desk, 2)), (Data::Null, Data::Null));

    assert_eq!(
        *ended.lock().unwrap(),
        [(3, Over::Game), (4, Over::Game), (2, Over::Browser)]
    );
}

#[test]
fn a_role_is_given_only_by_somebody_who_has_all_of_it() {
    let scene = carer("gives");
    let roles = format!(
        "{CARER}[roles.less]\nrights = ['see.shop.animals']\nonly = {{ 'shop.animals' = ['tom', 'ti*'] }}\n\
         [roles.all]\nrights = ['see.shop.animals', 'edit.shop']"
    );
    scene.only(&["soulpanel.role.carer", "soulpanel.invite"], &roles);
    let desk = scene.desk_of(owner());
    let lacks = |role: &str| desk.lacks(scene.shared.roles().get(role).unwrap()).unwrap();
    assert_eq!((lacks("carer"), lacks("less")), (vec![], vec![]));
    let edit = "soulpanel.edit.shop.";
    assert_eq!(
        lacks("all"),
        [
            (format!("{edit}animals"), vec!["t*".to_owned()]),
            (format!("{edit}prices"), vec![]),
            (
                "soulpanel.see.shop.animals".to_owned(),
                vec!["t*".to_owned()]
            ),
        ]
    );
    assert_eq!(lacks("admin")[0].0, "soulpanel.approve.shop.animals");
    // Nobody who is not in the game invites anybody.
    *scene.town.is_away.lock().unwrap() = true;
    assert!(
        desk.lacks(scene.shared.roles().get("less").unwrap())
            .is_err()
    );
}
