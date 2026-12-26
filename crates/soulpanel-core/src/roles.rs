//! Roles: named sets of rights in `roles.toml` (specification 6.4). Somebody has one through the
//! right `soulpanel.role.<name>`.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use toml::Spanned;
use toml::de::{DeTable, DeValue};

use crate::rights::{Grant, Of, Verb, page_name};

/// The role that may do everything.
pub const ADMIN: &str = "admin";
/// The right that gives a role, before its name.
pub const ROLE: &str = "soulpanel.role.";
/// Roles that take over others, one after the other.
const MOST_BASES: usize = 8;
/// Roles, and entries of one.
const MOST: usize = 1000;

/// A right a role allows or denies: a verb and as much of the way to a place as it names, such as
/// `edit.shop.prices`. It covers everything below.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    allows: bool,
    /// `*` stands for any one of them.
    steps: Vec<String>,
}

impl Entry {
    fn parse(text: &str) -> Result<Self, String> {
        let (allows, name) = match text.strip_prefix('-') {
            Some(name) => (false, name),
            None => (true, text),
        };
        let name = name.strip_prefix("soulpanel.").unwrap_or(name);
        let steps: Vec<_> = name.split('.').map(str::to_owned).collect();
        let is_step = |step: &String| {
            let is_letter =
                |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || "-_".contains(c);
            step == "*" || !step.is_empty() && step.chars().all(is_letter)
        };
        let verbs = Verb::ALL.map(Verb::word);
        if !steps.first().is_some_and(|verb| verbs.contains(&&**verb)) {
            return Err(format!(
                "\"{text}\" does not begin with one of {}",
                verbs.join(", ")
            ));
        }
        if !steps.iter().all(is_step) {
            return Err(format!(
                "\"{text}\" is no right: write <verb>.<plugin>.<page>.<value> in lower case, with * for \
                 all of one step"
            ));
        }
        Ok(Self { allows, steps })
    }

    /// Whether it is about this right, given without `soulpanel.`.
    fn covers(&self, right: &str) -> bool {
        let mut parts = right.split('.');
        self.steps
            .iter()
            .all(|step| parts.next().is_some_and(|part| step == "*" || step == part))
    }

    /// The more exact one decides, and of two that are equally exact the one that denies.
    fn weight(&self) -> (usize, usize, bool) {
        let exact = self.steps.iter().filter(|step| *step != "*").count();
        (self.steps.len(), exact, !self.allows)
    }

    /// Whether it allows, or else denies.
    pub const fn allows(&self) -> bool {
        self.allows
    }

    /// The right it is about, for a plugin of this name where it stands for all of them.
    pub fn node(&self, plugin: &str) -> String {
        let step = |(at, step): (usize, &String)| match &**step {
            "*" if at == 1 => plugin.to_owned(),
            step => step.to_owned(),
        };
        let steps: Vec<_> = self.steps.iter().enumerate().map(step).collect();
        format!("soulpanel.{}", steps.join("."))
    }

    /// Whether it is about whatever plugin there is.
    pub fn is_for_all_plugins(&self) -> bool {
        self.steps.get(1).is_some_and(|step| step == "*")
    }
}

impl fmt::Display for Entry {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let sign = if self.allows { "" } else { "-" };
        write!(f, "{sign}{}", self.steps.join("."))
    }
}

/// What a role holds, with everything it has taken over.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Role {
    entries: Vec<Entry>,
    /// The objects it is limited to, by `<plugin>.<page>`.
    only: BTreeMap<String, Vec<String>>,
    /// Whether every change becomes a proposal.
    proposes: bool,
}

/// Whether a name fits a pattern in which `*` stands for any letters, also none.
pub fn fits(pattern: &str, name: &str) -> bool {
    let mut parts = pattern.split('*');
    let first = parts.next().unwrap_or_default();
    let Some(mut rest) = name.strip_prefix(first) else {
        return false;
    };
    let mut parts = parts.peekable();
    if parts.peek().is_none() {
        return rest.is_empty();
    }
    while let Some(part) = parts.next() {
        if parts.peek().is_none() {
            return rest.ends_with(part);
        }
        let Some(at) = rest.find(part) else {
            return false;
        };
        rest = &rest[at + part.len()..];
    }
    true
}

impl Role {
    fn of(rights: &[&str]) -> Self {
        let entry = |right: &&str| Entry {
            allows: true,
            steps: right.split('.').map(str::to_owned).collect(),
        };
        Self {
            entries: rights.iter().map(entry).collect(),
            ..Self::default()
        }
    }

    /// The entry that decides about a right. `None`: it says nothing about it, which allows nothing.
    pub fn decides(&self, node: &str) -> Option<&Entry> {
        let right = node.strip_prefix("soulpanel.")?;
        let about = self.entries.iter().filter(|entry| entry.covers(right));
        about.max_by_key(|entry| entry.weight())
    }

    /// The names of objects it is limited to on a page. `None`: it reaches all of them.
    pub fn limit(&self, page: &str) -> Option<&[String]> {
        self.only.get(page).map(Vec::as_slice)
    }

    /// What it allows of a right: `page` is where that is, and `of` what it is for there.
    pub fn grants(&self, node: &str, page: &str, of: Of<'_>) -> Grant {
        if !self.decides(node).is_some_and(Entry::allows) {
            return Grant::No;
        }
        let is_reached = match (self.limit(page), of) {
            (None, _) | (Some(_), Of::Any) => true,
            (Some(only), Of::Object(object)) => only.iter().any(|only| fits(only, object)),
            (Some(_), Of::Nothing) => false,
        };
        let changes = [Verb::Edit, Verb::Make, Verb::Remove, Verb::Do, Verb::Import];
        let word = node.split('.').nth(1).unwrap_or_default();
        match (is_reached, self.proposes) {
            (false, _) => Grant::No,
            (true, true) if changes.iter().any(|verb| verb.word() == word) => Grant::Propose,
            (true, _) => Grant::Yes,
        }
    }

    /// Its entries.
    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }

    /// The objects it is limited to, by their page.
    pub const fn only(&self) -> &BTreeMap<String, Vec<String>> {
        &self.only
    }

    /// Whether every change becomes a proposal.
    pub const fn proposes(&self) -> bool {
        self.proposes
    }
}

/// All roles there are.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Roles(BTreeMap<String, Role>);

impl Default for Roles {
    /// Those that are ready from the start.
    fn default() -> Self {
        let verbs = Verb::ALL.map(Verb::word);
        Self(BTreeMap::from([
            (ADMIN.to_owned(), Role::of(&verbs)),
            ("look".to_owned(), Role::of(&["see"])),
            ("propose".to_owned(), Role::of(&["see", "propose"])),
        ]))
    }
}

/// What is wrong in `roles.toml`, and in which line.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Mistake {
    /// Counted from 1.
    pub line: usize,
    /// In words.
    pub what: String,
}

/// A role as the file has it.
#[derive(Default)]
struct Written {
    at: usize,
    entries: Vec<Entry>,
    only: BTreeMap<String, Vec<String>>,
    base: Option<String>,
    proposes: Option<bool>,
}

type Wrong = (usize, String);

fn texts(key: &str, value: &Spanned<DeValue<'_>>) -> Result<Vec<(usize, String)>, Wrong> {
    let at = value.span().start;
    let DeValue::Array(all) = value.get_ref() else {
        return Err((at, format!("{key} needs a list of texts")));
    };
    if all.len() > MOST {
        return Err((at, format!("{key} has more than {MOST} entries")));
    }
    let one = |one: &Spanned<DeValue<'_>>| match one.get_ref() {
        DeValue::String(text) => Ok((one.span().start, text.to_string())),
        _ => Err((one.span().start, format!("{key} needs a list of texts"))),
    };
    all.iter().map(one).collect()
}

fn limits(value: &Spanned<DeValue<'_>>) -> Result<BTreeMap<String, Vec<String>>, Wrong> {
    let text = "only names the objects of a page: only = { \"shop.animals\" = [\"lion_*\"] }";
    let DeValue::Table(pages) = value.get_ref() else {
        return Err((value.span().start, text.to_owned()));
    };
    let one = |(page, names): (&Spanned<_>, &Spanned<DeValue<'_>>)| {
        let name: &std::borrow::Cow<'_, str> = page.get_ref();
        let is_page = name.split('.').count() >= 2 && name.split('.').all(|step| !step.is_empty());
        if !is_page || name.contains('*') {
            return Err((page.span().start, text.to_owned()));
        }
        let names = texts("only", names)?.into_iter().map(|(_, name)| name);
        // As the rights name it: a limit that fits no page would be none.
        let name = name
            .split_once('.')
            .map(|(plugin, page)| page_name(plugin, page));
        Ok((name.unwrap_or_default(), names.collect()))
    };
    pages.iter().map(one).collect()
}

fn role(name: &str, value: &Spanned<DeValue<'_>>) -> Result<Written, Wrong> {
    let at = value.span().start;
    let is_letter = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || "-_".contains(c);
    if name.is_empty() || name.len() > 64 || !name.chars().all(is_letter) {
        let text = "the name of a role has lower case letters, digits, - and _";
        return Err((at, text.to_owned()));
    }
    if name == ADMIN {
        let text = "admin always holds everything. Give another role another name";
        return Err((at, text.to_owned()));
    }
    let DeValue::Table(parts) = value.get_ref() else {
        return Err((at, format!("[roles.{name}] has to be a section")));
    };
    let mut role = Written {
        at,
        ..Written::default()
    };
    for (key, value) in parts {
        let at = value.span().start;
        let text = match value.get_ref() {
            DeValue::String(text) => Some(text.to_string()),
            _ => None,
        };
        match &**key.get_ref() {
            "rights" => {
                let entry =
                    |(at, text): (usize, String)| Entry::parse(&text).map_err(|why| (at, why));
                let all = texts("rights", value)?.into_iter().map(entry);
                role.entries = all.collect::<Result<_, _>>()?;
            }
            "only" => role.only = limits(value)?,
            "base" => {
                let wrong = || (at, "base needs the name of a role".to_owned());
                role.base = Some(text.ok_or_else(wrong)?);
            }
            "as" => match text.as_deref() {
                Some("propose") => role.proposes = Some(true),
                Some("change") => role.proposes = Some(false),
                _ => return Err((at, "as is \"propose\" or \"change\"".to_owned())),
            },
            other => {
                let text = format!("there is no {other} here, only rights, only, base and as");
                return Err((key.span().start, text));
            }
        }
    }
    Ok(role)
}

impl Roles {
    /// Reads a file. A mistake makes all of it worth nothing, since half a role may allow more than
    /// the whole.
    pub fn parse(text: &str) -> Result<Self, Mistake> {
        Self::read(text).map_err(|(at, what)| Mistake {
            line: text.get(..at).unwrap_or(text).matches('\n').count() + 1,
            what,
        })
    }

    fn read(text: &str) -> Result<Self, Wrong> {
        let file = DeTable::parse(text).map_err(|error| {
            (
                error.span().map_or(0, |span| span.start),
                error.message().to_owned(),
            )
        })?;
        let mut written = BTreeMap::new();
        for (key, value) in file.get_ref() {
            let (DeValue::Table(roles), "roles") = (value.get_ref(), &**key.get_ref()) else {
                let text = format!("there is no {} here, only [roles.<name>]", key.get_ref());
                return Err((key.span().start, text));
            };
            for (name, value) in roles.iter().take(MOST) {
                written.insert(name.get_ref().to_string(), role(name.get_ref(), value)?);
            }
        }
        let mut all = Self::default();
        let ready = all.0.clone();
        for name in written.keys() {
            all.0.insert(name.clone(), whole(name, &written, &ready)?);
        }
        Ok(all)
    }

    /// Stands for all of them: another one if any is different.
    pub fn digest(&self) -> String {
        crate::data::sum(&[format!("{:?}", self.0).as_bytes()])
    }

    /// The role with this name.
    pub fn get(&self, name: &str) -> Option<&Role> {
        self.0.get(name)
    }

    /// All of them by name.
    pub fn iter(&self) -> impl Iterator<Item = (&str, &Role)> {
        self.0.iter().map(|(name, role)| (name.as_str(), role))
    }

    /// The rights by which somebody has one.
    pub fn nodes(&self) -> impl Iterator<Item = String> {
        self.0.keys().map(|name| format!("{ROLE}{name}"))
    }
}

/// A role with everything it takes over. What it says itself about the objects of a page takes the
/// place of what its base says there.
fn whole(
    name: &str,
    written: &BTreeMap<String, Written>,
    ready: &BTreeMap<String, Role>,
) -> Result<Role, Wrong> {
    let mut all = Role::default();
    let mut proposes = None;
    let mut seen = BTreeSet::new();
    let mut next = Some((name, 0));
    while let Some((name, at)) = next {
        if !seen.insert(name) || seen.len() > MOST_BASES {
            let text =
                format!("{name} takes over itself, or there are more than {MOST_BASES} in a row");
            return Err((at, text));
        }
        let Some(role) = written.get(name) else {
            let role = ready
                .get(name)
                .ok_or_else(|| (at, format!("there is no role {name}")))?;
            all.entries.extend(role.entries.iter().cloned());
            break;
        };
        all.entries.extend(role.entries.iter().cloned());
        for (page, only) in &role.only {
            all.only.entry(page.clone()).or_insert_with(|| only.clone());
        }
        proposes = proposes.or(role.proposes);
        next = role.base.as_deref().map(|base| (base, role.at));
    }
    all.proposes = proposes.unwrap_or(false);
    Ok(all)
}

/// The file as it is written at the first start.
pub const FILE: &str = include_str!("roles.toml");

#[cfg(test)]
mod tests {
    use soulkit::testing::Rng;

    use super::*;

    fn roles(text: &str) -> Roles {
        Roles::parse(text).unwrap()
    }

    #[test]
    fn the_first_file_changes_nothing_and_its_examples_can_be_used() {
        assert_eq!(roles(FILE), Roles::default());
        let used = |line: &str| match line.strip_prefix('#') {
            Some(line) if !line.starts_with(' ') || line.starts_with("  \"") => line.to_owned(),
            _ => line.to_owned(),
        };
        let used: Vec<_> = FILE.lines().map(used).collect();
        let used = roles(&used.join("\n"));
        assert!(used.iter().count() >= 8, "{used:?}");
        let trainee = used.get("trainee").unwrap();
        let page = "soulguard.regions";
        let pvp = "soulpanel.edit.soulguard.regions.flags.pvp";
        assert_eq!(
            trainee.grants(pvp, page, Of::Object("spawn")),
            Grant::Propose
        );
        assert_eq!(
            used.get("moderator")
                .unwrap()
                .grants(pvp, page, Of::Object("a")),
            Grant::Yes
        );
        let clear = "soulpanel.do.soulplots.plots.delete";
        assert_eq!(
            trainee.grants(clear, "soulplots.plots", Of::Object("a")),
            Grant::No
        );
        let all = "soulpanel.edit.shop.settings.price";
        assert_eq!(
            used.get("technician")
                .unwrap()
                .grants(all, "shop.settings", Of::Nothing),
            Grant::Yes
        );
        assert_eq!(
            used.get("shop")
                .unwrap()
                .grants(all, "shop.settings", Of::Nothing),
            Grant::No
        );
    }

    #[test]
    fn the_more_exact_entry_decides_and_no_wins_a_tie() {
        // Entries, a right, whether it is allowed.
        let cases: &[(&str, &str, bool)] = &[
            ("", "see.shop", false),
            ("'see'", "see.shop.prices.open", true),
            ("'see'", "edit.shop.prices.open", false),
            ("'see.shop'", "see.shopping", false),
            ("'see.shop.prices'", "see.shop", false),
            (
                "'see.shop', '-see.shop.prices'",
                "see.shop.prices.open",
                false,
            ),
            ("'see.shop', '-see.shop.prices'", "see.shop.animals", true),
            (
                "'-see.shop', 'see.shop.prices'",
                "see.shop.prices.open",
                true,
            ),
            ("'see.shop', '-see.shop'", "see.shop.prices", false),
            ("'see.*.settings'", "see.shop.settings.open", true),
            ("'see.*.settings'", "see.shop.animals", false),
            (
                "'see.*.settings', '-see.shop.settings'",
                "see.shop.settings",
                false,
            ),
            (
                "'-see.*.settings', 'see.shop.settings'",
                "see.shop.settings",
                true,
            ),
            ("'soulpanel.see.shop'", "see.shop", true),
        ];
        for (entries, right, expected) in cases {
            let roles = roles(&format!("[roles.a]\nrights = [{entries}]"));
            let grant = roles
                .get("a")
                .unwrap()
                .grants(&format!("soulpanel.{right}"), "", Of::Any);
            assert_eq!(grant == Grant::Yes, *expected, "{entries} {right}");
        }
    }

    #[test]
    fn a_role_reaches_only_the_objects_it_names() {
        let text = "[roles.a]\nrights = ['edit']\nonly = { 'shop.animals' = ['creative/event_*', 'leo'] }\n\
                    [roles.b]\nbase = 'a'\n[roles.c]\nbase = 'a'\nonly = { 'shop.animals' = ['max'] }";
        let roles = roles(text);
        let may = |role: &str, of| {
            let role = roles.get(role).unwrap();
            role.grants("soulpanel.edit.shop.animals", "shop.animals", of) == Grant::Yes
        };
        assert!(may("a", Of::Any) && may("a", Of::Object("leo")) && !may("a", Of::Object("leon")));
        assert!(may("b", Of::Object("creative/event_1")) && !may("b", Of::Object("event_1")));
        // Something new without a name could be anything.
        assert!(!may("a", Of::Nothing));
        assert!(may("c", Of::Object("max")) && !may("c", Of::Object("leo")));
        let other = roles.get("a").unwrap().grants(
            "soulpanel.edit.shop.prices",
            "shop.prices",
            Of::Nothing,
        );
        assert_eq!(other, Grant::Yes);
        // A page is named like in the rights, whatever letters its id has.
        let odd = "[roles.a]\nrights = ['edit']\nonly = { 'shop.My Animals' = ['leo'] }";
        let page = page_name("shop", "My Animals");
        let grant = |of| {
            let node = format!("soulpanel.edit.{page}");
            self::roles(odd).get("a").unwrap().grants(&node, &page, of)
        };
        assert_eq!(
            (grant(Of::Object("leo")), grant(Of::Object("max"))),
            (Grant::Yes, Grant::No)
        );
    }

    #[test]
    fn stars_stand_for_any_letters() {
        // Tries everything.
        fn slow(pattern: &[u8], name: &[u8]) -> bool {
            match pattern {
                [] => name.is_empty(),
                [b'*', rest @ ..] => (0..=name.len()).any(|at| slow(rest, &name[at..])),
                [one, rest @ ..] => name.first() == Some(one) && slow(rest, &name[1..]),
            }
        }
        for (pattern, name, is_so) in [
            ("", "", true),
            ("", "a", false),
            ("*", "", true),
            ("a*c", "abc", true),
            ("a*c", "ac", true),
            ("a*c", "a", false),
            ("ab*b", "ab", false),
            ("*a*a*", "aa", true),
            ("*a*a*", "a", false),
            ("a*b*c", "a-b-b-c", true),
            ("Leo", "leo", false),
        ] {
            assert_eq!(fits(pattern, name), is_so, "{pattern} {name}");
        }
        let mut rng = Rng::new(3);
        for _ in 0..5000 {
            let mut word = |letters: &[&'static str]| -> String {
                (0..rng.below(7))
                    .map(|_| *rng.pick(letters).unwrap())
                    .collect()
            };
            let (pattern, name) = (word(&["a", "b", "*"]), word(&["a", "b"]));
            assert_eq!(
                fits(&pattern, &name),
                slow(pattern.as_bytes(), name.as_bytes()),
                "{pattern} {name}"
            );
        }
    }

    #[test]
    fn a_mistake_is_named_with_its_line() {
        for (text, line, what) in [
            ("[roles.a]\nrights = ['fly.shop']", 2, "does not begin"),
            (
                "[roles.a]\nrights = [\n'see',\n'see.Shop']",
                4,
                "is no right",
            ),
            ("[roles.a]\nrights = 'see'", 2, "list of texts"),
            ("\n[roles.A]", 2, "lower case"),
            ("[roles.admin]", 1, "always holds"),
            ("[roles.a]\nright = []", 2, "there is no right"),
            ("[role.a]", 1, "there is no role"),
            ("[roles.a]\nbase = 'b'", 1, "no role b"),
            (
                "[roles.a]\nbase = 'b'\n[roles.b]\nbase = 'a'",
                3,
                "takes over itself",
            ),
            ("[roles.a]\nas = 'king'", 2, "as is"),
            (
                "[roles.a]\nonly = { animals = ['a'] }",
                2,
                "names the objects",
            ),
            ("[roles.a\n", 1, ""),
        ] {
            let mistake = Roles::parse(text).unwrap_err();
            assert!(
                mistake.line == line && mistake.what.contains(what),
                "{text}: {mistake:?}"
            );
        }
    }
}
