//! What all commands share.

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender as Way, channel};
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
use soulpanel_core::guests::{Invited, No};
use soulpanel_core::settings::Settings;
use soulpanel_core::{
    Desk, Full, Guest, Listed, Over, Owner, Scope, Session, Shared, WrongRoles, now,
};
use soulpanel_link::Address;
use soulpanel_wire::door::Typed;
use soulpanel_wire::limits::VERSION;

use crate::helpers::Helpers;
use crate::live::{Live, plugin_of};
use crate::work::{Event, Line, NotReady, Work, events};

/// The file with the settings, in the folder of the plugin.
const SETTINGS: &str = "config.toml";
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
    running: Mutex<Vec<Running>>,
    /// Threads of saves.
    saves: Mutex<Vec<JoinHandle<()>>>,
    count: AtomicU32,
    is_stopped: AtomicBool,
}

/// The thread of a session.
#[derive(Debug)]
struct Running {
    number: u32,
    owner: Owner,
    desk: Arc<Desk>,
    way: Way<Event>,
    thread: JoinHandle<()>,
}

/// What a session needs to begin.
struct Begins {
    session: Session,
    address: Address,
    way: Way<Event>,
    events: Receiver<Event>,
    /// Hears whether the service has taken it. `None`: it goes on after a restart, and nobody waits.
    ready: Option<Way<Result<(), NotReady>>>,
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
        Current::open(folder.join(SETTINGS))
    }

    /// Whether the file with the settings is there. Reading them makes it.
    pub fn has_settings(folder: &Path) -> bool {
        folder.join(SETTINGS).exists()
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
        texts.use_default_language(&settings.messages.default_language);
        texts.use_palette(settings.colors.palette());
    }

    /// Reads `roles.toml`. After a mistake the roles from before count; at the start those are the ones
    /// that are always there.
    pub fn read_roles(&self) -> Vec<Problem> {
        const FILE: &str = "roles.toml";
        let before = self.shared.roles();
        let read = self.shared.read_roles();
        if *before != *self.shared.roles() {
            self.rights_changed(None);
        }
        match read {
            Ok(()) => Vec::new(),
            Err(WrongRoles::Unread(error)) => vec![Problem::failed(FILE, &error)],
            Err(WrongRoles::Mistake(mistake)) => vec![Problem {
                line: Some(mistake.line),
                ..Problem::of(FILE, Message::text(mistake.what))
            }],
        }
    }

    /// Looks up what became of saves the last stop has cut off. Beside everything, since plugins are
    /// asked.
    pub fn settle(&self) {
        let shared = Arc::clone(&self.shared);
        self.helpers.run(move || shared.settle());
    }

    /// A player has come: what waits for a decision of theirs is told to them.
    pub fn has_come(&self, player: u128) {
        let shared = Arc::clone(&self.shared);
        self.helpers.run(move || {
            if let Some(name) = shared.server.player_name(player) {
                shared.tell_what_waits(player, name);
            }
        });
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
            self.end_all(Over::Game);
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

    /// Opens a session and answers its link. Waits for the plugins and the website, so never on a
    /// tick.
    pub fn open(self: &Arc<Self>, owner: Owner, scope: Scope) -> Result<String, Message> {
        let address = self.address()?;
        let (way, events) = events();
        let news = Self::news(&way);
        let number = self.count.fetch_add(1, Ordering::Relaxed) + 1;
        let shared = Arc::clone(&self.shared);
        let session = Session::new(shared, number, owner, scope, news, Instant::now());
        let session = session.map_err(|why| {
            warn!("no session can begin: {why}");
            error("open.failed")
        })?;
        if !session.desk().learn() {
            return Err(self.no_rights(session.desk().owner()));
        }
        let link = address.page(VERSION, &session.link());
        let (ready, taken) = channel();
        let at = address.to_string();
        self.begin(Begins {
            session,
            address,
            way,
            events,
            ready: Some(ready),
        })?;
        match taken.recv_timeout(REACHING) {
            Ok(Ok(())) => Ok(link),
            Ok(Err(NotReady::Why(why))) => Err(error("open.unreachable").arg(at).arg(why)),
            Ok(Err(NotReady::Token)) => {
                let is_given = !self.shared.settings.get().site.token.trim().is_empty();
                let why = if is_given {
                    "open.wrong-token"
                } else {
                    "open.no-token"
                };
                Err(error(why).arg(at))
            }
            Err(RecvTimeoutError::Timeout) => {
                self.shared.sessions.end(number, Over::Game);
                let why = "it does not answer";
                Err(error("open.unreachable").arg(at).arg(why))
            }
            // Somebody has ended it meanwhile.
            Err(RecvTimeoutError::Disconnected) => Err(error("open.ended")),
        }
    }

    fn news(way: &Way<Event>) -> soulpanel_core::Way {
        let way = way.clone();
        Box::new(move |one| {
            let _ = way.send(Event::News(one));
        })
    }

    /// Why somebody has nothing to open here.
    fn no_rights(&self, owner: &Owner) -> Message {
        let wanted = self.shared.settings.get().rights.level();
        let standing = owner
            .player()
            .and_then(|player| self.shared.server.standing(player, &[]));
        match (standing.map(|standing| standing.level), wanted) {
            (Some(level @ 1..), Some(wanted)) if level < wanted => {
                error("open.low-level").arg(level).arg(wanted)
            }
            _ if owner.guest.is_some() => error("guest.no-rights"),
            _ => error("open.no-rights"),
        }
    }

    /// Reads who is invited, and ends the sessions of those who are not any more.
    pub fn read_guests(&self) -> Vec<Problem> {
        let read = self.shared.guests.read();
        self.end_uninvited();
        read.err()
            .map(|error| Problem::failed("guests.toml", &error))
            .into_iter()
            .collect()
    }

    /// Ends the sessions of guests nobody has invited any more.
    pub fn end_uninvited(&self) {
        let is_on = self.shared.settings.get().guests.enabled;
        for open in self.shared.sessions.list() {
            let Some(guest) = &open.owner.guest else {
                continue;
            };
            let invited = self.shared.guests.get(&guest.name);
            if !is_on || invited.is_none_or(|invited| invited.role != guest.role) {
                self.shared.sessions.end(open.number, Over::Uninvited);
            }
        }
        self.shared.sessions.tell("guests");
    }

    /// Lets a player or the console invite somebody. Answers the link. Waits as [`open`](Self::open).
    pub fn invite(
        self: &Arc<Self>,
        by: &Owner,
        name: &str,
        role: String,
        seconds: Option<u64>,
    ) -> Result<(String, Invited), Message> {
        let settings = self.shared.settings.get().guests.clone();
        if !settings.enabled {
            return Err(error("guest.off"));
        }
        let longest = u64::from(settings.valid_days) * 24 * 3600;
        let seconds = seconds.unwrap_or(longest);
        if seconds > longest {
            return Err(error("invite.too-long").arg(settings.valid_days));
        }
        let roles = self.shared.roles();
        let known = roles
            .get(&role)
            .ok_or_else(|| error("roles.unknown").arg(role.clone()))?;
        let desk = Desk::aside(&self.shared, by.clone());
        desk.learn();
        let lacks = desk
            .lacks(known)
            .map_err(|refused| error("invite.refused").arg(refused.text().clone()))?;
        if !lacks.is_empty() {
            const MOST: usize = 5;
            let one = |(node, only): &(String, Vec<String>)| {
                if only.is_empty() {
                    Message::text(node.clone())
                } else {
                    Message::new("invite.only")
                        .arg(node.clone())
                        .arg(only.join(", "))
                }
            };
            let named = Message::listed(lacks.iter().take(MOST).map(one));
            let more = lacks.len().saturating_sub(MOST);
            let text = if more == 0 {
                "invite.lacks"
            } else {
                "invite.lacks-more"
            };
            let text = error(text).arg(role).arg(named);
            return Err(if more == 0 { text } else { text.arg(more) });
        }
        let invited = Invited {
            name: name.to_owned(),
            role,
            by: by.player(),
            by_name: by.name.clone(),
            until: now().saturating_add(seconds),
        };
        let most = usize::try_from(settings.most).unwrap_or(usize::MAX);
        let added = self.shared.guests.invite(invited.clone(), most);
        added.map_err(|no| match no {
            No::Name => error("invite.name").arg(name),
            No::Taken => error("invite.taken").arg(name),
            No::Full(most) => error("invite.full").arg(most),
            No::File(why) => error("guest.file").arg(why.to_string()),
        })?;
        match self.open_for(by.who, by.name.clone(), &invited) {
            Ok(link) => {
                self.shared.note_guest(by, &invited, true);
                Ok((link, invited))
            }
            Err(why) => {
                // Without a link there is nothing they could use.
                let _ = self.shared.guests.remove(name);
                Err(why)
            }
        }
    }

    /// A new link for a guest. The one before is worth nothing any more.
    pub fn open_for(
        self: &Arc<Self>,
        who: Sender,
        name: String,
        invited: &Invited,
    ) -> Result<String, Message> {
        if !self.shared.settings.get().guests.enabled {
            return Err(error("guest.off"));
        }
        let guest = Some(Guest {
            name: invited.name.clone(),
            role: invited.role.clone(),
        });
        let link = self.open(Owner { who, name, guest }, Scope::default())?;
        self.shared.sessions.tell("guests");
        Ok(link)
    }

    fn begin(self: &Arc<Self>, begins: Begins) -> Result<(), Message> {
        let Begins {
            session,
            address,
            way,
            events,
            ready,
        } = begins;
        let desk = Arc::clone(session.desk());
        let listed = Listed {
            number: desk.number(),
            owner: desk.owner().clone(),
            since: session.began(),
            browser: session.browser(),
        };
        let (number, owner) = (listed.number, listed.owner.clone());
        let mut running = locked(&self.running);
        // Whoever stops everything sets this first and then waits for the lock.
        if self.is_stopped() {
            return Err(error("open.stopped"));
        }
        running.retain(|running| !running.thread.is_finished());
        let settings = self.shared.settings.get();
        let most = ready.as_ref().map(|_| &settings.sessions);
        let ends = way.clone();
        let end = Box::new(move |over| {
            let _ = ends.send(Event::End(over));
        });
        let entered = self
            .shared
            .sessions
            .enter(listed, most, end, Self::news(&way));
        entered.map_err(|full| match full {
            Full::Own(most) => error("open.full-own").arg(most),
            Full::All(most) => error("open.full").arg(most),
        })?;
        let work = Work {
            state: Arc::clone(self),
            session,
            address,
            events,
            way: way.clone(),
            ready,
            line: Line::default(),
        };
        let thread = thread::Builder::new().name("soulpanel-session".to_owned());
        let thread = thread.spawn(move || work.run()).map_err(|why| {
            self.shared.sessions.leave(number);
            warn!("no session can begin: {why}");
            error("open.failed")
        })?;
        running.push(Running {
            number,
            owner,
            desk,
            way,
            thread,
        });
        Ok(())
    }

    /// The sessions from before the start go on.
    pub fn restore(self: &Arc<Self>) {
        let all = Session::kept(&self.shared).unwrap_or_else(|error| {
            warn!("the sessions from before cannot be read, so they are over: {error}");
            Vec::new()
        });
        let Ok(address) = self.address() else {
            return;
        };
        for kept in all {
            self.count.fetch_max(kept.number, Ordering::Relaxed);
            let (way, events) = events();
            let news = Self::news(&way);
            let session = Session::with_kept(Arc::clone(&self.shared), kept, news, Instant::now());
            // It says itself why not.
            let _ = self.begin(Begins {
                session,
                address: address.clone(),
                way,
                events,
                ready: None,
            });
        }
        self.end_uninvited();
    }

    /// Ends all sessions. Does not wait for it.
    pub fn end_all(&self, over: Over) {
        // Whoever begins one holds it until the session is in the list.
        let _running = locked(&self.running);
        self.shared.sessions.end_all(over);
    }

    /// Somebody types a code: that of one of their sessions, or of a guest they have invited.
    /// `None`: they have none. Waits for the sessions.
    pub fn typed(&self, who: Sender, code: &str) -> Option<Typed> {
        let open = self.shared.sessions.list();
        let own = |running: &&Running| {
            let is_open = open.iter().any(|open| open.number == running.number);
            running.owner.who == who && is_open
        };
        let ways: Vec<_> = {
            let running = locked(&self.running);
            running
                .iter()
                .filter(own)
                .map(|one| one.way.clone())
                .collect()
        };
        let shows = |way: &&Way<Event>| {
            let (reply, shows) = channel();
            let is_sent = way.send(Event::Shows(code.to_owned(), reply)).is_ok();
            is_sent && shows.recv().unwrap_or(false)
        };
        let its = ways.iter().find(shows);
        // Shown nowhere it is a wrong one for each link that waits.
        let ways = its.map_or(&ways[..], std::slice::from_ref);
        let mut said = None;
        for way in ways {
            let (reply, typed) = channel();
            let _ = way.send(Event::Typed(code.to_owned(), reply));
            said = match (typed.recv().ok(), said) {
                (Some(Typed::Wrong { left }), Some(Typed::Wrong { left: least })) => {
                    Some(Typed::Wrong {
                        left: left.min(least),
                    })
                }
                (None | Some(Typed::Nobody), Some(said)) => Some(said),
                (new, _) => new,
            };
        }
        said
    }

    /// Lets all sessions know something.
    pub fn tell(&self, event: impl Fn() -> Event) {
        for running in locked(&self.running).iter() {
            // It may have ended just now.
            let _ = running.way.send(event());
        }
    }

    /// The same for those of this player and their guests.
    pub fn tell_of(&self, player: u128, event: impl Fn() -> Event) {
        for running in locked(&self.running).iter() {
            if running.owner.player() == Some(player) {
                let _ = running.way.send(event());
            }
        }
    }

    /// Rights of a player are different, or of everybody with `None`. What is new does not count in
    /// a session that is open, from this moment on.
    pub fn rights_changed(&self, player: Option<u128>) {
        for running in locked(&self.running).iter() {
            if player.is_none() || running.owner.player() == player {
                running.desk.freeze();
                let _ = running.way.send(Event::Rights);
            }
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
        let running = std::mem::take(&mut *locked(&self.running));
        for running in &running {
            let _ = running.way.send(Event::Stops);
        }
        self.live.close();
        for running in running {
            let _ = running.thread.join();
        }
        for save in std::mem::take(&mut *locked(&self.saves)) {
            let _ = save.join();
        }
        self.helpers.close();
    }
}
