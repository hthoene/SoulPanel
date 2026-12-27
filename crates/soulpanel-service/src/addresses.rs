//! Who connects from where, and what one address may take of the service.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::str::FromStr;
use std::time::{Duration, Instant};

use crate::Settings;
use crate::meter::{Day, Meter, Rate};

const HOUR: Duration = Duration::from_hours(1);

/// Addresses remembered at the same time. When there are more, those that have no connection are
/// forgotten, which gives them back what they have used up; those with wrong guesses last.
const REMEMBERED: usize = 20_000;

/// Whoever has used up this part of the amount of a day is remembered in any case. No more than so
/// many addresses can have.
const MUCH: u64 = 2000;

/// What counts as one address: one of IPv4, a /64 of IPv6, which is what one customer gets at least.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Source {
    /// The whole address.
    V4(Ipv4Addr),
    /// Its first half.
    V6(u64),
}

impl From<IpAddr> for Source {
    fn from(address: IpAddr) -> Self {
        match address.to_canonical() {
            IpAddr::V4(address) => Self::V4(address),
            IpAddr::V6(address) => {
                let [a, b, c, d, ..] = address.segments();
                Self::V6(
                    [a, b, c, d]
                        .iter()
                        .fold(0, |all, &s| all << 16 | u64::from(s)),
                )
            }
        }
    }
}

/// What limits are counted for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Key {
    Source(Source),
    /// The first 48 bits of an address of IPv6: what one customer gets at most, with 65,536 times
    /// what is a [`Source`].
    Network(u64),
}

/// An address or a range of them, such as `203.0.113.0/24`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Network {
    address: IpAddr,
    length: u8,
}

impl FromStr for Network {
    type Err = ();

    fn from_str(text: &str) -> Result<Self, ()> {
        let (address, length) = match text.split_once('/') {
            Some((address, length)) => (address, Some(length)),
            None => (text, None),
        };
        let address = address.parse::<IpAddr>().map_err(drop)?;
        // One of IPv4 written as one of IPv6. A range of them stays as it is.
        let address = match length {
            Some(_) => address,
            None => address.to_canonical(),
        };
        let most = if address.is_ipv4() { 32 } else { 128 };
        let length = match length {
            Some(length) => length.parse().ok().filter(|l| *l <= most).ok_or(())?,
            None => most,
        };
        Ok(Self { address, length })
    }
}

impl Network {
    /// Whether the address lies in it.
    pub fn contains(&self, address: IpAddr) -> bool {
        let differ = match (self.address, address.to_canonical()) {
            (IpAddr::V4(own), IpAddr::V4(other)) => {
                u128::from(own.to_bits() ^ other.to_bits()) << 96
            }
            (IpAddr::V6(own), IpAddr::V6(other)) => own.to_bits() ^ other.to_bits(),
            _ => return false,
        };
        differ.leading_zeros() >= u32::from(self.length)
    }
}

/// The address a trusted proxy names: the last one in `X-Forwarded-For` that is not a trusted proxy
/// itself. Everything before it was written by the client and is worth nothing.
pub fn forwarded<'a>(
    headers: impl DoubleEndedIterator<Item = &'a str>,
    trusted: &[Network],
) -> Option<IpAddr> {
    let mut last = None;
    for text in headers.rev().flat_map(|header| header.rsplit(',')) {
        let address = text.trim().parse::<IpAddr>().ok()?.to_canonical();
        last = Some(address);
        if !trusted.iter().any(|network| network.contains(address)) {
            break;
        }
    }
    last
}

#[derive(Debug)]
struct Record {
    connections: u64,
    rooms: u64,
    opened: Meter,
    mistakes: Meter,
    guesses: Meter,
    day: Day,
}

impl Record {
    fn new(now: Instant) -> Self {
        Self {
            connections: 0,
            rooms: 0,
            opened: Meter::new(now),
            mistakes: Meter::new(now),
            guesses: Meter::new(now),
            day: Day::new(now),
        }
    }

    fn is_used(&self) -> bool {
        self.connections > 0 || self.rooms > 0
    }

    fn is_rested(&self, now: Instant) -> bool {
        let all = [self.opened, self.mistakes, self.guesses];
        all.iter().all(|meter| meter.is_rested(now)) && self.day.used(now) == 0
    }
}

/// What one address or network may do.
#[derive(Debug, Clone, Copy)]
struct Limits {
    connections: u64,
    rooms: u64,
    opened: Rate,
    mistakes: Rate,
    guesses: Rate,
    day: u64,
    /// How many times what one address gets.
    times: u64,
}

/// What is left of everything, a part of which is what one address may have at most: so a few of them
/// cannot take it all, however much a single one is allowed while there is enough.
#[derive(Debug, Clone, Copy)]
struct Share {
    most: u64,
    /// One of so many parts of what is left.
    part: u64,
    /// So much is no matter of sharing.
    least: u64,
}

impl Share {
    const fn of(&self, used: u64, times: u64) -> u64 {
        let part = self.most.saturating_sub(used).saturating_mul(times) / self.part;
        let least = self.least.saturating_mul(times);
        if part > least { part } else { least }
    }
}

impl Limits {
    fn new(settings: &Settings, times: u64) -> Self {
        let hourly = |amount: u64| Rate::new(amount * times, HOUR, amount * times);
        let day = settings.address_day_mb.saturating_mul(times);
        Self {
            connections: settings.address_connections * times,
            rooms: settings.address_rooms * times,
            opened: hourly(settings.address_new_rooms),
            mistakes: hourly(settings.address_mistakes),
            guesses: hourly(settings.address_guesses),
            day: day.saturating_mul(1 << 20),
            times,
        }
    }
}

/// The records of all addresses.
#[derive(Debug)]
pub struct Addresses {
    records: HashMap<Key, Record>,
    /// Of an address, and of the network it lies in.
    usual: (Limits, Limits),
    more: (Limits, Limits),
    known: Vec<Network>,
    has_networks: bool,
    /// Of all addresses together.
    all: Record,
    connections: Share,
    rooms: Share,
    day: Share,
}

impl Addresses {
    /// Nobody was here yet.
    pub fn new(settings: &Settings, now: Instant) -> Self {
        let networks = settings.network_times;
        let limits = |times| {
            let network = Limits::new(settings, times * networks);
            (Limits::new(settings, times), network)
        };
        Self {
            records: HashMap::new(),
            usual: limits(1),
            more: limits(settings.more_times),
            known: settings.more_for.clone(),
            has_networks: networks > 0,
            all: Record::new(now),
            // A browser that loads the page has more than ten for a moment.
            connections: Share {
                most: settings.connections,
                part: 20,
                least: 16,
            },
            rooms: Share {
                most: settings.rooms,
                part: 10,
                least: 2,
            },
            // A room that is there may use up what is meant for it.
            day: Share {
                most: settings.day_gb << 30,
                part: 10,
                least: settings.room_mb << 20,
            },
        }
    }

    /// What the address counts for, each with its limits.
    fn counts_for(&self, address: IpAddr) -> impl Iterator<Item = (Key, Limits)> + use<> {
        let is_known = self.known.iter().any(|network| network.contains(address));
        let (own, network) = if is_known { self.more } else { self.usual };
        let keys = self.keys(address).into_iter();
        keys.zip([own, network])
            .filter_map(|(key, limits)| Some((key?, limits)))
    }

    /// The address itself, and the network it lies in if that is limited.
    fn keys(&self, address: IpAddr) -> [Option<Key>; 2] {
        let source = Source::from(address);
        let network = match source {
            Source::V6(half) if self.has_networks => Some(Key::Network(half >> 16)),
            _ => None,
        };
        [Some(Key::Source(source)), network]
    }

    fn at(&mut self, key: Key, now: Instant) -> &mut Record {
        if self.records.len() >= REMEMBERED && !self.records.contains_key(&key) {
            self.records.retain(|_, r| r.is_used() || !r.is_rested(now));
            // Whoever has many addresses must not be able to wipe out wrong guesses with them, or what
            // they have used up. Guesses cost one for each record, so a network of IPv6 gets only a few.
            if self.records.len() >= REMEMBERED {
                let much = self.day.most / MUCH;
                let stays = |r: &Record| r.is_used() || r.day.used(now) > much;
                let has_guessed = |r: &Record| !r.guesses.is_rested(now);
                self.records
                    .retain(|key, r| stays(r) || has_guessed(r) || matches!(key, Key::Network(_)));
                if self.records.len() > REMEMBERED / 2 {
                    self.records.retain(|_, r| stays(r));
                }
            }
        }
        self.records.entry(key).or_insert_with(|| Record::new(now))
    }

    /// Whether everything the address counts for allows it.
    fn allows(
        &mut self,
        address: IpAddr,
        now: Instant,
        does: impl Fn(&Record, &Limits) -> bool,
    ) -> bool {
        self.counts_for(address)
            .all(|(key, limits)| does(self.at(key, now), &limits))
    }

    /// Changes what is there of everything the address counts for.
    fn give_back(&mut self, address: IpAddr, change: impl Fn(&mut Record)) {
        for key in self.keys(address).into_iter().flatten() {
            if let Some(record) = self.records.get_mut(&key) {
                change(record);
            }
        }
    }

    /// Counts a connection, if one more is allowed.
    pub fn connect(&mut self, address: IpAddr, now: Instant) -> bool {
        let (share, used) = (self.connections, self.all.connections);
        let is_free = self.allows(address, now, |r, limits| {
            r.connections < limits.connections.min(share.of(used, limits.times))
        });
        if is_free {
            self.all.connections += 1;
            for (key, _) in self.counts_for(address) {
                self.at(key, now).connections += 1;
            }
        }
        is_free
    }

    /// A counted connection has ended.
    pub fn disconnect(&mut self, address: IpAddr) {
        self.all.connections = self.all.connections.saturating_sub(1);
        self.give_back(address, |r| r.connections = r.connections.saturating_sub(1));
    }

    /// Whether the address has made too many mistakes lately. The others of its network have not.
    pub fn is_shut_out(&mut self, address: IpAddr, now: Instant) -> bool {
        let own = self.counts_for(address).next();
        own.is_some_and(|(key, limits)| !self.at(key, now).mistakes.allows(&limits.mistakes, now))
    }

    /// Counts what no proper game server or browser does often.
    pub fn mistake(&mut self, address: IpAddr, now: Instant) {
        if let Some((key, limits)) = self.counts_for(address).next() {
            self.at(key, now).mistakes.spend(&limits.mistakes, 1, now);
        }
    }

    /// Whether the address, and the network it lies in, may still guess.
    pub fn may_guess(&mut self, address: IpAddr, now: Instant) -> bool {
        self.allows(address, now, |r, limits| {
            r.guesses.allows(&limits.guesses, now)
        })
    }

    /// Counts a wrong password or token.
    pub fn guessed(&mut self, address: IpAddr, now: Instant) {
        for (key, limits) in self.counts_for(address) {
            self.at(key, now).guesses.spend(&limits.guesses, 1, now);
        }
    }

    /// Counts a new room, if one more is allowed.
    pub fn open(&mut self, address: IpAddr, now: Instant) -> bool {
        let (rooms, day) = (self.rooms, self.day);
        let (held, passed) = (self.all.rooms, self.passed(now));
        let is_free = self.allows(address, now, |r, limits| {
            r.rooms < limits.rooms.min(rooms.of(held, limits.times))
                && r.opened.allows(&limits.opened, now)
                && r.day.used(now) < limits.day.min(day.of(passed, limits.times))
        });
        if is_free {
            self.all.rooms += 1;
            for (key, limits) in self.counts_for(address) {
                let record = self.at(key, now);
                record.rooms += 1;
                record.opened.spend(&limits.opened, 1, now);
            }
        }
        is_free
    }

    /// A room goes on from another address, if that may have one more.
    pub fn move_room(&mut self, from: IpAddr, to: IpAddr, now: Instant) -> bool {
        // Where it counts already it is not one more.
        self.close(from);
        let (share, held) = (self.rooms, self.all.rooms);
        let is_free = Source::from(from) == Source::from(to)
            || self.allows(to, now, |r, limits| {
                r.rooms < limits.rooms.min(share.of(held, limits.times))
            });
        let at = if is_free { to } else { from };
        self.all.rooms += 1;
        for (key, _) in self.counts_for(at) {
            self.at(key, now).rooms += 1;
        }
        is_free
    }

    /// A room has ended.
    pub fn close(&mut self, address: IpAddr) {
        self.all.rooms = self.all.rooms.saturating_sub(1);
        self.give_back(address, |r| r.rooms = r.rooms.saturating_sub(1));
    }

    /// What all rooms together have passed on in the running 24 hours.
    pub fn passed(&self, now: Instant) -> u64 {
        self.all.day.used(now)
    }

    /// Counts what a room of this address passes on. `false`: that was too much for a day.
    pub fn pass(&mut self, address: IpAddr, amount: u64, now: Instant) -> bool {
        let share = self.day;
        let passed = self.all.day.add(amount, now);
        self.counts_for(address)
            .fold(true, |is_free, (key, limits)| {
                let most = limits.day.min(share.of(passed, limits.times));
                self.at(key, now).day.add(amount, now) <= most && is_free
            })
    }

    /// Forgets addresses about which there is nothing to know any more.
    pub fn sweep(&mut self, now: Instant) {
        self.records.retain(|_, r| r.is_used() || !r.is_rested(now));
        if self.records.capacity() > 1024 && self.records.len() < self.records.capacity() / 8 {
            self.records.shrink_to_fit();
        }
    }

    /// How many are remembered.
    pub fn len(&self) -> usize {
        self.records.len()
    }

    /// Whether none is remembered.
    pub fn is_empty(&self) -> bool {
        self.records.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    fn addresses(change: impl FnOnce(&mut Settings)) -> Addresses {
        let mut settings = Settings::default();
        change(&mut settings);
        Addresses::new(&settings, Instant::now())
    }

    #[test]
    fn ipv6_counts_by_its_first_half() {
        let same = Source::from(ip("2001:db8:1:2::1"));
        assert_eq!(same, ip("2001:db8:1:2:ffff::9").into());
        assert_ne!(same, ip("2001:db8:1:3::1").into());
        assert_eq!(Source::from(ip("::ffff:192.0.2.1")), ip("192.0.2.1").into());

        let mut all = addresses(|s| s.address_connections = 2);
        let now = Instant::now();
        assert!(all.connect(ip("2001:db8:1:2::1"), now));
        assert!(all.connect(ip("2001:db8:1:2::2"), now));
        assert!(!all.connect(ip("2001:db8:1:2::3"), now));
        assert!(all.connect(ip("2001:db8:1:3::3"), now));
        all.disconnect(ip("2001:db8:1:2::9"));
        assert!(all.connect(ip("2001:db8:1:2::3"), now));
    }

    #[test]
    fn networks_hold_what_they_should() {
        let holds =
            |network: &str, address| network.parse::<Network>().unwrap().contains(ip(address));
        assert!(holds("192.0.2.0/24", "192.0.2.255") && !holds("192.0.2.0/24", "192.0.3.0"));
        assert!(holds("192.0.2.7", "::ffff:192.0.2.7") && !holds("192.0.2.7", "192.0.2.6"));
        assert!(holds("::ffff:192.0.2.7", "192.0.2.7"));
        assert!(holds("0.0.0.0/0", "8.8.8.8") && !holds("0.0.0.0/0", "::1"));
        assert!(holds("2001:db8::/32", "2001:db8:ff::1") && !holds("2001:db8::/32", "2001:db9::"));
        for wrong in [
            "",
            "192.0.2.0/33",
            "::/129",
            "192.0.2.0/",
            "host",
            "192.0.2.0/-1",
        ] {
            assert!(wrong.parse::<Network>().is_err(), "{wrong}");
        }
    }

    #[test]
    fn only_the_last_foreign_address_of_the_header_counts() {
        let trusted = ["10.0.0.0/8".parse().unwrap()];
        let from = |headers: &[&str]| forwarded(headers.iter().copied(), &trusted);
        assert_eq!(from(&["192.0.2.1"]), Some(ip("192.0.2.1")));
        assert_eq!(
            from(&["6.6.6.6, 192.0.2.1, 10.0.0.2"]),
            Some(ip("192.0.2.1"))
        );
        assert_eq!(from(&["6.6.6.6", "192.0.2.1"]), Some(ip("192.0.2.1")));
        assert_eq!(from(&["10.0.0.3, 10.0.0.2"]), Some(ip("10.0.0.3")));
        assert_eq!(from(&["::ffff:192.0.2.1"]), Some(ip("192.0.2.1")));
        // Behind Cloudflare, but called past it: the caller, whatever they say.
        assert_eq!(from(&["10.0.0.3, 192.0.2.1"]), Some(ip("192.0.2.1")));
        assert_eq!(from(&["unknown, 192.0.2.1"]), Some(ip("192.0.2.1")));
        assert_eq!(from(&["6.6.6.6, unknown"]), None);
        assert_eq!(from(&[]), None);
    }

    #[test]
    fn new_rooms_and_mistakes_are_allowed_again_with_time() {
        let mut all = addresses(|s| {
            s.address_new_rooms = 2;
            s.address_mistakes = 1;
        });
        let (now, home) = (Instant::now(), ip("192.0.2.1"));
        assert!(all.open(home, now) && all.open(home, now) && !all.open(home, now));
        assert!(all.open(home, now + HOUR / 2));
        assert!(!all.is_shut_out(home, now));
        all.mistake(home, now);
        assert!(all.is_shut_out(home, now) && !all.is_shut_out(ip("192.0.2.2"), now));
        assert!(!all.is_shut_out(home, now + HOUR));
    }

    #[test]
    fn listed_addresses_get_more() {
        let mut all = addresses(|s| {
            s.address_rooms = 1;
            s.more_times = 3;
            s.more_for = vec!["192.0.2.0/24".parse().unwrap()];
        });
        let now = Instant::now();
        let mut opened = |from| (0..9).filter(|_| all.open(ip(from), now)).count();
        assert_eq!((opened("192.0.2.1"), opened("198.51.100.1")), (3, 1));
    }

    /// How many of 20 are allowed, each from another /64 of the same /48.
    fn all_over(network: &str, mut allows: impl FnMut(IpAddr) -> bool) -> usize {
        let from = (0..20).map(|half| ip(&format!("{network}:{half:x}::1")));
        from.filter(|from| allows(*from)).count()
    }

    #[test]
    fn a_network_of_ipv6_gets_what_a_few_addresses_do() {
        let now = Instant::now();
        let limited = |times| {
            addresses(|s| {
                s.network_times = times;
                s.address_rooms = 2;
                s.address_connections = 1;
                s.address_new_rooms = 3;
                s.address_day_mb = 1;
            })
        };
        let mut all = limited(4);
        assert_eq!(all_over("2001:db8:1", |from| all.connect(from, now)), 4);
        assert!(all.connect(ip("2001:db8:2::1"), now));
        all.disconnect(ip("2001:db8:1::1"));
        assert!(all.connect(ip("2001:db8:1:99::1"), now));

        assert_eq!(all_over("2001:db8:1", |from| all.open(from, now)), 8);
        // One that is there may go on from its own network, but no other from there.
        assert!(all.move_room(ip("2001:db8:1::1"), ip("2001:db8:1:77::1"), now));
        assert!(all.open(ip("2001:db8:2::1"), now));
        assert!(!all.move_room(ip("2001:db8:2::1"), ip("2001:db8:1:78::1"), now));
        for half in 1..8 {
            all.close(ip(&format!("2001:db8:1:{half:x}::1")));
        }
        all.close(ip("2001:db8:1:77::1"));
        // Eight and four are what may be new in an hour.
        assert_eq!(all_over("2001:db8:1", |from| all.open(from, now)), 4);

        let half = |all: &mut Addresses, from| all.pass(from, 1 << 19, now);
        assert_eq!(all_over("2001:db8:1", |from| half(&mut all, from)), 8);
        assert!(half(&mut all, ip("2001:db8:2::1")));

        let mut all = limited(0);
        assert_eq!(all_over("2001:db8:1", |from| all.connect(from, now)), 20);
    }

    #[test]
    fn a_crowd_of_addresses_does_not_wipe_out_wrong_guesses() {
        let mut all = addresses(|s| s.address_guesses = 3);
        let (now, home) = (Instant::now(), ip("192.0.2.1"));
        for _ in 0..3 {
            all.guessed(home, now);
        }
        for net in 0..3 * u128::try_from(REMEMBERED).unwrap() {
            let from = IpAddr::V6((net << 64).into());
            if all.connect(from, now) {
                all.disconnect(from);
            }
            all.mistake(from, now);
        }
        assert!(!all.may_guess(home, now));
        assert!(all.may_guess(home, now + HOUR));
    }

    #[test]
    fn a_crowd_of_addresses_does_not_wipe_out_what_was_passed_on() {
        let mut all = addresses(|s| s.address_day_mb = 100);
        let (now, home) = (Instant::now(), ip("2001:db8:1:1::1"));
        assert!(!all.pass(home, 401 << 20, now));
        // All of them from the same network.
        for net in 2..u128::from(u16::MAX) {
            let from = u128::from(0x2001_0db8_0001_u64) << 80 | net << 64;
            all.mistake(IpAddr::V6(from.into()), now);
        }
        assert!(all.len() <= REMEMBERED);
        assert!(!all.open(home, now), "the address begins anew");
        assert!(
            !all.open(ip("2001:db8:1:2::1"), now),
            "its network begins anew"
        );
    }

    #[test]
    fn more_addresses_than_fit_do_not_take_more_memory() {
        let mut all = addresses(|_| ());
        let now = Instant::now();
        assert!(all.connect(ip("192.0.2.1"), now));
        for net in 0..3 * u128::try_from(REMEMBERED).unwrap() {
            all.guessed(IpAddr::V6((net << 64).into()), now);
            assert!(all.len() <= REMEMBERED);
        }
        let first = Key::Source(ip("192.0.2.1").into());
        assert!(all.records.contains_key(&first));
        all.sweep(now + HOUR);
        assert_eq!(all.len(), 1);
    }
}
