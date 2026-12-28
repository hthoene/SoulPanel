# Guide for operators

How to install SoulPanel, open it, and decide who may do what. Every command and setting is in the [reference](reference.md), the reasons are in the [specification](specification.md).

- [Install it](#install-it)
- [Open it](#open-it)
- [Change something](#change-something)
- [Who may do what](#who-may-do-what)
- [Guests](#guests-people-without-an-account)
- [Proposals](#proposals)
- [What gives power over the server](#what-gives-power-over-the-server)
- [The log, and taking something back](#the-log-and-taking-something-back)
- [Settings worth knowing](#settings-worth-knowing)
- [If something does not work](#if-something-does-not-work)

## Install it

1. Copy `soulpanel.soul` from the [releases](https://github.com/hthoene/SoulPanel/releases) into `plugins/` of a server with Soulshale 0.1.0-beta.41 or newer, and restart it. A native plugin is needed: there is no version for the sandbox, because plugins in it cannot connect to the outside.
2. `/soulpanel status` names the website and the plugins with pages.

The website is [editor.soulshale.org](https://editor.soulshale.org), which the people of Soulshale run. Your server connects to it only while a session is open, its link waits to be used, or a guest is awaited (24 hours after an invitation, `guests.wait-hours`), and [what it sees](hosting.md#what-is-stored) are addresses, times and amounts, not what you read or change. For [a website of your own](hosting.md) write its address into `plugins/soulpanel/config.toml`, then `/soulpanel reload`:

```toml
[site]
address = "https://panel.example.org"
```

**No port has to be open.** The game server connects to the website by itself. SoulPanel shows only plugins that [offer pages](for-developers.md); without one there is little to see.

## Open it

1. Type `/soulpanel` in the game and click the link. It counts for 10 minutes and for one browser.
2. The page shows a code of six digits. Type it in the game: `/soulpanel yes 482913`.
3. The page opens.

`/soulpanel shop` opens only the plugin `shop`, and `/soulpanel shop prices` only one page of it. Such a session reaches nothing else. On the console it is the same without the `/`.

> [!IMPORTANT]
> **Type only the code you see on your own screen.** Whoever asks you in the chat to type one wants to be let in with your rights. If a browser waits that is not yours, `/soulpanel no` ends the link.

`/soulpanel sessions` lists open sessions with their browsers, and `/soulpanel end` ends yours. A session ends by itself after 30 minutes without a click, and 30 minutes after you have left the game. In between you can read, but change nothing.

**On a computer that is not yours,** end the session and press **Forget this browser** on the page.

## Change something

What you type is collected at the bottom and saved together. The page says what became of each value:

| It says | It means |
|---|---|
| saved | it is on the disk of the server |
| a conflict | somebody changed the same value meanwhile, also by hand or by command. You see both and choose |
| refused | the plugin or your rights say no, with the reason beside the value |

Nothing of one save is half done: either the plugin takes all of its values or none.

## Who may do what

**Operators of level 4 may do everything** that their permission plugin does not deny, which is what `/op` gives. Nobody else may open the panel. For a small server that is all.

Others get a **role** from `plugins/soulpanel/roles.toml`. Three are ready:

| Role | May |
|---|---|
| `admin` | everything, with a question in the game for what gives power |
| `look` | see everything but what tells something about people |
| `propose` | see the same and propose changes |

The file has examples for moderators, an event team, a shop, a technician and trainees; take the `#` away to use one, and `/soulpanel reload`. A role is given with your permission plugin, together with the right to open the panel. With LuckPerms:

```text
/lp group moderator permission set soulpanel.use
/lp group moderator permission set soulpanel.role.moderator
```

Is something not as you want it? `/soulpanel roles moderator` lists what a role allows, and `/soulpanel test Mia edit.shop.prices` says who decides about one right of a player, and how. Single rights without a role work as well, and a `false` in the permission plugin always wins: [all of them](reference.md#permissions).

Taking a right away counts at once, also in an open session. A new right counts with the next link.

## Guests: people without an account

```text
/soulpanel invite Lena shop 3d
```

makes a link for Lena with the role `shop` for three days. Send it to her. She opens it and tells **you** the code she sees, and you type it. A guest never may more than you may at that moment.

`/soulpanel guests` lists them, `/soulpanel guest open Lena` makes a new link, and `/soulpanel guest remove Lena` ends it all at once. An invitation counts for 7 days at most, and the server waits 24 hours for the guest after each link.

## Proposals

Whoever may only propose saves as usual, with a sentence why. The change waits on the page **Proposals** for somebody who has the right `approve` and may make the change. They see the old, the proposed and the present value, and agree to all or to parts. `/soulpanel proposals` lists what waits. After 30 days a proposal is gone.

## What gives power over the server

Some values make the console run commands or give rights. For these the panel **asks in the game** before anything happens, with buttons for `/soulpanel allow` and `/soulpanel refuse`. No answer within 5 minutes means no.

- `power` in `[confirm]` says who is asked: whoever makes the change (`self`), somebody else in the game (`other`), or only the console (`console`).
- `power` in `[marks]` makes more values ask, and `locked` closes some to the browser for good: `locked = ["shop.settings.*"]`.
- Roles, guests and the settings of SoulPanel itself cannot be changed in the browser at all.

## The log, and taking something back

`/soulpanel log` shows what was changed, by whom and what became of it; `/soulpanel log Mia` only what concerns Mia. The page **Log** has the same.

`/soulpanel undo 42` takes the change with this number back, as does the button on the page. If somebody has changed the value since, it is a conflict and nothing is overwritten. That works for 14 days. A change without a number cannot be taken back, such as one of a password.

The files are in `plugins/soulpanel/log/`, for 90 days and 50 MB at most. **They have names of players and guests, their browsers and times, and you are responsible for them.** `days` in `[log]` keeps them shorter, and `values = false` leaves out what the values were.

**In an emergency** `/soulpanel stop` ends all sessions and lets nobody in, also after a restart, until somebody types `soulpanel start` on the console.

## Settings worth knowing

All are in `plugins/soulpanel/config.toml`, explained there and in the [reference](reference.md#settings).

| You want | Setting |
|---|---|
| operators to have no more than their permission plugin gives them | `operators = "none"` in `[rights]` |
| operators of a lower level to count | `operator-level` in `[rights]` |
| no guests | `enabled = false` in `[guests]` |
| a plugin not to be shown | `off = ["shop"]` in `[plugins]` |
| sessions to end sooner | `idle-minutes`, `most-hours`, `after-leaving-minutes` in `[sessions]` |
| no files up or down | `enabled = false` in `[files]` |

## If something does not work

| You see | Do this |
|---|---|
| “nobody can open the panel yet” on the console | `address` in `[site]` is empty. Write `https://editor.soulshale.org` there, or the address of your own website |
| `/soulpanel` says that the website cannot be reached | open the address in a browser on the same machine. For a certificate of your own name its file in `certificates` |
| `/soulpanel` says that the website lets in only game servers it knows, or does not know the token | whoever runs the website gives you a token. It stands as `token` below `[site]` in `config.toml`, then `/soulpanel reload` |
| the page does not open, or shows no code | the link is older than 10 minutes or was used: `/soulpanel` makes a new one |
| a plugin is missing | `/soulpanel status` lists those with pages. It offers none, needs another version of SoulPanel, is in `off`, or you may not see it: `/soulpanel test <you> see.<plugin>` |
| a page is empty and names permissions of the plugin | the plugin has rights of its own besides SoulPanel's; give yourself those too |

**What the website can see of all this,** and what it cannot, is in [Running the service](hosting.md#what-is-stored).
