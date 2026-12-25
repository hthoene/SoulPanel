//! What is for sale, in memory and in one file.

use std::collections::BTreeMap;
use std::io;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use soulkit::files;
use soulkit_api::record;
use soulkit_server::{Soon, Wait};

record! {
    /// A part of the shop.
    pub struct Category {
        /// What players read.
        title: String,
        /// The lowest comes first.
        place: u32,
    }
}

record! {
    /// Something for sale.
    pub struct Item {
        /// Another one moves the item there.
        category: String,
        /// For one.
        price: f64,
        /// Within its category, the lowest comes first.
        place: u32,
    }
}

// `record!` takes no derives, so serde is told about the same fields once more.
#[derive(Deserialize, Serialize)]
#[serde(remote = "Category", deny_unknown_fields)]
struct CategoryInFile {
    title: String,
    place: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(remote = "Item", deny_unknown_fields)]
struct ItemInFile {
    category: String,
    price: f64,
    place: u32,
}

#[derive(Deserialize, Serialize)]
struct KeptCategory(#[serde(with = "CategoryInFile")] Category);

#[derive(Deserialize, Serialize)]
struct KeptItem(#[serde(with = "ItemInFile")] Item);

#[derive(Deserialize, Serialize)]
struct Contents {
    categories: BTreeMap<String, KeptCategory>,
    items: BTreeMap<String, KeptItem>,
}

/// All that is for sale.
#[derive(Clone, Debug, Default)]
pub struct Goods {
    pub categories: BTreeMap<String, Category>,
    pub items: BTreeMap<String, Item>,
}

impl Goods {
    fn first() -> Self {
        let category = |title: &str, place| Category {
            title: title.to_owned(),
            place,
        };
        let item = |category: &str, price, place| Item {
            category: category.to_owned(),
            price,
            place,
        };
        Self {
            categories: BTreeMap::from([
                ("ores".to_owned(), category("Ores", 10)),
                ("food".to_owned(), category("Food", 20)),
            ]),
            items: BTreeMap::from([
                ("diamond".to_owned(), item("ores", 120.0, 10)),
                ("coal".to_owned(), item("ores", 1.5, 20)),
                ("bread".to_owned(), item("food", 3.0, 10)),
            ]),
        }
    }

    fn read(text: &[u8]) -> Result<Self, serde_json::Error> {
        let contents: Contents = serde_json::from_slice(text)?;
        Ok(Self {
            categories: contents
                .categories
                .into_iter()
                .map(|(name, kept)| (name, kept.0))
                .collect(),
            items: contents
                .items
                .into_iter()
                .map(|(name, kept)| (name, kept.0))
                .collect(),
        })
    }

    fn write(self) -> Result<Vec<u8>, serde_json::Error> {
        serde_json::to_vec_pretty(&Contents {
            categories: self
                .categories
                .into_iter()
                .map(|(name, it)| (name, KeptCategory(it)))
                .collect(),
            items: self
                .items
                .into_iter()
                .map(|(name, it)| (name, KeptItem(it)))
                .collect(),
        })
    }
}

/// What is for sale at the moment, and what writes it.
#[derive(Debug)]
pub struct State {
    goods: Arc<Mutex<Goods>>,
    pub saving: Soon,
}

impl State {
    /// Reads the file. One that is no shop stays as it is, and the plugin does not start.
    pub fn open(path: PathBuf) -> io::Result<Self> {
        let goods = match std::fs::read(&path) {
            Ok(text) => Goods::read(&text)?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => Goods::first(),
            Err(error) => return Err(error),
        };
        let goods = Arc::new(Mutex::new(goods));
        let kept = Arc::clone(&goods);
        let wait = Wait {
            quiet: Duration::from_secs(1),
            most: Duration::from_secs(10),
        };
        let saving = Soon::new("shop.json", wait, move || {
            let goods = lock(&kept).clone();
            files::write(&path, &goods.write()?)
        });
        Ok(Self { goods, saving })
    }

    pub fn goods(&self) -> MutexGuard<'_, Goods> {
        lock(&self.goods)
    }
}

/// A change is made after all checks, so a panic leaves nothing half done.
fn lock(goods: &Mutex<Goods>) -> MutexGuard<'_, Goods> {
    goods.lock().unwrap_or_else(PoisonError::into_inner)
}
