//! What the operator can set: environment variables, each with a default.

use std::ffi::OsString;
use std::fmt;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::PathBuf;

use crate::addresses::Network;

/// What all names begin with.
const PREFIX: &str = "SOULPANEL_";

/// The shortest password and the shortest token.
const PASSWORD: usize = 8;
const TOKEN: usize = 20;

/// What nobody may read, not even where settings are printed for a programmer.
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(String);

impl Secret {
    /// Keeps this.
    pub fn new(text: &str) -> Self {
        Self(text.to_owned())
    }

    /// For comparing.
    pub fn bytes(&self) -> &[u8] {
        self.0.as_bytes()
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("(secret)")
    }
}

/// A setting that is a whole number.
#[derive(Debug, Clone, Copy)]
pub struct Number {
    /// The variable, without its beginning.
    pub name: &'static str,
    /// What holds without it.
    pub default: u64,
    /// The smallest and the largest value.
    pub range: (u64, u64),
    /// What it does.
    pub about: &'static str,
}

macro_rules! numbers {
    ($($field:ident: $name:literal = $default:literal, $least:literal to $most:literal, $about:literal;)+) => {
        /// All settings.
        #[derive(Debug, Clone)]
        pub struct Settings {
            $(#[doc = $about] pub $field: u64,)+
            /// Address and port to listen at.
            pub listen: SocketAddr,
            /// What browsers have to be told by their person.
            pub password: Option<Secret>,
            /// What game servers show, each one of them.
            pub tokens: Vec<Secret>,
            /// Proxies whose `X-Forwarded-For` is believed.
            pub trusted_proxies: Vec<Network>,
            /// Origins of pages that may connect, besides the page of the service itself.
            pub origins: Vec<String>,
            /// Addresses that get more.
            pub more_for: Vec<Network>,
            /// The file with the operator's orders.
            pub orders: Option<PathBuf>,
            /// A folder with another website than the one in the program.
            pub site: Option<PathBuf>,
            /// Who runs the service, for the page about privacy.
            pub operator: String,
            /// Whether messages about limits name addresses.
            pub log_addresses: bool,
        }

        /// The settings that are numbers.
        pub const NUMBERS: &[Number] = &[
            $(Number { name: $name, default: $default, range: ($least, $most), about: $about },)+
        ];

        impl Default for Settings {
            fn default() -> Self {
                Self {
                    $($field: $default,)+
                    listen: (Ipv4Addr::UNSPECIFIED, 8080).into(),
                    password: None,
                    tokens: Vec::new(),
                    trusted_proxies: Vec::new(),
                    origins: Vec::new(),
                    more_for: Vec::new(),
                    orders: None,
                    site: None,
                    operator: String::new(),
                    log_addresses: false,
                }
            }
        }

        impl Settings {
            fn number(&mut self, name: &str) -> Option<(&mut u64, u64, u64)> {
                match name {
                    $($name => Some((&mut self.$field, $least, $most)),)+
                    _ => None,
                }
            }
        }
    };
}

numbers! {
    rooms: "ROOMS" = 1000, 1 to 100_000, "Rooms at the same time.";
    room_mb: "ROOM_MB" = 100, 1 to 100_000, "What a room passes on in its whole life, in MB. Then it ends.";
    room_kb_per_second: "ROOM_KB_PER_SECOND" = 256, 16 to 1_000_000, "How fast a room passes on after its burst, in KB a second. What is faster waits.";
    room_burst_mb: "ROOM_BURST_MB" = 4, 1 to 1000, "What a room passes on at full speed after a rest, in MB.";
    room_hours: "ROOM_HOURS" = 24, 1 to 720, "How long a room lives at most, in hours.";
    empty_minutes: "EMPTY_MINUTES" = 15, 1 to 1440, "How long a room lives without a browser, in minutes.";
    return_seconds: "RETURN_SECONDS" = 60, 5 to 3600, "How long a room waits for its game server to come back, in seconds.";
    room_browsers: "ROOM_BROWSERS" = 8, 8 to 256, "Browsers in one room at the same time, if its game server takes more than 8.";
    address_rooms: "ADDRESS_ROOMS" = 50, 1 to 100_000, "Rooms from one address at the same time.";
    address_new_rooms: "ADDRESS_NEW_ROOMS" = 300, 1 to 1_000_000, "New rooms from one address in an hour.";
    address_connections: "ADDRESS_CONNECTIONS" = 128, 1 to 100_000, "Connections from one address at the same time.";
    address_mistakes: "ADDRESS_MISTAKES" = 60, 5 to 1_000_000, "Mistakes of one address in an hour: a wrong or missing first message, a room that does not exist, being sent away by a game server, reading too slowly. Then it is not let in for a while.";
    address_guesses: "ADDRESS_GUESSES" = 20, 3 to 1_000_000, "Wrong passwords and tokens of one address in an hour. Then right ones are refused as well for a while.";
    address_day_mb: "ADDRESS_DAY_MB" = 5000, 1 to 100_000_000, "What the rooms of one address pass on in 24 hours, in MB.";
    network_times: "NETWORK_TIMES" = 4, 0 to 1000, "How many times the limits for one address (rooms, new rooms, connections, amount, wrong passwords) hold for a whole /48 of IPv6, which can be all of one customer. 0: without a limit of its own.";
    more_times: "MORE_TIMES" = 10, 1 to 1000, "How many times the limits for one address hold for those in `SOULPANEL_MORE_FOR`.";
    connections: "CONNECTIONS" = 5000, 10 to 1_000_000, "Connections at the same time.";
    mb_per_second: "MB_PER_SECOND" = 8, 1 to 10_000, "How fast all rooms together pass on, in MB a second. What is faster waits.";
    day_gb: "DAY_GB" = 50, 1 to 1_000_000, "What all rooms together pass on in 24 hours, in GB.";
    waiting_kb: "WAITING_KB" = 512, 320 to 65_536, "What may wait to be sent over one connection, in KB.";
    waiting_mb: "WAITING_MB" = 256, 8 to 1_000_000, "What may wait in all connections together, in MB. One address gets a quarter of it at most.";
    slow_seconds: "SLOW_SECONDS" = 30, 2 to 600, "How long one message of at most 256 KB may take, in seconds. Then the connection ends.";
    silent_seconds: "SILENT_SECONDS" = 90, 10 to 3600, "How long nothing may be heard, in seconds. Three times as often the service asks for a sign of life.";
    first_seconds: "FIRST_SECONDS" = 10, 1 to 600, "How long a connection may take to say what it wants, in seconds.";
}

/// A setting that is no number.
#[derive(Debug, Clone, Copy)]
pub struct Other {
    /// The variable, without its beginning.
    pub name: &'static str,
    /// What holds without it, as one would write it; empty if that is nothing.
    pub default: &'static str,
    /// The same in words, if it is nothing.
    pub without: &'static str,
    /// What it does.
    pub about: &'static str,
}

const fn other(name: &'static str, without: &'static str, about: &'static str) -> Other {
    Other {
        name,
        default: "",
        without,
        about,
    }
}

/// The settings that are no numbers. What most people look for comes first.
pub const OTHERS: &[Other] = &[
    other(
        "OPERATOR",
        "nobody",
        "Who runs the service, for the page `privacy.html`: name, address, a way to reach them, and which company the machine stands at. Lines are kept.",
    ),
    other(
        "PASSWORD",
        "none",
        "A password, of 8 letters or more: browsers get the page only after it was typed. It needs `SOULPANEL_TOKEN` as well.",
    ),
    other(
        "PASSWORD_FILE",
        "none",
        "A file with the password, instead of `SOULPANEL_PASSWORD`.",
    ),
    other(
        "TOKEN",
        "none",
        "What a game server has to have as `site.token` in its settings: 20 letters or more, without spaces. Several are divided by commas, such as one for each server.",
    ),
    other(
        "TOKEN_FILE",
        "none",
        "A file with the tokens, instead of `SOULPANEL_TOKEN`.",
    ),
    other(
        "TRUSTED_PROXIES",
        "nobody",
        "Addresses of proxies in front of the service, such as `127.0.0.1, 10.0.0.0/8`. Only from them is the visitor's address taken from `X-Forwarded-For`: the last one there that is not in this list.",
    ),
    other(
        "ORDERS",
        "none",
        "The file with the operator's orders. It is read at the start and after the signal HUP.",
    ),
    Other {
        name: "LOG_ADDRESSES",
        default: "false",
        without: "",
        about: "Whether messages about limits name addresses. If so, delete the log after 14 days.",
    },
    Other {
        name: "LISTEN",
        default: "0.0.0.0:8080",
        without: "",
        about: "Address and port to listen at. `[::]:8080` takes IPv6 as well. With Docker Compose leave it as it is.",
    },
    other(
        "ORIGINS",
        "none",
        "Origins of other pages that may connect, such as `https://panel.example.org`. The service's own page always may.",
    ),
    other(
        "MORE_FOR",
        "nobody",
        "Addresses that get more, such as those of hosting companies, where many game servers share one.",
    ),
    other(
        "SITE",
        "the one in the program",
        "A folder with another website, with one folder for each main version.",
    ),
];

/// A value that does not fit.
#[derive(Debug, PartialEq, Eq)]
pub struct Wrong {
    /// The whole name of the variable.
    pub name: String,
    /// What it says, unless that is secret.
    pub value: Option<String>,
    /// What it could say.
    pub expected: String,
}

impl fmt::Display for Wrong {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let Self {
            name,
            value,
            expected,
        } = self;
        match value {
            Some(value) => write!(f, "{name} is \"{value}\", but should be {expected}"),
            None => write!(f, "{name} should be {expected}"),
        }
    }
}

impl std::error::Error for Wrong {}

/// A list, divided by commas, spaces or lines.
fn list<T>(value: &str, one: impl Fn(&str) -> Option<T>) -> Option<Vec<T>> {
    value
        .split(|c: char| c == ',' || c.is_whitespace())
        .filter(|part| !part.is_empty())
        .map(one)
        .collect()
}

/// Said if there is both a value and a file with it.
const TWICE: &str = "given once: by itself or as a file";

/// Reads a file with a secret. An empty one would leave the service open to everybody.
fn read(path: &str) -> Result<String, String> {
    let text = std::fs::read_to_string(path)
        .map_err(|error| format!("a file the service can read ({error})"))?;
    if text.trim().is_empty() {
        return Err("a file that is not empty".to_owned());
    }
    Ok(text)
}

fn origin(text: &str) -> Option<String> {
    let host = text
        .strip_prefix("https://")
        .or_else(|| text.strip_prefix("http://"))?;
    (!host.is_empty() && !host.contains('/')).then(|| text.to_ascii_lowercase())
}

impl Settings {
    /// The variables whose value is text. One of ours that is none is a mistake: passed over, a
    /// password would leave the service open to everybody.
    pub fn texts(
        variables: impl IntoIterator<Item = (OsString, OsString)>,
    ) -> Result<Vec<(String, String)>, Wrong> {
        let mut all = Vec::new();
        for (name, value) in variables {
            let Ok(name) = name.into_string() else {
                continue;
            };
            match value.into_string() {
                Ok(value) => all.push((name, value)),
                Err(_) if name.starts_with(PREFIX) => {
                    return Err(Wrong {
                        name,
                        value: None,
                        expected: "text in UTF-8".to_owned(),
                    });
                }
                Err(_) => {}
            }
        }
        Ok(all)
    }

    /// Reads environment variables. Gives the settings and the names it does not know, which may
    /// belong to something else.
    pub fn read(
        variables: impl IntoIterator<Item = (String, String)>,
    ) -> Result<(Self, Vec<String>), Wrong> {
        let mut settings = Self::default();
        let mut unknown = Vec::new();
        for (whole, value) in variables {
            let Some(name) = whole.strip_prefix(PREFIX) else {
                continue;
            };
            let value = value.trim();
            match settings.set(name, value) {
                Ok(true) => {}
                Ok(false) => unknown.push(whole),
                Err(expected) => {
                    // Some write the secret itself where the name of its file belongs.
                    let is_secret = name.starts_with("PASSWORD") || name.starts_with("TOKEN");
                    return Err(Wrong {
                        value: (!is_secret).then(|| value.to_owned()),
                        name: whole,
                        expected,
                    });
                }
            }
        }
        if settings.password.is_some() && settings.tokens.is_empty() {
            return Err(Wrong {
                name: format!("{PREFIX}PASSWORD"),
                value: None,
                expected: format!("set together with {PREFIX}TOKEN: game servers cannot type it"),
            });
        }
        unknown.sort();
        Ok((settings, unknown))
    }

    /// Whether there is such a setting; or what its value should be.
    fn set(&mut self, name: &str, value: &str) -> Result<bool, String> {
        if let Some((number, least, most)) = self.number(name) {
            *number = value
                .parse()
                .ok()
                .filter(|n| (least..=most).contains(n))
                .ok_or_else(|| format!("a whole number from {least} to {most}"))?;
            return Ok(true);
        }
        let networks = || {
            list(value, |text| text.parse().ok())
                .ok_or("a list of addresses such as 192.0.2.7, 10.0.0.0/8, 2001:db8::/32")
        };
        let path = || (!value.is_empty()).then(|| PathBuf::from(value));
        match name {
            "LISTEN" => {
                self.listen = value
                    .parse()
                    .map_err(|_| "an address with a port, such as 0.0.0.0:8080 or [::]:8080")?;
            }
            "TRUSTED_PROXIES" => self.trusted_proxies = networks()?,
            "MORE_FOR" => self.more_for = networks()?,
            "ORIGINS" => {
                self.origins = list(value, origin)
                    .ok_or("a list such as https://panel.example.org, without a path")?;
            }
            "ORDERS" => self.orders = path(),
            "SITE" => self.site = path(),
            "PASSWORD" => self.set_password(value)?,
            "TOKEN" => self.set_tokens(value)?,
            "PASSWORD_FILE" if !value.is_empty() => self.set_password(read(value)?.trim())?,
            "TOKEN_FILE" if !value.is_empty() => self.set_tokens(&read(value)?)?,
            "PASSWORD_FILE" | "TOKEN_FILE" => {}
            "OPERATOR" => value.clone_into(&mut self.operator),
            "LOG_ADDRESSES" => {
                self.log_addresses = value.parse().map_err(|_| "true or false")?;
            }
            _ => return Ok(false),
        }
        Ok(true)
    }

    fn set_password(&mut self, value: &str) -> Result<(), String> {
        if value.is_empty() {
            return Ok(());
        }
        if value.chars().count() < PASSWORD {
            return Err(format!("a password of {PASSWORD} letters or more"));
        }
        let before = self.password.replace(Secret::new(value));
        before.map_or(Ok(()), |_| Err(TWICE.to_owned()))
    }

    fn set_tokens(&mut self, value: &str) -> Result<(), String> {
        let one = |text: &str| {
            let is_token = text.len() >= TOKEN && text.bytes().all(|b| b.is_ascii_graphic());
            is_token.then(|| Secret::new(text))
        };
        let tokens = list(value, one).ok_or_else(|| {
            format!("a token of {TOKEN} letters and digits or more, or several with commas between")
        })?;
        if !tokens.is_empty() && !self.tokens.is_empty() {
            return Err(TWICE.to_owned());
        }
        self.tokens.extend(tokens);
        Ok(())
    }

    /// All settings with their defaults, for `deploy/.env.example`.
    pub fn example() -> String {
        let one = |name, default: &str, about: &str| {
            let about = about.replace('`', "");
            format!("\n# {about}\n#{PREFIX}{name}={default}\n")
        };
        let others = OTHERS.iter().map(|other| {
            let about = if other.without.is_empty() {
                other.about.to_owned()
            } else {
                format!("{} Without it: {}.", other.about, other.without)
            };
            one(other.name, other.default, &about)
        });
        let numbers = NUMBERS
            .iter()
            .map(|number| one(number.name, &number.default.to_string(), number.about));
        others.chain(numbers).collect()
    }

    /// All settings as rows of a table, for `docs/hosting.md`.
    pub fn table() -> String {
        let numbers = NUMBERS
            .iter()
            .map(|number| (number.name, number.default.to_string(), number.about));
        let others = OTHERS.iter().map(|other| {
            (
                other.name,
                format!("{}{}", other.default, other.without),
                other.about,
            )
        });
        let rows: Vec<_> = others
            .chain(numbers)
            .map(|(name, default, about)| format!("| `{PREFIX}{name}` | {default} | {about} |\n"))
            .collect();
        format!("| Variable | Default | |\n|---|---|---|\n{}", rows.concat())
    }
}

#[cfg(test)]
mod tests {
    use std::os::unix::ffi::OsStringExt as _;

    use super::*;

    fn read(name: &str, value: &str) -> Result<Settings, Wrong> {
        Settings::read([(name.to_owned(), value.to_owned())]).map(|(settings, _)| settings)
    }

    #[test]
    fn every_setting_can_be_set_and_refuses_nonsense() {
        for number in NUMBERS {
            let name = format!("{PREFIX}{}", number.name);
            let (least, most) = number.range;
            assert!((least..=most).contains(&number.default), "{name}");
            let mut set = read(&name, &format!(" {least} ")).unwrap();
            assert_eq!(set.number(number.name).map(|n| *n.0), Some(least));
            let below = (i128::from(least) - 1).to_string();
            for wrong in ["", "-1", "many", &below, &(most + 1).to_string()] {
                assert_eq!(read(&name, wrong).unwrap_err().name, name);
            }
        }
        for Other { name, default, .. } in OTHERS {
            assert_eq!(Settings::default().set(name, default), Ok(true), "{name}");
            let set = Settings::default().set(name, "?/?");
            assert!(
                set.is_err() || matches!(*name, "ORDERS" | "SITE" | "OPERATOR"),
                "{name}: {set:?}"
            );
        }
    }

    #[test]
    fn lists_take_commas_and_spaces() {
        let set = read("SOULPANEL_TRUSTED_PROXIES", "127.0.0.1, 10.0.0.0/8,::1").unwrap();
        assert_eq!(set.trusted_proxies.len(), 3);
        assert_eq!(read("SOULPANEL_MORE_FOR", "").unwrap().more_for, []);
        let set = read("SOULPANEL_ORIGINS", "https://Panel.example.org").unwrap();
        assert_eq!(set.origins, ["https://panel.example.org"]);
    }

    #[test]
    fn a_secret_is_never_said() {
        let all = |pairs: &[(&str, &str)]| {
            let pairs = pairs.iter();
            Settings::read(
                pairs.map(|(name, value)| (format!("{PREFIX}{name}"), (*value).to_owned())),
            )
        };
        let token = "abcdefghij-0123456789";
        let (set, _) = all(&[("PASSWORD", " open sesame "), ("TOKEN", token)]).unwrap();
        assert_eq!(set.password, Some(Secret::new("open sesame")));
        let said = format!("{set:?}");
        assert!(!said.contains("sesame") && !said.contains(token), "{said}");
        for (wrong, words) in [
            (&[("PASSWORD", "sesame")][..], "8 letters"),
            (
                &[("PASSWORD", "open sesame")],
                "together with SOULPANEL_TOKEN",
            ),
            (&[("TOKEN", "sesame")], "20 letters"),
            (&[("TOKEN", "sesame-sesame-sesame ö")], "20 letters"),
            (&[("TOKEN_FILE", "/no/such/file")], "can read"),
            // Mistaken for the setting of the password itself.
            (&[("PASSWORD_FILE", "open sesame")], "can read"),
        ] {
            let said = all(wrong).unwrap_err().to_string();
            assert!(said.contains(words) && !said.contains("sesame"), "{said}");
        }
        assert_eq!(
            all(&[("PASSWORD", ""), ("TOKEN", "")]).unwrap().0.password,
            None
        );
    }

    #[test]
    fn a_secret_can_stand_in_a_file() {
        let own = concat!(env!("CARGO_MANIFEST_DIR"), "/../../LICENSE");
        let mut settings = Settings::default();
        assert_eq!(settings.set("PASSWORD_FILE", own), Ok(true));
        assert!(settings.password.is_some());
        assert!(settings.set("PASSWORD", "open sesame").is_err());
    }

    /// Else the service would be open to everybody, and nobody would notice.
    #[test]
    fn a_secret_that_cannot_be_used_stops_the_start() {
        for name in ["PASSWORD_FILE", "TOKEN_FILE"] {
            assert!(
                Settings::default().set(name, "/dev/null").is_err(),
                "{name}"
            );
        }
        let odd = OsString::from_vec(b"Schl\xfcsselwort".to_vec());
        let all = |name: &str| Settings::texts([(name.into(), odd.clone())]);
        let wrong = all("SOULPANEL_PASSWORD").unwrap_err().to_string();
        assert!(wrong.starts_with("SOULPANEL_PASSWORD should be"), "{wrong}");
        assert_eq!(all("LS_COLORS"), Ok(Vec::new()));
    }

    #[test]
    fn foreign_variables_are_named_and_do_no_harm() {
        let all = ["PATH", "SOULPANEL_PORT"].map(|name| (name.to_owned(), "tcp://x".to_owned()));
        assert_eq!(Settings::read(all).unwrap().1, ["SOULPANEL_PORT"]);
    }

    #[test]
    fn the_page_about_hosting_lists_every_setting() {
        let page = include_str!("../../../docs/hosting.md");
        let table = Settings::table();
        assert!(
            page.contains(&table),
            "docs/hosting.md needs this table:\n{table}"
        );
    }

    #[test]
    fn the_example_for_docker_lists_every_setting() {
        let file = include_str!("../../../deploy/.env.example");
        let example = Settings::example();
        assert!(
            file.ends_with(&example),
            "deploy/.env.example has to end with this:\n{example}"
        );
    }

    #[test]
    fn docker_follows_the_main_version() {
        let image = concat!(
            "ghcr.io/hthoene/soulpanel:",
            env!("CARGO_PKG_VERSION_MAJOR"),
            "}"
        );
        for file in [
            include_str!("../../../deploy/compose.yaml"),
            include_str!("../../../deploy/compose.behind-proxy.yaml"),
        ] {
            assert!(file.contains(image), "{image}");
        }
    }
}
