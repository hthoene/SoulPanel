//! The plugin: connects sessions in the browser to a Soulshale server.
//!
//! So far it only loads. What browser and server say to each other is in `soulpanel-wire`.

#![forbid(unsafe_code)]

use soulkit_server::sdk::{self, prelude::*};

struct SoulPanel;

impl ConcurrentPlugin for SoulPanel {
    fn load(_: &mut Load<Self, sdk::Concurrent>) -> Result<Self> {
        Ok(Self)
    }
}

sdk::export_plugin!(concurrent SoulPanel);
