//! Puts the service under load and says how it copes. Nothing here is sealed; the service cannot tell.
//!
//! usage: load <host:port> <process id of the service> <rooms> <seconds> <slow browsers>
//!
//! In each room one browser asks (300 bytes) and is answered (4 KB) as often as a second allows five
//! times. Slow browsers have rooms of their own, whose game server sends as much as it can, and take
//! nothing; each comes from an address of its own, 127.1.0.0/16. The service has to run with higher limits for one address than usual.

use std::error::Error;
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use soulpanel_wire::Token;
use soulpanel_wire::relay::{About, FromBrowser, FromHost, ToHost};
use tokio::net::{TcpSocket, TcpStream};
use tokio::time::{interval, sleep, timeout};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::{WebSocketStream, client_async_with_config};

type Fallible<T> = Result<T, Box<dyn Error + Send + Sync>>;
type Socket = WebSocketStream<TcpStream>;

async fn connect(place: &str, from: [u8; 4], is_browser: bool, first: Vec<u8>) -> Fallible<Socket> {
    let mut request = format!("ws://{place}/ws").into_client_request()?;
    if is_browser {
        let origin = format!("http://{place}").parse()?;
        request.headers_mut().insert("origin", origin);
    }
    let config = WebSocketConfig::default().read_buffer_size(4096);
    let socket = TcpSocket::new_v4()?;
    socket.bind((from, 0).into())?;
    let stream = socket.connect(place.parse()?).await?;
    stream.set_nodelay(true)?;
    let (mut socket, _) = client_async_with_config(request, stream, Some(config)).await?;
    socket.send(Message::binary(first)).await?;
    Ok(socket)
}

async fn hear(socket: &mut Socket) -> Fallible<Vec<u8>> {
    loop {
        match socket.next().await.ok_or("the end")?? {
            Message::Binary(bytes) => return Ok(bytes.to_vec()),
            Message::Close(frame) => return Err(format!("closed: {frame:?}").into()),
            _ => {}
        }
    }
}

fn token(number: u32) -> Token {
    let mut token = [0; 32];
    token[..4].copy_from_slice(&number.to_be_bytes());
    // Another run must not meet the rooms of this one.
    token[4..8].copy_from_slice(&std::process::id().to_be_bytes());
    Token(token)
}

const HOME: [u8; 4] = [127, 0, 0, 1];

/// A room with one question after another. Gives how long each answer took.
async fn room(
    place: &str,
    number: u32,
    rest: Duration,
    until: Duration,
) -> Fallible<Vec<Duration>> {
    let open = FromHost::Open(token(number), About::default());
    let mut server = connect(place, HOME, false, open.write()).await?;
    hear(&mut server).await?;
    let join = FromBrowser::Join(token(number).room(), About::default());
    let mut browser = connect(place, HOME, true, join.write()).await?;
    hear(&mut browser).await?;
    hear(&mut server).await?;
    sleep(rest).await;
    let answering = async {
        let answer = vec![7; 4096];
        while let Ok(bytes) = hear(&mut server).await {
            if let Ok(Some(ToHost::Pass(at, _))) = ToHost::read(&bytes) {
                server
                    .send(Message::binary(FromHost::Pass(at, &answer).write()))
                    .await?;
            }
        }
        Fallible::Ok(())
    };
    let asking = async {
        let mut times = Vec::new();
        let mut pace = interval(Duration::from_millis(200));
        let start = Instant::now();
        while start.elapsed() < until {
            pace.tick().await;
            let asked = Instant::now();
            browser
                .send(Message::binary(FromBrowser::Pass(&[7; 300]).write()))
                .await?;
            hear(&mut browser).await?;
            times.push(asked.elapsed());
        }
        Fallible::Ok(times)
    };
    tokio::select! {
        done = asking => done,
        _ = answering => Err("the game server's connection has ended".into()),
    }
}

/// A browser that takes nothing. Gives how long it was put up with.
async fn slow(place: &str, number: u32) -> Fallible<Duration> {
    let [.., high, low] = number.to_be_bytes();
    let from = [127, 1, high, low];
    let open = FromHost::Open(token(number), About::default());
    let mut server = connect(place, from, false, open.write()).await?;
    hear(&mut server).await?;
    let join = FromBrowser::Join(token(number).room(), About::default());
    let mut browser = connect(place, from, true, join.write()).await?;
    hear(&mut browser).await?;
    hear(&mut server).await?;
    let start = Instant::now();
    let sealed = FromHost::Pass(1, &vec![7; 256 << 10]).write();
    loop {
        let sent = timeout(
            Duration::from_secs(1),
            server.send(Message::binary(sealed.clone())),
        );
        if let Ok(sent) = sent.await {
            sent?;
        }
        if let Ok(left) = timeout(Duration::from_millis(10), hear(&mut server)).await
            && ToHost::read(&left?) == Ok(Some(ToHost::Left(1)))
        {
            drop(browser);
            return Ok(start.elapsed());
        }
    }
}

/// Memory and its peak in KB, and processor time in seconds.
fn costs(process: &str) -> Fallible<(u64, u64, f64)> {
    let status = std::fs::read_to_string(format!("/proc/{process}/status"))?;
    let kb = |name: &str| {
        let line = status.lines().find(|line| line.starts_with(name));
        line.and_then(|line| line.split_whitespace().nth(1)?.parse().ok())
            .unwrap_or(0)
    };
    let nanos = std::fs::read_to_string(format!("/proc/{process}/schedstat"))?;
    let nanos: f64 = nanos.split(' ').next().unwrap_or_default().parse()?;
    Ok((kb("VmRSS"), kb("VmHWM"), nanos / 1e9))
}

#[tokio::main]
async fn main() -> Fallible<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [place, process, rooms, seconds, slow_ones] = &args[..] else {
        return Err(
            "usage: load <host:port> <process id> <rooms> <seconds> <slow browsers>".into(),
        );
    };
    let (rooms, slow_ones): (u32, u32) = (rooms.parse()?, slow_ones.parse()?);
    let until = Duration::from_secs(seconds.parse()?);
    let (before, ..) = costs(process)?;
    println!("before: {before} KB");
    let start = Instant::now();
    let gather = Duration::from_secs(4);
    let mut tasks = Vec::new();
    for number in 0..rooms {
        let place = place.clone();
        let rest = gather.saturating_sub(start.elapsed())
            + Duration::from_micros(200_000 / u64::from(rooms) * u64::from(number));
        tasks.push(tokio::spawn(async move {
            room(&place, number, rest, until).await
        }));
        if number % 50 == 49 {
            sleep(Duration::from_millis(20)).await;
        }
    }
    sleep(gather.saturating_sub(start.elapsed())).await;
    let (idle, _, spent) = costs(process)?;
    println!(
        "{rooms} rooms open, nothing sent: {idle} KB, {:.1} KB each",
        f64::from(u32::try_from(idle.saturating_sub(before))?) / f64::from(rooms.max(1))
    );
    let slows: Vec<_> = (0..slow_ones)
        .map(|number| {
            let place = place.clone();
            tokio::spawn(async move { slow(&place, 1_000_000 + number).await })
        })
        .collect();
    let mut times = Vec::new();
    let mut failed = 0;
    for task in tasks {
        match task.await? {
            Ok(room) => times.extend(room),
            Err(error) => {
                failed += 1;
                if failed == 1 {
                    println!("a room failed: {error}");
                }
            }
        }
    }
    let (now, peak, after) = costs(process)?;
    times.sort();
    let at = |part: usize| {
        times
            .get(times.len() * part / 1000)
            .copied()
            .unwrap_or_default()
    };
    println!(
        "{} questions answered, {failed} rooms failed; answer after {:?} (median), {:?} (99 of 100), {:?} (999 of 1000)",
        times.len(),
        at(500),
        at(990),
        at(999)
    );
    println!(
        "processor: {:.1} % of one; memory {now} KB, at most {peak} KB",
        (after - spent) / until.as_secs_f64() * 100.0
    );
    let (mut waits, mut refused) = (Vec::new(), 0);
    for slow in slows {
        match slow.await? {
            Ok(wait) => waits.push(wait),
            Err(_) => refused += 1,
        }
    }
    if let (Some(least), Some(most)) = (waits.iter().min(), waits.iter().max()) {
        println!(
            "{} slow browsers cut off after {least:?} to {most:?}; {refused} game servers sent away because the memory was used up",
            waits.len()
        );
    }
    sleep(Duration::from_secs(3)).await;
    println!("afterwards: {} KB", costs(process)?.0);
    Ok(())
}
