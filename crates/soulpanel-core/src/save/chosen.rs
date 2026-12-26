//! Pressing a button once for several objects somebody has chosen in a table.

use std::collections::{BTreeMap, BTreeSet};

use soulkit_api::panel::{Chosen, Each};
use soulkit_api::sdk::calls::Data;
use soulkit_api::{Reason, Refused, Unknown, Value as _};

use super::apply::NOT_CERTAIN;
use super::{MOST_CHANGES, Part};
use crate::data::{Answer, Place, hidden};
use crate::desk::Desk;
use crate::pages::Closed;
use crate::raw::Button;
use crate::rights::{For, Grant, Of, Verb, page_name};

/// Why nothing is done to an object, by its name.
pub(super) type Refusals = BTreeMap<String, Refused>;

/// The objects a question names. `None`: it is not for several.
pub(super) fn read(question: &Data, place: &Place) -> Answer<Option<Vec<Chosen>>> {
    let all = match question.field("objects") {
        None | Some(Data::Null) => return Ok(None),
        Some(all) => all,
    };
    let refuse = |text: &str| Err(Refused::new(Reason::NotUnderstood, text));
    let Ok(all) = Vec::<Chosen>::read(all, Unknown::Refused) else {
        return refuse("SoulPanel on this server does not know how these objects are named.");
    };
    let names: BTreeSet<_> = all.iter().map(|one| &one.object).collect();
    if all.is_empty() || names.len() < all.len() || place.object.is_some() {
        return refuse("This does not say which objects are meant, each once.");
    }
    if all.len() > MOST_CHANGES {
        let text = format!("This can be done to {MOST_CHANGES} objects at once. Choose fewer.");
        return Err(Refused::new(Reason::Limit, text));
    }
    Ok(Some(all))
}

/// A part of a request about each of these objects.
pub(super) fn part(place: &Place, chosen: &[Chosen]) -> Part {
    let one = |one: &Chosen| soulkit_api::panel::Change::on(&*place.page, Some(&*one.object));
    Part {
        plugin: place.plugin.clone(),
        changes: chosen.iter().map(|chosen| (0, one(chosen))).collect(),
    }
}

/// What has become of each, in the order they were chosen: what the plugin says, and what was
/// refused before it has heard of it.
pub(super) fn ends(chosen: &[Chosen], refusals: &Refusals, said: Vec<Each>) -> Vec<Each> {
    let mut said: BTreeMap<_, _> = said
        .into_iter()
        .map(|each| (each.object.clone(), each))
        .collect();
    let one = |chosen: &Chosen| {
        let name = &chosen.object;
        if let Some(refused) = refusals.get(name) {
            return Each::refused(&**name, refused.clone());
        }
        let unknown = || Each::refused(&**name, Refused::new("unknown".into(), NOT_CERTAIN));
        said.remove(name).unwrap_or_else(unknown)
    };
    chosen.iter().map(one).collect()
}

impl Desk {
    /// For which of these objects this person may not press a button. What they may not see looks
    /// like what there is not.
    pub(super) fn closed_for(
        &self,
        place: &Place,
        button: &Button,
        chosen: &[Chosen],
    ) -> Answer<Refusals> {
        let at = page_name(&place.plugin, &place.page);
        let see = Verb::See.node(&place.plugin, &place.page, None);
        let node = |verb: Verb| verb.node(&place.plugin, &place.page, Some(button.block.id()));
        let needs: Vec<_> = button.needs().map(node).collect();
        let nodes = needs.iter().chain([&see]).cloned().collect();
        self.rights(&nodes, For::Changing, |rights| {
            let one = |chosen: &Chosen| {
                let lacks = |node: &&String| {
                    rights.grants(node, &at, Of::Object(&chosen.object)) != Grant::Yes
                };
                let refused = if lacks(&&see) {
                    hidden()
                } else {
                    let closed =
                        Closed::Right(rights.missing(needs.iter().find(lacks)?).to_owned());
                    Refused::new(Reason::NotAllowed, closed.text())
                };
                Some((chosen.object.clone(), refused))
            };
            chosen.iter().filter_map(one).collect()
        })
    }
}

impl Desk {
    /// Only those this person may see, as long as they look.
    pub(super) fn seen_of(&self, place: &Place, mut all: Vec<Each>) -> Vec<Each> {
        let at = page_name(&place.plugin, &place.page);
        let see = Verb::See.node(&place.plugin, &place.page, None);
        let nodes = [see.clone()].into();
        let kept = self.rights(&nodes, For::Showing, |rights| {
            all.retain(|one| rights.grants(&see, &at, Of::Object(&one.object)) == Grant::Yes);
            all
        });
        kept.unwrap_or_default()
    }
}
