# The protocol between browser and game server

SoulPanel's plugin and its website talk through a small service that both connect to. This page says what is sent, what the service can see, and what the limits are. **State: main version 1, a draft until the first release.**

Code: `crates/soulpanel-wire` (Rust, with `ring`) and `site/src/wire` (TypeScript, with the browser's WebCrypto). Both are held to the same bytes by `crates/soulpanel-wire/vectors.json`.

## 1. The way of a session

```mermaid
sequenceDiagram
    participant B as Browser
    participant W as Service
    participant S as Game server
    S->>W: open (token of the room)
    W->>S: here
    Note over S: gives the person the link in the game
    B->>W: join (room)
    W->>S: came 1
    W->>B: here
    B->>S: hello: fresh key eB
    S->>B: answer: fresh key eS, server's key sS, signature
    Note over B: is sS the key the link names?<br/>is the signature right?
    Note over B,S: keys = HKDF(ECDH(eB, eS), secret of the link, everything said so far)
    B->>S: sealed: greeting with the browser's own key and signature
    S->>B: sealed: code 482913
    Note over S: waits for /soulpanel yes 482913 in the game
    S->>B: sealed: open
    B->>S: sealed: questions
    S->>B: sealed: answers and news
```

Everything between browser and game server passes the service, which only looks at the envelope (section 5). A browser whose key this person has let in before gets `open` at once, without a code.

## 2. The link

`https://<site>/<main version>/#1<64 letters>`. Browsers do not send the part behind `#` to any server. It is the version `1` and, in base64url, three times 16 bytes:

| | Made from | For |
|---|---|---|
| **Room** | first half of SHA-256(`soulpanel 1 room` + token) | finding each other. The random token of 32 bytes is known to the game server and the service only |
| **Secret** | random | goes into the keys. Whoever does not know it cannot send a greeting |
| **Server** | first half of SHA-256(sS) | whom the browser has to meet |

**What a leaked link is worth:** a place in the queue. Its finder can connect and is shown a code of their own, which nobody types in the game. Before the code they learn nothing, not even the name of the server. They cannot read or change what other browsers send. After three wrong codes, a "no", or 10 minutes the link is void; once a browser is in, it is worth nothing to any other. The harm that remains: they can fill the three waiting places, so that the person needs a new link; and they can try to talk the person into typing the wrong code.

## 3. Key exchange

Building blocks: ECDH and ECDSA on P-256, SHA-256, HKDF-SHA-256, AES-256-GCM. Points are 65 bytes (`04`, x, y), signatures 64 (r, s). The construction is that of TLS 1.3 with a pre-shared key and certificates on both sides, reduced to one fixed choice. `+` joins bytes; all parts have fixed lengths.

| Message | Bytes |
|---|---|
| **hello** | `01` + eB |
| **answer** | `01` + eS + sS + sign(sS, `soulpanel 1 server` + T) |
| **greeting**, sealed as the browser's first message | cB + sign(cB, `soulpanel 1 browser` + T) + CBOR: `browser`, `language`, `site`, `can` |

- T = SHA-256(`soulpanel 1 exchange` + room + hello + eS + sS)
- keys = HKDF(salt: secret, input: x of ECDH(eB, eS), info: `soulpanel 1 keys` + T), 64 bytes: the first 32 seal what the browser sends, the others what the game server sends
- **eB and eS** are made for one connection and thrown away. Whoever records everything and later learns the link and all lasting keys still cannot read it.
- **sS** is the game server's key for this one session. No other session has it.
- **cB** is the browser's lasting key. Scripts cannot read its private half. It says "the same browser as before", never who sits there, and is of no use without a link.
- **The code** is six random digits, sent only after a correct greeting. Three browsers can wait, each with a different code. The person types the one they see; the others are sent away.

**Coming back.** After every lost connection the exchange begins anew with new keys. The browser that was let in is known by cB and needs no code; if it comes twice, the newer connection counts. To go on after a restart, the game server keeps token, secret, sS and cB in a file that only its user can read.

## 4. Sealed messages

Each is one frame, sealed with AES-256-GCM without additional data. The nonce is the number of the message in its direction, from 0, as 12 bytes big-endian. **The number is not sent:** both sides count. So a message that was changed, cut, repeated, left out, swapped or sent back does not open. The first one that does not open or is not a correct frame ends the connection; the sender is not told why.

| Bytes of a frame | |
|---|---|
| 1 | 1 question, 2 answer, 3 news, 4 greeting. The browser sends only 1 and 4, the game server only 2 and 3 |
| 1 | bit 0: the body is packed (raw deflate, only from the game server); bit 1: the next frame goes on with it |
| 4 | number of the question, big-endian; 0 for news and greeting |
| 4 | length of the body or piece, big-endian |
| rest | the body, then only zeros |

- **Bodies** are CBOR (RFC 8949) without tags, with texts as names. A larger body is divided: full pieces directly one after the other, the last one shorter. It is packed as a whole before.
- **What the browser sends** may hold a new password, so it is never packed, and filled up to a multiple of 256 bytes.
- **What the game server sends** is packed from 512 bytes on. Packing can betray a secret by its length if it stands beside text of a stranger; secrets are never sent to the browser.
- **News about the session:** `{news: "code", code}`, `{news: "open", plugin, can}`, `{news: "end", reason}` with `refused`, `used`, `full`, `expired`, `elsewhere`, `here`, `game` or `idle`. Everything else that is asked and told is described in section 5 of the [architecture](architecture.md).

## 5. The envelope, for the service

One WebSocket at `/ws`, binary messages only. The first byte is a word; numbers of browsers are 4 bytes big-endian and used once in the life of a room.

| Byte | Browser → service | Service → browser | Game server → service | Service → game server |
|---|---|---|---|---|
| 1 | `join`: `01`, room | | | |
| 2 | | | `open`: `01`, token | |
| 3 | pass on: bytes | bytes | number, bytes | number, bytes |
| 4 | | `here`: begin an exchange | | `here`: the room is open |
| 5 | | `away`: the server is gone | | |
| 6 | | | | `came`: number |
| 7 | | | | `left`: number |
| 8 | | | `dismiss`: number | |
| 9 | | | `end` the room | |

- `join` and `open` are the first message and come once. A browser is answered `here` or `away`. The `01` in them is the main version.
- **The service makes the room's name from the token.** So nobody else can open a room, not even after it has ended.
- If the game server's connection breaks, browsers get `away` and the room waits 60 seconds. When it opens the room again, on any connection, it gets `came` for each browser that is there, and these get `here`. If the room is gone by then, the same token opens it anew.
- Both sides answer the WebSocket's pings; the service sends one every 30 seconds.
- Reasons in the closing message: 4001 no such room, 4002 full, 4003 too much, 4004 dismissed or ended, 4005 not this protocol, 4006 silent, 4007 opened again elsewhere. A browser tries again after 1, 2, 4 … 30 seconds, except after 4004 and 4005, and after 4001 and 4002 if it was never in.

| The service sees | It does not see |
|---|---|
| addresses of browser and game server, room, token | the secret, the code, any key that opens something |
| eB, eS, sS and its signature: the same for everybody who listens | the browser's own key, its name and language |
| when somebody sends, in which direction, and how much | names of server, players and plugins, settings, questions and answers |

**What it can do:** delay, drop, and end connections. **What it cannot do:** read, change, repeat or invent messages, take part as a browser or as the game server.

**The one thing encryption does not stop:** whoever delivers the website delivers the program that holds the keys. A changed page could read what this person may see and act in their name, within their rights. Against this stand the check of rights on the game server, a question in the game for everything that gives power, published checksums of the site, and hosting it oneself (specification 7.4).

## 6. Limits

Fixed in the protocol, on both sides:

| | |
|---|---|
| Message passed on by the service | 256 KiB (262,144 bytes), and up to 5 for the envelope |
| Body, put together and unpacked | 1 MiB; larger things are asked for in parts |
| Greeting | 4 KiB; before the code nothing else is accepted |
| Messages with one key | 2^32 in each direction, then a new connection |
| Browsers connected to a room | 8; waiting with a code 3; let in 1 |
| Time until a browser has greeted | 10 seconds, then the game server dismisses it |
| Wrong codes | 3, then the link is void |

Every length is checked before anything is reserved. A session holds at most one unfinished body for the browser that is in, and none for one that waits.

Settings of the service, with these defaults: 10 rooms at a time and 60 an hour from one address, 5,000 rooms in all; a room lives 15 minutes without a browser (24 hours for an invitation) and 24 hours at most; 2 MB a second and 1 GB for a room; 90 seconds of silence. What a slow reader has not taken is bounded at 1 MB, then its connection ends with 4003.

## 7. How it grows

- **The main version** stands in the link, in the path of the site and in every first message. The service keeps delivering older ones, so a new site never meets an old plugin of another main version.
- **Within a main version only additions:** new fields and new kinds of news, which older sides pass over; unknown reasons for an end count as "over". Whatever the other side has to understand is used only if it has named it in `can`.
- **Exchange, sealing, frames and envelope do not change within a main version.** An unknown kind, flag or word is refused, so that nobody can talk two new sides down to something older.
- Other algorithms are a new main version. Nothing is negotiated.

## 8. What is tested

Vectors made by a third program from this page, for links, exchange, greeting, sealed messages and envelope, most of them refusals; every byte of hello, answer and a sealed message changed once; repeated, swapped, missing and cut messages; wrong secret, wrong server, wrong code, second browser, restart; random bytes. `site/tests/talk` runs Chromium's WebCrypto against `ring` with every check.

Not tested yet: other browsers, real proxies, and a security review by somebody who did not write it, which comes before the first release.
