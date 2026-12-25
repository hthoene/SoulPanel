//! One connection of a browser or a game server, from its first message to its end.

use std::net::IpAddr;
use std::sync::Arc;
use std::time::Duration;

use hyper::body::Buf;
use soulpanel_wire::door::At;
use soulpanel_wire::limits::MAX_SEALED;
use soulpanel_wire::relay::{Close, FromBrowser, FromHost, HEAD, MAX_WORD, ToBrowser, ToHost};
use soulpanel_wire::{Refused, Room};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::time::{MissedTickBehavior, interval, sleep, timeout};

use crate::Service;
use crate::frames::{self, Broken, Patience, Reader, Whole};
use crate::line::{Item, Line, Next};
use crate::service::now;

/// A normal end, as the other side wants it.
const NORMAL: u16 = 1000;
/// For the last words, once it is clear that a connection ends.
const LAST_WORDS: Duration = Duration::from_secs(5);
/// For the other side to hang up after them. Hanging up first could take them back.
const GOODBYE: Duration = Duration::from_secs(2);

/// Who somebody is according to the way they came.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// A page, which browsers say in the header `Origin`.
    Browser,
    /// Anything else.
    Program,
}

/// A place in a room, given back at the end.
struct Seat<'a> {
    service: &'a Service,
    line: &'a Arc<Line>,
    room: Room,
    /// `None`: the game server.
    at: Option<At>,
}

impl Drop for Seat<'_> {
    fn drop(&mut self) {
        let mut rooms = self.service.rooms();
        match self.at {
            Some(at) => rooms.browser_left(&self.room, at, now()),
            None => rooms.host_left(&self.room, self.line, now()),
        }
    }
}

/// Serves a connection until it ends.
pub async fn serve(
    service: &Service,
    from: impl AsyncRead + Unpin,
    mut to: impl AsyncWrite + Unpin,
    address: IpAddr,
    kind: Kind,
) {
    let settings = &service.settings;
    let line = Arc::new(Line::new(address, bytes(settings.waiting_kb, 10)));
    let patience = Patience {
        silent: Duration::from_secs(settings.silent_seconds),
        slow: Duration::from_secs(settings.slow_seconds),
    };
    let budget = Arc::clone(&service.budget);
    let mut reader = Reader::new(from, Arc::clone(&line), budget, patience);

    let says_goodbye = {
        let writing = write(service, &line, &mut to, patience);
        tokio::pin!(writing);
        let listening = async {
            let code = listen(service, &line, &mut reader, kind).await;
            line.close(code);
            // Only the writer has something to do now.
            std::future::pending::<()>().await;
        };
        tokio::select! {
            done = &mut writing => done,
            () = listening => false,
            () = stopping(service, &line) => false,
            () = too_long(&line) => false,
        }
    };
    if says_goodbye && to.shutdown().await.is_ok() {
        let mut rest = [0; 1024];
        let mut from = reader.into_inner();
        // Until the other side hangs up; what it still says does not matter.
        let _ = timeout(GOODBYE, async {
            while from.read(&mut rest).await.is_ok_and(|length| length > 0) {}
        })
        .await;
    }
}

/// Says goodbye to somebody who has not taken a seat yet when the service stops. All others were told
/// already, with the same code.
async fn stopping(service: &Service, line: &Line) {
    service.stopped().await;
    line.close(Close::Restart as u16);
    std::future::pending::<()>().await;
}

/// Ends some time after the line was closed.
async fn too_long(line: &Line) {
    line.closed().await;
    sleep(LAST_WORDS).await;
}

/// Takes messages until there are no more. Gives the code to end with.
async fn listen(
    service: &Service,
    line: &Arc<Line>,
    reader: &mut Reader<impl AsyncRead + Unpin>,
    kind: Kind,
) -> u16 {
    let first = Duration::from_secs(service.settings.first_seconds);
    let entered = match timeout(first, reader.next(MAX_WORD)).await {
        Ok(Ok(whole)) => enter(service, line, &whole.bytes, kind),
        Ok(Err(Broken::Gone)) => return NORMAL,
        Err(_) | Ok(Err(Broken::Silent)) => Err((Close::Silent, true)),
        Ok(Err(Broken::TooMuch | Broken::Wrong | Broken::Full)) => Err((Close::Protocol, true)),
    };
    let seat = match entered {
        Ok(seat) => seat,
        Err((why, is_mistake)) => {
            if is_mistake {
                let what = "wrong first message";
                service.rooms().mistake(what, line.address, now());
            }
            return why as u16;
        }
    };
    loop {
        let whole = match reader.next(MAX_SEALED + HEAD).await {
            Ok(whole) => whole,
            Err(Broken::Gone) => return NORMAL,
            Err(Broken::Wrong) => return Close::Protocol as u16,
            Err(Broken::Silent) => return Close::Silent as u16,
            Err(Broken::Full) => {
                service
                    .rooms()
                    .tally
                    .count("memory for messages", line.address);
                return Close::TooMuch as u16;
            }
            Err(Broken::TooMuch) => {
                let what = "too large or too slow";
                service.rooms().mistake(what, line.address, now());
                return Close::TooMuch as u16;
            }
        };
        let done = match seat.at {
            Some(_) => from_browser(&seat, whole).await,
            None => from_host(&seat, whole).await,
        };
        if let Err(why) = done {
            return why as u16;
        }
    }
}

/// Reads the first message and takes a seat. An error says whether it is a mistake to be counted.
fn enter<'a>(
    service: &'a Service,
    line: &'a Arc<Line>,
    bytes: &[u8],
    kind: Kind,
) -> Result<Seat<'a>, (Close, bool)> {
    let wrong = (Close::Protocol, true);
    // Known, but not wanted any more, is something else than unknown.
    if let [1 | 2, version, ..] = bytes
        && service.rooms().orders.off.contains(version)
    {
        return Err((Close::VersionOff, false));
    }
    let refused = |why| (why, false);
    let (room, at) = match kind {
        Kind::Browser => match FromBrowser::read(bytes) {
            Ok(Some(FromBrowser::Join(room, _))) => {
                let at = service.rooms().join(room, line, now()).map_err(refused)?;
                (room, Some(at))
            }
            _ => return Err(wrong),
        },
        Kind::Program => match FromHost::read(bytes) {
            Ok(Some(FromHost::Open(token, about))) => {
                let room = token.room();
                let opened = service.rooms().open(room, &about, line, now());
                opened.map_err(refused)?;
                (room, None)
            }
            _ => return Err(wrong),
        },
    };
    Ok(Seat {
        service,
        line,
        room,
        at,
    })
}

fn wrong(_: Refused) -> Close {
    Close::Protocol
}

async fn from_browser(seat: &Seat<'_>, whole: Whole) -> Result<(), Close> {
    let Some(at) = seat.at else { return Ok(()) };
    match FromBrowser::read(&whole.bytes).map_err(wrong)? {
        None => {
            // To be passed over, but not for nothing.
            let length = whole.bytes.len();
            let passing = seat
                .service
                .rooms()
                .from_browser(&seat.room, length, now())?;
            sleep(passing.wait).await;
            Ok(())
        }
        Some(FromBrowser::Join(..)) => Err(Close::Protocol),
        Some(FromBrowser::Pass(sealed)) => {
            let head = ToHost::Pass(at, &[]).write();
            let skip = whole.bytes.len() - sealed.len();
            let length = whole.bytes.len();
            let passing = seat
                .service
                .rooms()
                .from_browser(&seat.room, length, now())?;
            deliver(
                seat.service,
                passing.to,
                Item::pass(head, whole.bytes, skip, whole.share),
            )
            .await;
            sleep(passing.wait).await;
            Ok(())
        }
    }
}

async fn from_host(seat: &Seat<'_>, whole: Whole) -> Result<(), Close> {
    let Seat {
        service,
        line,
        room,
        ..
    } = seat;
    let length = whole.bytes.len();
    let said = FromHost::read(&whole.bytes).map_err(wrong)?;
    // No browser has the number 0.
    let at = match &said {
        Some(FromHost::Pass(at, _)) => *at,
        _ => 0,
    };
    let passing = service.rooms().from_host(room, line, at, length, now())?;
    match said {
        None => {}
        Some(FromHost::Open(..)) => return Err(Close::Protocol),
        Some(FromHost::Dismiss(at)) => service.rooms().dismiss(room, line, at, now()),
        Some(FromHost::End) => service.rooms().end_by_host(room, line),
        Some(FromHost::Pass(_, sealed)) => {
            let skip = length - sealed.len();
            let head = ToBrowser::Pass(&[]).write();
            deliver(
                service,
                passing.to,
                Item::pass(head, whole.bytes, skip, whole.share),
            )
            .await;
        }
    }
    sleep(passing.wait).await;
    Ok(())
}

/// Hands a message to the other end. If that has no space for it for too long, it is cut off, and
/// not the one who sends.
async fn deliver(service: &Service, to: Option<Arc<Line>>, item: Item) {
    let Some(to) = to else { return };
    let slow = Duration::from_secs(service.settings.slow_seconds);
    if timeout(slow, to.send(item)).await.is_err() && !to.is_closing() {
        to.cut();
        let what = "slow reader";
        service.rooms().mistake(what, to.address, now());
    }
}

/// What became of something that was sent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Sent {
    Yes,
    Gone,
    Slow,
}

/// Sends what the line has. Gives whether the last words were said.
async fn write(
    service: &Service,
    line: &Line,
    to: &mut (impl AsyncWrite + Unpin),
    patience: Patience,
) -> bool {
    let mut pings = interval(patience.silent / 3);
    pings.set_missed_tick_behavior(MissedTickBehavior::Delay);
    // The first one comes at once, when there is nothing to ask yet.
    pings.tick().await;
    let slow = patience.slow;
    loop {
        let next = tokio::select! {
            next = line.next() => next,
            _ = pings.tick() => Some(Next::Ping),
        };
        let sent = match next {
            None => return false,
            Some(Next::Ping) => in_time(to, &frames::ping(), &[], slow).await,
            Some(Next::Pong(bytes)) => in_time(to, &frames::pong(&bytes), &[], slow).await,
            Some(Next::Close(code)) => {
                return in_time(to, &frames::close(code), &[], slow).await == Sent::Yes;
            }
            Some(Next::Send(item)) => {
                let (head, body) = item.parts();
                let head = frames::binary(head, body.len());
                let sent = in_time(to, &head, body, slow).await;
                line.sent(item);
                sent
            }
        };
        match sent {
            Sent::Yes => {}
            Sent::Gone => return false,
            Sent::Slow => {
                service.rooms().mistake("slow reader", line.address, now());
                return false;
            }
        }
    }
}

/// Sends both parts, if the other side takes them in time.
async fn in_time(
    to: &mut (impl AsyncWrite + Unpin),
    head: &[u8],
    body: &[u8],
    slow: Duration,
) -> Sent {
    let mut both = Buf::chain(head, body);
    let sending = async {
        to.write_all_buf(&mut both).await?;
        to.flush().await
    };
    match timeout(slow, sending).await {
        Ok(Ok(())) => Sent::Yes,
        Ok(Err(_)) => Sent::Gone,
        Err(_) => Sent::Slow,
    }
}

/// A setting in KB or MB, as bytes.
pub(crate) fn bytes(value: u64, shift: u32) -> usize {
    usize::try_from(value << shift).unwrap_or(usize::MAX)
}
