//! What the operator wants while the service runs: a file, read at the start and after the signal
//! HUP. So there is no way in from the network, and it holds after a restart as well.

use std::collections::BTreeSet;
use std::fmt;
use std::net::IpAddr;
use std::path::Path;

use ring::digest;
use soulpanel_wire::{Link, Room};

use crate::addresses::Network;

/// The letters of a link that name the room: the version and 22 of base64url.
const LETTERS: usize = 23;

/// The short name of a room for the operator. It says which one is meant and lets nobody in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Handle(u32);

impl From<&Room> for Handle {
    fn from(room: &Room) -> Self {
        let mut context = digest::Context::new(&digest::SHA256);
        context.update(b"soulpanel handle");
        context.update(&room.0);
        let digest = context.finish();
        let first = digest.as_ref().first_chunk().copied().unwrap_or_default();
        Self(u32::from_be_bytes(first))
    }
}

impl fmt::Display for Handle {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:08x}", self.0)
    }
}

/// The orders in force.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Orders {
    blocked: Vec<Network>,
    ended: BTreeSet<Handle>,
    /// Main versions of site and protocol that are switched off.
    pub off: BTreeSet<u8>,
}

impl Orders {
    /// Reads the file. An error names the line.
    pub fn load(path: &Path) -> Result<Self, String> {
        let text = std::fs::read_to_string(path).map_err(|error| error.to_string())?;
        Self::parse(&text)
    }

    /// Reads orders, one in each line; `#` begins a remark.
    pub fn parse(text: &str) -> Result<Self, String> {
        let mut orders = Self::default();
        for (number, line) in text.lines().enumerate() {
            let line = line.split('#').next().unwrap_or_default();
            let words: Vec<&str> = line.split_whitespace().collect();
            let done = match words[..] {
                [] => Ok(()),
                ["block", network] => network
                    .parse()
                    .map(|network| orders.blocked.push(network))
                    .map_err(|()| "block needs an address such as 192.0.2.7 or 2001:db8::/32"),
                ["end", room] => handle(room).map(|room| {
                    orders.ended.insert(room);
                }),
                ["version-off", version] => version
                    .parse()
                    .map(|version| {
                        orders.off.insert(version);
                    })
                    .map_err(|_| "version-off needs a main version such as 1"),
                _ => Err("the orders are: block <address>, end <room>, version-off <number>"),
            };
            done.map_err(|what| format!("line {}: {what}", number + 1))?;
        }
        Ok(orders)
    }

    /// Whether this address is blocked.
    pub fn blocks(&self, address: IpAddr) -> bool {
        self.blocked.iter().any(|network| network.contains(address))
    }

    /// Whether this room was ended.
    pub fn ends(&self, room: &Room) -> bool {
        !self.ended.is_empty() && self.ended.contains(&room.into())
    }

    /// How many orders there are.
    pub fn len(&self) -> usize {
        self.blocked.len() + self.ended.len() + self.off.len()
    }

    /// Whether there is none.
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// A room as the list of rooms names it, or by the beginning of its link.
fn handle(text: &str) -> Result<Handle, &'static str> {
    if text.len() == 8 {
        return u32::from_str_radix(text, 16)
            .map(Handle)
            .map_err(|_| "this is no name from the list of rooms");
    }
    if text.len() > LETTERS {
        return Err("only the first 23 letters behind the # of a link: the rest is secret");
    }
    // The other two parts do not matter here.
    Link::parse(&format!("{text:A<65}"))
        .ok()
        .filter(|_| text.len() == LETTERS)
        .map(|link| Handle::from(&link.room))
        .ok_or("end needs a name from the list of rooms, or the first 23 letters behind the # of a link")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orders_are_read() {
        let link = Link {
            room: Room(std::array::from_fn(|n| u8::try_from(n * 11).unwrap())),
            secret: [255; 16],
            server: [7; 16],
        };
        let name = Handle::from(&link.room);
        for room in [name.to_string(), link.to_string()[..23].to_owned()] {
            let text = format!("# all\n\nblock 192.0.2.0/24 # them\n end {room}\nversion-off 1\n");
            let orders = Orders::parse(&text).unwrap();
            assert_eq!(orders.len(), 3);
            assert!(orders.blocks("192.0.2.9".parse().unwrap()));
            assert!(!orders.blocks("192.0.3.9".parse().unwrap()));
            assert!(orders.ends(&link.room) && !orders.ends(&Room([0; 16])));
            assert!(orders.off.contains(&1));
        }
        assert!(Orders::parse("").unwrap().is_empty());
        for wrong in [
            "block",
            "block host",
            "end",
            "end 1234567z",
            "version-off x",
            "stop",
        ] {
            let error = Orders::parse(&format!("\n{wrong}")).unwrap_err();
            assert!(error.starts_with("line 2: "), "{error}");
        }
        assert!(
            Orders::parse(&format!("end {link}"))
                .unwrap_err()
                .contains("secret")
        );
    }
}
