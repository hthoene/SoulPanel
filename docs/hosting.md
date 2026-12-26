# Running the service

The service delivers SoulPanel's website and passes sealed messages between browsers and game servers. It is one program without a database, a volume or accounts, and it cannot read what it passes on ([protocol](protocol.md), section 5). Most people use the hosted one; this page is for everybody who wants their own.

**State: there is no release yet,** and so no image to download: [build it yourself](#until-there-is-a-release) first.

| You want | Go to |
|---|---|
| a website of your own with a domain | [With Docker and Caddy](#with-docker-and-caddy), from nothing to running |
| to put it behind a web server you have | [Behind nginx or another proxy](#behind-nginx-or-another-proxy) |
| only to try it, or use it alone | [Without Docker](#without-docker-on-ones-own-computer) |
| to update, block somebody, or see what goes on | [What the operator can do](#what-the-operator-can-do-while-it-runs) and [What to watch](#what-to-watch) |

## With Docker and Caddy

You need a Linux machine (x86-64) that can be reached from the internet, with [Docker](https://docs.docker.com/engine/install/), and a domain or a subdomain.

1. **Domain:** let it lead to the machine, with a record `A` for its IPv4 address, and `AAAA` if it has IPv6. Open the ports 80 and 443 in the firewall.
2. **Files:** copy [`deploy/compose.yaml`](../deploy/compose.yaml) and [`deploy/Caddyfile`](../deploy/Caddyfile) into a folder.
3. **Fill in** two things in `compose.yaml`: `DOMAIN`, and `SOULPANEL_OPERATOR`, [who you are](#the-page-about-privacy).
4. **Start:** `docker compose up -d` in this folder. Caddy gets the certificate by itself, which takes a moment the first time.
5. **Look:** `https://<your domain>/healthz` answers `ok`. If not, `docker compose logs` says why; mostly the domain does not lead there yet, or port 80 is closed.
6. **Tell the game server:** `site.address = "https://<your domain>"` in `plugins/soulpanel/config.toml`, then `/soulpanel reload`. `/soulpanel` gives the first link, or says why the website cannot be reached.

### Until there is a release

On a computer with Rust, Node.js 24 and `musl-gcc` (Debian: `musl-tools`), in a copy of this repository:

```sh
IMAGE=ghcr.io/hthoene/soulpanel:1 scripts/image.sh     # with docker, podman or buildah
docker save ghcr.io/hthoene/soulpanel:1 | ssh <your machine> docker load
```

The name is the one in `compose.yaml`, so nothing has to be changed there. `docker compose up -d` takes the image that is there.

## Behind nginx or another proxy

```sh
docker run -d --read-only --cap-drop ALL -p 127.0.0.1:8080:8080 \
  -e SOULPANEL_TRUSTED_PROXIES=172.17.0.1 ghcr.io/hthoene/soulpanel:1
```

[`deploy/nginx.conf`](../deploy/nginx.conf) is the other half. Whatever proxy it is, it has to

- pass on WebSockets at `/ws` and wait at least 90 seconds for the next message,
- keep the header `Host` as the browser sent it, with the port if there is one. The service lets only its own page connect and compares the two,
- **replace** `X-Forwarded-For` with the visitor's address, or add it at the end,
- be named in `SOULPANEL_TRUSTED_PROXIES`, with the address **the service** sees. With Docker that is often the gateway of its network, such as `172.17.0.1`. Without it all visitors count as one address and share its limits. Name only the proxy: whoever is in the list can pretend to be anybody.

## Without Docker, on one's own computer

`scripts/image.sh` also leaves the program as a single file in `target/image/`. It runs on any Linux (x86-64) without anything else: `SOULPANEL_LISTEN=127.0.0.1:8080 ./soulpanel-service`. Browsers allow the encryption only with HTTPS or on `localhost`, so `http://localhost:8080` works, also through an SSH tunnel, and `http://192.0.2.7:8080` does not.

## The page about privacy

The website has a page `privacy.html`, linked before a session begins. It says what the service stores and for how long, as in [What is stored](#what-is-stored). **Whoever runs the service is responsible for it and fills in who they are,** in `SOULPANEL_OPERATOR`: name, postal address, a way to reach them such as a mail address, and the company at which the machine stands. Every line there is a line on the page. Without it the page says that nobody has written it down.

Then look whether the rest is true for you:

- **Addresses in the log** are off by default. If you switch them on, delete the log [after 14 days](#what-is-stored).
- **Something in front of the service,** such as a proxy with a log, a protection against attacks or a content delivery network, sees addresses as well. The files in `deploy/` keep no such log. Whatever else you use belongs on the page.
- **Another text:** take the website out of the program (`site/dist` after `npm run build` in `site/`), put it into a folder `1` below the one `SOULPANEL_SITE` names, and change `1/privacy.html` there. After an update it has to be done again.

The page has the text in English and in German and shows the one the visitor's browser is set to. Whoever changes one changes both. This is no legal advice.

## Settings

Environment variables, all with a default. A wrong value is named and stops the start. `soulpanel-service --help` prints the same table.

| Variable | Default | |
|---|---|---|
| `SOULPANEL_LISTEN` | 0.0.0.0:8080 | Address and port to listen at. `[::]:8080` takes IPv6 as well. |
| `SOULPANEL_TRUSTED_PROXIES` | nobody | Addresses of proxies in front of the service, such as `127.0.0.1, 10.0.0.0/8`. Only from them is the visitor's address taken from `X-Forwarded-For`. |
| `SOULPANEL_ORIGINS` | none | Origins of other pages that may connect, such as `https://panel.example.org`. The service's own page always may. |
| `SOULPANEL_MORE_FOR` | nobody | Addresses that get more, such as those of hosting companies, where many game servers share one. |
| `SOULPANEL_ORDERS` | none | The file with the operator's orders. It is read at the start and after the signal HUP. |
| `SOULPANEL_SITE` | the one in the program | A folder with another website, with one folder for each main version. |
| `SOULPANEL_OPERATOR` | nobody | Who runs the service, for the page `privacy.html`: name, address, a way to reach them, and which company the machine stands at. Lines are kept. |
| `SOULPANEL_LOG_ADDRESSES` | false | Whether messages about limits name addresses. If so, delete the log after 14 days. |
| `SOULPANEL_ROOMS` | 500 | Rooms at the same time. |
| `SOULPANEL_ROOM_MB` | 100 | What a room passes on in its whole life, in MB. Then it ends. |
| `SOULPANEL_ROOM_KB_PER_SECOND` | 256 | How fast a room passes on after its burst, in KB a second. What is faster waits. |
| `SOULPANEL_ROOM_BURST_MB` | 4 | What a room passes on at full speed after a rest, in MB. |
| `SOULPANEL_ROOM_HOURS` | 24 | How long a room lives at most, in hours. |
| `SOULPANEL_EMPTY_MINUTES` | 15 | How long a room lives without a browser, in minutes. |
| `SOULPANEL_RETURN_SECONDS` | 60 | How long a room waits for its game server to come back, in seconds. |
| `SOULPANEL_ROOM_BROWSERS` | 8 | Browsers in one room at the same time, if its game server takes more than 8. |
| `SOULPANEL_ADDRESS_ROOMS` | 50 | Rooms from one address at the same time. |
| `SOULPANEL_ADDRESS_NEW_ROOMS` | 300 | New rooms from one address in an hour. |
| `SOULPANEL_ADDRESS_CONNECTIONS` | 128 | Connections from one address at the same time. |
| `SOULPANEL_ADDRESS_MISTAKES` | 60 | Mistakes of one address in an hour: a wrong or missing first message, a room that does not exist, being sent away by a game server, reading too slowly. Then it is not let in for a while. |
| `SOULPANEL_ADDRESS_DAY_MB` | 5000 | What the rooms of one address pass on in 24 hours, in MB. |
| `SOULPANEL_NETWORK_TIMES` | 4 | How many times the limits for one address (rooms, new rooms, connections, amount) hold for a whole /48 of IPv6, which can be all of one customer. 0: without a limit of its own. |
| `SOULPANEL_MORE_TIMES` | 10 | How many times the limits for one address hold for those in `SOULPANEL_MORE_FOR`. |
| `SOULPANEL_CONNECTIONS` | 5000 | Connections at the same time. |
| `SOULPANEL_MB_PER_SECOND` | 8 | How fast all rooms together pass on, in MB a second. What is faster waits. |
| `SOULPANEL_DAY_GB` | 50 | What all rooms together pass on in 24 hours, in GB. |
| `SOULPANEL_WAITING_KB` | 512 | What may wait to be sent over one connection, in KB. |
| `SOULPANEL_WAITING_MB` | 256 | What may wait in all connections together, in MB. One address gets a quarter of it at most. |
| `SOULPANEL_SLOW_SECONDS` | 30 | How long one message of at most 256 KB may take, in seconds. Then the connection ends. |
| `SOULPANEL_SILENT_SECONDS` | 90 | How long nothing may be heard, in seconds. Three times as often the service asks for a sign of life. |
| `SOULPANEL_FIRST_SECONDS` | 10 | How long a connection may take to say what it wants, in seconds. |

Not a setting: for each connection the system keeps up to 256 KB more, which counts for a container's limit of memory, too. In practice only connections that are read slowly get there.

**How large a machine?** One processor and 512 MB are enough for the defaults ([measured](#measured)); 768 MB leave room for attacks. Every connection needs an open file. The service raises its own limit as far as the system allows and says so if that is not enough.

## What the operator can do while it runs

There is no address and no password for operators, so nobody can attack one. Orders stand in a file named by `SOULPANEL_ORDERS`, one in each line:

```
# Remarks begin like this.
block 203.0.113.7          # no page, no connection; also 203.0.113.0/24 or 2001:db8::/32
end 9f3ac01b               # this room is ended and cannot be opened again
version-off 1              # an old main version of site and protocol
```

| | Program | Container |
|---|---|---|
| **Read the orders again** | `kill -HUP <process>` | `docker kill -s HUP <name>` |
| **List rooms in the log,** with addresses, age and amount | `kill -USR1 <process>` | `docker kill -s USR1 <name>` |
| **Stop** | `kill <process>` | `docker stop <name>` |

- Orders hold for those who are connected as well, and after a restart. Taking a line out takes the order back.
- A mistake in the file is said in the log with its line; the orders before stay in force. At the start it stops the service.
- `end` takes the name from the list, or **the first 23 letters behind the `#` of a link** that somebody reports. The rest of a link is secret and is refused, so that it does not lie around in this file.
- With Docker mount the **folder** of the file, read-only (`./orders:/orders:ro`). Of a single file the container keeps seeing the old one after many editors have saved.

**Blocking somebody:** let the service list the rooms (`USR1`), find the address in the log, write `block <address>` into the orders and let it read them again (`HUP`). Without the list: whoever reports a link gives you its beginning for `end`. For orders the example with Docker has two lines to switch on in `compose.yaml`; the file `orders/orders.txt` has to be there before the start.

**Updating:** `docker compose pull && docker compose up -d`, and the same without `pull` after building the image yourself. The plugin on the game servers need not be updated at the same time.

**Stopping:** the service tells both sides, which come back by themselves within seconds, with the same session and no new code. It needs less than 6 seconds to stop.

**Old main versions:** a main version of site and protocol is delivered for at least 12 months after the next one has come. It is switched off earlier only if it has a hole that cannot be closed. Whoever then opens an old link reads that the plugin has to be updated.

`/healthz` answers `ok`, `/version.json` names the version and the main versions it delivers.

## What to watch

| Look at | It is fine if | Otherwise |
|---|---|---|
| `https://<your domain>/healthz` | `ok`; a program that watches websites can ask for it every minute | `docker compose ps` and `docker compose logs` |
| the log: `docker compose logs soulpanel` | next to nothing stands there | `limits in the last minute: …` names the limit. Now and then is normal. If it goes on, list the rooms: one address with many is abuse, or a hosting company with many game servers, which belongs into `SOULPANEL_MORE_FOR` |
| `amount of the day` in such a line | it is not there | all rooms together have used up `SOULPANEL_DAY_GB`; raise it if your machine has the traffic |
| `no connection could be taken in` | it is not there | too many open files: raise the limit of the system |
| memory: `docker stats` | some 10 MB | up to `SOULPANEL_WAITING_MB` more is somebody who reads slowly on purpose, and goes away by itself |

Nothing has to be backed up: what the service knows is over with it. Only `compose.yaml`, `Caddyfile` and your orders are worth a copy.

## What is stored

Nothing on a disk. In memory:

| | For what | How long |
|---|---|---|
| Addresses of browsers and game servers; of IPv6 the first half | the connection, limits | while connected; their counters an hour, that of the amount 24 hours |
| Name of a room, checksum of its token | bring both sides together | while the room exists, 24 hours at most |
| Sealed messages | pass them on | until the other side has taken them, 30 seconds at most for each |
| Time and amount | limits | while the room exists; for an address 24 hours |

**The log** holds start and stop, warnings and once a minute how often limits were reached. It never holds tokens, links, addresses of pages or contents, and the beginning of the name of a room only in the list after `USR1`. **Addresses of visitors** stand in it only with `SOULPANEL_LOG_ADDRESSES=true` and after `USR1`. Whoever wants that deletes the log after 14 days at the latest, for instance with the journal of systemd: `MaxRetentionSec=14day` in `journald.conf` and `driver: journald` in `compose.yaml`; Docker's own log is limited by size only.

There are no cookies, no accounts, no analytics and nothing from other servers. A proxy may keep a log of its own: Caddy does not by itself, nginx does, so the example turns it off.

## What is limited, and what is not

Rooms, connections, amounts and speed are limited for each address, each room and altogether, so that the service is of no use as a tunnel for something else. Of IPv6 the first half (/64) counts as one address; one customer can have 65,536 of them, a /48, so all of a /48 together get four times what one address does (`SOULPANEL_NETWORK_TIMES`; 0 takes this limit away). Mistakes count for the /64 alone. Downloads of the website are not counted. **What remains:** whoever has ten addresses of IPv4, or three times a /48 of IPv6, can use up all rooms or the amount of a day with the usual settings. Nobody new gets in then; nothing can be read. IPv4 has no limit for whole networks, as many customers who do not know each other share one there. `kill -USR1` lists the rooms with their addresses, and `block 203.0.113.0/24` or `block 2001:db8::/48` in the orders keeps such a network out; against addresses from everywhere helps only what stands in front of the service.

## Measured

The program as `scripts/image.sh` builds it (one thread), driven by `crates/soulpanel-service/examples/load.rs` over the loopback of a shared machine with 16 threads. Its load was 23 to 40 during the runs, so times are upper bounds; a quiet machine has not been measured. The limits for one address were raised for it, in the last row nothing else.

| | |
|---|---|
| Size of the program, with the website | 2.6 MB |
| Memory without anybody | 2 MB |
| 500 rooms, each with a game server and a browser | 9 MB, about 14 KB for a room |
| In them 2,500 questions a second, 300 bytes there and 4 KB back | 15 % of one processor; answered after 0.3 ms (median), 1.4 ms (99 of 100) |
| The same, and 600 browsers from 600 addresses that read nothing while as much as possible is sent to them | 255 MB at most; the 500 rooms go on, none fails: 0.3 ms (median), 310 ms (99 of 100, the moment when 1,200 connections come at once). The slow ones are cut off after 30 to 45 s, or their game server when the memory is used up. Afterwards 7 MB |
