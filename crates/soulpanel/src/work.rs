//! The thread of a session. Everything that happens to it comes as an [`Event`], one after the other;
//! it never waits for a plugin, a person or the network to connect.

use std::sync::Arc;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender as Way, channel};
use std::time::{Duration, Instant};

use soulkit::message::Message;
use soulkit_api::Reason;
use soulkit_api::sdk::calls::Data;
use soulkit_server::sdk::{info, warn};
use soulpanel_core::refusal::Refusal;
use soulpanel_core::{Desk, Do, Over, Session, Ticket};
use soulpanel_link::{Address, Closed, Heard, Link, pause};
use soulpanel_wire::door::Typed;

use crate::state::State;

/// How long the service has to take what is said at the end.
const GOODBYE: Duration = Duration::from_secs(1);

/// The service has closed a room nobody has come into.
const NOBODY: u16 = 4011;

/// What happens to a session.
#[derive(Debug)]
pub enum Event {
    /// Something on this connection to the service, by its number.
    Heard(u32, Heard),
    /// The answer to a question is there.
    Answered(Ticket, Data),
    /// The browser is to be told something.
    News(Data),
    /// Whether a browser waits here with this code.
    Shows(String, Way<bool>),
    /// Somebody has typed a code.
    Typed(String, Way<Typed>),
    /// Rights of its person are different.
    Rights,
    /// Its person is in the game now, or not any more.
    Person(bool),
    /// Plugins with pages have come or gone.
    Plugins,
    /// A plugin says that a page of it is different.
    Changed(String, Data),
    /// It is to end.
    End(Over),
    /// The plugin stops. It goes on afterwards, if it can.
    Stops,
}

/// Why the service has not taken a session.
#[derive(Debug)]
pub enum NotReady {
    /// It wants another token, or one at all.
    Token,
    /// Anything else, in words.
    Why(String),
}

/// Everything a session works with.
pub struct Work {
    pub state: Arc<State>,
    pub session: Session,
    pub address: Address,
    pub events: Receiver<Event>,
    /// The way into `events`.
    pub way: Way<Event>,
    /// Hears once whether the service has taken it.
    pub ready: Option<Way<Result<(), NotReady>>>,
    pub line: Line,
}

/// The connection to the service.
#[derive(Default)]
pub struct Line {
    link: Option<Link>,
    /// Which one it is. What earlier ones say does not count any more.
    number: u32,
    failed: u32,
    /// When the next attempt is due.
    next: Option<Instant>,
}

impl Line {
    /// A message of this length is done with.
    fn took(&self, length: Option<usize>) {
        if let (Some(link), Some(length)) = (&self.link, length) {
            link.took(length);
        }
    }
}

fn length_of(heard: &Heard) -> Option<usize> {
    if let Heard::Message(message) = heard {
        Some(message.len())
    } else {
        None
    }
}

impl Work {
    /// Works until the session is over.
    pub fn run(mut self) {
        self.connect();
        while !self.wait() {}
        self.state
            .shared
            .sessions
            .leave(self.session.desk().number());
        self.say_goodbye();
    }

    /// Waits for the next thing and does it. Whether the session is over.
    fn wait(&mut self) -> bool {
        let next = self
            .line
            .next
            .into_iter()
            .chain([self.session.next()])
            .min();
        let left = next.map_or(Duration::ZERO, |next| {
            next.saturating_duration_since(Instant::now())
        });
        let event = match self.events.recv_timeout(left) {
            Ok(event) => Some(event),
            Err(RecvTimeoutError::Timeout) => None,
            // Cannot be, since we hold a way ourselves.
            Err(RecvTimeoutError::Disconnected) => Some(Event::End(Over::Stopping)),
        };
        let now = Instant::now();
        let mut all = event.map_or_else(Vec::new, |event| self.happens(event, now));
        all.extend(self.session.tick(now));
        let is_over = self.carry_out(all);
        if !is_over && self.line.next.is_some_and(|next| next <= now) {
            self.connect();
        }
        if !is_over {
            let browser = self.session.browser();
            let sessions = &self.state.shared.sessions;
            sessions.sees(self.session.desk().number(), browser);
            self.session.keep();
        }
        is_over
    }

    fn happens(&mut self, event: Event, now: Instant) -> Vec<Do> {
        match event {
            Event::Heard(number, heard) if number == self.line.number => {
                let length = length_of(&heard);
                let all = self.heard(heard, now);
                self.line.took(length);
                all
            }
            Event::Heard(..) => Vec::new(),
            Event::Answered(ticket, answer) => {
                let mut all = self.session.answered(ticket, &answer, now);
                if self.session.desk().is_known_to_have_lost() {
                    all.extend(self.session.end(Over::Rights));
                }
                all
            }
            Event::News(news) => self.session.tell(&news, now),
            Event::Shows(code, reply) => {
                let _ = reply.send(self.session.shows(&code));
                Vec::new()
            }
            Event::Typed(code, reply) => {
                let (typed, all) = self.session.typed(&code, now);
                let _ = reply.send(typed);
                all
            }
            Event::Rights => self.session.rights_changed(now),
            Event::Person(is_here) => self.session.person_is_here(is_here, now),
            Event::Plugins => {
                self.session.desk().plugins_changed();
                Vec::new()
            }
            Event::Changed(plugin, news) => {
                let desk = Arc::clone(self.session.desk());
                self.state.helpers.run(move || desk.changed(&plugin, &news));
                Vec::new()
            }
            Event::End(over) => self.session.end(over),
            Event::Stops => self.session.stops(),
        }
    }

    fn heard(&mut self, heard: Heard, now: Instant) -> Vec<Do> {
        match heard {
            Heard::Open => {
                self.send(self.session.hello());
                Vec::new()
            }
            Heard::Message(message) => {
                let Some(all) = self.session.heard(&message, now) else {
                    self.lost("it does not speak our language: is this the address of SoulPanel's website?", None);
                    return Vec::new();
                };
                self.line.failed = 0;
                if let Some(ready) = self.ready.take() {
                    let _ = ready.send(Ok(()));
                }
                all
            }
            Heard::Closed(Closed::Code(code)) => {
                self.lost(&format!("the service has ended it ({code})"), Some(code));
                Vec::new()
            }
            Heard::Closed(Closed::Token) => {
                self.unknown();
                Vec::new()
            }
            Heard::Closed(Closed::Lost(why)) => {
                self.lost(&why, None);
                Vec::new()
            }
        }
    }

    /// The service does not take our token. Trying again would only look like guessing, so the session
    /// is over.
    fn unknown(&mut self) {
        self.line.link = None;
        self.session.cut(Instant::now());
        warn!(
            "{} lets in only game servers it knows. Its operator gives you a token for \
             config.toml, site.token; then: soulpanel reload",
            self.address
        );
        if let Some(ready) = self.ready.take() {
            let _ = ready.send(Err(NotReady::Token));
        }
        let _ = self.way.send(Event::End(Over::Game));
    }

    /// The connection is over. Goes on after a while, except if there never was one: then somebody
    /// waits for the link and hears why there is none.
    fn lost(&mut self, why: &str, code: Option<u16>) {
        self.line.link = None;
        self.session.cut(Instant::now());
        if let Some(ready) = self.ready.take() {
            let _ = ready.send(Err(NotReady::Why(why.to_owned())));
            let _ = self.way.send(Event::End(Over::Game));
            return;
        }
        // Nobody has come yet, as is usual for an invitation: the room is opened again at once.
        if code == Some(NOBODY) {
            self.line.next = Some(Instant::now());
            return;
        }
        // Only the first one, not each attempt of a night.
        if self.line.failed == 0 {
            info!(
                "the connection to {} is lost and will be tried again: {why}",
                self.address
            );
        }
        let mut random = [0; 8];
        // Without random numbers they are only spread less.
        let _ = ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut random);
        let pause = pause(self.line.failed, code, u64::from_be_bytes(random));
        self.line.failed = self.line.failed.saturating_add(1);
        self.line.next = Some(Instant::now() + pause);
    }

    fn connect(&mut self) {
        self.line.next = None;
        self.line.number += 1;
        let (number, way) = (self.line.number, self.way.clone());
        let settings = self.state.shared.settings.get();
        let trust = Some(&settings.site.certificates).filter(|path| !path.is_empty());
        let token = Some(settings.site.token.trim()).filter(|token| !token.is_empty());
        let (trust, token) = (trust.map(Into::into), token.map(ToOwned::to_owned));
        let link = Link::begin(self.address.clone(), trust, token, move |heard| {
            let _ = way.send(Event::Heard(number, heard));
        });
        match link {
            Ok(link) => self.line.link = Some(link),
            Err(error) => self.lost(&error.to_string(), None),
        }
    }

    fn send(&self, message: Vec<u8>) {
        if let Some(link) = &self.line.link {
            // After an error it hears that the connection is over.
            let _ = link.send(message);
        }
    }

    /// Whether the session is over.
    fn carry_out(&mut self, all: Vec<Do>) -> bool {
        let mut is_over = false;
        for one in all {
            match one {
                Do::Send(message) => self.send(message),
                Do::Answer(ticket, question) => {
                    self.beside(move |desk, way| {
                        let _ = way.send(Event::Answered(ticket, desk.answer(&question)));
                    });
                }
                Do::Save(ticket, question) => {
                    self.on_its_own(ticket, move |desk, way| {
                        desk.save(&question, reply(ticket, way));
                    });
                }
                Do::Saved(ticket, question) => {
                    self.beside(move |desk, way| {
                        desk.saved(&question, reply(ticket, way));
                    });
                }
                Do::Look => self.beside(|desk, _| desk.refresh()),
                Do::End(_) => {
                    is_over = true;
                    self.beside(|desk, _| desk.forget_files());
                }
                Do::Rest => {
                    is_over = true;
                    self.line.link = None;
                }
            }
        }
        is_over
    }

    fn beside(&self, job: impl FnOnce(&Desk, Way<Event>) + Send + 'static) {
        let (desk, way) = (Arc::clone(self.session.desk()), self.way.clone());
        self.state.helpers.run(move || job(&desk, way));
    }

    /// On a thread that lives as long as the job: a save may wait for a person for minutes.
    fn on_its_own(&self, ticket: Ticket, job: impl FnOnce(&Desk, Way<Event>) + Send + 'static) {
        let (desk, way) = (Arc::clone(self.session.desk()), self.way.clone());
        let failed = way.clone();
        if let Err(error) = self.state.on_its_own(move || job(&desk, way)) {
            warn!("no thread for a save: {error}");
            let text = Message::new("page.no-thread");
            let refusal = Refusal::new(Reason::Busy, text);
            let answer = self.session.desk().sent(Err(refusal));
            let _ = failed.send(Event::Answered(ticket, answer));
        }
    }

    /// Lets the service take the last words before the connection is cut.
    fn say_goodbye(&mut self) {
        let until = Instant::now() + GOODBYE;
        while self.line.link.is_some() {
            let left = until.saturating_duration_since(Instant::now());
            match self.events.recv_timeout(left) {
                Ok(Event::Heard(number, Heard::Closed(_))) if number == self.line.number => return,
                Ok(Event::Heard(number, heard)) if number == self.line.number => {
                    self.line.took(length_of(&heard));
                }
                Ok(_) => {}
                Err(_) => return,
            }
        }
    }
}

fn reply(ticket: Ticket, way: Way<Event>) -> soulpanel_core::Reply {
    Box::new(move |answer| {
        let _ = way.send(Event::Answered(ticket, answer));
    })
}

/// A new pair of ways.
pub fn events() -> (Way<Event>, Receiver<Event>) {
    channel()
}
