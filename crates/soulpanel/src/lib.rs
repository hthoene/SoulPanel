//! The panel: connects what decides (`soulpanel-core`) and the way to the service (`soulpanel-link`)
//! to a Soulshale server.
//!
//! One file per command below `commands`; `state` is what they share, `work` the thread of a session,
//! and `live` what the core needs from the server.

#![forbid(unsafe_code)]

mod commands;
mod helpers;
mod live;
#[cfg(test)]
mod reference;
mod state;
mod work;

use std::collections::BTreeSet;
use std::sync::{Arc, Mutex, PoisonError};

use soulkit::command::{App, Sender};
use soulkit_api::panel;
use soulkit_server::sdk::calls::apis;
use soulkit_server::sdk::event::{
    PermissionsChanged, PlayerJoin, PlayerLeave, PluginApiAdded, PluginApiRemoved,
};
use soulkit_server::sdk::{self, data_dir, info, prelude::*, warn};
use soulkit_server::{Act, Kit};

use crate::live::plugin_of;
use crate::state::State;
use crate::work::Event;

/// How to run a website of one's own.
const HOSTING: &str = "https://github.com/hthoene/SoulPanel/blob/main/docs/hosting.md";

/// What the library has to know about the plugin.
#[derive(Debug)]
pub struct SoulPanel;

impl App for SoulPanel {
    type Own = Arc<State>;
    type Effect = Act;
}

/// A command of this plugin.
pub type Command = soulkit::command::Command<SoulPanel>;

struct SoulPanelPlugin {
    state: Arc<State>,
    /// The plugins whose changes are heard.
    heard: Mutex<BTreeSet<String>>,
    /// Whether there were no settings before this start.
    is_first: bool,
}

impl SoulPanelPlugin {
    fn listen(load: &mut Load<Self, sdk::Concurrent>) -> Result<()> {
        // An empty node means that any may have changed, also by /op.
        load.on::<PermissionsChanged>().handle(|this, _, event| {
            this.state.rights_changed(Some(event.player().to_u128()));
            Ok(())
        })?;
        load.on::<PlayerLeave>().handle(|this, _, event| {
            let player = event.player().to_u128();
            this.state.tell_of(player, || Event::Person(false));
            this.state.shared.questions.left(Sender::Player(player));
            Ok(())
        })?;
        load.on::<PlayerJoin>().handle(|this, _, event| {
            let player = event.player().to_u128();
            this.state.tell_of(player, || Event::Person(true));
            this.state.has_come(player);
            Ok(())
        })?;
        load.on::<PluginApiAdded>().handle(|this, ctx, api| {
            this.hear(ctx, api.name())?;
            this.state.interfaces_changed(api.name());
            Ok(())
        })?;
        load.on::<PluginApiRemoved>().handle(|this, _, api| {
            this.state.interfaces_changed(api.name());
            Ok(())
        })?;
        Ok(())
    }

    /// Listens to what a plugin says of its pages, once for each plugin. Those in the sandbox and in
    /// Java are not known yet while this one is loaded.
    fn hear(&self, ctx: &Ctx<'_>, interface: &str) -> Result<()> {
        let Some(plugin) = plugin_of(interface) else {
            return Ok(());
        };
        let mut heard = self.heard.lock().unwrap_or_else(PoisonError::into_inner);
        if heard.contains(plugin) {
            return Ok(());
        }
        let (id, name) = (plugin.to_owned(), format!("{plugin}:{}", panel::CHANGED));
        ctx.on_plugin_event::<Self, sdk::Concurrent, _>(&name, move |this, _, event| {
            this.state
                .tell(|| Event::Changed(id.clone(), event.data().clone()));
            Ok(())
        })?;
        heard.insert(plugin.to_owned());
        Ok(())
    }
}

impl ConcurrentPlugin for SoulPanelPlugin {
    fn load(load: &mut Load<Self, sdk::Concurrent>) -> Result<Self> {
        let folder = data_dir()?;
        let is_first = !State::has_settings(&folder);
        let (settings, problems) = State::settings(&folder);
        let own = Arc::new(std::sync::OnceLock::<Arc<State>>::new());
        let shared = Arc::clone(&own);
        let kit = Kit::new("soulpanel", commands::ALL, move |_| {
            // Set below, before any command can run.
            shared
                .get()
                .map_or_else(|| unreachable!("commands run after `load`"), Arc::clone)
        });
        kit.log(&problems);
        kit.load(load)?;
        let state = Arc::new(State::new(&folder, settings, Arc::clone(kit.texts())));
        let _ = own.set(Arc::clone(&state));
        state.use_look();
        kit.log(&state.read_roles());
        kit.log(&state.read_guests());
        Self::listen(load)?;
        Ok(Self {
            state,
            heard: Mutex::default(),
            is_first,
        })
    }

    fn enable(&self, ctx: &Ctx<'_>) -> Result<()> {
        for api in apis()? {
            self.hear(ctx, &api.name)?;
        }
        let settings = self.state.shared.settings.get();
        let address = &settings.site.address;
        if self.state.shared.disk.is_stopped() {
            warn!("the emergency stop is on, so nobody can open the panel: soulpanel start");
        } else if address.is_empty() {
            info!(
                "nobody can open the panel yet: name the address of its website in config.toml, site.address"
            );
        } else if settings.site.enabled {
            info!(
                "/soulpanel opens the panel at {address}. Only while somebody uses it, this server is connected to it"
            );
            if self.is_first {
                info!(
                    "for a website of your own set site.address in plugins/soulpanel/config.toml, then soulpanel reload. How to run one: {HOSTING}"
                );
            }
        }
        self.state.settle();
        self.state.restore();
        Ok(())
    }

    fn disable(&self, _: &Ctx<'_>) -> Result<()> {
        self.state.close();
        Ok(())
    }
}

sdk::export_plugin!(concurrent SoulPanelPlugin);
