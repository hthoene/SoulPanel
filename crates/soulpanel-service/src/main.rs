//! Starts the service: settings from the environment, orders from a file, signals from the system.
//!
//! TERM and INT stop it, HUP reads the orders again, USR1 lists the rooms in the log.

#![forbid(unsafe_code)]

use std::io::{Read as _, Write as _};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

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

/// For each step of the question whether it works.
const HEALTHY: Duration = Duration::from_secs(3);

/// Asks the service on this machine, as `/healthz` does. For a container, which has no other program
/// that could ask.
fn is_healthy(settings: &Settings) -> Result<(), String> {
    let ip = match settings.listen.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => Ipv4Addr::LOCALHOST.into(),
        IpAddr::V6(ip) if ip.is_unspecified() => Ipv6Addr::LOCALHOST.into(),
        ip => ip,
    };
    let at = SocketAddr::new(ip, settings.listen.port());
    let ask = || {
        let mut stream = TcpStream::connect_timeout(&at, HEALTHY)?;
        stream.set_read_timeout(Some(HEALTHY))?;
        stream
            .write_all(b"GET /healthz HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n")?;
        let mut answer = [0; 12];
        stream.read_exact(&mut answer)?;
        Ok::<_, std::io::Error>(answer)
    };
    match ask() {
        Ok(answer) if &answer == b"HTTP/1.1 200" => Ok(()),
        Ok(answer) => Err(String::from_utf8_lossy(&answer).into_owned()),
        Err(error) => Err(format!("{at}: {error}")),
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
    if settings.operator.is_empty() {
        log::line("warning: SOULPANEL_OPERATOR is empty, so the page about privacy names nobody");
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
        Some("--healthy") => {
            // Of its settings only this one matters here.
            let listen = std::env::vars_os()
                .filter_map(|(name, value)| {
                    Some((name.into_string().ok()?, value.into_string().ok()?))
                })
                .filter(|(name, _)| name == "SOULPANEL_LISTEN");
            let asked = Settings::read(listen).map_err(|wrong| wrong.to_string());
            return match asked.and_then(|(settings, _)| is_healthy(&settings)) {
                Ok(()) => ExitCode::SUCCESS,
                Err(error) => {
                    println!("{error}");
                    ExitCode::FAILURE
                }
            };
        }
        Some(_) => {
            println!(
                "--healthy asks the service that runs here whether it works, --version names the \
                 version.\n\nSettings are environment variables:\n\n{}",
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
