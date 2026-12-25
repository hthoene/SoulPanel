//! What all commands share.

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{RecvTimeoutError, Sender as Way, channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use soulkit::command::Sender;
use soulkit::config::Current;
use soulkit::files::Problem;
use soulkit::message::{Message, Tone};
use soulkit_server::sdk::warn;
use soulkit_server::texts::Texts;
use soulpanel_core::disk::Disk;
use soulpanel_core::settings::Settings;
use soulpanel_core::{Browser, Over, Owner, Scope, Session, Shared};
use soulpanel_link::Address;
use soulpanel_wire::door::Typed;
use soulpanel_wire::limits::VERSION;

use crate::helpers::Helpers;
use crate::live::{Live, plugin_of};
use crate::work::{Event, Line, Seen, Work, events};

/// How long somebody waits for the website before they hear that it cannot be reached.
const REACHING: Duration = Duration::from_secs(10);

/// What all commands share.
#[derive(Debug)]
pub struct State {
    /// Settings, files and questions, which the sessions use as well.
    pub shared: Arc<Shared>,
    /// Threads for whatever waits for plugins.
    pub helpers: Helpers,
    live: Arc<Live>,
    running: Mutex<Option<Running>>,
    /// Threads of saves.
    saves: Mutex<Vec<JoinHandle<()>>>,
    count: AtomicU32,
    is_stopped: AtomicBool,
}

/// The session that is open. For the trial there is one at a time.
#[derive(Debug)]
struct Running {
    number: u32,
    owner: Owner,
    since: Instant,
    way: Way<Event>,
    seen: Arc<Seen>,
    thread: JoinHandle<()>,
}

/// A session, for lists.
#[derive(Clone, Debug)]
pub struct Listed {
    /// Its number.
    pub number: u32,
    /// Whose it is.
    pub owner: Owner,
    /// Minutes since it began.
    pub minutes: u64,
    /// Its browser, once one is in.
    pub browser: Option<Browser>,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn error(key: &'static str) -> Message {
    Message::new(key).tone(Tone::Error)
}

impl State {
    /// Reads the settings, or writes them at the first start.
    pub fn settings(folder: &Path) -> (Current<Settings>, Vec<Problem>) {
        Current::open(folder.join("config.toml"))
    }

    /// Nobody has opened anything yet.
    pub fn new(folder: &Path, settings: Current<Settings>, texts: Arc<Texts>) -> Self {
        let live = Arc::new(Live::new(texts));
        let server: Arc<dyn soulpanel_core::Server> = live.clone();
        let shared = Shared::new(settings, server, Disk::new(folder));
        Self {
            is_stopped: AtomicBool::new(shared.disk.is_stopped()),
            shared: Arc::new(shared),
            helpers: Helpers::default(),
            live,
            running: Mutex::default(),
            saves: Mutex::default(),
            count: AtomicU32::new(0),
        }
    }

    /// The name in front of messages, and their colours, as the settings have them.
    pub fn use_look(&self) {
        let settings = self.shared.settings.get();
        let texts = self.live.texts();
        texts.use_name(&settings.messages.prefix);
        texts.use_palette(settings.colors.palette());
    }

    /// Looks up what became of saves the last stop has cut off. Beside everything, since plugins are
    /// asked.
    pub fn settle(&self) {
        let shared = Arc::clone(&self.shared);
        self.helpers.run(move || shared.settle());
    }

    /// Whether an operator has stopped everything.
    pub fn is_stopped(&self) -> bool {
        self.is_stopped.load(Ordering::Acquire)
    }

    /// Ends everything and lets nothing new begin, or lets it begin again. Touches a file.
    pub fn stop(&self, is_stopped: bool) -> std::io::Result<()> {
        // Stopped at once, and also if the file cannot be written.
        if is_stopped {
            self.is_stopped.store(true, Ordering::Release);
            self.end(None, Over::Game);
        }
        self.shared.disk.keep_stop(is_stopped)?;
        self.is_stopped.store(is_stopped, Ordering::Release);
        Ok(())
    }

    /// Why nobody can open anything now, or where the website is.
    pub fn address(&self) -> Result<Address, Message> {
        if self.is_stopped() {
            return Err(error("open.stopped"));
        }
        let settings = self.shared.settings.get();
        if !settings.site.enabled {
            return Err(error("open.off"));
        }
        let address = settings.site.address.trim();
        if address.is_empty() {
            return Err(error("open.no-address"));
        }
        Address::parse(address).map_err(|_| error("open.bad-address").arg(address))
    }

    /// Opens a session and answers its link. Waits for the website, so never on a tick.
    pub fn open(self: &Arc<Self>, owner: Owner, scope: Scope) -> Result<String, Message> {
        let address = self.address()?;
        let (ready, taken) = channel();
        let link = {
            let mut running = locked(&self.running);
            if let Some(before) = running.take() {
                if before.owner.who != owner.who && !before.thread.is_finished() {
                    let name = before.owner.name.clone();
                    *running = Some(before);
                    return Err(error("open.taken").arg(name));
                }
                // A new link of the same person takes the place of the one before.
                let _ = before.way.send(Event::End(Over::Game));
                let _ = before.thread.join();
            }
            // It may have been stopped while we waited.
            self.address()?;
            self.begin(owner, scope, &address, ready, &mut running)?
        };
        match taken.recv_timeout(REACHING) {
            Ok(Ok(())) => Ok(address.page(VERSION, &link)),
            Ok(Err(why)) => Err(error("open.unreachable").arg(address.to_string()).arg(why)),
            Err(RecvTimeoutError::Timeout) => {
                self.end(None, Over::Game);
                let why = "it does not answer";
                Err(error("open.unreachable").arg(address.to_string()).arg(why))
            }
            // Somebody has ended it meanwhile.
            Err(RecvTimeoutError::Disconnected) => Err(error("open.ended")),
        }
    }

    fn begin(
        self: &Arc<Self>,
        owner: Owner,
        scope: Scope,
        address: &Address,
        ready: Way<Result<(), String>>,
        running: &mut Option<Running>,
    ) -> Result<String, Message> {
        let (way, events) = events();
        let news = way.clone();
        let number = self.count.fetch_add(1, Ordering::Relaxed) + 1;
        let since = Instant::now();
        let session = Session::new(
            Arc::clone(&self.shared),
            number,
            owner.clone(),
            scope,
            Box::new(move |one| {
                let _ = news.send(Event::News(one));
            }),
            since,
        );
        let session = session.map_err(|why| {
            warn!("no session can begin: {why}");
            error("open.failed")
        })?;
        if session.desk().has_lost() {
            return Err(error("open.no-rights"));
        }
        let link = session.link();
        let seen = Arc::<Seen>::default();
        let work = Work {
            state: Arc::clone(self),
            session,
            address: address.clone(),
            events,
            way: way.clone(),
            seen: Arc::clone(&seen),
            ready: Some(ready),
            line: Line::default(),
        };
        let thread = thread::Builder::new().name("soulpanel-session".to_owned());
        let thread = thread.spawn(move || work.run()).map_err(|why| {
            warn!("no session can begin: {why}");
            error("open.failed")
        })?;
        *running = Some(Running {
            number,
            owner,
            since,
            way,
            seen,
            thread,
        });
        Ok(link)
    }

    /// The sessions that are open.
    pub fn sessions(&self) -> Vec<Listed> {
        let running = locked(&self.running);
        let running = running
            .iter()
            .filter(|running| !running.thread.is_finished());
        let list = |running: &Running| Listed {
            number: running.number,
            owner: running.owner.clone(),
            minutes: running.since.elapsed().as_secs() / 60,
            browser: running.seen.browser(),
        };
        running.map(list).collect()
    }

    /// Ends a session, or whichever there is. Does not wait for it.
    pub fn end(&self, number: Option<u32>, over: Over) {
        let running = locked(&self.running);
        let is_it = |running: &&Running| number.is_none_or(|number| running.number == number);
        if let Some(running) = running.as_ref().filter(is_it) {
            let _ = running.way.send(Event::End(over));
        }
    }

    /// Somebody types a code. `None`: they have no session.
    pub fn typed(&self, who: Sender, code: &str) -> Option<Typed> {
        let (reply, typed) = channel();
        {
            let running = locked(&self.running);
            let running = running
                .as_ref()
                .filter(|running| running.owner.who == who)?;
            running
                .way
                .send(Event::Typed(code.to_owned(), reply))
                .ok()?;
        }
        typed.recv().ok()
    }

    /// Lets the session know something, if there is one.
    pub fn tell(&self, event: impl FnOnce() -> Event) {
        if let Some(running) = locked(&self.running).as_ref() {
            // It may have ended just now.
            let _ = running.way.send(event());
        }
    }

    /// The same if it is one of this player.
    pub fn tell_of(&self, player: u128, event: Event) {
        let running = locked(&self.running);
        if let Some(running) = running
            .as_ref()
            .filter(|running| running.owner.who == Sender::Player(player))
        {
            let _ = running.way.send(event);
        }
    }

    /// An interface has come or gone.
    pub fn interfaces_changed(&self, name: &str) {
        if plugin_of(name).is_some() {
            self.tell(|| Event::Plugins);
            // Perhaps it is the one a save has waited for.
            self.settle();
        }
    }

    /// Does something on a thread of its own.
    pub fn on_its_own(&self, job: impl FnOnce() + Send + 'static) -> std::io::Result<()> {
        let thread = thread::Builder::new()
            .name("soulpanel-save".to_owned())
            .spawn(job)?;
        let mut saves = locked(&self.saves);
        saves.retain(|save| !save.is_finished());
        saves.push(thread);
        Ok(())
    }

    /// Ends everything and waits until no thread of ours is left.
    pub fn close(&self) {
        self.is_stopped.store(true, Ordering::Release);
        self.shared.stop();
        let running = locked(&self.running).take();
        if let Some(running) = &running {
            let _ = running.way.send(Event::End(Over::Stopping));
        }
        self.live.close();
        if let Some(running) = running {
            let _ = running.thread.join();
        }
        for save in std::mem::take(&mut *locked(&self.saves)) {
            let _ = save.join();
        }
        self.helpers.close();
    }
}
