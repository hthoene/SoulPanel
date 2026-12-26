//! The game server's side of one session: everything between the service's envelope and whoever
//! answers questions. It does no waiting and knows no clock; each call says what is to be done now.

use ring::rand::{SecureRandom, SystemRandom};

use crate::door::{At, Code, Come, Door, Typed};
use crate::exchange::{BrowserKey, Exchanged, HELLO, answer};
use crate::frame::Kind;
use crate::limits::{MAX_BROWSERS, MAX_LATE, Most};
use crate::news::{Details, End, News, write};
use crate::{Channel, Invitation, Refused};

/// What is to be done, in this order.
#[derive(Debug, PartialEq, Eq)]
pub enum Step {
    /// Send this to a browser.
    Send(At, Vec<u8>),
    /// End the connection of a browser. `Some`: it broke the protocol, for the log.
    Dismiss(At, Option<Refused>),
    /// Tell the person that a browser waits, also one that comes back. The code is not repeated in the game: they have to read
    /// it from the browser in front of them.
    Waits(Details),
    /// Tell the person that a browser is in. It may ask from now on.
    Opened(BrowserKey, Details),
    /// Answer a question, by its number.
    Asked(u32, Vec<u8>),
}

enum State {
    /// With the bytes passed over so far.
    New(usize),
    Exchanged(Box<Exchanged>),
    Waiting(Box<Channel>, Details),
    Inside(Box<Channel>),
}

/// One session of the game server.
pub struct Host {
    invitation: Invitation,
    door: Door,
    browsers: Vec<(At, State)>,
    /// The version of the plugin and what it can do.
    about: (String, Vec<String>),
    /// What we take, and what the service passes on.
    takes: Most,
    passes: u32,
    random: SystemRandom,
}

impl Host {
    /// A new session, or with `inside` one that goes on with this browser after a restart.
    pub fn new(
        invitation: Invitation,
        inside: Option<BrowserKey>,
        version: &str,
        can: &[&str],
    ) -> Self {
        Self {
            invitation,
            door: Door::new(inside),
            browsers: Vec::new(),
            about: (
                version.to_owned(),
                can.iter().map(|&word| word.to_owned()).collect(),
            ),
            takes: Most::default(),
            passes: Most::default().message,
            random: SystemRandom::new(),
        }
    }

    /// Takes larger messages than the least from browsers that come from now on.
    pub fn takes(&mut self, most: Most) {
        self.takes = most.checked();
    }

    /// The largest message the service passes on, as it has said with
    /// [`ToHost::Here`](crate::relay::ToHost::Here).
    pub fn passes(&mut self, message: u32) {
        self.passes = message;
    }

    /// The keys of the session.
    pub fn invitation(&self) -> &Invitation {
        &self.invitation
    }

    /// The browser that was let in, to go on with after a restart.
    pub fn inside(&self) -> Option<BrowserKey> {
        self.door.inside()
    }

    /// The connection of the browser that is in, while it is there.
    pub fn at(&self) -> Option<At> {
        let inside = |(_, state): &&(At, State)| matches!(state, State::Inside(_));
        self.browsers.iter().find(inside).map(|(at, _)| *at)
    }

    /// The service says that a browser has come.
    pub fn came(&mut self, at: At) -> Vec<Step> {
        // A number that comes twice is a mistake of the service: the old keys must not go on.
        self.left(at);
        if self.browsers.len() >= MAX_BROWSERS {
            return vec![Step::Dismiss(at, None)];
        }
        self.browsers.push((at, State::New(0)));
        Vec::new()
    }

    /// The service says that a browser has gone.
    pub fn left(&mut self, at: At) {
        self.take(at);
        self.door.left(at);
    }

    /// The connection to the service has ended, and with it those of all browsers.
    pub fn cut(&mut self) {
        for (at, _) in std::mem::take(&mut self.browsers) {
            self.door.left(at);
        }
    }

    /// Whether a browser has neither greeted nor gone. Whoever has a clock dismisses it after ten
    /// seconds, so that silent connections do not take the places of others.
    pub fn is_silent(&self, at: At) -> bool {
        let state = self
            .browsers
            .iter()
            .find(|(a, _)| *a == at)
            .map(|(_, state)| state);
        matches!(state, Some(State::New(_) | State::Exchanged(_)))
    }

    /// Ends the connection of a browser.
    pub fn dismiss(&mut self, at: At) -> Vec<Step> {
        self.left(at);
        vec![Step::Dismiss(at, None)]
    }

    /// A browser has sent something. `known` says whether this person has let a browser in before.
    pub fn receive(
        &mut self,
        at: At,
        bytes: Vec<u8>,
        known: impl FnOnce(&BrowserKey) -> bool,
    ) -> Vec<Step> {
        // After a dismissal more may still be on the way.
        let Some(state) = self.take(at) else {
            return Vec::new();
        };
        self.next(at, state, bytes, known).unwrap_or_else(|why| {
            self.door.left(at);
            vec![Step::Dismiss(at, Some(why))]
        })
    }

    /// Whether a browser that waits here is shown this code, for somebody who has several sessions.
    pub fn shows(&self, code: &str) -> bool {
        self.door.shows(code)
    }

    /// The person has typed a code. With [`Typed::Wrong`] and nothing left the session is over, and
    /// the steps say so to everybody.
    pub fn typed(&mut self, code: &str) -> (Typed, Vec<Step>) {
        let typed = self.door.typed(code);
        let steps = match &typed {
            Typed::In { at, key, away } => {
                let mut steps = self.send_away(away, End::Used);
                if let Some(at) = at
                    && let Some(State::Waiting(channel, details)) = self.take(*at)
                {
                    steps.extend(
                        self.open(*at, *key, channel, details)
                            .unwrap_or_else(|why| {
                                self.door.left(*at);
                                vec![Step::Dismiss(*at, Some(why))]
                            }),
                    );
                }
                steps
            }
            Typed::Wrong { left: 0 } => self.end(End::Refused),
            Typed::Wrong { .. } | Typed::Nobody => Vec::new(),
        };
        (typed, steps)
    }

    /// Answers a question. The browser may be gone meanwhile: then [`Refused::Closed`].
    pub fn answer(&mut self, number: u32, body: &[u8]) -> Result<Vec<Step>, Refused> {
        self.say(Kind::Answer, number, body)
    }

    /// Tells the browser something it has not asked for.
    pub fn tell(&mut self, body: &[u8]) -> Result<Vec<Step>, Refused> {
        self.say(Kind::News, 0, body)
    }

    /// Ends the session for everybody. Afterwards the room is to be ended, too.
    pub fn end(&mut self, reason: End) -> Vec<Step> {
        let all: Vec<At> = self.browsers.iter().map(|(at, _)| *at).collect();
        self.send_away(&all, reason)
    }

    fn take(&mut self, at: At) -> Option<State> {
        let place = self.browsers.iter().position(|(a, _)| *a == at)?;
        Some(self.browsers.swap_remove(place).1)
    }

    fn next(
        &mut self,
        at: At,
        state: State,
        bytes: Vec<u8>,
        known: impl FnOnce(&BrowserKey) -> bool,
    ) -> Result<Vec<Step>, Refused> {
        match state {
            // Sealed for the connection before: the service has not noticed at once that we are here
            // again, and neither had the browser.
            State::New(late) if bytes.len() != HELLO => {
                let late = late + bytes.len();
                if late > MAX_LATE {
                    return Err(Refused::Order);
                }
                self.browsers.push((at, State::New(late)));
                Ok(Vec::new())
            }
            State::New(_) => {
                let (answer, exchanged) = answer(&self.invitation, &bytes, &self.random)?;
                self.browsers
                    .push((at, State::Exchanged(Box::new(exchanged))));
                Ok(vec![Step::Send(at, answer)])
            }
            State::Exchanged(exchanged) => {
                let (channel, key, details) = exchanged.greet(bytes)?;
                self.greeted(at, Box::new(channel), key, details, known(&key))
            }
            // Before the code nobody has anything to say.
            State::Waiting(..) => Err(Refused::Order),
            State::Inside(mut channel) => {
                let message = channel.open(bytes)?;
                let steps = match message {
                    None => Vec::new(),
                    Some(m) if m.kind == Kind::Question => vec![Step::Asked(m.number, m.body)],
                    Some(_) => return Err(Refused::Order),
                };
                self.browsers.push((at, State::Inside(channel)));
                Ok(steps)
            }
        }
    }

    fn greeted(
        &mut self,
        at: At,
        mut channel: Box<Channel>,
        key: BrowserKey,
        details: Details,
        known: bool,
    ) -> Result<Vec<Step>, Refused> {
        let mut random = [0; 8];
        self.random.fill(&mut random).map_err(|_| Refused::Random)?;
        match self
            .door
            .come(at, key, known, Code::new(u64::from_be_bytes(random)))
        {
            Come::Waits { code, instead } => {
                let mut steps = self.send_away(instead.as_slice(), End::Elsewhere);
                let news = News::Code {
                    code: code.as_str().to_owned(),
                };
                steps.extend(send(at, &mut channel, &news)?);
                steps.push(Step::Waits(details.clone()));
                self.browsers.push((at, State::Waiting(channel, details)));
                Ok(steps)
            }
            Come::In { instead, away } => {
                let mut steps = self.send_away(instead.as_slice(), End::Elsewhere);
                steps.extend(self.send_away(&away, End::Used));
                steps.extend(self.open(at, key, channel, details)?);
                Ok(steps)
            }
            Come::No(reason) => {
                let mut steps = send(at, &mut channel, &News::End { reason })?;
                steps.push(Step::Dismiss(at, None));
                Ok(steps)
            }
        }
    }

    fn open(
        &mut self,
        at: At,
        key: BrowserKey,
        mut channel: Box<Channel>,
        details: Details,
    ) -> Result<Vec<Step>, Refused> {
        let (plugin, can) = self.about.clone();
        let least = Most::default();
        let most = (self.takes != least).then_some(self.takes);
        let mut steps = send(at, &mut channel, &News::Open { plugin, can, most })?;
        let gives = details.most.unwrap_or(least);
        channel.allow(
            self.takes,
            Most {
                message: gives.message.min(self.passes),
                ..gives
            },
        );
        steps.push(Step::Opened(key, details));
        self.browsers.push((at, State::Inside(channel)));
        Ok(steps)
    }

    fn say(&mut self, kind: Kind, number: u32, body: &[u8]) -> Result<Vec<Step>, Refused> {
        let inside = self
            .browsers
            .iter_mut()
            .find_map(|(at, state)| match state {
                State::Inside(channel) => Some((*at, channel)),
                _ => None,
            });
        let (at, channel) = inside.ok_or(Refused::Closed)?;
        Ok(channel
            .seal(kind, number, body)?
            .into_iter()
            .map(|b| Step::Send(at, b))
            .collect())
    }

    /// Tells browsers why it is over for them, as far as they have keys, and ends their connections.
    fn send_away(&mut self, away: &[At], reason: End) -> Vec<Step> {
        let mut steps = Vec::new();
        for &at in away {
            if let Some(State::Waiting(mut channel, _) | State::Inside(mut channel)) = self.take(at)
            {
                // It is sent away in any case; the reason is a courtesy.
                steps.extend(send(at, &mut channel, &News::End { reason }).unwrap_or_default());
            }
            self.door.left(at);
            steps.push(Step::Dismiss(at, None));
        }
        steps
    }
}

fn send(at: At, channel: &mut Channel, news: &News) -> Result<Vec<Step>, Refused> {
    let sealed = channel.seal(Kind::News, 0, &write(news)?)?;
    Ok(sealed
        .into_iter()
        .map(|bytes| Step::Send(at, bytes))
        .collect())
}

impl std::fmt::Debug for Host {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "Host({:?}, {} connections)",
            self.invitation.room(),
            self.browsers.len()
        )
    }
}
