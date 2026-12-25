//! Holds this side to `vectors.json`, which the site is held to as well (`site/tests/wire.test.ts`).

use std::fs::read_to_string;

use ring::rand::SystemRandom;
use ring::signature::KeyPair;
use serde_json::Value;

use crate::crypto::{derive, verify};
use crate::exchange::{BrowserKey, Exchanged, answer, signed, transcript};
use crate::news::{Details, read};
use crate::relay::{About, FromBrowser, FromHost, ToBrowser, ToHost};
use crate::{Channel, Invitation, Link, Refused, Room, Side, Token};

fn vectors() -> Value {
    let text = read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/vectors.json")).unwrap();
    serde_json::from_str(&text).unwrap()
}

fn text(value: &Value) -> &str {
    value.as_str().unwrap()
}

fn list(value: &Value) -> &[Value] {
    value.as_array().unwrap()
}

fn unhex(value: &Value) -> Vec<u8> {
    let digits = text(value).as_bytes().as_chunks::<2>().0;
    digits
        .iter()
        .map(|two| u8::from_str_radix(str::from_utf8(two).unwrap(), 16).unwrap())
        .collect()
}

fn array<const N: usize>(value: &Value) -> [u8; N] {
    unhex(value).try_into().unwrap()
}

fn keys(vectors: &Value) -> [[u8; 32]; 2] {
    let keys = unhex(&vectors["exchange"]["keys"]);
    [
        keys[..32].try_into().unwrap(),
        keys[32..].try_into().unwrap(),
    ]
}

#[test]
fn links_are_written_and_read_alike() {
    let link = &vectors()["link"];
    let room = Token(array(&link["token"])).room();
    assert_eq!(room, Room(array(&link["room"])));
    let whole = Link {
        room,
        secret: array(&link["secret"]),
        server: array(&link["server"]),
    };
    assert_eq!(whole.to_string(), text(&link["text"]));
    assert_eq!(Link::parse(text(&link["text"])).unwrap(), whole);
    for case in list(&link["refused"]) {
        let refused = Link::parse(text(&case["text"])).unwrap_err();
        assert_eq!(refused.word(), text(&case["why"]), "{case}");
    }
}

#[test]
fn the_exchange_gives_the_same_keys() {
    let all = vectors();
    let (link, exchange) = (&all["link"], &all["exchange"]);
    let kept = [
        unhex(&link["token"]),
        unhex(&link["secret"]),
        unhex(&exchange["serverKey"]),
    ];
    let random = SystemRandom::new();
    let invitation = Invitation::read(&kept.concat(), &random).unwrap();
    assert_eq!(invitation.write(), kept.concat());
    assert_eq!(invitation.link().to_string(), text(&link["text"]));
    assert_eq!(
        invitation.pair.public_key().as_ref(),
        unhex(&exchange["serverPoint"])
    );

    // `ring` takes no given key for an exchange, so the shared secret comes from the file here. That
    // both sides get the same one is shown by `site/tests/talk.ts` and the browser's own test.
    let hello = unhex(&exchange["hello"]);
    let whole = unhex(&exchange["answer"]);
    let (fresh, rest) = whole[1..].split_at(65);
    let (server, signature) = rest.split_at(65);
    let transcript = transcript(invitation.room(), &hello, fresh, server);
    assert_eq!(transcript, array(&exchange["transcript"]));
    verify(server, &signed(Side::Server, &transcript), signature).unwrap();
    let derived = derive(
        &unhex(&exchange["shared"]),
        invitation.secret(),
        &transcript,
    );
    assert_eq!(derived.unwrap(), keys(&all));

    for case in list(&exchange["hellos"]) {
        let hello = unhex(&case["bytes"]);
        let refused = answer(&invitation, &hello, &random).unwrap_err();
        assert_eq!(refused.word(), text(&case["why"]), "{}", case["name"]);
    }
}

#[test]
fn greetings_are_checked() {
    let all = vectors();
    let greeting = &all["greeting"];
    let greet = |sealed: Vec<u8>| {
        let channel = Channel::new(Side::Server, &keys(&all)).unwrap();
        Exchanged {
            channel,
            transcript: array(&all["exchange"]["transcript"]),
        }
        .greet(sealed)
    };
    let (_, key, details) = greet(unhex(&greeting["sealed"])).unwrap();
    assert_eq!(key, BrowserKey(array(&greeting["key"])));
    assert_eq!(
        details,
        read::<Details>(&unhex(&greeting["details"])).unwrap()
    );
    assert_eq!(
        (&*details.browser, &*details.can),
        ("Firefox on Linux", &["file-1".to_owned()][..])
    );
    for case in list(&greeting["refused"]) {
        let refused = greet(unhex(&case["bytes"])).unwrap_err();
        assert_eq!(refused.word(), text(&case["why"]), "{}", case["name"]);
    }
}

#[test]
fn sealed_messages_open_or_are_refused_alike() {
    let all = vectors();
    for stream in list(&all["streams"]) {
        let side = if stream["to"] == "server" {
            Side::Server
        } else {
            Side::Browser
        };
        let mut channel = Channel::new(side, &keys(&all)).unwrap();
        for (sealed, result) in list(&stream["sealed"]).iter().zip(list(&stream["results"])) {
            let opened = channel.open(unhex(sealed));
            let name = (&stream["name"], &stream["to"]);
            if let Some(why) = result.as_str() {
                assert_eq!(opened.unwrap_err().word(), why, "{name:?}");
                continue;
            }
            if result.is_null() {
                assert_eq!(opened, Ok(None), "{name:?}");
                continue;
            }
            let message = opened.unwrap().unwrap();
            assert_eq!(
                format!("{:?}", message.kind).to_lowercase(),
                text(&result["kind"])
            );
            assert_eq!(u64::from(message.number), result["number"], "{name:?}");
            assert_eq!(message.body, unhex(&result["body"]), "{name:?}");
        }
    }
}

#[test]
fn what_we_seal_is_what_the_vectors_have() {
    let all = vectors();
    let streams = list(&all["streams"]);
    for (to, by) in [("browser", Side::Server), ("server", Side::Browser)] {
        let stream = streams
            .iter()
            .find(|s| s["name"] == "in order" && s["to"] == to)
            .unwrap();
        let mut reader = Channel::new(
            if by == Side::Server {
                Side::Browser
            } else {
                Side::Server
            },
            &keys(&all),
        )
        .unwrap();
        let mut writer = Channel::new(by, &keys(&all)).unwrap();
        for sealed in list(&stream["sealed"]) {
            let sealed = unhex(sealed);
            let message = reader.open(sealed.clone()).unwrap().unwrap();
            let own = writer
                .seal(message.kind, message.number, &message.body)
                .unwrap();
            assert_eq!(own, [sealed]);
        }
    }
}

fn about(
    word: &str,
    About {
        can,
        message,
        browsers,
    }: &About,
) -> String {
    format!("{word} [{}] {message} {browsers}", can.join(" "))
}

/// Reads a message of the envelope, writes it again, and names it. `None`: passed over.
fn relayed(to: &str, bytes: &[u8]) -> Result<Option<(String, Vec<u8>)>, Refused> {
    macro_rules! read {
        ($kind:ident) => {
            match $kind::read(bytes)? {
                Some(read) => read,
                None => return Ok(None),
            }
        };
    }
    Ok(Some(match to {
        "service-from-browser" => {
            let read = read!(FromBrowser);
            let name = match &read {
                FromBrowser::Join(_, more) => about("join", more),
                FromBrowser::Pass(_) => "pass".into(),
            };
            (name, read.write())
        }
        "browser" => {
            let read = read!(ToBrowser);
            let name = match &read {
                ToBrowser::Here(more) => about("here", more),
                ToBrowser::Away => "away".into(),
                ToBrowser::Pass(_) => "pass".into(),
            };
            (name, read.write())
        }
        "service-from-host" => {
            let read = read!(FromHost);
            let name = match &read {
                FromHost::Open(_, more) => about("open", more),
                FromHost::Pass(at, _) => format!("pass {at}"),
                FromHost::Dismiss(at) => format!("dismiss {at}"),
                FromHost::End => "end".into(),
            };
            (name, read.write())
        }
        _ => {
            let read = read!(ToHost);
            let name = match &read {
                ToHost::Here(more) => about("here", more),
                ToHost::Came(at) => format!("came {at}"),
                ToHost::Left(at) => format!("left {at}"),
                ToHost::Pass(at, _) => format!("pass {at}"),
            };
            (name, read.write())
        }
    }))
}

#[test]
fn the_envelope_is_read_and_written_alike() {
    let relay = &vectors()["relay"];
    for case in list(&relay["messages"]) {
        let bytes = unhex(&case["bytes"]);
        let (name, again) = relayed(text(&case["to"]), &bytes).unwrap().unwrap();
        assert_eq!((&*name, again), (text(&case["says"]), bytes));
    }
    // From a later version: with more than this side knows, or as a whole not for it.
    for case in list(&relay["later"]) {
        let read = relayed(text(&case["to"]), &unhex(&case["bytes"])).unwrap();
        let name = read.map_or("nothing".into(), |(name, _)| name);
        assert_eq!(name, text(&case["says"]), "{case}");
    }
    for case in list(&relay["refused"]) {
        let refused = relayed(text(&case["to"]), &unhex(&case["bytes"])).unwrap_err();
        assert_eq!(refused.word(), text(&case["says"]), "{case}");
    }
}
