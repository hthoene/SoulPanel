//! `docs/reference.md`: written from the descriptions of everything, and compared with them.

use soulkit::testing::{English, Reference, check_languages};
use soulpanel_core::settings::Settings;

use crate::commands::{ALL, COMMANDS};

const ABOUT: &str = "\
Every command, permission and setting of SoulPanel. How they work together is in the
[specification](specification.md).

`<name>` has to be typed, `[name]` can be left out. Switches such as `-p` can stand anywhere.";

const PERMISSIONS: &str = "\
Operators have all of them, nobody else has any. A plugin for permissions can deny an operator each
page and each value: `soulpanel.edit.shop.prices` stands for everything on that page. Others get
single rights, or a role from `roles.toml` through `soulpanel.role.<name>`, and need `soulpanel.use`
besides. A role counts only if the permission plugin denies nothing of the way.";

const SETTINGS: &str = "\
They are in `plugins/soulpanel/config.toml`; `/soulpanel reload` reads them again. A session that is
open ends if the website, the rights or the plugins are others then. Roles are in `roles.toml` beside
it, which explains itself; what somebody loses there they lose at once, what is new counts with their
next link. `guests.toml` holds who is invited; the commands write it.";

/// The permissions that belong to no command.
const EXTRA: &[(&str, &str)] = &[
    (
        "soulpanel.sessions.others",
        "Seeing and ending the sessions of others.",
    ),
    (
        "soulpanel.see.<plugin>.<page>.<value>",
        "Seeing a plugin, a page, or one value of it.",
    ),
    ("soulpanel.edit.<plugin>.<page>.<value>", "Changing values."),
    (
        "soulpanel.role.<name>",
        "The role with this name in `roles.toml`. Operators have `admin`, no others by themselves.",
    ),
    (
        "soulpanel.make.<plugin>.<page>",
        "Making something new on a page, such as a region.",
    ),
    ("soulpanel.remove.<plugin>.<page>", "Removing it."),
    (
        "soulpanel.power.<plugin>.<page>.<value>",
        "Changing what gives power over the server, besides `soulpanel.edit`.",
    ),
    (
        "soulpanel.private.<plugin>.<page>.<value>",
        "Seeing what tells something about people, besides `soulpanel.see`.",
    ),
];

#[test]
fn the_reference_is_up_to_date() {
    let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../..");
    let english = English::read("soulpanel", format!("{root}/lang"));
    let mut page = Reference::new("Reference", ABOUT, &english);
    page.section("Commands", "");
    page.commands(COMMANDS.iter().copied());
    page.section("Permissions", PERMISSIONS);
    page.permissions(ALL, EXTRA, "soulpanel", format!("{root}/crates/soulpanel"));
    page.section("Settings", SETTINGS);
    page.settings::<Settings>();
    page.check(format!("{root}/docs/reference.md"));
}

#[test]
fn languages_fit() {
    check_languages(concat!(env!("CARGO_MANIFEST_DIR"), "/../../lang"));
}
