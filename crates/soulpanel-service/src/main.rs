//! Starts the service: settings from the environment, orders from a file, signals from the system.
//!
//! TERM and INT stop it, HUP reads the orders again, USR1 lists the rooms in the log.

#![forbid(unsafe_code)]

use std::process::ExitCode;
use std::sync::Arc;

use rustix::process::{Resource, Rlimit, getrlimit, setrlimit};
use soulpanel_service::orders::Orders;
use soulpanel_service::site::Site;
use soulpanel_service::{Service, Settings, listen, log};
use tokio::signal::unix::{SignalKind, signal};

/// Files the program needs beside the connections.
const FILES: u64 = 64;

/// Many systems allow 1,024 open files at first and many more on demand.
fn allow_files(connections: u64) {
    let needed = connections + FILES;
    let limit = getrlimit(Resource::Nofile);
    if limit.current.is_none_or(|now| now >= needed) {
        return;
    }
    let raised = Rlimit {
        current: Some(limit.maximum.map_or(needed, |most| most.min(needed))),
        maximum: limit.maximum,
    };
    let is_enough = raised.current == Some(needed);
    if setrlimit(Resource::Nofile, raised).is_err() || !is_enough {
        log::line(&format!(
            "warning: the system allows fewer open files than the {needed} that \
             {connections} connections need; raise its limit (nofile)"
        ));
    }
}

fn read_orders(settings: &Settings) -> Result<Orders, String> {
    let Some(path) = &settings.orders else {
        return Ok(Orders::default());
    };
    Orders::load(path).map_err(|error| format!("orders in {}: {error}", path.display()))
}

async fn obey(service: Arc<Service>) -> std::io::Result<()> {
    let mut hangup = signal(SignalKind::hangup())?;
    let mut list = signal(SignalKind::user_defined1())?;
    loop {
        tokio::select! {
            _ = hangup.recv() => match read_orders(&service.settings) {
                Ok(orders) => {
                    log::line(&format!("orders read again: {} in force", orders.len()));
                    service.rooms().obey(orders);
                }
                Err(error) => log::line(&format!("{error}; the ones before stay in force")),
            },
            _ = list.recv() => {
                let rooms = service.rooms().list(tokio::time::Instant::now().into_std());
                log::line(&format!(
                    "{} rooms, {} connections, {} KB waiting",
                    rooms.len(),
                    service.connections(),
                    service.budget.in_use() >> 10
                ));
                for room in rooms {
                    log::line(&room);
                }
            }
        }
    }
}

async fn run(settings: Settings) -> Result<(), String> {
    allow_files(settings.connections);
    let mut site = match &settings.site {
        Some(folder) => Site::folder(folder)
            .map_err(|error| format!("the website in {}: {error}", folder.display()))?,
        None => Site::own().map_err(|error| error.to_string())?,
    };
    site.introduce(&settings.operator)
        .map_err(|error| error.to_string())?;
    if site.versions().is_empty() {
        log::line("warning: there is no website, only the way for messages");
    }
    let orders = read_orders(&settings)?;
    let mut terminate = signal(SignalKind::terminate()).map_err(|e| e.to_string())?;
    let mut interrupt = signal(SignalKind::interrupt()).map_err(|e| e.to_string())?;
    let listener = listen(&settings)
        .map_err(|error| format!("cannot listen at {}: {error}", settings.listen))?;
    let name = env!("CARGO_PKG_VERSION");
    let at = listener.local_addr().map_err(|error| error.to_string())?;
    log::line(&format!("SoulPanel service {name} listens at {at}"));

    let service = Service::new(settings, site, orders);
    tokio::spawn({
        let service = Arc::clone(&service);
        async move {
            if let Err(error) = obey(service).await {
                log::line(&format!("signals do not work: {error}"));
            }
        }
    });
    let stop = async {
        tokio::select! {
            _ = terminate.recv() => {}
            _ = interrupt.recv() => {}
        }
        log::line("stopping");
    };
    service.run(listener, stop).await;
    log::line("stopped");
    Ok(())
}

fn main() -> ExitCode {
    match std::env::args().nth(1).as_deref() {
        None => {}
        Some("--version") => {
            println!("{}", env!("CARGO_PKG_VERSION"));
            return ExitCode::SUCCESS;
        }
        Some(_) => {
            println!(
                "Settings are environment variables:\n\n{}",
                Settings::table()
            );
            return ExitCode::SUCCESS;
        }
    }
    let variables = std::env::vars_os()
        .filter_map(|(name, value)| Some((name.into_string().ok()?, value.into_string().ok()?)));
    let result = Settings::read(variables)
        .map_err(|wrong| wrong.to_string())
        .and_then(|(settings, unknown)| {
            for name in unknown {
                log::line(&format!("warning: there is no setting {name}"));
            }
            // One thread passes on far more than the limits allow, and needs the least memory.
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(|error| error.to_string())?;
            runtime.block_on(run(settings))
        });
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            log::line(&format!("error: {error}"));
            ExitCode::FAILURE
        }
    }
}
