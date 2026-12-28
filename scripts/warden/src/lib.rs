//! The permission plugin of the trials. For all players alike, or for one with their name in front of
//! the node:
//!
//! - `/warden deny <node>` and `/warden allow <node>` answer that from now on, and tell the server
//! - `/warden quietly-deny <node>` does not tell the server, as some plugins forget to
//! - `/warden unknown <node>` answers that it cannot tell, for `*` whatever the node
//! - `/warden forget <node>`: nothing is set any more

#![forbid(unsafe_code)]

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, PoisonError};

use soulkit_api::sdk::slots::{Permission, permission_provider};
use soulkit_api::sdk::{
    self, ArgType, Command, Concurrent, Player, permissions_changed, prelude::*,
};

/// By the player it is for, if it is for one, and the node.
type Answers = Arc<Mutex<BTreeMap<(Option<u128>, String), Permission>>>;
/// Everybody a command was given for, also after they have left.
type Names = Arc<Mutex<BTreeMap<String, u128>>>;

/// `[player] <node>`.
fn read(typed: &str, names: &Names) -> (Option<u128>, String) {
    let Some((name, node)) = typed.split_once(' ') else {
        return (None, typed.to_owned());
    };
    let online = Player::online().unwrap_or_default().into_iter();
    let mut names = names.lock().unwrap_or_else(PoisonError::into_inner);
    names.extend(online.filter_map(|one| Some((one.name().ok()?, one.uuid().to_u128()))));
    // Somebody nobody knows gets nothing.
    let id = names.get(name).copied().unwrap_or(0);
    (Some(id), node.to_owned())
}

struct Warden;

impl ConcurrentPlugin for Warden {
    fn load(load: &mut Load<Self, Concurrent>) -> Result<Self> {
        let answers = Answers::default();
        let own = Arc::clone(&answers);
        let names = Names::default();
        permission_provider(move |player, node| {
            let answers = own.lock().unwrap_or_else(PoisonError::into_inner);
            let of = |player| answers.get(&(player, node.to_owned())).copied();
            let whole = answers
                .get(&(Some(player.to_u128()), "*".to_owned()))
                .copied();
            let answer = whole
                .or_else(|| of(Some(player.to_u128())))
                .or_else(|| of(None));
            answer.unwrap_or(Permission::Undefined)
        })?;
        let mut command = Command::literal("warden").requires_level(4);
        for (word, answer) in [
            ("deny", Some(Permission::Deny)),
            ("quietly-deny", Some(Permission::Deny)),
            ("allow", Some(Permission::Allow)),
            ("unknown", Some(Permission::Unknown)),
            ("forget", None),
        ] {
            let (answers, names) = (Arc::clone(&answers), Arc::clone(&names));
            let node = Command::argument("node", ArgType::GreedyString).executes(
                move |_: &Self, _, typed| {
                    let node = typed.string("node").unwrap_or_default().to_owned();
                    let mut answers = answers.lock().unwrap_or_else(PoisonError::into_inner);
                    match answer {
                        Some(answer) => answers.insert(read(&node, &names), answer),
                        None => answers.remove(&read(&node, &names)),
                    };
                    drop(answers);
                    if word != "quietly-deny" {
                        permissions_changed(None)?;
                    }
                    typed.reply(&Text::plain(format!("warden: {word} {node}")))?;
                    Ok(1)
                },
            );
            command = command.then(Command::literal(word).then(node));
        }
        load.command(command)?;
        Ok(Self)
    }
}

sdk::export_plugin!(concurrent Warden);
