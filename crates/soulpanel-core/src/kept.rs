//! What of a session is on the disk, so that it goes on after a restart of the game server.

use serde_json::{Value, json};
use soulkit::command::Sender;
use soulpanel_wire::Invitation;
use soulpanel_wire::exchange::BrowserKey;

use crate::data::{hex, unhex};
use crate::desk::{Guest, Owner, Scope};
use crate::rights::Known;

/// A session as the disk has it.
#[derive(Debug)]
pub struct Kept {
    /// Its number.
    pub number: u32,
    /// Whose it is.
    pub owner: Owner,
    pub(crate) scope: Scope,
    pub(crate) invitation: Invitation,
    /// The key and the name of its browser, once one is in.
    pub(crate) browser: Option<(BrowserKey, String)>,
    /// When it began, in seconds since 1970.
    pub since: u64,
    pub(crate) known: Known,
    /// Stands for the roles it began with.
    pub(crate) roles: String,
}

impl Kept {
    /// As it is written.
    pub(crate) fn write(&self) -> Value {
        let guest = self.owner.guest.as_ref();
        json!({
            "number": self.number,
            "player": self.owner.player().map(|player| format!("{player:032x}")),
            "name": self.owner.name,
            "guest": guest.map(|guest| json!({ "name": guest.name, "role": guest.role })),
            "plugin": self.scope.plugin,
            "page": self.scope.page,
            "invitation": hex(&self.invitation.write()),
            "browser": self.browser.as_ref()
                .map(|(key, name)| json!({ "key": hex(&key.0), "name": name })),
            "since": self.since,
            "rights": self.known.write(),
            "roles": self.roles,
        })
    }

    /// What [`write`](Self::write) gave, unless somebody has damaged it.
    pub(crate) fn read(from: &Value) -> Option<Self> {
        let text = |from: &Value, name: &str| from[name].as_str().map(str::to_owned);
        let who = match &from["player"] {
            Value::Null => Sender::Console,
            player => Sender::Player(u128::from_str_radix(player.as_str()?, 16).ok()?),
        };
        let guest = match &from["guest"] {
            Value::Null => None,
            guest => Some(Guest {
                name: text(guest, "name")?,
                role: text(guest, "role")?,
            }),
        };
        let browser = match &from["browser"] {
            Value::Null => None,
            browser => {
                let key = unhex(browser["key"].as_str()?)?;
                Some((BrowserKey(key.try_into().ok()?), text(browser, "name")?))
            }
        };
        let invitation = unhex(from["invitation"].as_str()?)?;
        let random = ring::rand::SystemRandom::new();
        Some(Self {
            number: u32::try_from(from["number"].as_u64()?).ok()?,
            owner: Owner {
                who,
                name: text(from, "name")?,
                guest,
            },
            scope: Scope {
                plugin: text(from, "plugin"),
                page: text(from, "page"),
            },
            invitation: Invitation::read(&invitation, &random).ok()?,
            browser,
            since: from["since"].as_u64()?,
            known: Known::read(&from["rights"])?,
            roles: text(from, "roles")?,
        })
    }
}
