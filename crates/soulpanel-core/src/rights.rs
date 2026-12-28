//! Who may do what (specification 6). A right has a verb and a place, such as
//! `soulpanel.edit.soulguard.regions.flags.pvp`. A No of the permission plugin on any step of the way
//! to it counts; else a Yes on any step, or a role that allows it.
//!
//! Two things are kept apart: what somebody may do **now**, asked anew for each change, and what is
//! remembered of somebody who has left the game, which only decides what they still see.

use std::collections::BTreeMap;

use serde_json::{Value, json};
use soulkit::message::Message;

use crate::roles::{self, ADMIN, ROLE, Roles};
use crate::server::{Away, Standing};

/// What can be allowed.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Verb {
    /// Seeing something. Every other one needs it as well.
    See,
    /// Changing a value.
    Edit,
    /// Making objects.
    Make,
    /// Removing them.
    Remove,
    /// Pressing buttons.
    Do,
    /// Bringing files in.
    Import,
    /// Taking files out.
    Export,
    /// Saving a change as a proposal.
    Propose,
    /// Deciding about proposals.
    Approve,
    /// Touching what gives power, besides one of the others.
    Power,
    /// Seeing what tells something about people.
    Private,
}

impl Verb {
    /// All of them.
    pub const ALL: [Self; 11] = [
        Self::See,
        Self::Edit,
        Self::Make,
        Self::Remove,
        Self::Do,
        Self::Import,
        Self::Export,
        Self::Propose,
        Self::Approve,
        Self::Power,
        Self::Private,
    ];

    /// Its word in a node.
    pub const fn word(self) -> &'static str {
        match self {
            Self::See => "see",
            Self::Edit => "edit",
            Self::Make => "make",
            Self::Remove => "remove",
            Self::Do => "do",
            Self::Import => "import",
            Self::Export => "export",
            Self::Propose => "propose",
            Self::Approve => "approve",
            Self::Power => "power",
            Self::Private => "private",
        }
    }

    /// The node for a page, or for a value of it. Names may hold signs that nodes have not.
    pub fn node(self, plugin: &str, page: &str, path: Option<&str>) -> String {
        let mut node = format!("soulpanel.{}.{}", self.word(), page_name(plugin, page));
        if let Some(path) = path {
            node.push('.');
            node.extend(letters(path));
        }
        node
    }
}

fn letters(name: &str) -> impl Iterator<Item = char> {
    name.chars().map(|c| match c.to_ascii_lowercase() {
        c if c.is_ascii_alphanumeric() || "-_.".contains(c) => c,
        _ => '_',
    })
}

/// A page as nodes and roles name it.
pub fn page_name(plugin: &str, page: &str) -> String {
    letters(plugin).chain(['.']).chain(letters(page)).collect()
}

/// Whoever may not use the panel at all has lost their session, like somebody who is no operator any
/// more.
pub const USE: &str = "soulpanel.use";
/// The right to let guests in.
pub const INVITE: &str = "soulpanel.invite";

/// The node itself and everything above it, from `soulpanel.edit` on.
pub fn way(node: &str) -> impl Iterator<Item = &str> {
    let dots = node.match_indices('.').skip(1).map(|(at, _)| &node[..at]);
    dots.chain([node])
}

/// How far a right goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Grant {
    /// Not at all.
    No,
    /// As a proposal, which waits for somebody else.
    Propose,
    /// All the way.
    Yes,
}

/// What a right is asked for, since a role can be limited to some objects.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Of<'a> {
    /// Whether there may be anything at all for which it holds, such as a row of a table.
    Any,
    /// This object.
    Object(&'a str),
    /// The page itself, or something new that has no name yet.
    Nothing,
}

/// What the permission plugin has said of a node. Later answers only make it less.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum State {
    Denied,
    Unset,
    Allowed,
}

/// What is known of the rights of one person. It lives as long as their session, and only shrinks:
/// what was not there once does not come, so nothing changed in the browser can widen the session
/// that has changed it.
#[derive(Clone, Debug, Default)]
pub struct Known {
    states: BTreeMap<String, State>,
    /// Whether they are an operator of the level that counts. `None`: nobody has asked yet.
    is_admin: Option<bool>,
    /// Rights have changed since the session began: what was never asked for may be new.
    is_frozen: bool,
    /// Whether they may do nothing any more.
    has_lost: bool,
    /// How often any of this has become different.
    changes: u64,
}

/// Whether the answer may be a remembered one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum For {
    /// To show something.
    Showing,
    /// To change something. Never remembered.
    Changing,
}

/// Why nothing can be said about the rights of somebody.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Unsure {
    /// Nothing is changed for somebody who is not in the game.
    Absent,
    /// Nor is anything shown to them that they were never asked about.
    Unseen,
}

impl Unsure {
    /// What is said of it. `inviter`: the name, if it is their guest who asks.
    pub fn message(self, inviter: Option<&str>) -> Message {
        match (self, inviter) {
            (Self::Absent, None) => Message::new("away.you"),
            (Self::Absent, Some(inviter)) => Message::new("away.inviter").arg(inviter),
            (Self::Unseen, _) => Message::new("away.unseen"),
        }
    }
}

impl Known {
    /// The nodes to ask the server about for these, with those of all roles.
    pub fn asked(nodes: impl IntoIterator<Item = impl AsRef<str>>, roles: &Roles) -> Vec<String> {
        let mut all: Vec<_> = roles.nodes().collect();
        for node in nodes {
            all.extend(way(node.as_ref()).map(str::to_owned));
        }
        all.extend([USE, INVITE].map(str::to_owned));
        all.sort_unstable();
        all.dedup();
        all
    }

    /// Takes the answer for [these](Self::asked). `None`: they are not in the game; `away` is asked for
    /// only then. `level`: from which one on operators may do everything. `inviter`: the name, if it
    /// is their guest who asks.
    pub fn take(
        &mut self,
        asked: &[String],
        standing: Option<Standing>,
        level: Option<u8>,
        is_for: For,
        inviter: Option<&str>,
        away: impl FnOnce() -> Away,
    ) -> Result<(), Unsure> {
        if let Some(standing) = standing {
            let is_admin = level.is_some_and(|level| standing.level >= level);
            self.is_admin = Some(is_admin && self.is_admin.unwrap_or(true));
            for node in asked {
                let before = self.states.get(node).copied();
                let is_in = |nodes: &[String]| nodes.contains(node);
                let now = match (is_in(&standing.denied), is_in(&standing.allowed)) {
                    (true, _) => State::Denied,
                    (false, true) => State::Allowed,
                    (false, false) => State::Unset,
                };
                let most = if self.is_frozen {
                    State::Unset
                } else {
                    State::Allowed
                };
                let state = self.states.entry(node.clone()).or_insert(most);
                *state = now.min(*state);
                self.changes += u64::from(before != Some(*state));
            }
        } else {
            let away = away();
            self.has_lost |= !away.may_join;
            self.is_admin = self.is_admin.map(|is| is && away.is_operator);
            for node in away.denied {
                let before = self.states.insert(node, State::Denied);
                self.changes += u64::from(before != Some(State::Denied));
            }
            if is_for == For::Changing {
                return Err(Unsure::Absent);
            }
        }
        self.has_lost |= !self.holds(USE) || inviter.is_some() && !self.holds(INVITE);
        if asked.iter().all(|node| self.states.contains_key(node)) {
            Ok(())
        } else {
            Err(Unsure::Unseen)
        }
    }

    /// Rights have changed: a Yes for something nobody has asked about before, such as the page of a
    /// plugin that was added meanwhile, may be new and does not count.
    pub fn freeze(&mut self) {
        self.is_frozen = true;
        self.is_admin.get_or_insert(false);
    }

    /// Whether they may do nothing any more.
    pub const fn has_lost(&self) -> bool {
        self.has_lost
    }

    /// Whether it is another one when this is, so that it has to be kept again.
    pub const fn stamp(&self) -> (u64, bool, Option<bool>) {
        (self.changes, self.is_frozen, self.is_admin)
    }

    fn state(&self, node: &str) -> State {
        // What was not asked for is not known, so it is not allowed.
        self.states.get(node).copied().unwrap_or(State::Denied)
    }

    /// Whether they have a right that is no place in the panel, such as [`INVITE`]: on purpose, or as
    /// an operator.
    fn holds(&self, node: &str) -> bool {
        match self.state(node) {
            State::Allowed => true,
            State::Unset => self.is_admin == Some(true),
            State::Denied => false,
        }
    }

    /// The roles they have.
    pub fn roles<'r>(&self, roles: &'r Roles) -> Vec<&'r str> {
        let names = roles.iter().map(|(name, _)| name);
        names.filter(|name| self.has_role(name)).collect()
    }

    fn has_role(&self, name: &str) -> bool {
        let is_given = self.state(&format!("{ROLE}{name}")) == State::Allowed;
        is_given || name == ADMIN && self.is_admin == Some(true)
    }

    fn grants(&self, roles: &Roles, node: &str, page: &str, of: Of<'_>) -> Grant {
        let mut is_allowed = false;
        for step in way(node) {
            match self.state(step) {
                State::Denied => return Grant::No,
                State::Allowed => is_allowed = true,
                State::Unset => {}
            }
        }
        if is_allowed {
            return Grant::Yes;
        }
        let held = roles.iter().filter(|(name, _)| self.has_role(name));
        let grants = held.map(|(_, role)| role.grants(node, page, of));
        grants.max().unwrap_or(Grant::No)
    }

    /// To which objects a right is limited. `None`: to none.
    fn limit(&self, roles: &Roles, node: &str, page: &str) -> Option<Vec<String>> {
        if way(node).any(|step| self.state(step) == State::Allowed) {
            return None;
        }
        let mut all = Vec::new();
        for (_, role) in roles.iter().filter(|(name, _)| self.has_role(name)) {
            if role.grants(node, page, Of::Any) > Grant::No {
                all.extend(role.limit(page)?.iter().cloned());
            }
        }
        all.sort_unstable();
        all.dedup();
        Some(all)
    }

    /// To go on after a restart.
    pub fn write(&self) -> Value {
        let of = |wanted: State| {
            let states = self.states.iter().filter(|(_, state)| **state == wanted);
            states.map(|(node, _)| node.clone()).collect::<Vec<_>>()
        };
        json!({
            "allowed": of(State::Allowed), "unset": of(State::Unset), "denied": of(State::Denied),
            "admin": self.is_admin == Some(true),
        })
    }

    /// What [`write`](Self::write) gave. Nobody knows what has changed meanwhile, so nothing new
    /// counts any more.
    pub fn read(from: &Value) -> Option<Self> {
        let mut states = BTreeMap::new();
        for (name, state) in [
            ("allowed", State::Allowed),
            ("unset", State::Unset),
            ("denied", State::Denied),
        ] {
            for node in from[name].as_array()? {
                states.insert(node.as_str()?.to_owned(), state);
            }
        }
        Some(Self {
            states,
            is_admin: Some(from["admin"].as_bool()?),
            is_frozen: true,
            has_lost: false,
            changes: 0,
        })
    }
}

/// The objects somebody reaches on a page.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Reach(Vec<Vec<String>>);

impl Reach {
    /// Whether that is every one.
    pub const fn is_all(&self) -> bool {
        self.0.is_empty()
    }

    /// Whether it is this one, too.
    pub fn has(&self, object: &str) -> bool {
        let fits = |only: &Vec<String>| only.iter().any(|only| roles::fits(only, object));
        self.0.iter().all(fits)
    }

    /// The objects of the first limit that keeps somebody from giving all of these to others.
    /// `None`: nothing does. `wanted` without names: all objects.
    pub fn lacks(&self, wanted: Option<&[String]>) -> Option<Vec<String>> {
        let fits_all = |only: &&Vec<String>| {
            let fits = |name: &String| only.iter().any(|own| own == name || roles::fits(own, name));
            !wanted.is_some_and(|wanted| wanted.iter().all(fits))
        };
        self.0.iter().find(fits_all).cloned()
    }

    /// What both reach.
    #[must_use]
    pub fn and(mut self, other: Self) -> Self {
        for only in other.0 {
            if !self.0.contains(&only) {
                self.0.push(only);
            }
        }
        self
    }
}

/// The rights of somebody for one question.
#[derive(Debug)]
pub struct Rights<'a> {
    /// `None` for the console, which has all.
    known: Option<&'a Known>,
    /// The roles when the session began, and those now. Only what both allow counts.
    roles: [&'a Roles; 2],
    /// The role of a guest, who has at most what `known` has.
    guest: Option<&'a str>,
}

impl<'a> Rights<'a> {
    /// The rights of a player, or of the console without `known`, or with `guest` those of somebody
    /// they have invited with this role.
    pub const fn new(
        known: Option<&'a Known>,
        roles: [&'a Roles; 2],
        guest: Option<&'a str>,
    ) -> Self {
        Self {
            known,
            roles,
            guest,
        }
    }

    /// How far a right goes. `page` is where it is, as [`page_name`] writes it.
    pub fn grants(&self, node: &str, page: &str, of: Of<'_>) -> Grant {
        let by_guest = |roles: &Roles| {
            let role = |name: &str| roles.get(name).map(|role| role.grants(node, page, of));
            self.guest
                .map_or(Grant::Yes, |name| role(name).unwrap_or(Grant::No))
        };
        let by_known = |roles: &Roles| {
            self.known
                .map_or(Grant::Yes, |known| known.grants(roles, node, page, of))
        };
        let [first, now] = self.roles;
        if self.known.is_some_and(Known::has_lost) {
            return Grant::No;
        }
        let all = [
            by_guest(first),
            by_guest(now),
            by_known(first),
            by_known(now),
        ];
        all.into_iter().min().unwrap_or(Grant::No)
    }

    /// The objects of a page for which a right holds.
    pub fn reach(&self, node: &str, page: &str) -> Reach {
        let mut all = Reach::default();
        for roles in self.roles {
            let role = self.guest.and_then(|name| roles.get(name)?.limit(page));
            let known = self.known.and_then(|known| known.limit(roles, node, page));
            for only in role.map(<[String]>::to_vec).into_iter().chain(known) {
                all = all.and(Reach(vec![only]));
            }
        }
        all
    }

    /// Whether they may do something that is no place in the panel. A guest may nothing of that.
    pub fn holds(&self, node: &str) -> bool {
        let is_so = self
            .known
            .is_none_or(|known| !known.has_lost && known.holds(node));
        self.guest.is_none() && is_so
    }

    /// The step at which somebody is denied this, or the whole of it if only nobody has allowed it.
    pub fn missing<'n>(&self, node: &'n str) -> &'n str {
        let is_denied = |step: &&str| {
            self.known
                .is_some_and(|known| known.state(step) == State::Denied)
        };
        way(node).find(is_denied).unwrap_or(node)
    }
}

/// Who decides about a right, for `/soulpanel test`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Decides {
    /// They may not use the panel at all.
    NoUse,
    /// The permission plugin says no to this step of the way.
    Denied(String),
    /// It says yes to this one.
    Allowed(String),
    /// A role they have allows it by this entry. Its limits, and whether it only proposes.
    Role {
        /// Its name.
        name: String,
        /// The entry.
        entry: String,
        /// The objects it is limited to.
        only: Vec<String>,
        /// Whether what it allows becomes a proposal.
        proposes: bool,
    },
    /// Nobody. These are the roles they have.
    Nobody(Vec<String>),
}

impl Known {
    /// Who decides about a right on a page: each role that allows it, or the one reason there is.
    pub fn explain(&self, roles: &Roles, node: &str, page: &str) -> Vec<Decides> {
        if self.has_lost {
            return vec![Decides::NoUse];
        }
        let step = |wanted: State| way(node).find(|step| self.state(step) == wanted);
        if let Some(step) = step(State::Denied) {
            return vec![Decides::Denied(step.to_owned())];
        }
        if let Some(step) = step(State::Allowed) {
            return vec![Decides::Allowed(step.to_owned())];
        }
        let held: Vec<_> = roles
            .iter()
            .filter(|(name, _)| self.has_role(name))
            .collect();
        let allowing = held.iter().filter_map(|(name, role)| {
            let grant = role.grants(node, page, Of::Any);
            let entry = role.decides(node).filter(|_| grant > Grant::No)?;
            Some(Decides::Role {
                name: (*name).to_owned(),
                entry: entry.to_string(),
                only: role.limit(page).unwrap_or_default().to_vec(),
                proposes: grant == Grant::Propose,
            })
        });
        let allowing: Vec<_> = allowing.collect();
        if allowing.is_empty() {
            return vec![Decides::Nobody(
                held.iter().map(|(name, _)| (*name).to_owned()).collect(),
            )];
        }
        allowing
    }
}

#[cfg(test)]
mod tests {
    use std::sync::LazyLock;

    use soulkit::testing::Rng;

    use super::*;

    const PVP: &str = "soulpanel.edit.soulguard.regions.flags.pvp";
    const REGIONS: &str = "soulguard.regions";
    const HERE: Away = Away {
        is_operator: true,
        may_join: true,
        denied: Vec::new(),
    };

    /// The player of a test: their level, and what the permission plugin says.
    #[derive(Clone, Default)]
    struct Player {
        level: u8,
        allowed: Vec<String>,
        denied: Vec<String>,
    }

    impl Player {
        fn new(level: u8, allowed: &[&str], denied: &[&str]) -> Self {
            let own = |all: &[&str]| all.iter().map(|&node| node.to_owned()).collect();
            Self {
                level,
                allowed: own(allowed),
                denied: own(denied),
            }
        }

        fn standing(&self) -> Standing {
            Standing {
                level: self.level,
                allowed: self.allowed.clone(),
                denied: self.denied.clone(),
            }
        }
    }

    fn roles() -> &'static Roles {
        static ROLES: LazyLock<Roles> = LazyLock::new(|| {
            let text = "[roles.flags]\nrights = ['see.soulguard', 'edit.soulguard.regions.flags']\n\
                        only = { 'soulguard.regions' = ['event_*'] }\n\
                        [roles.trainee]\nas = 'propose'\nrights = ['see', 'edit', 'power.shop']";
            Roles::parse(text).unwrap()
        });
        &ROLES
    }

    fn ask(
        known: &mut Known,
        player: Option<&Player>,
        node: &str,
        is_for: For,
    ) -> Result<Grant, Unsure> {
        let roles = roles();
        let asked = Known::asked([node], roles);
        let standing = player.map(Player::standing);
        known.take(&asked, standing, Some(4), is_for, None, || HERE)?;
        Ok(Rights::new(Some(known), [roles, roles], None).grants(
            node,
            REGIONS,
            Of::Object("event_1"),
        ))
    }

    fn now(player: &Player, node: &str) -> Grant {
        ask(&mut Known::default(), Some(player), node, For::Changing).unwrap()
    }

    #[test]
    fn who_decides_is_a_no_then_a_yes_then_a_role() {
        let steps = [
            "soulpanel.edit",
            "soulpanel.edit.soulguard",
            "soulpanel.edit.soulguard.regions",
            "soulpanel.edit.soulguard.regions.flags",
            PVP,
        ];
        assert_eq!(way(PVP).collect::<Vec<_>>(), steps);
        assert_eq!(now(&Player::new(4, &[], &[]), PVP), Grant::Yes);
        assert_eq!(now(&Player::new(3, &[], &[]), PVP), Grant::No);
        assert_eq!(now(&Player::new(0, &[USE], &[]), PVP), Grant::No);
        for step in steps {
            // A grant above covers what is below, and nobody has to know wildcards.
            assert_eq!(now(&Player::new(0, &[USE, step], &[]), PVP), Grant::Yes);
            // Without the right to open the panel nothing is worth anything.
            assert_eq!(now(&Player::new(0, &[step], &[]), PVP), Grant::No);
            // A no wins, also over a more exact yes, an operator and a role.
            let all = [USE, PVP, "soulpanel.role.flags"];
            assert_eq!(
                now(&Player::new(4, &all, &[step]), PVP),
                Grant::No,
                "{step}"
            );
        }
        assert_eq!(
            now(&Player::new(0, &[USE, "soulpanel.role.flags"], &[]), PVP),
            Grant::Yes
        );
        assert_eq!(
            now(&Player::new(0, &[USE, "soulpanel.role.trainee"], &[]), PVP),
            Grant::Propose
        );
        let both = [USE, "soulpanel.role.trainee", "soulpanel.role.flags"];
        assert_eq!(now(&Player::new(0, &both, &[]), PVP), Grant::Yes);
        assert_eq!(now(&Player::new(4, &[], &[USE]), PVP), Grant::No);
        assert_eq!(
            Verb::Edit.node("shop", "Prices", Some("a b.c")),
            "soulpanel.edit.shop.prices.a_b.c"
        );
    }

    /// The table of the decision: verb × role × permission plugin × kind of person, against the rules
    /// written down once more in the simplest way.
    #[test]
    fn the_whole_table_of_the_decision() {
        let text = "[roles.edits]\nrights = ['see', 'edit', '-edit.shop.prices.price', 'do.shop.prices']\n\
                    [roles.trainee]\nbase = 'edits'\nas = 'propose'";
        let roles = &Roles::parse(text).unwrap();
        let page = "shop.prices";
        let mut seen = 0;
        for verb in Verb::ALL {
            let node = verb.node("shop", "prices", Some("price"));
            for role in [
                None,
                Some("admin"),
                Some("look"),
                Some("propose"),
                Some("edits"),
                Some("trainee"),
            ] {
                for level in [0, 3, 4] {
                    for allowed in [None, Some("soulpanel"), Some("page"), Some("value")] {
                        for denied in [None, Some("soulpanel"), Some("page"), Some("value")] {
                            for guest in [None, Some("look"), Some("edits"), Some("gone")] {
                                let step = |which: &str| match which {
                                    "soulpanel" => format!("soulpanel.{}", verb.word()),
                                    "page" => verb.node("shop", "prices", None),
                                    _ => node.clone(),
                                };
                                let mut player = Player::new(level, &[USE, INVITE], &[]);
                                player.allowed.extend(allowed.map(step));
                                player
                                    .allowed
                                    .extend(role.map(|role| format!("{ROLE}{role}")));
                                player.denied.extend(denied.map(step));
                                let mut known = Known::default();
                                let asked = Known::asked([&node], roles);
                                let standing = Some(player.standing());
                                known
                                    .take(&asked, standing, Some(4), For::Changing, guest, || HERE)
                                    .unwrap();
                                let rights = Rights::new(Some(&known), [roles, roles], guest);
                                let is = rights.grants(&node, page, Of::Nothing);

                                let by_role = |role: Option<&str>| match (role, verb) {
                                    (Some("admin"), _)
                                    | (Some("look" | "propose" | "edits" | "trainee"), Verb::See)
                                    | (Some("propose"), Verb::Propose)
                                    | (Some("edits"), Verb::Do) => Grant::Yes,
                                    (Some("trainee"), Verb::Do) => Grant::Propose,
                                    _ => Grant::No,
                                };
                                let own = if denied.is_some() {
                                    Grant::No
                                } else if allowed.is_some() || level == 4 {
                                    Grant::Yes
                                } else {
                                    by_role(role)
                                };
                                let expected = if guest.is_some() {
                                    own.min(by_role(guest))
                                } else {
                                    own
                                };
                                let what = (verb, role, level, allowed, denied, guest);
                                assert_eq!(is, expected, "{what:?}");
                                seen += 1;
                            }
                        }
                    }
                }
            }
        }
        assert_eq!(seen, 11 * 6 * 3 * 4 * 4 * 4);
    }

    #[test]
    fn a_session_never_gains_a_right() {
        let nodes = [
            USE,
            "soulpanel.see",
            "soulpanel.edit",
            "soulpanel.edit.soulguard.regions",
            PVP,
            "soulpanel.edit.shop.prices",
            "soulpanel.role.flags",
            "soulpanel.role.trainee",
            "soulpanel.role.admin",
        ];
        let tried = [
            PVP,
            "soulpanel.edit.shop.prices.price",
            "soulpanel.power.shop",
            "soulpanel.see.shop",
        ];
        let mut rng = Rng::new(11);
        for round in 0..3000 {
            let some = |rng: &mut Rng| {
                let mut some: Vec<_> = nodes
                    .iter()
                    .filter(|_| rng.below(4) == 0)
                    .copied()
                    .collect();
                if rng.below(4) > 0 {
                    some.push(USE);
                }
                some
            };
            let change = |rng: &mut Rng| {
                let (allowed, denied) = (some(rng), some(rng));
                Player::new(
                    if rng.below(3) == 0 { 4 } else { 0 },
                    &allowed,
                    if rng.below(2) == 0 { &denied } else { &[] },
                )
            };
            let first = change(&mut rng);
            // What they could do in the first moment.
            let most = tried.map(|node| now(&first, node));
            let mut known = Known::default();
            let mut player = first.clone();
            // As a session does it when it begins.
            for node in tried {
                ask(&mut known, Some(&player), node, For::Showing).unwrap();
            }
            for step in 0..8 {
                let at = usize::try_from(rng.below(4)).unwrap();
                let (node, most) = (tried[at], most[at]);
                let is_away = rng.below(4) == 0;
                let is_for = if rng.below(2) == 0 {
                    For::Showing
                } else {
                    For::Changing
                };
                let is = ask(&mut known, (!is_away).then_some(&player), node, is_for);
                match is {
                    Ok(grant) => {
                        assert!(
                            grant <= most,
                            "{round}/{step} {node}: {grant:?} above {most:?}"
                        );
                        assert!(
                            is_away || grant <= now(&player, node),
                            "{round}/{step} {node}"
                        );
                    }
                    Err(why) => assert_eq!((why, is_away), (Unsure::Absent, true)),
                }
                if rng.below(3) == 0 {
                    player = change(&mut rng);
                    known.freeze();
                }
                if rng.below(5) == 0 && known.stamp().0 > 0 && !known.has_lost() {
                    // The server starts again.
                    known = Known::read(&serde_json::from_str(&known.write().to_string()).unwrap())
                        .unwrap();
                }
            }
        }
    }

    #[test]
    fn out_of_the_game_nothing_is_changed_and_only_what_was_known_is_shown() {
        let mut known = Known::default();
        let mia = Player::new(4, &[], &[]);
        assert_eq!(
            ask(&mut known, None, PVP, For::Showing),
            Err(Unsure::Unseen)
        );
        let mut known = Known::default();
        assert_eq!(
            ask(&mut known, Some(&mia), PVP, For::Showing),
            Ok(Grant::Yes)
        );
        assert_eq!(ask(&mut known, None, PVP, For::Showing), Ok(Grant::Yes));
        assert_eq!(
            ask(&mut known, None, PVP, For::Changing),
            Err(Unsure::Absent)
        );
        // No operator any more, or banned.
        for (is_operator, may_join) in [(false, true), (true, false)] {
            let mut known = known.clone();
            let roles = roles();
            let asked = Known::asked([PVP], roles);
            let away = || Away {
                is_operator,
                may_join,
                denied: Vec::new(),
            };
            known
                .take(&asked, None, Some(4), For::Showing, None, away)
                .unwrap();
            assert!(known.has_lost());
            assert_eq!(
                ask(&mut known, Some(&mia), PVP, For::Changing),
                Ok(Grant::No)
            );
        }
    }

    #[test]
    fn a_no_to_somebody_who_is_out_of_the_game_counts_and_stays() {
        let mia = Player::new(4, &[], &[]);
        let asked = Known::asked([PVP], roles());
        for is_for in [For::Showing, For::Changing] {
            let mut known = Known::default();
            ask(&mut known, Some(&mia), PVP, For::Showing).unwrap();
            let before = known.stamp();
            let away = || Away {
                denied: vec!["soulpanel.edit.soulguard".to_owned()],
                ..HERE
            };
            let is = known.take(&asked, None, Some(4), is_for, None, away);
            assert_eq!(is.is_err(), is_for == For::Changing);
            assert_ne!(known.stamp(), before);
            assert_eq!(ask(&mut known, None, PVP, For::Showing), Ok(Grant::No));
            assert_eq!(
                ask(&mut known, Some(&mia), PVP, For::Changing),
                Ok(Grant::No)
            );
        }
    }

    #[test]
    fn a_guest_has_what_both_the_role_and_the_inviter_have() {
        let roles = roles();
        let node = "soulpanel.edit.soulguard.regions.flags.pvp";
        let ask = |player: &Player, role: &str, object: &str| {
            let mut known = Known::default();
            let asked = Known::asked([node], roles);
            known
                .take(
                    &asked,
                    Some(player.standing()),
                    Some(4),
                    For::Changing,
                    Some("Mia"),
                    || HERE,
                )
                .unwrap();
            let rights = Rights::new(Some(&known), [roles, roles], Some(role));
            assert!(!rights.holds(INVITE));
            let reach = rights.reach(node, REGIONS);
            let grant = rights.grants(node, REGIONS, Of::Object(object));
            assert_eq!(
                grant > Grant::No,
                reach.has(object) && rights.grants(node, REGIONS, Of::Any) > Grant::No
            );
            grant
        };
        let mia = Player::new(4, &[], &[]);
        assert_eq!(ask(&mia, "flags", "event_1"), Grant::Yes);
        assert_eq!(ask(&mia, "flags", "spawn"), Grant::No);
        assert_eq!(ask(&mia, "trainee", "spawn"), Grant::Propose);
        assert_eq!(ask(&mia, "gone", "event_1"), Grant::No);
        // The inviter is limited, or may not invite any more.
        let tom = Player::new(0, &[USE, INVITE, "soulpanel.role.flags"], &[]);
        assert_eq!(
            (
                ask(&tom, "trainee", "spawn"),
                ask(&tom, "trainee", "event_1")
            ),
            (Grant::No, Grant::Propose)
        );
        assert_eq!(
            ask(&Player::new(4, &[], &[INVITE]), "flags", "event_1"),
            Grant::No
        );
    }

    #[test]
    fn whoever_decides_is_named() {
        let roles = roles();
        let explain = |player: &Player| {
            let mut known = Known::default();
            let asked = Known::asked([PVP], roles);
            known
                .take(
                    &asked,
                    Some(player.standing()),
                    Some(4),
                    For::Changing,
                    None,
                    || HERE,
                )
                .unwrap();
            known.explain(roles, PVP, REGIONS)
        };
        assert_eq!(explain(&Player::default()), [Decides::NoUse]);
        assert_eq!(
            explain(&Player::new(4, &[], &["soulpanel.edit"])),
            [Decides::Denied("soulpanel.edit".into())]
        );
        assert_eq!(
            explain(&Player::new(4, &[PVP], &[])),
            [Decides::Allowed(PVP.into())]
        );
        assert_eq!(
            explain(&Player::new(0, &[USE], &[])),
            [Decides::Nobody(vec![])]
        );
        let [
            Decides::Role {
                name,
                entry,
                only,
                proposes: false,
            },
        ] = &explain(&Player::new(0, &[USE, "soulpanel.role.flags"], &[]))[..]
        else {
            panic!()
        };
        assert_eq!(
            (&**name, &**entry, &only[..]),
            (
                "flags",
                "edit.soulguard.regions.flags",
                &["event_*".to_owned()][..]
            )
        );
    }
}
