//! The example of a plugin with pages for the panel: a plugin with a page of settings and one with a table. It knows nothing
//! of the panel and runs without it. It takes its id from its package, so that a copy with another
//! id is another plugin.
//!
//! `shop.rs` holds the values and answers; here is what connects it to the server and the disk.
//! `/<id> <path> <value>` changes a setting in the game, as somebody else would.

#![forbid(unsafe_code)]

mod files;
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

/// How long it waits before it tries again what could not be written.
const AGAIN: Duration = Duration::from_secs(2);

/// What is in a file, nothing if there is none.
fn read(path: &Path) -> io::Result<Vec<u8>> {
    match fs::read(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        read => read,
    }
}

/// Writes the file, unless somebody else has changed it since it was `known`.
fn write(path: &Path, shop: &Shop, known: &mut Vec<u8>) -> io::Result<()> {
    if read(path)? != *known {
        return Err(io::Error::other(
            "the file was changed by hand. Undo that, or let the server load this plugin anew, which \
             takes the file and forgets what was changed since",
        ));
    }
    let (bytes, count) = shop.to_file();
    let part = path.with_extension("part");
    fs::write(&part, &bytes)?;
    fs::File::open(&part)?.sync_all()?;
    fs::rename(&part, path)?;
    *known = bytes;
    shop.is_written(count);
    Ok(())
}

/// Writes after each change, once the time in the settings is over, and until it works.
fn keep_writing(path: &Path, shop: &Shop, changed: &Receiver<()>, mut known: Vec<u8>) {
    let mut goes_on = true;
    let mut has_failed = false;
    while goes_on && (has_failed || changed.recv().is_ok()) {
        // The end of the plugin does not wait for it.
        let since = Instant::now();
        loop {
            let pause = if has_failed {
                AGAIN
            } else {
                Duration::from_secs(shop.writing_seconds())
            };
            match changed.recv_timeout(pause.saturating_sub(since.elapsed())) {
                Ok(()) => {}
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => {
                    goes_on = false;
                    break;
                }
            }
        }
        let written = write(path, shop, &mut known);
        if let Err(error) = &written {
            shop.is_not_written(error);
            // Once, and what is lost at the end.
            if !has_failed || !goes_on {
                warn!("{} cannot be written: {error}", path.display());
            }
        }
        has_failed = written.is_err();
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
        let bytes = read(&path).map_err(|error| failed(&error))?;
        let shop = if bytes.is_empty() {
            Shop::new(None)
        } else {
            Shop::from_file(&Data::decode(&bytes)?, None)?
        };
        fs::create_dir_all(&folder).map_err(|error| failed(&error))?;
        shop.clean();
        let shop = Arc::new(shop);

        // It answers from memory, so it may do so anywhere, except for files: those refuse a tick
        // themselves.
        // The draft as well, for a SoulPanel from before 1.0.
        for version in [panel::VERSION, panel::DRAFT] {
            let answers = Arc::clone(&shop);
            let offer = Offer::new(load, &format!("{id}:{}", panel::NAME), version);
            let has = |function: &str| shop.has(function);
            panel::offer(offer.in_background(), has, move |function, _, call| {
                let caller = (call.caller(), call.caller_kind());
                answers.answer_to(caller, function, call.data())
            })
            .register()?;
        }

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
        let writer = writer.spawn(move || keep_writing(&path, &kept, &wakes, bytes));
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_changed_by_hand_is_never_written_over() {
        let folder = std::env::temp_dir().join(format!("shop-by-hand-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("shop.cbor");
        let (shop, mut known) = (Shop::new(None), Vec::new());
        write(&path, &shop, &mut known).unwrap();
        assert!(shop.set_by_hand("price", "33"));
        fs::write(&path, b"by hand").unwrap();
        assert!(write(&path, &shop, &mut known).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"by hand");
        fs::write(&path, &known).unwrap();
        write(&path, &shop, &mut known).unwrap();
        assert_eq!(fs::read(&path).unwrap(), shop.to_file().0);
        fs::remove_dir_all(folder).unwrap();
    }
}
