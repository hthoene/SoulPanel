//! The settings of the plugin, `config.toml`.

use soulkit::config::{Choice, List, Switch, Text, Whole};
use soulkit::{color_settings, message_settings, settings};

settings! {
    /// Where the website is. The game server connects to it by itself, so no port has to be open.
    pub struct Site {
        /// The address of the website and the service behind it. It passes on what browser and game
        /// server say to each other and cannot read it. editor.soulshale.org is run by the people of
        /// Soulshale.
        /// For your own, such as "https://panel.example.org", see
        /// https://github.com/hthoene/SoulPanel/blob/main/docs/hosting.md
        address: String = "https://editor.soulshale.org".into() => Text; mark(locked),
        /// What the website wants to see from game servers if it is not open to everybody. Whoever
        /// runs it gives it to you. It stands only here and is shown nowhere.
        token: String = String::new() => Text; secret mark(locked),
        /// Whether SoulPanel may connect to it at all.
        enabled: bool = true => Switch; mark(locked),
        /// A file with certificates to trust besides those of the system, for a website with a
        /// certificate of your own.
        certificates: String = String::new() => Text; mark(locked),
    }
}

settings! {
    /// The links people get in the game.
    pub struct Links {
        /// Minutes a link can be used.
        valid_minutes: u32 = 10 => Whole(1, 60); mark(locked),
    }
}

settings! {
    /// Open pages.
    pub struct Sessions {
        /// Sessions at the same time, of everybody together. Guests have a limit of their own.
        most: u32 = 8 => Whole(1, 40); mark(careful),
        /// Sessions one person has at the same time, such as one at the computer and one on the
        /// phone.
        per_person: u32 = 2 => Whole(1, 40); mark(careful),
        /// Minutes without a click until a session ends.
        idle_minutes: u32 = 30 => Whole(1, 1440); mark(careful),
        /// Hours after which a session ends in any case.
        most_hours: u32 = 8 => Whole(1, 24); mark(careful),
        /// Minutes a session goes on after its player has left the game. Meanwhile pages can be
        /// read, but nothing can be changed, since nobody can say what the player may do then.
        /// 0: it ends when they leave.
        after_leaving_minutes: u32 = 30 => Whole(0, 1440); mark(careful),
        /// Seconds after which the pages somebody has open are read again, for plugins that do not
        /// tell of their changes. 0: never.
        look_seconds: u32 = 10 => Whole(0, 3600); mark(normal),
        /// Whether open pages go on after a restart of the server. What is needed for that is in
        /// sessions.json; nobody else should be able to read it.
        survive_restart: bool = true => Switch; mark(careful),
    }
}

/// Who may use the panel because they are an operator.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Operators {
    /// They may do everything, unless a permission plugin says no.
    Admin,
    /// They may do nothing by that.
    None,
}

settings! {
    /// Who may do what.
    pub struct Rights {
        /// What operators may do: "admin" for everything their permission plugin does not deny, or
        /// "none".
        operators: Operators = Operators::Admin => Choice(&[
            ("admin", Operators::Admin),
            ("none", Operators::None),
        ]); mark(locked),
        /// From which level on somebody counts as an operator here. /op gives level 4.
        operator_level: u8 = 4 => Whole(1, 4); mark(locked),
    }
}

impl Rights {
    /// From which level on operators may do everything. `None`: none of them may.
    pub const fn level(&self) -> Option<u8> {
        match self.operators {
            Operators::Admin => Some(self.operator_level),
            Operators::None => None,
        }
    }
}

settings! {
    /// People without an account of the game, whom somebody invites with a role of roles.toml. They
    /// never may more than whoever has invited them.
    pub struct Guests {
        /// Whether anybody can be invited.
        enabled: bool = true => Switch; mark(locked),
        /// Invitations at the same time.
        most: u32 = 20 => Whole(1, 40); mark(locked),
        /// Days an invitation counts at most, and without a time.
        valid_days: u32 = 7 => Whole(1, 365); mark(locked),
        /// Hours the server waits for a guest after an invitation. While it does, it is connected to
        /// the website. Afterwards /soulpanel guest open makes a new link.
        wait_hours: u32 = 24 => Whole(1, 168); mark(locked),
    }
}

/// Who has to agree to what gives power.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Who {
    /// Whoever wants it.
    Itself,
    /// Somebody else who may do the same.
    Other,
    /// The console.
    Console,
}

settings! {
    /// The question in the game before something is changed that gives power over the server.
    pub struct Confirm {
        /// Who is asked: "self" for whoever wants the change, "other" for somebody else in the game who
        /// may do the same, "console" for the console alone. For a guest "self" is whoever has
        /// invited them, or somebody with the rights to approve and to do it. With "other", and nobody
        /// there, the change waits as a proposal. The console itself is always asked itself.
        power: Who = Who::Itself => Choice(&[
            ("self", Who::Itself),
            ("other", Who::Other),
            ("console", Who::Console),
        ]); mark(locked),
        /// Minutes until a question without an answer means no.
        valid_minutes: u32 = 5 => Whole(1, 60); mark(locked),
    }
}

settings! {
    /// Makes values of plugins stricter than they are marked by their authors. A pattern is
    /// <plugin>.<page>.<value>, with * at its end for everything that begins like it:
    /// ["shop.settings.*"].
    pub struct Marks {
        /// Give power: each change is asked about in the game.
        power: Vec<String> = Vec::new() => List(Text, 1000); mark(locked),
        /// Cannot be changed in the browser.
        locked: Vec<String> = Vec::new() => List(Text, 1000); mark(locked),
    }
}

settings! {
    /// The plugins with pages.
    pub struct Plugins {
        /// Ids of plugins whose pages are not offered.
        off: Vec<String> = Vec::new() => List(Text, 1000); mark(locked),
    }
}

settings! {
    /// How much a browser may ask for.
    pub struct Limits {
        /// Saves a minute.
        saves_a_minute: u32 = 30 => Whole(1, 1000); mark(careful),
    }
}

settings! {
    /// Files somebody brings into a plugin or takes out of one in the browser. SoulPanel hands them on
    /// piece by piece and keeps none.
    pub struct Files {
        /// Whether that is possible at all.
        enabled: bool = true => Switch; mark(careful),
        /// Megabytes of one file. A plugin can allow less for its own.
        most_mb: u64 = 32 => Whole(1, 10_000); mark(careful),
        /// Megabytes of all files of everybody in 24 hours.
        per_day_mb: u64 = 500 => Whole(1, 1_000_000); mark(careful),
    }
}

settings! {
    /// What is changed in the browser is written into log/<day>.jsonl.
    pub struct Log {
        /// Days it is kept.
        days: u32 = 90 => Whole(1, 3650); mark(locked),
        /// Megabytes all of it takes at most. The oldest day goes first.
        size_mb: u64 = 50 => Whole(1, 100_000); mark(locked),
        /// Whether it has the old and new values, or only the names of what was changed.
        values: bool = true => Switch; mark(locked),
        /// Whether each line is written on the console as well.
        also_console: bool = false => Switch; mark(locked),
    }
}

settings! {
    /// Changes of people who may only propose them, or which nobody could agree to in time. They are
    /// in proposals/ until somebody decides.
    pub struct Proposals {
        /// Proposals at the same time, 20 of one person and their guests at most.
        most: u32 = 100 => Whole(1, 1000); mark(careful),
        /// Days one is kept.
        keep_days: u32 = 30 => Whole(1, 365); mark(careful),
        /// Whether somebody who may do both can agree to what they have proposed themselves.
        own: bool = false => Switch; mark(locked),
    }
}

settings! {
    /// Taking changes back with /soulpanel undo, or in the browser. The old values are in undo.jsonl.
    pub struct Undo {
        /// Days a change can be taken back. 0: never, and nothing is kept for it.
        keep_days: u32 = 14 => Whole(0, 365); mark(locked),
    }
}

message_settings! {
    pub struct Messages for "SoulPanel" {
        /// Whether the game says in one line what was saved in the browser.
        saves: bool = true => Switch; mark(normal),
    }
}

color_settings! {
    /// The colours of messages.
    pub struct Colors {}
}

settings! {
    /// Settings of SoulPanel. /soulpanel reload reads them again.
    pub struct Settings {
        site: Site,
        links: Links,
        sessions: Sessions,
        rights: Rights,
        guests: Guests,
        confirm: Confirm,
        marks: Marks,
        plugins: Plugins,
        limits: Limits,
        files: Files,
        proposals: Proposals,
        log: Log,
        undo: Undo,
        messages: Messages,
        colors: Colors,
    }
}

/// Whether one of these patterns fits a name.
pub(crate) fn fits(patterns: &[String], name: &str) -> bool {
    patterns
        .iter()
        .any(|pattern| match pattern.strip_suffix('*') {
            Some(start) => name.starts_with(start),
            None => pattern == name,
        })
}

#[cfg(test)]
mod tests {
    use soulkit::testing::check_settings;

    use super::*;

    #[test]
    fn every_setting_is_described_and_admits_its_default() {
        check_settings::<Settings>();
    }
}
