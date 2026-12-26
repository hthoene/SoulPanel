//! Reading what a browser or a plugin has sent. What is missing or of another type is `None`, never an
//! error.

use std::collections::BTreeMap;

use ring::digest::{SHA256, digest};
use soulkit::message::Message;
use soulkit_api::sdk::{self, calls::Data};
use soulkit_api::{Reason, Value as _};

use crate::refusal::Refusal;

/// What a question comes to.
pub type Answer<T = Data> = Result<T, Refusal>;

pub fn text<'a>(from: &'a Data, name: &str) -> Option<&'a str> {
    match from.field(name) {
        Some(Data::Text(text)) => Some(text),
        _ => None,
    }
}

pub fn list<'a>(from: &'a Data, name: &str) -> &'a [Data] {
    match from.field(name) {
        Some(Data::List(list)) => list,
        _ => &[],
    }
}

pub fn map<'a>(from: &'a Data, name: &str) -> Option<&'a BTreeMap<String, Data>> {
    match from.field(name) {
        Some(Data::Fields(fields)) => Some(fields),
        _ => None,
    }
}

/// A number of things, as far as it is one.
pub fn count(from: &Data, name: &str) -> Option<usize> {
    match from.field(name) {
        Some(Data::Int(number)) => usize::try_from(*number).ok(),
        _ => None,
    }
}

pub fn fields(all: impl IntoIterator<Item = (&'static str, Data)>) -> Data {
    let all = all.into_iter();
    Data::Fields(all.map(|(name, value)| (name.to_owned(), value)).collect())
}

/// A number that is never negative.
pub fn field(number: u64) -> Data {
    Data::Int(i64::try_from(number).unwrap_or(i64::MAX))
}

/// The same for what is not there and what somebody may not see: whoever may not see it does not
/// learn that there is something.
pub fn hidden() -> Refusal {
    Refusal::new(Reason::NotFound, Message::new("page.hidden"))
}

pub fn no_answer(plugin: &str) -> Refusal {
    Refusal::new(
        "no-answer".into(),
        Message::new("plugin.no-answer").arg(plugin),
    )
}

/// Whoever was asked is not even in the list of answers.
pub fn nothing() -> sdk::Error {
    sdk::Error::new(sdk::ErrorCode::Unclear, "no answer")
}

/// The first half of a checksum as text.
pub fn sum(parts: &[&[u8]]) -> String {
    let mut context = ring::digest::Context::new(&SHA256);
    for part in parts {
        // With the length in front no two lists of parts are the same bytes.
        context.update(&(part.len() as u64).to_be_bytes());
        context.update(part);
    }
    hex(&context.finish().as_ref()[..16])
}

pub fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes.iter().fold(String::new(), |mut text, byte| {
        let _ = write!(text, "{byte:02x}");
        text
    })
}

/// What [`hex`] gave.
pub fn unhex(text: &str) -> Option<Vec<u8>> {
    let digits = text.chars().map(|digit| digit.to_digit(16));
    let digits: Vec<_> = digits.collect::<Option<_>>()?;
    let two = |two: &[u32]| match two {
        [high, low] => u8::try_from(high * 16 + low).ok(),
        _ => None,
    };
    digits.chunks(2).map(two).collect()
}

/// 12 random bytes as text.
pub fn random_name() -> Answer<String> {
    use ring::rand::{SecureRandom as _, SystemRandom};
    let mut bytes = [0; 12];
    let failed = |_| Refusal::new("no-random".into(), Message::new("page.no-random"));
    SystemRandom::new().fill(&mut bytes).map_err(failed)?;
    Ok(hex(&bytes))
}

/// A checksum of one text, whole.
pub fn digest_of(bytes: &[u8]) -> [u8; 32] {
    let mut sum = [0; 32];
    sum.copy_from_slice(digest(&SHA256, bytes).as_ref());
    sum
}

/// Letters of a value in lists of changes at most.
const MOST_LETTERS: usize = 80;
/// The same where somebody has to agree to it. What is longer cannot be judged there.
pub const MOST_ASKED: usize = 1000;

/// A value on one short line, without anything that could dress it up.
pub fn shown(value: Option<&Data>) -> Message {
    word(value).unwrap_or_else(|| {
        let whole = whole(value);
        match whole.char_indices().nth(MOST_LETTERS) {
            Some((end, _)) => Message::new("value.cut")
                .arg(&whole[..end])
                .arg(Message::count(whole.chars().count())),
            None => Message::text(whole),
        }
    })
}

/// The whole value on one line. `None`: nobody could read all of it in the game.
pub fn asked(value: Option<&Data>) -> Option<Message> {
    word(value).or_else(|| {
        let whole = whole(value);
        (whole.chars().count() <= MOST_ASKED).then(|| Message::text(whole))
    })
}

/// What is a word of ours and no value somebody has typed.
fn word(value: Option<&Data>) -> Option<Message> {
    Some(match value {
        None | Some(Data::Null) => Message::new("ask.not-set"),
        Some(Data::Bool(true)) => Message::new("ask.on"),
        Some(Data::Bool(false)) => Message::new("ask.off"),
        Some(Data::Bytes(bytes)) => Message::new("value.bytes").arg(Message::count(bytes.len())),
        _ => return None,
    })
}

/// A value as it is written, the same in every language.
fn whole(value: Option<&Data>) -> String {
    match value {
        None | Some(Data::Null) => "null".to_owned(),
        Some(Data::Text(text)) => format!("\"{}\"", exactly(text).replace('"', "\\\"")),
        Some(Data::Bool(is)) => is.to_string(),
        Some(Data::Int(number)) => number.to_string(),
        Some(Data::Float(number)) => number.to_string(),
        Some(Data::Bytes(bytes)) => format!("<{}>", bytes.len()),
        Some(Data::List(all)) => {
            let all = all.iter().take(MOST_ASKED).map(|one| whole(Some(one)));
            format!("[{}]", all.collect::<Vec<_>>().join(", "))
        }
        Some(Data::Fields(all)) => {
            let all = all.iter().take(MOST_ASKED);
            let all = all.map(|(name, one)| format!("{}: {}", exactly(name), whole(Some(one))));
            format!("{{{}}}", all.collect::<Vec<_>>().join(", "))
        }
    }
}

/// The beginning of a text that is too long.
pub fn short(text: &str, most: usize) -> String {
    match text.char_indices().nth(most) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_owned(),
    }
}

/// Whether nobody would see it, or it changes how the rest looks.
fn is_hidden(c: char) -> bool {
    let is_blank = matches!(c, '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}' | '\u{1160}'
        | '\u{17b4}' | '\u{17b5}' | '\u{180b}'..='\u{180f}' | '\u{200b}'..='\u{200f}'
        | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{2800}' | '\u{3164}'
        | '\u{fe00}'..='\u{fe0f}' | '\u{feff}' | '\u{ffa0}' | '\u{fff9}'..='\u{fffb}'
        | '\u{e0000}'..='\u{e0fff}');
    is_blank || c.is_control() || c == '§'
}

/// Without control characters, invisible ones and codes for colours.
pub fn plain(text: &str) -> String {
    text.chars().filter(|c| !is_hidden(*c)).collect()
}

/// A text of which something depends on every letter: what [`plain`] leaves out is written as its
/// number, and no two texts look the same because of it.
pub fn exactly(text: &str) -> String {
    let mut all = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\\' => all.push_str("\\\\"),
            '\n' => all.push_str("\\n"),
            c if is_hidden(c) || c.is_whitespace() && c != ' ' => all.extend(c.escape_unicode()),
            c => all.push(c),
        }
    }
    all
}

/// A place: a page of a plugin, or one object of it.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Place {
    pub plugin: String,
    pub page: String,
    pub object: Option<String>,
}

impl Place {
    pub fn read(from: &Data) -> Answer<Self> {
        let object = match from.field("object") {
            None | Some(Data::Null) => None,
            Some(Data::Text(object)) => Some(object.clone()),
            Some(_) => return Err(hidden()),
        };
        Ok(Self {
            plugin: text(from, "plugin").ok_or_else(hidden)?.to_owned(),
            page: text(from, "page").ok_or_else(hidden)?.to_owned(),
            object,
        })
    }

    /// The page it is on.
    pub fn whole(&self) -> Self {
        Self {
            object: None,
            ..self.clone()
        }
    }

    pub fn fields(&self) -> BTreeMap<String, Data> {
        let mut fields = BTreeMap::from([
            ("plugin".to_owned(), self.plugin.clone().into_data()),
            ("page".to_owned(), self.page.clone().into_data()),
        ]);
        if let Some(object) = &self.object {
            fields.insert("object".to_owned(), object.clone().into_data());
        }
        fields
    }

    /// The same with more beside it.
    pub fn with(&self, more: impl IntoIterator<Item = (&'static str, Data)>) -> Data {
        let mut fields = self.fields();
        fields.extend(
            more.into_iter()
                .map(|(name, value)| (name.to_owned(), value)),
        );
        Data::Fields(fields)
    }
}

/// A value as the log has it.
pub fn json(value: &Data) -> serde_json::Value {
    use serde_json::Value;
    match value {
        Data::Null => Value::Null,
        Data::Bool(is) => (*is).into(),
        Data::Int(number) => (*number).into(),
        Data::Float(number) => (*number).into(),
        Data::Text(text) => text.clone().into(),
        Data::Bytes(bytes) => serde_json::json!({ "bytes": hex(bytes) }),
        Data::List(all) => all.iter().map(json).collect(),
        Data::Fields(all) => Value::Object(
            all.iter()
                .map(|(name, one)| (name.clone(), json(one)))
                .collect(),
        ),
    }
}

/// A value that can be read back exactly. `None`: this one cannot.
pub fn exact(value: &Data) -> Option<serde_json::Value> {
    fn is_exact(value: &Data) -> bool {
        match value {
            Data::Bytes(_) => false,
            Data::Float(number) => number.is_finite(),
            Data::List(all) => all.iter().all(is_exact),
            Data::Fields(all) => all.values().all(is_exact),
            _ => true,
        }
    }
    is_exact(value).then(|| json(value))
}

/// The value [`exact`] was given.
pub fn from_json(value: &serde_json::Value) -> Data {
    use serde_json::Value;
    match value {
        Value::Null => Data::Null,
        Value::Bool(is) => Data::Bool(*is),
        Value::Number(number) => number.as_i64().map_or_else(
            || Data::Float(number.as_f64().unwrap_or_default()),
            Data::Int,
        ),
        Value::String(text) => Data::Text(text.clone()),
        Value::Array(all) => Data::List(all.iter().map(from_json).collect()),
        Value::Object(all) => Data::Fields(
            all.iter()
                .map(|(name, one)| (name.clone(), from_json(one)))
                .collect(),
        ),
    }
}
