//! Who may do what (specification 6). A right has a verb and a place, such as
//! `soulpanel.edit.soulguard.regions.flags.pvp`, and a No on any step of the way to it counts.
//!
//! Two things are kept apart: what somebody may do **now**, asked anew for each change, and what is
//! remembered of somebody who has left the game, which only decides what they still see.

use std::collections::BTreeMap;

use soulkit_api::{Reason, Refused};

use crate::data::Answer;
use crate::server::Standing;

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
    /// Touching what gives power, besides one of the others.
    Power,
    /// Seeing what tells something about people.
    Private,
}

impl Verb {
    /// Its word in a node.
    pub const fn word(self) -> &'static str {
        match self {
            Self::See => "see",
            Self::Edit => "edit",
            Self::Make => "make",
            Self::Remove => "remove",
            Self::Power => "power",
            Self::Private => "private",
        }
    }

    /// The node for a page, or for a value of it. Names may hold signs that nodes have not.
    pub fn node(self, plugin: &str, page: &str, path: Option<&str>) -> String {
        let place = [Some(plugin), Some(page), path].into_iter().flatten();
        let mut node = format!("soulpanel.{}", self.word());
        for part in place {
            node.push('.');
            node.extend(part.chars().map(|c| match c.to_ascii_lowercase() {
                c if c.is_ascii_alphanumeric() || "-_.".contains(c) => c,
                _ => '_',
            }));
        }
        node
    }
}

/// Whoever may not use the panel at all has lost their session, like somebody who is no operator any
/// more.
pub const USE: &str = "soulpanel.use";

/// The node itself and everything above it, from `soulpanel.edit` on.
fn way(node: &str) -> impl Iterator<Item = &str> {
    let dots = node.match_indices('.').skip(1).map(|(at, _)| &node[..at]);
    dots.chain([node])
}

/// What is known of the rights of one person. It lives as long as their session, and only shrinks:
/// what was denied once stays denied, so nothing changed in the browser can widen the session that
/// has changed it.
#[derive(Debug, Default)]
pub struct Known {
    /// Whether each node that was ever asked for is denied.
    denied: BTreeMap<String, bool>,
    /// Whether they are still what they were when the session began.
    has_lost: bool,
}

/// Whether the answer may be a remembered one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum For {
    /// To show something.
    Showing,
    /// To change something. Never remembered.
    Changing,
}

/// The rights of somebody for one question.
#[derive(Debug)]
pub struct Rights<'a>(Option<&'a Known>);

/// Nobody can say what this person may do.
pub fn absent() -> Refused {
    let text = "You are not in the game, so nobody can check what you may do. Join the server and save \
                again. What you have typed stays here.";
    Refused::new(Reason::Offline, text)
}

fn unknown() -> Refused {
    let text = "You are not in the game, so nobody can check whether you may see this.";
    Refused::new(Reason::Offline, text)
}

impl Known {
    /// The nodes to ask the server about for these.
    pub fn asked<'n>(nodes: impl IntoIterator<Item = &'n String>) -> Vec<&'n str> {
        let mut all: Vec<_> = nodes.into_iter().flat_map(|node| way(node)).collect();
        all.push(USE);
        all.sort_unstable();
        all.dedup();
        all
    }

    /// Takes the answer for [these](Self::asked). `None`: they are not in the game. `is_operator`
    /// is asked for only then.
    pub fn take(
        &mut self,
        asked: &[&str],
        standing: Option<Standing>,
        level: u8,
        is_for: For,
        is_operator: impl FnOnce() -> bool,
    ) -> Answer<Rights<'_>> {
        let Some(standing) = standing else {
            if is_for == For::Changing {
                return Err(absent());
            }
            self.has_lost |= !is_operator();
            if !asked.iter().all(|node| self.denied.contains_key(*node)) {
                return Err(unknown());
            }
            return Ok(Rights(Some(self)));
        };
        self.has_lost |= standing.level < level || standing.denied.iter().any(|node| node == USE);
        for node in asked {
            let is_denied = standing.denied.iter().any(|denied| denied == node);
            *self.denied.entry((*node).to_owned()).or_default() |= is_denied;
        }
        Ok(Rights(Some(self)))
    }

    /// Whether they may do nothing any more.
    pub const fn has_lost(&self) -> bool {
        self.has_lost
    }
}

impl Rights<'_> {
    /// Those of the console: everything.
    pub const fn all() -> Self {
        Self(None)
    }

    /// The node that is missing for this, if one is.
    pub fn missing(&self, node: &str) -> Option<String> {
        let known = self.0?;
        if known.has_lost {
            return Some(node.to_owned());
        }
        // What was not asked for is not known, so it is not allowed.
        let is_denied = |step: &&str| known.denied.get(*step).copied().unwrap_or(true);
        way(node).find(is_denied).map(str::to_owned)
    }

    /// Whether they may do this.
    pub fn may(&self, node: &str) -> bool {
        self.missing(node).is_none()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PVP: &str = "soulpanel.edit.soulguard.regions.flags.pvp";

    #[allow(
        clippy::unnecessary_wraps,
        reason = "beside `None` for somebody who is away"
    )]
    fn standing(level: u8, denied: &[&str]) -> Option<Standing> {
        let denied = denied.iter().map(|node| (*node).to_owned()).collect();
        Some(Standing { level, denied })
    }

    /// Whether somebody may do it, or why nobody can say.
    fn ask(
        known: &mut Known,
        now: Option<Standing>,
        is_for: For,
        is_op: bool,
    ) -> Result<bool, Reason> {
        let nodes = [PVP.to_owned()];
        let asked = Known::asked(&nodes);
        let rights = known.take(&asked, now, 4, is_for, || is_op);
        rights
            .map(|rights| rights.may(PVP))
            .map_err(|refused| refused.reason)
    }

    #[test]
    fn a_no_on_any_step_of_the_way_counts() {
        assert_eq!(
            way(PVP).collect::<Vec<_>>(),
            [
                "soulpanel.edit",
                "soulpanel.edit.soulguard",
                "soulpanel.edit.soulguard.regions",
                "soulpanel.edit.soulguard.regions.flags",
                PVP,
            ]
        );
        for step in way(PVP) {
            let mut known = Known::default();
            assert_eq!(
                ask(&mut known, standing(4, &[step]), For::Changing, true),
                Ok(false)
            );
        }
        let mut known = Known::default();
        assert_eq!(
            ask(&mut known, standing(4, &[]), For::Changing, true),
            Ok(true)
        );
        assert_eq!(
            ask(&mut Known::default(), standing(3, &[]), For::Changing, true),
            Ok(false)
        );
        assert_eq!(
            Verb::Edit.node("shop", "Prices", Some("a b.c")),
            "soulpanel.edit.shop.prices.a_b.c"
        );
    }

    #[test]
    fn a_session_never_gains_what_was_denied_once() {
        let mut known = Known::default();
        assert_eq!(
            ask(&mut known, standing(4, &[PVP]), For::Changing, true),
            Ok(false)
        );
        assert_eq!(
            ask(&mut known, standing(4, &[]), For::Changing, true),
            Ok(false)
        );
        let mut known = Known::default();
        assert_eq!(
            ask(&mut known, standing(0, &[]), For::Changing, true),
            Ok(false)
        );
        assert_eq!(
            ask(&mut known, standing(4, &[]), For::Changing, true),
            Ok(false)
        );
        assert!(known.has_lost());
    }

    #[test]
    fn out_of_the_game_nothing_is_changed_and_only_what_was_known_is_shown() {
        let mut known = Known::default();
        assert_eq!(
            ask(&mut known, None, For::Showing, true),
            Err(Reason::Offline)
        );
        assert_eq!(
            ask(&mut known, standing(4, &[]), For::Showing, true),
            Ok(true)
        );
        assert_eq!(ask(&mut known, None, For::Showing, true), Ok(true));
        assert_eq!(
            ask(&mut known, None, For::Changing, true),
            Err(Reason::Offline)
        );
        // Taken away meanwhile.
        assert_eq!(ask(&mut known, None, For::Showing, false), Ok(false));
        assert_eq!(
            ask(&mut known, standing(4, &[]), For::Changing, true),
            Ok(false)
        );
    }
}
