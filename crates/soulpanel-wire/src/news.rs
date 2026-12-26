//! What both sides say about the session itself: who the browser is, and what the game server tells
//! it before anything else. Everything here grows by new fields, which older sides pass over.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::Refused;
use crate::limits::Most;

/// What a browser says about itself. It can be made up, so it is shown and never decides anything.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Details {
    /// Such as "Firefox on Linux". Names the game server does not know become "A browser" and
    /// "another system": the game shows this next to the question for the code, and nobody else may
    /// write there.
    pub browser: String,
    /// The language of the site, such as `en`.
    pub language: String,
    /// The version of the site.
    pub site: String,
    /// What the site can do beyond the first version.
    pub can: Vec<String>,
    /// What the site takes, if that is more than the least.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub most: Option<Most>,
}

/// The names `site/src/browser.ts` gives.
const BROWSERS: [&str; 5] = ["Firefox", "Edge", "Opera", "Chrome", "Safari"];
const SYSTEMS: [&str; 6] = ["Android", "iPhone", "iPad", "Windows", "macOS", "Linux"];

fn known(name: &str) -> String {
    let (browser, system) = name.split_once(" on ").unwrap_or((name, ""));
    let one = |all: &[&'static str], name, other| {
        all.iter()
            .find(|one| **one == name)
            .map_or(other, |one| *one)
    };
    let browser = one(&BROWSERS, browser, "A browser");
    format!("{browser} on {}", one(&SYSTEMS, system, "another system"))
}

impl Details {
    /// These texts stand in chat and log, so they are short and hold no line breaks.
    pub(crate) fn checked(mut self) -> Result<Self, Refused> {
        let fits = |text: &str, most| text.len() <= most && !text.contains(char::is_control);
        if fits(&self.browser, 64) && fits(&self.language, 35) && fits(&self.site, 32) {
            // A later site may be able to do more than we want to keep.
            self.can.retain(|word| fits(word, 32));
            self.can.truncate(64);
            self.browser = known(&self.browser);
            Ok(self)
        } else {
            Err(Refused::Body)
        }
    }
}

/// What the game server tells about the session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "news", rename_all = "kebab-case")]
pub enum News {
    /// The person has to type this in the game.
    Code {
        /// Six digits.
        code: String,
    },
    /// The browser is in and may ask.
    Open {
        /// The version of the plugin.
        plugin: String,
        /// What the plugin can do beyond the first version.
        can: Vec<String>,
        /// What the plugin takes, if that is more than the least.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        most: Option<Most>,
    },
    /// The session is over for this browser. The connection ends after this message.
    End {
        /// Why.
        reason: End,
    },
}

/// Why a session is over for a browser. A site shows a reason it does not know as a plain end.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum End {
    /// Somebody said no, or typed too many wrong codes.
    Refused,
    /// Another browser uses this link.
    Used,
    /// Too many browsers wait at this link.
    Full,
    /// The link was not used in time.
    Expired,
    /// The same browser has opened the session in another tab.
    Elsewhere,
    /// Ended in the browser.
    Here,
    /// Ended in the game.
    Game,
    /// Nobody used it for too long.
    Idle,
    /// The game server stops, or loads the plugin anew.
    Stopping,
}

/// Writes a body.
pub fn write<T: Serialize>(value: &T) -> Result<Vec<u8>, Refused> {
    let mut bytes = Vec::new();
    ciborium::into_writer(value, &mut bytes).map_err(|_| Refused::Body)?;
    Ok(bytes)
}

/// Reads a body to its end.
pub fn read<T: DeserializeOwned>(mut bytes: &[u8]) -> Result<T, Refused> {
    let value = ciborium::de::from_reader_with_recursion_limit(&mut bytes, 32);
    value.ok().filter(|_| bytes.is_empty()).ok_or(Refused::Body)
}
