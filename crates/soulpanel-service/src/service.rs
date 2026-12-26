//! What all connections share, and the loop that takes them in.

use std::convert::Infallible;
use std::future::Future;
use std::io;
use std::net::IpAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use hyper::Request;
use hyper::body::Incoming;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::upgrade::OnUpgrade;
use hyper_util::rt::{TokioIo, TokioTimer};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::{TcpListener, TcpSocket};
use tokio::sync::{Notify, watch};
use tokio::time::{MissedTickBehavior, interval, sleep, timeout};

use crate::budget::Budget;
use crate::connection::{self, Kind, bytes};
use crate::guard::Guard;
use crate::orders::Orders;
use crate::rooms::Rooms;
use crate::site::Site;
use crate::{Settings, http, log};

/// For the head of a request.
const HEAD_IN: Duration = Duration::from_secs(10);
/// A connection for files ends after this time, and is cut after as long again. So nobody holds one
/// for ever by reading slowly.
const FILES: Duration = Duration::from_secs(60);
/// For everybody to be told that the service stops.
const STOP: Duration = Duration::from_secs(6);
/// What the system may keep for a connection in each direction; it takes twice as much.
const SYSTEM_BUFFER: u32 = 64 * 1024;

/// The time, in tests the one that is made up.
pub(crate) fn now() -> Instant {
    tokio::time::Instant::now().into_std()
}

/// Everything the service knows.
#[derive(Debug)]
pub struct Service {
    /// How it was set up.
    pub settings: Arc<Settings>,
    /// The website.
    pub site: Site,
    /// Who gets in, if not everybody.
    pub guard: Guard,
    /// The memory for messages.
    pub budget: Arc<Budget>,
    rooms: Mutex<Rooms>,
    connections: AtomicU64,
    left: Notify,
    stopping: watch::Sender<bool>,
}

/// A counted connection. It counts until this is dropped.
#[derive(Debug)]
pub struct Presence {
    service: Arc<Service>,
    /// Counts for this address.
    address: Option<IpAddr>,
    /// Counts as one of all connections; behind a proxy that was done before.
    before: Option<Arc<Presence>>,
}

/// Who uses one connection. Behind a proxy that says each request anew: the connection counts for the
/// last one, until it ends or somebody else uses it.
#[derive(Debug)]
pub struct Visitors {
    connection: Arc<Presence>,
    last: Mutex<Option<Arc<Presence>>>,
}

impl Visitors {
    /// Counts the connection for this address. `None`: that has too many.
    pub(crate) fn present(&self, address: IpAddr) -> Option<Arc<Presence>> {
        if self.connection.address.is_some() {
            return Some(Arc::clone(&self.connection));
        }
        let mut last = self.last.lock().unwrap_or_else(PoisonError::into_inner);
        let is_it = |last: &&Arc<Presence>| last.address == Some(address);
        if let Some(same) = last.as_ref().filter(is_it) {
            return Some(Arc::clone(same));
        }
        // The one before has got its answer.
        *last = None;
        let service = &self.connection.service;
        if !service.rooms().addresses.connect(address, now()) {
            return None;
        }
        *last = Some(Arc::new(Presence {
            service: Arc::clone(service),
            address: Some(address),
            before: Some(Arc::clone(&self.connection)),
        }));
        last.clone()
    }
}

impl Drop for Presence {
    fn drop(&mut self) {
        if let Some(address) = self.address {
            self.service.rooms().addresses.disconnect(address);
        }
        if self.before.is_none() {
            self.service.connections.fetch_sub(1, Ordering::Relaxed);
            self.service.left.notify_waiters();
        }
    }
}

impl Service {
    /// A service without anybody in it.
    pub fn new(settings: Settings, site: Site, orders: Orders) -> Arc<Self> {
        let settings = Arc::new(settings);
        Arc::new(Self {
            guard: Guard::new(settings.password.as_ref(), &settings.tokens),
            budget: Budget::new(bytes(settings.waiting_mb, 20)),
            rooms: Mutex::new(Rooms::new(Arc::clone(&settings), orders, now())),
            connections: AtomicU64::new(0),
            left: Notify::new(),
            stopping: watch::Sender::new(false),
            settings,
            site,
        })
    }

    /// The rooms. Never to be held while waiting for something.
    pub fn rooms(&self) -> MutexGuard<'_, Rooms> {
        self.rooms.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Waits until the service stops.
    pub(crate) async fn stopped(&self) {
        // The sender is ours, so it is never gone before.
        let _ = self
            .stopping
            .subscribe()
            .wait_for(|stopping| *stopping)
            .await;
    }

    /// How many connections there are.
    pub fn connections(&self) -> u64 {
        self.connections.load(Ordering::Relaxed)
    }

    pub(crate) fn tally(&self, what: &'static str, address: IpAddr) {
        self.rooms().tally.count(what, address);
    }

    pub(crate) fn is_shut_out(&self, address: IpAddr) -> bool {
        self.rooms().addresses.is_shut_out(address, now())
    }

    /// Whether the address may try a password or a token, after all the wrong ones it had.
    pub(crate) fn may_guess(&self, address: IpAddr) -> bool {
        self.rooms().addresses.may_guess(address, now())
    }

    /// Counts a wrong password or token.
    pub(crate) fn wrong_guess(&self, what: &'static str, address: IpAddr) {
        let mut rooms = self.rooms();
        rooms.addresses.guessed(address, now());
        rooms.tally.count(what, address);
    }

    /// Counts a new connection. `None`: there are too many, or nobody wants it.
    fn arrive(self: &Arc<Self>, peer: IpAddr) -> Option<Arc<Presence>> {
        if self.connections() >= self.settings.connections {
            self.tally("connections", peer);
            return None;
        }
        let trusted = &self.settings.trusted_proxies;
        let is_proxy = trusted.iter().any(|network| network.contains(peer));
        let mut rooms = self.rooms();
        if !is_proxy && rooms.orders.blocks(peer) {
            return None;
        }
        if !is_proxy && !rooms.addresses.connect(peer, now()) {
            rooms.tally.count("connections of an address", peer);
            return None;
        }
        drop(rooms);
        self.connections.fetch_add(1, Ordering::Relaxed);
        Some(Arc::new(Presence {
            service: Arc::clone(self),
            address: (!is_proxy).then_some(peer),
            before: None,
        }))
    }

    /// Goes on with a connection that becomes a WebSocket.
    pub(crate) fn go_on(
        self: &Arc<Self>,
        upgrade: OnUpgrade,
        address: IpAddr,
        kind: Kind,
        presence: Arc<Presence>,
    ) {
        let service = Arc::clone(self);
        tokio::spawn(async move {
            // It fails if the other side has gone meanwhile.
            if let Ok(upgraded) = upgrade.await {
                let (from, to) = tokio::io::split(TokioIo::new(upgraded));
                connection::serve(&service, from, to, address, kind).await;
            }
            drop(presence);
        });
    }

    /// Serves one connection from this address until it ends or becomes a WebSocket.
    pub async fn serve<S>(self: Arc<Self>, stream: S, peer: IpAddr)
    where
        S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    {
        let peer = peer.to_canonical();
        let Some(connection) = self.arrive(peer) else {
            return;
        };
        let visitors = Visitors {
            connection,
            last: Mutex::default(),
        };
        let answering = service_fn(|mut request: Request<Incoming>| {
            let answer = http::handle(&self, &mut request, peer, &visitors);
            async { Ok::<_, Infallible>(answer) }
        });
        let connection = http1::Builder::new()
            .timer(TokioTimer::new())
            .header_read_timeout(HEAD_IN)
            .max_buf_size(16 * 1024)
            .serve_connection(TokioIo::new(stream), answering)
            .with_upgrades();
        tokio::pin!(connection);
        tokio::select! {
            // What goes wrong here is the other side's affair.
            _ = &mut connection => return,
            () = sleep(FILES) => {}
            () = self.stopped() => {}
        }
        connection.as_mut().graceful_shutdown();
        let _ = timeout(FILES, connection).await;
    }

    /// Does what is due about every second, and says once a minute which limits were reached.
    async fn tidy(&self) {
        let mut seconds = interval(Duration::from_secs(1));
        seconds.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let mut second = 0_u64;
        loop {
            seconds.tick().await;
            second += 1;
            let mut rooms = self.rooms();
            rooms.sweep(now());
            if second.is_multiple_of(60) {
                rooms.addresses.sweep(now());
                let limits = rooms.tally.take();
                drop(rooms);
                if let Some(limits) = limits {
                    log::line(&limits);
                }
            }
        }
    }

    /// Takes in connections until `stop` ends. Then tells everybody and waits for them a moment.
    pub async fn run(self: &Arc<Self>, listener: TcpListener, stop: impl Future<Output = ()>) {
        let taking = async {
            loop {
                match listener.accept().await {
                    Ok((stream, peer)) => {
                        // Small messages must not wait for larger ones. It works without, too.
                        let _ = stream.set_nodelay(true);
                        tokio::spawn(Arc::clone(self).serve(stream, peer.ip()));
                    }
                    Err(error) => {
                        // Mostly too many open files. Trying again at once would only cost.
                        log::line(&format!("no connection could be taken in: {error}"));
                        sleep(Duration::from_secs(1)).await;
                    }
                }
            }
        };
        tokio::select! {
            () = taking => {}
            () = self.tidy() => {}
            () = stop => {}
        }
        drop(listener);
        self.stopping.send_replace(true);
        self.rooms().stop();
        let _ = timeout(STOP, async {
            loop {
                let left = self.left.notified();
                if self.connections() == 0 {
                    break;
                }
                left.await;
            }
        })
        .await;
    }
}

/// Listens where the settings say.
pub fn listen(settings: &Settings) -> io::Result<TcpListener> {
    let socket = if settings.listen.is_ipv4() {
        TcpSocket::new_v4()?
    } else {
        TcpSocket::new_v6()?
    };
    // A restart need not wait until old connections are forgotten.
    socket.set_reuseaddr(true)?;
    // Taken over by every connection. Else one that is read slowly may hold megabytes in the system.
    socket.set_send_buffer_size(SYSTEM_BUFFER)?;
    socket.set_recv_buffer_size(SYSTEM_BUFFER)?;
    socket.bind(settings.listen)?;
    socket.listen(1024)
}
