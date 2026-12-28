//! What somebody is refused, as a message of the language files until it is sent: only then the
//! language of the page counts, which can change while a plugin or a person is still at work.

use soulkit::message::{Content, Message};
use soulkit_api::panel::At;
use soulkit_api::sdk::calls::Data;
use soulkit_api::{Reason, Refused, Value};

/// Writes a message in the language of whoever reads it.
pub type Words<'a> = &'a dyn Fn(&Message) -> String;

/// Why somebody cannot change a value they see.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Closed {
    /// This right is missing.
    Right(String),
    /// It can only be changed in the file.
    Locked,
    /// Its plugin asks for something this version does not know.
    Newer,
}

impl Closed {
    /// What is missing, for the page.
    /// `newer`: the words for a newer version, in its language.
    pub fn missing<'a>(&'a self, newer: &'a str) -> Option<&'a str> {
        match self {
            Self::Right(node) => Some(node),
            Self::Newer => Some(newer),
            // Its mark says it.
            Self::Locked => None,
        }
    }

    /// The sentence for a refusal.
    pub fn text(&self) -> Message {
        match self {
            Self::Right(node) => Message::new("closed.right").arg(&**node),
            Self::Locked => Message::new("closed.locked"),
            Self::Newer => Message::new("closed.newer"),
        }
    }

    /// The refusal with it.
    pub fn refusal(&self) -> Refusal {
        Refusal::new(Reason::NotAllowed, self.text())
    }
}

/// Why something is not done.
#[derive(Clone, Debug)]
pub struct Refusal {
    /// The reason and what else it says, without our text.
    base: Refused,
    text: Box<Message>,
    places: Vec<Spot>,
}

/// The place of a refusal in a change of one plugin, and what is wrong there.
#[derive(Clone, Debug)]
pub struct Spot {
    /// The place, without the text.
    pub at: At,
    /// What is wrong.
    pub text: Message,
}

impl Spot {
    /// A change, or one value of it.
    pub fn new(change: usize, path: Option<&str>, text: Message) -> Self {
        let at = At::new(change);
        let at = match path {
            Some(path) => at.path(path),
            None => at,
        };
        Self { at, text }
    }
}

impl Refusal {
    /// A refusal of our own.
    pub fn new(reason: Reason, text: Message) -> Self {
        Self {
            base: Refused::new(reason, ""),
            text: Box::new(text),
            places: Vec::new(),
        }
    }

    /// One about these places, with the text of the first.
    pub fn of_places(reason: Reason, places: Vec<Spot>) -> Self {
        let first = places.first().map(|spot| spot.text.clone());
        Self::new(reason, first.unwrap_or_else(|| Message::text(""))).at_places(places)
    }

    /// Names the places in the request it is about.
    #[must_use]
    pub fn at_places(mut self, places: Vec<Spot>) -> Self {
        self.places = places;
        self
    }

    /// Says more in a field.
    #[must_use]
    pub fn with(mut self, field: &str, value: impl Value) -> Self {
        self.base = self.base.with(field, value);
        self
    }

    /// Whether this is the reason.
    pub fn is(&self, reason: &Reason) -> bool {
        self.base.reason == *reason
    }

    /// The word for the reason.
    pub fn word(&self) -> &str {
        self.base.reason.word()
    }

    /// What is said of it.
    pub fn text(&self) -> &Message {
        &self.text
    }

    /// The same for whoever reads it.
    pub fn told(&self, words: Words<'_>) -> Refused {
        let mut told = self.base.clone();
        told.text = words(&self.text);
        if self.places.is_empty() {
            return told;
        }
        let places = self.places.iter();
        told.at_places(
            places
                .map(|spot| spot.at.clone().text(words(&spot.text)))
                .collect(),
        )
    }
}

/// What a plugin refuses is in the language it was asked in already.
impl From<Refused> for Refusal {
    fn from(mut base: Refused) -> Self {
        let text = Message::text(std::mem::take(&mut base.text));
        Self {
            base,
            text: Box::new(text),
            places: Vec::new(),
        }
    }
}

/// A message as the log keeps it beside its English text. `None`: it is the same in all languages.
pub fn kept(message: &Message) -> Option<serde_json::Value> {
    has_key(message).then(|| written(message))
}

fn has_key(message: &Message) -> bool {
    match &message.content {
        Content::Key(..) => true,
        Content::Parts(parts) => parts.iter().any(has_key),
        _ => false,
    }
}

fn written(message: &Message) -> serde_json::Value {
    match &message.content {
        Content::Key(key, args) => {
            let args: Vec<_> = args.iter().map(written).collect();
            serde_json::json!({ "key": key, "with": args })
        }
        Content::Parts(parts) => parts.iter().map(written).collect(),
        Content::Count(number) => (*number).into(),
        _ => message.render(&|_| None).into(),
    }
}

/// What [`kept`] gave.
pub fn read(from: &serde_json::Value) -> Option<Message> {
    use serde_json::Value;
    Some(match from {
        Value::String(text) => Message::text(crate::data::plain(text)),
        Value::Number(number) => Message::count(number.as_u64()?),
        Value::Array(parts) => Message::join(parts.iter().map(read).collect::<Option<Vec<_>>>()?),
        Value::Object(all) => {
            let key = all.get("key")?.as_str()?.to_owned();
            let args = all.get("with")?.as_array()?.iter().map(read);
            args.collect::<Option<Vec<_>>>()?
                .into_iter()
                .fold(Message::new(key), Message::arg)
        }
        _ => return None,
    })
}

/// An answer or a refusal as it goes to the browser.
pub fn sent(answer: Result<Data, Refusal>, words: Words<'_>) -> Data {
    answer.unwrap_or_else(|no| soulkit_api::panel::refused(no.told(words)))
}
