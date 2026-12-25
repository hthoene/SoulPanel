//! A shop whose settings, categories and items a panel can change. The same code runs in the sandbox
//! and as a native plugin. It sells nothing: it shows what a plugin with contents of its own needs for
//! pages.
#![forbid(unsafe_code)]

mod panel;
mod state;

use std::sync::Arc;

use soulkit::config::{Api, Current, Decimal, Switch};
use soulkit_server::api::Gate;
use soulkit_server::sdk::{
    self, Concurrent, ConcurrentPlugin, Error, Load, Result, data_dir, warn,
};

use state::State;

soulkit::settings! {
    /// Settings of the shop.
    struct Settings {
        /// Whether players can buy and sell.
        open: bool = true => Switch; mark(normal),
        /// Is taken off what players get for their items.
        tax: f64 = 0.0 => Decimal(0.0, 100.0); title "Tax on sales" unit "%" mark(normal),
        api: Api,
    }
}

struct Shop {
    state: Arc<State>,
}

impl ConcurrentPlugin for Shop {
    fn load(load: &mut Load<Self, Concurrent>) -> Result<Self> {
        let folder = data_dir()?;
        let (settings, problems) = Current::<Settings>::open(folder.join("config.toml"));
        for problem in problems {
            warn!("{}: {}: {:?}", problem.file, problem.key, problem.what);
        }
        let settings = Arc::new(settings);
        let state = Arc::new(
            State::open(folder.join("shop.json"))
                .map_err(|error| Error::msg(format!("shop.json cannot be read: {error}")))?,
        );
        let pages = panel::pages(&settings, &state);
        pages.offer(
            load,
            &Gate::new(move || settings.get(), |settings| &settings.api),
        )?;
        Ok(Self { state })
    }

    fn disable(&self, _: &sdk::Ctx<'_>) -> Result<()> {
        self.state.saving.finish();
        Ok(())
    }
}

sdk::export_plugin!(concurrent Shop);
