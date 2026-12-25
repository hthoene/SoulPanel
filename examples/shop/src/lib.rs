//! The example of a plugin with pages for the panel: a plugin with a page of settings and one with a table. It knows nothing
//! of the panel and runs without it. It takes its id from its package, so that a copy with another
//! id is another plugin.
//!
//! `shop.rs` holds the values and answers; here is what connects it to the server and the disk.
//! `/<id> <path> <value>` changes a setting in the game, as somebody else would.

#![forbid(unsafe_code)]

mod pages;
mod shop;

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use std::{fs, io};

use soulkit_api::panel::{self, News, Owner as _};
use soulkit_api::sdk::calls::Data;
use soulkit_api::sdk::{
    self, ArgType, Command, Concurrent, Error, ErrorCode, data_dir, prelude::*, warn,
};
use soulkit_api::{Offer, Value as _};

use crate::shop::Shop;

struct ShopPlugin {
    id: String,
    shop: Arc<Shop>,
    /// Wakes the thread that writes the file.
    changed: Option<Sender<()>>,
    writer: Option<JoinHandle<()>>,
}

fn write(path: &Path, shop: &Shop) -> io::Result<()> {
    let (bytes, count) = shop.to_file();
    let part = path.with_extension("part");
    fs::write(&part, bytes)?;
    fs::File::open(&part)?.sync_all()?;
    fs::rename(&part, path)?;
    shop.is_written(count);
    Ok(())
}

/// Writes after each change, once the time in the settings is over.
fn keep_writing(path: &Path, shop: &Shop, changed: &Receiver<()>) {
    let mut goes_on = true;
    while goes_on && changed.recv().is_ok() {
        // The end of the plugin does not wait for it.
        let since = Instant::now();
        loop {
            let pause = Duration::from_secs(shop.writing_seconds());
            match changed.recv_timeout(pause.saturating_sub(since.elapsed())) {
                Ok(()) => {}
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => {
                    goes_on = false;
                    break;
                }
            }
        }
        if let Err(error) = write(path, shop) {
            warn!("{} could not be written: {error}", path.display());
        }
    }
}

fn failed(error: &io::Error) -> Error {
    Error::new(ErrorCode::Other, error.to_string())
}

impl ShopPlugin {
    fn change(&self) {
        if let Some(changed) = &self.changed {
            // The thread only ends with the plugin.
            let _ = changed.send(());
        }
    }

    fn tell(&self, ctx: &Ctx<'_>, news: News) {
        let name = format!("{}:{}", self.id, panel::CHANGED);
        if let Err(error) = ctx.publish(&name, news.into_data()) {
            warn!("{name}: {error}");
        }
    }
}

impl ConcurrentPlugin for ShopPlugin {
    fn load(load: &mut Load<Self, Concurrent>) -> Result<Self> {
        let folder = data_dir()?;
        let id = folder
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let path: PathBuf = folder.join("shop.cbor");
        let shop = match fs::read(&path) {
            Ok(bytes) => Shop::from_file(&Data::decode(&bytes)?)?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => Shop::new(),
            Err(error) => return Err(failed(&error)),
        };
        fs::create_dir_all(&folder).map_err(|error| failed(&error))?;
        let shop = Arc::new(shop);

        // It answers from memory, so it may do so anywhere.
        let answers = Arc::clone(&shop);
        let offer = Offer::new(load, &format!("{id}:{}", panel::NAME), panel::VERSION);
        let has = |function: &str| shop.has(function);
        panel::offer(offer.in_background(), has, move |function, _, call| {
            answers.answer(function, call.data())
        })
        .register()?;

        let set = Command::argument("value", ArgType::GreedyString).executes(
            |this: &Self, ctx, typed| {
                let (path, value) = (typed.string("path"), typed.string("value"));
                let (path, value) = (path.unwrap_or_default(), value.unwrap_or_default());
                let is_set = this.shop.set_by_hand(path, value);
                if is_set {
                    this.change();
                    let mut news = News::new(pages::SETTINGS);
                    news.paths = Some(vec![path.to_owned()]);
                    this.tell(ctx, news);
                }
                let text = if is_set { "is set" } else { "cannot be that" };
                typed.reply(&Text::plain(format!("{}: {path} {text}", this.id)))?;
                Ok(i32::from(is_set))
            },
        );
        let path_of_value = Command::argument("path", ArgType::Word).then(set);
        load.command(Command::literal(&id).requires_level(4).then(path_of_value))?;

        let (changed, wakes) = channel();
        let (kept, wake) = (Arc::clone(&shop), changed.clone());
        shop.when_changed(move || {
            let _ = wake.send(());
        });
        let writer = thread::Builder::new().name(format!("{id}-writer"));
        let writer = writer.spawn(move || keep_writing(&path, &kept, &wakes));
        let writer = writer.map_err(|error| failed(&error))?;
        Ok(Self {
            id,
            shop,
            changed: Some(changed),
            writer: Some(writer),
        })
    }
}

impl Drop for ShopPlugin {
    fn drop(&mut self) {
        self.shop.when_changed(|| {});
        self.changed = None;
        if let Some(writer) = self.writer.take() {
            let _ = writer.join();
        }
    }
}

sdk::export_plugin!(concurrent ShopPlugin);
