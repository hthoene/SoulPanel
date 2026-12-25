//! What the operator reads. Tokens, names of rooms and addresses of pages are never handed to this
//! module, and limits are counted instead of told one by one, so that nobody can flood the log.

use std::collections::BTreeMap;
use std::io::Write;
use std::net::IpAddr;

use crate::addresses::Source;

/// Addresses named for each limit in one minute.
const NAMED: usize = 10;

/// Writes a line. The time is added by whoever keeps the log.
pub fn line(text: &str) {
    // Whoever does not want the log does not have to read it.
    let _ = writeln!(std::io::stderr().lock(), "{text}");
}

#[derive(Debug, Default)]
struct Count {
    times: u64,
    by: BTreeMap<String, u64>,
}

/// How often limits were reached since the last line about it.
#[derive(Debug, Default)]
pub struct Tally {
    counts: BTreeMap<&'static str, Count>,
    with_addresses: bool,
}

impl Tally {
    /// Nothing reached yet.
    pub fn new(with_addresses: bool) -> Self {
        Self {
            counts: BTreeMap::new(),
            with_addresses,
        }
    }

    /// Counts one more.
    pub fn count(&mut self, what: &'static str, address: IpAddr) {
        let count = self.counts.entry(what).or_default();
        count.times += 1;
        if self.with_addresses {
            let name = match Source::from(address) {
                Source::V4(address) => address.to_string(),
                Source::V6(half) => {
                    format!("{}/64", std::net::Ipv6Addr::from(u128::from(half) << 64))
                }
            };
            if count.by.len() < NAMED || count.by.contains_key(&name) {
                *count.by.entry(name).or_default() += 1;
            }
        }
    }

    /// One line about everything since the last call, if there was anything.
    pub fn take(&mut self) -> Option<String> {
        let counts = std::mem::take(&mut self.counts);
        let parts: Vec<_> = counts
            .into_iter()
            .map(|(what, Count { times, by })| {
                let by: Vec<_> = by
                    .iter()
                    .map(|(who, times)| format!("{who} {times}"))
                    .collect();
                if by.is_empty() {
                    format!("{what} {times}")
                } else {
                    format!("{what} {times} ({})", by.join(", "))
                }
            })
            .collect();
        (!parts.is_empty()).then(|| format!("limits in the last minute: {}", parts.join("; ")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limits_are_counted_and_name_addresses_only_if_wanted() {
        for (with, line) in [
            (false, "a 12; b 1"),
            (
                true,
                "a 12 (192.0.2.1 11, 2001:db8::/64 1); b 1 (192.0.2.1 1)",
            ),
        ] {
            let mut tally = Tally::new(with);
            let home = "192.0.2.1".parse().unwrap();
            for _ in 0..11 {
                tally.count("a", home);
            }
            tally.count("b", home);
            tally.count("a", "2001:db8::7".parse().unwrap());
            assert_eq!(
                tally.take().unwrap(),
                format!("limits in the last minute: {line}")
            );
            assert_eq!(tally.take(), None);
        }
    }
}
