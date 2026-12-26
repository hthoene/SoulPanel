//! Descriptions of pages as they come, also with what nobody here knows: what is in them, and the
//! same without what somebody may not see.

use std::collections::{BTreeMap, BTreeSet};

use soulkit_api::panel::{self, Block, Column, Mark, PageText, Sequence};
use soulkit_api::sdk::calls::Data;
use soulkit_api::{Unknown, Value as _};

use crate::data::text;
use crate::pages::{Field, View};
use crate::refusal::Closed;
use crate::rights::Verb;
use crate::settings::{Marks, fits};

/// The rights that decide about something that is done with a click: the first always, the others by
/// its mark.
fn rights_of(kind: Option<&str>) -> &'static [Verb] {
    match kind {
        Some(IMPORT) => &[Verb::Import, Verb::Power],
        // What is in the file is seen by whoever has it.
        Some(EXPORT) => &[Verb::Export, Verb::Power, Verb::Private],
        _ => &[Verb::Do, Verb::Power],
    }
}

const IMPORT: &str = "import";
const EXPORT: &str = "export";

/// The verbs that can be allowed for a single value.
pub const OF_VALUES: [Verb; 6] = [
    Verb::See,
    Verb::Edit,
    Verb::Power,
    Verb::Private,
    Verb::Propose,
    Verb::Approve,
];

/// Looks at everything in a description that is about one value, wherever it stands: also in blocks
/// nobody here knows, and in what they name to be drawn instead.
pub fn each_value(from: &Data, see: &mut impl FnMut(&str, &Data)) {
    match from {
        Data::List(all) => all.iter().for_each(|one| each_value(one, see)),
        Data::Fields(all) => {
            if let Some(path) = path_of(from) {
                see(path, from);
            }
            // What is typed before something is done is no value of the page.
            if !is_button(from) {
                let inner = all.iter().filter(|(name, _)| !is_plain(name));
                inner.for_each(|(_, one)| each_value(one, see));
            }
        }
        _ => {}
    }
}

/// Whether a block does something, after fields in it are filled in, or takes or gives a file.
pub fn is_button(from: &Data) -> bool {
    matches!(
        text(from, "kind"),
        Some("button" | "steps" | IMPORT | EXPORT)
    )
}

/// The rights that decide about a block that does something.
pub fn rights_of_button(from: &Data) -> &'static [Verb] {
    rights_of(text(from, "kind"))
}

/// Looks at every block of a description that does something, by its id.
pub fn each_button(from: &Data, see: &mut impl FnMut(&str, &Data)) {
    match from {
        Data::List(all) => all.iter().for_each(|one| each_button(one, see)),
        Data::Fields(all) => {
            if let Some(id) = text(from, "id").filter(|_| is_button(from)) {
                see(id, from);
            }
            let inner = all.iter().filter(|(name, _)| !is_plain(name));
            inner.for_each(|(_, one)| each_button(one, see));
        }
        _ => {}
    }
}

/// Something that can be done on a page.
#[derive(Clone, Debug)]
pub struct Button {
    pub block: Block,
    pub mark: Mark,
    /// Why this person cannot do it, if they cannot.
    pub closed: Option<Closed>,
}

impl Button {
    /// The rights it needs.
    pub fn needs(&self) -> impl Iterator<Item = Verb> + use<> {
        let mark = self.mark.clone();
        let all = rights_of(Some(self.block.kind())).iter().copied();
        all.filter(move |verb| match verb {
            Verb::Power => rank(&mark) == rank(&Mark::Power),
            Verb::Private => mark == Mark::Private,
            _ => true,
        })
    }

    /// It gives at least this much power, too.
    pub fn raise(&mut self, mark: &Mark) {
        if rank(mark) > rank(&self.mark) {
            self.mark = mark.clone();
        }
    }

    pub fn closed_by(&self, is_newer: bool, missing: Option<String>) -> Option<Closed> {
        if self.mark == Mark::Locked {
            Some(Closed::Locked)
        } else if is_newer || !self.block.can_be_changed(|_| false) {
            Some(Closed::Newer)
        } else {
            missing.map(Closed::Right)
        }
    }
}

/// All rights that decide about a page.
pub fn nodes_of<'a>(
    plugin: &str,
    page: &str,
    paths: impl Iterator<Item = &'a String>,
    buttons: &BTreeMap<String, Button>,
) -> BTreeSet<String> {
    let mut nodes: BTreeSet<_> = Verb::ALL.map(|verb| verb.node(plugin, page, None)).into();
    for path in paths {
        nodes.extend(OF_VALUES.map(|verb| verb.node(plugin, page, Some(path))));
    }
    for (id, button) in buttons {
        let rights = rights_of(Some(button.block.kind())).iter();
        nodes.extend(rights.map(|verb| verb.node(plugin, page, Some(id))));
    }
    nodes
}

/// The buttons of a description. The strictest mark counts if one is there twice.
pub fn buttons_in(marks: &Marks, name: &str, page: &Data) -> BTreeMap<String, Button> {
    let mut found = BTreeMap::<String, Button>::new();
    each_button(page, &mut |id, from| {
        let Ok(block) = Block::read(from, Unknown::Skipped) else {
            return;
        };
        let mark = mark(marks, &format!("{name}.{id}"), block.power());
        let one = Button {
            block,
            mark,
            closed: None,
        };
        let entry = found.entry(id.to_owned()).or_insert_with(|| one.clone());
        if rank(&one.mark) > rank(&entry.mark) {
            entry.mark = one.mark;
        }
    });
    found
}

/// Writes to each button how much power it gives, and what this person lacks for it.
/// `newer`: that this needs a newer `SoulPanel`, in the language of the page.
pub fn with_buttons(from: &mut Data, buttons: &BTreeMap<String, Button>, newer: &str) {
    let is_own = is_button(from);
    match from {
        Data::List(all) => all
            .iter_mut()
            .for_each(|one| with_buttons(one, buttons, newer)),
        Data::Fields(all) => {
            let id = all.get("id").filter(|_| is_own);
            let button = match id {
                Some(Data::Text(id)) => buttons.get(id),
                _ => None,
            };
            if let Some(button) = button {
                all.insert("mark".to_owned(), button.mark.clone().into_data());
                if let Some(missing) = button
                    .closed
                    .as_ref()
                    .and_then(|closed| closed.missing(newer))
                {
                    all.insert("missing".to_owned(), missing.into());
                }
            }
            let inner = all.iter_mut().filter(|(name, _)| !is_plain(name));
            inner.for_each(|(_, one)| with_buttons(one, buttons, newer));
        }
        _ => {}
    }
}

/// The description of a page with only these of its values, and what of them is closed.
pub fn drawn(
    raw: &Data,
    all: &BTreeSet<String>,
    fields: &BTreeMap<String, Field>,
    buttons: &BTreeMap<String, Button>,
    newer: &str,
) -> Option<Data> {
    let kept = reduced(raw, &|path, from| {
        // It belongs to a button and stands for no value.
        if !all.contains(path) {
            return Some(from.clone());
        }
        let field = fields.get(path)?;
        let Data::Fields(mut all) = from.clone() else {
            return None;
        };
        if field.block.is_some() && all.contains_key("kind") {
            all.insert("mark".to_owned(), field.mark.clone().into_data());
            if let Some(missing) = field
                .closed
                .as_ref()
                .and_then(|closed| closed.missing(newer))
            {
                all.insert("missing".to_owned(), missing.into());
            }
            if field.proposes {
                all.insert("proposes".to_owned(), true.into());
            }
        }
        Some(Data::Fields(all))
    });
    kept.map(|mut kept| {
        with_buttons(&mut kept, buttons, newer);
        kept
    })
}

/// The ids of the tables of a page, their columns, and the values that put rows in order.
pub fn tables_of(page: &PageText) -> (Vec<String>, Vec<Column>, Vec<String>) {
    let mut all = (Vec::new(), Vec::new(), Vec::new());
    for block in &page.blocks {
        find_tables(block, 0, &mut |table| {
            all.0.push(table.id().to_owned());
            all.1
                .extend(table.get::<Vec<Column>>("columns").unwrap_or_default());
            if let Some(Sequence { path, within, .. }) = table.get("order") {
                all.2.extend(within.into_iter().chain([path]));
            }
        });
    }
    all
}

/// Whether a button is for several objects chosen in a table.
pub fn is_for_chosen(page: &PageText, id: &str) -> bool {
    let mut is_so = false;
    for block in &page.blocks {
        find_tables(block, 0, &mut |table| {
            is_so |= table.buttons().iter().any(|button| button.id() == id);
        });
    }
    is_so
}

/// The values the tables of a page can be filtered by, and the one with the names of new objects.
pub fn proposed_of(page: &PageText, raw: &Data, can: &[&str]) -> BTreeSet<String> {
    let mut all = BTreeSet::new();
    for block in &page.blocks {
        find_tables(block, 0, &mut |table| {
            all.extend(table.get::<Vec<String>>("filters").unwrap_or_default());
        });
    }
    if can.iter().any(|can| ["make", "propose-make"].contains(can)) {
        let making = raw.field("making");
        all.extend(making.and_then(|making| text(making, "options").map(str::to_owned)));
    }
    all
}

/// Parts of a block that are values or say what values may be, and no blocks.
pub fn is_plain(name: &str) -> bool {
    matches!(name, "shape" | "default" | "none" | "when" | "sort" | "to")
}

pub fn path_of(from: &Data) -> Option<&str> {
    from.field("shape")?;
    text(from, "path")
}

/// What a plugin wants to be shown after something was done, without what stands for a value of the
/// page this person may not see.
pub fn blocks_for(view: &View, blocks: &Data) -> Data {
    let kept = reduced(blocks, &|path, from| {
        let is_open = !view.all_paths.contains(path) || view.fields.contains_key(path);
        is_open.then(|| from.clone())
    });
    kept.unwrap_or_default()
}

/// The same without the values that `keep` does not give back.
pub fn reduced(from: &Data, keep: &impl Fn(&str, &Data) -> Option<Data>) -> Option<Data> {
    match from {
        Data::List(all) => Some(Data::List(
            all.iter().filter_map(|one| reduced(one, keep)).collect(),
        )),
        Data::Fields(_) => {
            let kept = match path_of(from) {
                Some(path) => keep(path, from)?,
                None => from.clone(),
            };
            let Data::Fields(all) = kept else {
                return Some(kept);
            };
            let inner = |(name, one): (String, Data)| {
                let one = if is_plain(&name) {
                    Some(one)
                } else {
                    reduced(&one, keep)
                };
                one.map(|one| (name, one))
            };
            Some(Data::Fields(all.into_iter().filter_map(inner).collect()))
        }
        other => Some(other.clone()),
    }
}

/// How much a value gives power over: as its author says, or stricter by the settings.
pub fn mark(marks: &Marks, name: &str, own: Mark) -> Mark {
    if own == Mark::Locked || fits(&marks.locked, name) {
        Mark::Locked
    } else if fits(&marks.power, name) {
        Mark::Power
    } else {
        own
    }
}

/// The strictest one counts.
pub const fn rank(mark: &Mark) -> u8 {
    match mark {
        Mark::Normal => 0,
        Mark::Careful => 1,
        Mark::Private => 2,
        Mark::Locked => 4,
        _ => 3,
    }
}

/// The blocks of a description that stand for a value, by its path. The strictest counts if one is
/// there twice, such as in something newer and in what is drawn instead.
pub fn values_in(
    marks: &Marks,
    name: &str,
    page: &Data,
) -> BTreeMap<String, (Option<Block>, Mark)> {
    let mut found = BTreeMap::<String, (Option<Block>, Mark)>::new();
    each_value(page, &mut |path, from| {
        let block = Block::read(from, Unknown::Skipped).ok();
        // A column has no mark of its own: it is as private as the value itself.
        let own = block.as_ref().map_or(Mark::Normal, Block::power);
        let own = mark(marks, &format!("{name}.{path}"), own);
        let entry = found.entry(path.to_owned()).or_insert((None, Mark::Normal));
        if rank(&own) > rank(&entry.1) {
            entry.1 = own;
        }
        if entry.0.is_none() || block.as_ref().is_some_and(Block::is_secret) {
            entry.0 = block.or(entry.0.take());
        }
    });
    found
}

fn find_tables(block: &Block, level: usize, found: &mut impl FnMut(&Block)) {
    let known = ["table", "section"];
    let Some(drawn) = block.drawn(|kind| known.contains(&kind)) else {
        return;
    };
    if drawn.kind() == "table" {
        found(&drawn);
    } else if level < panel::MOST_LEVELS {
        drawn
            .blocks()
            .iter()
            .for_each(|block| find_tables(block, level + 1, found));
    }
}
