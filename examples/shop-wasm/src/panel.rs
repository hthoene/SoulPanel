//! The pages of the shop.

use std::sync::Arc;

use soulkit::config::Current;
use soulkit_api::panel::{Choice, Mark, Noun, Options, Shape};
use soulkit_api::{Reason, Refused};
use soulkit_server::Soon;
use soulkit_server::panel::{Ask, Found, No, Objects, Pages, Panel, Settings, Step, Table};

use crate::state::{Category, Item, State};

/// The most objects of a page, so that the memory stays bounded.
const MOST: usize = 10_000;

struct Categories(Arc<State>);

struct Items(Arc<State>);

pub fn pages(settings: &Arc<Current<crate::Settings>>, state: &Arc<State>) -> Pages {
    let place = Shape::whole(0, 10_000);
    let categories = Table::new(
        "categories",
        "Categories",
        Arc::new(Categories(Arc::clone(state))),
    )
    .noun(
        Noun::new("category", "categories"),
        "There are no categories.",
    )
    .mark(&Mark::Normal, ["title", "place"])
    .field("title", |block| {
        block.with("shape", Shape::text(1, Some(32)))
    })
    .field("place", |block| block.with("shape", place.clone()))
    .order("place", None)
    .can_make(Mark::Normal)
    .can_remove("Only an empty category can go.");
    let from = Arc::clone(state);
    let items = Table::new("items", "Items", Arc::new(Items(Arc::clone(state))))
        .noun(Noun::new("item", "items"), "Nothing is for sale.")
        .mark(&Mark::Normal, ["category", "price", "place"])
        .filters(["category", "price"])
        .options("category", move |ask| categories_like(&from, ask))
        .field("price", |block| {
            block
                .with("shape", Shape::decimal(0.01, 1_000_000.0).decimals(2))
                .unit("coins")
        })
        .field("place", |block| block.with("shape", place.clone()))
        .order("place", Some("category"))
        .can_make(Mark::Normal)
        .can_remove("Nobody can buy or sell it any more.");
    Panel::new("shop-wasm")
        .settings(Settings::new("shop", "Shop", settings))
        .table(categories)
        .table(items)
        .pages()
}

fn categories_like(state: &State, ask: &Options) -> Vec<Choice> {
    let text = ask.text.as_deref().unwrap_or_default().to_lowercase();
    let goods = state.goods();
    let found = goods.categories.iter().filter(|(name, category)| {
        name.contains(&text) || category.title.to_lowercase().contains(&text)
    });
    found
        .map(|(name, category)| Choice::new(name).title(&category.title))
        .collect()
}

/// Rules for new names, and for how many there are.
fn check_new<O: soulkit_api::Fields + Clone + Send + Sync + 'static>(
    step: &Step<O>,
    there: usize,
) -> Result<(), No> {
    let new = step.wanted().iter().filter(|ready| ready.before.is_none());
    for ready in new.clone() {
        let fits = |letter: char| {
            letter.is_ascii_lowercase() || letter.is_ascii_digit() || "_-".contains(letter)
        };
        if ready.name.is_empty() || ready.name.len() > 64 || !ready.name.chars().all(fits) {
            return Err(step
                .refuse(ready, "", "a name has 1 to 64 of a-z, 0-9, - and _")
                .into());
        }
    }
    if there + new.count() > MOST {
        return Err(Refused::new(Reason::Limit, format!("There are at most {MOST}.")).into());
    }
    Ok(())
}

impl Objects for Categories {
    type Object = Category;

    fn list(&self, ask: &Ask) -> Found<Category> {
        let mut all: Vec<_> = self.0.goods().categories.clone().into_iter().collect();
        all.sort_by_key(|(_, category)| category.place);
        ask.find(all)
    }

    fn get(&self, name: &str) -> Option<Category> {
        self.0.goods().categories.get(name).cloned()
    }

    fn apply(&self, step: &mut Step<Category>) -> Result<(), No> {
        let mut goods = self.0.goods();
        step.compare(|name| goods.categories.get(name).cloned())?;
        check_new(step, goods.categories.len())?;
        // The same request may have moved or removed items before.
        let earlier = step.earlier::<Item>("items");
        for gone in step.wanted().iter().filter(|ready| ready.after.is_none()) {
            let stay = goods
                .items
                .iter()
                .filter(|(name, _)| !earlier.contains_key(*name));
            let planned = earlier
                .iter()
                .filter_map(|(name, item)| Some((name, item.as_ref()?)));
            if let Some((item, _)) = stay
                .chain(planned)
                .find(|(_, item)| item.category == gone.name)
            {
                return Err(step
                    .refuse(gone, "", format!("{item} is still in it"))
                    .into());
            }
        }
        for ready in step.take() {
            match ready.after {
                Some(after) => goods.categories.insert(ready.name, after),
                None => goods.categories.remove(&ready.name),
            };
        }
        Ok(())
    }

    fn saving(&self) -> Option<&Soon> {
        Some(&self.0.saving)
    }

    fn title(&self, _: &str, category: &Category) -> Option<String> {
        Some(category.title.clone())
    }
}

impl Objects for Items {
    type Object = Item;

    fn list(&self, ask: &Ask) -> Found<Item> {
        let mut all: Vec<_> = {
            let goods = self.0.goods();
            let place = |item: &Item| {
                goods
                    .categories
                    .get(&item.category)
                    .map(|category| category.place)
            };
            goods
                .items
                .iter()
                .map(|(name, item)| (place(item), name.clone(), item.clone()))
                .collect()
        };
        // As the shop shows them: by category, then by their own place.
        all.sort_by(|(a, _, one), (b, _, other)| {
            (a, &one.category, one.place).cmp(&(b, &other.category, other.place))
        });
        ask.find(all.into_iter().map(|(_, name, item)| (name, item)))
    }

    fn get(&self, name: &str) -> Option<Item> {
        self.0.goods().items.get(name).cloned()
    }

    fn apply(&self, step: &mut Step<Item>) -> Result<(), No> {
        let mut goods = self.0.goods();
        step.compare(|name| goods.items.get(name).cloned())?;
        check_new(step, goods.items.len())?;
        // The same request may have made or removed a category before.
        let earlier = step.earlier::<Category>("categories");
        for ready in step.wanted() {
            let Some(item) = &ready.after else { continue };
            let there = match earlier.get(&item.category) {
                Some(category) => category.is_some(),
                None => goods.categories.contains_key(&item.category),
            };
            if !there {
                return Err(step
                    .refuse(ready, "category", "there is no such category")
                    .into());
            }
        }
        for ready in step.take() {
            match ready.after {
                Some(after) => goods.items.insert(ready.name, after),
                None => goods.items.remove(&ready.name),
            };
        }
        Ok(())
    }

    fn saving(&self) -> Option<&Soon> {
        Some(&self.0.saving)
    }
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    use soulkit::testing::folder;
    use soulkit_api::panel::Owner;
    use soulkit_api::panel::testing::Trial;
    use soulkit_api::sdk::calls::Data;
    use soulkit_api::sdk::data;

    use super::*;

    /// The shop as it runs on a server, which can be stopped and started again.
    struct Shop {
        folder: PathBuf,
        runs: Mutex<(Pages, Arc<State>)>,
    }

    fn start(folder: &Path) -> (Pages, Arc<State>) {
        let (settings, problems) = Current::open(folder.join("config.toml"));
        assert!(problems.is_empty(), "{problems:?}");
        let state = Arc::new(State::open(folder.join("shop.json")).unwrap());
        (pages(&Arc::new(settings), &state), state)
    }

    impl Shop {
        fn new(name: &str) -> Self {
            let folder = folder(name);
            let runs = Mutex::new(start(&folder));
            Self { folder, runs }
        }

        fn save(&self) {
            self.runs.lock().unwrap().1.saving.finish();
        }

        fn restart(&self) {
            self.save();
            *self.runs.lock().unwrap() = start(&self.folder);
        }

        fn apply(&self, id: &str, changes: Data) -> Data {
            self.answer("apply", &data!({ "id": id, "changes": changes }))
        }

        fn names(&self, page: &str) -> Vec<String> {
            let rows: Vec<Data> = self
                .answer("list", &data!({ "page": page }))
                .get("rows")
                .unwrap();
            rows.iter().map(|row| row.get("object").unwrap()).collect()
        }
    }

    impl Owner for Shop {
        fn answer(&self, function: &str, request: &Data) -> Data {
            let pages = self.runs.lock().unwrap().0.clone();
            pages.answer(function, request)
        }

        fn has(&self, function: &str) -> bool {
            self.runs.lock().unwrap().0.has(function)
        }
    }

    #[test]
    fn the_shop_keeps_to_the_interface() {
        let shop = Shop::new("shop-trial");
        let config = shop.folder.join("config.toml");
        let tried = Trial::new(&shop)
            .settled(|| shop.save())
            .full_disk(|full| {
                let mut may = std::fs::metadata(&shop.folder).unwrap().permissions();
                may.set_readonly(full);
                std::fs::set_permissions(&shop.folder, may).unwrap();
            })
            .restarted(|| shop.restart())
            .by_hand("shop", None, "tax", || {
                let text = std::fs::read_to_string(&config).unwrap();
                std::fs::write(&config, text.replace("tax = 0.0", "tax = 12.5")).unwrap();
            })
            .value("category", "food")
            .run();
        assert_eq!((tried.pages, tried.objects), (3, 2), "{tried:?}");
    }

    #[test]
    fn items_move_between_categories_and_stay_there() {
        let shop = Shop::new("shop-moves");
        assert_eq!(shop.names("items"), ["diamond", "coal", "bread"]);
        let fuel = data!({ "title": "Fuel", "place": 5 });
        let answer = shop.apply(
            "1",
            data!([data!({ "page": "categories", "object": "fuel", "make": fuel })]),
        );
        assert!(answer.field("done").is_some(), "{answer:?}");
        let coal = shop.answer("read", &data!({ "page": "items", "object": "coal" }));
        let category: Data = coal.get::<Data>("values").unwrap().get("category").unwrap();
        let category =
            data!({ "value": "fuel", "version": category.get::<String>("version").unwrap() });
        let moved =
            data!({ "page": "items", "object": "coal", "set": data!({ "category": category }) });
        let answer = shop.apply("2", data!([moved]));
        assert!(answer.field("done").is_some(), "{answer:?}");
        assert_eq!(shop.names("items"), ["coal", "diamond", "bread"]);
        shop.restart();
        assert_eq!(shop.names("items"), ["coal", "diamond", "bread"]);
    }

    #[test]
    fn a_refused_page_takes_the_others_back() {
        let shop = Shop::new("shop-refused");
        let answer = shop.apply("1", data!([
            data!({ "page": "categories", "object": "fuel", "make": data!({ "title": "Fuel", "place": 5 }) }),
            data!({ "page": "items", "object": "stick", "make": data!({
                "category": "wood", "price": 1.0, "place": 1,
            }) }),
        ]));
        assert_eq!(
            answer.get::<String>("refused").unwrap(),
            "invalid",
            "{answer:?}"
        );
        assert_eq!(shop.names("categories"), ["ores", "food"]);
    }

    #[test]
    fn a_page_sees_what_the_request_changed_before() {
        let shop = Shop::new("shop-together");
        let fuel = data!({ "title": "Fuel", "place": 5 });
        let stick = data!({ "category": "fuel", "price": 1.0, "place": 1 });
        let answer = shop.apply(
            "1",
            data!([
                data!({ "page": "categories", "object": "fuel", "make": fuel }),
                data!({ "page": "items", "object": "stick", "make": stick }),
            ]),
        );
        assert!(answer.field("done").is_some(), "{answer:?}");
        let version = |page: &str, object: &str| -> String {
            shop.answer("read", &data!({ "page": page, "object": object }))
                .get("version")
                .unwrap()
        };
        let gone = [version("items", "stick"), version("categories", "fuel")];
        let answer = shop.apply(
            "2",
            data!([
                data!({ "page": "items", "object": "stick", "remove": gone[0].as_str() }),
                data!({ "page": "categories", "object": "fuel", "remove": gone[1].as_str() }),
            ]),
        );
        assert!(answer.field("done").is_some(), "{answer:?}");
        assert_eq!(shop.names("categories"), ["ores", "food"]);
    }

    #[test]
    fn prices_have_two_decimals_and_categories_with_items_stay() {
        let shop = Shop::new("shop-rules");
        let make = |price: f64| {
            data!([data!({ "page": "items", "object": "stick", "make": data!({
            "category": "ores", "price": price, "place": 1,
        }) })])
        };
        assert_eq!(
            shop.apply("1", make(1.234))
                .get::<String>("refused")
                .unwrap(),
            "invalid"
        );
        assert_eq!(
            shop.apply("2", make(0.0)).get::<String>("refused").unwrap(),
            "invalid"
        );
        assert!(shop.apply("3", make(1.23)).field("done").is_some());
        let ores: String = shop
            .answer("read", &data!({ "page": "categories", "object": "ores" }))
            .get("version")
            .unwrap();
        let answer = shop.apply(
            "4",
            data!([data!({ "page": "categories", "object": "ores", "remove": ores })]),
        );
        assert_eq!(
            answer.get::<String>("refused").unwrap(),
            "invalid",
            "{answer:?}"
        );
    }
}
