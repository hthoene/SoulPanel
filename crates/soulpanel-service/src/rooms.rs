//! Who is in which room, and what may go from one to the other. Knows no connection, only [`Line`]s,
//! and no clock.

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use soulpanel_wire::Room;
use soulpanel_wire::door::At;
use soulpanel_wire::limits::VERSION;
use soulpanel_wire::relay::{About, Close, ToBrowser, ToHost};

use crate::Settings;
use crate::addresses::Addresses;
use crate::line::Line;
use crate::log::Tally;
use crate::meter::{Day, Meter, Rate};
use crate::orders::{Handle, Orders};

const SECOND: Duration = Duration::from_secs(1);
/// What the smallest message costs, so that many of them are no way around the limits.
const MESSAGE: u64 = 64;
/// A room that uses less than this part of its speed does not wait for others when all together are
/// too fast. So whoever sends much slows down themself, and not those who work on a page.
const LIGHT: u64 = 8;

struct Entry {
    host: Option<Arc<Line>>,
    /// The address whose limits it counts for.
    address: IpAddr,
    browsers: Vec<(At, Arc<Line>)>,
    /// How many browsers the game server takes.
    most: usize,
    next: At,
    opened: Instant,
    /// Since when there has been no game server.
    alone: Option<Instant>,
    /// Since when there has been no browser.
    empty: Option<Instant>,
    passed: u64,
    meter: Meter,
    light: Meter,
}

impl Entry {
    fn is_host(&self, line: &Arc<Line>) -> bool {
        self.host
            .as_ref()
            .is_some_and(|host| Arc::ptr_eq(host, line))
    }
}

/// Whom a message goes to, if they are still there, and how long to wait before taking the next.
#[derive(Debug)]
pub struct Passing {
    /// The other end.
    pub to: Option<Arc<Line>>,
    /// Longer than nothing if the room or all rooms are faster than they may be.
    pub wait: Duration,
}

/// All rooms and everything that is limited.
pub struct Rooms {
    settings: Arc<Settings>,
    by_name: HashMap<Room, Entry>,
    /// The limits for each address.
    pub addresses: Addresses,
    /// What the operator wants.
    pub orders: Orders,
    /// Limits that were reached.
    pub tally: Tally,
    room_rate: Rate,
    light_rate: Rate,
    rate: Rate,
    meter: Meter,
    day: Day,
    is_stopping: bool,
}

impl Rooms {
    /// No rooms yet.
    pub fn new(settings: Arc<Settings>, orders: Orders, now: Instant) -> Self {
        Self {
            by_name: HashMap::new(),
            addresses: Addresses::new(&settings),
            orders,
            tally: Tally::new(settings.log_addresses),
            room_rate: Rate::new(
                settings.room_kb_per_second << 10,
                SECOND,
                settings.room_burst_mb << 20,
            ),
            light_rate: Rate::new(
                (settings.room_kb_per_second << 10) / LIGHT,
                SECOND,
                (settings.room_burst_mb << 20) / LIGHT,
            ),
            rate: Rate::new(
                settings.mb_per_second << 20,
                SECOND,
                settings.mb_per_second << 21,
            ),
            meter: Meter::new(now),
            day: Day::new(now),
            is_stopping: false,
            settings,
        }
    }

    /// How many rooms there are.
    pub fn len(&self) -> usize {
        self.by_name.len()
    }

    /// Whether there is none.
    pub fn is_empty(&self) -> bool {
        self.by_name.is_empty()
    }

    /// What the service says about itself.
    fn about(&self) -> About {
        About {
            browsers: u16::try_from(self.settings.room_browsers).unwrap_or(u16::MAX),
            ..About::default()
        }
    }

    /// Whether anybody may come in just now.
    fn check(&self, room: &Room) -> Result<(), Close> {
        if self.is_stopping {
            Err(Close::Restart)
        } else if self.orders.off.contains(&VERSION) {
            Err(Close::VersionOff)
        } else if self.orders.ends(room) {
            Err(Close::Over)
        } else {
            Ok(())
        }
    }

    /// A game server opens a room, or takes over one that is there.
    pub fn open(
        &mut self,
        room: Room,
        about: &About,
        line: &Arc<Line>,
        now: Instant,
    ) -> Result<(), Close> {
        self.check(&room)?;
        if let Some(entry) = self.by_name.get_mut(&room) {
            let (from, to) = (entry.address, line.address);
            if !self.addresses.move_room(from, to, now) {
                self.tally.count("rooms of an address", to);
                return Err(Close::Full);
            }
            entry.address = to;
        } else {
            let what = if self.by_name.len() as u64 >= self.settings.rooms {
                Some("rooms")
            } else if self.day.used(now) >= self.settings.day_gb << 30 {
                Some("amount of the day")
            } else if !self.addresses.open(line.address, now) {
                Some("rooms of an address")
            } else {
                None
            };
            if let Some(what) = what {
                self.tally.count(what, line.address);
                return Err(Close::Full);
            }
        }
        let welcome = ToHost::Here(self.about()).write();
        let entry = self.by_name.entry(room).or_insert_with(|| Entry {
            host: None,
            address: line.address,
            browsers: Vec::new(),
            most: 0,
            next: 1,
            opened: now,
            alone: None,
            empty: Some(now),
            passed: 0,
            meter: Meter::new(now),
            light: Meter::new(now),
        });
        entry.most = usize::from(about.browsers)
            .min(usize::try_from(self.settings.room_browsers).unwrap_or(usize::MAX));
        entry.alone = None;
        if let Some(old) = entry.host.replace(Arc::clone(line)) {
            old.close(Close::Replaced as u16);
        }
        line.say(welcome);
        for (at, _) in &entry.browsers {
            line.say(ToHost::Came(*at).write());
        }
        let here = ToBrowser::Here(self.about()).write();
        if let Some(entry) = self.by_name.get(&room) {
            for (_, browser) in &entry.browsers {
                browser.say(here.clone());
            }
        }
        Ok(())
    }

    /// A browser comes into a room. Gives its number there.
    pub fn join(&mut self, room: Room, line: &Arc<Line>, now: Instant) -> Result<At, Close> {
        self.check(&room)?;
        let here = ToBrowser::Here(self.about());
        let Some(entry) = self.by_name.get_mut(&room) else {
            self.mistake("unknown room", line.address, now);
            return Err(Close::NoRoom);
        };
        let next = entry.next.checked_add(1);
        let (Some(next), true) = (next, entry.browsers.len() < entry.most) else {
            self.tally.count("browsers in a room", line.address);
            return Err(Close::Full);
        };
        let at = std::mem::replace(&mut entry.next, next);
        entry.browsers.push((at, Arc::clone(line)));
        entry.empty = None;
        if let Some(host) = &entry.host {
            host.say(ToHost::Came(at).write());
            line.say(here.write());
        } else {
            line.say(ToBrowser::Away.write());
        }
        Ok(at)
    }

    /// A browser has gone.
    pub fn browser_left(&mut self, room: &Room, at: At, now: Instant) {
        let Some(entry) = self.by_name.get_mut(room) else {
            return;
        };
        let before = entry.browsers.len();
        entry.browsers.retain(|(other, _)| *other != at);
        if entry.browsers.len() == before {
            return;
        }
        if entry.browsers.is_empty() {
            entry.empty = Some(now);
        }
        if let Some(host) = &entry.host {
            host.say(ToHost::Left(at).write());
        }
    }

    /// A connection of a game server has gone. The room waits for the next one, unless that is
    /// there already.
    pub fn host_left(&mut self, room: &Room, line: &Arc<Line>, now: Instant) {
        if let Some(entry) = self.by_name.get_mut(room)
            && entry.is_host(line)
        {
            entry.host = None;
            entry.alone = Some(now);
            for (_, browser) in &entry.browsers {
                browser.say(ToBrowser::Away.write());
            }
        }
    }

    /// Counts what goes through a room.
    fn pass(&mut self, room: &Room, length: usize, now: Instant) -> Result<Duration, Close> {
        let amount = length as u64 + MESSAGE;
        // Without a room the connection is about to end.
        let entry = self.by_name.get_mut(room).ok_or(Close::Over)?;
        entry.passed += amount;
        let address = entry.address;
        if entry.passed > self.settings.room_mb << 20 {
            self.tally.count("amount of a room", address);
            self.end(room, Close::TooMuch);
            return Err(Close::TooMuch);
        }
        let wait = entry.meter.spend(&self.room_rate, amount, now);
        let is_light = entry.light.spend(&self.light_rate, amount, now).is_zero();
        let what = if !self.addresses.pass(address, amount, now) {
            "amount of an address"
        } else if self.day.add(amount, now) > self.settings.day_gb << 30 {
            "amount of the day"
        } else {
            let others = self.meter.spend(&self.rate, amount, now);
            return Ok(if is_light { wait } else { wait.max(others) });
        };
        self.tally.count(what, address);
        self.end(room, Close::TooMuch);
        Err(Close::TooMuch)
    }

    /// A browser sends something to the game server.
    pub fn from_browser(
        &mut self,
        room: &Room,
        length: usize,
        now: Instant,
    ) -> Result<Passing, Close> {
        let wait = self.pass(room, length, now)?;
        let to = self.by_name.get(room).and_then(|entry| entry.host.clone());
        Ok(Passing { to, wait })
    }

    /// The game server sends something to a browser.
    pub fn from_host(
        &mut self,
        room: &Room,
        line: &Arc<Line>,
        at: At,
        length: usize,
        now: Instant,
    ) -> Result<Passing, Close> {
        if !self
            .by_name
            .get(room)
            .is_some_and(|entry| entry.is_host(line))
        {
            return Err(Close::Replaced);
        }
        let wait = self.pass(room, length, now)?;
        let browsers = self.by_name.get(room).map(|entry| &entry.browsers);
        let to = browsers.and_then(|all| all.iter().find(|(other, _)| *other == at));
        Ok(Passing {
            to: to.map(|(_, line)| Arc::clone(line)),
            wait,
        })
    }

    /// The game server sends a browser away. No word about it comes back.
    pub fn dismiss(&mut self, room: &Room, line: &Arc<Line>, at: At, now: Instant) {
        if let Some(entry) = self.by_name.get_mut(room)
            && entry.is_host(line)
            && let Some(place) = entry.browsers.iter().position(|(other, _)| *other == at)
        {
            let browser = entry.browsers.swap_remove(place).1;
            browser.close(Close::Dismissed as u16);
            if entry.browsers.is_empty() {
                entry.empty = Some(now);
            }
            // Whoever comes again and again with a link that is used up takes from what the room has.
            self.mistake("dismissed", browser.address, now);
        }
    }

    /// The game server ends its room.
    pub fn end_by_host(&mut self, room: &Room, line: &Arc<Line>) {
        if self
            .by_name
            .get(room)
            .is_some_and(|entry| entry.is_host(line))
        {
            self.end(room, Close::Over);
        }
    }

    /// Ends a room for everybody.
    fn end(&mut self, room: &Room, why: Close) {
        if let Some(entry) = self.by_name.remove(room) {
            self.addresses.close(entry.address);
            for line in entry
                .host
                .iter()
                .chain(entry.browsers.iter().map(|(_, l)| l))
            {
                line.close(why as u16);
            }
        }
    }

    /// Counts a mistake of an address.
    pub fn mistake(&mut self, what: &'static str, address: IpAddr, now: Instant) {
        self.tally.count(what, address);
        self.addresses.mistake(address, now);
    }

    /// Ends rooms whose time is over. To be called about every second.
    pub fn sweep(&mut self, now: Instant) {
        let Settings {
            room_hours,
            empty_minutes,
            return_seconds,
            ..
        } = *self.settings;
        let over = |since: Option<Instant>, seconds: u64| {
            since.is_some_and(|t| now.saturating_duration_since(t) >= SECOND * u32_of(seconds))
        };
        let ended: Vec<_> = self
            .by_name
            .iter()
            .filter_map(|(room, entry)| {
                let why = if over(Some(entry.opened), room_hours * 3600) {
                    Close::Over
                } else if over(entry.alone, return_seconds) {
                    Close::NoRoom
                } else if over(entry.empty, empty_minutes * 60) {
                    Close::Empty
                } else {
                    return None;
                };
                Some((*room, why))
            })
            .collect();
        for (room, why) in ended {
            self.end(&room, why);
        }
        if self.by_name.capacity() > 1024 && self.by_name.len() < self.by_name.capacity() / 8 {
            self.by_name.shrink_to_fit();
        }
    }

    /// Takes over new orders, also for those who are here already.
    pub fn obey(&mut self, orders: Orders) {
        self.orders = orders;
        let is_off = self.orders.off.contains(&VERSION);
        let ended: Vec<_> = self
            .by_name
            .iter()
            .filter(|(room, entry)| {
                is_off || self.orders.ends(room) || self.orders.blocks(entry.address)
            })
            .map(|(room, _)| *room)
            .collect();
        let why = if is_off {
            Close::VersionOff
        } else {
            Close::Over
        };
        for room in ended {
            self.end(&room, why);
        }
        for (_, browser) in self.by_name.values().flat_map(|entry| &entry.browsers) {
            if self.orders.blocks(browser.address) {
                browser.close(Close::Over as u16);
            }
        }
    }

    /// Tells everybody that the service stops, and lets nobody in any more.
    pub fn stop(&mut self) {
        self.is_stopping = true;
        let rooms: Vec<_> = self.by_name.keys().copied().collect();
        for room in rooms {
            self.end(&room, Close::Restart);
        }
    }

    /// A line for each room, for the operator. It has addresses, but no name that lets anybody in.
    pub fn list(&self, now: Instant) -> Vec<String> {
        let mut rooms: Vec<_> = self.by_name.iter().collect();
        rooms.sort_by_key(|(_, entry)| entry.opened);
        rooms
            .into_iter()
            .map(|(room, entry)| {
                let minutes = now.saturating_duration_since(entry.opened).as_secs() / 60;
                let browsers: Vec<_> = entry
                    .browsers
                    .iter()
                    .map(|(_, line)| line.address.to_string())
                    .collect();
                format!(
                    "room {} of {}{}: {minutes} min, {} KB, browsers: {}",
                    Handle::from(room),
                    entry.address,
                    if entry.host.is_some() { "" } else { " (away)" },
                    entry.passed >> 10,
                    if browsers.is_empty() {
                        "none".to_owned()
                    } else {
                        browsers.join(", ")
                    },
                )
            })
            .collect()
    }
}

/// All settings with seconds are far below the bound.
fn u32_of(seconds: u64) -> u32 {
    u32::try_from(seconds).unwrap_or(u32::MAX)
}

impl std::fmt::Debug for Rooms {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Rooms({})", self.by_name.len())
    }
}
