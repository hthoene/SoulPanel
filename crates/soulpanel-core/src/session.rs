//! One session: its link, the browser behind it, and when it ends. It does no waiting and starts no
//! thread; each call answers what is to be done.

use std::collections::BTreeMap;
use std::fmt;
use std::sync::Arc;
use std::time::{Duration, Instant};

use soulkit::message::{Message, Tone};
use soulkit_api::sdk::calls::Data;
use soulkit_api::{Reason, Refused};
use soulpanel_wire::door::{At, Typed};
use soulpanel_wire::news::{Details, End};
use soulpanel_wire::relay::{About, FromHost, ToHost};
use soulpanel_wire::{Host, Invitation, Step};

use crate::data::{plain, sent, text};
use crate::desk::{Desk, Owner, Scope, Way};
use crate::kept::Kept;
use crate::limit::Bucket;
use crate::{Shared, digest_name};

/// What this plugin can do beyond the first version of the messages.
pub const CAN: [&str; 14] = [
    "do-1",
    "do-2",
    "file-1",
    "find-1",
    "guests-1",
    "language-1",
    "log-1",
    "log-2",
    "proposals-1",
    "read-1",
    "read-2",
    "sessions-1",
    "settings-1",
    "undo-1",
];

/// How often the server is asked whether somebody who is out of the game could come back.
const AWAY: Duration = Duration::from_secs(5);

/// How long a browser has to greet.
const GREETING: Duration = Duration::from_secs(10);
/// Shorter breaks of its connection are not worth a word in the game.
const BREAK: Duration = Duration::from_secs(10);
/// Questions at once, and in a second for longer.
const QUESTIONS: (f64, f64) = (60.0, 20.0);
/// Lines in the game and on the console about browsers that are not in: at once, and in a second.
const LINES: (f64, f64) = (8.0, 0.05);
/// Questions that wait for a plugin at the same time.
const MOST_ASKED: usize = 32;

/// What is to be done now, in this order.
#[derive(Debug, PartialEq)]
pub enum Do {
    /// Send this to the service.
    Send(Vec<u8>),
    /// Let [`Desk::answer`] answer this beside everything else, and give it to
    /// [`Session::answered`].
    Answer(Ticket, Data),
    /// The same with [`Desk::save`], on a thread of its own.
    Save(Ticket, Data),
    /// The same with [`Desk::saved`].
    Saved(Ticket, Data),
    /// Let [`Desk::refresh`] find out whether open pages have changed, beside everything else.
    Look,
    /// It is over. What stands before still has to reach the browser.
    End(Over),
    /// It goes on after a restart: the connection ends without a word, and its browser comes back.
    Rest,
}

/// Where an answer belongs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Ticket {
    /// Which of the connections of the browser has asked.
    opened: u32,
    number: u32,
}

/// Why a session is over.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Over {
    /// Nobody has used the link in time.
    Expired,
    /// Three wrong codes.
    WrongCodes,
    /// Ended in the browser.
    Browser,
    /// Ended in the game, by whomever.
    Game,
    /// Nobody has used the page for too long.
    Idle,
    /// It was open for as long as one may be.
    Long,
    /// Its person has left the game, and so long ago.
    Left,
    /// Its person may do nothing here any more.
    Rights,
    /// The invitation of this guest has ended or was taken back.
    Uninvited,
    /// The plugin stops or is loaded anew.
    Stopping,
}

impl Over {
    const fn reason(self) -> End {
        match self {
            Self::Expired => End::Expired,
            Self::WrongCodes => End::Refused,
            Self::Browser => End::Here,
            Self::Idle => End::Idle,
            Self::Stopping => End::Stopping,
            Self::Game | Self::Long | Self::Left | Self::Rights | Self::Uninvited => End::Game,
        }
    }

    /// The same for the log.
    const fn says(self) -> &'static str {
        match self {
            Self::Expired => "nobody came in time",
            Self::WrongCodes => "ended after three wrong codes",
            Self::Browser => "ended in the browser",
            Self::Game => "ended in the game",
            Self::Idle => "ended, nobody used it",
            Self::Long => "ended, it was open for long enough",
            Self::Left => "ended, its player has left the game",
            Self::Rights => "ended, its rights are gone",
            Self::Uninvited => "ended, the invitation is over",
            Self::Stopping => "ended, the plugin stops",
        }
    }

    /// The text for its person. What they have done themselves needs none.
    fn message(self) -> Option<Message> {
        let key = match self {
            Self::Expired => "over.expired",
            Self::WrongCodes => "over.wrong-codes",
            Self::Browser => "over.browser",
            Self::Idle => "over.idle",
            Self::Long => "over.long",
            Self::Rights => "over.rights",
            Self::Stopping => "over.stopping",
            Self::Game | Self::Left | Self::Uninvited => return None,
        };
        Some(Message::new(key))
    }

    /// The same about a guest, for whoever has invited them.
    fn of_guest(self, name: &str) -> Option<Message> {
        let key = match self {
            Self::Game | Self::Stopping | Self::Left => return None,
            Self::Expired => "guest.expired",
            Self::WrongCodes => "guest.wrong-codes",
            Self::Uninvited => "guest.uninvited",
            Self::Browser | Self::Idle | Self::Long | Self::Rights => "guest.over",
        };
        Some(Message::new(key).arg(name))
    }
}

/// The browser of a session, for lists.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Browser {
    /// How it calls itself.
    pub name: String,
    /// The first letters of the checksum of its key, by which two with the same name are told apart.
    pub sign: String,
    /// Whether it is connected now.
    pub is_here: bool,
}

/// A session.
pub struct Session {
    shared: Arc<Shared>,
    host: Host,
    desk: Arc<Desk>,
    /// When it began, in seconds since 1970, and how long that was before `since`.
    began: u64,
    older: Duration,
    since: Instant,
    /// When something was asked last.
    used: Instant,
    /// When open pages were read last.
    looked: Instant,
    /// The browser that was let in, and how often it has connected.
    browser: Option<Browser>,
    opened: u32,
    at: Option<At>,
    /// Since when it is not connected.
    gone: Option<Instant>,
    /// Browsers that have not greeted yet, and since when they are there.
    silent: BTreeMap<At, Instant>,
    /// Since when its person is out of the game.
    left: Option<Instant>,
    /// When the server was asked last whether they could come back.
    checked: Instant,
    /// When the invitation of a guest ends.
    until: Option<Instant>,
    questions: Bucket,
    /// Whoever has found a link can connect as often as they want, and must not fill the chat.
    lines: Bucket,
    asked: usize,
    /// Of what was written down last.
    stamp: Option<Stamp>,
    is_over: bool,
}

type Stamp = (bool, (u64, bool, Option<bool>));

impl fmt::Debug for Session {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Nothing of the link, which is as good as a key until it is used.
        f.debug_struct("Session")
            .field("desk", &self.desk)
            .finish_non_exhaustive()
    }
}

impl Session {
    /// A new one with a link nobody has used. `way` brings news back to
    /// [`tell`](Self::tell), from any thread.
    pub fn new(
        shared: Arc<Shared>,
        number: u32,
        owner: Owner,
        scope: Scope,
        way: Way,
        now: Instant,
    ) -> Result<Self, soulpanel_wire::Refused> {
        let invitation = Invitation::new(&ring::rand::SystemRandom::new())?;
        let host = Host::new(invitation, None, env!("CARGO_PKG_VERSION"), &CAN);
        let desk = Desk::new(Arc::clone(&shared), number, owner, scope, way);
        Ok(Self::with(shared, host, desk, now))
    }

    /// Those from before the last start that go on, as [`with_kept`](Self::with_kept) needs them.
    /// What has become too old or was opened with other roles does not.
    pub fn kept(shared: &Shared) -> std::io::Result<Vec<Kept>> {
        let all = shared.disk.sessions.take()?;
        let settings = shared.settings.get().sessions.clone();
        let longest = u64::from(settings.most_hours) * 3600;
        let roles = shared.roles().digest();
        let is_good = |kept: &Kept| {
            let guest = kept.owner.guest.as_ref();
            let is_invited = guest.is_none_or(|guest| shared.guests.get(&guest.name).is_some());
            // One that still waits has a time of its own.
            let is_new =
                kept.browser.is_none() || kept.since.saturating_add(longest) > crate::now();
            kept.roles == roles && is_invited && is_new
        };
        let all = all.iter().filter_map(Kept::read);
        Ok(all
            .filter(|kept| settings.survive_restart && is_good(kept))
            .collect())
    }

    /// One of them goes on. Nobody is in the game yet, except the console.
    pub fn with_kept(shared: Arc<Shared>, kept: Kept, way: Way, now: Instant) -> Self {
        let key = kept.browser.as_ref().map(|(key, _)| *key);
        let host = Host::new(kept.invitation, key, env!("CARGO_PKG_VERSION"), &CAN);
        let is_player = kept.owner.player().is_some();
        let desk = Desk::new(
            Arc::clone(&shared),
            kept.number,
            kept.owner,
            kept.scope,
            way,
        );
        desk.go_on(kept.known);
        let mut session = Self::with(shared, host, desk, now);
        session.began = kept.since;
        session.older = Duration::from_secs(crate::now().saturating_sub(kept.since));
        session.browser = kept.browser.map(|(key, name)| Browser {
            name,
            sign: digest_name(&key.0),
            is_here: false,
        });
        session.gone = Some(now);
        session.left = is_player.then_some(now);
        session
    }

    fn with(shared: Arc<Shared>, host: Host, desk: Desk, now: Instant) -> Self {
        let guest = desk.owner().guest.as_ref();
        let invited = guest.map(|guest| shared.guests.get(&guest.name));
        let until = invited.map(|invited| {
            let left = invited.map_or(0, |invited| invited.until.saturating_sub(crate::now()));
            now + Duration::from_secs(left)
        });
        Self {
            shared,
            host,
            desk: Arc::new(desk),
            began: crate::now(),
            older: Duration::ZERO,
            since: now,
            used: now,
            looked: now,
            checked: now,
            browser: None,
            opened: 0,
            at: None,
            gone: None,
            silent: BTreeMap::new(),
            left: None,
            until,
            questions: Bucket::new(QUESTIONS.0, QUESTIONS.1, now),
            lines: Bucket::new(LINES.0, LINES.1, now),
            asked: 0,
            stamp: None,
            is_over: false,
        }
    }

    /// Writes down what it needs to go on after a restart, if that is different by now.
    pub fn keep(&mut self) {
        let inside = self.host.inside();
        let is_kept = self.shared.settings.get().sessions.survive_restart && !self.is_over;
        // The link of a guest may be on its way to them for a day.
        if !is_kept || inside.is_none() && self.desk.owner().guest.is_none() {
            return;
        }
        let stamp = Some((inside.is_some(), self.desk.stamp()));
        if self.stamp == stamp {
            return;
        }
        let random = ring::rand::SystemRandom::new();
        let Ok(invitation) = Invitation::read(&self.host.invitation().write(), &random) else {
            return;
        };
        let name = self.browser.as_ref().map(|browser| browser.name.clone());
        let kept = Kept {
            number: self.desk.number,
            owner: self.desk.owner().clone(),
            scope: self.desk.scope.clone(),
            invitation,
            browser: inside.map(|key| (key, name.unwrap_or_default())),
            since: self.began,
            known: self.desk.known(),
            roles: self.desk.roles_digest(),
        };
        self.write(Some(kept.write()));
        self.stamp = stamp;
    }

    fn write(&self, kept: Option<serde_json::Value>) {
        if let Err(error) = self.shared.disk.sessions.keep(self.desk.number, kept) {
            let line = format!("sessions.json cannot be written: {error}");
            self.shared.server.warn(&line);
        }
    }

    /// The server stops: it is over, or it goes on after the restart.
    pub fn stops(&mut self) -> Vec<Do> {
        self.keep();
        if self.stamp.is_none() || self.is_over {
            return self.end(Over::Stopping);
        }
        self.is_over = true;
        self.desk.close();
        self.shared.questions.end(self.desk.number);
        vec![Do::Rest]
    }

    /// When it began, in seconds since 1970.
    pub const fn began(&self) -> u64 {
        self.began
    }

    /// What answers its questions.
    pub const fn desk(&self) -> &Arc<Desk> {
        &self.desk
    }

    /// Its browser, once one is in.
    pub fn browser(&self) -> Option<Browser> {
        let is_here = self.at.is_some();
        self.browser
            .clone()
            .map(|browser| Browser { is_here, ..browser })
    }

    /// The part of the link behind the `#`.
    pub fn link(&self) -> String {
        self.host.invitation().link().to_string()
    }

    /// The first message of a new connection to the service.
    pub fn hello(&self) -> Vec<u8> {
        FromHost::Open(self.host.invitation().token().clone(), About::default()).write()
    }

    /// The service has said something. `None`: it breaks the protocol, so the connection has to end.
    pub fn heard(&mut self, message: &[u8], now: Instant) -> Option<Vec<Do>> {
        let steps = match ToHost::read(message).ok()? {
            Some(ToHost::Here(about)) => {
                self.host.passes(about.message);
                Vec::new()
            }
            Some(ToHost::Came(at)) => {
                self.silent.insert(at, now);
                self.host.came(at)
            }
            Some(ToHost::Left(at)) => {
                self.gone(at, now);
                self.host.left(at);
                Vec::new()
            }
            Some(ToHost::Pass(at, sealed)) => self.host.receive(at, sealed.to_vec(), |_| false),
            None => Vec::new(),
        };
        Some(self.carry_out(steps, now))
    }

    /// The connection to the service is gone.
    pub fn cut(&mut self, now: Instant) {
        self.host.cut();
        self.silent.clear();
        if let Some(at) = self.at {
            self.gone(at, now);
        }
    }

    fn gone(&mut self, at: At, now: Instant) {
        self.silent.remove(&at);
        if self.at == Some(at) {
            self.at = None;
            self.gone = Some(now);
        }
    }

    /// Whether a browser that waits here is shown this code.
    pub fn shows(&self, code: &str) -> bool {
        self.host.shows(code)
    }

    /// Somebody has typed a code in the game.
    pub fn typed(&mut self, code: &str, now: Instant) -> (Typed, Vec<Do>) {
        let (typed, steps) = self.host.typed(code);
        let mut all = self.carry_out(steps, now);
        if typed == (Typed::Wrong { left: 0 }) {
            all.extend(self.end(Over::WrongCodes));
        }
        (typed, all)
    }

    /// The answer to a question is there.
    pub fn answered(&mut self, ticket: Ticket, answer: &Data, now: Instant) -> Vec<Do> {
        self.asked = self.asked.saturating_sub(1);
        // The connection that has asked may be gone; its keys as well.
        if ticket.opened == self.opened {
            self.answer(ticket.number, answer, now)
        } else {
            Vec::new()
        }
    }

    fn answer(&mut self, number: u32, answer: &Data, now: Instant) -> Vec<Do> {
        let mut say = |answer: &Data| {
            let body = answer.encode().map_err(|_| soulpanel_wire::Refused::Body)?;
            self.host.answer(number, &body)
        };
        let steps = say(answer).or_else(|why| {
            if why == soulpanel_wire::Refused::Closed {
                return Err(why);
            }
            let text = "The answer is larger than SoulPanel can send.";
            say(&sent(Err(Refused::new(Reason::Limit, text))))
        });
        self.carry_out(steps.unwrap_or_default(), now)
    }

    /// Tells the browser something it has not asked for. If it is not there, it asks anew later.
    pub fn tell(&mut self, news: &Data, now: Instant) -> Vec<Do> {
        let Ok(body) = news.encode() else {
            return Vec::new();
        };
        let steps = self.host.tell(&body);
        self.carry_out(steps.unwrap_or_default(), now)
    }

    fn carry_out(&mut self, steps: Vec<Step>, now: Instant) -> Vec<Do> {
        let mut all = Vec::new();
        for step in steps {
            match step {
                Step::Send(at, bytes) => all.push(Do::Send(FromHost::Pass(at, &bytes).write())),
                Step::Dismiss(at, why) => {
                    if let Some(why) = why.filter(|_| self.lines.take(now)) {
                        let line = format!("a browser has broken the protocol: {why}");
                        self.shared.server.warn(&line);
                    }
                    self.gone(at, now);
                    all.push(Do::Send(FromHost::Dismiss(at).write()));
                }
                Step::Waits(details) => {
                    self.greeted();
                    if !self.lines.take(now) {
                        continue;
                    }
                    let line = self.guest().map_or_else(
                        || Message::new("open.waits"),
                        |guest| Message::new("guest.waits").arg(guest),
                    );
                    self.say(vec![line.arg(plain(&details.browser))]);
                }
                Step::Opened(key, details) => {
                    self.greeted();
                    self.open(&key.0, &details, now);
                }
                Step::Asked(number, body) => all.extend(self.ask(number, &body, now)),
            }
        }
        all
    }

    /// Those that have greeted are not silent any more.
    fn greeted(&mut self) {
        let host = &self.host;
        self.silent.retain(|at, _| host.is_silent(*at));
    }

    fn open(&mut self, key: &[u8], details: &Details, now: Instant) {
        let name = plain(&details.browser);
        self.desk
            .opened(key, &name, &details.language, &details.can);
        self.opened += 1;
        self.asked = 0;
        self.used = now;
        self.at = self.host.at();
        let sign = digest_name(key);
        let is_back = self.browser.is_some();
        // Coming back needs no code, so the game says it. Two quick ones are a page loaded anew.
        let was_long = self
            .gone
            .take()
            .is_some_and(|gone| now.duration_since(gone) >= BREAK);
        if !is_back {
            // The time before belongs to the link.
            (self.since, self.began, self.older) = (now, crate::now(), Duration::ZERO);
        }
        if !is_back || was_long {
            let guest = self.guest().map(str::to_owned);
            let key = match (guest.is_some(), is_back) {
                (false, false) => "open.in",
                (false, true) => "open.back",
                (true, false) => "guest.in",
                (true, true) => "guest.back",
            };
            let line =
                guest.map_or_else(|| Message::new(key), |guest| Message::new(key).arg(guest));
            self.say(vec![line.arg(name.clone()).arg(sign.clone())]);
        }
        if !is_back || was_long {
            let mut line = self.desk.line("opened");
            let word = if is_back { "is back" } else { "opened" };
            line["text"] = format!("Session {}: {word}", self.desk.number).into();
            line["sign"] = sign.clone().into();
            self.shared.note_if_possible(line);
        }
        self.browser = Some(Browser {
            name,
            sign,
            is_here: true,
        });
    }

    fn guest(&self) -> Option<&str> {
        self.desk.owner().guest.as_ref().map(|guest| &*guest.name)
    }

    fn say(&self, lines: Vec<Message>) {
        self.shared.server.tell(self.desk.owner().who, lines);
    }

    fn ask(&mut self, number: u32, body: &[u8], now: Instant) -> Vec<Do> {
        self.used = now;
        let ticket = Ticket {
            opened: self.opened,
            number,
        };
        let refuse = |reason: Reason, text: &str| sent(Err(Refused::new(reason, text)));
        if !self.questions.take(now) {
            let no = refuse(
                Reason::Limit,
                "These were many questions. Wait a few seconds.",
            );
            return self.answer(number, &no, now);
        }
        let Ok(question) = Data::decode(body) else {
            let no = refuse(Reason::NotUnderstood, "This question cannot be read.");
            return self.answer(number, &no, now);
        };
        match text(&question, "ask").unwrap_or_default() {
            // Nobody waits for it; its answer is dropped by the browser.
            "drop" => Vec::new(),
            "leave" => {
                self.desk.leave(&question);
                Vec::new()
            }
            "language" => {
                self.desk
                    .speaks(text(&question, "language").unwrap_or_default());
                Vec::new()
            }
            "end" => self.end(Over::Browser),
            _ if self.asked >= MOST_ASKED => {
                let no = refuse(Reason::Busy, "Many questions still wait for an answer.");
                self.answer(number, &no, now)
            }
            ask => {
                self.asked += 1;
                vec![match ask {
                    "save" | "propose" | "decide" | "undo" | "do" => Do::Save(ticket, question),
                    "saved" => Do::Saved(ticket, question),
                    _ => Do::Answer(ticket, question),
                }]
            }
        }
    }

    /// Its person has left the game, or is back. Whoever leaves has not agreed to what was asked:
    /// the question is gone with the chat it stood in. What they may do can be different once they
    /// are back.
    pub fn person_is_here(&mut self, is_here: bool, now: Instant) -> Vec<Do> {
        self.desk.freeze();
        if !is_here {
            self.shared.questions.end(self.desk.number);
        }
        self.left = if is_here {
            None
        } else {
            self.left.or(Some(now))
        };
        if is_here {
            self.rights_changed(now)
        } else {
            Vec::new()
        }
    }

    /// Rights are different: the page is made anew, or the session ends.
    pub fn rights_changed(&mut self, now: Instant) -> Vec<Do> {
        if self.desk.has_lost() {
            return self.end(Over::Rights);
        }
        self.tell(&soulkit_api::sdk::data!({ "news": "rights" }), now)
    }

    /// Ends it. Every right ends with it at once: nothing is answered or changed any more.
    pub fn end(&mut self, over: Over) -> Vec<Do> {
        if std::mem::replace(&mut self.is_over, true) {
            return Vec::new();
        }
        self.desk.close();
        self.write(None);
        // Of a link nobody has used nothing is written, except that somebody has tried it.
        if self.browser.is_some() || over == Over::WrongCodes {
            let mut line = self.desk.line("ended");
            line["text"] = format!("Session {}: {}", self.desk.number, over.says()).into();
            self.shared.note_if_possible(line);
        }
        self.shared.questions.end(self.desk.number);
        let steps = self.host.end(over.reason());
        let mut all: Vec<_> = steps
            .into_iter()
            .filter_map(|step| match step {
                Step::Send(at, bytes) => Some(Do::Send(FromHost::Pass(at, &bytes).write())),
                Step::Dismiss(at, _) => Some(Do::Send(FromHost::Dismiss(at).write())),
                _ => None,
            })
            .collect();
        all.push(Do::Send(FromHost::End.write()));
        all.push(Do::End(over));
        let message = self
            .guest()
            .map_or_else(|| over.message(), |guest| over.of_guest(guest));
        if let Some(message) = message {
            let tone = if over == Over::WrongCodes {
                Tone::Error
            } else {
                Tone::Plain
            };
            self.say(vec![message.tone(tone)]);
        }
        all
    }

    /// When something ends by itself, and what.
    fn ends(&self) -> impl Iterator<Item = (Instant, Over)> {
        let settings = self.shared.settings.get();
        let minutes = |minutes: u32| Duration::from_secs(u64::from(minutes) * 60);
        let is_in = self.browser.is_some();
        let valid = if self.guest().is_some() {
            minutes(settings.guests.wait_hours * 60)
        } else {
            minutes(settings.links.valid_minutes)
        };
        let expires = (self.since + valid.saturating_sub(self.older), Over::Expired);
        let idle = (
            self.used + minutes(settings.sessions.idle_minutes),
            Over::Idle,
        );
        let long = (
            self.since + minutes(settings.sessions.most_hours * 60).saturating_sub(self.older),
            Over::Long,
        );
        let left_after = minutes(settings.sessions.after_leaving_minutes);
        // A guest can come while whoever has invited them is away, and wait for them.
        let left = self.left.filter(|_| is_in || self.guest().is_none());
        let left = left.map(|since| (since + left_after, Over::Left));
        let uninvited = self.until.map(|until| (until, Over::Uninvited));
        let first = if is_in { idle } else { expires };
        let long = is_in.then_some(long);
        [Some(first), long, left, uninvited].into_iter().flatten()
    }

    /// When open pages are to be read again, if somebody looks at any.
    fn looks(&self) -> Option<Instant> {
        let seconds = self.shared.settings.get().sessions.look_seconds;
        let is_wanted = seconds > 0 && self.at.is_some() && self.desk.is_used();
        is_wanted.then(|| self.looked + Duration::from_secs(u64::from(seconds)))
    }

    /// When to ask the server again about somebody who is out of the game: it says nothing by itself
    /// of a ban or a change of the whitelist.
    fn checks(&self) -> Option<Instant> {
        self.left.map(|left| self.checked.max(left) + AWAY)
    }

    /// When [`tick`](Self::tick) has something to do next.
    pub fn next(&self) -> Instant {
        let ends = self.ends().map(|(at, _)| at);
        let silent = self.silent.values().map(|since| *since + GREETING);
        ends.chain(silent)
            .chain(self.looks())
            .chain(self.checks())
            .min()
            .unwrap_or(self.since)
    }

    /// Does what has become due.
    pub fn tick(&mut self, now: Instant) -> Vec<Do> {
        let due = self.ends().find(|(at, _)| *at <= now);
        match due {
            // Somebody is asked in the game just now, or a plugin is at work.
            Some((_, Over::Idle)) if self.desk.saves.are_running() => self.used = now,
            Some((_, over)) => return self.end(over),
            None => {}
        }
        if self.checks().is_some_and(|at| at <= now) {
            self.checked = now;
            if self.desk.has_lost() {
                return self.end(Over::Rights);
            }
        }
        let late: Vec<_> = self
            .silent
            .iter()
            .filter(|(_, since)| **since + GREETING <= now)
            .collect();
        let late: Vec<_> = late.into_iter().map(|(at, _)| *at).collect();
        let mut all = Vec::new();
        if self.looks().is_some_and(|at| at <= now) {
            self.looked = now;
            all.push(Do::Look);
        }
        for at in late {
            self.silent.remove(&at);
            let steps = if self.host.is_silent(at) {
                self.host.dismiss(at)
            } else {
                Vec::new()
            };
            all.extend(self.carry_out(steps, now));
        }
        all
    }
}
