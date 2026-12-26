//! The website and its headers.

use super::*;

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
    assert_eq!(body, b"{\"service\":\"0.1.0\",\"site\":[1],\"off\":[]}\n");
}

#[tokio::test(start_paused = true)]
async fn files_are_packed_and_kept() {
    let service = service(|_| ());
    let (head, plain) = get(&service, "/1/main-ABC.js", "").await;
    assert!(head.contains("immutable") && !head.contains("content-encoding"));
    let (head, packed) = get(&service, "/1/main-ABC.js", "accept-encoding: br, gzip\r\n").await;
    assert!(head.contains("content-encoding: gzip") && packed.len() < plain.len() / 4);
    let (head, _) = get(&service, "/1/", "").await;
    assert!(head.contains("cache-control: no-cache"));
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
        let text = "<p>%operator%</p><p>%operator:de%</p>".into();
        site.add("1/privacy.html", text).unwrap();
        site.introduce(operator).unwrap();
        String::from_utf8(site.get("1/privacy.html").unwrap().plain.to_vec()).unwrap()
    };
    let named = "<p>A &amp; &lt;b&gt;\n1 Road</p>";
    assert_eq!(page("A & <b>\n1 Road"), named.repeat(2));
    let unknown = page(" ");
    assert!(unknown.contains("not written down yet") && unknown.contains("noch nicht"));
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
    assert_eq!(body, b"{\"service\":\"0.1.0\",\"site\":[],\"off\":[1]}\n");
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
