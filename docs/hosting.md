# Running the service

The service delivers SoulPanel's website and passes sealed messages between browsers and game servers. It is one program without a database, a volume or accounts, and it cannot read what it passes on ([protocol](protocol.md), section 5). Most people use the hosted one, <https://editor.soulshale.org>, which is the default of the plugin; this page is for everybody who wants their own.

## The shortest way

You need a Linux machine that can be reached from the internet, with [Docker](https://docs.docker.com/engine/install/) (Compose 2.24 or newer), and a domain that leads to it: a record `A` for its IPv4 address, and `AAAA` if it has IPv6. The ports 80 and 443 are open and free.

```sh
mkdir soulpanel && cd soulpanel
curl -fO https://raw.githubusercontent.com/hthoene/SoulPanel/main/deploy/compose.yaml
nano .env
```

Into `.env` goes what is yours, and nothing else has to be changed:

```sh
DOMAIN=panel.example.org
SOULPANEL_OPERATOR="Your name
Your address
mail@example.org
The machine stands at: name of the company"
```

```sh
docker compose up -d
```

`https://<your domain>/healthz` answers `ok` after a moment: the certificate comes by itself. Then tell the game server, in `plugins/soulpanel/config.toml`: `address = "https://<your domain>"` below `[site]`, and `/soulpanel reload`. `/soulpanel` gives the first link, or says why the website cannot be reached.

**Update:** `docker compose up -d --pull always`. Your settings are in `.env` and stay.

| Something else | Go to |
|---|---|
| a web server runs on the machine already | [Behind a web server you have](#behind-a-web-server-you-have) |
| Cloudflare stands in front | [Behind Cloudflare](#behind-cloudflare) |
| not everybody shall get in | [Only for some people](#only-for-some-people) |
| only to try it, or to use it alone | [Without Docker](#without-docker-on-ones-own-computer) |
| it does not answer | `docker compose logs` says why. Mostly the domain does not lead there yet, or port 80 is closed |
| to block somebody, or see what goes on | [What the operator can do](#what-the-operator-can-do-while-it-runs) and [What to watch](#what-to-watch) |

All settings with their defaults are in [`deploy/.env.example`](../deploy/.env.example), which can be copied to `.env`, and [below](#settings).

**IPv6:** visitors who come by it count as one address together, because Docker hands them on that way. With `IPV6=true` in `.env` they are told apart; it needs Docker 27 or newer and `docker compose down` once before the next start.

### Build it yourself

Nobody has to: the image is at `ghcr.io/hthoene/soulpanel`. If you have changed something, on a computer with Rust, Node.js 24 and Python 3 with pip, in a copy of this repository:

```sh
scripts/image.sh                         # with docker, podman or buildah; for x86-64 and ARM
docker save ghcr.io/hthoene/soulpanel:0 | ssh <your machine> docker load
```

The image is for the kind of processor it was built on. Its name is the one in the Compose files, so `docker compose up -d` takes the image that is there. To update, build again and leave out `--pull always`.

## Behind a web server you have

The second Compose file has only the service. It can be reached from this machine alone, at `127.0.0.1:8080`, and works without any `.env`:

```sh
mkdir soulpanel && cd soulpanel
curl -f -o compose.yaml https://raw.githubusercontent.com/hthoene/SoulPanel/main/deploy/compose.behind-proxy.yaml
docker compose up -d
```

`SOULPANEL_OPERATOR` belongs into `.env` as above. `ADDRESS` and `PORT` there change where the service is found.

| Your web server | What it needs |
|---|---|
| **nginx** | [`deploy/nginx.conf`](../deploy/nginx.conf), with your domain and certificate |
| **Caddy** | `reverse_proxy 127.0.0.1:8080` in the block of your domain, as in [`deploy/Caddyfile`](../deploy/Caddyfile) |
| **Nginx Proxy Manager** | a proxy host for your domain to `soulpanel`, port `8080`, with *Websockets Support* and a certificate. In the field for its own nginx settings: `proxy_read_timeout 120s;` |
| **Traefik** | the labels below |

**If the web server runs in a container itself,** it cannot reach `127.0.0.1` of the machine, but the service by its name, `soulpanel:8080`, in the network `soulpanel`. In the Compose file of the web server:

```yaml
services:
  <your web server>:
    networks: [default, soulpanel]
networks:
  soulpanel:
    external: true
```

Traefik finds the service by labels. They go into a file `compose.override.yaml` beside `compose.yaml`, which Compose reads by itself and an update leaves alone:

```yaml
services:
  soulpanel:
    labels:
      traefik.enable: "true"
      traefik.docker.network: soulpanel
      traefik.http.routers.soulpanel.rule: Host(`panel.example.org`)
      traefik.http.routers.soulpanel.entrypoints: websecure
      traefik.http.routers.soulpanel.tls.certresolver: <yours>
      traefik.http.services.soulpanel.loadbalancer.server.port: "8080"
```

nginx and Caddy are tried with these files before each release; the lines for Nginx Proxy Manager and Traefik follow their documentation and have not been tried. Whatever it is, it has to

- pass on WebSockets at `/ws` and wait at least 90 seconds for the next message,
- keep the header `Host` as the browser sent it, with the port if there is one. The service lets only its own page connect and compares the two,
- **replace** `X-Forwarded-For` with the visitor's address, or add it at the end.

The service believes this header from everybody in its own network, which are this machine and containers you have put there. A web server elsewhere is named in `SOULPANEL_TRUSTED_PROXIES`. Name only proxies: whoever is in the list can pretend to be anybody.

## Behind Cloudflare

Two things stand in front of the service then: Cloudflare, and your web server. Cloudflare names the visitor in the header `CF-Connecting-IP`. Your web server hands this on in `X-Forwarded-For`, with whoever has called it at the end, and the service takes **the last address that it does not trust:** the visitor's if Cloudflare has called, else that of the caller, whatever they have written into their headers. So only the service has to know Cloudflare's addresses, in `.env`:

```sh
echo "SOULPANEL_TRUSTED_PROXIES=$(echo $(curl -s https://www.cloudflare.com/ips-v4) $(curl -s https://www.cloudflare.com/ips-v6))" >> .env
docker compose up -d
```

A web server on the same machine needs no name there, since it is in the service's network. **If it runs on another machine, its own address has to be in the list as well**, separated by a space, such as `10.0.0.5`: without it the service takes the web server for the visitor, all visitors count as one address, and a few wrong passwords lock everybody out. What the web server has to do is one line:

| Your web server | In the block of this one domain |
|---|---|
| **Caddy** | `header_up X-Forwarded-For "{header.CF-Connecting-IP}, {remote_host}"` in `reverse_proxy`, as in [`deploy/Caddyfile.behind-cloudflare`](../deploy/Caddyfile.behind-cloudflare) |
| **nginx** | `proxy_set_header X-Forwarded-For "$http_cf_connecting_ip, $remote_addr";` instead of the one with `$remote_addr` alone |

Your other sites and global options stay as they are. Without this line all visitors have the addresses of Cloudflare, share their limits and are blocked together. Do not hand on the `X-Forwarded-For` that comes from Cloudflare instead (`trusted_proxies` of Caddy, `$proxy_add_x_forwarded_for` of nginx): its beginning is written by the visitor, and a program that runs at Cloudflare itself could pretend to be anybody with it.

**Look whether it is right:** open a session, `docker compose kill -s USR1 soulpanel`, and `docker compose logs --tail 20 soulpanel` lists it with the address of the game server, which has to be the real one.

**The ports 80 and 443 may stay open for others than Cloudflare,** such as for your other sites. Whoever calls your web server past Cloudflare counts with the address they call from, whatever they write into their headers, so they can neither pretend to be somebody else nor get anybody locked out. A firewall that lets in only Cloudflare is a second line of defence: a flood of requests then cannot go past Cloudflare's protection. It is for the whole machine, so it needs all its sites to be behind Cloudflare.

Cloudflare can change pages on their way. The service forbids it with `Cache-Control: no-transform`, which its e-mail obfuscation keeps to, and its policy lets no foreign script run. Set it up so that it does not try, for this one name:

| At Cloudflare | Set to | Else |
|---|---|---|
| SSL/TLS | Full (strict) | the way to your machine is not encrypted, or not checked |
| WebSockets (Network) | on | no session begins |
| Bot Fight Mode, Browser Integrity Check, Under Attack Mode, challenges | off | game servers are no browsers and cannot answer a challenge, so `/soulpanel` says that the website cannot be reached. Challenges also load scripts and set cookies; the page about privacy names only one of those, which expires after 30 minutes |
| Web Analytics (automatic), Zaraz, Rocket Loader, Email Address Obfuscation | off | scripts are put into the page, which the browser then refuses, or the mail address of the operator cannot be read |
| Network Error Logging (Network) | off | browsers send a report to `a.nel.cloudflare.com` when a connection fails, which the page about privacy does not say. It is off once no answer has a header `NEL` any more |
| Cache | nothing to do; no rule "Cache Everything" | the page is kept, and after an update or with a password the wrong one is delivered |

Cloudflare ends a WebSocket on which nothing was said for a while; the service says something every 30 seconds. Now and then it ends one all the same, and both sides come back by themselves. Tried through Cloudflare and Caddy: game server and browsers stayed connected for 17 minutes without a word, and came back a second after a cut. What Cloudflare sees is what the service sees: addresses, times and amounts, but no contents. It belongs into `SOULPANEL_OPERATOR` and onto [the page about privacy](#the-page-about-privacy).

## Only for some people

By default everybody who knows the address can use the service, for servers of their own. Two lines in `.env` close it, for a trial or for good:

```sh
SOULPANEL_PASSWORD='a password of 8 letters or more'
SOULPANEL_TOKEN=<the output of: openssl rand -hex 24>
```

- **Browsers** get a page that asks for the password. Then they have a cookie for 30 days, and the link that was clicked goes on. Without it there is neither the panel nor a connection. The page about privacy can be read by everybody.
- **Game servers** cannot type. They show the token, which stands in `plugins/soulpanel/config.toml` as `token` below `[site]`; then `/soulpanel reload`. Without the right one `/soulpanel` and the console say so. A plugin that is too old for tokens says `401 Unauthorized`.
- **Several tokens** have commas between them. With one for each server, one of them can be taken back.
- **The token alone,** without a password, lets only your game servers open sessions, and whoever gets a link from them needs no password.
- **Wrong attempts** are limited for each address (`SOULPANEL_ADDRESS_GUESSES`), browsers and game servers together. Neither password nor token is ever written into the log.
- **After a new password** the cookies of the old one are worth nothing, and after a change of the tokens as well: everybody types the password again. Whoever has the page open loads it again. After a new token sessions of servers with the old one end.
- **Many people behind one address,** such as game servers of a hosting company, share its wrong attempts: one of them can keep the others from connecting anew for a while. Those who are connected stay. `SOULPANEL_MORE_FOR` gives such an address ten times as many.
- **In files** instead, such as with Docker's secrets: `SOULPANEL_PASSWORD_FILE` and `SOULPANEL_TOKEN_FILE`. The service runs as user 65532, who has to be able to read them.
- **To open it for everybody** take both lines out and start it again. Whoever has the page open goes on, and a token game servers still send is ignored.
- `/healthz` and `/version.json` stay open. Give out password and token only over HTTPS addresses: over `http://` both could be read on the way.

With the password there is **one cookie,** which the page about privacy names; see [there](#the-page-about-privacy).

## Without Docker, on one's own computer

`scripts/image.sh` also leaves the program as a single file for each kind of processor in `target/image/`. It runs on any Linux without anything else: `SOULPANEL_LISTEN=127.0.0.1:8080 ./soulpanel-service-amd64`. Browsers allow the encryption only with HTTPS or on `localhost`, so `http://localhost:8080` works, also through an SSH tunnel, and `http://192.0.2.7:8080` does not.

## The page about privacy

The website has a page `privacy.html`, linked before a session begins. It says what the service stores and for how long, as in [What is stored](#what-is-stored). **Whoever runs the service is responsible for it and fills in who they are,** in `SOULPANEL_OPERATOR`: name, postal address, a way to reach them such as a mail address, and the company at which the machine stands. Every line there is a line on the page. Without it the page says that nobody has written it down.

Then look whether the rest is true for you:

- **Addresses in the log** are off by default. If you switch them on, delete the log [after 14 days](#what-is-stored).
- **Something in front of the service,** such as a proxy with a log, a protection against attacks or a content delivery network, sees addresses as well. The files in `deploy/` keep no such log. Whatever else you use belongs on the page.
- **Cookies:** the page names one a company such as Cloudflare may set to tell people from programs, and with [a password](#only-for-some-people) that of the password as well. Whatever else in front of the service sets some belongs on the page.
- **Another text:** take the website out of the program (`site/dist` after `npm run build` in `site/`), put it into a folder `1` below the one `SOULPANEL_SITE` names, and change `1/privacy.html` there. After an update it has to be done again.

This is no legal advice.

## Settings

Environment variables, all with a default; with Docker Compose they stand in `.env`. A wrong value is named and stops the start. `soulpanel-service --help` prints the same table.

| Variable | Default | |
|---|---|---|
| `SOULPANEL_OPERATOR` | nobody | Who runs the service, for the page `privacy.html`: name, address, a way to reach them, and which company the machine stands at. Lines are kept. |
| `SOULPANEL_PASSWORD` | none | A password, of 8 letters or more: browsers get the page only after it was typed. It needs `SOULPANEL_TOKEN` as well. |
| `SOULPANEL_PASSWORD_FILE` | none | A file with the password, instead of `SOULPANEL_PASSWORD`. |
| `SOULPANEL_TOKEN` | none | What a game server has to have as `site.token` in its settings: 20 letters or more, without spaces. Several are divided by commas, such as one for each server. |
| `SOULPANEL_TOKEN_FILE` | none | A file with the tokens, instead of `SOULPANEL_TOKEN`. |
| `SOULPANEL_TRUSTED_PROXIES` | nobody | Addresses of proxies in front of the service, such as `127.0.0.1, 10.0.0.0/8`. Only from them is the visitor's address taken from `X-Forwarded-For`: the last one there that is not in this list. |
| `SOULPANEL_ORDERS` | none | The file with the operator's orders. It is read at the start and after the signal HUP. |
| `SOULPANEL_LOG_ADDRESSES` | false | Whether messages about limits name addresses. If so, delete the log after 14 days. |
| `SOULPANEL_LISTEN` | 0.0.0.0:8080 | Address and port to listen at. `[::]:8080` takes IPv6 as well. With Docker Compose leave it as it is. |
| `SOULPANEL_ORIGINS` | none | Origins of other pages that may connect, such as `https://panel.example.org`. The service's own page always may. |
| `SOULPANEL_MORE_FOR` | nobody | Addresses that get more, such as those of hosting companies, where many game servers share one. |
| `SOULPANEL_SITE` | the one in the program | A folder with another website, with one folder for each main version. |
| `SOULPANEL_ROOMS` | 1000 | Rooms at the same time. |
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
| `SOULPANEL_ADDRESS_GUESSES` | 20 | Wrong passwords and tokens of one address in an hour. Then right ones are refused as well for a while. |
| `SOULPANEL_ADDRESS_DAY_MB` | 5000 | What the rooms of one address pass on in 24 hours, in MB. |
| `SOULPANEL_NETWORK_TIMES` | 4 | How many times the limits for one address (rooms, new rooms, connections, amount, wrong passwords) hold for a whole /48 of IPv6, which can be all of one customer. 0: without a limit of its own. |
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

| | Program | Docker Compose |
|---|---|---|
| **Read the orders again** | `kill -HUP <process>` | `docker compose kill -s HUP soulpanel` |
| **List rooms in the log,** with addresses, age and amount | `kill -USR1 <process>` | `docker compose kill -s USR1 soulpanel` |
| **Stop** | `kill <process>` | `docker compose stop` |

- Orders hold for those who are connected as well, and after a restart. Taking a line out takes the order back.
- A mistake in the file is said in the log with its line; the orders before stay in force. At the start it stops the service.
- `end` takes the name from the list, or **the first 23 letters behind the `#` of a link** that somebody reports. The rest of a link is secret and is refused, so that it does not lie around in this file.
- **With Docker Compose** the folder `orders/` beside `compose.yaml` is `/orders/` for the service. Copy [`deploy/orders.example.txt`](../deploy/orders.example.txt) there as `orders.txt` and write `SOULPANEL_ORDERS=/orders/orders.txt` into `.env`. The file has to be there before the start. With `docker run` mount the folder, not the file: of a single file the container keeps seeing the old one after many editors have saved.

**Blocking somebody:** let the service list the rooms (`USR1`), find the address in the log, write `block <address>` into the orders and let it read them again (`HUP`). Without the list: whoever reports a link gives you its beginning for `end`.

**Updating:** `docker compose up -d --pull always`. It follows the main version, as the Compose files name it; `IMAGE=ghcr.io/hthoene/soulpanel:<version>` in `.env` stays at one. If a new version brings another Compose file, fetch it as at the first time: what is yours is in `.env`. The plugin on the game servers need not be updated at the same time.

**Checking where the image comes from:** from 0.2.1 on, each image carries a signed statement of GitHub which run of the workflow in this repository published it. [GitHub's program `gh`](https://cli.github.com), logged in with any account, checks it, also for the tag `:0` and for both architectures:

```
gh attestation verify oci://ghcr.io/hthoene/soulpanel:0.2.1 --repo hthoene/SoulPanel
```

**Stopping:** the service tells both sides, which come back by themselves within seconds, with the same session and no new code. It needs less than 6 seconds to stop.

**Old main versions:** a main version of site and protocol is delivered for at least 12 months after the next one has come. It is switched off earlier only if it has a hole that cannot be closed. Whoever then opens an old link reads that the plugin has to be updated.

`/healthz` answers `ok`, `soulpanel-service --healthy` asks for it from inside a container (`docker compose ps` shows the result), `/version.json` names the version and the main versions it delivers.

## What to watch

| Look at | It is fine if | Otherwise |
|---|---|---|
| `https://<your domain>/healthz` | `ok`; a program that watches websites can ask for it every minute | `docker compose ps` and `docker compose logs` |
| the log: `docker compose logs soulpanel` | next to nothing stands there | `limits in the last minute: …` names the limit. Now and then is normal. If it goes on, list the rooms: one address with many is abuse, or a hosting company with many game servers, which belongs into `SOULPANEL_MORE_FOR` |
| `wrong password`, `wrong token` in such a line | it is not there | somebody guesses, or a server has an old token. `SOULPANEL_LOG_ADDRESSES=true` names the address |
| `amount of the day` in such a line | it is not there | all rooms together have used up `SOULPANEL_DAY_GB`; raise it if your machine has the traffic |
| `no connection could be taken in` | it is not there | too many open files: raise the limit of the system |
| memory: `docker stats` | some 10 MB | up to `SOULPANEL_WAITING_MB` more is somebody who reads slowly on purpose, and goes away by itself |

Nothing has to be backed up: what the service knows is over with it. Only `.env` and your orders are worth a copy.

## What is stored

Nothing on a disk. In memory:

| | For what | How long |
|---|---|---|
| Addresses of browsers and game servers; of IPv6 the first half | the connection, limits | while connected; their counters an hour, that of the amount 24 hours |
| Name of a room, checksum of its token | bring both sides together | while the room exists, 24 hours at most |
| Sealed messages | pass them on | until the other side has taken them, 30 seconds at most for each |
| Time and amount | limits | while the room exists; for an address 24 hours |

**The log** holds start and stop, warnings and once a minute how often limits were reached. It never holds tokens, links, addresses of pages or contents, and the beginning of the name of a room only in the list after `USR1`. **Addresses of visitors** stand in it only with `SOULPANEL_LOG_ADDRESSES=true` and after `USR1`. Whoever wants that deletes the log after 14 days at the latest, for instance with the journal of systemd: `MaxRetentionSec=14day` in `journald.conf` and in a `compose.override.yaml` the service's `logging: !override { driver: journald }`; Docker's own log is limited by size only.

There are no cookies (but one with a [password](#only-for-some-people)), no accounts, no analytics and nothing from other servers. A proxy may keep a log of its own: Caddy does not by itself, nginx does, so the example turns it off.

## What is limited, and what is not

Rooms, connections, amounts and speed are limited for each address, each room and altogether, so that the service is of no use as a tunnel for something else. Of IPv6 the first half (/64) counts as one address; one customer can have 65,536 of them, a /48, so all of a /48 together get four times what one address does (`SOULPANEL_NETWORK_TIMES`; 0 takes this limit away). Mistakes count for the /64 alone. Downloads of the website are not counted. **The less is left, the less one address gets:** a tenth of the rooms and of the amount of a day that are left, a twentieth of the connections, and always 2 rooms, 16 connections and the amount of one room (four times that for a /48, `SOULPANEL_MORE_TIMES` as much for addresses in `SOULPANEL_MORE_FOR`). So a few addresses cannot take everything. **What remains:** whoever has very many of them, a hundred of IPv4 or a dozen times a /48 of IPv6, can. Nobody new gets in then; nothing can be read. IPv4 has no limit for whole networks, as many customers who do not know each other share one there. `kill -USR1` lists the rooms with their addresses, and `block 203.0.113.0/24` or `block 2001:db8::/48` in the orders keeps such a network out; against addresses from everywhere helps only what stands in front of the service.

## Measured

The program (one thread), driven by `crates/soulpanel-service/examples/load.rs` over the loopback of a shared machine with 16 threads. Its load was 23 to 40 during the runs, so times are upper bounds; a quiet machine has not been measured. The limits for one address were raised for it, in the last row nothing else.

| | |
|---|---|
| Size of the program, with the website | 3.7 MB, packed as an image 1.4 MB |
| Memory without anybody | 2 MB |
| 500 rooms, each with a game server and a browser | 9 MB, about 14 KB for a room |
| In them 2,500 questions a second, 300 bytes there and 4 KB back | 15 % of one processor; answered after 0.3 ms (median), 1.4 ms (99 of 100) |
| The same, and 600 browsers from 600 addresses that read nothing while as much as possible is sent to them | 255 MB at most; the 500 rooms go on, none fails: 0.3 ms (median), 310 ms (99 of 100, the moment when 1,200 connections come at once). The slow ones are cut off after 30 to 45 s, or their game server when the memory is used up. Afterwards 7 MB |
