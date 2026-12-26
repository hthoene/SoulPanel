//! Who connects from where, and what one address may take of the service.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::str::FromStr;
use std::time::{Duration, Instant};

use crate::Settings;
use crate::meter::{Day, Meter, Rate};

const HOUR: Duration = Duration::from_hours(1);

/// Addresses remembered at the same time. When there are more, those that have no connection are
/// forgotten, which gives them back what they have used up.
const REMEMBERED: usize = 20_000;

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
        let address = text.trim().parse::<IpAddr>().ok()?;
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
    day: Day,
}

impl Record {
    fn new(now: Instant) -> Self {
        Self {
            connections: 0,
            rooms: 0,
            opened: Meter::new(now),
            mistakes: Meter::new(now),
            day: Day::new(now),
        }
    }

    fn is_used(&self) -> bool {
        self.connections > 0 || self.rooms > 0
    }

    fn is_rested(&self, now: Instant) -> bool {
        self.opened.is_rested(now) && self.mistakes.is_rested(now) && self.day.used(now) == 0
    }
}

/// What one address may do.
#[derive(Debug, Clone, Copy)]
struct Limits {
    connections: u64,
    rooms: u64,
    opened: Rate,
    mistakes: Rate,
    day: u64,
}

impl Limits {
    fn new(settings: &Settings, times: u64) -> Self {
        let hourly = |amount: u64| Rate::new(amount * times, HOUR, amount * times);
        Self {
            connections: settings.address_connections * times,
            rooms: settings.address_rooms * times,
            opened: hourly(settings.address_new_rooms),
            mistakes: hourly(settings.address_mistakes),
            day: (settings.address_day_mb * times) << 20,
        }
    }
}

/// The records of all addresses.
#[derive(Debug)]
pub struct Addresses {
    records: HashMap<Source, Record>,
    usual: Limits,
    more: Limits,
    known: Vec<Network>,
}

impl Addresses {
    /// Nobody was here yet.
    pub fn new(settings: &Settings) -> Self {
        Self {
            records: HashMap::new(),
            usual: Limits::new(settings, 1),
            more: Limits::new(settings, settings.more_times),
            known: settings.more_for.clone(),
        }
    }

    fn at(&mut self, address: IpAddr, now: Instant) -> (&mut Record, &Limits) {
        let source = Source::from(address);
        if self.records.len() >= REMEMBERED && !self.records.contains_key(&source) {
            self.records.retain(|_, r| r.is_used() || !r.is_rested(now));
            if self.records.len() >= REMEMBERED {
                self.records.retain(|_, r| r.is_used());
            }
        }
        let known = self.known.iter().any(|network| network.contains(address));
        let limits = if known { &self.more } else { &self.usual };
        let record = self
            .records
            .entry(source)
            .or_insert_with(|| Record::new(now));
        (record, limits)
    }

    /// Counts a connection, if one more is allowed.
    pub fn connect(&mut self, address: IpAddr, now: Instant) -> bool {
        let (record, limits) = self.at(address, now);
        let free = record.connections < limits.connections;
        record.connections += u64::from(free);
        free
    }

    /// A counted connection has ended.
    pub fn disconnect(&mut self, address: IpAddr) {
        if let Some(record) = self.records.get_mut(&address.into()) {
            record.connections = record.connections.saturating_sub(1);
        }
    }

    /// Whether the address has made too many mistakes lately.
    pub fn is_shut_out(&mut self, address: IpAddr, now: Instant) -> bool {
        let (record, limits) = self.at(address, now);
        !record.mistakes.allows(&limits.mistakes, now)
    }

    /// Counts what no proper game server or browser does often.
    pub fn mistake(&mut self, address: IpAddr, now: Instant) {
        let (record, limits) = self.at(address, now);
        record.mistakes.spend(&limits.mistakes, 1, now);
    }

    /// Counts a new room, if one more is allowed.
    pub fn open(&mut self, address: IpAddr, now: Instant) -> bool {
        let (record, limits) = self.at(address, now);
        let free = record.rooms < limits.rooms
            && record.opened.allows(&limits.opened, now)
            && record.day.used(now) < limits.day;
        if free {
            record.rooms += 1;
            record.opened.spend(&limits.opened, 1, now);
        }
        free
    }

    /// A room goes on from another address, if that may have one more.
    pub fn move_room(&mut self, from: IpAddr, to: IpAddr, now: Instant) -> bool {
        if Source::from(from) == Source::from(to) {
            return true;
        }
        let (record, limits) = self.at(to, now);
        let free = record.rooms < limits.rooms;
        if free {
            record.rooms += 1;
            self.close(from);
        }
        free
    }

    /// A room has ended.
    pub fn close(&mut self, address: IpAddr) {
        if let Some(record) = self.records.get_mut(&address.into()) {
            record.rooms = record.rooms.saturating_sub(1);
        }
    }

    /// Counts what a room of this address passes on. `false`: that was too much for a day.
    pub fn pass(&mut self, address: IpAddr, amount: u64, now: Instant) -> bool {
        let (record, limits) = self.at(address, now);
        record.day.add(amount, now) <= limits.day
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
        Addresses::new(&settings)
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

    #[test]
    fn more_addresses_than_fit_do_not_take_more_memory() {
        let mut all = addresses(|_| ());
        let now = Instant::now();
        assert!(all.connect(ip("192.0.2.1"), now));
        for net in 0..3 * u128::try_from(REMEMBERED).unwrap() {
            all.mistake(IpAddr::V6((net << 64).into()), now);
            assert!(all.len() <= REMEMBERED);
        }
        assert!(all.records.contains_key(&ip("192.0.2.1").into()));
        all.sweep(now + HOUR);
        assert_eq!(all.len(), 1);
    }
}
