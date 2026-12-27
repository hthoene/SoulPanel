# The protocol between browser and game server

SoulPanel's plugin and its website talk through a small service that both connect to ([how it is run](hosting.md)). This page says what is sent, what the service can see, and what the limits are. **State: main version 1, that of SoulPanel 0.1.0.** What comes later is added without breaking it; before SoulPanel 1.0 that is an aim and no promise.

Code: `crates/soulpanel-wire` (Rust, with `ring`), `crates/soulpanel-service` (the service) and `site/src/wire` (TypeScript, with the browser's WebCrypto). Both are held to the same bytes by `crates/soulpanel-wire/vectors.json`.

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

**What a leaked link is worth:** a place in the queue. Its finder can connect and is shown a code of their own, which nobody types in the game. Before the code they learn nothing, not even the name of the server. They cannot read or change what other browsers send. After three wrong codes, a "no", or 10 minutes the link is void; once a browser is in, it is worth nothing to any other. The harm that remains: they can fill the three waiting places, so that the person needs a new link; they can use up a part of what the room and the address of the game server may pass on, within the limits of section 6, also with a link that is used up; and they can try to talk the person into typing the wrong code.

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
- **cB** is the browser's key for this one session, made when the link is opened for the first time. Scripts cannot read its private half. It says "the same browser as before", never who sits there, and is of no use without a link. The browser keeps it under room and server key of the link together, so no two sessions see the same one, not even of game servers that share sS. It is sent only after the signature has shown that the game server is the one the link names: whoever pretends to be another gets none.
- **The code** is six random digits, sent only after a correct greeting. Three browsers can wait, each with a different code. The person types the one they see; the others are sent away.

**Hello and answer have fixed lengths and never change within a main version.** Everything that may grow stands in the greeting and in what is sealed. A first message of another length than a hello was sealed for the connection before; the game server passes it over, and the ten seconds to greet go on.

**Coming back.** After every lost connection the exchange begins anew with new keys. The browser that was let in is known by cB and needs no code; if it comes twice, the newer connection counts. To go on after a restart, the game server keeps token, secret, sS and cB in a file that only its user can read.

## 4. Sealed messages

Each is one frame, sealed with AES-256-GCM without additional data. The nonce is the number of the message in its direction, from 0, as 12 bytes big-endian. **The number is not sent:** both sides count. So a message that was changed, cut, repeated, left out, swapped or sent back does not open. The first one that does not open or is not a correct frame ends the connection; the sender is not told why.

| Bytes of a frame | |
|---|---|
| 1 | the kind: 1 question, 2 answer, 3 news, 4 greeting. The browser sends only 1 and 4, the game server only 2 and 3. **Unknown from 128 on: the whole frame is passed over,** wherever it stands. Unknown below: refused |
| 1 | flags. Bit 0: the body is packed (raw deflate, only from the game server); bit 1: the next frame goes on with it. **Unknown in bits 4 to 7: passed over.** In bits 2 and 3: refused |
| 4 | number of the question, big-endian; 0 for news and greeting |
| 4 | length of the body or piece, big-endian |
| rest | the body, then only zeros |

- **Bodies** are CBOR (RFC 8949) without tags, with texts as names. A larger body is divided: pieces directly one after the other, all but the last holding at least 262,118 bytes, which is what fits into the smallest message every side takes. It is packed as a whole before.
- **What the browser sends** may hold a new password, so it is never packed, and filled up to a multiple of 256 bytes.
- **What the game server sends** is packed from 512 bytes on. Packing can betray a secret by its length if it stands beside text of a stranger; secrets are never sent to the browser.
- **News about the session:** `{news: "code", code}`, `{news: "open", plugin, can, most?}`, `{news: "end", reason}` with `refused`, `used`, `full`, `expired`, `elsewhere`, `here`, `game`, `idle` or `stopping`. Everything else that is asked and told is described in [messages.md](messages.md).

## 5. The envelope, for the service

One WebSocket at `/ws`, binary messages only. The first byte is a word; numbers of browsers are 4 bytes big-endian and used once in the life of a room. A message that is not passed on has 1,024 bytes at most.

| Byte | Browser → service | Service → browser | Game server → service | Service → game server |
|---|---|---|---|---|
| 1 | `join`: `01`, room, fields | | | |
| 2 | | | `open`: `01`, token, fields | |
| 3 | pass on: bytes | bytes | number, bytes | number, bytes |
| 4 | | `here`: fields; begin an exchange | | `here`: fields; the room is open |
| 5 | | `away`: the server is gone | | |
| 6 | | | | `came`: number |
| 7 | | | | `left`: number |
| 8 | | | `dismiss`: number | |
| 9 | | | `end` the room | |

**Words and fields a side does not know.** After what the table names, every message but 3 may have fields: kind (1 byte), length (2 bytes, big-endian), value. **For words and fields alike: from 128 on, whoever does not know one passes it over; below 128 it has to be understood, and whoever does not know it ends the connection** (the service with 4005). Known fields, in `join`, `open` and `here`:

| Field | | Without it |
|---|---|---|
| 128 `can` | what the side can do beyond the first version: words of letters, digits and hyphens, divided by spaces | nothing |
| 129 `message` | 4 bytes: the largest sealed message it takes, from the service: that it passes on | 262,144 |
| 130 `browsers` | 2 bytes: how many browsers it takes in a room | 8 |

A smaller number than that counts as the number without the field. Of what the sides name, the smallest counts.

- `join` and `open` are the first message and come once. A browser is answered `here` or `away`. The `01` in them is the main version.
- A browser is known by the header `Origin`, which has to name the page of the service. Whoever has it can only `join`, whoever has none only `open`.
- **The service makes the room's name from the token.** So nobody else can open a room, not even after it has ended.
- If the game server's connection breaks, browsers get `away` and the room waits 60 seconds (setting). When it opens the room again, on any connection, it gets `came` for each browser that is there, and these get `here`. If the room is gone by then, the same token opens it anew.
- Both sides answer the WebSocket's pings; the service sends one every 30 seconds.
- A room nobody comes into is closed after 15 minutes with 4011. The game server may open it again at once, as for an invitation: the service cannot tell one from the other.

| Closing code | Means | Browser |
|---|---|---|
| 4001 | no such room | ends if it was never in. If it was in, it tries for 10 minutes: the game server may be starting, and opens the same room again |
| 4002 | full: rooms, browsers in the room, amount of the day | ends if it was never in |
| 4003 | too much, or too slow | tries again |
| 4004 | the room was ended, by the game server or the operator | ends |
| 4005 | not this protocol, or a main version the service does not know | ends: versions do not fit |
| 4006 | silent | tries again |
| 4007 | the game server has opened the room over another connection | (game server only: this connection is over, the session is not) |
| 4008 | sent away by the game server, for instance because a message did not open. Why somebody is unwanted was said before in `end` | tries again; ends after 5 times without ever having been in |
| 4009 | the service stops and will be back | tries again, also after 4001 |
| 4010 | the operator has switched off this main version | ends: versions do not fit |
| 4011 | no browser came | (game server only) |
| unknown, 4100 to 4199 | final | ends |
| unknown, any other, or none | | tries again |

**Coming back after a lost connection, for both sides:** the waiting time is drawn at random between half and the whole of 1, 2, 4 … 30 seconds, after 4009 of at least 10 seconds. It begins at 1 again once something sealed has come. So a service that has restarted does not get all of them in its first second. Afterwards the game server opens its room with the same token, the browser joins the same room, and a new exchange begins; nobody needs a new code. Without a closing code, for instance because a proxy or the network has gone, it is the same. An answer of HTTP instead of the WebSocket: 429 too many mistakes, wrong tokens or connections of this address, 403 blocked or a foreign page, 401 a service that is not open to everybody.

**A service that is not open to everybody.** A game server then shows its token in the request for the WebSocket, `Authorization: Bearer <token>`. If it is missing or wrong, the answer is 401 with `WWW-Authenticate: Bearer`, and trying again is of no use. Browsers have a cookie, which `POST /password` gives for `Authorization: SoulPanel <the bytes of the password in hexadecimal>`: 204 with the cookie, 403 wrong, 429 too many attempts. `GET /password` says whether the cookie still counts, 204 or 401. All of this is outside of the envelope and changes nothing in it: an older plugin gets the 401, a service without tokens passes over the header.

| The service sees | It does not see |
|---|---|
| addresses of browser and game server, room, token | the secret, the code, any key that opens something |
| eB, eS, sS and its signature: the same for everybody who listens | the browser's own key, its name and language |
| when somebody sends, in which direction, and how much | names of server, players and plugins, settings, questions and answers |

**What it can do:** delay, drop, and end connections. **What it cannot do:** read, change, repeat or invent messages, take part as a browser or as the game server.

**The one thing encryption does not stop:** whoever delivers the website delivers the program that holds the keys. A changed page could read what this person may see and act in their name, within their rights. Against this stand the check of rights on the game server, a question in the game for everything that gives power, published checksums of the site, and hosting it oneself (specification 7.4).

## 6. Limits

In the protocol, on both sides. **Whoever takes more than the least says so:** message and browsers to the service (section 5), message and body to each other, sealed, as `most: {message, body}` in the greeting and in `open`. What is missing or smaller counts as the least. A side sends no more than all who get it have named.

| | |
|---|---|
| Message passed on by the service | 256 KiB (262,144 bytes), and up to 5 for the envelope. **The least every side takes** |
| Body, put together and unpacked | 1 MiB; larger things are asked for in parts. **The least every side takes** |
| Greeting | 4 KiB; before the code nothing else is accepted. Before the first message of an exchange the game server passes over 512 KiB at most, which may belong to the connection before |
| Messages with one key | 2^32 in each direction, then a new connection |
| Browsers connected to a room | 8, **the least every side takes**; waiting with a code 3; let in 1 |
| Time until a browser has greeted | 10 seconds, then the game server dismisses it |
| Wrong codes | 3, then the link is void |

Every length is checked before anything is reserved. A session holds at most one unfinished body for the browser that is in, and none for one that waits.

**Limits of the service** are settings of whoever runs it; [hosting.md](hosting.md#settings) has them all. The defaults:

| | |
|---|---|
| Rooms | 1,000; 50 from one address, and 300 new ones an hour |
| Life of a room | 24 hours; 15 minutes without a browser; 60 seconds without its game server |
| Amount | 100 MB for a room, 5 GB a day for the rooms of an address, 50 GB a day for all |
| Speed | a room 256 KB a second after 4 MB at once; all together 8 MB a second. Who is faster waits. Rooms below an eighth of their speed do not wait for the others |
| Waiting to be sent | 512 KB for a connection, 256 MB for all together, a quarter of it for one address. Then the service reads no further from whoever sends |
| Slow readers | one message has 30 seconds to be taken, and as long to come. Then the connection ends, mostly without a code, because its reader would not get that either |
| Silence | 90 seconds; 10 until the first message |
| Mistakes | 60 an hour from one address: a wrong or missing first message, a room that does not exist, being sent away by a game server, reading or sending too slowly. Then it is let in again step by step |
| Connections | 5,000; 128 from one address |

One address is an address of IPv4 or a /64 of IPv6. The less is left of rooms, connections and the amount of a day, the less one address gets. All addresses of a /48 of IPv6 together get four times the rooms, new rooms, amount and connections of one. Hosting companies whose servers share one can be given more.

## 7. How it grows

The aim is that main version 1 stays for good. Everything new is an addition, and what an older side makes of it is fixed today:

| Something unknown | Older side |
|---|---|
| word or field of the envelope, kind of a frame, from 128 on | passes it over |
| the same below 128 | refuses it, the connection ends |
| flag of a frame, bits 4 to 7 / bits 2 and 3 | passes it over / refuses it |
| field in the CBOR of greeting, news, questions and answers | passes it over ([architecture](architecture.md) 6 has the rules for questions) |
| kind of news; reason of an `end` | passes it over; "over" |
| closing code | section 5 |
| word in `can` | passes it over |

- **Send unasked only what may be passed over.** Whatever the other side has to understand is used only after it has named the ability in `can`: to the service and by it in the envelope, between browser and game server in the sealed part.
- **The smaller common set counts,** for abilities as for sizes. Limits only grow: today's are promised to every later version.
- **Security is not negotiated.** Key exchange, sealing, code and the ways to refuse are fixed in the main version. The envelope is not sealed, so an ability named there may never change what is sealed, how, or who is let in; a service that lies about it can only do what it can do anyway: end connections, or make messages smaller. What browser and game server name to each other is sealed, and the keys depend on everything said before. So nobody can talk two new sides down to something weaker.
- **Another main version** would be needed only for other cryptography. It stands in the link, in the path of the site and in every first message; the service runs all main versions side by side, so a new site never meets an old plugin of another one. A main version is delivered for at least 12 months after the next has come. Switching one off earlier is the exception, for a hole that cannot be closed (4010).

### Tried on paper

**Files as they are.** Files travel as questions with pieces of 64 kB in CBOR ([messages](messages.md), `file-1`). Later they shall go as raw frames of 1 MiB.

- Frame kind 5 `piece` has to be understood, so it needs `pieces-1` in the sealed `can` of both sides. Larger messages need `message` from the service and `most` from the receiver.
- *Old plugin, new site:* no `pieces-1`, so files go as today. *New plugin, old site:* the same. *Both new, old service:* it names no `message`, so raw frames of 256 KiB; faster than today, though not as fast as possible. *Old site by mistake gets kind 5:* it ends the connection instead of showing half a file.

**The service says beforehand that it will stop.** So that a page can warn before a long import begins.

- Word 128 `soon` with the seconds, to both sides. It is of use only if known, so it is from 128 on and needs no ability.
- *Old browser or plugin, new service:* passes it over and learns it from 4009, as today. *New browser, old service:* the word never comes. *New browser, old plugin:* each hears it by itself.
- Would the game server have to agree, for instance to put it off, its word `wait` would be below 128 and allowed only if the service has named `soon-1`.

Both fit without a change to what exists. What the second one showed: the service must be able to say something between two messages of a divided body. It can, because its words are messages of their own.

## 8. What is tested

Vectors made by a third program from this page, for links, exchange, greeting, sealed messages and envelope, most of them refusals; every byte of hello, answer and a sealed message changed once; repeated, swapped, missing and cut messages; wrong secret, wrong server, wrong code, second browser, restart; random bytes. `site/tests/talk/run.ts` runs Chromium's WebCrypto against `ring` with every check. Old meets new in both directions: messages of a later version, larger limits on one side, on both, and with a service that does not know them.

The service: every limit reached, with a made-up clock; frames that are none; random bytes. `site/tests/talk/service.ts` puts the real parts together, directly and behind Caddy and nginx with the files of `deploy/`: code, second browser, link used up, wrong server, reloading, restart of game server and service, the policy of the site, and that no log holds a part of the link.

`scripts/safety.py` goes through a session in Chromium, Firefox and WebKit behind both proxies.

Not tested yet: Safari on a device of Apple, and HTTP/2 to the service.
