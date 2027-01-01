//! The website and its headers.

use super::*;
use crate::settings::Secret;

/// Asks for a path and gives the head of the answer and its body.
async fn get(service: &Arc<Service>, path: &str, headers: &str) -> (String, Vec<u8>) {
    let mut stream = pipe(service, HOME);
    let request = format!(
        "GET {path} HTTP/1.1\r\nhost: panel.example.org\r\nconnection: close\r\n{headers}\r\n"
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut all = Vec::new();
    stream.read_to_end(&mut all).await.unwrap();
    let end = all.windows(4).position(|four| four == b"\r\n\r\n").unwrap();
    let head = String::from_utf8(all[..end].to_vec()).unwrap();
    (head, all[end + 4..].to_vec())
}

#[tokio::test(start_paused = true)]
async fn the_site_is_delivered_with_strict_headers() {
    let service = service(|_| ());
    for (path, status) in [
        ("/", "302"),
        ("/1", "302"),
        ("/1/", "200"),
        ("/1/main-ABC.js", "200"),
        ("/2/", "404"),
        ("/1/../../etc/passwd", "404"),
        ("/healthz", "200"),
        ("/version.json", "200"),
        ("/ws", "426"),
    ] {
        let (head, _) = get(&service, path, "").await;
        assert!(
            head.starts_with(&format!("HTTP/1.1 {status}")),
            "{path}: {head}"
        );
        for header in [
            "content-security-policy: default-src 'none'; script-src 'self'",
            "frame-ancestors 'none'",
            "referrer-policy: no-referrer",
            "x-content-type-options: nosniff",
        ] {
            assert!(head.contains(header), "{path}: {header}");
        }
        assert!(!head.contains("cookie") && !head.contains("unsafe"));
    }
    let (head, _) = get(&service, "/", "").await;
    assert!(head.contains("location: /1/"));
    let (_, body) = get(&service, "/version.json", "").await;
    assert_eq!(body, versions("[1]", "[]"));
}

#[tokio::test(start_paused = true)]
async fn files_are_packed_and_kept() {
    let service = service(|_| ());
    let (head, plain) = get(&service, "/1/main-ABC.js", "").await;
    assert!(head.contains("immutable") && !head.contains("content-encoding"));
    let (head, packed) = get(&service, "/1/main-ABC.js", "accept-encoding: br, gzip\r\n").await;
    assert!(head.contains("content-encoding: gzip") && packed.len() < plain.len() / 4);
    let (head, _) = get(&service, "/1/", "").await;
    assert!(head.contains("cache-control: no-cache, no-transform"));
    let tag = head
        .lines()
        .find_map(|line| line.strip_prefix("etag: "))
        .unwrap();
    let (head, body) = get(&service, "/1/", &format!("if-none-match: {tag}\r\n")).await;
    assert!(head.starts_with("HTTP/1.1 304") && body.is_empty());
}

#[test]
fn the_page_about_privacy_names_the_operator_as_plain_text() {
    let page = |operator: &str| {
        let mut site = Site::default();
        let text = "<p>%operator%</p>".into();
        site.add("1/privacy.html", text).unwrap();
        site.introduce(operator, false).unwrap();
        String::from_utf8(site.get("1/privacy.html").unwrap().plain.to_vec()).unwrap()
    };
    assert_eq!(page("A & <b>\n1 Road"), "<p>A &amp; &lt;b&gt;\n1 Road</p>");
    assert!(page(" ").contains("not written down yet"));
}

#[test]
fn the_page_about_privacy_names_the_password_only_if_there_is_one() {
    let page = |has_password: bool| {
        let mut site = Site::default();
        let text = "%if-password%two%else%one%end% of %if-password%A%else%B%end%. %operator%";
        site.add("1/privacy.html", text.into()).unwrap();
        site.introduce("%else%", has_password).unwrap();
        String::from_utf8(site.get("1/privacy.html").unwrap().plain.to_vec()).unwrap()
    };
    assert_eq!(page(true), "two of A. %else%");
    assert_eq!(page(false), "one of B. %else%");
}

#[tokio::test(start_paused = true)]
async fn a_version_that_is_switched_off_says_so() {
    let service = service(|_| ());
    service
        .rooms()
        .obey(Orders::parse("version-off 1").unwrap());
    let (head, body) = get(&service, "/1/", "").await;
    assert!(head.starts_with("HTTP/1.1 410"));
    assert!(
        String::from_utf8(body)
            .unwrap()
            .contains("Update the plugin")
    );
    let (_, body) = get(&service, "/version.json", "").await;
    assert_eq!(body, versions("[]", "[1]"));
}

/// What the service says of itself, with the versions of the site it has and those switched off.
fn versions(site: &str, off: &str) -> Vec<u8> {
    let own = env!("CARGO_PKG_VERSION");
    format!("{{\"service\":\"{own}\",\"site\":{site},\"off\":{off}}}\n").into_bytes()
}

/// Requests that never end, and files nobody takes.
#[tokio::test(start_paused = true)]
async fn nobody_holds_a_connection_for_ever() {
    let service = service(|_| ());
    let mut slow = pipe(&service, HOME);
    slow.write_all(b"GET / HTTP/1.1\r\nhost:").await.unwrap();
    let mut idle = pipe(&service, HOME);
    let start = tokio::time::Instant::now();
    let mut all = Vec::new();
    slow.read_to_end(&mut all).await.unwrap();
    idle.read_to_end(&mut all).await.unwrap();
    assert!(
        start.elapsed() <= Duration::from_secs(120),
        "{:?}",
        start.elapsed()
    );
    wait(1).await;
    assert_eq!(service.connections(), 0);
}

/// A service with a password and a token, and the pages that belong to it.
fn closed() -> Arc<Service> {
    let mut settings = Settings {
        password: Some(Secret::new(WORD)),
        tokens: vec![Secret::new("one"), Secret::new("two")],
        address_guesses: 3,
        ..Settings::default()
    };
    settings.network_times = 1;
    let mut site = Site::default();
    for (name, contents) in [
        ("1/index.html", "the panel"),
        ("1/main-ABC.js", "its script"),
        ("1/password.html", "./ask-ABC.js"),
        ("1/ask-ABC.js", "asks"),
        ("1/privacy.html", "privacy"),
    ] {
        site.add(name, contents.into()).unwrap();
    }
    Service::new(settings, site, Orders::default())
}

const WORD: &str = "öffne dich";

async fn types(service: &Arc<Service>, word: &str) -> String {
    let word = word
        .bytes()
        .fold(String::new(), |all, byte| all + &format!("{byte:02x}"));
    let mut stream = pipe(service, HOME);
    let request = format!(
        "POST /password HTTP/1.1\r\nhost: panel.example.org\r\nconnection: close\r\n\
         content-length: 0\r\nauthorization: SoulPanel {word}\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut answer = String::new();
    stream.read_to_string(&mut answer).await.unwrap();
    answer
}

#[tokio::test(start_paused = true)]
async fn the_page_needs_the_password() {
    let service = closed();
    for (path, status, says) in [
        ("/", "302", ""),
        ("/1/", "401", "./ask-ABC.js"),
        ("/1/index.html", "401", "./ask-ABC.js"),
        ("/1/main-ABC.js", "401", "This needs"),
        ("/1/ask-ABC.js", "200", "asks"),
        ("/1/privacy.html", "200", "privacy"),
        ("/healthz", "200", "ok"),
        ("/password", "401", ""),
    ] {
        let (head, body) = get(&service, path, "").await;
        let body = String::from_utf8(body).unwrap();
        assert!(
            head.starts_with(&format!("HTTP/1.1 {status}")),
            "{path}: {head}"
        );
        assert!(
            body.contains(says) && !head.contains("public"),
            "{path}: {body}"
        );
    }
    let browser = [("origin", PAGE)];
    assert_eq!(connect(&service, HOME, &browser).await.err(), Some(401));

    let answer = types(&service, WORD).await;
    assert!(answer.starts_with("HTTP/1.1 204"), "{answer}");
    let set = answer
        .lines()
        .find_map(|line| line.strip_prefix("set-cookie: "));
    let (cookie, rules) = set.unwrap().split_once(';').unwrap();
    assert!(
        rules.contains("; Secure; HttpOnly; SameSite=Strict"),
        "{rules}"
    );
    let shows = format!("cookie: {cookie}\r\n");
    for (path, contents) in [("/1/", "the panel"), ("/1/main-ABC.js", "its script")] {
        let (head, body) = get(&service, path, &shows).await;
        assert_eq!(body, contents.as_bytes());
        // Nobody in between may keep it for others.
        assert!(head.contains("cache-control: private"), "{path}: {head}");
    }
    let browser = [("origin", PAGE), ("cookie", cookie)];
    assert!(connect(&service, HOME, &browser).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn game_servers_need_a_token_and_nobody_guesses_for_long() {
    let service = closed();
    let shows = |token| [("authorization", token)];
    assert!(connect(&service, HOST, &shows("Bearer two")).await.is_ok());
    // Without one it is no attempt.
    for _ in 0..5 {
        assert_eq!(connect(&service, HOST, &[]).await.err(), Some(401));
    }
    for _ in 0..2 {
        let wrong = connect(&service, HOST, &shows("Bearer three")).await;
        assert_eq!(wrong.err(), Some(401));
    }
    assert!(connect(&service, HOST, &shows("Bearer one")).await.is_ok());
    assert_eq!(
        connect(&service, HOST, &shows("one")).await.err(),
        Some(401)
    );
    assert_eq!(
        connect(&service, HOST, &shows("Bearer o")).await.err(),
        Some(401)
    );
    assert_eq!(
        connect(&service, HOST, &shows("Bearer one")).await.err(),
        Some(429)
    );

    for _ in 0..3 {
        assert!(types(&service, "wrong").await.starts_with("HTTP/1.1 403"));
    }
    assert!(types(&service, WORD).await.starts_with("HTTP/1.1 429"));
    wait(20 * 60).await;
    assert!(types(&service, WORD).await.starts_with("HTTP/1.1 204"));
}
