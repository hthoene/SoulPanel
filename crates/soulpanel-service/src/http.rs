//! Everything before the WebSocket: which file, which address, and who may connect.

use std::net::IpAddr;
use std::sync::Arc;
use std::time::SystemTime;

use http_body_util::Full;
use hyper::body::Bytes;
use hyper::header::{self, HeaderMap, HeaderName, HeaderValue};
use hyper::{Method, Request, Response, StatusCode};
use ring::digest;

use crate::Service;
use crate::connection::Kind;
use crate::guard::Shown;
use crate::service::{Presence, Visitors};
use crate::settings::Settings;
use crate::site::File;

/// Nothing from elsewhere, nothing written into the page, and in no frame.
pub const POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; \
    font-src 'self'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; \
    base-uri 'none'; form-action 'none'";

/// Where the page sends the password to.
const PASSWORD: &str = "/password";

type Answer = Response<Full<Bytes>>;

/// The visitor's address: that of the connection, or behind a trusted proxy the one it names.
pub fn visitor(headers: &HeaderMap, peer: IpAddr, settings: &Settings) -> IpAddr {
    let trusted = &settings.trusted_proxies;
    if !trusted.iter().any(|network| network.contains(peer)) {
        return peer;
    }
    // What a visitor has written before it may be anything, and does not make the rest unreadable.
    let named = headers.get_all("x-forwarded-for").iter();
    let named: Vec<_> = named
        .map(|value| String::from_utf8_lossy(value.as_bytes()))
        .collect();
    crate::addresses::forwarded(named.iter().map(|named| &**named), trusted).unwrap_or(peer)
}

/// Whether a page of this origin may connect: the service's own one, and those of the settings.
fn is_welcome(origin: &str, headers: &HeaderMap, settings: &Settings) -> bool {
    let host = headers
        .get(header::HOST)
        .and_then(|host| host.to_str().ok());
    let own = origin
        .strip_prefix("https://")
        .or_else(|| origin.strip_prefix("http://"))
        .zip(host)
        .is_some_and(|(origin, host)| origin.eq_ignore_ascii_case(host));
    own || settings
        .origins
        .iter()
        .any(|other| other.eq_ignore_ascii_case(origin))
}

fn has_word(headers: &HeaderMap, name: HeaderName, word: &str) -> bool {
    headers
        .get_all(name)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|one| one.trim().eq_ignore_ascii_case(word))
}

/// What the client's key has to be answered with (RFC 6455, 4.2.2).
fn accept(key: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut context = digest::Context::new(&digest::SHA1_FOR_LEGACY_USE_ONLY);
    context.update(key);
    context.update(b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
    let digest = context.finish();
    let mut text = String::with_capacity(28);
    for three in digest.as_ref().chunks(3) {
        let bits = three
            .iter()
            .chain([&0; 2])
            .take(3)
            .fold(0, |all, &byte| all << 8 | usize::from(byte));
        for place in 0..4 {
            if place <= three.len() {
                text.push(char::from(LETTERS[bits >> (18 - 6 * place) & 63]));
            } else {
                text.push('=');
            }
        }
    }
    text
}

fn answer(status: StatusCode, kind: &'static str, body: impl Into<Bytes>) -> Answer {
    let mut answer = Response::new(Full::new(body.into()));
    *answer.status_mut() = status;
    let headers = answer.headers_mut();
    for (name, value) in [
        (header::CONTENT_TYPE, kind),
        (header::CONTENT_SECURITY_POLICY, POLICY),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::X_FRAME_OPTIONS, "DENY"),
        (header::CACHE_CONTROL, "no-store, no-transform"),
        (
            HeaderName::from_static("cross-origin-opener-policy"),
            "same-origin",
        ),
        (
            HeaderName::from_static("cross-origin-resource-policy"),
            "same-origin",
        ),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    answer
}

fn text(status: StatusCode, body: &'static str) -> Answer {
    answer(status, "text/plain; charset=utf-8", body)
}

fn redirect(to: &str) -> Answer {
    let mut answer = text(StatusCode::FOUND, "");
    if let Ok(to) = HeaderValue::from_str(to) {
        answer.headers_mut().insert(header::LOCATION, to);
    }
    answer
}

/// Said instead of the page of a main version that is switched off.
const OFF: &str = "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><title>SoulPanel</title>\
    <h1>This version of SoulPanel is switched off</h1>\
    <p>The link comes from an older version of the plugin SoulPanel, which this website does not \
    serve any more. Update the plugin on the game server, then make a new link.</p></html>";

fn deliver(file: &File, headers: &HeaderMap, is_for_all: bool) -> Answer {
    let tag = format!("\"{}\"", file.tag);
    let known = has_word(headers, header::IF_NONE_MATCH, &tag)
        // A proxy that packs by itself calls it weak.
        || has_word(headers, header::IF_NONE_MATCH, &format!("W/{tag}"));
    let takes_packed = headers
        .get_all(header::ACCEPT_ENCODING)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|one| one.trim() == "gzip" || one.trim().starts_with("gzip;") && !one.contains("q=0"));
    let packed = file.packed.as_ref().filter(|_| takes_packed);
    let mut answer = if known {
        answer(StatusCode::NOT_MODIFIED, file.kind, Bytes::new())
    } else {
        let body = packed.unwrap_or(&file.plain).clone();
        answer(StatusCode::OK, file.kind, body)
    };
    let headers = answer.headers_mut();
    if packed.is_some() && !known {
        headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
    }
    if file.packed.is_some() {
        headers.insert(header::VARY, HeaderValue::from_static("accept-encoding"));
    }
    // Nobody between us and the browser may change a file, such as by putting scripts into a page. What
    // needs the password is not kept there either.
    let keep = match (file.is_lasting, is_for_all) {
        (true, true) => "public, max-age=31536000, immutable, no-transform",
        (true, false) => "private, max-age=31536000, immutable, no-transform",
        (false, true) => "no-cache, no-transform",
        (false, false) => "private, no-cache, no-transform",
    };
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(keep));
    if let Ok(tag) = HeaderValue::from_str(&tag) {
        headers.insert(header::ETAG, tag);
    }
    answer
}

/// Answers a request. One for the WebSocket goes on in a task of its own.
pub fn handle<B>(
    service: &Arc<Service>,
    request: &mut Request<B>,
    peer: IpAddr,
    visitors: &Visitors,
) -> Answer {
    let address = visitor(request.headers(), peer, &service.settings);
    if service.rooms().orders.blocks(address) {
        return text(StatusCode::FORBIDDEN, "This address is blocked.\n");
    }
    let Some(presence) = visitors.present(address) else {
        service.tally("connections of an address", address);
        return text(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many connections from this address.\n",
        );
    };
    if request.uri().path() == PASSWORD && service.guard.has_password() {
        return password(service, request, address);
    }
    if !matches!(*request.method(), Method::GET | Method::HEAD) {
        let mut answer = text(StatusCode::METHOD_NOT_ALLOWED, "Only GET.\n");
        let allow = HeaderValue::from_static("GET, HEAD");
        answer.headers_mut().insert(header::ALLOW, allow);
        return answer;
    }
    match request.uri().path() {
        "/ws" => web_socket(service, request, address, presence),
        "/healthz" => text(StatusCode::OK, "ok\n"),
        "/version.json" => {
            let off = service.rooms().orders.off.clone();
            let versions = service.site.versions();
            let list = |all: Vec<String>| all.join(",");
            let body = format!(
                "{{\"service\":\"{}\",\"site\":[{}],\"off\":[{}]}}\n",
                env!("CARGO_PKG_VERSION"),
                list(versions.difference(&off).map(u8::to_string).collect()),
                list(off.iter().map(u8::to_string).collect()),
            );
            answer(StatusCode::OK, "application/json", body)
        }
        path => file(service, path, request.headers()),
    }
}

fn file(service: &Service, path: &str, headers: &HeaderMap) -> Answer {
    let path = path.strip_prefix('/').unwrap_or_default();
    if path.is_empty() {
        let off = &service.rooms().orders.off;
        let newest = service.site.versions().difference(off).max();
        return newest.map_or_else(
            || text(StatusCode::NOT_FOUND, "There is no website here.\n"),
            |version| redirect(&format!("/{version}/")),
        );
    }
    let version = path.split('/').next().and_then(|part| part.parse().ok());
    if version.is_some_and(|version: u8| service.rooms().orders.off.contains(&version)) {
        return answer(StatusCode::GONE, "text/html; charset=utf-8", OFF);
    }
    if let Some(file) = service.site.get(path) {
        if service.guard.knows(headers, seconds()) || service.site.is_open(path) {
            deliver(file, headers, !service.guard.has_password())
        } else {
            closed(service, path, file)
        }
    } else if service.site.get(&format!("{path}/")).is_some() {
        // The part behind the # stays: browsers hand it on.
        redirect(&format!("/{path}/"))
    } else {
        text(StatusCode::NOT_FOUND, "There is nothing here.\n")
    }
}

/// Seconds since 1970, for what counts longer than the program runs.
fn seconds() -> u64 {
    let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH);
    // Before 1970 nothing is too old.
    now.map_or(0, |now| now.as_secs())
}

/// Said to whoever has not shown what they need. `way` is how to show it.
fn unknown(mut answer: Answer, way: &'static str) -> Answer {
    *answer.status_mut() = StatusCode::UNAUTHORIZED;
    let headers = answer.headers_mut();
    headers.insert(header::WWW_AUTHENTICATE, HeaderValue::from_static(way));
    answer
}

/// Instead of a file that needs the password: for a page the one that asks for it, at the same
/// address, so that the part of the link behind the # stays.
fn closed(service: &Service, path: &str, file: &File) -> Answer {
    let version = path.split('/').next().unwrap_or_default();
    let page = service.site.password_page(version);
    // Of a page we know that somebody looks at it.
    let is_page = !file.is_lasting;
    let answer = match page.filter(|_| is_page) {
        Some(page) => answer(StatusCode::UNAUTHORIZED, page.kind, page.plain.clone()),
        None => text(StatusCode::UNAUTHORIZED, "This needs the password.\n"),
    };
    unknown(answer, "SoulPanel")
}

fn too_many_guesses(service: &Service, address: IpAddr) -> Answer {
    service.tally("too many wrong passwords", address);
    text(
        StatusCode::TOO_MANY_REQUESTS,
        "Too many wrong passwords or tokens. Try again later.\n",
    )
}

/// Takes the password: asked with GET whether it is needed still, with POST whether it is right.
fn password<B>(service: &Service, request: &Request<B>, address: IpAddr) -> Answer {
    let headers = request.headers();
    let now = seconds();
    let is_typed = *request.method() == Method::POST;
    if !is_typed && service.guard.knows(headers, now) {
        return text(StatusCode::NO_CONTENT, "");
    }
    if !is_typed {
        return unknown(text(StatusCode::UNAUTHORIZED, ""), "SoulPanel");
    }
    if !service.may_guess(address) {
        return too_many_guesses(service, address);
    }
    if service.guard.typed(headers) != Shown::Right {
        service.wrong_guess("wrong password", address);
        return text(StatusCode::FORBIDDEN, "This is not the password.\n");
    }
    let mut answer = text(StatusCode::NO_CONTENT, "");
    let cookie = service.guard.cookie(now);
    if let Some(Ok(cookie)) = cookie.map(|cookie| HeaderValue::from_str(&cookie)) {
        answer.headers_mut().insert(header::SET_COOKIE, cookie);
    }
    answer
}

/// Why somebody may not connect while the service is not open to everybody.
fn refused(service: &Service, headers: &HeaderMap, address: IpAddr, kind: Kind) -> Option<Answer> {
    if kind == Kind::Browser {
        let needed = "This needs the password.\n";
        let is_known = service.guard.knows(headers, seconds());
        return (!is_known).then(|| unknown(text(StatusCode::UNAUTHORIZED, needed), "SoulPanel"));
    }
    let shown = service.guard.token(headers);
    // A right one is refused as well after too many wrong ones, or they could go on guessing.
    if shown != Shown::Nothing && !service.may_guess(address) {
        return Some(too_many_guesses(service, address));
    }
    match shown {
        Shown::Right => return None,
        Shown::Nothing => service.tally("no token", address),
        Shown::Wrong => service.wrong_guess("wrong token", address),
    }
    let needed = "Only for game servers with a token.\n";
    Some(unknown(text(StatusCode::UNAUTHORIZED, needed), "Bearer"))
}

fn web_socket<B>(
    service: &Arc<Service>,
    request: &mut Request<B>,
    address: IpAddr,
    presence: Arc<Presence>,
) -> Answer {
    let headers = request.headers();
    let key = headers.get(header::SEC_WEBSOCKET_KEY);
    let version = headers.get(header::SEC_WEBSOCKET_VERSION);
    let (Some(key), Some(b"13"), true, true) = (
        key.filter(|key| key.len() == 24),
        version.map(HeaderValue::as_bytes),
        has_word(headers, header::CONNECTION, "upgrade"),
        has_word(headers, header::UPGRADE, "websocket"),
    ) else {
        let mut answer = text(StatusCode::UPGRADE_REQUIRED, "Only for WebSockets.\n");
        let upgrade = HeaderValue::from_static("websocket");
        answer.headers_mut().insert(header::UPGRADE, upgrade);
        return answer;
    };
    let kind = match headers.get(header::ORIGIN) {
        None => Kind::Program,
        Some(origin) => {
            let origin = origin.to_str().unwrap_or_default();
            if !is_welcome(origin, headers, &service.settings) {
                service.tally("foreign page", address);
                return text(StatusCode::FORBIDDEN, "Not from this page.\n");
            }
            Kind::Browser
        }
    };
    let accept = accept(key.as_bytes());
    if service.is_shut_out(address) {
        service.tally("too many mistakes", address);
        return text(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many mistakes. Try again later.\n",
        );
    }
    if let Some(refused) = refused(service, headers, address, kind) {
        return refused;
    }
    let upgrade = hyper::upgrade::on(request);
    service.go_on(upgrade, address, kind, presence);

    let mut answer = text(StatusCode::SWITCHING_PROTOCOLS, "");
    let headers = answer.headers_mut();
    headers.remove(header::CONTENT_TYPE);
    headers.insert(header::CONNECTION, HeaderValue::from_static("Upgrade"));
    headers.insert(header::UPGRADE, HeaderValue::from_static("websocket"));
    if let Ok(accept) = HeaderValue::from_str(&accept) {
        headers.insert(header::SEC_WEBSOCKET_ACCEPT, accept);
    }
    answer
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_key_is_answered_as_the_standard_has_it() {
        assert_eq!(
            accept(b"dGhlIHNhbXBsZSBub25jZQ=="),
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
        );
    }

    #[test]
    fn the_header_of_a_proxy_counts_only_from_a_trusted_one() {
        let ip = |text: &str| text.parse::<IpAddr>().unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-forwarded-for",
            HeaderValue::from_static("6.6.6.6, 192.0.2.1"),
        );
        let mut settings = Settings::default();
        assert_eq!(visitor(&headers, ip("10.0.0.2"), &settings), ip("10.0.0.2"));
        settings.trusted_proxies = vec!["10.0.0.0/8".parse().unwrap()];
        assert_eq!(
            visitor(&headers, ip("10.0.0.2"), &settings),
            ip("192.0.2.1")
        );
        assert_eq!(
            visitor(&headers, ip("192.0.2.9"), &settings),
            ip("192.0.2.9")
        );
        let odd = HeaderValue::from_bytes(b"\xff\xfe, 192.0.2.1").unwrap();
        headers.insert("x-forwarded-for", odd);
        assert_eq!(
            visitor(&headers, ip("10.0.0.2"), &settings),
            ip("192.0.2.1")
        );
        headers.insert("x-forwarded-for", HeaderValue::from_static("nonsense"));
        assert_eq!(visitor(&headers, ip("10.0.0.2"), &settings), ip("10.0.0.2"));
    }

    #[test]
    fn behind_two_proxies_the_last_address_that_is_not_trusted_counts() {
        let ip = |text: &str| text.parse::<IpAddr>().unwrap();
        let trusted = "172.30.80.0/24 173.245.48.0/20\n2400:cb00::/32";
        let trusted = trusted.split_whitespace().map(|one| one.parse().unwrap());
        let settings = Settings {
            trusted_proxies: trusted.collect(),
            ..Settings::default()
        };
        for (header, address) in [
            ("203.0.113.7, 173.245.48.9", "203.0.113.7"),
            ("2001:db8::7, 2400:cb00::9", "2001:db8::7"),
            // What a visitor has written stands in front, also if it is an address we trust.
            ("173.245.48.1, 203.0.113.7, 2400:cb00::9", "203.0.113.7"),
            ("nonsense, 2001:db8::7, 173.245.48.9", "2001:db8::7"),
            // Past the first proxy: its address is not trusted, so nothing before it is believed.
            ("173.245.48.1, 203.0.113.7", "203.0.113.7"),
        ] {
            let mut headers = HeaderMap::new();
            headers.insert("x-forwarded-for", HeaderValue::from_static(header));
            let found = visitor(&headers, ip("172.30.80.2"), &settings);
            assert_eq!(found, ip(address), "{header}");
        }
    }

    #[test]
    fn only_own_and_named_pages_are_welcome() {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::HOST,
            HeaderValue::from_static("panel.example.org:8443"),
        );
        let settings = Settings {
            origins: vec!["https://other.example.org".into()],
            ..Settings::default()
        };
        let welcome = |origin| is_welcome(origin, &headers, &settings);
        assert!(welcome("https://panel.example.org:8443"));
        assert!(welcome("https://other.example.org"));
        for origin in [
            "https://panel.example.org",
            "https://panel.example.org:8443.evil.example",
            "https://evil.example",
            "null",
            "",
        ] {
            assert!(!welcome(origin), "{origin}");
        }
    }
}
