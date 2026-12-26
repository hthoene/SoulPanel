//! The permission plugin of the trials. For all players alike, or for one with their name in front of
//! the node:
//!
//! - `/warden deny <node>` and `/warden allow <node>` answer that from now on, and tell the server
//! - `/warden quietly-deny <node>` does not tell the server, as some plugins forget to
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

/// `[player] <node>`.
fn read(typed: &str) -> (Option<u128>, String) {
    let Some((name, node)) = typed.split_once(' ') else {
        return (None, typed.to_owned());
    };
    let mut online = Player::online().unwrap_or_default().into_iter();
    let one = online.find(|one| one.name().is_ok_and(|own| own == name));
    // Somebody who is not there gets nothing.
    let id = one.map_or(0, |one| one.uuid().to_u128());
    (Some(id), node.to_owned())
}

struct Warden;

impl ConcurrentPlugin for Warden {
    fn load(load: &mut Load<Self, Concurrent>) -> Result<Self> {
        let answers = Answers::default();
        let own = Arc::clone(&answers);
        permission_provider(move |player, node| {
            let answers = own.lock().unwrap_or_else(PoisonError::into_inner);
            let of = |player| answers.get(&(player, node.to_owned())).copied();
            let answer = of(Some(player.to_u128())).or_else(|| of(None));
            answer.unwrap_or(Permission::Undefined)
        })?;
        let mut command = Command::literal("warden").requires_level(4);
        for (word, answer) in [
            ("deny", Some(Permission::Deny)),
            ("quietly-deny", Some(Permission::Deny)),
            ("allow", Some(Permission::Allow)),
            ("forget", None),
        ] {
            let answers = Arc::clone(&answers);
            let node = Command::argument("node", ArgType::GreedyString).executes(
                move |_: &Self, _, typed| {
                    let node = typed.string("node").unwrap_or_default().to_owned();
                    let mut answers = answers.lock().unwrap_or_else(PoisonError::into_inner);
                    match answer {
                        Some(answer) => answers.insert(read(&node), answer),
                        None => answers.remove(&read(&node)),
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
